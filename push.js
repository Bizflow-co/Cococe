/*
 * Push notifications to staff phones and computers (Firebase Cloud Messaging).
 *
 * - A staff member taps "Turn on notifications" in the dashboard; the browser gives a device
 *   token, which is saved here (push_tokens) for that user.
 * - Every activity written to the activity log (a sale, a stock change, an online order, a login …)
 *   becomes a notification: admins get all of them; staff get the ones of the parts of the
 *   dashboard their permissions open (activityModule() below). Nobody is told about their own action.
 * - Sending needs FIREBASE_SERVICE_ACCOUNT on the server: the JSON key from Firebase console →
 *   Project settings → Service accounts → Generate new private key (the whole JSON, or it in
 *   base64). It is a secret: only in .env / the host's settings, never in the code.
 *   Without it nothing is sent and the app works as before.
 */
import { createSign } from 'node:crypto';
import { db, onActivity } from './db.js';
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

/**
 * Notifies every active user allowed to view `module` (e.g. 'sales'); module null = admins only.
 * `except` is the user id who did it (not told about their own action).
 * Never throws and gives up after 5 seconds, so a slow or broken push never stops a sale or an order.
 * `url` is the dashboard page opened when the notification is tapped.
 */
export async function pushToStaff(module, { title, body = '', url = '/admin', tag, except } = {}) {
  if (!pushConfigured()) return 0;
  try {
    const rows = db
      .prepare(
        `SELECT t.token, u.* FROM push_tokens t JOIN users u ON u.id = t.user_id WHERE u.status = 'active'`,
      )
      .all();
    const tokens = rows
      .filter((r) => r.id !== except)
      .filter((r) => r.role === 'admin' || (module && can(publicUser(r), module)))
      .map((r) => r.token);
    if (!tokens.length) return 0;
    const data = { title: String(title).slice(0, 120), body: String(body).slice(0, 300), url, tag: tag || module };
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

// On Vercel the function may stop once the answer is sent: ask it to finish sending first.
const keepAlive = (p) => globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(p);

onActivity((a) => {
  if (!pushConfigured()) return;
  const who = a.user_name && a.user_name !== 'system' ? ` — by ${a.user_name}` : '';
  const p = pushToStaff(activityModule(a.action), {
    title: a.action,
    body: `${a.details || ''}${who}`.replace(/^ — /, '').slice(0, 300),
    except: a.user_id,
    tag: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  });
  keepAlive(p);
});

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
