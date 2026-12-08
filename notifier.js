import nodemailer from 'nodemailer';
import { db, getSetting, setSetting, listDebts, stockStatus, today } from './db.js';
import { pushToStaff, dashboardLink } from './push.js';

const env = process.env;

export function emailConfigured() {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && recipient());
}

function recipient() {
  return getSetting('notify_email') || env.NOTIFY_EMAIL || '';
}

function reminderDays() {
  return Number(getSetting('reminder_days') ?? env.REMINDER_DAYS ?? 3);
}

let transporter;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: Number(env.SMTP_PORT) === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transporter;
}

async function send(subject, html) {
  if (!emailConfigured()) {
    console.log(`[email skipped – not configured] ${subject}`);
    return { sent: false, reason: 'Email is not configured (check .env and notification email).' };
  }
  await getTransporter().sendMail({
    from: env.SMTP_FROM || env.SMTP_USER,
    to: recipient(),
    subject,
    html,
  });
  console.log(`[email sent] ${subject}`);
  return { sent: true };
}

const money = (n) =>
  Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

function table(headers, rows) {
  const th = headers
    .map(
      (h) => `<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">${h}</th>`,
    )
    .join('');
  const tr = rows
    .map(
      (r) =>
        `<tr>${r.map((c) => `<td style="padding:6px 10px;border-bottom:1px solid #eee">${c}</td>`).join('')}</tr>`,
    )
    .join('');
  return `<table style="border-collapse:collapse;font-family:sans-serif;font-size:14px">${th ? `<tr>${th}</tr>` : ''}${tr}</table>`;
}

function dueLabel(d) {
  if (d.days_left < 0) return `<b style="color:#c0392b">${-d.days_left} day(s) overdue</b>`;
  if (d.days_left === 0) return `<b style="color:#d35400">due today</b>`;
  return `due in ${d.days_left} day(s)`;
}

/** Collects everything that needs attention right now. */
export function collectAlerts() {
  const days = reminderDays();
  const stock = db
    .prepare('SELECT * FROM stock ORDER BY quantity ASC')
    .all()
    .map((s) => ({ ...s, status: stockStatus(s) }))
    .filter((s) => s.status !== 'ok');
  const dueFilter = (d) => d.status !== 'paid' && d.days_left <= days;
  return {
    stock,
    loans: listDebts('loan').filter(dueFilter),
    credits: listDebts('credit').filter(dueFilter),
    reminderDays: days,
  };
}

/** Builds and sends the daily digest. Returns what happened. */
export async function sendDigest({ force = false } = {}) {
  const a = collectAlerts();
  const total = a.stock.length + a.loans.length + a.credits.length;
  if (total === 0 && !force) return { sent: false, reason: 'Nothing needs attention.' };

  let html = `<div style="font-family:sans-serif"><h2>Max Computer daily alerts – ${today()}</h2>`;
  if (total === 0) html += '<p>Everything looks good. No low stock and nothing due soon.</p>';

  if (a.stock.length) {
    html +=
      `<h3>📦 Stock out / low (${a.stock.length})</h3>` +
      table(
        ['Item', 'Quantity', 'Low level', 'Status'],
        a.stock.map((s) => [
          esc(s.name),
          `${s.quantity} ${esc(s.unit)}`,
          s.low_threshold,
          s.status === 'out'
            ? '<b style="color:#c0392b">OUT OF STOCK</b>'
            : '<b style="color:#d35400">LOW</b>',
        ]),
      );
  }
  if (a.loans.length) {
    html +=
      `<h3>💸 Loans you must pay (${a.loans.length})</h3>` +
      table(
        ['To', 'Balance', 'Due date', 'When'],
        a.loans.map((d) => [esc(d.person), money(d.balance), d.due_date, dueLabel(d)]),
      );
  }
  if (a.credits.length) {
    html +=
      `<h3>💰 Credits to collect (${a.credits.length})</h3>` +
      table(
        ['From', 'Balance', 'Due date', 'When', 'Phone'],
        a.credits.map((d) => [
          esc(d.person),
          money(d.balance),
          d.due_date,
          dueLabel(d),
          esc(d.phone),
        ]),
      );
  }
  html += `<p style="color:#888;font-size:12px">Loans/credits shown when due within ${a.reminderDays} day(s) or overdue.</p></div>`;

  const subject = `Max Computer alerts: ${a.stock.length} stock, ${a.loans.length} loans, ${a.credits.length} credits`;
  return send(subject, html);
}

/** Email to a store customer (order updates). Needs SMTP only, not the admin's notification email. */
export async function emailCustomer(to, subject, html) {
  if (!to || !(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)) return { sent: false };
  try {
    await getTransporter().sendMail({ from: env.SMTP_FROM || env.SMTP_USER, to, subject, html });
    return { sent: true };
  } catch (e) {
    console.error('Customer email failed:', e.message);
    return { sent: false };
  }
}

/** Short alert email to the admin (e.g. a customer asked to cancel an order). */
export async function notifyAdmin(subject, lines) {
  try {
    await send(
      subject,
      `<div style="font-family:sans-serif">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>`,
    );
  } catch (e) {
    console.error('Admin email failed:', e.message);
  }
}

/** Tells the admin a new staff account is waiting for approval. */
export async function notifyNewSignup(user) {
  try {
    await send(
      `New staff sign-up waiting for approval: ${user.name}`,
      `<div style="font-family:sans-serif"><p><b>${esc(user.name)}</b> (${esc(user.email)}) signed up.</p>
       <p>Open the app, go to <b>Staff</b>, and approve them and choose what they can access.</p></div>`,
    );
  } catch (e) {
    console.error('Sign-up email failed:', e.message);
  }
}

