import { db, getSetting, listDebts, logActivity, setSetting, today } from './db.js';
import { wrap, num, opt, round2 } from './util.js';
import { requireAdmin } from './auth.js';
import { periodRange } from './reports.js';
import { lastDays } from './analytics.js';
import { accountStatement, timeOn } from './cashbook.js';

/*
 * Personal workspace › Dashboard and Analytics (admin only, after the password is typed again).
 * The admin's own money, by payment method. It never mixes with the business cash book:
 *
 *   in:  money in (salary, gifts…), payments received on personal credits, money borrowed
 *   out: personal expenses, personal loans paid back, money lent
 *   transfers between the admin's own payment methods change balances, not income or spending
 *
 * Balances count from the start day, with the starting balances the admin sets on the dashboard.
 */

// keep in step with PERSONAL_METHODS in client/src/lib.js
export const PERSONAL_ACCOUNTS = [
  { id: 'bank_of_kigali', label: 'Bank of Kigali' },
  { id: 'equity_bank', label: 'Equity Bank' },
  { id: 'im_bank', label: 'I&M Bank' },
  { id: 'mobile_money', label: 'Mobile Money' },
  { id: 'airtel_money', label: 'Airtel Money' },
  { id: 'tunsi', label: 'Tunsi' },
  { id: 'trust_capital', label: 'Trust Capital' },
  { id: 'cash', label: 'Cash' },
];
// records with no payment method, or one from before this list (BK Transfer, MOMO CODE…)
const OTHER = { id: 'other', label: 'Other / not set' };
const LABELS = Object.fromEntries([...PERSONAL_ACCOUNTS, OTHER].map((a) => [a.id, a.label]));
const isAccount = (id) => PERSONAL_ACCOUNTS.some((a) => a.id === id);
const accountOf = (method) =>
  PERSONAL_ACCOUNTS.find((a) => a.label.toLowerCase() === String(method || '').trim().toLowerCase())?.id ||
  OTHER.id;

const KIND_LABEL = {
  income: 'Income',
  credit_payment: 'Credits paid back to me',
  loan_received: 'Money borrowed',
  expense: 'Expenses',
  loan_payment: 'Loans paid back',
  credit_given: 'Money lent',
};
const INCOME_CATEGORIES = ['Salary', 'Rent received', 'Gift', 'Sale', 'Other'];

db.exec(`CREATE TABLE IF NOT EXISTS personal_moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  day        TEXT NOT NULL,
  kind       TEXT NOT NULL,            -- income | transfer
  account    TEXT NOT NULL,            -- income: where it arrived; transfer: from
  to_account TEXT,                     -- transfer: to
  amount     REAL NOT NULL,
  category   TEXT,                     -- income: Salary, Gift…
  note       TEXT,
  user_name  TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
)`);

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const dayOf = (v) => (isDay(v) && v <= today() ? v : today());
const total = (rows, k) => round2(rows.reduce((t, r) => t + r[k], 0));

/** Starting balances per payment method and the day the balances count from. */
function personalStart() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('personal_start') || '{}');
  } catch {}
  return {
    date: saved.date || '',
    accounts: Object.fromEntries(PERSONAL_ACCOUNTS.map((a) => [a.id, Number(saved.accounts?.[a.id]) || 0])),
  };
}
// The balances start the day this is first used, so older records don't show as missing money.
if (!getSetting('personal_start')) setSetting('personal_start', JSON.stringify({ date: today(), accounts: {} }));

/** Every personal money movement between two days (inclusive), oldest first. */
export function personalMovements(from, to) {
  const rows = [];
  const add = (day, at, account, amount, kind, label, extra = {}) => {
    if (!amount) return;
    rows.push({
      day,
      time: timeOn(day, at),
      at,
      account,
      in: amount > 0 ? round2(amount) : 0,
      out: amount < 0 ? round2(-amount) : 0,
      kind,
      label,
      ...extra,
    });
  };

  for (const e of db
    .prepare("SELECT * FROM expenses WHERE scope = 'personal' AND spent_on BETWEEN ? AND ?")
    .all(from, to))
    add(
      e.spent_on,
      e.created_at,
      accountOf(e.payment_method),
      -e.amount,
      'expense',
      `Expense · ${e.category || 'Other'}${e.description ? ' · ' + e.description : ''}`,
      { user_name: e.user_name, category: e.category || 'Other' },
    );

  for (const p of db
    .prepare(
      `SELECT p.*, d.kind, d.person FROM payments p JOIN debts d ON d.id = p.debt_id
       WHERE d.scope = 'personal' AND p.paid_on BETWEEN ? AND ?`,
    )
    .all(from, to)) {
    const credit = p.kind === 'credit';
    add(
      p.paid_on,
      p.created_at,
      accountOf(p.method),
      credit ? p.amount : -p.amount,
      credit ? 'credit_payment' : 'loan_payment',
      `${credit ? 'Paid back by' : 'Loan paid back to'} ${p.person}`,
      { user_name: p.user_name },
    );
  }

  // a loan of a product moves no money; every personal credit is money lent
  for (const d of db
    .prepare(
      `SELECT * FROM debts WHERE scope = 'personal' AND (kind = 'credit' OR product IS NULL)
         AND start_date BETWEEN ? AND ?`,
    )
    .all(from, to)) {
    const credit = d.kind === 'credit';
    add(
      d.start_date,
      d.given_at,
      accountOf(d.payment_method),
      credit ? -d.amount : d.amount,
      credit ? 'credit_given' : 'loan_received',
      `${credit ? 'Money lent to' : 'Money borrowed from'} ${d.person}`,
      { user_name: d.user_name },
    );
  }

  for (const m of db.prepare('SELECT * FROM personal_moves WHERE day BETWEEN ? AND ? ORDER BY id').all(from, to)) {
    const note = m.note ? ' · ' + m.note : '';
    const extra = { move_id: m.id, user_name: m.user_name };
    if (m.kind === 'income')
      add(m.day, m.created_at, m.account, m.amount, 'income', `${m.category || 'Money in'}${note}`, {
        ...extra,
        category: m.category || 'Other',
      });
    else {
      add(m.day, m.created_at, m.account, -m.amount, 'transfer', `Moved to ${LABELS[m.to_account]}${note}`, extra);
      add(m.day, m.created_at, m.to_account, m.amount, 'transfer', `Moved from ${LABELS[m.account]}${note}`, extra);
    }
  }
  return rows.sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
}

