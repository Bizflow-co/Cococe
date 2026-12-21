# Max Computer Manager

A web app for managing stock, loans (money you owe) and credits (money owed to you), with staff accounts, access control and email alerts.

- **Front end:** React and Vite, in `client/`
- **Back end:** Node.js, Express and MySQL (`server.js`, `auth.js`, `db.js`, `mysql.js`, `notifier.js`); without `MYSQL_URL` it uses built-in SQLite

## First-time setup

```
npm run setup
```

## Development (live preview)

Run these in two terminals:

```
npm run server    # API on http://localhost:3000
npm run client    # React app on http://localhost:5173  ← open this one
```

## Production

```
npm run build     # builds React into client/dist
npm start         # serves the app and API together on http://localhost:3000
                  #   /        → public online store (no login)
                  #   /admin   → staff & admin dashboard
```

## Installable app (PWA)

The store and the dashboard can be installed on phones and computers. Customers use **Install the app** in the store footer, and staff use **Install admin app** in the sidebar. On iPhone and iPad, open the site in Safari, tap **Share**, then **Add to Home Screen**.

- `client/public/manifest.webmanifest` is the store app ("Max Computer", opens on `/`).
- `client/public/admin.webmanifest` is the dashboard app ("Max Computer Admin", opens on `/admin`). `client/src/pwa.js` switches to it on `/admin`.
- `client/public/sw.js` is the service worker. It runs only in the built app (`npm run build`) over HTTPS or on localhost:
  - Product pictures and the public product list are kept so the store still opens offline.
  - Logins, dashboard data, orders and checkout are never cached; they always come from the server.
  - To clear old caches after changing this file, raise `VERSION` in it.
- `client/public/icons/` holds the app icons, made from `logo-mark.png`. A larger, sharper logo (at least 512 px) would give sharper icons.

## Opening it from a phone or another computer (Dev Tunnels)

A Dev Tunnel gives the store on this computer a public **https://…devtunnels.ms** address, which
phones can open and where notifications work. It is up only while `npm run tunnel` runs.

1. Once: `npm run tunnel:login` (sign in with a Microsoft or GitHub account), then `npm run tunnel:setup`.
   If it says the name `cococe` is taken, change `cococe` in the three `tunnel` scripts of
   `package.json` to another name and run `npm run tunnel:setup` again.
2. Each time: `npm start` in one terminal, `npm run tunnel` in a second. Open the
   address it prints that ends in `-3000.….devtunnels.ms` (it stays the same while the tunnel exists; a tunnel unused for 30 days is deleted).
3. Anyone with the address can open the store; the dashboard still needs a login.
   Stop sharing with Ctrl+C in the tunnel terminal.

## Putting it online

- **[VERCEL.md](VERCEL.md)**: Vercel with a Turso database (the chosen host), custom domain and notifications.
- **[RENDER.md](RENDER.md)**: Render (paid with a disk, or free with a Turso database), Google sign-in, chat assistant and WhatsApp codes.

## Accounts and access

- **The first person to sign up becomes the Admin (owner).**
- Anyone who signs up after that is **Staff, waiting for approval**. They can't log in until an admin approves them on the **Staff** page. If email is set up, the admin gets an email when someone signs up.
- Admins can also add staff directly, reset passwords, disable accounts, and change roles.
- Each staff member gets an access level for **Stock**, **Loans** and **Credits**:
  - **No access:** the section is hidden from them.
  - **View only:** they can look but not change anything.
  - **Can edit:** they can add, change, delete and record payments.
- Staff management, the activity log, settings and email are **admin only**.
- The **Activity** page records who did what and when: logins, stock changes, payments and access changes.
- After 5 wrong passwords, logins for that account and IP address are locked for 15 minutes.

## Shop features (turn on in Settings → Shop features)

All of these are **off** until an admin switches them on. A feature that's off is hidden and its server routes are blocked.

| Feature | What it adds |
|---|---|
| Sales & receipts | A till screen with Cash, mobile money and card payments, printable receipts, and sales history. An unpaid balance becomes a **Credit**. Admins can void a sale. |
| Serial numbers / IMEI | Each unit is added, sold and looked up by its serial number. |
| Product details | Brand, model, specs, condition (New / Refurbished / Used) and a photo. |
| Buying price & profit | A buying price for each product, plus profit reports. **Admin only.** |
| Warranty tracking | A warranty period for each product, lookup by serial, receipt or customer, and claims. |
| Customers | A customer list with purchase history, warranties and what each customer owes. Customers are saved automatically from sales. |
| Suppliers & purchases | A record of stock you buy. An unpaid supplier balance becomes a **Loan**. |
| Expenses | Running costs, so the profit report shows net profit. |
| Staff sales report | Sales per staff member, in Reports. **Admin only.** |
| Trade-ins | An old device taken as part payment goes into stock as a Used item. |

Staff access to Sales, Customers, Suppliers and Expenses is set on the **Staff** page, the same way as Stock, Loans and Credits.

## Dashboard lock, analytics, reminders and reviews

- **Sign-in opens on Sales.** Dashboard, Analytics and the personal dashboard ask for the password again each time they are opened.
- **Analytics** shows income, profit or loss and money in and out per day, week, month or year, with monthly targets.
- **Reminders** lists customers who owe money, deposit orders that are due and past buyers to follow up, with a WhatsApp message ready.
- **Product reviews** sent on the store appear only after they are approved in Storefront.
- **Recently deleted** (Activity page) restores deleted records and voided sales for 72 hours. It works with the local SQLite file only, not with Turso or MySQL.
- **Sign-in codes by email** (Settings) need the SMTP settings below.

## Email alerts setup

1. Copy `.env.example` to `.env`.
2. Fill in the SMTP settings. For Gmail, turn on 2-Step Verification and create an **App password** at https://myaccount.google.com/apppasswords. Put that app password in `SMTP_PASS`, not your normal Gmail password.
3. Restart the server. Go to **Settings**, check the alert address, and click **Send alert email now** to test it.

### When emails are sent
- **Right away:** when a stock item falls to its low level or runs out, and when a new staff member signs up.
- **Once a day** (after `NOTIFY_HOUR`): a summary of all low or out-of-stock items, plus loans and credits that are overdue or due within `REMINDER_DAYS`.

The server has to be running for emails to go out.

## Data
Everything is stored in the MySQL database named in `MYSQL_URL` (see [MYSQL.md](MYSQL.md)); without `MYSQL_URL`, in `data/maxcomputer.db` (SQLite). To back up, use **Settings › Download backup** (one `.db` file either way).
