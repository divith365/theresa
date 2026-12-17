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
