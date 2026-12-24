import './env.js'; // first, so every module below sees the .env settings
import express from 'express';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { unlinkSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  db,
  getSetting,
  setSetting,
  listDebts,
  getDebt,
  stockStatus,
  today,
  logActivity,
  recordMovement,
  PERSONAL_LOG,
} from './db.js';
import { periodRange, stockReport, debtReport, salesReport, profitReport } from './reports.js';
import { registerAssistantRoutes, assistantEnabled, assistantName } from './assistant.js';
import { registerCashbookRoutes, cashDay, canSeeCash, canSeeDashboard, ACCOUNTS } from './cashbook.js';
import { registerAnalyticsRoutes } from './analytics.js';
import {
  registerSeasonRoutes,
  registerManifestRoutes,
  holidayHtml,
  storePrice,
  saleActive,
  publicSeason,
} from './seasonal.js';
import { registerPersonalRoutes } from './personal.js';
import { registerReminderRoutes, runCustomerReminders } from './growth.js';
import { registerReviewStoreRoutes, registerReviewAdminRoutes, ratingMap } from './reviews.js';
import { wrap, num, required, opt, feature, round2 } from './util.js';
import {
  getFeatures,
  setFeatures,
  hasFeature,
  transaction,
  FEATURES,
  DB_PATH,
  CLOUD_DB,
  IS_MYSQL,
  cloudSync,
} from './db.js';
import { importSqlite, exportSqlite } from './dbcopy.js';
import { registerShopRoutes, publicItem, addSerials, parseSerials } from './shop.js';
import cococeStamp from './seed/cococe-stamp.js';
import kigaliStamp from './seed/kigali-stamp.js';
import smarthubBrand from './seed/smarthub-brand.js';
import {
  sendDigest,
  stockChanged,
  startScheduler,
  runDailyDigest,
  emailConfigured,
  collectAlerts,
  notifyNewSignup,
  notifyNewOrder,
  smtpReady,
  checkSmtp,
} from './notifier.js';
import { randomBytes } from 'node:crypto';
import { planImport, runImport } from './importer.js';
import { syncInstallmentDue } from './installments.js';
import { registerChatRoutes } from './chat.js';
import { recordDeletes, registerRecoveryRoutes, setupRecovery } from './recovery.js';
import {
  registerDepositStoreRoutes,
  registerDepositRoutes,
  depositSummary,
  DEFAULT_DEPOSIT_TERMS,
} from './deposits.js';
import {
  registerCustomerRoutes,
  registerRequestAdminRoutes,
  orderFor,
  orderStatusChanged,
  notifyCustomer,
  openRequestCount,
} from './customers.js';
import { registerRepairRoutes } from './repairs.js';
import { registerPushRoutes, runPushSchedule, startPushScheduler } from './push.js';
import { staffCodesOn, trustedDevice, startStaffCode, registerStaffCodeRoutes } from './staff-codes.js';
import { runBackup, backupStatus, startBackups } from './backup.js';
import { registerSeoRoutes, renderPage } from './seo.js';
import {
  hashPassword,
  verifyPassword,
  checkPasswordStrength,
  cleanPermissions,
  publicUser,
  can,
  canSeeCost,
  canSeePrice,
  staffTypeOf,
  createSession,
  destroySession,
  destroyUserSessions,
  loadUser,
  requireAuth,
  requireAdmin,
  canDelete,
  perm,
  loginBlocked,
  loginFailed,
  loginSucceeded,
  hitLimit,
  limitWait,
} from './auth.js';

const app = express();
// Behind a hosting proxy (Render, Railway…) set TRUST_PROXY=1 so login limits see each visitor's real address.
app.set(
  'trust proxy',
  process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 'loopback',
);
app.disable('x-powered-by');
// Basic browser protections: no framing by other sites (clickjacking), no MIME sniffing.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  next();
});
app.use(
  express.json({
    limit: '5mb',
    // the WhatsApp webhook checks Meta's signature over the exact bytes received
    verify: (req, res, buf) => {
      if (req.url.startsWith('/api/whatsapp/')) req.rawBody = buf;
    },
  }),
); // shop logo + stamp images, ID / passport pictures of installment buyers
// Search engines: www → non-www redirect, /robots.txt, /sitemap.xml (seo.js)
registerSeoRoutes(app, { getStore: () => storeData(), getPages: () => storePages() });
// The installed apps' manifests: with the Santa hat icons during the holiday season (seasonal.js)
registerManifestRoutes(app, (f) => readFileSync(f, 'utf8'));
// Built React app (npm run build). index.html is not served from here: every page goes through
// renderPage below, which writes that page's title, description and search-engine tags into it.
app.use(
  express.static('client/dist', {
    index: false,
    setHeaders(res, file) {
      // file names in /assets change with every build, so browsers may keep them for a year
      if (/[\\/]assets[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }),
);
// Cloud mode (Turso): see what other servers saved before answering. A no-op with the local database.
app.use('/api', (req, res, next) => {
  cloudSync();
  next();
});
app.use(loadUser);

const validEmail = (v) => {
  const e = required(v, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address');
  return e;
};
const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const activeAdminCount = () =>
  db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;

/*
 * The super admin (developer) account. Set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD (and optionally
 * SUPERADMIN_NAME) in .env or the hosting panel: on start the account is created as an active admin
 * with the super admin mark. If an account with that email already exists it gets the mark (and is
 * made an active admin) but its password is left as it is, so the setting can stay without resetting it.
 */
function ensureSuperAdmin() {
  const email = String(process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  try {
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (u) {
      if (!u.super_admin || u.role !== 'admin' || u.status !== 'active') {
        db.prepare(
          "UPDATE users SET role = 'admin', status = 'active', staff_type = NULL, super_admin = 1 WHERE id = ?",
        ).run(u.id);
        console.log(`Super admin: ${email} marked as super admin`);
      }
      return;
    }
    const pw = String(process.env.SUPERADMIN_PASSWORD || '');
    checkPasswordStrength(pw);
    db.prepare(
      `INSERT INTO users (name, email, password_hash, role, status, permissions, super_admin, activity_seen_id)
       VALUES (?, ?, ?, 'admin', 'active', ?, 1, (SELECT COALESCE(MAX(id), 0) FROM activity))`,
    ).run(
      String(process.env.SUPERADMIN_NAME || '').trim() || 'Developer',
      email,
      hashPassword(pw),
      JSON.stringify(cleanPermissions()),
    );
    console.log(`Super admin: created ${email}`);
  } catch (e) {
    console.error('Super admin account not created:', e.message);
  }
}
ensureSuperAdmin();

/** Only the super admin may change, reset or delete a super admin account. */
const guardSuperAdmin = (req, u) => {
  if (u.super_admin && !req.user.super_admin)
    throw new Error("This is the developer's super admin account. Only the developer can change it.");
};

/* ================= AUTH (public) ================= */

// For the uptime monitor (e.g. UptimeRobot): answers "ok" only when the app AND the database work.
app.get('/api/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.set('Cache-Control', 'no-store').json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'down', reason: 'database' });
  }
});

app.get('/api/auth/status', (req, res) => {
  res.json({ loggedIn: Boolean(req.user), firstUser: userCount() === 0 });
});

app.post(
  '/api/auth/signup',
  wrap(async (req, res) => {
    const name = required(req.body.name, 'Name');
    const email = validEmail(req.body.email);
    checkPasswordStrength(req.body.password);
    // at most 5 sign-ups per connection per hour (each one emails the admin)
    if (limitWait(`signup:${req.ip}`))
      return res.status(429).json({ error: 'Too many sign-ups. Try again later.' });
    hitLimit(`signup:${req.ip}`, 5, 3600000, 3600000);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      throw new Error('An account with this email already exists');
    }
    // The very first account is the owner/admin. Everyone after that waits for approval.
    const first = userCount() === 0;
    const r = db
      .prepare(
        `
    INSERT INTO users (name, email, password_hash, role, status, permissions) VALUES (?, ?, ?, ?, ?, ?)
  `,
      )
      .run(
        name,
        email,
        hashPassword(req.body.password),
        first ? 'admin' : 'staff',
        first ? 'active' : 'pending',
        JSON.stringify(cleanPermissions()),
      );
    const user = { id: Number(r.lastInsertRowid), name, email };

    if (first) {
      logActivity(user, 'Created admin account');
      createSession(res, req, user.id);
      return res.status(201).json({ status: 'active', message: 'Admin account created' });
    }
    logActivity(user, 'Signed up (pending approval)');
    notifyNewSignup(user);
    res.status(201).json({
      status: 'pending',
      message: 'Account created. An admin must approve it before you can log in.',
    });
  }),
);

/**
 * One sign-in page for everyone: the email + password decide who it is. A staff / admin account
 * whose password matches goes to the staff login, otherwise a store customer account with that
 * email goes to the customer login (which may then ask for its WhatsApp code). The answer of a
 * staff login has `role`; a customer login answers `account` or `otp`.
 *
 * The staff lockout is checked BEFORE the staff password is tried, and every wrong staff password
 * counts towards it, even when the attempt then goes on to the customer login. Otherwise a store
 * account made with an admin's email would let someone guess the admin password without limit.
 */
app.post('/api/auth/signin', (req, res, next) => {
  const email = String(req.body?.email || '')
    .trim()
    .toLowerCase();
  const pw = String(req.body?.password || '');
  const u = email && db.prepare('SELECT password_hash FROM users WHERE email = ?').get(email);
  const who = { email, ip: req.ip };
  // this connection is locked out (too many wrong passwords): nothing is tried, staff or customer
  const wait = loginBlocked(who);
  if (wait)
    return res
      .status(429)
      .json({ error: `Too many failed attempts. Try again in ${wait} minute(s).` });
  const customer =
    email && db.prepare('SELECT 1 FROM shop_accounts WHERE lower(email) = ?').get(email);
  const staffOk =
    u && (verifyPassword(pw, u.password_hash) || verifyPassword(pw.trim(), u.password_hash));
  // a wrong staff password that goes on to the customer login still counts as a failed staff try
  // (when it goes to the staff login, that login records it itself)
  if (u && !staffOk && customer) loginFailed(who);
  const staff = staffOk || (u && !customer);
  req.body = { ...req.body, portal: undefined };
  req.url = staff ? '/api/auth/login' : '/api/shop/auth/login';
  next();
});

app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const email = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const key = { email, ip: req.ip };
    const wait = loginBlocked(key);
    if (wait)
      return res
        .status(429)
        .json({ error: `Too many failed attempts. Try again in ${wait} minute(s).` });

    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const pw = String(req.body.password || '');
    // Accept a password pasted with a stray space at the start or end.
    const pwOk = (p) => verifyPassword(p, u.password_hash) || verifyPassword(p.trim(), u.password_hash);
    if (!u || !pwOk(pw)) {
      loginFailed(key);
      return res.status(401).json({ error: 'Wrong email or password' });
    }
    loginSucceeded(key);
    // Admins and staff sign in through separate portals.
    if (req.body.portal === 'admin' && u.role !== 'admin') {
      return res
        .status(403)
        .json({ error: 'This is a staff account. Please use the Staff login.' });
    }
    if (req.body.portal === 'staff' && u.role === 'admin') {
      return res
        .status(403)
        .json({ error: 'This is an admin account. Please use the Admin login.' });
    }
    if (u.status === 'pending')
      return res.status(403).json({ error: 'Your account is waiting for admin approval.' });
    if (u.status === 'disabled')
      return res.status(403).json({ error: 'Your account has been disabled. Contact the admin.' });

    // 2-step sign-in: the password was right, now the code emailed to the account (staff-codes.js)
    if (staffCodesOn() && !trustedDevice(req, u.id)) return startStaffCode(res, u);
    staffSignIn(req, res, u);
  }),
);

/** Starts the staff / admin session (after the password, and the emailed code when that is on). */
function staffSignIn(req, res, u, how = '') {
  db.prepare("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?").run(u.id);
  createSession(res, req, u.id);
  logActivity(u, 'Logged in' + how);
  res.json(publicUser(u));
}
registerStaffCodeRoutes(app, {
  wrap,
  signIn: (req, res, u) => staffSignIn(req, res, u, ' (with emailed code)'),
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

/* ================= STOREFRONT (public, no login) ================= */

/** "LAPTOP", "laptop" and "Laptop" are one category on the store; ALL-CAPS or all-lower names get Title Case. */
function storeCategory(c) {
  const t = String(c || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!t) return 'Other';
  if (t === t.toUpperCase() || t === t.toLowerCase())
    return t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());
  return t;
}

/*
 * Pictures are served as separate, cached files instead of inside the product list, so the store opens
 * fast on a phone even with hundreds of products. The ?v= part changes when the picture changes.
 */
const STORE_IMG = {
  p: { table: 'stock', col: 'image', where: 'AND on_store = 1 AND length(image) > 0' },
  c: { table: 'categories', col: 'image', where: '' },
  b: { table: 'brands', col: 'logo', where: '' },
};
const storeImg = (kind, id, data) =>
  data
    ? `/api/store/img/${kind}/${id}?v=${data.length}-${encodeURIComponent(data.slice(-12))}`
    : null;

/** What a customer may see about a product: never cost, serials or the stock count. */
function storeItem(s, sale = saleActive()) {
  const status = stockStatus(s);
  // the holiday sale price while the sale is on (seasonal.js)
  const { price, old_price, off } = storePrice(s, sale);
  // the price crossed out: the shop's own earlier price, else the normal price during the sale
  const was = Math.max(s.compare_price || 0, old_price || 0);
  return {
    id: s.id,
    name: s.name,
    category: storeCategory(s.category),
    brand: s.brand,
    model: s.model,
    specs: s.specs,
    ram: s.ram,
    storage: s.storage,
    color: s.color,
    cpu: s.cpu,
    screen: s.screen,
    condition: s.item_condition || 'new',
    price,
    // only a higher earlier price counts as a discount
    compare_price: was > price ? was : null,
    old_price, // the normal price while a holiday sale price applies
    off, // holiday sale: percent off
    image: storeImg('p', s.id, s.image),
    warranty_months: hasFeature('warranty') ? s.warranty_months || 0 : 0,
    description: s.store_description || '',
    featured: Boolean(s.featured),
    status,
    left: null, // the exact stock count is never shown on the store
    sku: s.sku,
    added: (s.created_at || '').slice(0, 10),
    is_new:
      Boolean(s.created_at) &&
      Date.now() - new Date(s.created_at.replace(' ', 'T') + 'Z').getTime() < 21 * 86400000,
  };
}

/** Everything the public store shows (also what the chat assistant knows). */
function storeData() {
  const shop = shopInfo();
  const ratings = ratingMap(); // approved reviews: average stars per product
  const sale = saleActive();
  const items = db
    .prepare('SELECT * FROM stock WHERE on_store = 1 AND length(image) > 0 ORDER BY created_at DESC, id DESC')
    .all();
  // Units sold in the last 90 days, for "Top ranking" and "N sold" labels (only when Sales is on).
  const sold = {};
  if (hasFeature('sales')) {
    for (const r of db
      .prepare(
        `
      SELECT si.item_id, SUM(si.qty) AS n FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.voided = 0 AND s.created_at >= datetime('now', '-90 days') GROUP BY si.item_id
    `,
      )
      .all())
      sold[r.item_id] = r.n;
  }
  return {
    shop: {
      name: shop.shop_name,
      phone: shop.shop_phone,
      address: shop.shop_address,
      email: shop.shop_email,
      tin: shop.shop_tin,
      currency: shop.currency,
      logo: shop.shop_logo,
      tradeins: hasFeature('tradeins'),
    },
    payments: publicPayments(),
    pages: storePages(),
    season: publicSeason(shop.shop_name),
    products: items.map((s) => ({
      ...storeItem(s, sale),
      sold: sold[s.id] || 0,
      rating: ratings[s.id] || null,
    })),
    categories: db
      .prepare('SELECT id, name, image FROM categories ORDER BY name COLLATE NOCASE')
      .all()
      .map((c) => ({ name: c.name, image: storeImg('c', c.id, c.image) })),
    brands: db
      .prepare('SELECT id, name, logo FROM brands ORDER BY name COLLATE NOCASE')
      .all()
      .map((b) => ({ name: b.name, logo: storeImg('b', b.id, b.logo) })),
  };
}

app.get('/api/store', (req, res) => {
  syncBrands(); // products use the Brands list spelling before they are listed
  const data = storeData();
  data.shop.assistant = assistantEnabled() ? { name: assistantName() } : null;
  res.json(data);
});

app.get('/api/store/img/:kind/:id', (req, res) => {
  const t = STORE_IMG[req.params.kind];
  if (!t) return res.status(404).end();
  const data =
    db.prepare(`SELECT ${t.col} AS d FROM ${t.table} WHERE id = ? ${t.where}`).get(req.params.id)
      ?.d || '';
  const m = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(data);
  if (!m) return res.status(404).end();
  res
    .set('Content-Type', m[1])
    // an uploaded SVG can hold script: never let it run on this site
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    // the address changes whenever the picture changes, so it can be cached for good
    .set('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable')
    .send(Buffer.from(m[2], 'base64'));
});

/* ---------- information pages (FAQ, About, Delivery, Returns, Privacy, Terms, Contact) ---------- */
// Plain text the admin edits on Storefront › Store pages. "## " starts a heading, "- " a bullet;
// in the FAQ each question is a line starting with "Q: " followed by its answer.
const STORE_PAGE_KEYS = ['faq', 'about', 'contact', 'delivery', 'returns', 'privacy', 'terms'];
const STORE_PAGE_DEFAULTS = {
  faq: `Q: How do I place an order?
Add the products you want to your cart, open the cart and choose Checkout. Enter your name and phone number, choose pickup or delivery and how you want to pay, then confirm. You get an order number straight away.

Q: Is the stock shown on the website real?
Yes. The store is connected to our shop's stock system, so a product shown as available is in stock at the moment you see it. When only a few are left, the product page says how many.

Q: Can I collect my order at the shop?
Yes. Choose "Pick up" at checkout. We tell you when your order is ready; bring your order number with you.

Q: Do you deliver?
Yes. Choose "Delivery" at checkout and enter your address. We contact you to confirm the delivery cost and time before you pay.

Q: Can I get a discount or a quotation?
Use "Request a quote" on any product or at the bottom of the page. Tell us what you need and the quantity, and we send you our best price. Businesses can ask for a proforma invoice.

Q: I have a question about a product.
Call or WhatsApp us using the numbers on the Contact page. We can tell you more about specifications, condition and warranty before you buy.

Q: How do I follow my order?
After checkout you see your order page with its number and status. This browser remembers your recent orders, and the status updates when we confirm your payment, when the order is ready or on the way, and when it is completed.

Q: The product I want is not available.
Send us a quote request with the product you are looking for. We tell you if we can get it and when.`,
  about: `## Who we are
We sell laptops, phones, tablets, accessories and other electronics to homes and businesses.

## Why buy from us
- The stock on this website comes straight from our shop, so what you see is what we have.
- Every order is confirmed with you before payment.
- Products show their condition (brand new, refurbished or used) and their warranty.
- You can pick up at the shop or ask for delivery.`,
  contact: `We are happy to help with orders, quotations and product questions. Call, send us a WhatsApp message or an email, or visit the shop.`,
  delivery: `## Pickup
Choose "Pick up" at checkout. We let you know when your order is ready to collect. Please bring your order number.

## Delivery
Choose "Delivery" at checkout and enter your full address. We call you to confirm the delivery cost and time before you pay. You can follow your order on your order page; it shows "On the way to you" once it leaves the shop.

## Checking your order
Please check the products when you receive them, and contact us straight away if anything is missing or damaged.`,
  returns: `## Warranty
Products with a warranty show the warranty period on the product page and on your receipt. Keep your receipt: it is your proof of purchase.

## Warranty claims
If a product stops working during its warranty, contact us with your receipt number. We check the product and repair or replace it according to the warranty.

## Returns
If a product is not what you ordered or arrives damaged, contact us as soon as possible and we will put it right. Other returns are agreed case by case; please contact us before bringing a product back.`,
  privacy: `## What we collect
When you order or ask for a quote we keep your name, phone number, email (if you give it), delivery address (for deliveries), the products you order and the payment reference you send us.

## How we use it
Only to process and deliver your order, to contact you about it, for warranty and receipts, and to keep our accounts. We do not sell your information to anyone.

## On your device
This website keeps your cart and your recent order numbers in your own browser so you can find them again. You can clear them by clearing your browser data.

## Your choices
Contact us to see, correct or remove the information we hold about you, unless the law requires us to keep it (for example for receipts and accounts).`,
  terms: `## Prices
Prices are shown in the shop's currency and can change. The price that applies is the one confirmed in your order.

## Orders
An order is confirmed once we have checked your payment (or agreed payment on collection). If a product is no longer available we tell you and do not charge you for it.

## Payment
You can pay with the methods shown at checkout. For mobile money, send the exact amount to the number shown and enter the transaction ID on your order page.

## Cancellation
Contact us as soon as possible if you want to cancel. Orders that have not yet been handed over or sent can be cancelled.

## Warranty
Warranty applies as shown on the product page and on your receipt. See Returns and Warranty for details.`,
};
function storePages() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('store_pages') || '{}');
  } catch {}
  return Object.fromEntries(
    STORE_PAGE_KEYS.map((k) => [k, typeof saved[k] === 'string' ? saved[k] : STORE_PAGE_DEFAULTS[k]]),
  );
}

