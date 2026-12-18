"""Prepare and rehearse a single D1 data replacement without dropping tables."""
from contextlib import closing
from datetime import datetime, timezone
import json
import math
import sqlite3
from uuid import uuid4


SKIP_ROWS = {"bulk_previews", "rate_limits", "account_attachment_cleanup"}
MARKER = "last_production_restore"


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def literal(value):
    if value is None:
        return "NULL"
    if isinstance(value, int) or (isinstance(value, float) and math.isfinite(value)):
        return repr(value)
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    if isinstance(value, str):
        if "\x00" in value:
            return "CAST(" + literal(value.encode("utf-8")) + " AS TEXT)"
        return "'" + value.replace("'", "''") + "'"
    raise ValueError("Unsupported value in the restore snapshot.")


def schema(db):
    return db.execute("""SELECT type, name, tbl_name, sql FROM sqlite_schema
        WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY type, name""").fetchall()


def table_order(db, tables):
    parents = {table: {row[2] for row in db.execute(f"PRAGMA foreign_key_list({identifier(table)})")}
               & tables - {table} for table in tables}
    ordered = []
    while parents:
        ready = sorted(table for table, dependencies in parents.items() if not dependencies)
        if not ready:
            raise ValueError("The backup contains cyclic table dependencies.")
        ordered.extend(ready)
        for table in ready:
            del parents[table]
        for dependencies in parents.values():
            dependencies.difference_update(ready)
    return ordered


def insert_rows(db, table):
    name = identifier(table)
    columns = [row for row in db.execute(f"PRAGMA table_xinfo({name})") if row[6] == 0]
    fields = ", ".join(identifier(column[1]) for column in columns)
    primary = [index for index, column in enumerate(columns) if column[5]]
    prefix = f"INSERT INTO {name} ({fields}) VALUES ("
    for row in db.execute(f"SELECT {fields} FROM {name}"):
        values = [literal(value) for value in row]
        large = []
        while len((prefix + ", ".join(values)).encode("utf-8")) > 85_000:
            candidates = [i for i, value in enumerate(row) if i not in primary and i not in large and isinstance(value, (str, bytes))]
            if not primary or not candidates:
                raise ValueError("A restore row exceeds the D1 statement size limit.")
            index = max(candidates, key=lambda i: len(values[i]))
            large.append(index)
            values[index] = literal(row[index][:0])
        yield prefix + ", ".join(values) + ");"
        if not large:
            continue
        match = " AND ".join(f"{identifier(columns[i][1])} IS {literal(row[i])}" for i in primary)
        for i in large:
            field = identifier(columns[i][1])
            value = row[i]
            for offset in range(0, len(value), 8000):
                expression = f"{field} || {literal(value[offset:offset + 8000])}"
                if isinstance(value, bytes):
                    expression = f"CAST({expression} AS BLOB)"
                yield f"UPDATE {name} SET {field} = {expression} WHERE {match};"


def build_replacement(snapshot_path, current_path, output_path, backup_id, safety_id):
    now = datetime.now(timezone.utc)
    # A time-based session version invalidates old sessions after accounts are restored.
    version = int(now.timestamp() * 1000)
    at = now.isoformat()
    details = json.dumps({"backupId": backup_id, "safetyBackupId": safety_id})

    with closing(sqlite3.connect(snapshot_path)) as snapshot, closing(sqlite3.connect(current_path)) as current:
        snapshot_schema = schema(snapshot)
        if snapshot_schema != schema(current) or snapshot.execute("SELECT * FROM d1_migrations").fetchall() != current.execute(
                "SELECT * FROM d1_migrations").fetchall():
            raise ValueError("The backup and production schemas differ. Use an operator-led migration and restore.")
        if not snapshot.execute("SELECT 1 FROM users WHERE user_type = 'ADMIN' AND is_super_admin = 1 AND is_active = 1").fetchone():
            raise ValueError("The snapshot does not contain an active Super Admin.")
        if snapshot.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("The snapshot has invalid foreign key references.")

        tables = table_order(snapshot, {name for kind, name, _, _ in snapshot_schema if kind == "table"} - {"d1_migrations"})
        triggers = [(name, sql) for kind, name, _, sql in snapshot_schema if kind == "trigger"]
        with output_path.open("w", encoding="utf-8") as output:
            print("PRAGMA defer_foreign_keys = ON;", file=output)
            for name, _ in triggers:
                print(f"DROP TRIGGER {identifier(name)};", file=output)
            for table in reversed(tables):
                print(f"DELETE FROM {identifier(table)};", file=output)
            for table in tables:
                if table not in SKIP_ROWS:
                    for statement in insert_rows(snapshot, table):
                        print(statement, file=output)
            print(f"UPDATE users SET session_version = {version};", file=output)
            print(f"DELETE FROM app_settings WHERE key = {literal(MARKER)};", file=output)
            print(f"INSERT INTO app_settings (key, value, updated_at) VALUES ({literal(MARKER)}, {literal(backup_id)}, {literal(at)});", file=output)
            print(f"""INSERT INTO admin_action_logs (id, admin_id, action, target_name, created_at, details)
                SELECT '{'aal-' + uuid4().hex}', id, 'BACKUP_RESTORED', {literal(backup_id)}, {literal(at)}, {literal(details)}
                FROM users WHERE is_super_admin = 1 AND user_type = 'ADMIN' AND is_active = 1 ORDER BY id LIMIT 1;""", file=output)
            for _, sql in triggers:
                print(sql.rstrip(";") + ";", file=output)

        # Exercise the full replacement against the pre-restore copy before sending any SQL to production.
        current.execute("PRAGMA foreign_keys = ON")
        current.executescript("BEGIN IMMEDIATE;\n" + output_path.read_text(encoding="utf-8") + "\nCOMMIT;")
        if schema(current) != snapshot_schema or current.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("The restore validation failed in the pre-restore copy.")
        for table in tables:
            if table in SKIP_ROWS or table in {"users", "app_settings", "admin_action_logs"}:
                continue
            name = identifier(table)
            if current.execute(f"SELECT COUNT(*) FROM {name}").fetchone() != snapshot.execute(f"SELECT COUNT(*) FROM {name}").fetchone():
                raise ValueError("Restore validation found a row count mismatch.")