/** Balance of each payment method on one day. "Other" is listed only when something is in it. */
function balances(day) {
  const { date, accounts } = personalStart();
  const started = !date || day >= date;
  const rows = started ? personalMovements(date || '0000-01-01', day) : [];
  const list = [...PERSONAL_ACCOUNTS, OTHER].map(({ id, label }) => {
    const mine = rows.filter((r) => r.account === id);
    const before = mine.filter((r) => r.day < day);
    const on = mine.filter((r) => r.day === day);
    const real = on.filter((r) => r.kind !== 'transfer');
    const opening = round2((started ? accounts[id] || 0 : 0) + total(before, 'in') - total(before, 'out'));
    return {
      id,
      label,
      opening,
      received: total(real, 'in'),
      spent: total(real, 'out'),
      closing: round2(opening + total(on, 'in') - total(on, 'out')),
      used: mine.length > 0,
    };
  });
  return { started, start_date: date, accounts: list.filter((a) => a.id !== OTHER.id || a.used) };
}

/** Totals for a range, a row per bucket (day or month), and the money in and out by kind. */
function figures(range) {
  const timeline = range.buckets.map((b) => ({
    key: b.key,
    label: b.label,
    income: 0,
    expenses: 0,
    saved: 0,
    moneyIn: 0,
    moneyOut: 0,
  }));
  const byKey = Object.fromEntries(timeline.map((t) => [t.key, t]));
  const groups = { in: {}, out: {}, category: {}, source: {}, method: {} };
  const rows = personalMovements(range.start, range.end).filter((r) => r.kind !== 'transfer');
  const plus = (g, k, n) => (groups[g][k] = round2((groups[g][k] || 0) + n));
  for (const r of rows) {
    const t = byKey[r.day.slice(0, range.keyLength)];
    if (!t) continue;
    t.moneyIn = round2(t.moneyIn + r.in);
    t.moneyOut = round2(t.moneyOut + r.out);
    if (r.kind === 'income') {
      t.income = round2(t.income + r.in);
      plus('source', r.category, r.in);
    }
    if (r.kind === 'expense') {
      t.expenses = round2(t.expenses + r.out);
      plus('category', r.category, r.out);
      plus('method', LABELS[r.account], r.out);
    }
    t.saved = round2(t.income - t.expenses);
    if (r.in) plus('in', KIND_LABEL[r.kind], r.in);
    if (r.out) plus('out', KIND_LABEL[r.kind], r.out);
  }
  const list = (g) =>
    Object.entries(groups[g])
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);
  const totals = Object.fromEntries(
    ['income', 'expenses', 'moneyIn', 'moneyOut'].map((k) => [k, total(timeline, k)]),
  );
  totals.saved = round2(totals.income - totals.expenses);
  totals.net = round2(totals.moneyIn - totals.moneyOut);
  return {
    totals,
    timeline,
    moneyIn: list('in'),
    moneyOut: list('out'),
    incomeBySource: list('source'),
    expensesByCategory: list('category'),
    expensesByMethod: list('method'),
    topExpenses: rows
      .filter((r) => r.kind === 'expense')
      .sort((a, b) => b.out - a.out)
      .slice(0, 8)
      .map((r) => ({ day: r.day, label: r.label.replace(/^Expense · /, ''), method: LABELS[r.account], amount: r.out })),
  };
}