/* ---------- checkout & payment options ---------- */

const PAY_DEFAULTS = {
  mtn: { enabled: true, number: '', name: '' },
  airtel: { enabled: true, number: '', name: '' },
  card: { enabled: true },
};
const PAY_LABEL = { mtn: 'MTN Mobile Money', airtel: 'Airtel Money', card: 'Visa / Mastercard' };
function storePayments() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('store_payments') || '{}');
  } catch {}
  const out = {};
  for (const k of Object.keys(PAY_DEFAULTS)) out[k] = { ...PAY_DEFAULTS[k], ...(saved[k] || {}) };
  return out;
}
/** What customers see at checkout (only switched-on methods). */
function publicPayments() {
  const p = storePayments();
  return Object.entries(p)
    .filter(([, v]) => v.enabled)
    .map(([id, v]) => ({
      id,
      label: PAY_LABEL[id],
      number: v.number || '',
      name: v.name || '',
    }));
}

// Light spam protection: a few orders per IP per hour.
const orderHits = new Map();
function orderLimited(ip) {
  const now = Date.now();
  const list = (orderHits.get(ip) || []).filter((t) => now - t < 3600000);
  list.push(now);
  orderHits.set(ip, list);
  return list.length > 8;
}
const publicOrder = (o) => {
  const pay = publicPayments().find((p) => p.id === o.payment_method);
  return {
    order_no: o.order_no,
    status: o.status,
    created_at: o.created_at,
    customer_name: o.customer_name,
    fulfilment: o.fulfilment,
    items: JSON.parse(o.items),
    total: o.total,
    payment: {
      id: o.payment_method,
      label: PAY_LABEL[o.payment_method],
      number: pay?.number || '',
      name: pay?.name || '',
    },
    payment_ref: o.payment_ref,
  };
};

// Google sign-in, customer dashboard, order page and cancel / return / refund requests (customers.js).
registerCustomerRoutes(app, {
  publicOrder: (o) => publicOrder(o),
  moveOrder: (o, status, who) => moveOrder(o, status, who),
  payLabel: PAY_LABEL,
});
// orders with a deposit, placed on the storefront (public)
registerDepositStoreRoutes(app);

