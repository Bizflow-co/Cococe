import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { db } from './db.js';

// Every admin-panel section a staff member can be given. Staff, Settings and the Personal workspace stay admin-only.
export const MODULES = [
  'sales',
  'installments',
  'proformas',
  'deliveries',
  'stock',
  'orders',
  'deposits', // orders with a deposit (deposit slips)
  'storefront',
  'customers',
  'suppliers',
  'warranty',
  'tradeins',
  'expenses',
  'loans',
  'credits',
  'reports',
  'activity',
  'repairs',
  'installations', // workshop
];
/** Deleting and voiding (anything) is for the admin and accountants only. */
export const LEVELS = ['none', 'view', 'edit'];
export const STAFF_TYPES = ['accountant', 'seller', 'technician'];
export const staffTypeOf = (v) => (STAFF_TYPES.includes(v) ? v : null);
// Sections only one staff type may ever have (admins always have them).
export const ONLY_FOR = {
  installments: 'accountant',
  repairs: 'technician',
  installations: 'technician',
};
// Sections that used to be part of a bigger one: older accounts keep the level of the parent.
const INHERIT = {
  proformas: 'sales',
  deliveries: 'sales',
  warranty: 'sales',
  tradeins: 'sales',
  orders: 'stock',
  deposits: 'sales',
  storefront: 'stock',
};
const SESSION_DAYS = 7; // how long the browser keeps the cookie
// Auto logout: a login nobody has used for this long ends (also when the app was closed).
// The browser also logs out an open tab after the same time without mouse, keyboard or touch.
export const IDLE_MINUTES = 10;
const IDLE_MS = IDLE_MINUTES * 60000;

/* ---------------- passwords ---------------- */

export function hashPassword(pw) {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8)
    throw new Error('Password must be at least 8 characters');
}

/* ---------------- permissions ---------------- */

export function cleanPermissions(p = {}) {
  const out = {};
  const ok = (v) => LEVELS.includes(v);
  for (const m of MODULES) {
    if (ok(p[m])) out[m] = p[m];
    else if (INHERIT[m] && ok(p[INHERIT[m]])) out[m] = p[INHERIT[m]];
    else if (m === 'reports')
      out[m] = ['stock', 'loans', 'credits', 'sales'].some((x) => ['view', 'edit'].includes(p[x]))
        ? 'view'
        : 'none';
    else out[m] = 'none';
  }
  return out;
}

/** Switches off the sections this staff type is not allowed to have, whatever was saved. */
function limitByType(perms, type) {
  for (const [m, t] of Object.entries(ONLY_FOR)) if (type !== t) perms[m] = 'none';
  return perms;
}

/** Can this user do `level` ('view' | 'edit') on `module`? */
export function can(user, module, level = 'view') {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const p = user.permissions[module] || 'none';
  return level === 'view' ? p === 'view' || p === 'edit' : p === 'edit';
}

/** Deleting and voiding (anything) is for the admin and accountants only. */
export const canDelete = (u) => u?.role === 'admin' || u?.staff_type === 'accountant';

/** May this user see stock purchase (buying) prices? */
export const canSeeCost = (u) => u?.role === 'admin' || Boolean(u?.see_cost);
/** May this user see stock selling prices? */
export const canSeePrice = (u) => u?.role === 'admin' || Boolean(u?.see_price);

export function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    super_admin: u.role === 'admin' && Boolean(u.super_admin),
    status: u.status,
    staff_type: u.role === 'admin' ? null : u.staff_type || null,
    profile_image: u.profile_image || null,
    see_cost: u.role === 'admin' || Boolean(u.see_cost),
    see_price: u.role === 'admin' || u.see_price === undefined || Boolean(u.see_price),
    permissions:
      u.role === 'admin'
        ? Object.fromEntries(MODULES.map((m) => [m, 'edit']))
        : limitByType(
            cleanPermissions(JSON.parse(u.permissions || '{}')),
            u.staff_type || (u.role === 'technician' ? 'technician' : null),
          ),
    created_at: u.created_at,
    last_login: u.last_login,
  };
}