/** Tells the admin a customer placed an order on the online store. */
export async function notifyNewOrder(o, currency = '') {
  try {
    const items = JSON.parse(o.items || '[]');
    await send(
      `New online order ${o.order_no}: ${currency} ${money(o.total)} (${o.payment_label})`,
      `<div style="font-family:sans-serif"><h2>New online order ${esc(o.order_no)}</h2>
       <p><b>${esc(o.customer_name)}</b> · ${esc(o.phone)}${o.email ? ' · ' + esc(o.email) : ''}<br>
       ${o.fulfilment === 'delivery' ? 'Delivery to: ' + esc(o.address) : 'Pick up in store'}<br>
       Payment: <b>${esc(o.payment_label)}</b></p>` +
        table(
          ['Item', 'Qty', 'Price', 'Total'],
          items.map((i) => [esc(i.name), i.qty, money(i.price), money(i.qty * i.price)]),
        ) +
        `<p><b>Total: ${esc(currency)} ${money(o.total)}</b></p>${o.note ? `<p>Note: ${esc(o.note)}</p>` : ''}
       <p>Open the dashboard → <b>Online orders</b> to confirm payment.</p></div>`,
    );
  } catch (e) {
    console.error('Order email failed:', e.message);
  }
}

/** Immediate email when a stock item drops into low/out state. */
export async function stockChanged(before, after) {
  const was = before ? stockStatus(before) : 'ok';
  const now = stockStatus(after);
  if (now === 'ok' || now === was) return;
  const label = now === 'out' ? 'OUT OF STOCK' : 'running LOW';
  await pushToStaff('lowstock', {
    title: `${after.name} is ${now === 'out' ? 'out of stock' : 'running low'}`,
    body: `${after.quantity} ${after.unit || ''} left (low level ${after.low_threshold})`,
    url: dashboardLink('stock', after.name),
    tag: `stock-${after.id}`,
  });
  try {
    await send(
      `Stock alert: ${after.name} is ${label}`,
      `<div style="font-family:sans-serif"><h3>${esc(after.name)} is ${label}</h3>
       <p>Quantity left: <b>${after.quantity} ${esc(after.unit)}</b> (low level is ${after.low_threshold}).</p></div>`,
    );
  } catch (e) {
    console.error('Stock alert email failed:', e.message);
  }
}

/** Checks every 30 minutes; sends the digest once per day after NOTIFY_HOUR. */
/**
 * Sends the daily summary once a day, after the chosen hour. Called every 30 minutes by the
 * always-running server, or by the Vercel Cron job (/api/cron/daily) where nothing runs in between.
 * { force: true } skips the hour check (the cron job runs once at a fixed time).
 */
export async function runDailyDigest({ force = false } = {}) {
  const hour = Number(getSetting('notify_hour') ?? env.NOTIFY_HOUR ?? 8);
  if (!force && new Date().getHours() < hour) return { skipped: 'too early' };
  if (getSetting('last_digest_date') === today()) return { skipped: 'already sent today' };
  try {
    const r = await sendDigest();
    // Mark the day done even if there was nothing to send, but not if sending failed.
    setSetting('last_digest_date', today());
    if (!r.sent) console.log('[digest]', r.reason);
    return r;
  } catch (e) {
    console.error('Daily digest failed:', e.message);
    return { error: e.message };
  }
}

export function startScheduler() {
  runDailyDigest();
  setInterval(runDailyDigest, 30 * 60 * 1000);
}

/** True when the SMTP settings are there, so the site can email customers. */
export const smtpReady = () => Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);

/** Logs in to the mail server without sending anything; throws a clear error when it fails. */
export async function checkSmtp() {
  if (!smtpReady()) throw new Error('Email sending is not set up (SMTP_HOST, SMTP_USER, SMTP_PASS).');
  try {
    await getTransporter().verify();
  } catch (e) {
    transporter = null;
    if (e.responseCode === 535 || e.code === 'EAUTH')
      throw new Error(
        'The email server refused the login (wrong SMTP_USER / SMTP_PASS). For Gmail, SMTP_PASS must be a 16-letter app password, not the normal password.',
      );
    throw new Error("Can't reach the email server: " + String(e.message).slice(0, 120));
  }
}

/** Emails a customer their 6-digit sign-in code. Throws when the email can't be sent. */
export async function sendEmailCode(to, code, { minutes = 10, shop = 'Max Computer' } = {}) {
  const html = `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;color:#13201a">
    <h2 style="margin:0 0 8px;color:#15803d">${esc(shop)}</h2>
    <p style="margin:0 0 16px">Your sign-in code is:</p>
    <p style="font-size:34px;font-weight:bold;letter-spacing:8px;margin:0 0 16px;background:#e9f6ec;padding:14px 0;text-align:center;border-radius:12px">${esc(code)}</p>
    <p style="margin:0 0 8px">It works for ${minutes} minutes. Type it on the website to continue.</p>
    <p style="margin:0;color:#6b7770;font-size:13px">Didn't try to sign in? Ignore this email; nobody can get in without this code. Never share it with anyone, our team will never ask for it.</p>
  </div>`;
  try {
    await getTransporter().sendMail({
      from: env.SMTP_FROM || env.SMTP_USER,
      to,
      subject: `${code} is your ${shop} code`,
      html,
    });
  } catch (e) {
    console.error('Sign-in code email failed:', e.message);
    throw new Error("We couldn't send the code to your email right now. Please try again in a minute.");
  }
}