app.post(
  '/api/store/orders',
  wrap(async (req, res) => {
    if (orderLimited(req.ip))
      return res
        .status(429)
        .json({ error: 'Too many orders from this connection. Please call us instead.' });
    const b = req.body || {};
    const name = required(b.name, 'Your name').slice(0, 120);
    const phone = required(b.phone, 'Phone number').slice(0, 40);
    if (!/^[+\d][\d\s-]{6,}$/.test(phone)) throw new Error('Enter a valid phone number');
    const email = opt(b.email)?.slice(0, 160) ?? null;
    const fulfilment = b.fulfilment === 'delivery' ? 'delivery' : 'pickup';
    const address =
      fulfilment === 'delivery' ? required(b.address, 'Delivery address').slice(0, 300) : null;
    const methods = publicPayments().map((p) => p.id);
    if (!methods.includes(b.payment_method)) throw new Error('Choose how you want to pay');
    if (!Array.isArray(b.items) || !b.items.length) throw new Error('Your cart is empty');

    // Prices and availability always come from the database, never from the browser.
    const items = [];
    const seen = new Set();
    for (const line of b.items) {
      const s = db
        .prepare('SELECT * FROM stock WHERE id = ? AND on_store = 1 AND length(image) > 0')
        .get(Number(line.id));
      if (!s)
        throw new Error('A product in your cart is no longer available. Please refresh the page.');
      if (seen.has(s.id)) throw new Error(`${s.name} appears more than once in your cart`);
      seen.add(s.id);
      const qty = Number(line.qty);
      if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('Quantity must be a positive whole number');
      if (!(s.unit_price > 0))
        throw new Error(`${s.name} can't be ordered online. Please call us.`);
      // the holiday sale price while the sale is on
      items.push({ id: s.id, name: s.name, qty, price: storePrice(s).price });
    }
    const total = round2(items.reduce((t, i) => t + i.qty * i.price, 0));
    if (!Number.isFinite(total)) throw new Error('Order total is too large');
    const token = randomBytes(16).toString('hex');
    const r = db
      .prepare(
        `
    INSERT INTO online_orders (token, customer_name, phone, email, fulfilment, address, note, items, total, payment_method, account_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
      )
      .run(
        token,
        name,
        phone,
        email,
        fulfilment,
        address,
        opt(b.note)?.slice(0, 500) ?? null,
        JSON.stringify(items),
        total,
        b.payment_method,
        req.customer?.id ?? null, // signed in with Google: the order goes in their account
      );
    const orderNo = 'WEB-' + String(r.lastInsertRowid).padStart(5, '0');
    db.prepare('UPDATE online_orders SET order_no = ? WHERE id = ?').run(
      orderNo,
      r.lastInsertRowid,
    );
    const o = db.prepare('SELECT * FROM online_orders WHERE id = ?').get(r.lastInsertRowid);
    logActivity({ name: 'Online store' }, 'New online order', `${orderNo}: ${name}, ${total}`);
    db.prepare("INSERT INTO order_events (order_id, status) VALUES (?, 'new')").run(o.id);
    notifyCustomer(
      o,
      'Order received',
      `Thank you! We received your order ${orderNo} (${shopInfo().currency || ''} ${total}). Follow the link to pay, track it, or ask to cancel.`,
    );
    notifyNewOrder({ ...o, payment_label: PAY_LABEL[o.payment_method] }, shopInfo().currency);
    res.status(201).json({ ...publicOrder(o), token });
  }),
);

// The order page (GET /api/store/orders/:no) is in customers.js: the order link's secret token or the
// signed-in owner can see it.

app.post(
  '/api/store/orders/:no/payment',
  wrap((req, res) => {
    const o = orderFor(req);
    if (!o) return res.status(404).json({ error: 'Order not found' });
    if (o.status !== 'new') throw new Error('This order has already been processed');
    const ref = required(req.body.ref, 'Transaction ID').slice(0, 80);
    db.prepare(
      "UPDATE online_orders SET payment_ref = ?, payer_phone = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    ).run(ref, opt(req.body.payer_phone)?.slice(0, 40) ?? null, o.id);
    logActivity({ name: 'Online store' }, 'Payment reference sent', `${o.order_no}: ${ref}`);
    res.json(publicOrder(db.prepare('SELECT * FROM online_orders WHERE id = ?').get(o.id)));
  }),
);

app.get('/api/store/products/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM stock WHERE id = ? AND on_store = 1 AND length(image) > 0').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'This product is no longer available' });
  res.json(storeItem(s));
});

registerAssistantRoutes(app, { storeData });
registerReviewStoreRoutes(app);

/* ======== everything below requires a logged-in, active user ======== */
// Vercel Cron calls this once a day (see vercel.json). Vercel sends "Authorization: Bearer <CRON_SECRET>".
app.get(
  '/api/cron/daily',
  wrap(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      return res.status(401).json({ error: 'Not allowed' });
    }
    const digest = await runDailyDigest({ force: true });
    // Vercel has no timers: the daily backup is made and emailed here
    const backup = CLOUD_DB && smtpReady() ? await runBackup() : undefined;
    res.json({
      digest,
      backup: backup && (backup.error || backup.email_error || 'emailed'),
      reminders: await runCustomerReminders({ force: true }),
      push: await runPushSchedule({ only: 'morning' }),
    });
  }),
);
// Vercel Cron, in the evening: the day's summary notification for admins.
app.get(
  '/api/cron/evening',
  wrap(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      return res.status(401).json({ error: 'Not allowed' });
    }
    res.json(await runPushSchedule({ only: 'evening' }));
  }),
);

app.use('/api', requireAuth);
// Deletes and sale voids can be undone by the admin for 72 hours (Activity › Recently deleted).
// Sellers and technicians may not delete or void anything (their own chat messages excepted).
app.use('/api', (req, res, next) => {
  const path = req.originalUrl.split('?')[0];
  const isVoid = req.method === 'POST' && /^\/api\/sales\/\d+\/void$/.test(path);
  if ((req.method === 'DELETE' || isVoid) && !path.startsWith('/api/chat/') && !canDelete(req.user))
    return res.status(403).json({ error: 'Only the admin or an accountant can delete or void' });
  next();
});
app.use('/api', recordDeletes);

app.get('/api/me', (req, res) =>
  res.json({ ...req.user, features: getFeatures(), dashboard_unlocked: Boolean(req.dashUnlocked) }),
);

/*
 * Dashboard lock: a sign-in opens on Sales, and the dashboard / analytics (company money) open only
 * after the person types their sign-in password again, every time one is opened: the app locks it
 * again (POST /api/auth/lock) as soon as the person leaves that page. 5 wrong passwords lock the check
 * for 15 minutes.
 */
app.post(
  '/api/auth/unlock',
  wrap((req, res) => {
    if (!canSeeDashboard(req.user))
      return res.status(403).json({ error: 'The dashboard is for the admin, accountants and technicians' });
    const key = `unlock:${req.user.id}`;
    const wait = limitWait(key);
    if (wait)
      return res
        .status(429)
        .json({ error: `Too many wrong passwords. Try again in ${wait} minute(s).` });
    const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    const pw = String(req.body?.password || '');
    if (!pw || !(verifyPassword(pw, u.password_hash) || verifyPassword(pw.trim(), u.password_hash))) {
      hitLimit(key, 5);
      return res.status(401).json({ error: 'Wrong password' });
    }
    db.prepare('DELETE FROM rate_limits WHERE key = ?').run(key);
    db.prepare('UPDATE sessions SET unlocked = 1 WHERE token_hash = ?').run(req.sessionHash);
    res.json({ ok: true });
  }),
);

app.post('/api/auth/lock', (req, res) => {
  db.prepare('UPDATE sessions SET unlocked = 0 WHERE token_hash = ?').run(req.sessionHash);
  res.json({ ok: true });
});

/** Dashboard, analytics and cash book: the password must have been typed again in this session. */
const requireUnlocked = (req, res, next) =>
  req.dashUnlocked
    ? next()
    : res.status(423).json({ error: 'Enter your password to open the dashboard', locked: true });

const { createSale } = registerShopRoutes(app, { newStockItem });
registerPushRoutes(app);
registerChatRoutes(app);
registerRepairRoutes(app);
registerDepositRoutes(app, createSale);
registerRequestAdminRoutes(app, { moveOrder: (o, status, who) => moveOrder(o, status, who) });

app.post(
  '/api/me/password',
  wrap((req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!verifyPassword(String(req.body.current || ''), u.password_hash))
      throw new Error('Current password is wrong');
    checkPasswordStrength(req.body.password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(req.body.password),
      u.id,
    );
    destroyUserSessions(u.id); // log out other devices
    createSession(res, req, u.id); // keep this one logged in
    logActivity(req.user, 'Changed own password');
    res.json({ ok: true });
  }),
);

// Everyone can change their own username and photo. Admins can also change their own login email
// (with their current password, so an unlocked screen isn't enough to take the account over).
app.put(
  '/api/me/profile',
  wrap((req, res) => {
    const name = required(req.body.name, 'Username');
    if (name.length > 80) throw new Error('Username must be 80 characters or fewer');
    const image = req.body.profile_image ? String(req.body.profile_image) : null;
    if (
      image &&
      (image.length > 400000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))
    ) {
      throw new Error('The photo is too large or not a valid image');
    }
    const before = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    let email = before.email;
    if (req.body.email !== undefined && req.user.role === 'admin') {
      email = validEmail(req.body.email);
      if (email !== before.email.toLowerCase()) {
        if (!verifyPassword(String(req.body.current_password || ''), before.password_hash))
          throw new Error('Enter your current password to change your email');
        if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, before.id))
          throw new Error('That email is already used by another account');
      } else email = before.email;
    }
    db.prepare('UPDATE users SET name = ?, profile_image = ?, email = ? WHERE id = ?').run(
      name,
      image,
      email,
      req.user.id,
    );
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    logActivity(
      user,
      'Updated own profile',
      email !== before.email ? `email changed to ${email}` : '',
    );
    res.json({ ...publicUser(user), features: getFeatures() });
  }),
);

/* ================= STOCK ================= */

const getItem = (id) => db.prepare('SELECT * FROM stock WHERE id = ?').get(id);
const CONDITIONS = ['new', 'refurbished', 'used'];

/** Validated stock fields. Each price can only be set by someone allowed to see it. */
function itemFields(b, before, user) {
  const image = b.image ? String(b.image) : null;
  if (image && (!image.startsWith('data:image/') || image.length > 400000))
    throw new Error('The photo is too large or not an image');
  const device = DEVICE_TYPES.includes(b.device_type) ? b.device_type : null;
  // Someone who can't see a price can't change it either: it keeps its saved value.
  const price = canSeePrice(user)
    ? num(b.unit_price ?? 0, 'Selling price')
    : (before?.unit_price ?? 0);
  return [
    required(b.name, 'Name'),
    opt(b.sku),
    opt(b.category),
    opt(b.unit) || 'pcs',
    price,
    num(b.low_threshold ?? 5, 'Low level'),
    canonicalBrand(b.brand),
    opt(b.model),
    opt(b.specs),
    CONDITIONS.includes(b.item_condition) ? b.item_condition : 'new',
    canSeeCost(user) ? num(b.cost_price ?? 0, 'Buying price') : (before?.cost_price ?? 0),
    image,
    Math.round(num(b.warranty_months ?? 0, 'Warranty months')),
    b.track_serials && b.track_serials !== '0' ? 1 : 0,
    truthy(b.on_store) && Number(price) > 0 ? 1 : 0,
    opt(b.store_description)?.slice(0, 3000) ?? null,
    // Device specs only apply when a device type is chosen.
    ...SPEC_COLS.map((c) => (device ? (opt(b[c])?.slice(0, 80) ?? null) : null)),
    device,
  ];
}
const truthy = (v) => Boolean(v) && v !== '0' && v !== 'false';

/**
 * A new stock product from the same fields as Stock › Add product (brand, model, category, device specs,
 * warranty, photo, online store…), made while recording a purchase or a loan of a product.
 * `cost` (buying price per unit) and `price` (selling price) are set by the purchase / loan, whoever
 * records it. Quantity starts at 0 (or `qty`); serial numbers are added by the caller.
 */
function newStockItem(b, user, { cost, price, qty = 0 }) {
  const fields = itemFields({ ...b, unit_price: price }, null, user);
  fields[4] = round2(num(price || 0, 'Selling price'));
  fields[10] = round2(cost);
  fields[14] = truthy(b.on_store) && fields[4] > 0 ? 1 : 0;
  const r = db
    .prepare(`INSERT INTO stock (${ITEM_COLS}, quantity) VALUES (${fields.map(() => '?').join(', ')}, ?)`)
    .run(...fields, qty);
  return getItem(r.lastInsertRowid);
}
const SPEC_COLS = ['ram', 'storage', 'color', 'cpu', 'screen'];
const DEVICE_TYPES = ['computer', 'phone', 'tablet', 'watch', 'screen', 'other'];
const ITEM_COLS =
  'name, sku, category, unit, unit_price, low_threshold, brand, model, specs, item_condition, cost_price, image, warranty_months, track_serials, on_store, store_description, ' +
  SPEC_COLS.join(', ') +
  ', device_type';

// Storefront staff need the product list too.
const stockOrStore = (req, res, next) =>
  can(req.user, 'stock') || can(req.user, 'storefront')
    ? next()
    : res.status(403).json({ error: "You don't have view access to stock" });
app.get('/api/stock', stockOrStore, (req, res) => {
  const rows = db.prepare('SELECT * FROM stock ORDER BY name COLLATE NOCASE').all();
  res.json(rows.map((s) => publicItem(req.user, s)));
});

// Show / hide many products on the storefront at once. Items without a selling price are never listed.
app.put(
  '/api/stock/store-bulk',
  perm('storefront', 'edit'),
  wrap((req, res) => {
    const on = truthy(req.body.on_store) ? 1 : 0;
    const ids = Array.isArray(req.body.ids)
      ? req.body.ids.map(Number).filter(Number.isInteger)
      : null;
    const rows = ids ? ids.map(getItem).filter(Boolean) : db.prepare('SELECT * FROM stock').all();
    const skipped = on ? rows.filter((r) => !(r.unit_price > 0)) : [];
    const change = rows.filter((r) => !skipped.includes(r) && r.on_store !== on);
    const upd = db.prepare(
      "UPDATE stock SET on_store = ?, updated_at = datetime('now') WHERE id = ?",
    );
    transaction(() => {
      for (const r of change) upd.run(on, r.id);
    });
    if (change.length)
      logActivity(
        req.user,
        on ? 'Listed on storefront' : 'Removed from storefront',
        `${change.length} product(s)`,
      );
    res.json({ changed: change.length, skipped: skipped.map((r) => ({ id: r.id, name: r.name })) });
  }),
);

// Workshop technicians (repairs edit) may add spare parts and receive stock, without full stock access.
const stockOrWorkshop = (req, res, next) =>
  can(req.user, 'stock', 'edit') || can(req.user, 'repairs', 'edit')
    ? next()
    : res.status(403).json({ error: "You don't have edit access to stock" });
const fromWorkshop = (req) => !can(req.user, 'stock', 'edit');

const storeAuto = () => getSetting('store_auto', '1') !== '0';

app.post(
  '/api/stock',
  stockOrWorkshop,
  wrap(async (req, res) => {
    const b = { ...req.body };
    if (fromWorkshop(req)) b.on_store = false; // the storefront is not part of the workshop
    // When the form doesn't say, follow Settings › "List new products on the online store automatically".
    if (b.on_store === undefined) b.on_store = storeAuto() && Number(b.unit_price) > 0;
    const fields = itemFields(b, null, req.user);
    const tracking = hasFeature('serials') && fields[13] === 1;
    const serials = tracking ? parseSerials(b.serials) : null;
    const qty = tracking ? serials.length : num(b.quantity ?? 0, 'Quantity');
    const item = transaction(() => {
      const r = db
        .prepare(
          `INSERT INTO stock (${ITEM_COLS}, quantity) VALUES (${fields.map(() => '?').join(', ')}, ?)`,
        )
        .run(...fields, qty);
      const it = getItem(r.lastInsertRowid);
      if (serials?.length)
        addSerials(it, serials, { cost: it.cost_price, source: 'Opening stock' });
      recordMovement(
        it,
        it.quantity,
        fromWorkshop(req) || b.workshop ? 'Opening stock (workshop)' : 'Opening stock',
        req.user,
      );
      return it;
    });
    logActivity(req.user, 'Added stock item', `${item.name} (qty ${item.quantity} ${item.unit})`);
    await stockChanged(null, item);
    res.status(201).json(publicItem(req.user, item));
  }),
);

// Bulk import from a JSON catalogue. preview = true only checks the file and returns what would be added.
app.post(
  '/api/stock/import',
  perm('stock', 'edit'),
  wrap(async (req, res) => {
    const b = req.body || {};
    const opts = {
      qty: b.quantity ?? 5,
      usdRate: truthy(b.convert_usd) ? Number(b.usd_rate) || 0 : 0,
      onStore: truthy(b.on_store),
    };
    if (opts.usdRate < 0) throw new Error('Exchange rate must be positive');
    if (truthy(b.preview)) {
      const plan = planImport(b.data, opts);
      return res.json(
        plan.map(({ name, sku, price, original, quantity, category, onStore, skip, imageUrl }) => ({
          name,
          sku,
          price,
          original,
          quantity,
          category,
          on_store: onStore,
          skip,
          has_image: Boolean(imageUrl),
        })),
      );
    }
    res.json(await runImport(b.data, opts, req.user));
  }),
);

app.put(
  '/api/stock/:id',
  perm('stock', 'edit'),
  wrap(async (req, res) => {
    const before = getItem(req.params.id);
    if (!before) return res.status(404).json({ error: 'Item not found' });
    const b = { ...before, ...req.body };
    const fields = itemFields(b, before, req.user);
    // Serial-tracked items change quantity only through stock in/out, sales and purchases.
    // quantity_was = what the edit form showed: only the change typed in is applied, so a sale made
    // while the form was open is not undone.
    let qty;
    if (hasFeature('serials') && fields[13] === 1) qty = before.quantity;
    else {
      const typed = num(b.quantity, 'Quantity');
      const was = req.body.quantity_was;
      qty =
        was === undefined || was === null || was === ''
          ? typed
          : round2(before.quantity + typed - num(was, 'Quantity'));
      if (qty < 0) throw new Error(`Only ${before.quantity} ${before.unit} left in stock now`);
    }
    db.prepare(
      `
    UPDATE stock SET name=?, sku=?, category=?, unit=?, unit_price=?, low_threshold=?, brand=?, model=?, specs=?,
      item_condition=?, cost_price=?, image=?, warranty_months=?, track_serials=?, on_store=?, store_description=?,
      ${SPEC_COLS.map((c) => c + '=?').join(', ')}, device_type=?, quantity=?, updated_at=datetime('now')
    WHERE id=?
  `,
    ).run(...fields, qty, before.id);
    const after = getItem(before.id);
    recordMovement(after, after.quantity - before.quantity, 'Correction', req.user);
    logActivity(
      req.user,
      'Updated stock item',
      `${after.name}${before.quantity !== after.quantity ? ` (qty ${before.quantity} → ${after.quantity})` : ''}`,
    );
    await stockChanged(before, after);
    res.json(publicItem(req.user, after));
  }),
);

// Quick +/- adjustment (e.g. received 20, damaged 1). Serial-tracked items need the serial numbers.
app.post(
  '/api/stock/:id/adjust',
  stockOrWorkshop,
  wrap(async (req, res) => {
    const before = getItem(req.params.id);
    if (!before) return res.status(404).json({ error: 'Item not found' });
    let change = Number(req.body.change);
    if (fromWorkshop(req) && !(change > 0))
      throw new Error(
        'From the workshop you can only add stock. Parts used on a job are taken out from the repair ticket.',
      );
    const reason =
      (String(req.body.reason || '')
        .trim()
        .slice(0, 60) || (change > 0 ? 'Received' : 'Sold')) +
      (req.body.workshop ? ' (workshop)' : '');
    const tracking = hasFeature('serials') && before.track_serials;
    transaction(() => {
      if (tracking && change > 0) {
        const serials = parseSerials(req.body.serials);
        if (!serials.length) throw new Error('Enter the serial number of each unit (one per line)');
        change = serials.length;
        addSerials(before, serials, { cost: before.cost_price, source: reason });
      } else if (tracking && change < 0) {
        const ids = [...new Set(req.body.serial_ids || [])];
        if (!ids.length) throw new Error('Choose which serial number(s) are going out');
        for (const id of ids) {
          const r = db
            .prepare(
              "UPDATE serials SET status = 'removed', notes = ? WHERE id = ? AND item_id = ? AND status = 'in_stock'",
            )
            .run(reason, id, before.id);
          if (!r.changes) throw new Error('A chosen serial is not in stock');
        }
        change = -ids.length;
      }
      if (!Number.isFinite(change) || change === 0)
        throw new Error('Change must be a non-zero number');
      // relative change, refused if it would go below zero at this moment (not at the time of reading)
      const r = db
        .prepare(
          `UPDATE stock SET quantity = quantity + ?, updated_at=datetime('now') WHERE id=? AND quantity + ? >= 0`,
        )
        .run(change, before.id, change);
      if (!r.changes)
        throw new Error(`Only ${getItem(before.id).quantity} ${before.unit} in stock`);
    });
    const after = getItem(before.id);
    recordMovement(after, change, reason, req.user);
    logActivity(
      req.user,
      change > 0 ? 'Stock in' : 'Stock out',
      `${after.name}: ${change > 0 ? '+' : ''}${change} ${after.unit} (${reason}, now ${after.quantity})`,
    );
    await stockChanged(before, after);
    res.json(publicItem(req.user, after));
  }),
);

app.get('/api/stock/:id/movements', perm('stock', 'view'), (req, res) => {
  res.json(
    db
      .prepare('SELECT * FROM stock_movements WHERE item_id = ? ORDER BY id DESC LIMIT 200')
      .all(req.params.id)
      .map(({ unit_price, ...m }) => (canSeePrice(req.user) ? { ...m, unit_price } : m)),
  );
});

// Open online orders (new / paid / ready) that contain a product: at most 3, for error messages.
// Done in JavaScript, not SQL, so it works the same on SQLite and MySQL.
function openOrdersWith(itemId) {
  const out = [];
  for (const o of db
    .prepare("SELECT order_no, items FROM online_orders WHERE status IN ('new','paid','ready') ORDER BY id")
    .all()) {
    let items = [];
    try {
      items = JSON.parse(o.items || '[]');
    } catch {}
    if (Array.isArray(items) && items.some((x) => Number(x?.id) === Number(itemId))) out.push(o);
    if (out.length === 3) break;
  }
  return out;
}

app.delete('/api/stock/:id', perm('stock', 'edit'), (req, res) => {
  const item = getItem(req.params.id);
  // An online order still being handled needs the product to be completed or cancelled properly.
  const open = item
    ? openOrdersWith(item.id)
    : [];

  if (open.length)
    return res.status(400).json({
      error: `"${item.name}" is in open online order(s) ${open.map((o) => o.order_no).join(', ')}. Complete or cancel them first, or hide the product from the store instead.`,
    });
  if (item) {
    db.prepare('DELETE FROM stock WHERE id = ?').run(item.id);
    logActivity(req.user, 'Deleted stock item', item.name);
  }
  res.json({ ok: true });
});

// Storefront switch + description, without touching anything else on the item.
app.put(
  '/api/stock/:id/store',
  perm('storefront', 'edit'),
  wrap((req, res) => {
    const item = getItem(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    const on = req.body.on_store === undefined ? item.on_store : truthy(req.body.on_store) ? 1 : 0;
    if (on && !(item.unit_price > 0))
      throw new Error(
        `Give "${item.name}" a selling price in Stock before showing it on the store`,
      );
    const desc =
      req.body.store_description === undefined
        ? item.store_description
        : (opt(req.body.store_description)?.slice(0, 3000) ?? null);
    const image =
      req.body.image === undefined ? item.image : req.body.image ? String(req.body.image) : null;
    if (image && (!image.startsWith('data:image/') || image.length > 400000))
      throw new Error('The photo is too large or not an image');
    const featured =
      req.body.featured === undefined ? item.featured || 0 : truthy(req.body.featured) ? 1 : 0;
    let compare = item.compare_price ?? null;
    if (req.body.compare_price !== undefined) {
      compare = req.body.compare_price === '' || req.body.compare_price == null ? null : Number(req.body.compare_price);
      if (compare !== null && !(Number.isFinite(compare) && compare >= 0))
        throw new Error('The price before discount must be a number');
      if (compare === 0) compare = null;
    }
    // holiday sale price: empty or 0 = no sale price; customers see it only while the sale is on
    let salePrice = item.sale_price || 0;
    if (req.body.sale_price !== undefined) {
      salePrice = req.body.sale_price === '' || req.body.sale_price == null ? 0 : Number(req.body.sale_price);
      if (!Number.isFinite(salePrice) || salePrice < 0) throw new Error('Enter a valid sale price');
      salePrice = round2(salePrice);
      if (salePrice && salePrice >= (item.unit_price || 0))
        throw new Error(`The sale price must be lower than the normal price (${item.unit_price || 0})`);
    }
    db.prepare(
      "UPDATE stock SET on_store = ?, store_description = ?, image = ?, featured = ?, compare_price = ?, sale_price = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(on, desc, image, featured, compare, salePrice, item.id);
    if (salePrice !== (item.sale_price || 0))
      logActivity(req.user, salePrice ? 'Set holiday sale price' : 'Removed holiday sale price', `${item.name}${salePrice ? ': ' + salePrice : ''}`);
    if (on !== item.on_store)
      logActivity(req.user, on ? 'Listed on storefront' : 'Removed from storefront', item.name);
    if (featured !== (item.featured || 0))
      logActivity(req.user, featured ? 'Featured on storefront' : 'No longer featured', item.name);
    res.json(publicItem(req.user, getItem(item.id)));
  }),
);

/* ======== BRANDS (name + optional logo, shown on the storefront) ======== */

const getBrand = (id) => db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
const tidyBrand = (b) =>
  String(b || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 60);
/**
 * Brands typed on products (older items, imports, trade-ins) join the list, and products use the list's spelling:
 * "hp" or "Hp" on a product becomes "HP".
 */
function syncBrands() {
  const find = db.prepare('SELECT name FROM brands WHERE name = ?');
  const add = db.prepare('INSERT OR IGNORE INTO brands (name) VALUES (?)');
  const fix = db.prepare(
    "UPDATE stock SET brand = ?, updated_at = datetime('now') WHERE brand = ? COLLATE NOCASE AND brand <> ?",
  );
  for (const { b } of db
    .prepare("SELECT DISTINCT brand AS b FROM stock WHERE brand IS NOT NULL AND TRIM(brand) <> ''")
    .all()) {
    const name = tidyBrand(b);
    const known = find.get(name);
    if (!known) add.run(name);
    const canonical = known?.name || name;
    if (b !== canonical) fix.run(canonical, b, canonical);
  }
}
/** The list's spelling of a brand typed on a form or in an import ("dell" → "Dell"); new brands are kept as typed. */
function canonicalBrand(b) {
  const name = tidyBrand(b);
  if (!name) return null;
  return db.prepare('SELECT name FROM brands WHERE name = ?').get(name)?.name || name;
}
function brandFields(b) {
  const name = tidyBrand(required(b.name, 'Name'));
  const logo = b.logo ? String(b.logo) : null;
  if (logo && (!logo.startsWith('data:image/') || logo.length > 300000))
    throw new Error('The logo is too large or not an image');
  return { name, logo };
}
const brandCount = (name) =>
  db.prepare('SELECT COUNT(*) AS n FROM stock WHERE brand = ? COLLATE NOCASE').get(name).n;

app.get('/api/brands', stockOrStore, (req, res) => {
  syncBrands();
  res.json(
    db
      .prepare(
        `
    SELECT b.*, (SELECT COUNT(*) FROM stock s WHERE s.brand = b.name COLLATE NOCASE) AS products,
      (SELECT COUNT(*) FROM stock s WHERE s.brand = b.name COLLATE NOCASE AND s.on_store = 1 AND length(s.image) > 0) AS on_store
    FROM brands b ORDER BY b.name COLLATE NOCASE
  `,
      )
      .all(),
  );
});
// Just the names, for brand pickers in other sections (trade-ins, workshop…).
app.get('/api/brands/names', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  res.json(
    db
      .prepare('SELECT name FROM brands ORDER BY name COLLATE NOCASE')
      .all()
      .map((r) => r.name),
  );
});

app.post(
  '/api/brands',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const { name, logo } = brandFields(req.body || {});
    const existing = db.prepare('SELECT name FROM brands WHERE name = ?').get(name);
    if (existing) throw new Error(`There is already a brand called "${existing.name}"`);
    const r = db.prepare('INSERT INTO brands (name, logo) VALUES (?, ?)').run(name, logo);
    logActivity(req.user, 'Added brand', name);
    res.status(201).json(getBrand(r.lastInsertRowid));
  }),
);

// Renaming changes the brand on every product; renaming onto an existing brand merges the two (with merge: true).
app.put(
  '/api/brands/:id',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const before = getBrand(req.params.id);
    if (!before) return res.status(404).json({ error: 'Brand not found' });
    const { name, logo } = brandFields({ ...before, ...req.body });
    const clash = db
      .prepare('SELECT * FROM brands WHERE name = ? AND id <> ?')
      .get(name, before.id);
    if (clash && !truthy(req.body.merge)) {
      return res
        .status(409)
        .json({ error: `There is already a brand called "${clash.name}"`, merge_into: clash.name });
    }
    if (clash) {
      const n = brandCount(before.name);
      transaction(() => {
        db.prepare(
          "UPDATE stock SET brand = ?, updated_at = datetime('now') WHERE brand = ? COLLATE NOCASE",
        ).run(clash.name, before.name);
        db.prepare('DELETE FROM brands WHERE id = ?').run(before.id);
        if (!clash.logo && logo)
          db.prepare('UPDATE brands SET logo = ? WHERE id = ?').run(logo, clash.id);
      });
      logActivity(req.user, 'Merged brands', `${before.name} → ${clash.name} (${n} product(s))`);
      return res.json(getBrand(clash.id));
    }
    transaction(() => {
      db.prepare('UPDATE brands SET name = ?, logo = ? WHERE id = ?').run(name, logo, before.id);
      if (name !== before.name)
        db.prepare(
          "UPDATE stock SET brand = ?, updated_at = datetime('now') WHERE brand = ? COLLATE NOCASE",
        ).run(name, before.name);
    });
    logActivity(
      req.user,
      'Updated brand',
      name === before.name ? name : `${before.name} → ${name}`,
    );
    res.json(getBrand(before.id));
  }),
);

// Products of a deleted brand are kept, with no brand.
app.delete(
  '/api/brands/:id',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const b = getBrand(req.params.id);
    if (b) {
      const n = brandCount(b.name);
      transaction(() => {
        db.prepare(
          "UPDATE stock SET brand = NULL, updated_at = datetime('now') WHERE brand = ? COLLATE NOCASE",
        ).run(b.name);
        db.prepare('DELETE FROM brands WHERE id = ?').run(b.id);
      });
      logActivity(
        req.user,
        'Deleted brand',
        `${b.name}${n ? ` (${n} product(s) now have no brand)` : ''}`,
      );
    }
    res.json({ ok: true });
  }),
);

/* ======== PRODUCT CATEGORIES (name + picture, shown on the storefront) ======== */

const getCategory = (id) => db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
/** Categories typed on products (older items, imports) are added to the list so they can be given a picture. */
function syncCategories() {
  const add = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
  const names = db
    .prepare(
      "SELECT DISTINCT TRIM(category) AS c FROM stock WHERE category IS NOT NULL AND TRIM(category) <> ''",
    )
    .all();
  for (const { c } of names) add.run(storeCategory(c));
}
function categoryFields(b) {
  const name = storeCategory(required(b.name, 'Name')).slice(0, 60);
  const image = b.image ? String(b.image) : null;
  if (!image) throw new Error('Add a picture for the category. It is shown on the online store.');
  if (!image.startsWith('data:image/') || image.length > 400000)
    throw new Error('The picture is too large or not an image');
  return { name, image };
}
const productCount = (name) =>
  db.prepare('SELECT COUNT(*) AS n FROM stock WHERE category = ? COLLATE NOCASE').get(name).n;

app.get('/api/categories', stockOrStore, (req, res) => {
  syncCategories();
  const rows = db
    .prepare(
      `
    SELECT c.*, (SELECT COUNT(*) FROM stock s WHERE s.category = c.name COLLATE NOCASE) AS products,
      (SELECT COUNT(*) FROM stock s WHERE s.category = c.name COLLATE NOCASE AND s.on_store = 1 AND length(s.image) > 0) AS on_store
    FROM categories c ORDER BY c.name COLLATE NOCASE
  `,
    )
    .all();
  res.json(rows);
});

app.post(
  '/api/categories',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const { name, image } = categoryFields(req.body || {});
    if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(name))
      throw new Error(`There is already a category called "${name}"`);
    const r = db.prepare('INSERT INTO categories (name, image) VALUES (?, ?)').run(name, image);
    logActivity(req.user, 'Added category', name);
    res.status(201).json(getCategory(r.lastInsertRowid));
  }),
);

// Renaming moves every product in the old category to the new name.
app.put(
  '/api/categories/:id',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const before = getCategory(req.params.id);
    if (!before) return res.status(404).json({ error: 'Category not found' });
    const { name, image } = categoryFields({ ...before, ...req.body });
    const clash = db
      .prepare('SELECT * FROM categories WHERE name = ? AND id <> ?')
      .get(name, before.id);
    if (clash && !truthy(req.body.merge)) {
      return res.status(409).json({
        error: `There is already a category called "${clash.name}"`,
        merge_into: clash.name,
      });
    }
    // Merge: e.g. "Laptop" renamed to "Laptops" moves its products there and removes the duplicate.
    if (clash) {
      const n = productCount(before.name);
      transaction(() => {
        db.prepare(
          "UPDATE stock SET category = ?, updated_at = datetime('now') WHERE category = ? COLLATE NOCASE",
        ).run(clash.name, before.name);
        db.prepare('DELETE FROM categories WHERE id = ?').run(before.id);
        if (!clash.image)
          db.prepare('UPDATE categories SET image = ? WHERE id = ?').run(image, clash.id);
      });
      logActivity(
        req.user,
        'Merged categories',
        `${before.name} → ${clash.name} (${n} product(s))`,
      );
      return res.json(getCategory(clash.id));
    }
    transaction(() => {
      db.prepare('UPDATE categories SET name = ?, image = ? WHERE id = ?').run(
        name,
        image,
        before.id,
      );
      if (name !== before.name) {
        db.prepare(
          "UPDATE stock SET category = ?, updated_at = datetime('now') WHERE category = ? COLLATE NOCASE",
        ).run(name, before.name);
      }
    });
    logActivity(
      req.user,
      'Updated category',
      name === before.name ? name : `${before.name} → ${name}`,
    );
    res.json(getCategory(before.id));
  }),
);

// Products in a deleted category are kept, with no category.
app.delete(
  '/api/categories/:id',
  perm('stock', 'edit'),
  wrap((req, res) => {
    const cat = getCategory(req.params.id);
    if (cat) {
      const n = productCount(cat.name);
      transaction(() => {
        db.prepare(
          "UPDATE stock SET category = NULL, updated_at = datetime('now') WHERE category = ? COLLATE NOCASE",
        ).run(cat.name);
        db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
      });
      logActivity(
        req.user,
        'Deleted category',
        `${cat.name}${n ? ` (${n} product(s) now have no category)` : ''}`,
      );
    }
    res.json({ ok: true });
  }),
);

/* ======== LOANS (I owe) & CREDITS (owed to me) ======== */

const scopeOf = (d) => d?.scope || 'business';

/**
 * Loans & credits routes. Business ones (/api/loans, /api/credits) follow staff permissions;
 * personal ones (/api/personal/loans, /api/personal/credits) are for the admin only.
 */
function registerDebtRoutes(kind, scope) {
  const personal = scope === 'personal';
  const base = personal ? `/api/personal/${kind}s` : `/api/${kind}s`;
  const mod = `${kind}s`;
  const label = (personal ? 'personal ' : '') + kind;
  const guard = (level) => (personal ? requireAdmin : perm(mod, level));
  const mine = (d) => d && d.kind === kind && scopeOf(d) === scope;

  app.get(base, guard('view'), (req, res) => {
    const rows = listDebts(kind, scope);
    if (kind === 'credit' && !personal) return res.json(withCreditItems(rows, req.user));
    if (kind === 'loan' && !personal) return res.json(withLoanStock(rows, req.user));
    res.json(rows);
  });

  app.post(
    base,
    guard('edit'),
    wrap(async (req, res) => {
      const b = req.body;
      const amount = num(b.amount, 'Amount', { min: 0.01 });
      // Business loan of a product: the product goes into stock, bought at the loan price.
      const toStock = kind === 'loan' && !personal && opt(b.product);
      // more products in the same loan ("Add another product"): each has its own name, quantity and price
      const extras =
        toStock && Array.isArray(b.more_items)
          ? b.more_items.filter((x) => x && typeof x === 'object' && (opt(x.product) || Number(x.amount) > 0))
          : [];
      const multi = extras.length > 0;
      const lines = toStock
        ? [b, ...extras].map((src, i) => {
            const tag = multi ? `Product ${i + 1}: ` : '';
            const name = i === 0 ? opt(b.product) : required(opt(src.product), `${tag}name`);
            const price = i === 0 ? amount : num(src.amount, `${tag}loan price`, { min: 0.01 });
            // a product tracked by serial number: one unit per serial typed in
            const serials =
              getFeatures().serials && truthy(src.track_serials) ? parseSerials(src.serials) : null;
            if (serials && !serials.length) throw new Error(`${tag}Enter the serial numbers (one per line)`);
            const qty = serials ? serials.length : num(src.qty || 1, `${tag}Quantity`, { min: 1 });
            return { src, name, price, serials, qty };
          })
        : [];
      const total = multi ? round2(lines.reduce((t, l) => t + l.price, 0)) : amount;
      const qty = toStock ? lines.reduce((t, l) => t + l.qty, 0) : null;
      const { d, item, items } = transaction(() => {
        // each product goes into stock with the same details as Stock › Add product; on the online
        // store unless it was unticked. Buying price = its loan price per unit.
        const items = lines.map((l) => {
          const it = newStockItem({ ...l.src, name: l.name, on_store: l.src.on_store ?? storeAuto() }, req.user, {
            cost: l.price / l.qty,
            price: l.src.selling_price || 0, // set with the loan, whoever records it
            qty: l.qty,
          });
          if (l.serials) addSerials(it, l.serials, { cost: l.price / l.qty, source: `On loan from ${b.person}` });
          recordMovement(it, l.qty, `On loan from ${b.person}`, req.user);
          return { it, l };
        });
        const item = multi ? null : items[0]?.it || null;
        const r = db
          .prepare(
            `
      INSERT INTO debts (kind, person, phone, email, amount, start_date, due_date, notes, scope, user_id, user_name, product, specs, qty, stock_id, payment_method, given_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
    `,
          )
          .run(
            kind,
            required(b.person, 'Name'),
            b.phone || null,
            b.email || null,
            total,
            // credits are dated by the server (now) and can't be back-dated
            kind === 'credit' ? today() : b.start_date || today(),
            required(b.due_date, kind === 'credit' ? 'Date of payment' : 'Due date'),
            b.notes || null,
            scope,
            req.user.id,
            req.user.name,
            multi ? lines.map((l) => l.name).join(', ').slice(0, 300) : opt(b.product),
            multi ? null : opt(b.specs),
            qty,
            item?.id ?? null,
            // money lent / borrowed: which account it went through. A product on loan keeps it as how
            // it will be paid; it moves no money (the cash book leaves product loans out).
            opt(b.payment_method)?.slice(0, 60) ?? null,
          );
        if (multi)
          for (const { it, l } of items)
            db.prepare('INSERT INTO loan_items (debt_id, stock_id, name, qty, amount) VALUES (?, ?, ?, ?, ?)').run(
              r.lastInsertRowid,
              it.id,
              l.name,
              l.qty,
              l.price,
            );
        // a contact removed from People comes back once they have a new loan or credit
        if (!personal) db.prepare('DELETE FROM people WHERE name_key = ? AND hidden = 1').run(personKey(b.person));
        return { d: getDebt(r.lastInsertRowid), item, items: items.map((x) => x.it) };
      });
      logActivity(
        req.user,
        `Added ${label}`,
        personal
          ? d.person
          : `${d.person}: ${d.amount}, due ${d.due_date}${
              items.length ? ` · ${items.map((i) => `${i.name} × ${i.quantity}`).join(', ')} added to stock` : ''
            }`,
      );
      for (const it of items) await stockChanged(null, it);
      res.status(201).json(d);
    }),
  );

  app.put(
    `${base}/:id`,
    guard('edit'),
    wrap((req, res) => {
      const before = getDebt(req.params.id);
      if (!mine(before)) return res.status(404).json({ error: 'Not found' });
      const b = { ...before, ...req.body };
      if (kind === 'credit') b.start_date = before.start_date; // the date given is fixed
      const sale = linkedSale(before.id);
      const values = [
        required(b.person, 'Name'),
        b.phone || null,
        b.email || null,
        num(b.amount, 'Amount', { min: 0.01 }),
        b.start_date || null,
        required(b.due_date, 'Due date'),
        b.notes || null,
        opt(b.product),
        opt(b.specs),
        opt(b.payment_method)?.slice(0, 60) ?? null,
        before.id,
      ];
      transaction(() => {
        // a mistyped amount on a credit from stock: the sale behind it is corrected too
        if (sale && round2(values[3]) !== before.amount)
          repriceCreditSale(sale.id, before, round2(values[3]));
        db.prepare(
          `
      UPDATE debts SET person=?, phone=?, email=?, amount=?, start_date=?, due_date=?, notes=?, product=?, specs=?, payment_method=? WHERE id=?
    `,
        ).run(...values);
      });
      // Keep the stock item in step: name, specs, buying price (= loan price) and selling price.
      const item = before.stock_id && getItem(before.stock_id);
      if (item) {
        const qty = before.qty || 1;
        db.prepare(
          "UPDATE stock SET name = ?, specs = ?, cost_price = ?, unit_price = ?, updated_at = datetime('now') WHERE id = ?",
        ).run(
          opt(b.product) || item.name,
          opt(b.specs),
          Math.round((Number(b.amount) / qty) * 100) / 100,
          req.body.selling_price !== undefined && canSeePrice(req.user)
            ? num(req.body.selling_price || 0, 'Selling price')
            : item.unit_price,
          item.id,
        );
      }
      if (Number(b.amount) !== before.amount) clearVerification(before.id);
      const d = getDebt(before.id);
      logActivity(
        req.user,
        `Updated ${label}`,
        personal ? d.person : `${d.person}: ${d.amount}, due ${d.due_date}`,
      );
      res.json(d);
    }),
  );

  app.delete(`${base}/:id`, guard('edit'), (req, res) => {
    const d = getDebt(req.params.id);
    const sale = mine(d) ? linkedSale(d.id) : null;
    if (sale)
      return res.status(400).json({
        error: `This credit comes from ${sale.receipt_no}. Void that sale to cancel it (the products go back to stock).`,
      });
    if (!mine(d)) return res.json({ ok: true });
    // A loaned product goes with its loan: its stock item, stock history and unsold serials.
    // Sales already made from it stay (that money was really received).
    const itemIds = [
      d.stock_id,
      ...db.prepare('SELECT stock_id FROM loan_items WHERE debt_id = ?').all(d.id).map((r) => r.stock_id),
    ].filter(Boolean);
    const loanItems = itemIds.map((id) => getItem(id)).filter(Boolean);
    for (const item of loanItems) {
      const open = openOrdersWith(item.id);
      if (open.length)
        return res.status(400).json({
          error: `"${item.name}" is in open online order(s) ${open.map((o) => o.order_no).join(', ')}. Complete or cancel them first.`,
        });
    }
    transaction(() => {
      db.prepare('DELETE FROM payments WHERE debt_id = ?').run(d.id);
      db.prepare('DELETE FROM debts WHERE id = ?').run(d.id);
      db.prepare('DELETE FROM loan_items WHERE debt_id = ?').run(d.id);
      for (const item of loanItems) {
        db.prepare("DELETE FROM serials WHERE item_id = ? AND status != 'sold'").run(item.id);
        db.prepare('DELETE FROM stock_movements WHERE item_id = ?').run(item.id);
        db.prepare('DELETE FROM stock WHERE id = ?').run(item.id);
      }
    });
    logActivity(
      req.user,
      `Deleted ${label}`,
      personal
        ? d.person
        : `${d.person}: ${d.amount}${loanItems.length ? ` · ${loanItems.map((i) => i.name).join(', ')} removed from stock` : ''}`,
    );
    res.json({ ok: true });
  });

  app.get(`${base}/:id/payments`, guard('view'), (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT p.* FROM payments p JOIN debts d ON d.id = p.debt_id
      WHERE p.debt_id = ? AND d.kind = ? AND COALESCE(d.scope, 'business') = ? ORDER BY p.paid_on DESC, p.id DESC
    `,
        )
        .all(req.params.id, kind, scope),
    );
  });

  app.post(
    `${base}/:id/payments`,
    guard('edit'),
    wrap((req, res) => {
      const d = getDebt(req.params.id);
      if (!mine(d)) return res.status(404).json({ error: 'Not found' });
      const amount = num(req.body.amount, 'Amount', { min: 0.01 });
      if (amount > d.balance + 0.001)
        throw new Error(`Payment is more than the remaining balance (${d.balance})`);
      db.prepare(
        "INSERT INTO payments (debt_id, amount, paid_on, note, user_name, method, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime'))",
      ).run(
        d.id,
        amount,
        req.body.paid_on || today(),
        req.body.note || null,
        req.user.name,
        opt(req.body.method)?.slice(0, 60) ?? null, // cash book: which account the money went through
      );
      if (kind === 'credit') syncInstallmentDue(d.id); // installment sale: due date moves to the next installment
      const after = getDebt(d.id);
      logActivity(
        req.user,
        `Recorded ${label} payment`,
        personal
          ? d.person
          : `${d.person}: ${amount}${after.verification === 'pending' ? ' (fully paid, waiting verification)' : ''}`,
      );
      res.status(201).json(after);
    }),
  );
}

