import { db, getSetting, logActivity } from './db.js';
import { wrap, num, opt, round2 } from './util.js';
import { requireAdmin } from './auth.js';

/*
 * Cash book: every amount of money that comes in or goes out of the business, by payment destination.
 *
 *   opening (a day)  = the day before's closing  (the first day: the starting cash in Settings)
 *   closing          = opening + money in − money out
 *
 * Payment methods route each movement to its cash, mobile-money, or bank account.
 *
 * Money in:  what customers really paid on sales (never trade-in goods), payments received on
 *            credits, deposits and balances on orders with a deposit, money borrowed (loans that are money, not stock), owner adding money.
 * Money out: refunds on orders with a deposit, expenses, what was paid to suppliers for stock (purchases), loan repayments,
 *            money lent (credits that are money, not products), owner taking money.
 * Transfers move money between accounts (e.g. cash taken to the bank) and change no total.
 *
 * Each evening the drawer / MoMo / bank balance is counted and typed in; the difference with the
 * expected closing shows money over or short.
 */

export const ACCOUNTS = [
  { id: 'cash', label: 'Cash' },
  { id: 'momo', label: 'MOMO CODE' },
  { id: 'bk_transfer', label: 'BK Transfer' },
  { id: 'bpr_transfer', label: 'BPR Transfer' },
];
const ACCOUNT_IDS = ACCOUNTS.map((a) => a.id);

/**
 * Every amount counts in the account of the payment method used: Cash → cash, MOMO CODE (or
 * MTN / Airtel / mobile money) → momo, BK Transfer (Bank of Kigali) → bk, BPR Transfer → bpr.
 * Only a movement recorded with no method at all (older records) counts as cash.
 */
export function accountOf(method) {
  const value = String(method || '').trim().toLowerCase();
  if (/momo|mtn|airtel|mobile\s*money/.test(value)) return 'momo';
  if (value.includes('bpr')) return 'bpr_transfer';
  if (/\bbk\b|bank of kigali/.test(value)) return 'bk_transfer';
  return 'cash';
}

/** Company balances (cash book): the admin and accountants only. */
export const canSeeCash = (u) => u?.role === 'admin' || u?.staff_type === 'accountant';
/**
 * The dashboard (and the cash book on it, read only): the admin, accountants and technicians.
 * Technicians only look: counting the cash, analytics, deleting and verifying stay with
 * the admin and accountants.
 */
export const canSeeDashboard = (u) => canSeeCash(u) || u?.staff_type === 'technician';

