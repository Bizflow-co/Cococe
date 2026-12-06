# Putting Max Computer online with Render

Render builds the app from GitHub and runs it all the time. Your data is kept on a **persistent disk**, so it survives updates and restarts.

**Cost:** the *Starter* instance (about $7/month) plus the 1 GB disk (about $0.25/month). The free plan can't keep a disk, so it would lose your data.

The settings are already in [`render.yaml`](render.yaml): Frankfurt region, Kigali time zone, the disk at `/var/data`, and automatic updates whenever you push to GitHub.

## 1. Before you start: download your current data

1. Open the app on this computer (http://localhost:3000) and sign in as admin.
2. Go to **Settings → Backup → Download backup**.
3. Keep the `.db` file. You'll upload it to the online app in step 4.

## 2. Create the service on Render

1. Go to **https://dashboard.render.com** and sign up with **GitHub**.
2. Click **New → Blueprint**.
3. Connect your GitHub account if asked. Allow access to the **Desert1wolf/maxcomputer** repository.
4. Choose the **maxcomputer** repository. Render reads `render.yaml` and shows a service called **maxcomputer** with a disk.
5. Render asks for the values that aren't stored in GitHub:

   | Setting | What to type |
   |---|---|
   | `SMTP_USER` | the Gmail/Google Workspace address that sends the alerts |
   | `SMTP_PASS` | the 16-letter Google **App password** (the same one as in your local `.env`) |
   | `SMTP_FROM` | the sender, e.g. `Max Computer Ltd <alerts@yourdomain.com>` |
   | `NOTIFY_EMAIL` | where alerts are sent |

   You can leave them empty and add them later under **maxcomputer → Environment**. Email alerts simply stay off until they're filled in.
6. Add a payment card when asked, then click **Apply** / **Deploy Blueprint**.
7. The first build takes about 3–5 minutes. When the status says **Live**, open the address shown at the top, for example `https://maxcomputer-xxxx.onrender.com`.

## 3. Create a temporary admin

The online app starts empty. The first person to sign up becomes the admin. **Sign up straight away**, with any name, email and password. This account is only temporary.

## 4. Upload your data

1. In the online app, go to **Settings → Backup → Restore backup → Choose backup file…**
2. Pick the `.db` file from step 1 and confirm.
3. The app checks the file, restarts and reloads by itself. This takes about 30–60 seconds.
4. Sign in with your **usual admin account** from the backup. The temporary admin from step 3 is gone.

Chat photos and documents are not part of the `.db` backup. Chat messages are moved, but old attachments won't open.

## Updating the online app

Every `git push` to the `main` branch rebuilds and restarts the app on Render automatically (about 3–5 minutes). Your data on the disk is not touched.

## Good to know

- **Backups:** Render takes a daily snapshot of the disk (dashboard → maxcomputer → Disks). You can also use **Settings → Download backup** in the app.
- **Your own web address:** dashboard → maxcomputer → Settings → **Custom Domains**, e.g. `shop.chatcash.net`. Render gives you the DNS record to add, and HTTPS is automatic.
- **If something goes wrong:** dashboard → maxcomputer → **Logs** shows what the server printed.

## Free option: Render free plan + Turso database

Render's free plan has no permanent disk, so the database lives in **Turso** (hosted SQLite, free plan) instead.
Downsides: the app sleeps after 15 minutes without visitors (the next visit waits about 50 seconds), the
nightly email only runs if the app is awake, and chat photos/files are lost when the app restarts.

1. Sign up at **https://app.turso.tech** → **Create database** `maxcomputer`, location *Frankfurt*.
   Copy its **URL** (`libsql://maxcomputer-….turso.io`) and **Create token** (read & write, no expiry).
2. Copy your data into it. Stop the local app, then in a terminal in the project folder:

   ```powershell
   $env:TURSO_DATABASE_URL = "libsql://maxcomputer-YOURNAME.turso.io"
   $env:TURSO_AUTH_TOKEN  = "PASTE-THE-TOKEN"
   node scripts/copy-to-turso.mjs
   ```

   Wait for **"Done: … rows copied and checked."** It refuses to run on a database that already has data.
   To load a downloaded backup instead: `node scripts/copy-to-turso.mjs path/to/backup.db`.
3. Render dashboard → **New + → Web Service** → **Desert1wolf/maxcomputer** (not Blueprint: that picks the paid plan).

   | Field | Value |
   |---|---|
   | Region | Frankfurt |
   | Branch | `main` |
   | Build Command | `npm ci && npm ci --include=dev --prefix client && npm run build` |
   | Start Command | `node server.js` |
   | Instance Type | **Free** |

4. **Environment Variables:** `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (from step 1), `APP_TZ` = `Africa/Kigali`,
   `TRUST_PROXY` = `1`, `NODE_VERSION` = `24`, plus the `SMTP_*` / `NOTIFY_EMAIL` values if you want email.
5. **Create Web Service**. When it says **Live**, sign in with your usual admin account.

*Restore backup* inside the app is switched off with Turso; use `copy-to-turso.mjs` into a new, empty Turso database instead.

# Optional features

## Customer accounts: "Continue with Google"

Customers can sign in to the store with Google to see their orders, track them, update their profile and ask to cancel, return or get a refund. Guest checkout keeps working without it. Customers never get access to the dashboard; Max Computer stores no customer passwords (Google checks who they are, and only Google-verified emails are accepted).

1. Go to [console.cloud.google.com](https://console.cloud.google.com) → create (or pick) a project.
2. **APIs & Services → OAuth consent screen**: app name "Max Computer", your support email, publish it (External). Only the basic scopes are used (name, email, photo), so no Google review is needed.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → type **Web application**.
   - **Authorized JavaScript origins:** your store address(es), e.g. `https://maxcomputer-xxxx.onrender.com` and your own domain. Add `http://localhost:5173` and `http://localhost` to test on your computer.
   - No redirect URI is needed (sign-in happens in a Google pop-up).
4. Copy the **Client ID** (ends with `.apps.googleusercontent.com`).
5. Render → maxcomputer → **Environment** → add `GOOGLE_CLIENT_ID` = that Client ID (Production). Optional: `SITE_URL` = your store address (used in email links), `RETURN_DAYS` (default 14).
6. **Save changes** (Render restarts the app). A *Sign in* button now appears in the store header.

Customer requests arrive in the dashboard under **Online orders → Customer requests** (staff need *edit* on Online orders to answer). Customers get every answer in their account, and by email when SMTP is set up.

## Store chat assistant (free, Google Gemini)

1. Go to **https://aistudio.google.com/apikey**, sign in with Google and click **Create API key**. Copy it.
2. Render → maxcomputer → **Environment** → add `GEMINI_API_KEY` with the key.
3. **Save changes**. A green **Chat with us** button appears on the store.

Optional: `ASSISTANT_NAME` (default *Amani*), `GEMINI_MODEL` (default `gemini-flash-latest`).
The assistant knows the products marked "Show on online store", their prices and stock, the store pages (FAQ, delivery, returns…) and the payment options. It never sees costs, serial numbers or customers' data.

## Customer sign-in codes (email)

When the SMTP settings above are set (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`), customers get a 6-digit code
by **email** when they register and every time they sign in: free with a Gmail app password (about 500
emails a day). Without SMTP, customers sign in with email + password only. Email codes are used even if
WhatsApp is set up too.

## Customer sign-in codes on WhatsApp

Customers register with name, email, WhatsApp number and password. Once the variables below are set, a
6-digit code goes to their WhatsApp when they register and every time they sign in. Without them,
customers sign in with email + password only.

1. **developers.facebook.com** → *My Apps* → *Create app* → type **Business** → add the **WhatsApp** product.
2. In **business.facebook.com** (Meta Business Suite): verify the business, then in *WhatsApp Manager*
   add the shop's phone number (a number that is **not** already used in the WhatsApp app).
3. *WhatsApp Manager → Message templates → Create*: category **Authentication**, name `otp_code`,
   tick **Copy code** button. Wait for approval (usually minutes).
4. *Business settings → Users → System users*: create one, give it the app and the WhatsApp account,
   **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`, no expiry.
5. Render → maxcomputer → **Environment**:

   | Name | Value |
   |---|---|
   | `WHATSAPP_TOKEN` | the system user token |
   | `WHATSAPP_PHONE_ID` | *WhatsApp → API Setup → Phone number ID* |
   | `WHATSAPP_VERIFY_TOKEN` | any secret word you choose |
   | `WHATSAPP_APP_SECRET` | *App settings → Basic → App secret* |

6. App → *WhatsApp → Configuration → Webhook*: callback URL `https://<your-site>/api/whatsapp/webhook`,
   verify token = the same secret word, then subscribe to **messages**. This lets the site tell a customer
   straight away when the number they typed has no WhatsApp.
7. **Save changes**.

Meta charges per authentication message in most countries (a few RWF each); check *WhatsApp Manager → Pricing*.