const linkedSale = (debtId) =>
  db.prepare('SELECT id, receipt_no, user_name FROM sales WHERE debt_id = ? LIMIT 1').get(debtId);
/*
 * Fixing a mistyped amount on a credit given from stock: the sale behind it is repriced so the
 * sale, reports and the credit agree. What was paid upfront (and any trade-in or discount) stays;
 * the products' prices are scaled so the sale total = upfront + trade-in + the new credit amount.
 */
function repriceCreditSale(saleId, debt, amount) {
  if (db.prepare('SELECT 1 FROM installments WHERE debt_id = ?').get(debt.id))
    throw new Error(
      "This credit is an installment plan, so its amount can't be changed here. Void the sale and make it again.",
    );
  if (amount < debt.paid)
    throw new Error(`The amount can't be less than what was already paid (${debt.paid})`);
  const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
  if (s.voided) throw new Error('This sale was voided');
  const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId);
  const total = round2(s.paid + amount); // what the customer pays in money
  const subtotal = round2(total + s.tradein_value + s.discount);
  if (!items.length || !(s.subtotal > 0)) throw new Error('This sale has no products to reprice');
  const factor = subtotal / s.subtotal;
  const setPrice = db.prepare('UPDATE sale_items SET unit_price = ? WHERE id = ?');
  let sum = 0;
  // free items of a package stay free: rounding goes on the last product that has a price
  const lastPriced = items.findLastIndex((it) => it.unit_price > 0);
  items.forEach((it, i) => {
    let price = round2(it.unit_price * factor);
    if (i === lastPriced) price = round2((subtotal - sum) / it.qty);
    sum = round2(sum + price * it.qty);
    setPrice.run(price, it.id);
  });
  db.prepare('UPDATE sales SET subtotal = ?, total = ? WHERE id = ?').run(
    subtotal,
    round2(subtotal - s.discount - s.tradein_value),
    saleId,
  );
}

const clearVerification = (debtId) =>
  db.prepare('UPDATE debts SET verified_at = NULL, verified_by = NULL WHERE id = ?').run(debtId);

/** Loans list: add the stock item's buying (= loan) price, selling price and how many are left. */
function withLoanStock(rows, user) {
  const stock = db.prepare('SELECT id, cost_price, unit_price, quantity FROM stock WHERE id = ?');
  // the unpaid part of a purchase: the products bought are what was borrowed
  const bought = {};
  for (const i of db
    .prepare(
      `SELECT p.debt_id, i.name, i.qty FROM purchases p JOIN purchase_items i ON i.purchase_id = p.id
       WHERE p.debt_id IS NOT NULL ORDER BY i.id`,
    )
    .all())
    (bought[i.debt_id] ||= []).push({ name: i.name, qty: i.qty });
  // a loan of several products
  for (const i of db.prepare('SELECT debt_id, name, qty FROM loan_items ORDER BY id').all())
    (bought[i.debt_id] ||= []).push({ name: i.name, qty: i.qty });
  return rows.map((d) => {
    const s = d.stock_id ? stock.get(d.stock_id) : null;
    return {
      ...d,
      bought: bought[d.id] || null,
      purchase_price: s ? (canSeeCost(user) ? s.cost_price : null) : null,
      selling_price: s ? (canSeePrice(user) ? s.unit_price : null) : null,
      in_stock: s ? s.quantity : null,
    };
  });
}

