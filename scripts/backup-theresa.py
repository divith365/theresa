"""Back up Theresa D1 and R2. Restore only to empty, separate recovery resources."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
DATABASE = "theresa-nursing-db"
LIVE_BUCKET = "theresa-nursing-attachments"
BACKUP_BUCKET = "theresa-nursing-backups"
SNAPSHOTS = "snapshots/"
OBJECTS = "objects/"
RUN_ID = re.compile(r"\d{8}T\d{6}Z-[a-f0-9]{8}")
RESTORE_NAME = re.compile(r"theresa-restore-[a-z0-9](?:[a-z0-9-]{0,39}[a-z0-9])?")


class BackupError(Exception):
    pass


def command(label, args, timeout=900):
    # CLI errors can include SQL, object names or temporary download URLs.
    try:
        result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        raise BackupError(f"{label} needs {args[0]} installed.") from None
    except subprocess.TimeoutExpired:
        raise BackupError(f"{label} timed out.") from None
    if result.returncode:
        service_error = re.search(r"An error occurred \(([A-Za-z0-9_-]+)\)", result.stderr)
        detail = service_error.group(1) if service_error else f"exit {result.returncode}"
        raise BackupError(f"{label} failed ({detail}). Check credentials and resource names.")
    return result.stdout


def r2(operation, *args):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    output = command(f"R2 {operation}", [
        "aws", "s3api", operation, "--endpoint-url", f"https://{account}.r2.cloudflarestorage.com",
        "--region", "auto", "--no-cli-pager", "--output", "json", *map(str, args),
    ])
    return json.loads(output) if output.strip() else {}


def wrangler(label, *args):
    return command(label, ["node", str(ROOT / "node_modules/wrangler/bin/wrangler.js"),
                           "d1", *map(str, args)])


def list_objects(bucket, prefix=""):
    # The AWS CLI follows ListObjectsV2 pagination when --no-paginate is omitted.
    response = r2("list-objects-v2", "--bucket", bucket, "--prefix", prefix)
    return {item["Key"]: item for item in response.get("Contents", [])}


def attachment_keys(sql_path, directory):
    # These are the live R2 references in the exported snapshot. Profiles and inline
    # payment proofs are already in D1. Deleted notices may retain obsolete R2 keys.
    with sqlite3.connect(directory / "inspect.sqlite") as db:
        db.executescript(sql_path.read_text(encoding="utf-8"))
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise BackupError("The D1 export failed the SQLite integrity check.")
        tables = {name for name, in db.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")}
        if not {"users", "students", "teachers", "marks", "d1_migrations"} <= tables:
            raise BackupError("The export is missing required tables or D1 migration history.")
        return {key for key, in db.execute("""
            SELECT receipt_r2_key FROM student_fee_receipts WHERE receipt_r2_key <> ''
            UNION
            SELECT attachment_r2_key FROM notices
            WHERE deleted_at IS NULL AND attachment_r2_key IS NOT NULL AND attachment_r2_key <> ''
        """)}


def object_key(source_key, etag, size):
    version = hashlib.sha256(json.dumps([source_key, etag, size]).encode()).hexdigest()
    return OBJECTS + version


def copy_object(source_bucket, source_key, target_bucket, target_key, etag, directory):
    # GET and PUT work with the bucket-scoped object keys and preserve attachment metadata.
    # The ETag condition ensures we transfer the same object version that we listed.
    with tempfile.TemporaryDirectory(prefix="attachment-", dir=directory) as temporary:
        file = Path(temporary) / "object"
        source = r2("get-object", "--bucket", source_bucket, "--key", source_key,
                    "--if-match", etag, file)
        if source.get("ETag") != etag or source.get("ContentLength") != file.stat().st_size:
            raise BackupError("An attachment changed or was incomplete during transfer.")
        properties = {
            "ContentType": "--content-type", "ContentDisposition": "--content-disposition",
            "ContentEncoding": "--content-encoding", "ContentLanguage": "--content-language",
            "CacheControl": "--cache-control",
        }
        args = [value for field, flag in properties.items() if source.get(field) for value in (flag, source[field])]
        if source.get("Metadata"):
            args.extend(("--metadata", json.dumps(source["Metadata"])))
        r2("put-object", "--bucket", target_bucket, "--key", target_key, "--body", file,
           "--if-none-match", "*", *args)


def sha256(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def upload(path, key, content_type, metadata=None):
    options = ("--metadata", json.dumps(metadata)) if metadata else ()
    r2("put-object", "--bucket", BACKUP_BUCKET, "--key", key, "--body", path,
       "--content-type", content_type, "--if-none-match", "*", *options)


def backup(directory):
    started = datetime.now(timezone.utc)
    backup_id = started.strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex[:8]
    prefix = f"{SNAPSHOTS}{backup_id}/"
    sql_path = directory / "database.sql"
    wrangler("D1 export", "export", DATABASE, "--remote", "--output", sql_path)
    keys = attachment_keys(sql_path, directory)
    live = list_objects(LIVE_BUCKET)
    archived = list_objects(BACKUP_BUCKET, OBJECTS)
    if keys.difference(live):
        raise BackupError("The D1 snapshot references missing R2 files. No completed backup was published.")

    def archive(key):
        source = live[key]
        size, etag = source["Size"], source["ETag"]
        target = object_key(key, etag, size)
        saved = archived.get(target)
        if saved is None:
            copy_object(LIVE_BUCKET, key, BACKUP_BUCKET, target, etag, directory)
            head = r2("head-object", "--bucket", BACKUP_BUCKET, "--key", target)
            saved = {"Size": head["ContentLength"], "ETag": head["ETag"]}
        if saved["Size"] != size:
            raise BackupError("An archived attachment did not match its expected size.")
        return {"source_key": key, "source_etag": etag, "archive_key": target,
                "archive_etag": saved["ETag"], "bytes": size}

    with ThreadPoolExecutor(max_workers=6) as workers:
        attachments = list(workers.map(archive, sorted(keys)))

    compressed = directory / "database.sql.gz"
    with sql_path.open("rb") as original, gzip.open(compressed, "wb") as output:
        shutil.copyfileobj(original, output)
    sql_key = prefix + "database.sql.gz"
    upload(compressed, sql_key, "application/gzip")
    head = r2("head-object", "--bucket", BACKUP_BUCKET, "--key", sql_key)
    if head["ContentLength"] != compressed.stat().st_size:
        raise BackupError("The uploaded D1 snapshot did not match its expected size.")

    manifest = {
        "version": 1,
        "backup_id": backup_id,
        "started_at": started.isoformat(),
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "database": DATABASE,
        "source_bucket": LIVE_BUCKET,
        "sql": {"key": sql_key, "sha256": sha256(compressed)},
        "attachments": attachments,
    }
    manifest_path = directory / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    # This is the completion marker. Nothing in an unfinished folder is restorable.
    upload(manifest_path, prefix + "manifest.json", "application/json", {"attachment-count": str(len(attachments))})
    print(f"Backup {backup_id} complete. Verified {len(attachments)} referenced attachment(s).")


def check():
    completed = [
        item["LastModified"] for key, item in list_objects(BACKUP_BUCKET, SNAPSHOTS).items()
        if key.endswith("/manifest.json")
    ]
    cutoff = datetime.now(timezone.utc) - timedelta(hours=23)
    if not any(datetime.fromisoformat(stamp.replace("Z", "+00:00")) >= cutoff for stamp in completed):
        raise BackupError("No completed Theresa backup in the last 23 hours.")
    print("A completed Theresa backup was found in the last 23 hours.")


def restore(directory, args):
    backup_id, target_db, target_bucket = args.backup_id, args.database, args.bucket
    if not RUN_ID.fullmatch(backup_id) or not all(RESTORE_NAME.fullmatch(name) for name in (target_db, target_bucket)):
        raise BackupError("Use a valid backup ID and separate theresa-restore-* target names.")
    if args.confirm_database != target_db:
        raise BackupError("Repeat the recovery database name with --confirm-database.")
    if list_objects(target_bucket):
        raise BackupError("The recovery bucket must be empty.")
    schema = json.loads(wrangler("Recovery database check", "execute", target_db, "--remote", "--json",
        "--command", "SELECT name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'"))
    if len(schema) != 1 or not schema[0].get("success") or schema[0].get("results") != []:
        raise BackupError("The recovery database must be empty.")

    prefix = f"{SNAPSHOTS}{backup_id}/"
    manifest_file = directory / "manifest.json"
    r2("get-object", "--bucket", BACKUP_BUCKET, "--key", prefix + "manifest.json", manifest_file)
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    if (manifest["version"], manifest["backup_id"], manifest["database"], manifest["source_bucket"], manifest["sql"]["key"]) != (
        1, backup_id, DATABASE, LIVE_BUCKET, prefix + "database.sql.gz"
    ):
        raise BackupError("The manifest does not match the requested Theresa backup.")
    compressed = directory / "database.sql.gz"
    r2("get-object", "--bucket", BACKUP_BUCKET, "--key", manifest["sql"]["key"], compressed)
    if sha256(compressed) != manifest["sql"]["sha256"]:
        raise BackupError("The D1 snapshot checksum does not match.")
    sql_path = directory / "database.sql"
    with gzip.open(compressed, "rb") as source, sql_path.open("wb") as output:
        shutil.copyfileobj(source, output)
    keys = attachment_keys(sql_path, directory)
    attachments = manifest["attachments"]
    if keys != {item["source_key"] for item in attachments} or len(keys) != len(attachments):
        raise BackupError("The attachment manifest does not match the D1 snapshot.")
    archived = list_objects(BACKUP_BUCKET, OBJECTS)
    for item in attachments:
        expected_key = object_key(item["source_key"], item["source_etag"], item["bytes"])
        saved = archived.get(expected_key, {})
        if (item["archive_key"], saved.get("ETag"), saved.get("Size")) != (expected_key, item["archive_etag"], item["bytes"]):
            raise BackupError("The backup is missing a verified attachment.")

    def recover(item):
        copy_object(BACKUP_BUCKET, item["archive_key"], target_bucket, item["source_key"], item["archive_etag"], directory)
        head = r2("head-object", "--bucket", target_bucket, "--key", item["source_key"])
        if head["ContentLength"] != item["bytes"]:
            raise BackupError("A recovered attachment failed its size check.")

    with ThreadPoolExecutor(max_workers=6) as workers:
        list(workers.map(recover, attachments))
    wrangler("Recovery database import", "execute", target_db, "--remote", "--file", sql_path, "--yes")
    print(f"Restored {backup_id} to {target_db} and {target_bucket}. Production bindings have not been changed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("backup")
    sub.add_parser("check")
    recovery = sub.add_parser("restore")
    for name in ("backup-id", "database", "bucket", "confirm-database"):
        recovery.add_argument("--" + name, required=True)
    args = parser.parse_args()
    required = ["CLOUDFLARE_ACCOUNT_ID", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]
    if args.action != "check":
        required.append("CLOUDFLARE_API_TOKEN")
    missing = [name for name in required if not os.environ.get(name)]
    if missing:
        raise BackupError("Missing configuration: " + ", ".join(missing))
    if not re.fullmatch(r"[a-fA-F0-9]{32}", os.environ["CLOUDFLARE_ACCOUNT_ID"]):
        raise BackupError("CLOUDFLARE_ACCOUNT_ID must be the 32-character Cloudflare account ID.")
    if args.action == "check":
        check()
        return
    with tempfile.TemporaryDirectory(prefix="theresa-backup-") as temporary:
        directory = Path(temporary)
        if args.action == "backup":
            backup(directory)
        else:
            restore(directory, args)


if __name__ == "__main__":
    try:
        main()
    except BackupError as error:
        raise SystemExit(str(error)) from None
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        raise SystemExit("Backup data or an upstream response could not be validated.") from None
