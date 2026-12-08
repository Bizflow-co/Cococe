import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createHmac } from 'node:crypto';
import {
  whatsappEnabled,
  normalizePhone,
  maskPhone,
  sendWhatsappCode,
  NOT_ON_WHATSAPP,
  NO_WHATSAPP_ERRORS,
} from './whatsapp.js';
import { db, logActivity, getSetting } from './db.js';
import { wrap, num, required, opt, round2 } from './util.js';
import { perm, hashPassword, verifyPassword, checkPasswordStrength, hitLimit, limitWait } from './auth.js';
import { emailCustomer, notifyAdmin, smtpReady, sendEmailCode } from './notifier.js';

/*
 * Store customers: email + password accounts, the customer dashboard and order requests.
 *
 * Customers are kept apart from staff and admins on purpose: their own table (shop_accounts), their
 * own sessions and cookie ("csid"), and their own /api/shop/* routes. A customer session never sets
 * req.user, so it can't open any dashboard route.
 *
 * Guests don't need an account: the secret token in their order link (/order/WEB-…?t=…) gives the
 * same order page, tracking and requests for that one order.
 */

const SESSION_DAYS = 30;
// Returns and refunds can be asked for this many days after an order is completed.
export const RETURN_DAYS = Number(process.env.RETURN_DAYS || 14);

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
const isHttps = (req) => req.secure || req.headers['x-forwarded-proto'] === 'https';
const sessionCookie = (value, maxAge, req) =>
  `csid=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;

/** The site's address, for links in customer emails (SITE_URL overrides). */
let origin = process.env.SITE_URL || '';
export function rememberOrigin(req) {
  if (process.env.SITE_URL) return;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host) origin = `${isHttps(req) ? 'https' : 'http'}://${host}`;
}
const orderLink = (o) => `${origin}/order/${o.order_no}?t=${o.token}`;

/* ---------------- sessions ---------------- */

