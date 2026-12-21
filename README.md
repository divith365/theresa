# St. Theresa's College of Nursing — Management Portal (POC)

Mobile-first installable PWA and Cloudflare Pages + Pages Functions + D1 full-stack application for **St. Theresa's College of Nursing** *(Affiliated to RGUHS, Karnataka & INC · Recognized by KNC · Unit of Salesian Trust · Dr.Rajkumar Road, Rajajinagar, Bangalore-10)*.

## Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, TanStack Query, React Router v7, `vite-plugin-pwa`, SheetJS (`xlsx-js-style`).
- **Backend**: Cloudflare Pages Functions (`functions/api/[[path]].ts` → `worker/index.ts`) serving `/api/v1/*` alongside static SPA assets (`dist/`).
- **Database**: Cloudflare D1 (`migrations/0001_init.sql`) with PBKDF2-SHA256 PIN hashing, HS256 JWT `HttpOnly` cookie sessions, server-side RBAC, per-IP login rate limiting, and audit logs.

## Demo Accounts (Seeded on First Request)

| Role | Phone | PIN / State |
| :--- | :--- | :--- |
| Admin | `9000000001` | `123456` (Active) |
| Teacher | `9840000004` | `123456` (Active) |
| Teacher (Sample) | `9840000001` | `PENDING_PIN` (Set PIN on first login) |
| Student | `9841010001` | `123456` (Active) |
| Student | `9841010029` | `PENDING_PIN` (Set PIN on first login) |
| Student | `9841010030` | `LOCKED` (Test Admin Unlock) |

Sample spreadsheets for bulk upload testing are in `samples/`.

## Nightly production backups

The **Theresa nightly backup** GitHub Actions workflow runs at **2:00 AM IST**.
To start one immediately, open **Actions → Theresa nightly backup → Run workflow** on `main`.
A separate check at **3:45 AM IST** fails if no completed backup has landed in the last 23 hours.
Enable GitHub Actions failure notifications for the operator who will monitor these runs.

### View and start backups in the portal

Open **More → Backups** as Super Admin. The page lists completed snapshots from the private R2
bucket and links to the latest GitHub run. To enable portal workflow status and **Backup Now**,
add a production Cloudflare Pages secret named `BACKUP_GITHUB_TOKEN`. Use a fine-grained GitHub
token scoped to `divith365/theresa` with repository **Actions: Read and write** permission.
This is separate from the Cloudflare credentials held in GitHub Actions. If the Pages secret
is absent, Super Admin can still view R2 backup history and start the workflow from GitHub.

Use **Download ZIP** on a completed snapshot to prepare an offline copy. The first request
queues the **Theresa backup ZIP** workflow using the existing backup credentials. When it
finishes, download the ZIP from the same snapshot. The ZIP contains `database.sql.gz`,
`manifest.json`, and the archived R2 objects listed in the manifest. It is unencrypted.
Store it in restricted storage outside Cloudflare. The prepared ZIP stays in the private
snapshot folder and shares its expiration. Download requests are recorded in Admin Action Logs.

To restore production, open **Backups → Restore** on the selected snapshot and type
`RESTORE LIVE BACKUP OK`. The **Theresa production restore** workflow uses the same GitHub
secrets as the nightly backup. It restores to `theresa-nursing-db` and
`theresa-nursing-attachments` directly. Review the snapshot date first: newer changes to
payments, accounts, marks, and other database records will be rolled back.

The workflow verifies the selected snapshot, pauses the portal, creates a pre-restore safety
backup, and validates the complete row replacement against a local copy of the current
database. Production receives one D1 import. Missing referenced attachments are restored before
the import; existing attachments are checked and newer files are left in R2. If a live key
holds a conflicting version, the workflow stops. It also stops if the backup schema or D1
migration history differs from production.

