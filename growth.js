import { db, getSetting, setSetting, listDebts, today, logActivity } from './db.js';
import { wrap } from './util.js';
import { can } from './auth.js';
import { depositsDue } from './deposits.js';
import { emailCustomer } from './notifier.js';
import { normalizePhone } from './whatsapp.js';

/*
 * Reminders page: the people to contact today, each with a message ready to send.
 *
 *   credits    money customers owe (credits and installment plans) due within the reminder days,
 *              or overdue
 *   deposits   orders with a deposit whose balance is due by tomorrow, or overdue
 *   followups  customers who bought about 6 months ago (150–210 days): ask how the device works,
 *              offer servicing and accessories. Once per phone number every 120 days.
 *
 * WhatsApp messages open in WhatsApp (wa.me link) with the text written; the staff member presses
 * send. Customers with an email can be emailed from the app, and with "Email reminders
 * automatically" on (Settings), the app emails due credits and deposit balances every morning
 * (at most once every 3 days per customer).
 */

const reminderDays = () => Number(getSetting('reminder_days') ?? process.env.REMINDER_DAYS ?? 3);
const shop = () => ({
  name: getSetting('shop_name') || 'COCOCE Ltd',
  phone: getSetting('shop_phone') || '',
  currency: getSetting('currency') || process.env.CURRENCY || '',
});
const amount = (n, currency) =>
  `${currency ? currency + ' ' : ''}${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const nice = (day) =>
  new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const shift = (day, n) => {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';

function lastSent(kind, ref) {
  return (
    db
      .prepare(
        'SELECT channel, sent_at, user_name FROM reminder_log WHERE kind = ? AND ref = ? ORDER BY id DESC LIMIT 1',
      )
      .get(kind, String(ref)) || null
  );
}

function creditMessage(d, s) {
  const when =
    d.days_left < 0
      ? `was due on ${nice(d.due_date)}`
      : d.days_left === 0
        ? 'is due today'
        : `is due on ${nice(d.due_date)}`;
  return (
    `Hello ${firstName(d.person)}, this is ${s.name}. ` +
    `A friendly reminder that your balance of ${amount(d.balance, s.currency)}` +
    `${d.product ? ` for ${d.product}` : ''} ${when}. ` +
    `Please let us know when you can pay.${s.phone ? ` You can reach us on ${s.phone}.` : ''} Thank you!`
  );
}

function depositMessage(o, s) {
  const when =
    o.when === 'overdue' ? `was due on ${nice(o.due_date)}` : o.when === 'today' ? 'is due today' : 'is due tomorrow';
  return (
    `Hello ${firstName(o.customer_name)}, this is ${s.name}. ` +
    `For your order ${o.order_no} (${o.product}), the balance of ${amount(o.balance, s.currency)} ${when}. ` +
    `Pay it when you collect your order.${s.phone ? ` Questions? Call ${s.phone}.` : ''} Thank you!`
  );
}

function followupMessage(f, s) {
  return (
    `Hello ${firstName(f.name)}, this is ${s.name}. Thank you for buying your ${f.items} from us. ` +
    `How is it working for you? We offer servicing, cleaning, upgrades and accessories, ` +
    `and we have new stock in. Just reply here if you need anything.`
  );
}

export function creditReminders() {
  const s = shop();
  const days = reminderDays();
  return listDebts('credit')
    .filter((d) => d.status !== 'paid' && d.days_left <= days)
    .sort((a, b) => a.days_left - b.days_left)
    .map((d) => ({
      kind: 'credit',
      ref: String(d.id),
      name: d.person,
      phone: d.phone || '',
      whatsapp: normalizePhone(d.phone),
      email: d.email || '',
      balance: d.balance,
      due_date: d.due_date,
      days_left: d.days_left,
      what: d.product || '',
      last: lastSent('credit', d.id),
      message: creditMessage(d, s),
    }));
}

export function depositReminders() {
  const s = shop();
  return depositsDue().map((o) => ({
    kind: 'deposit',
    ref: String(o.id),
    name: o.customer_name,
    phone: o.phone || '',
    whatsapp: normalizePhone(o.phone),
    email: o.email || '',
    balance: o.balance,
    due_date: o.due_date,
    days_left: o.when === 'overdue' ? -1 : o.when === 'today' ? 0 : 1,
    what: `${o.order_no} · ${o.product}`,
    last: lastSent('deposit', o.id),
    message: depositMessage(o, s),
  }));
}

export function followups() {
  const s = shop();
  const t = today();
  const rows = db
    .prepare(
      `SELECT s.id, s.customer_name, s.customer_phone, substr(s.created_at, 1, 10) AS day, c.email,
         (SELECT group_concat(name, ', ') FROM sale_items WHERE sale_id = s.id) AS items
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.voided = 0 AND COALESCE(s.customer_phone, '') <> ''
         AND substr(s.created_at, 1, 10) BETWEEN ? AND ?
       ORDER BY s.created_at`,
    )
    .all(shift(t, -210), shift(t, -150));
  const recent = shift(t, -120);
  const byPhone = new Map();
  for (const r of rows) {
    const phone = normalizePhone(r.customer_phone);
    if (!phone) continue;
    const f = byPhone.get(phone) || { phone: r.customer_phone, whatsapp: phone, name: r.customer_name, email: r.email || '', items: [], day: r.day };
    if (r.items) f.items.push(r.items);
    f.day = r.day;
    byPhone.set(phone, f);
  }
  return [...byPhone.values()]
    .map((f) => ({ ...f, last: lastSent('followup', f.whatsapp) }))
    .filter((f) => !f.last || f.last.sent_at.slice(0, 10) < recent)
    .map((f) => {
      const items = f.items.join(', ').slice(0, 120) || 'purchase';
      return {
        kind: 'followup',
        ref: f.whatsapp,
        name: f.name || 'Customer',
        phone: f.phone,
        whatsapp: f.whatsapp,
        email: f.email,
        bought_on: f.day,
        what: items,
        last: f.last,
        message: followupMessage({ ...f, items }, s),
      };
    });
}

function record(kind, ref, channel, user) {
  db.prepare('INSERT INTO reminder_log (kind, ref, channel, user_name) VALUES (?, ?, ?, ?)').run(
    kind,
    String(ref),
    channel,
    user?.name || null,
  );
}

const emailHtml = (text, s) =>
  `<div style="font-family:Arial,sans-serif;max-width:520px;color:#13201a;line-height:1.5">
     <h2 style="color:#15803d;margin:0 0 12px">${esc(s.name)}</h2>
     <p>${esc(text)}</p>
   </div>`;

/** Every morning (when switched on): emails due credits and deposit balances, once every 3 days each. */
export async function runCustomerReminders({ force = false } = {}) {
  if (getSetting('auto_reminders', '0') !== '1') return { skipped: 'off' };
  const hour = Number(getSetting('notify_hour') ?? process.env.NOTIFY_HOUR ?? 8);
  if (!force && new Date().getHours() < hour) return { skipped: 'too early' };
  const t = today();
  if (!force && getSetting('last_auto_reminders') === t) return { skipped: 'already today' };
  setSetting('last_auto_reminders', t);
  const s = shop();
  const gap = shift(t, -2);
  let sent = 0;
  for (const r of [...creditReminders(), ...depositReminders()]) {
    if (!r.email) continue;
    if (r.last && r.last.sent_at.slice(0, 10) >= gap) continue; // reminded in the last 3 days
    const out = await emailCustomer(r.email, `Payment reminder from ${s.name}`, emailHtml(r.message, s));
    if (out.sent) {
      record(r.kind, r.ref, 'auto-email', null);
      sent += 1;
    }
  }
  return { sent };
}

const canRemind = (u) => can(u, 'credits') || can(u, 'deposits') || can(u, 'sales');

export function registerReminderRoutes(app) {
  app.get('/api/reminders', (req, res) => {
    const u = req.user;
    if (!canRemind(u)) return res.status(403).json({ error: "You don't have access to reminders" });
    res.json({
      reminderDays: reminderDays(),
      auto: getSetting('auto_reminders', '0') === '1',
      credits: can(u, 'credits') ? creditReminders() : null,
      deposits: can(u, 'deposits') ? depositReminders() : null,
      followups: can(u, 'sales') ? followups() : null,
    });
  });

  const find = (u, kind, ref) => {
    const list =
      kind === 'credit' && can(u, 'credits')
        ? creditReminders()
        : kind === 'deposit' && can(u, 'deposits')
          ? depositReminders()
          : kind === 'followup' && can(u, 'sales')
            ? followups()
            : null;
    if (!list) throw new Error("You don't have access to this reminder");
    const r = list.find((x) => x.ref === String(ref));
    if (!r) throw new Error('This reminder is no longer due');
    return r;
  };

  // WhatsApp was opened with the message (or the follow-up was marked done)
  app.post(
    '/api/reminders/log',
    wrap((req, res) => {
      const { kind, ref, channel } = req.body || {};
      if (!['whatsapp', 'done'].includes(channel)) throw new Error('Unknown channel');
      const r = find(req.user, kind, ref);
      record(kind, r.ref, channel, req.user);
      logActivity(req.user, `Reminder (${channel}) to ${r.name}`, r.what);
      res.json({ ok: true, last: lastSent(kind, r.ref) });
    }),
  );

  app.post(
    '/api/reminders/email',
    wrap(async (req, res) => {
      const { kind, ref, message } = req.body || {};
      const r = find(req.user, kind, ref);
      if (!r.email) throw new Error('This customer has no email address');
      const s = shop();
      const text = String(message || r.message).slice(0, 2000);
      const subject = kind === 'followup' ? `How is your purchase? · ${s.name}` : `Payment reminder from ${s.name}`;
      const out = await emailCustomer(r.email, subject, emailHtml(text, s));
      if (!out.sent) throw new Error('The email could not be sent. Check the email settings.');
      record(kind, r.ref, 'email', req.user);
      logActivity(req.user, `Reminder (email) to ${r.name}`, r.what);
      res.json({ ok: true, last: lastSent(kind, r.ref) });
    }),
  );
}