/** Attaches req.customer when the store session cookie is valid. Never touches req.user. */
export function loadCustomer(req, res, next) {
  const token = readCookie(req, 'csid');
  if (token) {
    const a = db
      .prepare(
        `SELECT a.* FROM shop_sessions s JOIN shop_accounts a ON a.id = s.account_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(sha256(token), Date.now());
    if (a) req.customer = a;
  }
  next();
}
const requireCustomer = (req, res, next) =>
  req.customer ? next() : res.status(401).json({ error: 'Please sign in to your account' });

const publicAccount = (a) => ({
  id: a.id,
  name: a.name,
  email: a.email,
  picture: a.picture,
  phone: a.phone,
  created_at: a.created_at,
  has_password: Boolean(a.password_hash),
  phone_verified: Boolean(a.phone_verified),
  email_verified: Boolean(a.email_verified),
  unread: db
    .prepare('SELECT COUNT(*) AS n FROM shop_notifications WHERE account_id = ? AND read_at IS NULL')
    .get(a.id).n,
});

// Light abuse protection for sign-in and requests: a few per IP per 10 minutes.
const hits = new Map();
function limited(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 600000);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

/* ---------------- orders: access, tracking, rules ---------------- */

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The order if this visitor may see it: its secret link token, or the signed-in owner. */
export function orderFor(req) {
  const o = db.prepare('SELECT * FROM online_orders WHERE order_no = ?').get(String(req.params.no));
  if (!o) return null;
  const t = String(req.query.t || req.body?.token || '');
  if (t && safeEqual(t, o.token)) return o;
  if (req.customer && o.account_id === req.customer.id) return o;
  return null;
}

const STATUS_NEWS = {
  paid: () => ['Payment confirmed', 'We have confirmed your payment and are preparing your order.'],
  ready: (o) =>
    o.fulfilment === 'delivery'
      ? ['Your order is on the way', 'Your order has left the shop and is on its way to you.']
      : ['Ready for pickup', 'Your order is ready. Bring your order number to the shop.'],
  completed: (o) => [
    o.fulfilment === 'delivery' ? 'Order delivered' : 'Order collected',
    'Thank you for shopping with us!',
  ],
  cancelled: () => ['Order cancelled', 'Your order has been cancelled.'],
};

/** In-app notification (signed-in customers) and email (account or order email) about an order. */
export function notifyCustomer(o, title, body) {
  if (o.account_id)
    db.prepare(
      'INSERT INTO shop_notifications (account_id, order_no, title, body) VALUES (?, ?, ?, ?)',
    ).run(o.account_id, o.order_no, title, body || null);
  const account = o.account_id
    ? db.prepare('SELECT email FROM shop_accounts WHERE id = ?').get(o.account_id)
    : null;
  const to = account?.email || o.email;
  if (to && origin)
    emailCustomer(
      to,
      `${o.order_no}: ${title}`,
      `<div style="font-family:sans-serif"><h2>${esc(title)}</h2><p>${esc(body || '')}</p>
       <p><a href="${esc(orderLink(o))}">View and manage order ${esc(o.order_no)}</a></p>
       <p style="color:#666;font-size:12px">This link is private to you; don't share it.</p></div>`,
    );
}
/**
 * Tells the customer about their order with deposit (e.g. it is ready to collect): in their store
 * account's notifications when they placed it signed in, and by email when we have their address.
 */
export function notifyDepositCustomer(o, title, body) {
  if (o.account_id)
    db.prepare(
      'INSERT INTO shop_notifications (account_id, order_no, title, body) VALUES (?, ?, ?, ?)',
    ).run(o.account_id, o.number, title, body || null);
  const account = o.account_id
    ? db.prepare('SELECT email FROM shop_accounts WHERE id = ?').get(o.account_id)
    : null;
  const to = o.client_email || account?.email;
  if (to && origin) {
    const link = `${origin}/deposit/${o.number}${o.token ? `?t=${o.token}` : ''}`;
    emailCustomer(
      to,
      `${o.number}: ${title}`,
      `<div style="font-family:sans-serif"><h2>${esc(title)}</h2><p>${esc(body || '')}</p>
       <p><a href="${esc(link)}">View your deposit slip ${esc(o.number)}</a></p>
       <p style="color:#666;font-size:12px">This link is private to you; don't share it.</p></div>`,
    );
  }
}
const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Called whenever an order's status changes (also when it is placed). */
export function orderStatusChanged(o, status) {
  db.prepare('INSERT INTO order_events (order_id, status) VALUES (?, ?)').run(o.id, status);
  const news = STATUS_NEWS[status]?.(o);
  if (news) notifyCustomer(o, ...news);
}

const requestsOf = (orderId) =>
  db
    .prepare('SELECT * FROM order_requests WHERE order_id = ? ORDER BY id DESC')
    .all(orderId)
    .map((r) => ({ ...r, items: r.items ? JSON.parse(r.items) : null }));

function completedAt(o) {
  const e = db
    .prepare("SELECT created_at FROM order_events WHERE order_id = ? AND status = 'completed' ORDER BY id DESC")
    .get(o.id);
  return e?.created_at || o.updated_at || o.created_at;
}
const ageDays = (t) => (Date.now() - new Date(String(t).replace(' ', 'T')).getTime()) / 86400000;

/**
 * What the customer may do with an order now.
 * - Cancel: before it is completed. An unpaid order with no payment sent is cancelled straight away;
 *   otherwise the shop decides (money may have to be refunded, the order may already be on its way).
 * - Return / refund: only completed orders, within RETURN_DAYS. Refunds can't go over what was paid
 *   minus refunds already asked for (rejected ones don't count).
 * - One open request of each kind at a time.
 */
export function orderActions(o, reqs = requestsOf(o.id)) {
  const open = (kind) =>
    reqs.some((r) => r.kind === kind && (r.status === 'pending' || (kind !== 'cancel' && r.status === 'approved')));
  const done = o.status === 'completed';
  const inWindow = done && ageDays(completedAt(o)) <= RETURN_DAYS;
  const refunded = reqs
    .filter((r) => r.kind === 'refund' && r.status !== 'rejected')
    .reduce((t, r) => t + (r.amount || 0), 0);
  const refundable = round2(Math.max(0, o.total - refunded));
  return {
    cancel: ['new', 'paid', 'ready'].includes(o.status) && !open('cancel'),
    cancel_now: o.status === 'new' && !o.payment_ref && !o.stock_taken,
    return: inWindow && !open('return'),
    refund: inWindow && refundable > 0 && !open('refund'),
    refundable,
    return_days: RETURN_DAYS,
    window_closed: done && !inWindow,
  };
}

/** The full order page for the customer: order, tracking steps, requests and allowed actions. */
export function orderDetail(o, publicOrder) {
  const reqs = requestsOf(o.id);
  return {
    ...publicOrder(o),
    phone: o.phone,
    address: o.address,
    events: db
      .prepare('SELECT status, created_at FROM order_events WHERE order_id = ? ORDER BY id')
      .all(o.id),
    requests: reqs.map((r) => ({
      id: r.id,
      kind: r.kind,
      reason: r.reason,
      items: r.items,
      amount: r.amount,
      status: r.status,
      admin_note: r.admin_note,
      created_at: r.created_at,
      updated_at: r.updated_at,
    })),
    actions: orderActions(o, reqs),
  };
}

const KIND_LABEL = { cancel: 'Cancellation', return: 'Return', refund: 'Refund' };

/* ================= routes (public: no staff login) ================= */

/**
 * h: { publicOrder(o), moveOrder(o, status, who), payLabel }
 * Registered before the staff login wall.
 */
export function registerCustomerRoutes(app, h) {
  app.use(['/api/store', '/api/shop'], (req, res, next) => {
    rememberOrigin(req);
    loadCustomer(req, res, next);
  });

  app.get('/api/shop/me', (req, res) =>
    res.json({
      account: req.customer ? publicAccount(req.customer) : null,
      two_step: Boolean(codeChannel()), // 6-digit sign-in codes are on
      code_channel: codeChannel(), // email | whatsapp
    }),
  );

  /** Logs the customer in on this browser (store cookie "csid"). */
  function startSession(req, res, accountId) {
    const token = randomBytes(32).toString('hex');
    const maxAge = SESSION_DAYS * 86400;
    db.prepare('DELETE FROM shop_sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO shop_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)').run(
      sha256(token),
      accountId,
      Date.now() + maxAge * 1000,
    );
    res.setHeader('Set-Cookie', sessionCookie(token, maxAge, req));
    res.json({
      account: publicAccount(db.prepare('SELECT * FROM shop_accounts WHERE id = ?').get(accountId)),
    });
  }

  /** Guest orders this browser still holds the private links for join the account. */
  function claimBrowserOrders(req, accountId) {
    for (const x of Array.isArray(req.body?.orders) ? req.body.orders.slice(0, 20) : []) {
      const o = db
        .prepare('SELECT id, token, account_id FROM online_orders WHERE order_no = ?')
        .get(String(x?.no || ''));
      if (o && !o.account_id && x.t && safeEqual(x.t, o.token))
        db.prepare('UPDATE online_orders SET account_id = ? WHERE id = ?').run(accountId, o.id);
    }
  }

  const accountEmail = (v) => {
    const e = required(v, 'Email').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Enter a valid email address');
    return e;
  };

  /* ---------- 2-step verification: a 6-digit code on WhatsApp ---------- */

  // Where codes go: email when the SMTP settings are there, otherwise WhatsApp when that is set up.
  // Only when the admin switched sign-in codes on (Online store page); off by default.
  const codeChannel = () =>
    getSetting('customer_codes', '0') !== '1'
      ? null
      : smtpReady()
        ? 'email'
        : whatsappEnabled()
          ? 'whatsapp'
          : null;
  /** "annette@gmail.com" → "an•••@gmail.com" */
  const maskEmail = (e) => {
    const [u, d] = String(e).split('@');
    return `${u.slice(0, 2)}•••@${d}`;
  };

  const OTP_MINUTES = 10;
  const OTP_TRIES = 5; // wrong codes before the code stops working
  const OTP_SENDS = 4; // codes per sign-in attempt (first + resends)
  const RESEND_AFTER = 45; // seconds

  /**
   * Starts a check: makes a code, sends it on WhatsApp and returns { otp: { ticket, phone } }.
   * The ticket (kept by the browser) says which check the typed code belongs to.
   * data: what to do once the code is right (register: the new account; login: the account id).
   */
  async function startOtp(req, res, { purpose, phone, email, accountId = null, data = null }) {
    const channel = codeChannel();
    const to = channel === 'email' ? email : phone;
    const toKey = 'otp-to:' + to;
    if (limitWait(toKey))
      return res.status(429).json({
        error: `Too many codes sent to this ${channel === 'email' ? 'email' : 'number'}. Try again in a little while.`,
      });
    const ticket = randomBytes(24).toString('hex');
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    let wamid = null;
    if (channel === 'email') {
      await sendEmailCode(to, code, { minutes: OTP_MINUTES, shop: shopName() });
    } else {
      try {
        wamid = await sendWhatsappCode(to, code);
      } catch (e) {
        if (!e.notOnWhatsapp) throw e;
        return res.status(400).json(notOnWhatsapp(purpose));
      }
    }
    hitLimit(toKey, 8, 3600000, 3600000);
    db.prepare('DELETE FROM shop_otps WHERE expires_at < ?').run(Date.now());
    db.prepare(
      `INSERT INTO shop_otps (ticket_hash, purpose, account_id, data, phone, code_hash, expires_at, sends, last_sent, wamid, channel)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      sha256(ticket),
      purpose,
      accountId,
      data && JSON.stringify(data),
      to, // where the code went: the email or the phone number
      sha256(ticket + code),
      Date.now() + OTP_MINUTES * 60000,
      Date.now(),
      wamid,
      channel,
    );
    const shown = channel === 'email' ? maskEmail(to) : maskPhone(to);
    res.status(purpose === 'register' ? 202 : 200).json({
      otp: { ticket, channel, to: shown, phone: shown, minutes: OTP_MINUTES, resend_after: RESEND_AFTER },
    });
  }

  const shopName = () => getSetting('shop_name') || 'Max Computer Ltd';

  /** The emailed code was right, so the email is theirs: guest orders placed with this email join the account. */
  function emailVerified(req, id) {
    const a = db.prepare('SELECT email FROM shop_accounts WHERE id = ?').get(id);
    db.prepare('UPDATE shop_accounts SET email_verified = 1 WHERE id = ?').run(id);
    db.prepare(
      'UPDATE online_orders SET account_id = ? WHERE account_id IS NULL AND lower(email) = ?',
    ).run(id, String(a.email).toLowerCase());
  }

  const phoneTaken = (phone, exceptId = 0) =>
    db.prepare('SELECT 1 FROM shop_accounts WHERE phone = ? AND id <> ?').get(phone, exceptId);

  function createAccount(req, { name, email, phone, password_hash }, verified) {
    if (db.prepare('SELECT 1 FROM shop_accounts WHERE lower(email) = ?').get(email))
      throw new Error('An account with this email already exists. Sign in instead.');
    if (phoneTaken(phone))
      throw new Error('This phone number is already used by another account. Sign in instead.');
    const r = db
      .prepare(
        "INSERT INTO shop_accounts (google_sub, email, name, phone, phone_verified, password_hash, last_login) VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime'))",
      )
      .run('email:' + email, email, name, phone, verified ? 1 : 0, password_hash);
    const id = Number(r.lastInsertRowid);
    logActivity({ name: 'Online store' }, 'New customer account', `${name} (${email})`);
    claimBrowserOrders(req, id);
    return id;
  }

  // Register with name, email, WhatsApp phone number and password. With WhatsApp set up, the
  // account is only created once the code sent to that number is typed in.
  // The email isn't verified, so earlier guest orders are only joined through this browser's
  // own order links, never by matching the email.
  app.post(
    '/api/shop/auth/register',
    wrap(async (req, res) => {
      const key = 'shop-register:' + req.ip;
      if (limitWait(key))
        return res
          .status(429)
          .json({ error: 'Too many new accounts from this connection. Try again later.' });
      const name = required(req.body?.name, 'Your name').trim().slice(0, 120);
      const email = accountEmail(req.body?.email);
      const phone = normalizePhone(required(req.body?.phone, 'WhatsApp phone number'));
      if (!phone) throw new Error('Enter a valid WhatsApp phone number, e.g. 0788 000 000');
      checkPasswordStrength(req.body?.password);
      if (db.prepare('SELECT 1 FROM shop_accounts WHERE lower(email) = ?').get(email))
        throw new Error('An account with this email already exists. Sign in instead.');
      if (phoneTaken(phone))
        throw new Error('This phone number is already used by another account. Sign in instead.');
      hitLimit(key, 5, 3600000, 3600000);
      const account = { name, email, phone, password_hash: hashPassword(req.body.password) };
      if (codeChannel())
        return startOtp(req, res, { purpose: 'register', phone, email, data: account });
      const id = createAccount(req, account, false);
      res.status(201);
      startSession(req, res, id);
    }),
  );

  // Sign in: email + password, then (with WhatsApp set up) the code sent to the account's number.
  app.post(
    '/api/shop/auth/login',
    wrap(async (req, res) => {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const key = `shop-login:${email}|${req.ip}`;
      const ipKey = 'shop-login-ip:' + req.ip;
      const wait = Math.max(limitWait(key), limitWait(ipKey));
      if (wait)
        return res
          .status(429)
          .json({ error: `Too many failed attempts. Try again in ${wait} minute(s).` });
      const a = email && db.prepare('SELECT * FROM shop_accounts WHERE lower(email) = ?').get(email);
      const pw = String(req.body?.password || '');
      if (!a || !a.password_hash || !verifyPassword(pw, a.password_hash)) {
        hitLimit(key, 5);
        hitLimit(ipKey, 20);
        if (a && !a.password_hash)
          return res.status(401).json({
            error:
              'This account was made with Google sign-in, which the store no longer uses. Please contact us to set a password.',
          });
        return res.status(401).json({ error: 'Wrong email or password' });
      }
      db.prepare('DELETE FROM rate_limits WHERE key = ?').run(key);
      if (codeChannel()) {
        const phone = normalizePhone(a.phone);
        if (codeChannel() === 'whatsapp' && !phone)
          return res.status(400).json({
            error: 'Your account has no WhatsApp number for the sign-in code. Please contact us.',
          });
        return startOtp(req, res, { purpose: 'login', phone, email: a.email, accountId: a.id });
      }
      finishLogin(req, res, a.id);
    }),
  );

  function finishLogin(req, res, id) {
    db.prepare("UPDATE shop_accounts SET last_login = datetime('now','localtime') WHERE id = ?").run(id);
    claimBrowserOrders(req, id);
    startSession(req, res, id);
  }

  const findOtp = (ticket) =>
    db
      .prepare('SELECT * FROM shop_otps WHERE ticket_hash = ? AND expires_at > ?')
      .get(sha256(String(ticket || '')), Date.now());

  // The 6-digit code: creates the account (register) or signs in (login).
  app.post(
    '/api/shop/auth/otp',
    wrap((req, res) => {
      const ticket = String(req.body?.ticket || '');
      const o = findOtp(ticket);
      if (!o)
        return res
          .status(410)
          .json({ error: 'This code has expired. Go back and try again.', expired: true });
      const code = String(req.body?.code || '').replace(/\D/g, '');
      if (code.length !== 6 || !safeEqual(sha256(ticket + code), o.code_hash)) {
        const left = OTP_TRIES - o.attempts - 1;
        if (left <= 0) {
          db.prepare('DELETE FROM shop_otps WHERE ticket_hash = ?').run(o.ticket_hash);
          return res
            .status(410)
            .json({ error: 'Too many wrong codes. Go back and try again.', expired: true });
        }
        db.prepare('UPDATE shop_otps SET attempts = attempts + 1 WHERE ticket_hash = ?').run(
          o.ticket_hash,
        );
        return res
          .status(401)
          .json({ error: `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` });
      }
      db.prepare('DELETE FROM shop_otps WHERE ticket_hash = ?').run(o.ticket_hash);
      if (o.purpose === 'register') {
        const id = createAccount(req, JSON.parse(o.data), o.channel === 'whatsapp');
        if (o.channel === 'email') emailVerified(req, id);
        res.status(201);
        return startSession(req, res, id);
      }
      if (o.channel === 'email') emailVerified(req, o.account_id);
      else db.prepare('UPDATE shop_accounts SET phone_verified = 1 WHERE id = ?').run(o.account_id);
      finishLogin(req, res, o.account_id);
    }),
  );

  /** The answer when a number has no WhatsApp: sign-up goes back to the phone field. */
  const notOnWhatsapp = (purpose) =>
    purpose === 'register'
      ? { error: NOT_ON_WHATSAPP, field: 'phone', not_on_whatsapp: true }
      : {
          error:
            "The phone number on your account isn't on WhatsApp, so we can't send your sign-in code. Please contact us.",
          not_on_whatsapp: true,
        };

  // The code screen asks every few seconds whether WhatsApp reported the code as undeliverable.
  app.get('/api/shop/auth/otp/status', (req, res) => {
    const o = findOtp(req.query.ticket);
    if (!o) return res.json({ expired: true });
    if (o.failed === 'no_whatsapp') {
      db.prepare('DELETE FROM shop_otps WHERE ticket_hash = ?').run(o.ticket_hash);
      return res.json({ failed: true, ...notOnWhatsapp(o.purpose) });
    }
    res.json({ delivered: o.failed === 'delivered' });
  });

  // Meta's webhook: delivery reports for the codes (Meta › WhatsApp › Configuration › Webhook).
  app.get('/api/whatsapp/webhook', (req, res) => {
    const token = process.env.WHATSAPP_VERIFY_TOKEN;
    if (token && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === token)
      return res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
    res.status(403).end();
  });
  app.post('/api/whatsapp/webhook', (req, res) => {
    const secret = process.env.WHATSAPP_APP_SECRET;
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const want =
      secret && req.rawBody
        ? 'sha256=' + createHmac('sha256', secret).update(req.rawBody).digest('hex')
        : '';
    if (!want || !safeEqual(sig, want)) return res.status(401).end();
    for (const entry of req.body?.entry || [])
      for (const ch of entry.changes || [])
        for (const st of ch.value?.statuses || []) {
          if (!st.id) continue;
          if (st.status === 'failed') {
            const noWa = (st.errors || []).some((e) => NO_WHATSAPP_ERRORS.includes(Number(e.code)));
            if (noWa) console.warn('WhatsApp: number has no WhatsApp', st.recipient_id);
            else console.error('WhatsApp code failed', JSON.stringify(st.errors || []));
            db.prepare('UPDATE shop_otps SET failed = ? WHERE wamid = ?').run(
              noWa ? 'no_whatsapp' : 'failed',
              st.id,
            );
          } else if (st.status === 'delivered' || st.status === 'read') {
            db.prepare(
              "UPDATE shop_otps SET failed = 'delivered' WHERE wamid = ? AND failed IS NULL",
            ).run(st.id);
          }
        }
    res.sendStatus(200);
  });

  // Send a new code for the same check.
  app.post(
    '/api/shop/auth/otp/resend',
    wrap(async (req, res) => {
      const ticket = String(req.body?.ticket || '');
      const o = findOtp(ticket);
      if (!o)
        return res
          .status(410)
          .json({ error: 'This code has expired. Go back and try again.', expired: true });
      const wait = Math.ceil((o.last_sent + RESEND_AFTER * 1000 - Date.now()) / 1000);
      if (wait > 0) throw new Error(`Wait ${wait} seconds before asking for a new code.`);
      if (o.sends >= OTP_SENDS) throw new Error('No more codes for this try. Go back and start again.');
      const code = String(randomInt(0, 1000000)).padStart(6, '0');
      let wamid = null;
      if (o.channel === 'email') {
        await sendEmailCode(o.phone, code, { minutes: OTP_MINUTES, shop: shopName() });
      } else {
        try {
          wamid = await sendWhatsappCode(o.phone, code);
        } catch (e) {
          if (!e.notOnWhatsapp) throw e;
          db.prepare('DELETE FROM shop_otps WHERE ticket_hash = ?').run(o.ticket_hash);
          return res.status(400).json(notOnWhatsapp(o.purpose));
        }
      }
      db.prepare(
        'UPDATE shop_otps SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent = ?, expires_at = ?, wamid = ?, failed = NULL WHERE ticket_hash = ?',
      ).run(sha256(ticket + code), Date.now(), Date.now() + OTP_MINUTES * 60000, wamid, o.ticket_hash);
      res.json({ ok: true, resend_after: RESEND_AFTER });
    }),
  );

  // Change the password. Other browsers are signed out.
  app.put(
    '/api/shop/me/password',
    requireCustomer,
    wrap((req, res) => {
      const a = req.customer;
      if (a.password_hash && !verifyPassword(String(req.body?.current || ''), a.password_hash))
        throw new Error('Current password is wrong');
      checkPasswordStrength(req.body?.password);
      db.prepare('UPDATE shop_accounts SET password_hash = ? WHERE id = ?').run(
        hashPassword(req.body.password),
        a.id,
      );
      db.prepare('DELETE FROM shop_sessions WHERE account_id = ?').run(a.id);
      startSession(req, res, a.id);
    }),
  );

  app.post('/api/shop/auth/logout', (req, res) => {
    const token = readCookie(req, 'csid');
    if (token) db.prepare('DELETE FROM shop_sessions WHERE token_hash = ?').run(sha256(token));
    res.setHeader('Set-Cookie', sessionCookie('', 0, req));
    res.json({ ok: true });
  });

  // Profile: name (and the phone number if the account has none yet). The email is the login.
  app.put(
    '/api/shop/me',
    requireCustomer,
    wrap((req, res) => {
      const name = required(req.body?.name, 'Name').slice(0, 120);
      // The WhatsApp number receives the sign-in codes, so it can only be added here when missing.
      let phone = req.customer.phone;
      if (!phone && opt(req.body?.phone)) {
        phone = normalizePhone(req.body.phone);
        if (!phone) throw new Error('Enter a valid phone number');
        if (db.prepare('SELECT 1 FROM shop_accounts WHERE phone = ? AND id <> ?').get(phone, req.customer.id))
          throw new Error('This phone number is already used by another account');
      }
      db.prepare('UPDATE shop_accounts SET name = ?, phone = ? WHERE id = ?').run(name, phone, req.customer.id);
      res.json({ account: publicAccount(db.prepare('SELECT * FROM shop_accounts WHERE id = ?').get(req.customer.id)) });
    }),
  );

  app.get('/api/shop/orders', requireCustomer, (req, res) => {
    const rows = db
      .prepare('SELECT * FROM online_orders WHERE account_id = ? ORDER BY id DESC LIMIT 200')
      .all(req.customer.id);
    res.json(
      rows.map((o) => {
        const reqs = requestsOf(o.id);
        return {
          ...h.publicOrder(o),
          open_requests: reqs.filter((r) => r.status === 'pending' || r.status === 'approved').length,
        };
      }),
    );
  });

  // Payment history: every order's payment, with refunds asked for / made.
  app.get('/api/shop/payments', requireCustomer, (req, res) => {
    const rows = db
      .prepare('SELECT * FROM online_orders WHERE account_id = ? ORDER BY id DESC LIMIT 200')
      .all(req.customer.id);
    res.json(
      rows.map((o) => {
        const ev = db.prepare("SELECT created_at FROM order_events WHERE order_id = ? AND status = 'paid'").get(o.id);
        const refunds = requestsOf(o.id).filter((r) => r.kind === 'refund' || r.kind === 'cancel');
        const confirmed = ['paid', 'ready', 'completed'].includes(o.status) || Boolean(ev);
        return {
          order_no: o.order_no,
          created_at: o.created_at,
          method: h.payLabel[o.payment_method] || o.payment_method,
          ref: o.payment_ref,
          amount: o.total,
          status:
            o.status === 'cancelled' && !confirmed
              ? 'cancelled'
              : confirmed
                ? 'confirmed'
                : o.payment_ref
                  ? 'checking'
                  : 'waiting',
          confirmed_at: ev?.created_at || null,
          refunds: refunds
            .filter((r) => r.kind === 'refund' || (r.kind === 'cancel' && confirmed && r.status !== 'rejected'))
            .map((r) => ({ kind: r.kind, amount: r.kind === 'refund' ? r.amount : o.total, status: r.status, note: r.admin_note })),
        };
      }),
    );
  });

  app.get('/api/shop/notifications', requireCustomer, (req, res) =>
    res.json(
      db
        .prepare('SELECT * FROM shop_notifications WHERE account_id = ? ORDER BY id DESC LIMIT 100')
        .all(req.customer.id),
    ),
  );
  app.post('/api/shop/notifications/read', requireCustomer, (req, res) => {
    db.prepare(
      "UPDATE shop_notifications SET read_at = datetime('now','localtime') WHERE account_id = ? AND read_at IS NULL",
    ).run(req.customer.id);
    res.json({ ok: true });
  });

  /* ---------- order page, cancellation and requests (guests by link, or signed in) ---------- */

  app.get('/api/store/orders/:no', (req, res) => {
    const o = orderFor(req);
    if (!o) return res.status(404).json({ error: 'Order not found' });
    res.json(orderDetail(o, h.publicOrder));
  });

  app.post(
    '/api/store/orders/:no/requests',
    wrap(async (req, res) => {
      const o = orderFor(req);
      if (!o) return res.status(404).json({ error: 'Order not found' });
      if (limited('req|' + req.ip, 15))
        return res.status(429).json({ error: 'Too many requests. Please call us instead.' });
      const b = req.body || {};
      const kind = String(b.kind);
      if (!KIND_LABEL[kind]) throw new Error('Choose what you want to ask for');
      const reason = required(b.reason, 'Reason').slice(0, 1000);
      const can = orderActions(o);
      const who = { name: `${o.customer_name} (customer)` };

      if (kind === 'cancel') {
        if (!can.cancel)
          throw new Error(
            o.status === 'completed'
              ? 'This order has already been delivered or collected. You can ask for a return instead.'
              : o.status === 'cancelled'
                ? 'This order is already cancelled.'
                : 'A cancellation request for this order is already waiting for an answer.',
          );
        if (can.cancel_now) {
          // Not paid and nothing sent yet: cancel straight away (no stock was taken).
          await h.moveOrder(o, 'cancelled', who);
          db.prepare(
            "INSERT INTO order_requests (order_id, kind, reason, status, admin_note, decided_by, updated_at) VALUES (?, 'cancel', ?, 'completed', ?, ?, datetime('now','localtime'))",
          ).run(o.id, reason, 'Cancelled straight away: the order was not paid yet.', 'Automatic');
          logActivity(who, 'Online order cancelled by customer', `${o.order_no}: ${reason}`);
          const after = db.prepare('SELECT * FROM online_orders WHERE id = ?').get(o.id);
          return res.json(orderDetail(after, h.publicOrder));
        }
      }

      let items = null;
      let amount = null;
      if (kind === 'return') {
        if (!can.return)
          throw new Error(
            o.status !== 'completed'
              ? 'Returns can be asked for once you have received the order. You can ask to cancel it instead.'
              : can.window_closed
                ? `Returns can be asked for within ${RETURN_DAYS} days of receiving the order. Please contact us.`
                : 'A return request for this order is already open.',
          );
        const ordered = new Map(JSON.parse(o.items).map((i) => [Number(i.id), i]));
        items = [];
        for (const line of Array.isArray(b.items) ? b.items : []) {
          const i = ordered.get(Number(line.id));
          const qty = Math.floor(Number(line.qty));
          if (!i || !(qty >= 1)) continue;
          if (qty > i.qty) throw new Error(`You ordered only ${i.qty} × ${i.name}`);
          items.push({ id: i.id, name: i.name, qty });
        }
        if (!items.length) throw new Error('Choose the product(s) you want to return');
      }
      if (kind === 'refund') {
        if (!can.refund)
          throw new Error(
            o.status !== 'completed'
              ? 'Refunds can be asked for on completed orders. To stop an order, ask to cancel it.'
              : can.window_closed
                ? `Refunds can be asked for within ${RETURN_DAYS} days of receiving the order. Please contact us.`
                : can.refundable <= 0
                  ? 'The full amount of this order has already been asked for.'
                  : 'A refund request for this order is already open.',
          );
        amount = round2(num(b.amount, 'Refund amount', { min: 0.01 }));
        if (amount > can.refundable)
          throw new Error(`You can ask for at most ${can.refundable} on this order`);
      }

      const r = db
        .prepare('INSERT INTO order_requests (order_id, kind, reason, items, amount) VALUES (?, ?, ?, ?, ?)')
        .run(o.id, kind, reason, items ? JSON.stringify(items) : null, amount);
      logActivity(who, `${KIND_LABEL[kind]} request`, `${o.order_no}: ${reason}`);
      notifyCustomer(
        o,
        `${KIND_LABEL[kind]} request received`,
        'We will look at your request and let you know our answer.',
      );
      notifyAdmin(`${KIND_LABEL[kind]} request for ${o.order_no}`, [
        `${o.customer_name} (${o.phone}) asked for a ${KIND_LABEL[kind].toLowerCase()} on order ${o.order_no}.`,
        amount ? `Amount: ${amount}` : '',
        items ? `Products: ${items.map((i) => `${i.qty} × ${i.name}`).join(', ')}` : '',
        `Reason: ${reason}`,
        'Open the dashboard → Online orders → Customer requests to answer it.',
      ].filter(Boolean));
      res.status(201).json({ id: Number(r.lastInsertRowid), ...orderDetail(o, h.publicOrder) });
    }),
  );
}

/* ================= admin: review requests (staff login + Online orders permission) ================= */

const REQUEST_NEXT = {
  pending: ['approved', 'rejected'],
  approved: ['completed', 'rejected'],
  completed: [],
  rejected: [],
};
const DONE_TEXT = {
  cancel: 'Refund sent',
  return: 'Return received',
  refund: 'Refund sent',
};

export function registerRequestAdminRoutes(app, h) {
  const listQuery = `
    SELECT r.*, o.order_no, o.customer_name, o.phone, o.email, o.total, o.status AS order_status,
           o.payment_method, o.payment_ref, a.email AS account_email
    FROM order_requests r JOIN online_orders o ON o.id = r.order_id
    LEFT JOIN shop_accounts a ON a.id = o.account_id`;
  const row = (r) => ({ ...r, items: r.items ? JSON.parse(r.items) : null });

  app.get('/api/order-requests', perm('orders', 'view'), (req, res) =>
    res.json(db.prepare(`${listQuery} ORDER BY r.status = 'pending' DESC, r.id DESC LIMIT 500`).all().map(row)),
  );

  app.put(
    '/api/order-requests/:id',
    perm('orders', 'edit'),
    wrap(async (req, res) => {
      const r = db.prepare(`${listQuery} WHERE r.id = ?`).get(req.params.id);
      if (!r) return res.status(404).json({ error: 'Request not found' });
      const b = req.body || {};
      const from = b.from === undefined ? r.status : String(b.from);
      if (from !== r.status) throw new Error('This request was just answered by someone else. Refresh the page.');
      let status = String(b.status || r.status);
      const note = opt(b.admin_note)?.slice(0, 1000) ?? null;
      if (status !== r.status && !REQUEST_NEXT[r.status].includes(status))
        throw new Error(`A ${r.status} request can't be marked ${status}`);
      if (status === 'rejected' && !note) throw new Error('Tell the customer why (the note is shown to them)');
      const o = db.prepare('SELECT * FROM online_orders WHERE id = ?').get(r.order_id);

      if (r.kind === 'cancel' && status === 'approved') {
        if (!['new', 'paid', 'ready'].includes(o.status))
          throw new Error(`${o.order_no} is already ${o.status}; it can't be cancelled now.`);
        const paid = o.stock_taken || ['paid', 'ready'].includes(o.status);
        await h.moveOrder(o, 'cancelled', req.user); // puts any stock taken back
        if (!paid) status = 'completed'; // nothing to refund
      }

      const changed = db
        .prepare(
          "UPDATE order_requests SET status = ?, admin_note = COALESCE(?, admin_note), decided_by = ?, updated_at = datetime('now','localtime') WHERE id = ? AND status = ?",
        )
        .run(status, note, req.user.name, r.id, r.status);
      if (!changed.changes) throw new Error('This request was just answered by someone else. Refresh the page.');

      const label = KIND_LABEL[r.kind];
      const title =
        status === 'approved'
          ? `${label} approved`
          : status === 'rejected'
            ? `${label} request declined`
            : status === 'completed'
              ? r.kind === 'cancel' && r.status === 'pending'
                ? 'Cancellation approved'
                : DONE_TEXT[r.kind]
              : `${label} request updated`;
      notifyCustomer(o, title, note || '');
      logActivity(req.user, `${label} request ${status}`, `${o.order_no}${note ? `: ${note}` : ''}`);
      res.json(row(db.prepare(`${listQuery} WHERE r.id = ?`).get(r.id)));
    }),
  );
}

export const openRequestCount = () =>
  db.prepare("SELECT COUNT(*) AS n FROM order_requests WHERE status IN ('pending','approved')").get().n;
