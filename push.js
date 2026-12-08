/*
 * Push notifications to staff phones and computers (Firebase Cloud Messaging).
 *
 * - A staff member taps "Turn on notifications" in the dashboard; the browser gives a device
 *   token, which is saved here (push_tokens) for that user.
 * - Every activity written to the activity log (a sale, a stock change, an online order, a login …)
 *   becomes a notification: admins get all of them; staff get the ones of the parts of the
 *   dashboard their permissions open (activityModule() below). Nobody is told about their own action.
 * - Each person can switch kinds off (PUSH_KINDS, Notification settings in the dashboard).
 * - Also: low-stock alerts (notifier.js), morning reminders of order balances due, and an evening
 *   summary for admins (runPushSchedule: every 15 minutes on a server, Vercel Cron online).
 * - Tapping a notification opens the dashboard on the right page, searched for the record.
 * - Sending needs FIREBASE_SERVICE_ACCOUNT on the server: the JSON key from Firebase console →
 *   Project settings → Service accounts → Generate new private key (the whole JSON, or it in
 *   base64). It is a secret: only in .env / the host's settings, never in the code.
 *   Without it nothing is sent and the app works as before.
 */
import { createSign } from 'node:crypto';
import { db, onActivity, getSetting, setSetting } from './db.js';
import { cashDay } from './cashbook.js';
import { wrap } from './util.js';
import { can, publicUser, requireAuth } from './auth.js';

let account;
function serviceAccount() {
  if (account !== undefined) return account;
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  try {
    account = raw ? JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) : null;
  } catch {
    console.error('[push] FIREBASE_SERVICE_ACCOUNT is not valid JSON; push notifications are off');
    account = null;
  }
  return account;
}
export const pushConfigured = () => Boolean(serviceAccount()?.private_key);

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