/* ---------------- sessions ---------------- */

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function createSession(res, req, userId) {
  const token = randomBytes(32).toString('hex');
  const maxAge = SESSION_DAYS * 86400;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    sha256(token),
    userId,
    Date.now() + IDLE_MS,
  );
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()); // housekeeping
  // append, not set: a "remember this browser" cookie may be going out with it (staff-codes.js)
  res.append('Set-Cookie', cookie('sid', token, maxAge, req));
}

export function destroySession(req, res) {
  const token = readCookie(req, 'sid');
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', cookie('sid', '', 0, req));
}

/** Signs the person out everywhere; trusted browsers must enter a sign-in code again too. */
export function destroyUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM staff_devices WHERE user_id = ?').run(userId);
}

export function cookie(name, value, maxAge, req) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/* ---------------- middleware ---------------- */

/** Attaches req.user if the session cookie is valid and the account is active. */
export function loadUser(req, res, next) {
  const token = readCookie(req, 'sid');
  if (token) {
    const hash = sha256(token);
    const u = db
      .prepare(
        `
      SELECT u.*, s.expires_at AS session_end, s.unlocked AS session_unlocked FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'
    `,
      )
      .get(hash, Date.now());
    if (u) {
      req.user = publicUser(u);
      req.sessionHash = hash;
      // the dashboard / analytics password check was passed in this session
      req.dashUnlocked = Boolean(u.session_unlocked);
      // Using the app moves the auto logout forward (at most one write a minute).
      const end = Date.now() + IDLE_MS;
      if (Math.abs(end - u.session_end) > 60000)
        db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(end, hash);
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin')
    return res.status(403).json({ error: 'Only an admin can do this' });
  next();
}

export const perm = (module, level) => (req, res, next) => {
  if (!can(req.user, module, level)) {
    return res.status(403).json({ error: `You don't have ${level} access to ${module}` });
  }
  next();
};

/* ---------------- login rate limiting ---------------- */

/*
 * Kept in the database so every server instance (Vercel runs several) sees the same counts.
 * Per email + connection: 5 wrong passwords lock that pair for 15 minutes.
 * Per connection: 20 wrong passwords (any emails) lock it for 15 minutes, against password guessing
 * across many accounts.
 */
const LOCK_MS = 15 * 60 * 1000;
const RULES = [
  { prefix: 'login', max: 5 },
  { prefix: 'login-ip', max: 20 },
];

/** Adds one hit to `key`; once `max` hits fall inside `windowMs` the key is locked for `lockMs`. */
export function hitLimit(key, max, windowMs = LOCK_MS, lockMs = LOCK_MS) {
  const now = Date.now();
  const r = db.prepare('SELECT * FROM rate_limits WHERE key = ?').get(key);
  let count = r && now - r.since < windowMs ? r.count + 1 : 1;
  const since = r && now - r.since < windowMs ? r.since : now;
  let until = r?.until > now ? r.until : 0;
  if (count >= max) {
    until = now + lockMs;
    count = 0;
  }
  db.prepare(
    `INSERT INTO rate_limits (key, count, since, until) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET count = excluded.count, since = excluded.since, until = excluded.until`,
  ).run(key, count, since, until);
  // tidy old rows now and then
  if (Math.random() < 0.02)
    db.prepare('DELETE FROM rate_limits WHERE until < ? AND since < ?').run(now, now - 86400000);
}

/** Minutes left while `key` is locked, else 0. */
export function limitWait(key) {
  const r = db.prepare('SELECT until FROM rate_limits WHERE key = ?').get(key);
  return r && r.until > Date.now() ? Math.ceil((r.until - Date.now()) / 60000) : 0;
}

const loginKeys = ({ email, ip }) => [`login:${email}|${ip}`, `login-ip:${ip}`];

export function loginBlocked(who) {
  return Math.max(...loginKeys(who).map(limitWait));
}
export function loginFailed(who) {
  loginKeys(who).forEach((k, i) => hitLimit(k, RULES[i].max));
}
export function loginSucceeded(who) {
  db.prepare('DELETE FROM rate_limits WHERE key = ?').run(loginKeys(who)[0]);
}