After a successful restore, everyone must sign in again. The workflow prints the safety backup
ID and pre-restore D1 Time Travel bookmark. If the import cannot be verified, the workflow
attempts a Time Travel rollback. If rollback cannot be confirmed, the portal stays paused.
An operator should inspect D1 and confirm recovery before removing
`operations/production-restore.lock` from the private backup bucket. Do not clear that lock
while a restore is running.

**Delete** requires typing `DELETE BACKUP OK`. It removes the selected manifest and SQL dump
without deleting the shared attachment copies. Restore and deletion requests are recorded in
the admin audit log.

### One-time setup

1. In the Cloudflare account that hosts Theresa, create a private **Standard** R2 bucket named
   `theresa-nursing-backups`. Set a **30-day expiration rule on the `snapshots/` prefix only**.
   Keep the `objects/` prefix outside that rule because recent snapshots can refer to older shared files.
2. In GitHub **Settings → Secrets and variables → Actions**, add these repository secrets.

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account ID |
   | `CLOUDFLARE_BACKUP_D1_TOKEN` | An account-scoped API token with D1 Edit permission for Wrangler export |
   | `THERESA_BACKUP_R2_ACCESS_KEY_ID` | R2 S3 access key ID for object read/write, scoped to `theresa-nursing-attachments` and `theresa-nursing-backups` |
   | `THERESA_BACKUP_R2_SECRET_ACCESS_KEY` | The matching R2 S3 secret access key |

3. Run the workflow manually once and confirm that it reports a backup ID. Run the recovery drill below
   before relying on it for production recovery.

Each completed backup has `snapshots/<backup-id>/database.sql.gz` and `manifest.json` in the private
backup bucket. The script validates the database export and archives the fee proofs and active notice
attachments referenced by that snapshot. It reuses attachment versions already under `objects/`.
Inline proofs and profile photos are included in the D1 dump. The manifest is published last. A
snapshot without a manifest is incomplete. The job writes no backup data to GitHub artifacts.

### Optional recovery drill into disposable resources

1. Create a **new empty D1 database** and a **new empty R2 bucket** in the same account. Both names
   must start with `theresa-restore-`. Leave their production counterparts connected to the live portal.
2. In a terminal with Node, Wrangler (via `npm ci`), Python 3.11+ and AWS CLI v2, set
   `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
   Use an R2 access key scoped to the backup and recovery buckets, and D1 access to create data in the recovery database.
3. Run the command below with the completed backup ID and your recovery resource names.

   ```bash
   python3 scripts/backup-theresa.py restore \
     --backup-id <completed-backup-id> \
     --database theresa-restore-drill \
     --bucket theresa-restore-drill \
     --confirm-database theresa-restore-drill
   ```

The restore validates the dump checksum and attachment manifest before importing. Verify student
records, marks, fee balances and the original payment proofs in an isolated preview with separate
bindings and a separate JWT secret. Failed restores may leave partial data in the recovery resources.
Retry with fresh empty resources. Switching production to recovered data is a separate operator decision.

## Local Development & Testing

```bash
npm install
npm run build
npx wrangler d1 migrations apply theresa-nursing-db --local
npm run pages:dev
```

## Cloudflare Pages Deployment

1. Create D1 database and update `database_id` in `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create theresa-nursing-db
   ```
2. Create R2 bucket for notice & fee attachments:
   ```bash
   npx wrangler r2 bucket create theresa-nursing-attachments
   ```
3. Apply schema migrations to remote D1:
   ```bash
   npx wrangler d1 migrations apply theresa-nursing-db --remote
   ```
   If local Wrangler has no production access, use **Actions → Theresa production D1 migrations**.
   Run **check** first. Then run **apply** with the confirmed pending filenames separated by commas.
4. Set production secrets on the Pages project:
   ```bash
   npx wrangler pages secret put JWT_SECRET
   npx wrangler pages secret put ADMIN_PIN
   npx wrangler pages secret put VAPID_PRIVATE_KEY
   ```
5. Build and deploy:
   ```bash
   npm run deploy
   ```