/** Credits list: add the products given, the receipt, who gave it and when it was last paid. */
function withCreditItems(rows, user) {
  const sale = db.prepare(
    'SELECT id, receipt_no, user_name, created_at, voided, paid FROM sales WHERE debt_id = ? LIMIT 1',
  );
  const items = db.prepare(
    'SELECT name, serial, qty, unit_price FROM sale_items WHERE sale_id = ? ORDER BY id',
  );
  const lastPaid = db.prepare('SELECT MAX(paid_on) AS d FROM payments WHERE debt_id = ?');
  return rows.map((d) => {
    const s = sale.get(d.id);
    return {
      ...d,
      sale_id: s?.id || null,
      receipt_no: s?.receipt_no || d.sale_receipt || null,
      upfront: s?.paid || 0,
      given_by: d.user_name || s?.user_name || null,
      given_at: d.given_at || s?.created_at || d.start_date,
      items: s ? items.all(s.id) : [],
      last_paid_on: lastPaid.get(d.id).d || null,
    };
  });
}

/** Admins, and staff whose type is Accountant, confirm the money for a fully paid credit. */
const canVerify = (u) =>
  u?.role === 'admin' || (u?.staff_type === 'accountant' && can(u, 'credits', 'view'));

app.post(
  '/api/credits/:id/verify',
  wrap((req, res) => {
    if (!canVerify(req.user))
      return res
        .status(403)
        .json({ error: 'Only an admin or an accountant can verify credit payments' });
    const d = getDebt(req.params.id);
    if (!d || d.kind !== 'credit' || scopeOf(d) !== 'business')
      return res.status(404).json({ error: 'Not found' });
    if (d.balance > 0) throw new Error(`This credit is not fully paid yet (balance ${d.balance})`);
    if (d.verified_at) throw new Error('Already verified');
    db.prepare(
      "UPDATE debts SET verified_at = datetime('now','localtime'), verified_by = ? WHERE id = ?",
    ).run(req.user.name, d.id);
    const s = linkedSale(d.id);
    logActivity(
      req.user,
      'Verified credit payment',
      `${d.person}: ${d.amount}${s ? ` (${s.receipt_no})` : ''}`,
    );
    res.json(getDebt(d.id));
  }),
);

app.post(
  '/api/credits/:id/unverify',
  requireAdmin,
  wrap((req, res) => {
    const d = getDebt(req.params.id);
    if (!d || d.kind !== 'credit') return res.status(404).json({ error: 'Not found' });
    clearVerification(d.id);
    logActivity(req.user, 'Undid credit verification', `${d.person}: ${d.amount}`);
    res.json(getDebt(d.id));
  }),
);

for (const kind of ['loan', 'credit']) {
  registerDebtRoutes(kind, 'business');
  registerDebtRoutes(kind, 'personal');
}

/* ---------- People: saved contacts (name, phone, email) ---------- */
const personKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Everyone saved in the system with their phone and email: people added or edited on the People
 * page first, then lenders, debtors, customers and suppliers from their records (the latest record
 * first; a missing phone or email is taken from an older one). personal = the admin's own records.
 */
function peopleList(personal = false) {
  const people = new Map();
  const hidden = new Set();
  if (!personal)
    for (const p of db.prepare('SELECT * FROM people').all()) {
      if (p.hidden) hidden.add(p.name_key);
      else
        people.set(p.name_key, {
          id: p.id,
          name: p.name,
          phone: p.phone || '',
          email: p.email || '',
          notes: p.notes || '',
          saved: true,
        });
    }
  const rows = db
    .prepare(
      "SELECT person AS name, phone, email, kind FROM debts WHERE COALESCE(scope, 'business') = ? ORDER BY id DESC",
    )
    .all(personal ? 'personal' : 'business');
  if (!personal) {
    if (hasFeature('customers'))
      rows.push(...db.prepare("SELECT name, phone, email, 'customer' AS kind FROM customers ORDER BY id DESC").all());
    if (hasFeature('suppliers'))
      rows.push(...db.prepare("SELECT name, phone, email, 'supplier' AS kind FROM suppliers ORDER BY id DESC").all());
  }
  for (const r of rows) {
    const name = String(r.name || '').trim().replace(/\s+/g, ' ');
    const key = personKey(name);
    if (!key || hidden.has(key)) continue;
    const p = people.get(key) || { id: null, name, phone: '', email: '', notes: '', saved: false };
    if (!p.saved) {
      p.phone ||= String(r.phone || '').trim();
      p.email ||= String(r.email || '').trim();
    }
    p[r.kind + 's'] = (p[r.kind + 's'] || 0) + 1; // loans / credits / customers / suppliers
    people.set(key, p);
  }
  return [...people.values()].map((p) => ({ ...p, key: personKey(p.name) })).sort((x, y) => x.name.localeCompare(y.name));
}

const peopleView = (u) => can(u, 'loans', 'view') || can(u, 'credits', 'view');
const peopleEdit = (u) => can(u, 'loans', 'edit') || can(u, 'credits', 'edit');

/** Save one contact by name (a new one, or the edited copy of one found in the records). */
function savePerson({ name, phone, email, notes, hidden = 0 }) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (!n) throw new Error('Enter the full name');
  const clean = (v, max) => (String(v ?? '').trim().slice(0, max) || null);
  const em = clean(email, 120);
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('That email does not look right');
  db.prepare(
    `INSERT INTO people (name_key, name, phone, email, notes, hidden) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(name_key) DO UPDATE SET name = excluded.name, phone = excluded.phone, email = excluded.email,
       notes = excluded.notes, hidden = excluded.hidden, updated_at = datetime('now','localtime')`,
  ).run(personKey(n), n.slice(0, 120), clean(phone, 40), em, clean(notes, 500), hidden ? 1 : 0);
  return n;
}

// list (also the suggestions in the loan and credit forms)
app.get('/api/people', (req, res) => {
  const personal = req.query.scope === 'personal';
  if (personal ? req.user.role !== 'admin' : !peopleView(req.user))
    return res.status(403).json({ error: 'Not allowed' });
  res.json(peopleList(personal).slice(0, 5000));
});

app.post(
  '/api/people',
  wrap((req, res) => {
    if (!peopleEdit(req.user)) return res.status(403).json({ error: 'Not allowed' });
    if (peopleList().some((p) => p.key === personKey(req.body.name)))
      throw new Error('Someone with this name is already saved: edit them instead');
    const name = savePerson(req.body);
    logActivity(req.user, 'Added contact', name);
    res.status(201).json({ ok: true });
  }),
);

/**
 * Edit a contact. original = the name it had; a new name hides the old one. update_records = also put
 * the new name, phone and email on that person's loans and credits.
 */
app.put(
  '/api/people',
  wrap((req, res) => {
    if (!peopleEdit(req.user)) return res.status(403).json({ error: 'Not allowed' });
    const b = req.body;
    const oldKey = personKey(b.original || b.name);
    let changed = 0;
    const name = transaction(() => {
      const newKey = personKey(b.name);
      if (newKey !== oldKey && peopleList().some((p) => p.key === newKey))
        throw new Error('Someone with this name is already saved');
      const name = savePerson(b);
      if (newKey !== oldKey) savePerson({ name: b.original, hidden: 1 });
      if (truthy(b.update_records)) {
        const ids = db
          .prepare("SELECT id, person FROM debts WHERE COALESCE(scope, 'business') = 'business'")
          .all()
          .filter((d) => personKey(d.person) === oldKey)
          .map((d) => d.id);
        const up = db.prepare(
          "UPDATE debts SET person = ?, phone = COALESCE(NULLIF(?, ''), phone), email = COALESCE(NULLIF(?, ''), email) WHERE id = ?",
        );
        for (const id of ids) up.run(name, String(b.phone || '').trim(), String(b.email || '').trim(), id);
        changed = ids.length;
      }
      return name;
    });
    logActivity(req.user, 'Updated contact', name + (changed ? ` · ${changed} loan(s) / credit(s) updated` : ''));
    res.json({ ok: true, records: changed });
  }),
);

// remove from the list (their loans, credits and other records stay as they are)
app.delete(
  '/api/people',
  wrap((req, res) => {
    if (!peopleEdit(req.user)) return res.status(403).json({ error: 'Not allowed' });
    const name = String(req.query.name || '').trim();
    if (!name) throw new Error('Which contact?');
    savePerson({ name, hidden: 1 });
    logActivity(req.user, 'Removed contact', name);
    res.json({ ok: true });
  }),
);

app.delete(
  '/api/payments/:id',
  wrap((req, res) => {
    const p = db
      .prepare(
        `
    SELECT p.*, d.kind, d.person, d.scope FROM payments p JOIN debts d ON d.id = p.debt_id WHERE p.id = ?
  `,
      )
      .get(req.params.id);
    if (!p) return res.json({ ok: true });
    const allowed =
      scopeOf(p) === 'personal' ? req.user.role === 'admin' : can(req.user, `${p.kind}s`, 'edit');
    if (!allowed) return res.status(403).json({ error: 'No permission' });
    db.prepare('DELETE FROM payments WHERE id = ?').run(p.id);
    clearVerification(p.debt_id); // not fully paid any more
    if (p.kind === 'credit') syncInstallmentDue(p.debt_id);
    if (scopeOf(p) === 'personal')
      logActivity(req.user, `Removed personal ${p.kind} payment`, p.person);
    else logActivity(req.user, `Removed ${p.kind} payment`, `${p.person}: ${p.amount}`);
    res.json({ ok: true });
  }),
);

// Change how an already recorded credit / loan payment was paid (moves it to that cash book account).
app.patch(
  '/api/payments/:id/method',
  wrap((req, res) => {
    const p = db
      .prepare(
        'SELECT p.*, d.kind, d.person, d.scope FROM payments p JOIN debts d ON d.id = p.debt_id WHERE p.id = ?',
      )
      .get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Payment not found' });
    const allowed =
      scopeOf(p) === 'personal' ? req.user.role === 'admin' : can(req.user, `${p.kind}s`, 'edit');
    if (!allowed) return res.status(403).json({ error: 'No permission' });
    const method = required(req.body.method, 'Payment method').slice(0, 60);
    // installment payments also show the method at the start of their note (on the contract)
    const parts = (p.note || '').split(' · ');
    const note =
      p.method && parts[0] === p.method ? [method, ...parts.slice(1)].join(' · ') : p.note;
    db.prepare('UPDATE payments SET method = ?, note = ? WHERE id = ?').run(method, note, p.id);
    if (scopeOf(p) === 'personal')
      logActivity(req.user, `Changed personal ${p.kind} payment method`, p.person);
    else
      logActivity(
        req.user,
        `Changed ${p.kind} payment method`,
        `${p.person}: ${p.amount} on ${p.paid_on}, ${p.method || 'Cash'} → ${method}`,
      );
    res.json({ ...p, method, note });
  }),
);

/* ======== ONLINE ORDERS (from the storefront checkout) ======== */

/*
 * Order life: new (waiting for payment) → paid → ready (for pickup / out for delivery) → completed.
 * - Stock is taken when the order leaves "new" for paid/ready, only if enough is left (so two customers
 *   can't both get the last unit). Cancelling before completion puts it back.
 * - Completing creates the sale and receipt (stock already taken is not taken again).
 * - Every change only applies if the order is still in the status the staff member saw, so the same
 *   order can't be processed twice.
 */
const ORDER_STATUSES = ['new', 'paid', 'ready', 'completed', 'cancelled'];
const ORDER_NEXT = {
  new: ['paid', 'ready', 'completed', 'cancelled'],
  paid: ['ready', 'completed', 'cancelled'],
  ready: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};
const ORDER_SELECT = `SELECT o.*, s.receipt_no,
  (SELECT COUNT(*) FROM order_requests r WHERE r.order_id = o.id AND r.status IN ('pending','approved')) AS open_requests,
  (SELECT email FROM shop_accounts a WHERE a.id = o.account_id) AS account_email
  FROM online_orders o LEFT JOIN sales s ON s.id = o.sale_id`;
const getOrder = (id) => db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(id);
const adminOrder = (o) => ({
  ...o,
  token: undefined,
  items: JSON.parse(o.items),
  payment_label: PAY_LABEL[o.payment_method],
});

app.get('/api/online-orders', perm('orders', 'view'), (req, res) => {
  const rows = db.prepare(`${ORDER_SELECT} ORDER BY o.id DESC LIMIT 500`).all();
  res.json(rows.map(adminOrder));
});

// Products of an order that need serial numbers chosen when it is completed, with the free serials.
app.get('/api/online-orders/:id/serials', perm('orders', 'view'), (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (!hasFeature('serials')) return res.json([]);
  const out = [];
  for (const i of JSON.parse(o.items)) {
    const item = db.prepare('SELECT id, name, track_serials FROM stock WHERE id = ?').get(i.id);
    if (!item?.track_serials) continue;
    out.push({
      id: item.id,
      name: item.name,
      qty: i.qty,
      serials: db
        .prepare(
          "SELECT id, serial FROM serials WHERE item_id = ? AND status = 'in_stock' ORDER BY serial",
        )
        .all(item.id),
    });
  }
  res.json(out);
});

/** Moves the order from `from` to `to` only if nobody changed it meanwhile. */
function claimOrder(o, from, to, extra = '') {
  const r = db
    .prepare(
      `UPDATE online_orders SET status = ?, updated_at = datetime('now','localtime')${extra} WHERE id = ? AND status = ?`,
    )
    .run(to, o.id, from);
  if (!r.changes) throw new Error(`${o.order_no} was just updated by someone else. Refresh the page.`);
  orderStatusChanged(o, to); // tracking step + tells the customer
}

// Delete an online order. A paid or ready order holds stock: staff cancel it first; the admin may delete it directly (stock back).
app.delete(
  '/api/online-orders/:id',
  perm('orders', 'edit'),
  wrap(async (req, res) => {
    const o = getOrder(req.params.id);
    if (!o) return res.json({ ok: true });
    const holding = o.stock_taken && !['completed', 'cancelled'].includes(o.status);
    if (holding && req.user.role !== 'admin')
      throw new Error(`${o.order_no} is holding stock. Cancel it first, then delete it.`);
    // admin: an order still holding stock puts it back on the shelf as it goes
    const changed = [];
    transaction(() => {
      if (holding)
        for (const i of JSON.parse(o.items)) {
          const before = db.prepare('SELECT * FROM stock WHERE id = ?').get(i.id);
          if (!before) continue;
          db.prepare(
            "UPDATE stock SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?",
          ).run(i.qty, i.id);
          const after = db.prepare('SELECT * FROM stock WHERE id = ?').get(i.id);
          recordMovement(after, i.qty, `Online order ${o.order_no} deleted`, req.user);
          changed.push([before, after]);
        }
      db.prepare('DELETE FROM online_orders WHERE id = ?').run(o.id);
    });
    for (const [before, after] of changed) await stockChanged(before, after);
    logActivity(
      req.user,
      'Deleted online order',
      `${o.order_no} (${o.customer_name})${holding ? ' · stock returned' : ''}`,
    );
    res.json({ ok: true });
  }),
);

app.put(
  '/api/online-orders/:id',
  perm('orders', 'edit'),
  wrap(async (req, res) => {
    const o = getOrder(req.params.id);
    if (!o) return res.status(404).json({ error: 'Order not found' });
    const b = req.body || {};
    const status = b.status === undefined ? o.status : String(b.status);
    if (!ORDER_STATUSES.includes(status)) throw new Error('Invalid status');
    // the status the staff member's screen showed (older screens don't send it)
    const from = b.from === undefined ? o.status : String(b.from);
    if (from !== o.status)
      throw new Error(`${o.order_no} is already "${o.status}". Refresh the page.`);

    if (b.staff_note !== undefined)
      db.prepare('UPDATE online_orders SET staff_note = ? WHERE id = ?').run(
        opt(b.staff_note)?.slice(0, 500) ?? null,
        o.id,
      );
    if (status === o.status) return res.json(adminOrder(getOrder(o.id)));
    if (!ORDER_NEXT[o.status].includes(status))
      throw new Error(`A ${o.status} order can't be marked ${status}`);

    const items = JSON.parse(o.items);
    const who = req.user;

    if (status === 'completed' && o.manual_sale) {
      // paid before automatic sales existed: staff record the sale in Sales themselves
      claimOrder(o, o.status, 'completed');
      logActivity(who, 'Online order completed', o.order_no);
      return res.json(adminOrder(getOrder(o.id)));
    }
    if (status === 'completed') {
      // The sale (receipt, stock movements, customer) is made by the normal sale code.
      const serials = b.serials || {};
      const lines = items.map((i) => {
        const ids = Array.isArray(serials[i.id]) ? serials[i.id].map(Number) : null;
        if (ids && ids.length !== i.qty)
          throw new Error(`Choose ${i.qty} serial number(s) for ${i.name}`);
        return { item_id: i.id, qty: i.qty, unit_price: i.price, serial_ids: ids || undefined };
      });
      let sale = null;
      await createSale(
        {
          user: who,
          stockReserved: o.stock_taken ? new Map(items.map((i) => [i.id, i.qty])) : null,
          body: {
            items: lines,
            customer_name: o.customer_name,
            customer_phone: o.phone,
            payment_method: PAY_LABEL[o.payment_method] || o.payment_method,
            payment_ref: o.payment_ref,
            paid: '',
            note: `Online order ${o.order_no}`,
          },
        },
        { status: () => ({ json: (s) => (sale = s) }) },
        (s) => claimOrder(o, o.status, 'completed', `, sale_id = ${Number(s.id)}`),
      );
      logActivity(who, 'Online order completed', `${o.order_no} → sale ${sale?.receipt_no}`);
      return res.json(adminOrder(getOrder(o.id)));
    }

    await moveOrder(o, status, who);
    res.json(adminOrder(getOrder(o.id)));
  }),
);