const prevDay = (day) => {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Starting cash per account and the day counting starts ('' = from the first record). */
export function cashStart() {
  const old = Number(getSetting('starting_cash') || 0); // before accounts existed: all cash
  const start = {};
  for (const a of ACCOUNT_IDS) {
    const v = getSetting('starting_cash_' + a);
    start[a] = v == null || v === '' ? (a === 'cash' ? old : 0) : Number(v) || 0;
  }
  return { start, date: getSetting('starting_cash_date') || '' };
}

/** The clock time of a record, when it was recorded on the day the money moved ('' when backdated). */
export const timeOn = (day, at) => (at && at.slice(0, 10) === day ? at.slice(11, 16) : '');

/**
 * Every money movement between two days (inclusive), oldest first.
 * user_name = who recorded it; at = when it was recorded (null on old records that didn't keep it).
 */
export function movements(from, to) {
  const rows = [];
  const add = (day, time, account, amount, kind, label, extra = {}) => {
    if (!amount) return;
    rows.push({
      day,
      time: time || '',
      account,
      in: amount > 0 ? round2(amount) : 0,
      out: amount < 0 ? round2(-amount) : 0,
      kind,
      label,
      ...extra,
    });
  };

  // sales: only the money paid (trade-in goods are not money; a credit's rest comes as payments)
  for (const s of db
    .prepare(
      `SELECT receipt_no, customer_name, paid, payment_method, user_name, created_at FROM sales
       WHERE voided = 0 AND paid > 0 AND substr(created_at, 1, 10) BETWEEN ? AND ?
         -- a collected order with a deposit: its money is counted as deposit payments (below)
         AND id NOT IN (SELECT sale_id FROM deposit_orders WHERE sale_id IS NOT NULL)`,
    )
    .all(from, to))
    add(
      s.created_at.slice(0, 10),
      s.created_at.slice(11, 16),
      accountOf(s.payment_method),
      s.paid,
      'sale',
      `Sale ${s.receipt_no}${s.customer_name ? ' · ' + s.customer_name : ''}`,
      { method: s.payment_method, user_name: s.user_name, at: s.created_at },
    );

  // payments on credits (money in) and loans (money out)
  for (const p of db
    .prepare(
      `SELECT p.amount, p.paid_on, p.method, p.user_name, p.created_at, d.kind, d.person FROM payments p JOIN debts d ON d.id = p.debt_id
       WHERE COALESCE(d.scope, 'business') = 'business' AND p.paid_on BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.debt_id = d.id AND s.voided = 1)`,
    )
    .all(from, to)) {
    const credit = p.kind === 'credit';
    add(
      p.paid_on,
      timeOn(p.paid_on, p.created_at),
      accountOf(p.method),
      credit ? p.amount : -p.amount,
      credit ? 'credit_payment' : 'loan_payment',
      credit ? `Credit payment · ${p.person}` : `Loan repaid · ${p.person}`,
      { method: p.method || 'Cash', user_name: p.user_name, at: p.created_at },
    );
  }

  // money lent: credits that are money (no products / sale behind them)
  for (const d of db
    .prepare(
      `SELECT person, amount, start_date, product, payment_method, user_name, given_at FROM debts d
       WHERE kind = 'credit' AND COALESCE(scope, 'business') = 'business' AND stock_id IS NULL
         AND sale_receipt IS NULL
         AND LOWER(COALESCE(payment_method, '')) <> 'pending'
         AND start_date BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.debt_id = d.id)`,
    )
    .all(from, to))
    add(
      d.start_date,
      timeOn(d.start_date, d.given_at),
      accountOf(d.payment_method),
      -d.amount,
      'credit_given',
      `Money lent · ${d.person}${d.product ? ' · ' + d.product : ''}`,
      { method: d.payment_method || 'Cash', user_name: d.user_name, at: d.given_at },
    );

  // money borrowed: loans that are money (not stock received, not a supplier's unpaid balance)
  for (const d of db
    .prepare(
      `SELECT person, amount, start_date, payment_method, user_name, given_at FROM debts d
       WHERE kind = 'loan' AND COALESCE(scope, 'business') = 'business' AND stock_id IS NULL
         AND LOWER(COALESCE(payment_method, '')) <> 'pending'
         AND start_date BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM purchases pu WHERE pu.debt_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM loan_items li WHERE li.debt_id = d.id)`,
    )
    .all(from, to))
    add(
      d.start_date,
      timeOn(d.start_date, d.given_at),
      accountOf(d.payment_method),
      d.amount,
      'loan_received',
      `Money borrowed · ${d.person}`,
      { method: d.payment_method || 'Cash', user_name: d.user_name, at: d.given_at },
    );

  // expenses
  for (const e of db
    .prepare(
      `SELECT spent_on, category, description, amount, payment_method, user_name, created_at FROM expenses
       WHERE scope = 'business' AND spent_on BETWEEN ? AND ?`,
    )
    .all(from, to))
    add(
      e.spent_on,
      timeOn(e.spent_on, e.created_at),
      accountOf(e.payment_method),
      -e.amount,
      'expense',
      `Expense · ${e.category || 'Other'}${e.description ? ' · ' + e.description : ''}`,
      { method: e.payment_method, user_name: e.user_name, at: e.created_at },
    );

  // stock bought: what was paid to the supplier at purchase time (the rest is a loan, paid later)
  for (const pu of db
    .prepare(
      `SELECT ref_no, supplier_name, paid, payment_method, purchase_date, user_name, created_at FROM purchases
       WHERE paid > 0 AND purchase_date BETWEEN ? AND ?`,
    )
    .all(from, to))
    add(
      pu.purchase_date,
      timeOn(pu.purchase_date, pu.created_at),
      accountOf(pu.payment_method),
      -pu.paid,
      'purchase',
      `Stock bought ${pu.ref_no || ''} · ${pu.supplier_name || 'supplier'}`,
      { method: pu.payment_method || 'Cash', user_name: pu.user_name, at: pu.created_at },
    );

  // orders with a deposit: deposits and balance payments in, money given back out (deposits.js)
  for (const p of db
    .prepare(
      `SELECT p.amount, p.method, p.paid_on, p.user_name, p.created_at, o.number, o.client_name
       FROM deposit_payments p JOIN deposit_orders o ON o.id = p.order_id
       WHERE p.paid_on BETWEEN ? AND ?`,
    )
    .all(from, to))
    add(
      p.paid_on,
      timeOn(p.paid_on, p.created_at),
      accountOf(p.method),
      p.amount,
      p.amount > 0 ? 'deposit' : 'deposit_refund',
      `${p.amount > 0 ? 'Order deposit' : 'Order refund'} ${p.number} · ${p.client_name}`,
      { method: p.method || 'Cash', user_name: p.user_name, at: p.created_at },
    );

  // owner money and transfers between accounts (added on the Cash book tab)
  for (const m of db
    .prepare('SELECT * FROM cash_moves WHERE day BETWEEN ? AND ? ORDER BY id')
    .all(from, to)) {
    const note = m.note ? ' · ' + m.note : '';
    const extra = { move_id: m.id, user_name: m.user_name, at: m.created_at };
    const time = timeOn(m.day, m.created_at);
    if (m.kind === 'owner_in') add(m.day, time, m.account, m.amount, 'owner_in', 'Owner added money' + note, extra);
    else if (m.kind === 'owner_out')
      add(m.day, time, m.account, -m.amount, 'owner_out', 'Owner took money' + note, extra);
    else {
      const to = ACCOUNTS.find((a) => a.id === m.to_account)?.label;
      const fromL = ACCOUNTS.find((a) => a.id === m.account)?.label;
      add(m.day, time, m.account, -m.amount, 'transfer', `Moved to ${to}${note}`, extra);
      add(m.day, time, m.to_account, m.amount, 'transfer', `Moved from ${fromL}${note}`, extra);
    }
  }

  return rows.sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
}

/** The cash book for one day: per account opening, in, out, closing, counted and difference. */
export function cashDay(day) {
  const { start, date } = cashStart();
  const started = !date || day >= date;
  const opening = Object.fromEntries(ACCOUNT_IDS.map((a) => [a, started ? start[a] : 0]));
  // how the opening was reached: starting cash + everything in − everything out before this day
  const before = { start: round2(ACCOUNT_IDS.reduce((t, a) => t + start[a], 0)), in: 0, out: 0, from: '' };
  if (started && (!date || day > date)) {
    const past = movements(date || '0000-01-01', prevDay(day));
    for (const r of past) {
      opening[r.account] = round2(opening[r.account] + r.in - r.out);
      if (r.kind === 'transfer') continue;
      before.in = round2(before.in + r.in);
      before.out = round2(before.out + r.out);
    }
    before.from = date || past[0]?.day || '';
  }
  const rows = started ? movements(day, day) : [];
  const counts = Object.fromEntries(
    db
      .prepare('SELECT * FROM cash_counts WHERE day = ?')
      .all(day)
      .map((c) => [c.account, c]),
  );
  const accounts = ACCOUNTS.map(({ id, label }) => {
    const mine = rows.filter((r) => r.account === id);
    const moneyIn = round2(mine.reduce((t, r) => t + r.in, 0));
    const moneyOut = round2(mine.reduce((t, r) => t + r.out, 0));
    const closing = round2(opening[id] + moneyIn - moneyOut);
    const real = mine.filter((r) => r.kind !== 'transfer');
    const c = counts[id];
    return {
      id,
      label,
      opening: opening[id],
      in: moneyIn,
      out: moneyOut,
      closing,
      received: round2(real.reduce((t, r) => t + r.in, 0)),
      spent: round2(real.reduce((t, r) => t + r.out, 0)),
      counted: c ? c.counted : null,
      difference: c ? round2(c.counted - closing) : null,
      counted_by: c?.user_name || null,
      count_note: c?.note || null,
    };
  });
  const sum = (k) => round2(accounts.reduce((t, a) => t + a[k], 0));
  // transfers move money between accounts: leave them out of the day's totals
  const real = rows.filter((r) => r.kind !== 'transfer');
  // the day's money in and out by kind (sales, credit payments, expenses…)
  const byKind = {};
  for (const r of real) {
    const k = (byKind[r.kind] ||= { in: 0, out: 0, n: 0 });
    k.in = round2(k.in + r.in);
    k.out = round2(k.out + r.out);
    k.n += 1;
  }
  return {
    day,
    started,
    start_date: date,
    is_start_day: date === day,
    prev_day: prevDay(day),
    before,
    by_kind: byKind,
    accounts,
    totals: {
      opening: sum('opening'),
      in: round2(real.reduce((t, r) => t + r.in, 0)),
      out: round2(real.reduce((t, r) => t + r.out, 0)),
      closing: sum('closing'),
    },
    rows,
  };
}

/**
 * One payment method's transactions: the picked day, its month so far ('month'), or everything up to
 * that day ('all'). Newest day first; each day starts with its opening balance, then its transactions
 * in time order with who recorded them and the balance after each. `read(from, to)` gives the movements.
 * Used by the cash book and by the admin's personal accounts (personal.js).
 */
export function accountStatement({ account, day, range: asked, opening, startDate, read }) {
  const range = ['month', 'all'].includes(asked) ? asked : 'day';
  const from = { day, month: day.slice(0, 8) + '01', all: '0000-01-01' }[range];
  const started = !startDate || day >= startDate; // the balances count from the start day
  let balance = started ? opening : 0;
  // why a balance is below zero: everything in and out since the start, by kind, and the
  // transaction that last took it from zero or more to below zero
  const why = { start: balance, start_date: startDate, in: 0, out: 0, by_kind: {}, crossed: null };
  const days = [];
  for (const r of started ? read(startDate || '0000-01-01', day) : []) {
    if (r.account !== account.id) continue;
    if (r.day >= from && days.at(-1)?.day !== r.day) days.push({ day: r.day, opening: balance, rows: [] });
    const held = balance;
    balance = round2(balance + r.in - r.out);
    why.in = round2(why.in + r.in);
    why.out = round2(why.out + r.out);
    const k = (why.by_kind[r.kind] ||= { in: 0, out: 0 });
    k.in = round2(k.in + r.in);
    k.out = round2(k.out + r.out);
    if (balance >= 0) why.crossed = null;
    else if (held >= 0) why.crossed = { ...r, held, balance };
    if (r.day >= from) days.at(-1).rows.push({ ...r, balance });
  }
  // the picked day always shows its opening balance, also before any money moved
  if (days.at(-1)?.day !== day) days.push({ day, opening: balance, rows: [] });
  days.reverse();
  const rows = days.flatMap((d) => d.rows);
  const sum = (k) => round2(rows.reduce((t, r) => t + r[k], 0));
  return {
    account: account.id,
    label: account.label,
    range,
    in: sum('in'),
    out: sum('out'),
    count: rows.length,
    days,
    negative: balance < 0 ? { ...why, balance } : null,
  };
}

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

export function registerCashbookRoutes(app, { today }) {
  const guard = (req, res, next) =>
    !canSeeDashboard(req.user)
      ? res.status(403).json({ error: "You don't have access to the cash book" })
      : !req.dashUnlocked
        ? res.status(423).json({ error: 'Enter your password to open the dashboard', locked: true })
        : next();

  app.get('/api/cashbook', guard, (req, res) => {
    const day = isDay(req.query.date) && req.query.date <= today() ? req.query.date : today();
    res.json({ ...cashDay(day), can_edit: req.user.role === 'admin', can_count: canSeeCash(req.user) });
  });

  // one payment method's transactions (dashboard)
  app.get('/api/cashbook/account', guard, (req, res) => {
    const account = ACCOUNTS.find((a) => a.id === req.query.account);
    if (!account) return res.status(400).json({ error: 'Choose the account' });
    const day = isDay(req.query.date) && req.query.date <= today() ? req.query.date : today();
    const { start, date } = cashStart();
    res.json(
      accountStatement({
        account,
        day,
        range: req.query.range,
        opening: start[account.id],
        startDate: date,
        read: movements,
      }),
    );
  });

  // owner adds / takes money, or money moves between accounts (admin)
  app.post(
    '/api/cashbook/moves',
    requireAdmin,
    wrap((req, res) => {
      const b = req.body || {};
      const kind = ['owner_in', 'owner_out', 'transfer'].includes(b.kind) ? b.kind : null;
      if (!kind) throw new Error('Choose what kind of money movement this is');
      if (!ACCOUNT_IDS.includes(b.account)) throw new Error('Choose the account');
      if (kind === 'transfer' && (!ACCOUNT_IDS.includes(b.to_account) || b.to_account === b.account))
        throw new Error('Choose a different account to move the money to');
      if (kind === 'transfer') {
        if (!isDay(b.day) || b.day > today()) throw new Error('Choose the day the money moved (not after today)');
        const { date: start } = cashStart();
        if (start && b.day < start) throw new Error(`The cash book starts on ${start}. Choose that day or later.`);
      }
      const day = isDay(b.day) && b.day <= today() ? b.day : today();
      const amount = round2(num(b.amount, 'Amount', { min: 0.01 }));
      db.prepare(
        'INSERT INTO cash_moves (day, kind, account, to_account, amount, note, user_name) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(
        day,
        kind,
        b.account,
        kind === 'transfer' ? b.to_account : null,
        amount,
        opt(b.note)?.slice(0, 200) ?? null,
        req.user.name,
      );
      logActivity(
        req.user,
        { owner_in: 'Owner added money', owner_out: 'Owner took money', transfer: 'Moved money' }[kind],
        `${amount} · ${b.account}${kind === 'transfer' ? ' → ' + b.to_account : ''}`,
      );
      res.status(201).json(cashDay(day));
    }),
  );

  app.delete(
    '/api/cashbook/moves/:id',
    requireAdmin,
    wrap((req, res) => {
      const m = db.prepare('SELECT * FROM cash_moves WHERE id = ?').get(req.params.id);
      if (!m) return res.status(404).json({ error: 'Not found' });
      db.prepare('DELETE FROM cash_moves WHERE id = ?').run(m.id);
      logActivity(req.user, 'Removed a cash book entry', `${m.kind} ${m.amount}`);
      res.json(cashDay(m.day));
    }),
  );

  // end-of-day count of the drawer / MoMo balance / bank balance
  app.put(
    '/api/cashbook/count',
    guard,
    wrap((req, res) => {
      if (!canSeeCash(req.user))
        return res.status(403).json({ error: 'Only the admin or an accountant can count the cash' });
      const b = req.body || {};
      if (!ACCOUNT_IDS.includes(b.account)) throw new Error('Choose the account');
      const day = isDay(b.day) && b.day <= today() ? b.day : today();
      if (b.counted === '' || b.counted == null) {
        db.prepare('DELETE FROM cash_counts WHERE day = ? AND account = ?').run(day, b.account);
        return res.json(cashDay(day));
      }
      const counted = round2(num(b.counted, 'Counted amount', { min: 0 }));
      db.prepare(
        `INSERT INTO cash_counts (day, account, counted, note, user_name) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(day, account) DO UPDATE SET counted = excluded.counted, note = excluded.note,
           user_name = excluded.user_name, created_at = datetime('now','localtime')`,
      ).run(day, b.account, counted, opt(b.note)?.slice(0, 200) ?? null, req.user.name);
      const r = cashDay(day);
      const a = r.accounts.find((x) => x.id === b.account);
      logActivity(
        req.user,
        'Counted money',
        `${a.label} ${day}: ${counted}${a.difference ? ` (${a.difference > 0 ? 'over' : 'short'} ${Math.abs(a.difference)})` : ''}`,
      );
      res.json(r);
    }),
  );
}