// Google access token for the FCM API (valid one hour; kept until 5 minutes before it ends).
let access = { token: null, until: 0 };
async function accessToken() {
  if (access.token && Date.now() < access.until) return access.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in for push failed: ${data.error_description || res.status}`);
  access = { token: data.access_token, until: Date.now() + (data.expires_in - 300) * 1000 };
  return access.token;
}

/** Sends one notification to one device; a device that is gone is forgotten. */
async function sendTo(token, data) {
  const sa = serviceAccount();
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    // data only: the app's own service worker (client/public/sw.js) shows it
    body: JSON.stringify({
      message: { token, data, webpush: { headers: { Urgency: 'high', TTL: '86400' } } },
    }),
  });
  if (res.ok) return true;
  const err = await res.json().catch(() => ({}));
  const code = err.error?.details?.find((d) => d.errorCode)?.errorCode || err.error?.status;
  if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT')
    db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token);
  else console.error('[push] send failed:', res.status, err.error?.message || '');
  return false;
}

/*
 * Kinds of notification. Each person can switch each kind off for themselves (Notification settings).
 * `module`: staff with view access to it get this kind; admin: true = admins only.
 */
export const PUSH_KINDS = [
  { key: 'sales', label: 'Sales', module: 'sales' },
  { key: 'installments', label: 'Installment sales', module: 'installments' },
  { key: 'proformas', label: 'Proforma invoices', module: 'proformas' },
  { key: 'deliveries', label: 'Delivery notes', module: 'deliveries' },
  { key: 'stock', label: 'Stock changes', module: 'stock' },
  { key: 'lowstock', label: 'Low stock / out of stock', module: 'stock' },
  { key: 'orders', label: 'Online orders', module: 'orders' },
  { key: 'deposits', label: 'Orders with deposit', module: 'deposits' },
  { key: 'reminders', label: 'Order due-date reminders', module: 'deposits' },
  { key: 'storefront', label: 'Storefront', module: 'storefront' },
  { key: 'customers', label: 'Customers', module: 'customers' },
  { key: 'suppliers', label: 'Suppliers & purchases', module: 'suppliers' },
  { key: 'warranty', label: 'Warranty', module: 'warranty' },
  { key: 'tradeins', label: 'Trade-ins', module: 'tradeins' },
  { key: 'expenses', label: 'Expenses & payroll', module: 'expenses' },
  { key: 'loans', label: 'Loans', module: 'loans' },
  { key: 'credits', label: 'Credits', module: 'credits' },
  { key: 'repairs', label: 'Repairs', module: 'repairs' },
  { key: 'installations', label: 'Installations', module: 'installations' },
  { key: 'summary', label: 'Evening summary of the day', admin: true },
  { key: 'account', label: 'Logins, staff, settings & cash book', admin: true },
];
const KIND = Object.fromEntries(PUSH_KINDS.map((k) => [k.key, k]));

/** May this user get this kind of notification at all (role and permissions)? */
const mayGet = (u, kind) =>
  u.role === 'admin' || (!kind.admin && Boolean(kind.module) && can(publicUser(u), kind.module));
const mutedOf = (u) => {
  try {
    return new Set(JSON.parse(u.push_muted || '[]'));
  } catch {
    return new Set();
  }
};

/**
 * Sends a notification of one kind (see PUSH_KINDS) to every device of every active user who
 * may get it and has not switched it off. `except` = the user who did it (not told about it).
 * Never throws and gives up after 5 seconds, so a slow or broken push never stops a sale or an order.
 * `url` is the dashboard page opened when the notification is tapped.
 */
export async function pushToStaff(kindKey, { title, body = '', url = '/admin', tag, except } = {}) {
  if (!pushConfigured()) return 0;
  const kind = KIND[kindKey] || KIND.account;
  try {
    const rows = db
      .prepare(
        `SELECT t.token, u.* FROM push_tokens t JOIN users u ON u.id = t.user_id WHERE u.status = 'active'`,
      )
      .all();
    const tokens = rows
      .filter((r) => r.id !== except && mayGet(r, kind) && !mutedOf(r).has(kind.key))
      .map((r) => r.token);
    if (!tokens.length) return 0;
    const data = {
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 300),
      url,
      tag: tag || `${kind.key}-${Date.now()}`,
    };
    const sent = Promise.all(
      tokens.map((t) => sendTo(t, data).catch((e) => (console.error('[push]', e.message), false))),
    );
    const timeout = new Promise((r) => setTimeout(() => r([]), 5000));
    const results = await Promise.race([sent, timeout]);
    return results.filter(Boolean).length;
  } catch (e) {
    console.error('[push]', e.message);
    return 0;
  }
}

/*
 * Which part of the dashboard (permission module) an activity belongs to, from its text in the
 * activity log. Staff with view access to that module are notified; null = admins only
 * (logins, staff accounts, settings, backups, cash book, the admin's personal records).
 * The first matching rule wins.
 */
const ACTIVITY_RULES = [
  [/personal|logged in|password|profile|staff account|admin account|signed up|settings|features|backup|payment methods|company details|cash book|money/i, null],
  [/repair|sign-?off|signed off/i, 'repairs'],
  [/installation|workshop/i, 'installations'],
  [/order with deposit|order from the store|^(updated|deleted) order$|order (payment|refund)/i, 'deposits'],
  [/online order|payment reference|request/i, 'orders'],
  [/storefront|store pages|featured/i, 'storefront'],
  [/installment/i, 'installments'],
  [/warranty/i, 'warranty'],
  [/trade-?in/i, 'tradeins'],
  [/proforma/i, 'proformas'],
  [/delivery/i, 'deliveries'],
  [/sale/i, 'sales'],
  [/customer/i, 'customers'],
  [/stock|product|brand|categor|serial/i, 'stock'],
  [/supplier|purchase/i, 'suppliers'],
  [/expense|payroll/i, 'expenses'],
  [/loan/i, 'loans'],
  [/credit/i, 'credits'],
];
export function activityModule(action) {
  const rule = ACTIVITY_RULES.find(([re]) => re.test(action));
  return rule ? rule[1] : null;
}

// The dashboard page of each module (repairs and installations share the Workshop page).
const TAB_OF = { suppliers: 'purchases', repairs: 'workshop', installations: 'workshop' };

/**
 * The dashboard address a notification opens: /admin?go=<page>&q=<search>&sub=<section>.
 * The search is the record's number or name, taken from the activity details
 * ("WEB-00012: Aline, 250000" → WEB-00012), so the page opens filtered on it.
 */
export function dashboardLink(module, details = '') {
  const tab = module ? TAB_OF[module] || module : 'activity';
  const p = new URLSearchParams({ go: tab });
  if (module === 'repairs' || module === 'installations') p.set('sub', module);
  const head = String(details || '').split(/:| · | — | from /)[0].trim();
  if (module && head && head.length <= 40 && !/^\d+([.,]\d+)?$/.test(head)) p.set('q', head);
  return '/admin?' + p.toString();
}

// On Vercel the function may stop once the answer is sent: ask it to finish sending first.
export const keepAlive = (p) =>
  globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(p);

onActivity((a) => {
  if (!pushConfigured()) return;
  const module = activityModule(a.action);
  const who = a.user_name && a.user_name !== 'system' ? ` — by ${a.user_name}` : '';
  const p = pushToStaff(module || 'account', {
    title: a.action,
    body: `${a.details || ''}${who}`.replace(/^ — /, '').slice(0, 300),
    url: dashboardLink(module, a.details),
    except: a.user_id,
    tag: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  });
  keepAlive(p);
});

/* ---------------- scheduled notifications ---------------- */

const fmtMoney = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA');
};
const MORNING_HOUR = () => Number(getSetting('notify_hour') ?? process.env.NOTIFY_HOUR ?? 8);
const EVENING_HOUR = () => Number(process.env.SUMMARY_HOUR ?? 19);

/** Morning: orders with deposit whose balance is due today/tomorrow or overdue. */
export async function pushDueReminders() {
  const today = localDay(0), tomorrow = localDay(1);
  const rows = db
    .prepare(
      `SELECT o.*, COALESCE((SELECT SUM(p.amount) FROM deposit_payments p WHERE p.order_id = o.id), 0) AS paid
       FROM deposit_orders o
       WHERE o.status IN ('open','ready') AND o.due_date IS NOT NULL AND o.due_date <> '' AND o.due_date <= ?
       ORDER BY o.due_date`,
    )
    .all(tomorrow)
    .filter((o) => Number(o.total) - Number(o.paid) > 0.5);
  let sent = 0;
  for (const o of rows) {
    const when = o.due_date < today ? `overdue since ${o.due_date}` : o.due_date === today ? 'due today' : 'due tomorrow';
    sent += await pushToStaff('reminders', {
      title: `Balance ${when}: ${o.number}`,
      body: `${o.client_name} · ${o.product_name || o.description || ''} · balance ${fmtMoney(o.total - o.paid)}`.slice(0, 300),
      url: dashboardLink('deposits', o.number),
      tag: `due-${o.number}`,
    });
  }
  return { orders: rows.length, sent };
}

/** Evening: the day in one notification, for admins. */
export async function pushDaySummary() {
  const day = localDay(0);
  const sales = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total - paid), 0) AS unpaid
       FROM sales WHERE voided = 0 AND substr(created_at, 1, 10) = ?`,
    )
    .get(day);
  let money = null;
  try {
    money = cashDay(day).totals;
  } catch {}
  const online = db.prepare(`SELECT COUNT(*) AS n FROM online_orders WHERE substr(created_at, 1, 10) = ?`).get(day).n;
  const deposits = db.prepare(`SELECT COUNT(*) AS n FROM deposit_orders WHERE substr(created_at, 1, 10) = ?`).get(day).n;
  const low = db.prepare('SELECT COUNT(*) AS n FROM stock WHERE quantity <= low_threshold').get().n;
  const parts = [
    `Sales: ${sales.n} · ${fmtMoney(sales.total)}`,
    sales.unpaid > 0.5 ? `unpaid ${fmtMoney(sales.unpaid)}` : '',
    money ? `Money in ${fmtMoney(money.in)} · out ${fmtMoney(money.out)}` : '',
    online || deposits ? `New orders: ${online} online, ${deposits} with deposit` : '',
    low ? `${low} product(s) low or out of stock` : '',
  ].filter(Boolean);
  return pushToStaff('summary', {
    title: `Today at COCOCE (${day})`,
    body: parts.join(' | '),
    url: '/admin?go=dashboard',
    tag: `summary-${day}`,
  });
}