/** Moves an order to paid / ready / cancelled, taking stock or putting it back (not "completed"). */
async function moveOrder(o, status, who) {
  const items = JSON.parse(o.items);
  const changed = [];
  const canReserveAll = items.every((i) => {
    const item = db.prepare('SELECT quantity FROM stock WHERE id = ?').get(i.id);
    return item && item.quantity >= i.qty;
  });
  transaction(() => {
    claimOrder(o, o.status, status);
    const take =
      (status === 'paid' || status === 'ready') &&
      !o.stock_taken &&
      !o.manual_sale &&
      (status === 'ready' || canReserveAll);
    const giveBack = status === 'cancelled' && o.stock_taken;
    for (const i of take || giveBack ? items : []) {
      const before = db.prepare('SELECT * FROM stock WHERE id = ?').get(i.id);
      if (!before) {
        if (take) throw new Error(`${i.name} is no longer in stock`);
        continue; // deleted product: nothing to put back
      }
      if (take) {
        const r = db
          .prepare(
            "UPDATE stock SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ? AND quantity >= ?",
          )
          .run(i.qty, i.id, i.qty);
        if (!r.changes)
          throw new Error(
            `Only ${Math.max(0, before.quantity)} × ${before.name} left: not enough for ${o.order_no}`,
          );
      } else {
        db.prepare(
          "UPDATE stock SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?",
        ).run(i.qty, i.id);
      }
      const after = db.prepare('SELECT * FROM stock WHERE id = ?').get(i.id);
      recordMovement(
        after,
        take ? -i.qty : i.qty,
        `Online order ${o.order_no} ${take ? status : 'cancelled'}`,
        who,
      );
      changed.push([before, after]);
    }
    if (take) db.prepare('UPDATE online_orders SET stock_taken = 1 WHERE id = ?').run(o.id);
    if (giveBack) db.prepare('UPDATE online_orders SET stock_taken = 0 WHERE id = ?').run(o.id);
  });
  for (const [before, after] of changed) await stockChanged(before, after);
  logActivity(who, 'Online order ' + status, o.order_no);
}

// Storefront › Store pages: the text of the information pages ("" in a field = back to the default).
app.get('/api/store-pages', perm('storefront', 'view'), (req, res) =>
  res.json({ pages: storePages(), defaults: STORE_PAGE_DEFAULTS }),
);
app.put(
  '/api/store-pages',
  perm('storefront', 'edit'),
  wrap((req, res) => {
    const b = req.body || {};
    const out = {};
    for (const k of STORE_PAGE_KEYS) {
      const v = String(b[k] ?? '')
        .replace(/\r\n/g, '\n')
        .trim()
        .slice(0, 20000);
      if (v && v !== STORE_PAGE_DEFAULTS[k]) out[k] = v;
    }
    setSetting('store_pages', JSON.stringify(out));
    logActivity(req.user, 'Updated store pages', Object.keys(out).join(', ') || 'defaults');
    res.json({ pages: storePages(), defaults: STORE_PAGE_DEFAULTS });
  }),
);

/*
 * Storefront › Descriptions to review: drafted product descriptions (seed/description-drafts.json,
 * written from each product's own details) waiting for the admin. Nothing reaches the store until
 * it is approved here; approved or skipped drafts don't come back. "check" = what to fix in the
 * product itself (typos, duplicates, odd prices).
 */
const descDone = () => {
  try {
    return JSON.parse(getSetting('desc_drafts_done') || '{}');
  } catch {
    return {};
  }
};
function descDrafts() {
  let drafts = [];
  try {
    drafts = JSON.parse(readFileSync('seed/description-drafts.json', 'utf8'));
  } catch {}
  const done = descDone();
  const get = db.prepare(
    'SELECT id, name, category, unit_price, on_store, store_description, image FROM stock WHERE id = ?',
  );
  return drafts
    .filter((d) => !done[d.id])
    .map((d) => ({ d, s: get.get(d.id) }))
    .filter(({ s }) => s)
    .map(({ d, s }) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      price: s.unit_price,
      on_store: Boolean(s.on_store),
      image: storeImg('p', s.id, s.image),
      current: s.store_description || '',
      draft: d.d,
      check: d.check || '',
      renamed: d.name !== s.name, // the product changed since the draft was written: read it twice
    }));
}
app.get('/api/store/description-drafts', perm('storefront', 'view'), (req, res) =>
  res.json(descDrafts()),
);
app.post(
  '/api/store/description-drafts',
  perm('storefront', 'edit'),
  wrap((req, res) => {
    const approve = Array.isArray(req.body?.approve) ? req.body.approve.slice(0, 500) : [];
    const skip = Array.isArray(req.body?.skip) ? req.body.skip.slice(0, 500) : [];
    const done = descDone();
    let n = 0;
    transaction(() => {
      const upd = db.prepare(
        "UPDATE stock SET store_description = ?, updated_at = datetime('now') WHERE id = ?",
      );
      for (const a of approve) {
        const text = String(a?.description || '').trim().slice(0, 3000);
        const id = Number(a?.id);
        if (!id || !text) continue;
        if (upd.run(text, id).changes) n++;
        done[id] = 'approved';
      }
      for (const id of skip) if (Number(id)) done[Number(id)] = 'skipped';
      setSetting('desc_drafts_done', JSON.stringify(done));
    });
    if (n || skip.length)
      logActivity(
        req.user,
        'Product descriptions',
        `${n} approved${skip.length ? `, ${skip.length} skipped` : ''}`,
      );
    res.json(descDrafts());
  }),
);

app.get('/api/store-payments', requireAdmin, (req, res) => res.json(storePayments()));

app.put(
  '/api/store-payments',
  requireAdmin,
  wrap((req, res) => {
    const cur = storePayments();
    const b = req.body || {};
    for (const k of Object.keys(PAY_DEFAULTS)) {
      if (!b[k]) continue;
      cur[k].enabled = truthy(b[k].enabled);
      if (k !== 'card') {
        cur[k].number = String(b[k].number || '')
          .trim()
          .slice(0, 40);
        cur[k].name = String(b[k].name || '')
          .trim()
          .slice(0, 80);
      }
    }
    if (!Object.values(cur).some((v) => v.enabled))
      throw new Error('Keep at least one payment method switched on');
    setSetting('store_payments', JSON.stringify(cur));
    logActivity(req.user, 'Changed store payment methods');
    res.json(cur);
  }),
);

/* ======== PERSONAL: daily plan / calendar (admin only) ======== */

const PLAN_TAGS = ['personal', 'business', 'loan', 'credit', 'routine'];
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const planFields = (b) => {
  if (!isDay(b.day)) throw new Error('Pick a valid date');
  const time = b.time ? String(b.time) : null;
  if (time && !/^\d{2}:\d{2}$/.test(time)) throw new Error('Time must look like 14:30');
  return [
    b.day,
    time,
    required(b.title, 'Title').slice(0, 200),
    opt(b.note)?.slice(0, 500) ?? null,
    PLAN_TAGS.includes(b.tag) ? b.tag : 'personal',
    truthy(b.done) ? 1 : 0,
  ];
};
const getPlan = (id, user) =>
  db.prepare('SELECT * FROM plans WHERE id = ? AND user_id = ?').get(id, user.id);

app.get(
  '/api/personal/plans',
  requireAdmin,
  wrap((req, res) => {
    const from = isDay(req.query.from) ? req.query.from : today();
    const to = isDay(req.query.to) ? req.query.to : from;
    res.json(
      db
        .prepare(
          `
    SELECT * FROM plans WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY day, COALESCE(time, '99:99'), id
  `,
        )
        .all(req.user.id, from, to),
    );
  }),
);

app.post(
  '/api/personal/plans',
  requireAdmin,
  wrap((req, res) => {
    const r = db
      .prepare(
        'INSERT INTO plans (day, time, title, note, tag, done, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(...planFields(req.body), req.user.id);
    res.status(201).json(getPlan(r.lastInsertRowid, req.user));
  }),
);

app.put(
  '/api/personal/plans/:id',
  requireAdmin,
  wrap((req, res) => {
    const before = getPlan(req.params.id, req.user);
    if (!before) return res.status(404).json({ error: 'Not found' });
    db.prepare('UPDATE plans SET day=?, time=?, title=?, note=?, tag=?, done=? WHERE id=?').run(
      ...planFields({ ...before, ...req.body }),
      before.id,
    );
    res.json(getPlan(before.id, req.user));
  }),
);

app.delete('/api/personal/plans/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM plans WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

/* ================= DASHBOARD ================= */

/** Alerts + outstanding totals the user is allowed to see (bell, sidebar, top bar). */
function summaryFor(u) {
  const alerts = collectAlerts();
  const out = {
    reminderDays: alerts.reminderDays,
    alerts: { stock: [], loans: [], credits: [] },
    totals: {},
  };
  if (can(u, 'orders'))
    out.newOrders = db
      .prepare("SELECT COUNT(*) AS n FROM online_orders WHERE status = 'new'")
      .get().n + openRequestCount(); // new orders + customer requests waiting for an answer
  if (can(u, 'deposits'))
    out.pendingDeposits = db.prepare("SELECT COUNT(*) AS n FROM deposit_orders WHERE status = 'pending'").get().n;
  if (can(u, 'stock')) out.alerts.stock = alerts.stock.map((s) => publicItem(u, s));
  for (const mod of ['loans', 'credits']) {
    if (!can(u, mod)) continue;
    out.alerts[mod] = alerts[mod];
    // the net position (owed to us − we owe) is a company balance: admin and accountants only
    if (canSeeCash(u)) out.totals[mod] = listDebts(mod.slice(0, -1)).reduce((t, d) => t + d.balance, 0);
  }
  return out;
}

app.get('/api/summary', (req, res) => res.json(summaryFor(req.user)));

// Percent change between the last two values of a series (this month vs last month).
const trend = (series, key, m = new Date().getMonth()) => {
  const now = series[m]?.[key] || 0;
  const prev = m > 0 ? series[m - 1]?.[key] || 0 : 0;
  if (!prev) return now ? 100 : 0;
  return Math.round(((now - prev) / prev) * 1000) / 10;
};

app.get('/api/dashboard', requireUnlocked, (req, res) => {
  if (!canSeeDashboard(req.user))
    return res.status(403).json({ error: 'The dashboard is for the admin, accountants and technicians' });
  // A technician sees the same dashboard as an accountant (every section, read only), whatever
  // sections they can open elsewhere. Their price settings (cost / selling price) still apply.
  const u =
    req.user.staff_type === 'technician'
      ? {
          ...req.user,
          staff_type: 'accountant',
          permissions: Object.fromEntries(
            Object.entries(req.user.permissions).map(([m, p]) => [
              m,
              ['stock', 'loans', 'credits', 'sales', 'expenses', 'orders', 'deposits'].includes(m) && p === 'none' ? 'view' : p,
            ]),
          ),
        }
      : req.user;
  // the day picked on the dashboard (default today): its income, its month and its year
  const day = isDay(req.query.date) && req.query.date <= today() ? req.query.date : today();
  const m = Number(day.slice(5, 7)) - 1;
  const year = periodRange('year', day);
  const out = { year: year.label, date: day, isToday: day === today(), ...summaryFor(u) };
  out.deposits = depositSummary(u);

  if (can(u, 'stock')) {
    // only products still in Stock: when stock is emptied, this year's figures go back to zero
    const r = stockReport(year, { onlyExisting: true });
    const items = db.prepare('SELECT * FROM stock').all();
    const seeCost = canSeeCost(u);
    const seePrice = canSeePrice(u);
    const sum = (f) =>
      Math.round(items.reduce((t, s) => t + (s.quantity || 0) * (s[f] || 0), 0) * 100) / 100;
    out.stock = {
      items: r.snapshot.items,
      units: items.reduce((t, s) => t + (s.quantity || 0), 0),
      // what the stock on hand cost to buy, and what it brings in when sold
      purchaseValue: seeCost ? sum('cost_price') : undefined,
      sellingValue: seePrice ? sum('unit_price') : undefined,
      value: seePrice ? r.snapshot.value : undefined,
      ok: r.snapshot.ok,
      low: r.snapshot.low.length,
      belowThree: items.filter((s) => s.quantity > 0 && s.quantity < 3).length,
      out: r.snapshot.out.length,
      timeline: r.timeline,
      inTrend: trend(r.timeline, 'in', m),
      outTrend: trend(r.timeline, 'out', m),
      thisMonthOut: r.timeline[m]?.out || 0,
      // biggest products by selling value (by quantity for people who can't see prices)
      top: items
        .map((s) => ({ ...s, value: seePrice ? s.quantity * s.unit_price : s.quantity }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5)
        .map(({ cost_price, unit_price, ...s }) => ({
          ...s,
          ...(seeCost && { cost_price }),
          ...(seePrice && { unit_price }),
          value: seePrice ? s.value : undefined,
          status: stockStatus(s),
        })),
    };
  }
  for (const mod of ['loans', 'credits']) {
    if (!can(u, mod)) continue;
    const r = debtReport(mod.slice(0, -1), year);
    out[mod] = {
      balance: r.totals.outstanding,
      openAmount: r.totals.openAmount,
      openPaid: r.totals.openPaid,
      count: r.totals.openCount,
      overdue: r.totals.overdueCount,
      overdueAmount: r.totals.overdueAmount,
      paidThisYear: r.totals.paidAmount,
      timeline: r.timeline,
      paidTrend: trend(r.timeline, 'paid', m),
    };
  }
  const f = getFeatures();
  if (f.sales && can(u, 'sales')) {
    const showProfit = u.role === 'admin' && f.profit;
    const r = salesReport(year, { showProfit });
    const t = day;
    // Daily income: money received today: what was paid on today's sales (for a credit sale only the
    // upfront part; trade-in goods are not money) + money paid today on products given on credit.
    const todays = db
      .prepare(
        `SELECT COUNT(*) AS n,
          COALESCE(SUM(paid), 0) AS revenue
        FROM sales WHERE voided = 0 AND substr(created_at, 1, 10) = ?`,
      )
      .get(t);
    const creditPaid = db
      .prepare(
        `
      SELECT COUNT(*) AS n, COALESCE(SUM(p.amount), 0) AS amount FROM payments p
      JOIN debts d ON d.id = p.debt_id
      WHERE d.kind = 'credit' AND COALESCE(d.scope, 'business') = 'business' AND p.paid_on = ?
        AND EXISTS (SELECT 1 FROM sales s WHERE s.debt_id = d.id AND s.voided = 0)
    `,
      )
      .get(t);
    const month = r.timeline[m] || {};
    out.sales = {
      today: todays.revenue + creditPaid.amount,
      todayCount: todays.n,
      todaySales: todays.revenue,
      todayCreditPaid: creditPaid.amount,
      todayCreditCount: creditPaid.n,
      month: month.revenue || 0,
      monthProfit: showProfit ? month.profit || 0 : undefined,
      timeline: r.timeline,
      trend: trend(r.timeline, 'revenue', m),
      topProducts: r.byProduct.slice(0, 5),
    };
  }
  if (f.expenses && can(u, 'expenses')) {
    // business expenses: the picked day, its month, its year (by month for the chart) and all time
    const rows = db
      .prepare(
        `SELECT substr(spent_on, 1, 7) AS k, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
         FROM expenses WHERE scope = 'business' AND spent_on BETWEEN ? AND ? GROUP BY k`,
      )
      .all(year.start, year.end);
    const byMonth = Object.fromEntries(rows.map((r) => [r.k, r]));
    const timeline = Array.from({ length: 12 }, (_, i) => {
      const r = byMonth[`${day.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`];
      return { amount: r?.amount || 0, count: r?.n || 0 };
    });
    const sumWhere = (where, ...args) =>
      db
        .prepare(
          `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM expenses
           WHERE scope = 'business'${where}`,
        )
        .get(...args);
    const dayRow = sumWhere(' AND spent_on = ?', day);
    const all = sumWhere('');
    out.expenses = {
      day: dayRow.amount,
      dayCount: dayRow.n,
      month: timeline[m].amount,
      monthCount: timeline[m].count,
      year: timeline.reduce((t, b) => t + b.amount, 0),
      total: all.amount,
      totalCount: all.n,
      timeline,
      trend: trend(timeline, 'amount', m),
    };
  }
  // Cash book (cashbook.js): all money in and out, per account. Opening = the day before's closing.
  if (canSeeCash(u)) {
    const c = cashDay(day);
    out.cash = {
      opening: c.totals.opening,
      in: c.totals.in,
      out: c.totals.out,
      closing: c.totals.closing,
      started: c.started,
      startDate: c.start_date,
      isStartDay: c.is_start_day,
      before: c.before,
      byKind: c.by_kind,
      countedAmount: c.accounts.every((x) => x.counted !== null)
        ? c.accounts.reduce((t, x) => t + x.counted, 0)
        : null,
      counted: c.accounts.every((x) => x.counted !== null),
      difference: c.accounts.reduce((t, x) => t + (x.difference || 0), 0),
      accounts: c.accounts.map((account) => ({
        id: account.id,
        label: account.label,
        opening: account.opening,
        in: account.in,
        out: account.out,
        closing: account.closing,
        received: account.received,
        spent: account.spent,
      })),
    };
  }
  if (can(u, 'orders')) {
    const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0]));
    for (const r of db
      .prepare('SELECT status, COUNT(*) AS n FROM online_orders GROUP BY status')
      .all())
      counts[r.status] = r.n;
    out.orders = {
      counts,
      total: Object.values(counts).reduce((t, n) => t + n, 0),
      openValue: db
        .prepare(
          "SELECT COALESCE(SUM(total), 0) AS v FROM online_orders WHERE status IN ('new','paid','ready')",
        )
        .get().v,
      recent: db
        .prepare(
          `SELECT id, order_no, customer_name, total, status, created_at FROM online_orders
           ORDER BY id DESC LIMIT 5`,
        )
        .all(),
    };
  }
  if (u.role === 'admin') {
    out.recent = db
      .prepare(`SELECT * FROM activity WHERE NOT ${PERSONAL_LOG} ORDER BY id DESC LIMIT 6`)
      .all();
  }
  res.json(out);
});

registerCashbookRoutes(app, { today });

/* ================= REPORTS ================= */

/** The stock report without the prices and money values this user isn't allowed to see. */
function stockReportFor(user, r) {
  const seePrice = canSeePrice(user);
  const item = (s) => publicItem(user, s);
  r.snapshot.low = r.snapshot.low.map(item);
  r.snapshot.out = r.snapshot.out.map(item);
  if (seePrice) return r;
  // movement values are worked out from selling prices
  const strip = ({ inValue, outValue, value, unit_price, ...rest }) => rest;
  r.totals = strip(r.totals);
  r.timeline = r.timeline.map(strip);
  r.items = r.items.map(strip);
  r.movements = r.movements.map(strip);
  r.snapshot = strip(r.snapshot);
  return r;
}