export function registerPersonalRoutes(app, { requireUnlocked }) {
  const guard = [requireAdmin, requireUnlocked];

  app.get('/api/personal/dashboard', ...guard, (req, res) => {
    const day = dayOf(req.query.date);
    const year = figures(periodRange('year', day));
    const month = figures(periodRange('month', day));
    const onDay = figures(periodRange('day', day)).totals;
    const debts = ['loan', 'credit'].flatMap((k) => listDebts(k, 'personal')).filter((d) => d.status !== 'paid');
    const sumOf = (kind) => {
      const list = debts.filter((d) => d.kind === kind);
      return {
        balance: total(list, 'balance'),
        count: list.length,
        overdue: list.filter((d) => d.status === 'overdue').length,
      };
    };
    res.json({
      date: day,
      year: day.slice(0, 4),
      ...balances(day),
      start: personalStart(),
      income_categories: INCOME_CATEGORIES,
      day: onDay,
      month: month.totals,
      expensesByCategory: month.expensesByCategory,
      timeline: year.timeline,
      loans: sumOf('loan'),
      credits: sumOf('credit'),
      due: debts
        .sort((a, b) => a.due_date.localeCompare(b.due_date))
        .slice(0, 6)
        .map(({ id, kind, person, balance, due_date, days_left, status }) => ({
          id, kind, person, balance, due_date, days_left, status,
        })),
      plans: db
        .prepare("SELECT * FROM plans WHERE user_id = ? AND day = ? ORDER BY COALESCE(time, '99:99'), id")
        .all(req.user.id, day),
    });
  });

  // one payment method's transactions, in the same shape as /api/cashbook/account
  app.get('/api/personal/account', ...guard, (req, res) => {
    const id = req.query.account;
    if (!LABELS[id]) return res.status(400).json({ error: 'Choose the payment method' });
    const { date, accounts } = personalStart();
    res.json(
      accountStatement({
        account: { id, label: LABELS[id] },
        day: dayOf(req.query.date),
        range: req.query.range,
        opening: accounts[id] || 0,
        startDate: date,
        read: personalMovements,
      }),
    );
  });

  // money in (salary, gift…), or money moved between the admin's own payment methods
  app.post(
    '/api/personal/moves',
    ...guard,
    wrap((req, res) => {
      const b = req.body || {};
      if (!['income', 'transfer'].includes(b.kind)) throw new Error('Choose what kind of money movement this is');
      if (!isAccount(b.account)) throw new Error('Choose the payment method');
      const transfer = b.kind === 'transfer';
      if (transfer && (!isAccount(b.to_account) || b.to_account === b.account))
        throw new Error('Choose a different payment method to move the money to');
      if (!isDay(b.day) || b.day > today()) throw new Error('Choose the day (not after today)');
      const { date } = personalStart();
      if (date && b.day < date)
        throw new Error(`Your balances start on ${date}. Choose that day or later, or change it in Starting balances.`);
      const amount = round2(num(b.amount, 'Amount', { min: 0.01 }));
      db.prepare(
        `INSERT INTO personal_moves (day, kind, account, to_account, amount, category, note, user_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        b.day,
        b.kind,
        b.account,
        transfer ? b.to_account : null,
        amount,
        transfer ? null : INCOME_CATEGORIES.includes(b.category) ? b.category : 'Other',
        opt(b.note)?.slice(0, 200) ?? null,
        req.user.name,
      );
      logActivity(req.user, transfer ? 'Moved personal money' : 'Added personal money in');
      res.status(201).json({ ok: true });
    }),
  );

  app.delete('/api/personal/moves/:id', ...guard, (req, res) => {
    const r = db.prepare('DELETE FROM personal_moves WHERE id = ?').run(req.params.id);
    if (!r.changes) return res.status(404).json({ error: 'Not found' });
    logActivity(req.user, 'Removed a personal money entry');
    res.json({ ok: true });
  });

  app.put(
    '/api/personal/start',
    ...guard,
    wrap((req, res) => {
      const b = req.body || {};
      if (!isDay(b.date) || b.date > today()) throw new Error('Choose the start day (not after today)');
      const accounts = Object.fromEntries(
        PERSONAL_ACCOUNTS.map((a) => [a.id, round2(num(b[a.id] || 0, a.label))]),
      );
      setSetting('personal_start', JSON.stringify({ date: b.date, accounts }));
      logActivity(req.user, 'Changed personal starting balances');
      res.json(personalStart());
    }),
  );

  app.get(
    '/api/personal/analytics',
    ...guard,
    wrap((req, res) => {
      const period = ['day', 'week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'day';
      const range = periodRange(period, req.query.date);
      const { totals, ...now } = figures(range);
      const current = today();
      res.json({
        period,
        label: range.label,
        start: range.start,
        end: range.end,
        prev: range.prev,
        next: range.next,
        isCurrent: range.start <= current && current <= range.end,
        totals,
        ...now,
        previous: figures(periodRange(period, range.prev)).totals,
        // one day alone makes no chart: show it with the 13 days before it
        chart: period === 'day' ? figures(lastDays(range.start)).timeline : now.timeline,
      });
    }),
  );
}
