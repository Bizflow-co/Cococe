# Deploying COCOCE on Vercel

Vercel runs the Express server (`server.js`) as one serverless function (`api/index.js`) and serves the
built React app (`client/dist`). A Vercel function has **no lasting disk**, so the database must live on
**Turso** (online SQLite). Chat files go to **Vercel Blob**.

## 1. Create the Turso database (once)
1. Sign up at https://turso.tech and create a database (region close to Rwanda, e.g. `fra`).
2. Copy its **URL** (`libsql://cococe-<you>.turso.io`) and create a **token**.
3. Copy the shop's current data into it (PowerShell, in this folder; the server can keep running):
   ```powershell
   $env:TURSO_DATABASE_URL = "libsql://cococe-<you>.turso.io"
   $env:TURSO_AUTH_TOKEN  = "<token>"
   node scripts/copy-to-turso.mjs
   ```
   It refuses to run if the Turso database already has tables, so live data can't be overwritten.

## 2. Create the Vercel project
1. Sign in at https://vercel.com with GitHub and **Add New → Project → import `Bizflow-co/Cococe`**.
2. Leave Framework = *Other*; `vercel.json` already sets the install, build and output settings.
3. **Environment variables** (Settings → Environment Variables):

| Name | Value |
|---|---|
| `TURSO_DATABASE_URL` | the Turso URL |
| `TURSO_AUTH_TOKEN` | the Turso token |
| `APP_TZ` | `Africa/Kigali` |
| `TRUST_PROXY` | `1` |
| `CRON_SECRET` | any long random text (protects `/api/cron/daily`) |
| `SMTP_*` | only if e-mails are used (same values as the local `.env`) |
| `VITE_FIREBASE_*` | Firebase web app settings, incl. `VITE_FIREBASE_VAPID_KEY` (see `client/.env.example`) |
| `FIREBASE_SERVICE_ACCOUNT` | the Firebase service account JSON key, for push notifications (secret) |

4. **Storage → Create → Blob** and connect it to the project (adds `BLOB_READ_WRITE_TOKEN`).
5. **Deploy.** The site will be at `https://<project>.vercel.app`; a custom domain can be added under Settings → Domains.

## Notes
- Every push to `main` on GitHub deploys automatically.
- The daily job (`vercel.json → crons`) runs at 05:00 UTC (07:00 Kigali).
- The local `data/` folder and `.env` are never uploaded (`.vercelignore`, `.gitignore`).
- After moving to Vercel, use the online site only; changes made on the local copy are not synced.