app.get(
  '/api/reports',
  wrap((req, res) => {
    const type = req.query.type;
    const f = getFeatures();
    const range = periodRange(req.query.period, req.query.date);
    if (!can(req.user, 'reports'))
      return res.status(403).json({ error: "You don't have access to reports" });
    let data;
    if (['stock', 'loans', 'credits'].includes(type)) {
      if (!can(req.user, type, 'view'))
        return res.status(403).json({ error: `You don't have access to ${type}` });
      data =
        type === 'stock'
          ? stockReportFor(req.user, stockReport(range))
          : debtReport(type.slice(0, -1), range);
    } else if (type === 'sales') {
      if (!f.sales) throw new Error('Sales is turned off');
      if (!can(req.user, 'sales', 'view'))
        return res.status(403).json({ error: "You don't have access to sales" });
      const admin = req.user.role === 'admin';
      data = salesReport(range, { showProfit: admin && f.profit, byStaff: admin && f.staff_sales });
    } else if (type === 'profit') {
      if (!f.profit) throw new Error('Profit reports are turned off');
      if (req.user.role !== 'admin')
        return res.status(403).json({ error: 'Only an admin can see profit' });
      data = profitReport(range, { expenses: f.expenses });
    } else {
      throw new Error('Unknown report type');
    }
    const { buckets, keyLength, ...period } = range;
    res.json({ type, ...period, ...data });
  }),
);

registerAnalyticsRoutes(app, { requireUnlocked });
registerSeasonRoutes(app, { requireUnlocked });
registerPersonalRoutes(app, { requireUnlocked });
registerReminderRoutes(app);
registerReviewAdminRoutes(app);

/* ================= SEARCH ================= */

app.get('/api/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q}%`;
  const results = [];
  if (can(req.user, 'stock')) {
    for (const s of db
      .prepare(
        `
      SELECT * FROM stock WHERE name LIKE ? OR sku LIKE ? OR category LIKE ? ORDER BY name LIMIT 6
    `,
      )
      .all(like, like, like)) {
      results.push({
        type: 'stock',
        id: s.id,
        title: s.name,
        sub: `${s.quantity} ${s.unit} in stock`,
        status: stockStatus(s),
      });
    }
  }
  for (const mod of ['loans', 'credits']) {
    if (!can(req.user, mod)) continue;
    for (const d of listDebts(mod.slice(0, -1))
      .filter((d) =>
        [d.person, d.phone, d.email].some((x) => (x || '').toLowerCase().includes(q.toLowerCase())),
      )
      .slice(0, 6)) {
      results.push({
        type: mod,
        id: d.id,
        title: d.person,
        sub: `${mod === 'loans' ? 'Loan' : 'Credit'} · balance ${d.balance}`,
        status: d.status,
      });
    }
  }
  const f = getFeatures();
  if (f.serials && (can(req.user, 'stock') || can(req.user, 'sales'))) {
    for (const s of db
      .prepare(
        `
      SELECT se.serial, se.status, st.name FROM serials se LEFT JOIN stock st ON st.id = se.item_id WHERE se.serial LIKE ? LIMIT 5
    `,
      )
      .all(like)) {
      results.push({
        type: f.warranty && s.status === 'sold' ? 'warranty' : 'stock',
        id: 'sn' + s.serial,
        title: s.serial,
        sub: `Serial · ${s.name || ''} · ${s.status.replace('_', ' ')}`,
        query: f.warranty && s.status === 'sold' ? s.serial : s.name,
      });
    }
  }
  if (f.sales && can(req.user, 'sales')) {
    for (const s of db
      .prepare(
        `
      SELECT * FROM sales WHERE receipt_no LIKE ? OR COALESCE(customer_name, '') LIKE ? OR COALESCE(customer_phone, '') LIKE ?
      ORDER BY id DESC LIMIT 5
    `,
      )
      .all(like, like, like)) {
      results.push({
        type: 'sales',
        id: 'r' + s.id,
        title: `${s.receipt_no}${s.customer_name ? ' · ' + s.customer_name : ''}`,
        sub: `Sale · ${s.created_at.slice(0, 10)} · total ${s.total}`,
        query: s.receipt_no,
        status: s.voided ? 'disabled' : undefined,
      });
    }
  }
  if (f.customers && can(req.user, 'customers')) {
    for (const c of db
      .prepare("SELECT * FROM customers WHERE name LIKE ? OR COALESCE(phone, '') LIKE ? LIMIT 5")
      .all(like, like)) {
      results.push({
        type: 'customers',
        id: 'c' + c.id,
        title: c.name,
        sub: `Customer${c.phone ? ' · ' + c.phone : ''}`,
        query: c.name,
      });
    }
  }
  res.json(results);
});

/* ================= SETTINGS (admin) ================= */

const DEFAULT_PAYMENT_METHODS = 'Cash, MOMO CODE, BK Transfer, BPR Transfer';
// Shops still on an older built-in list move to the new one (a list the admin typed themselves is kept).
const OLD_PAYMENT_DEFAULTS = [
  'Cash, M-Pesa, Mixx by Yas, Airtel Money, HaloPesa, Card, Bank transfer',
  'Cash, MTN CODE, Bank Transfer, Pending',
  'Cash, MOMO CODE, BK Transfer, Equity Transfer', // COCOCE banks with BK and BPR
];
if (OLD_PAYMENT_DEFAULTS.includes(getSetting('payment_methods'))) {
  db.prepare("UPDATE settings SET value = ? WHERE key = 'payment_methods'").run(
    DEFAULT_PAYMENT_METHODS,
  );
}
const OLD_PROFORMA_TERMS = [
  '1-day delivery',
  '1 year of warranty',
  'Proforma validity: 1 month',
  'Payment terms: bank transfer, cash or Mobile Money transfer',
  'Please send us a purchase order requesting the delivery of the product(s)',
];
// COCOCE's terms, as on the owner's proforma template
const DEFAULT_PROFORMA_TERMS = [
  'Prices include **18% VAT**.',
  'Payment: 100% before delivery unless otherwise agreed.',
  'Delivery: 1 day (in stock); 5–12 days (imports).',
  'Warranty: 1 year or as per manufacturer.',
  'Validity: Quotation valid for 7 days.',
  'Goods remain property of **COCOCE LTD** until fully paid.',
].join('\n');
// the old Max Computer defaults move to COCOCE's terms once
{
  const cur = getSetting('proforma_terms');
  const old5 = OLD_PROFORMA_TERMS.slice(0, 4).concat('Please send us a purchase order request');
  if (cur != null && [OLD_PROFORMA_TERMS.join('\n'), old5.join('\n')].includes(cur))
    setSetting('proforma_terms', DEFAULT_PROFORMA_TERMS);
}
// delivery notes and warranty certificates: the owner's templates
const DEFAULT_DELIVERY_TERMS = [
  'Product supplied as per approved quotation/proforma invoice.',
  'Warranty period: 1 Year limited manufacturer warranty.',
  'Customer is requested to inspect and verify the product upon delivery.',
  'Warranty does not cover physical damage, liquid damage, or misuse.',
  'Any defect covered under warranty must be reported immediately.',
  'Ownership remains with COCOCE LTD until full payment is received.',
].join('\n');
const DEFAULT_WARRANTY_TERMS = [
  'Goods sold are tested before delivery, 6 month for warranty',
  'Warranty covers manufacturing defects only',
  'Physical or liquid damage is not covered under warranty',
  'No refund after delivery and acceptance , above 2hours for battery',
  'Client must verify item condition upon delivery',
  'Payment due upon invoice issuance unless otherwise agreed',
  'Warranty does not cover software issues caused by user installation',
  'COCOCE LTD is not responsible for damages after delivery',
  'Warranty service requires original invoice or proof of purchase',
  'Thank you for choosing COCOCE LTD – Your Trusted Partner in IT',
].join('\n');

// Conditions printed on sales receipts until the admin changes them in Settings.
const DEFAULT_RECEIPT_TERMS = [
  '1-day delivery',
  '1 year of warranty',
  'Payment terms: bank transfer, cash or Mobile Money transfer',
].join(String.fromCharCode(10));

/** Shop details everyone needs (receipts, POS). */
const shopInfo = () => ({
  currency: getSetting('currency') || process.env.CURRENCY || 'RWF',
  shop_name: getSetting('shop_name') || 'COCOCE LTD',
  shop_phone: getSetting('shop_phone') || '+250 787 195 425',
  store_auto: getSetting('store_auto', '1') !== '0',
  customer_codes: getSetting('customer_codes', '0') === '1',
  tax_rate: Number(getSetting('tax_rate', '18')),
  shop_address: getSetting('shop_address') || 'Kigali, Rwanda',
  receipt_footer: getSetting('receipt_footer') || 'Thank you for your business!',
  // A4 invoice details
  receipt_title: getSetting('receipt_title') || '',
  receipt_color: getSetting('receipt_color') || '#ed1c24',
  shop_tin: getSetting('shop_tin') || '',
  shop_email: getSetting('shop_email') || 'Sales@cococeltd.rw',
  bank_accounts:
    getSetting('bank_accounts') ||
    'BANK OF KIGALI ACCOUNT: 100085362741',
  receipt_terms: getSetting('receipt_terms') ?? DEFAULT_RECEIPT_TERMS,
  proforma_terms: getSetting('proforma_terms') ?? DEFAULT_PROFORMA_TERMS,
  delivery_terms: getSetting('delivery_terms') ?? DEFAULT_DELIVERY_TERMS,
  warranty_terms: getSetting('warranty_terms') ?? DEFAULT_WARRANTY_TERMS,
  deposit_terms: getSetting('deposit_terms') ?? DEFAULT_DEPOSIT_TERMS,
  director_title: getSetting('director_title') || 'Managing Director',
  director_name: getSetting('director_name') || '',
  shop_logo: getSetting('shop_logo') || '',
  shop_stamp: getSetting('shop_stamp') || '',
  shop_signature: getSetting('shop_signature') || '',
  payment_methods: getSetting('payment_methods') || DEFAULT_PAYMENT_METHODS,
  expense_categories:
    getSetting('expense_categories') ||
    'Rent, Salaries, Electricity, Water, Internet, Transport, Repairs & maintenance, Marketing, Other',
  // Company profiles for the extra proforma books (entered by the admin on the Proforma page)
  pf_companies: Object.fromEntries(PF_COMPANIES.map((k) => [k, pfCompany(k)])),
});

/* ---------- extra proforma companies ---------- */
const PF_COMPANIES = ['modern', 'corporate', 'khali', 'smarthub'];
const PF_FIELDS = [
  'name',
  'slogan',
  'tin',
  'phone',
  'email',
  'website',
  'address',
  'bank_accounts',
  'director_name',
  'director_title',
  'terms',
  'prefix',
  'currency',
];
function pfCompany(key) {
  try {
    return JSON.parse(getSetting('pf_company_' + key) || '{}');
  } catch {
    return {};
  }
}
// One-time: the 2nd proforma's footer (red part) details the owner asked for. Only empty fields are
// filled, and only once, so later edits on the Proforma page are kept.
if (!getSetting('pf_modern_footer_seeded')) {
  const c = pfCompany('modern');
  const fill = {
    name: 'COCOCE LTD',
    bank_accounts: 'ACC/ BK: 100085362741',
    phone: '+250 787 195 425',
    email: 'Sales@cococeltd.rw',
    website: 'www.cococeltd.rw',
    address: 'KN 76 Street, Kigali-Rwanda',
  };
  for (const [k, v] of Object.entries(fill)) if (!String(c[k] ?? '').trim()) c[k] = v;
  setSetting('pf_company_modern', JSON.stringify(c));
  setSetting('pf_modern_footer_seeded', '1');
}
// One-time: the 3rd proforma's footer (black part) details, same rules as above.
if (!getSetting('pf_corporate_footer_seeded')) {
  const c = pfCompany('corporate');
  const fill = {
    name: 'KIGALI HUB Ltd',
    bank_accounts: 'ACC/ BK: 100242241694',
    phone: '+250 786 622 085',
    email: 'Sales@kigalihub.rw',
    website: 'www.sales@kigali.rw',
    address: 'KN 76 Street, Kigali-Rwanda',
  };
  for (const [k, v] of Object.entries(fill)) if (!String(c[k] ?? '').trim()) c[k] = v;
  setSetting('pf_company_corporate', JSON.stringify(c));
  setSetting('pf_corporate_footer_seeded', '1');
}
// One-time: the 3rd proforma's round stamp (printed on the director's name), if none is uploaded.
if (!getSetting('pf_corporate_stamp_seeded')) {
  const c = pfCompany('corporate');
  if (!c.stamp) {
    c.stamp = kigaliStamp;
    c.sign_has_text = false;
    setSetting('pf_company_corporate', JSON.stringify(c));
  }
  setSetting('pf_corporate_stamp_seeded', '1');
}
// One-time: the 2nd proforma's stamp with the director's signature; the name and title print over it.
// v2 also replaces the first version, whose image had the name misspelt ("NIYONUGABE").
if (!getSetting('pf_modern_stamp_v2')) {
  const c = pfCompany('modern');
  const NAME = 'NIYOMUGABE JEAN DE LA PAIX';
  const firstVersion = c.director_name === 'NIYONUGABE JEAN DE LA PAIX';
  if (!c.stamp || firstVersion) {
    c.stamp = cococeStamp;
    c.sign_has_text = true;
    if (!c.director_name || firstVersion) c.director_name = NAME;
    if (!c.director_title) c.director_title = 'Director';
    setSetting('pf_company_modern', JSON.stringify(c));
  }
  setSetting('pf_modern_stamp_v2', '1');
}
// Seed non-sensitive defaults for the fourth proforma book.
if (!getSetting('pf_khali_seeded')) {
  const c = pfCompany('khali');
  const fill = { currency: 'RWF', prefix: 'MC', name: 'MAX COMPUTER LTD' };
  for (const [k, v] of Object.entries(fill)) if (!String(c[k] ?? '').trim()) c[k] = v;
  setSetting('pf_company_khali', JSON.stringify(c));
  setSetting('pf_khali_seeded', '1');
}
// One-time: the fourth proforma book was "KHALI NETWORK LTD" (prefix KN); it is now MAX COMPUTER LTD (MC).
// Proformas already made keep their numbers. (The internal key stays "khali" so saved proformas still work.)
if (!getSetting('pf_khali_renamed_maxcomputer')) {
  const c = pfCompany('khali');
  if (!String(c.name ?? '').trim() || /khali\s*network/i.test(c.name)) c.name = 'MAX COMPUTER LTD';
  if (!String(c.prefix ?? '').trim() || c.prefix === 'KN') c.prefix = 'MC';
  setSetting('pf_company_khali', JSON.stringify(c));
  setSetting('pf_khali_renamed_maxcomputer', '1');
}
// One-time: the 5th proforma book, SMART HUB LTD, filled from the company's own proforma
// (green layout). Only empty fields are filled, so later edits on the Proforma page are kept.
if (!getSetting('pf_smarthub_seeded')) {
  const c = pfCompany('smarthub');
  const fill = {
    name: 'SMART HUB LTD',
    tin: '156891372',
    address: 'Makuza plaza Frist floor',
    phone: '+250 787 495 033 / +250 784 090 335',
    email: 'Smrathubrwanda@gmail.com',
    bank_accounts: [
      'MOMO PAY (smart hub): 111194',
      'BANK ACCOUNT (BK) RWF: 100276634978',
      'BANK ACCOUNT (BK) USD: 100276639182',
      'BPR ACCOUNT RWF: 4494157678',
    ].join('\n'),
    director_name: 'KUBWIMANA EVERGISTE',
    director_title: 'MANAGING DIRECTOR',
    terms: [
      '1-day delivery',
      '6 months of warranty',
      'Proforma Validity: 1 month',
      'Payment terms: Bank transfer, cash or Mobile Money transfer',
      'Give us purchase order requesting the delivery of product(s)',
      "Warranty doesn't cover the damage",
    ].join('\n'),
    prefix: 'SH',
    currency: 'RWF',
    ...smarthubBrand,
  };
  for (const [k, v] of Object.entries(fill)) if (!String(c[k] ?? '').trim()) c[k] = v;
  if (c.logo === smarthubBrand.logo) c.logo_has_text = true; // the logo already shows "SMART HUB"
  setSetting('pf_company_smarthub', JSON.stringify(c));
  setSetting('pf_smarthub_seeded', '1');
}
app.put(
  '/api/proforma-companies/:key',
  requireAdmin,
  wrap((req, res) => {
    const key = req.params.key;
    if (!PF_COMPANIES.includes(key)) return res.status(404).json({ error: 'Unknown company' });
    const b = req.body;
    const out = {};
    for (const k of PF_FIELDS)
      out[k] = String(b[k] ?? '')
        .trim()
        .slice(0, k === 'terms' || k === 'bank_accounts' ? 3000 : 200);
    out.name = required(out.name, 'Company name');
    out.logo_has_text = Boolean(b.logo_has_text);
    out.sign_has_text = Boolean(b.sign_has_text);
    out.prefix = (out.prefix || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 6);
    for (const k of ['logo', 'stamp', 'signature']) {
      const v = b[k] ? String(b[k]) : '';
      if (v && (!v.startsWith('data:image/') || v.length > 600000))
        throw new Error(`The ${k} is too large or not an image`);
      out[k] = v;
    }
    setSetting('pf_company_' + key, JSON.stringify(out));
    logActivity(req.user, 'Updated proforma company details', out.name);
    res.json(out);
  }),
);

app.get('/api/settings', (req, res) => {
  const shop = shopInfo();
  if (req.user.role !== 'admin') return res.json(shop);
  res.json({
    ...shop,
    features: getFeatures(),
    notify_email: getSetting('notify_email') || process.env.NOTIFY_EMAIL || '',
    reminder_days: Number(getSetting('reminder_days') ?? process.env.REMINDER_DAYS ?? 3),
    notify_hour: Number(getSetting('notify_hour') ?? process.env.NOTIFY_HOUR ?? 8),
    auto_reminders: getSetting('auto_reminders', '0') === '1',
    smtp_ready: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    email_ready: emailConfigured(),
    last_digest_date: getSetting('last_digest_date'),
    staff_codes: getSetting('staff_codes', '0') === '1',
    backup: backupStatus(),
    starting_cash: Number(getSetting('starting_cash') || 0),
    starting_cash_date: getSetting('starting_cash_date') || '',
    ...Object.fromEntries(
      ACCOUNTS.map((a) => [
        'starting_cash_' + a.id,
        getSetting('starting_cash_' + a.id) ??
          (a.id === 'cash' ? Number(getSetting('starting_cash') || 0) : 0),
      ]),
    ),
  });
});