/**
 * Runs what is due: the morning reminders after the morning hour, the evening summary after
 * the evening hour; each once a day. Called every 15 minutes by the always-running server, and by
 * the Vercel Cron jobs ({ only: 'morning' | 'evening' } runs that one now).
 */
export async function runPushSchedule({ only } = {}) {
  if (!pushConfigured()) return { skipped: 'push not set up' };
  const out = {};
  const hour = new Date().getHours();
  const day = localDay(0);
  if (only === 'morning' || (!only && hour >= MORNING_HOUR() && getSetting('push_morning_day') !== day)) {
    setSetting('push_morning_day', day);
    out.morning = await pushDueReminders();
  }
  if (only === 'evening' || (!only && hour >= EVENING_HOUR() && getSetting('push_evening_day') !== day)) {
    setSetting('push_evening_day', day);
    out.evening = await pushDaySummary();
  }
  return out;
}
export function startPushScheduler() {
  const run = () => runPushSchedule().catch((e) => console.error('[push schedule]', e.message));
  setTimeout(run, 20000);
  setInterval(run, 15 * 60 * 1000);
}

export function registerPushRoutes(app) {
  // Is sending set up on the server? (the dashboard hides the button when not)
  app.get('/api/push/status', requireAuth, (req, res) => {
    res.json({ configured: pushConfigured() });
  });

  // This device wants notifications (the token comes from Firebase in the browser).
  app.post(
    '/api/push/register',
    requireAuth,
    wrap((req, res) => {
      const token = String(req.body?.token || '').trim();
      if (!token || token.length > 4096) throw new Error('Missing device token');
      db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token); // a shared device: last user wins
      db.prepare('INSERT INTO push_tokens (token, user_id) VALUES (?, ?)').run(token, req.user.id);
      res.json({ ok: true });
    }),
  );

  // Turn off on this device, or on logout.
  app.post(
    '/api/push/unregister',
    requireAuth,
    wrap((req, res) => {
      db.prepare('DELETE FROM push_tokens WHERE token = ? AND user_id = ?').run(
        String(req.body?.token || ''),
        req.user.id,
      );
      res.json({ ok: true });
    }),
  );

  // My notification settings: the kinds I may get, and which I switched off.
  app.get('/api/push/prefs', requireAuth, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const muted = mutedOf(u);
    res.json(
      PUSH_KINDS.filter((k) => mayGet(u, k)).map((k) => ({ key: k.key, label: k.label, on: !muted.has(k.key) })),
    );
  });
  app.put(
    '/api/push/prefs',
    requireAuth,
    wrap((req, res) => {
      const off = Array.isArray(req.body?.off) ? req.body.off.filter((k) => KIND[k]) : [];
      db.prepare('UPDATE users SET push_muted = ? WHERE id = ?').run(JSON.stringify([...new Set(off)]), req.user.id);
      res.json({ ok: true });
    }),
  );

  // Send a test notification to my own devices.
  app.post(
    '/api/push/test',
    requireAuth,
    wrap(async (req, res) => {
      if (!pushConfigured()) throw new Error('Push is not set up on the server (FIREBASE_SERVICE_ACCOUNT).');
      const tokens = db.prepare('SELECT token FROM push_tokens WHERE user_id = ?').all(req.user.id);
      if (!tokens.length) throw new Error('Notifications are not turned on on any of your devices.');
      const data = { title: 'COCOCE', body: 'Notifications work on this device ✔', url: '/admin', tag: 'test' };
      let error = '';
      const ok = (
        await Promise.all(tokens.map((t) => sendTo(t.token, data).catch((e) => ((error = e.message), false))))
      ).filter(Boolean);
      if (!ok.length) throw new Error(error || 'Could not send. Turn notifications off and on again on this device.');
      res.json({ sent: ok.length });
    }),
  );
}
