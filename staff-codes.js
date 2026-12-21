/**
 * 2-step sign-in for staff and admins: after the right password, a 6-digit code is emailed to the
 * account's email and must be typed in before the session starts. Someone who learns a password
 * still can't get into the dashboard without that inbox.
 *
 * On only when the admin switched it on (Settings → Sign-in security) and email works.
 * "Remember this browser" skips the code on that browser for 30 days; changing or resetting the
 * password, or disabling the account, forgets every remembered browser (auth.js destroyUserSessions).
 */
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto';
import { db, getSetting } from './db.js';
import { readCookie, cookie, hitLimit, limitWait } from './auth.js';
import { sendEmailCode, smtpReady } from './notifier.js';

const OTP_MINUTES = 10;
const OTP_TRIES = 5; // wrong codes before the code stops working (then: password again)
const OTP_SENDS = 4; // codes per sign-in (first + resends)
export const RESEND_AFTER = 45; // seconds
const TRUST_DAYS = 30;
const DEVICE_COOKIE = 'sdev';

const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const maskEmail = (e) => {
  const [u, d] = String(e).split('@');
  return `${u.slice(0, 2)}•••@${d}`;
};
const shopName = () => getSetting('shop_name') || 'COCOCE Ltd';

/** Codes are asked for when the admin switched them on and the email server is set up. */
export const staffCodesOn = () => getSetting('staff_codes', '0') === '1' && smtpReady();

/** This browser was trusted by this person (the code was typed here in the last 30 days). */
export function trustedDevice(req, userId) {
  const token = readCookie(req, DEVICE_COOKIE);
  if (!token) return false;
  return Boolean(
    db
      .prepare('SELECT 1 FROM staff_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?')
      .get(sha256(token), userId, Date.now()),
  );
}

function trustDevice(req, res, userId) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM staff_devices WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO staff_devices (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    sha256(token),
    userId,
    Date.now() + TRUST_DAYS * 86400000,
  );
  res.append('Set-Cookie', cookie(DEVICE_COOKIE, token, TRUST_DAYS * 86400, req));
}

/** Right password: email a code and answer { otp } instead of signing in. */
export async function startStaffCode(res, u) {
  const key = 'staff-otp:' + u.id;
  if (limitWait(key))
    return res
      .status(429)
      .json({ error: 'Too many sign-in codes sent to this account. Try again in a little while.' });
  const ticket = randomBytes(24).toString('hex');
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await sendEmailCode(u.email, code, { minutes: OTP_MINUTES, shop: shopName() });
  hitLimit(key, 8, 3600000, 3600000);
  db.prepare('DELETE FROM staff_otps WHERE expires_at < ? OR user_id = ?').run(Date.now(), u.id);
  db.prepare(
    `INSERT INTO staff_otps (ticket_hash, user_id, code_hash, expires_at, sends, last_sent)
     VALUES (?, ?, ?, ?, 1, ?)`,
  ).run(sha256(ticket), u.id, sha256(ticket + code), Date.now() + OTP_MINUTES * 60000, Date.now());
  res.json({
    otp: {
      ticket,
      staff: true,
      channel: 'email',
      to: maskEmail(u.email),
      minutes: OTP_MINUTES,
      resend_after: RESEND_AFTER,
    },
  });
}

const findOtp = (ticket) =>
  db
    .prepare('SELECT * FROM staff_otps WHERE ticket_hash = ? AND expires_at > ?')
    .get(sha256(ticket || ''), Date.now());

const expired = (res, msg = 'This code has expired. Sign in again.') =>
  res.status(410).json({ error: msg, expired: true });

/**
 * POST /api/auth/otp { ticket, code, remember } and POST /api/auth/otp/resend { ticket }.
 * `signIn(req, res, user)` starts the session once the code is right.
 */
export function registerStaffCodeRoutes(app, { wrap, signIn }) {
  app.post(
    '/api/auth/otp',
    wrap((req, res) => {
      const ticket = String(req.body?.ticket || '');
      const o = findOtp(ticket);
      if (!o) return expired(res);
      const code = String(req.body?.code || '').replace(/\D/g, '');
      if (code.length !== 6 || !same(sha256(ticket + code), o.code_hash)) {
        const left = OTP_TRIES - o.attempts - 1;
        if (left <= 0) {
          db.prepare('DELETE FROM staff_otps WHERE ticket_hash = ?').run(o.ticket_hash);
          return expired(res, 'Too many wrong codes. Sign in again.');
        }
        db.prepare('UPDATE staff_otps SET attempts = attempts + 1 WHERE ticket_hash = ?').run(
          o.ticket_hash,
        );
        return res
          .status(401)
          .json({ error: `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` });
      }
      db.prepare('DELETE FROM staff_otps WHERE ticket_hash = ?').run(o.ticket_hash);
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(o.user_id);
      if (!u || u.status !== 'active')
        return res.status(403).json({ error: 'This account is not active. Contact the admin.' });
      if (req.body?.remember) trustDevice(req, res, u.id);
      signIn(req, res, u);
    }),
  );

  app.post(
    '/api/auth/otp/resend',
    wrap(async (req, res) => {
      const ticket = String(req.body?.ticket || '');
      const o = findOtp(ticket);
      if (!o) return expired(res);
      const wait = Math.ceil((o.last_sent + RESEND_AFTER * 1000 - Date.now()) / 1000);
      if (wait > 0) throw new Error(`Wait ${wait} seconds before asking for a new code.`);
      if (o.sends >= OTP_SENDS) throw new Error('No more codes for this try. Sign in again.');
      const u = db.prepare('SELECT email FROM users WHERE id = ?').get(o.user_id);
      if (!u) return expired(res);
      const code = String(randomInt(0, 1000000)).padStart(6, '0');
      await sendEmailCode(u.email, code, { minutes: OTP_MINUTES, shop: shopName() });
      db.prepare(
        'UPDATE staff_otps SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent = ?, expires_at = ? WHERE ticket_hash = ?',
      ).run(sha256(ticket + code), Date.now(), Date.now() + OTP_MINUTES * 60000, o.ticket_hash);
      res.json({ ok: true, resend_after: RESEND_AFTER });
    }),
  );
}