app.put(
  '/api/settings',
  requireAdmin,
  wrap(async (req, res) => {
    const b = req.body;
    // switching customer sign-in codes on: first check the email server accepts the login
    if (truthy(b?.customer_codes) && smtpReady()) await checkSmtp();
    // switching staff / admin sign-in codes on: email must work, or nobody could sign in
    if (b.staff_codes !== undefined && truthy(b.staff_codes)) {
      if (!smtpReady())
        throw new Error('Sign-in codes are sent by email, and email is not set up on the server.');
      await checkSmtp();
    }
    if (b.staff_codes !== undefined) setSetting('staff_codes', truthy(b.staff_codes) ? '1' : '0');
    if (b.backup_email !== undefined) {
      const e = String(b.backup_email).trim().toLowerCase();
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid backup email');
      setSetting('backup_email', e);
    }
    if (b.notify_email !== undefined) setSetting('notify_email', String(b.notify_email).trim());
    if (b.reminder_days !== undefined)
      setSetting('reminder_days', num(b.reminder_days, 'Reminder days'));
    if (b.notify_hour !== undefined) setSetting('notify_hour', num(b.notify_hour, 'Hour'));
    if (b.auto_reminders !== undefined) setSetting('auto_reminders', truthy(b.auto_reminders) ? '1' : '0');
    if (b.currency !== undefined) setSetting('currency', String(b.currency).trim());
    // Cash book: the money in hand when counting started (dashboard Opening / Closing)
    if (b.starting_cash !== undefined)
      setSetting('starting_cash', round2(num(b.starting_cash === '' ? 0 : b.starting_cash, 'Starting cash')));
    for (const a of ACCOUNTS) {
      const k = 'starting_cash_' + a.id;
      if (b[k] !== undefined)
        setSetting(k, round2(num(b[k] === '' ? 0 : b[k], `Starting money (${a.label})`)));
    }
    if (b.starting_cash_date !== undefined) {
      const d = String(b.starting_cash_date || '');
      if (d && !isDay(d)) throw new Error('Choose a valid date for the starting cash');
      setSetting('starting_cash_date', d);
    }
    if (b.store_auto !== undefined) setSetting('store_auto', truthy(b.store_auto) ? '1' : '0');
    if (b.customer_codes !== undefined) setSetting('customer_codes', truthy(b.customer_codes) ? '1' : '0');
    if (b.tax_rate !== undefined) {
      const rate = num(b.tax_rate === '' ? 0 : b.tax_rate, 'Tax rate');
      if (rate < 0 || rate > 100) throw new Error('Tax rate must be between 0 and 100');
      setSetting('tax_rate', rate);
    }
    for (const k of [
      'shop_name',
      'shop_phone',
      'shop_address',
      'receipt_footer',
      'payment_methods',
      'expense_categories',
    ]) {
      if (b[k] !== undefined) setSetting(k, String(b[k]).trim().slice(0, 500));
    }
    for (const k of [
      'receipt_title',
      'shop_tin',
      'shop_email',
      'director_title',
      'director_name',
    ]) {
      if (b[k] !== undefined) setSetting(k, String(b[k]).trim().slice(0, 200));
    }
    for (const k of ['bank_accounts', 'receipt_terms', 'proforma_terms', 'delivery_terms', 'warranty_terms', 'deposit_terms']) {
      if (b[k] !== undefined) setSetting(k, String(b[k]).trim().slice(0, 3000));
    }
    if (b.receipt_color !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(String(b.receipt_color)))
        throw new Error('Invoice colour must look like #16a34a');
      setSetting('receipt_color', String(b.receipt_color));
    }
    for (const k of ['shop_logo', 'shop_stamp', 'shop_signature']) {
      if (b[k] === undefined) continue;
      const img = String(b[k] || '');
      if (
        img &&
        (img.length > 700000 || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(img))
      ) {
        throw new Error('The logo, stamp or signature image is too large or not a valid image');
      }
      setSetting(k, img);
    }
    logActivity(req.user, 'Changed settings');
    res.json({ ok: true });
  }),
);

app.put(
  '/api/features',
  requireAdmin,
  wrap((req, res) => {
    const before = getFeatures();
    const after = setFeatures(req.body || {});
    const changed = Object.keys(after)
      .filter((k) => before[k] !== after[k])
      .map((k) => `${k} ${after[k] ? 'on' : 'off'}`);
    if (changed.length) logActivity(req.user, 'Changed features', changed.join(', '));
    res.json(after);
  }),
);

// "Send now" button – always sends, even if nothing is due (useful as a test)
app.post(
  '/api/notify/send',
  requireAdmin,
  wrap(async (req, res) => {
    res.json(await sendDigest({ force: true }));
  }),
);

// Admin: make the daily backup now and email it (backup.js); the answer is the result.
app.post(
  '/api/backup/run',
  requireAdmin,
  wrap(async (req, res) => {
    const r = await runBackup({ by: req.user.name });
    if (r.error) throw new Error('Backup failed: ' + r.error);
    logActivity(req.user, 'Made a backup', r.emailed ? `emailed to ${r.emailed}` : r.email_error || '');
    res.json(backupStatus());
  }),
);

// Admin: download a consistent copy of the whole database (keep it somewhere safe).
app.get('/api/backup', requireAdmin, (req, res) => {
  const file = join(tmpdir(), `maxcomputer-backup-${Date.now()}.db`);
  // MySQL: the backup is still one SQLite .db file, with every table and row.
  if (IS_MYSQL) exportSqlite(db, file);
  else db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  logActivity(req.user, 'Downloaded backup');
  res.download(file, `maxcomputer-backup-${today()}.db`, () => {
    try {
      unlinkSync(file);
    } catch {}
  });
});

// Admin: replace the whole database with a backup file (e.g. moving the shop to a new server).
// The file is checked, saved next to the database as "<db>.restore", and the app restarts to swap it in
// (db.js). The current database is kept, not deleted.
app.post(
  '/api/backup/restore',
  requireAdmin,
  express.raw({ type: 'application/octet-stream', limit: '300mb' }),
  wrap((req, res) => {
    if (CLOUD_DB) {
      throw new Error(
        'Restoring a backup in the app only works with a local database. With Turso, upload the backup with the Turso tools (see RENDER.md).',
      );
    }
    let buf = req.body;
    // the emailed daily backup is compressed (.db.gz): unzip it here, no need to do it by hand
    if (Buffer.isBuffer(buf) && buf[0] === 0x1f && buf[1] === 0x8b) {
      try {
        buf = gunzipSync(buf, { maxOutputLength: 1024 * 1024 * 1024 });
      } catch {
        throw new Error('This .gz file is damaged. Try the backup from another day.');
      }
    }
    if (
      !Buffer.isBuffer(buf) ||
      buf.length < 512 ||
      buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0'
    ) {
      throw new Error('This is not a backup file. Choose a .db file from "Download backup" or a .db.gz file from a backup email.');
    }
    const tmp = join(tmpdir(), `maxcomputer-restore-${Date.now()}.db`);
    writeFileSync(tmp, buf);
    let info;
    try {
      const check = new DatabaseSync(tmp, { readOnly: true });
      try {
        const ok = check.prepare('PRAGMA integrity_check').get();
        if (Object.values(ok)[0] !== 'ok') throw new Error('The backup file is damaged.');
        const tables = new Set(
          check
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
            .map((t) => t.name),
        );
        for (const t of ['users', 'stock', 'sales', 'settings']) {
          if (!tables.has(t)) throw new Error('This file is not a backup of this app.');
        }
        const admins = check
          .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'")
          .get().n;
        if (!admins)
          throw new Error(
            'The backup has no active admin account, so nobody could sign in. It was not restored.',
          );
        info = {
          products: check.prepare('SELECT COUNT(*) AS n FROM stock').get().n,
          sales: check.prepare('SELECT COUNT(*) AS n FROM sales').get().n,
          accounts: check.prepare('SELECT COUNT(*) AS n FROM users').get().n,
        };
      } finally {
        check.close();
      }
      if (IS_MYSQL) {
        // Keep the current data as a .db file next to the old SQLite one, then load the backup into MySQL.
        const kept = DB_PATH.replace(/\.db$/, '') + `-before-restore-${Date.now()}.db`;
        exportSqlite(db, kept);
        importSqlite(db, tmp);
        console.log(`Restored a backup into MySQL. The previous data is kept as ${kept}`);
      } else copyFileSync(tmp, DB_PATH + '.restore');
    } finally {
      try {
        unlinkSync(tmp);
      } catch {}
    }
    logActivity(
      req.user,
      'Restored a backup',
      `${info.products} products, ${info.sales} sales, ${info.accounts} accounts`,
    );
    res.json({ ok: true, ...info });
    // Restart so db.js swaps the file in. Hosting services (Render) start the app again automatically.
    setTimeout(() => {
      console.log('Restarting to restore the backup…');
      process.exit(0);
    }, 500);
  }),
);

/* ================= STAFF MANAGEMENT (admin) ================= */

const getUser = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

/** A yes/no checkbox from a request body as 1/0; `fallback` when it wasn't sent. */
const flag = (v, fallback) =>
  v === undefined ? (fallback ? 1 : 0) : v && v !== '0' && v !== 'false' ? 1 : 0;

app.get('/api/users', requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `
    SELECT * FROM users ORDER BY super_admin DESC, CASE status WHEN 'pending' THEN 0 ELSE 1 END, name COLLATE NOCASE
  `,
    )
    .all();
  res.json(rows.map(publicUser));
});

app.post(
  '/api/users',
  requireAdmin,
  wrap((req, res) => {
    const b = req.body;
    const name = required(b.name, 'Name');
    const email = validEmail(b.email);
    checkPasswordStrength(b.password);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email))
      throw new Error('Email already in use');
    const role = b.role === 'admin' ? 'admin' : 'staff';
    const type = role === 'admin' ? null : staffTypeOf(b.staff_type);
    const r = db
      .prepare(
        `
    INSERT INTO users (name, email, password_hash, role, status, permissions, staff_type, see_cost, see_price, activity_seen_id)
    VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, (SELECT COALESCE(MAX(id), 0) FROM activity))
  `,
      )
      .run(
        name,
        email,
        hashPassword(b.password),
        role,
        JSON.stringify(cleanPermissions(b.permissions)),
        type,
        flag(b.see_cost, 0),
        flag(b.see_price, 1),
      );
    logActivity(req.user, 'Created staff account', `${name} (${type || role})`);
    res.status(201).json(publicUser(getUser(r.lastInsertRowid)));
  }),
);

app.put(
  '/api/users/:id',
  requireAdmin,
  wrap((req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    guardSuperAdmin(req, u);
    const b = req.body;
    const self = u.id === req.user.id;
    const role =
      b.role === undefined || u.super_admin ? u.role : b.role === 'admin' ? 'admin' : 'staff';
    const status = b.status === undefined ? u.status : b.status;
    if (!['pending', 'active', 'disabled'].includes(status)) throw new Error('Invalid status');
    if (self && (role !== u.role || status !== u.status)) {
      throw new Error("You can't change your own role or status");
    }
    const wasActiveAdmin = u.role === 'admin' && u.status === 'active';
    if (wasActiveAdmin && (role !== 'admin' || status !== 'active') && activeAdminCount() <= 1) {
      throw new Error('There must be at least one active admin');
    }
    const permissions = b.permissions
      ? cleanPermissions(b.permissions)
      : JSON.parse(u.permissions || '{}');
    const type =
      role === 'admin'
        ? null
        : b.staff_type === undefined
          ? u.staff_type
          : staffTypeOf(b.staff_type);
    let email = u.email;
    if (b.email !== undefined && validEmail(b.email) !== u.email.toLowerCase()) {
      email = validEmail(b.email);
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, u.id))
        throw new Error('That email is already used by another account');
    }
    db.prepare(
      'UPDATE users SET name=?, email=?, role=?, status=?, permissions=?, staff_type=?, see_cost=?, see_price=? WHERE id=?',
    ).run(
      b.name ? required(b.name, 'Name') : u.name,
      email,
      role,
      status,
      JSON.stringify(permissions),
      type,
      flag(b.see_cost, u.see_cost),
      flag(b.see_price, u.see_price),
      u.id,
    );
    if (status !== 'active') destroyUserSessions(u.id);

    const what = u.status === 'pending' && status === 'active' ? 'Approved staff' : 'Updated staff';
    const after = getUser(u.id);
    const given = Object.entries(cleanPermissions(permissions))
      .filter(([, v]) => v !== 'none')
      .map(([k, v]) => `${k}=${v}`);
    if (role !== 'admin')
      given.push(
        `purchase price ${after.see_cost ? 'shown' : 'hidden'}`,
        `selling price ${after.see_price ? 'shown' : 'hidden'}`,
      );
    logActivity(
      req.user,
      what,
      `${u.name}: ${type || role}, ${status}${role === 'admin' ? '' : `, ${given.join(', ') || 'no access'}`}`,
    );
    res.json(publicUser(getUser(u.id)));
  }),
);

app.post(
  '/api/users/:id/password',
  requireAdmin,
  wrap((req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    guardSuperAdmin(req, u);
    checkPasswordStrength(req.body.password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(req.body.password),
      u.id,
    );
    destroyUserSessions(u.id);
    logActivity(req.user, 'Reset password', u.name);
    res.json({ ok: true });
  }),
);

app.delete(
  '/api/users/:id',
  requireAdmin,
  wrap((req, res) => {
    const u = getUser(req.params.id);
    if (!u) return res.json({ ok: true });
    if (u.id === req.user.id) throw new Error("You can't delete your own account");
    guardSuperAdmin(req, u);
    if (u.role === 'admin' && u.status === 'active' && activeAdminCount() <= 1) {
      throw new Error('There must be at least one active admin');
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    logActivity(req.user, 'Deleted staff account', `${u.name} (${u.email})`);
    res.json({ ok: true });
  }),
);

app.get('/api/activity', perm('activity', 'view'), (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json(
    db.prepare(`SELECT * FROM activity WHERE NOT ${PERSONAL_LOG} ORDER BY id DESC LIMIT ?`).all(limit),
  );
});

// Admin: delete one activity entry, or clear the log (everything, or only entries before a day).
app.delete('/api/activity/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM activity WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
app.delete('/api/activity', requireAdmin, (req, res) => {
  const before = /^\d{4}-\d{2}-\d{2}$/.test(req.query.before || '') ? req.query.before : null;
  const r = before
    ? db.prepare('DELETE FROM activity WHERE at < ?').run(before)
    : db.prepare('DELETE FROM activity').run();
  logActivity(req.user, 'Cleared activity log', before ? `entries before ${before}` : 'all entries');
  res.json({ ok: true, deleted: r.changes });
});

/* ---- admin notifications: what staff did (the admin's own actions are not included) ---- */
const STAFF_ACTIVITY = `user_id IS NOT NULL AND user_id NOT IN (SELECT id FROM users WHERE role = 'admin')`;

app.get('/api/notifications', requireAdmin, (req, res) => {
  const seen =
    db.prepare('SELECT activity_seen_id FROM users WHERE id = ?').get(req.user.id)
      ?.activity_seen_id || 0;
  const items = db
    .prepare(`SELECT * FROM activity WHERE ${STAFF_ACTIVITY} ORDER BY id DESC LIMIT 40`)
    .all()
    .map((a) => ({ ...a, unread: a.id > seen }));
  const unread = db
    .prepare(`SELECT COUNT(*) AS n FROM activity WHERE ${STAFF_ACTIVITY} AND id > ?`)
    .get(seen).n;
  res.json({ unread, items });
});

app.post('/api/notifications/seen', requireAdmin, (req, res) => {
  db.prepare(
    `UPDATE users SET activity_seen_id = (SELECT COALESCE(MAX(id), 0) FROM activity) WHERE id = ?`,
  ).run(req.user.id);
  res.json({ ok: true });
});

/* ================= START ================= */

registerRecoveryRoutes(app);
setupRecovery(); // after every route file has created its tables

// Unknown /api routes return JSON; everything else gets the React app.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => {
  let page;
  try {
    page = renderPage(req, () => storeData());
  } catch (e) {
    if (e.code === 'ENOENT')
      return res
        .status(404)
        .send('Front end not built yet. Run "npm run build", or use "npm run dev" for development.');
    // never lose the page over its tags: the plain app still works
    console.error('SEO tags failed:', e.message);
    return res.sendFile('client/dist/index.html', { root: '.' });
  }
  // the page itself is always fresh (new prices, stock and a new build show straight away)
  res.status(page.status).set('Cache-Control', 'no-cache').type('html').send(holidayHtml(page.html));
});

// Any error a route didn't catch: log it (visible in Vercel › Logs) and answer with JSON so the
// app shows the real message instead of a bare "Request failed (500)".
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(`${req.method} ${req.originalUrl} failed:`, err);
  if (res.headersSent) return;
  res.status(err.status || err.statusCode || 500).json({ error: err.message || 'Server error' });
});

// On Vercel the platform runs the exported app per request; there is nothing to listen on or schedule.
export default app;

// cPanel (Passenger) may hand over a socket path instead of a number: pass it through as is.
const port = /^\d+$/.test(process.env.PORT || '') ? Number(process.env.PORT) : process.env.PORT || 3000;
// HOST=127.0.0.1 on the server so only the HTTPS proxy (Caddy) can reach the app directly.
const host = process.env.HOST || '0.0.0.0';
if (!process.env.VERCEL)
  app.listen(port, host, () => {
    console.log(
      `COCOCE running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`,
    );
    if (userCount() === 0)
      console.log('No accounts yet – the first person to sign up becomes the admin.');
    if (!emailConfigured())
      console.log(
        'Email alerts are OFF until SMTP settings in .env and a notification email are set.',
      );
    startScheduler();
    startPushScheduler();
    // emails due customers each morning when "Email reminders automatically" is on (Settings)
    runCustomerReminders().catch((e) => console.error('Customer reminders failed:', e.message));
    setInterval(
      () => runCustomerReminders().catch((e) => console.error('Customer reminders failed:', e.message)),
      30 * 60 * 1000,
    );
    startBackups(); // the daily backup (made and emailed by the app: the hosting has no backup job)
  });
