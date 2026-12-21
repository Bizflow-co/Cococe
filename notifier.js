import nodemailer from 'nodemailer';
import { db, getSetting, setSetting, listDebts, stockStatus, today } from './db.js';
import { pushToStaff, dashboardLink } from './push.js';
import { depositsDue, depositsToday } from './deposits.js';
import { dailySummary } from './analytics.js';

const env = process.env;

export function emailConfigured() {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && recipient());
}

function recipient() {
  return getSetting('notify_email') || env.NOTIFY_EMAIL || '';
}
/** The admin's alerts address (Settings → Email notifications). */
export const adminEmail = recipient;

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

/** Every email ends with the same credit line as the printed documents (client/src/poweredBy.js). */
const CREDIT =
  '<p style="margin:24px 0 0;text-align:center;color:#8a8a8a;font:12px Arial,sans-serif">Powered by BizFlow.co</p>';
const sendMail = (message) => getTransporter().sendMail({ ...message, html: `${message.html}${CREDIT}` });

async function send(subject, html) {
  if (!emailConfigured()) {
    console.log(`[email skipped – not configured] ${subject}`);
    return { sent: false, reason: 'Email is not configured (check .env and notification email).' };
  }
  await sendMail({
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

/** Yesterday's business in the morning email: income, profit or loss, cash, target, restock. */
function summaryHtml(s, cur) {
  const t = s.totals;
  const m = (n) => `${esc(cur)} ${money(n)}`.trim();
  const loss = t.netProfit < 0;
  const row = (label, value, strong) =>
    `<tr><td style="padding:5px 12px 5px 0;color:#555">${label}</td><td style="padding:5px 0;text-align:right${strong ? ';font-weight:bold' : ''}">${value}</td></tr>`;
  let h = `<h2 style="margin:0 0 4px">${esc(s.label)}</h2>`;
  h += `<p style="font-size:22px;margin:4px 0 12px;font-weight:bold;color:${loss ? '#c0392b' : '#15803d'}">${loss ? 'Loss' : 'Profit'}: ${m(Math.abs(t.netProfit))}</p>`;
  h += '<table style="border-collapse:collapse;font-size:14px;min-width:300px">';
  if (s.features.sales) {
    h += row(`Income (${t.transactions} sale(s))`, m(t.revenue));
    h += row('Cost of products sold', '− ' + m(t.cost));
    h += row('Gross profit', m(t.grossProfit), true);
  }
  h += row('Expenses', '− ' + m(t.expenses));
  h += row(loss ? 'Loss' : 'Net profit', m(t.netProfit), true);
  h += row('Money in', m(t.moneyIn));
  h += row('Money out', m(t.moneyOut));
  h += row('Cash book closing', m(s.cash.closing));
  h += row(
    'Cash counted',
    !s.cash.counted
      ? '<span style="color:#d35400">not counted</span>'
      : Math.abs(s.cash.difference) < 0.01
        ? '<span style="color:#15803d">matches ✔</span>'
        : `<b style="color:#c0392b">${s.cash.difference < 0 ? 'short' : 'over'} by ${m(Math.abs(s.cash.difference))}</b>`,
  );
  h += '</table>';
  const g = s.target;
  if (g.sales || g.profit) {
    const bar = (label, now, goal) => {
      if (!goal) return '';
      const pct = Math.max(0, Math.min(100, Math.round((now / goal) * 100)));
      return `<p style="margin:10px 0 4px">${label}: <b>${m(now)}</b> of ${m(goal)} (${pct}%)</p>
        <div style="background:#eee;border-radius:6px;height:10px;width:300px"><div style="background:#15803d;height:10px;border-radius:6px;width:${pct * 3}px"></div></div>`;
    };
    h += `<h3 style="margin:18px 0 0">Target for ${esc(g.label)} (day ${g.passed} of ${g.daysIn})</h3>`;
    h += bar('Sales', g.revenue, g.sales) + bar('Profit', g.netProfit, g.profit);
  }
  const r = s.stock.restock;
  if (r.length) {
    h +=
      `<h3 style="margin:18px 0 6px">🔁 Restock soon (${r.length})</h3>` +
      table(
        ['Product', 'Left', 'Sells / week', 'Runs out in', 'Order'],
        r.slice(0, 12).map((x) => [
          esc(x.name),
          x.quantity,
          x.perWeek,
          x.daysLeft <= 0 ? '<b style="color:#c0392b">out now</b>' : `${x.daysLeft} day(s)`,
          `<b>${x.order}</b>`,
        ]),
      );
  }
  if (s.stock.slowCount)
    h += `<p>🐢 ${s.stock.slowCount} product(s) haven't sold in ${s.stock.slowDays} days: ${m(s.stock.slowValue)} tied up in stock. See Analytics.</p>`;
  return h + '<hr style="border:0;border-top:1px solid #eee;margin:20px 0">';
}

/** Builds and sends the daily email: yesterday's business summary, then what needs attention. */
export async function sendDigest({ force = false } = {}) {
  const a = collectAlerts();
  const due = depositsDue();
  const total = a.stock.length + a.loans.length + a.credits.length + due.length;
  let summary = null;
  try {
    summary = dailySummary();
  } catch (e) {
    console.error('Daily summary failed:', e.message);
  }
  const busy =
    summary && (summary.totals.revenue || summary.totals.moneyIn || summary.totals.moneyOut || summary.stock.restock.length);
  if (total === 0 && !busy && !force) return { sent: false, reason: 'Nothing happened and nothing needs attention.' };

  const shopName = getSetting('shop_name') || 'COCOCE Ltd';
  const cur = getSetting('currency') || env.CURRENCY || '';
  let html = `<div style="font-family:sans-serif">`;
  if (summary) html += summaryHtml(summary, cur);
  html += `<h2>${esc(shopName)} alerts – ${today()}</h2>`;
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
  if (due.length) {
    const when = { overdue: '<b style="color:#c0392b">overdue</b>', today: '<b style="color:#d35400">due today</b>', tomorrow: 'due tomorrow' };
    html +=
      `<h3>🧾 Orders with a deposit: balance due (${due.length})</h3>` +
      table(
        ['Order', 'Client', 'Product', 'Balance', 'Due date', 'When'],
        due.map((o) => [esc(o.order_no), `${esc(o.customer_name)}${o.phone ? ' · ' + esc(o.phone) : ''}`, esc(o.product), money(o.balance), o.due_date, when[o.when]]),
      );
  }
  const newDeposits = depositsToday();
  if (newDeposits) html += `<p>Orders with a deposit placed today: <b>${newDeposits}</b></p>`;
  html += `<p style="color:#888;font-size:12px">Loans/credits shown when due within ${a.reminderDays} day(s) or overdue.</p></div>`;

  const alerts = `${a.stock.length} stock, ${a.loans.length} loans, ${a.credits.length} credits${due.length ? `, ${due.length} deposit orders due` : ''}`;
  const subject = summary
    ? `${shopName} daily summary ${summary.day}: ${summary.totals.netProfit < 0 ? 'loss' : 'profit'} ${cur} ${money(Math.abs(summary.totals.netProfit))} · alerts: ${alerts}`
    : `${shopName} alerts: ${alerts}`;
  return send(subject, html);
}

/** Email to a store customer (order updates). Needs SMTP only, not the admin's notification email. */
export async function emailCustomer(to, subject, html) {
  if (!to || !(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)) return { sent: false };
  try {
    await sendMail({ from: env.SMTP_FROM || env.SMTP_USER, to, subject, html });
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

/** Emails a file (e.g. the daily backup). Throws when it can't be sent. */
export async function emailFile(to, subject, html, attachment) {
  await sendMail({
    from: env.SMTP_FROM || env.SMTP_USER,
    to,
    subject,
    html,
    attachments: [attachment],
  });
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
    await sendMail({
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
