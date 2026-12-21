import { db, getFeatures, getSetting, setSetting, today as todayStr } from './db.js';
import { wrap, round2 } from './util.js';
import { periodRange, profitReport } from './reports.js';
import { canSeeCash, movements, cashDay } from './cashbook.js';
import { requireAdmin } from './auth.js';

/*
 * Analytics (admin and accountants, after the dashboard password): for a day, week, month or year
 *
 *   income      = what the sales brought in (a credit sale counts as its money comes in)
 *   gross profit = income − what the products sold cost to buy
 *   net profit   = gross profit − business expenses (salaries paid through Payroll are expenses);
 *                  below zero it is a loss
 *   money in/out = every amount that really came in or went out (cash book), by kind
 *
 * and the same figures for the period before, to compare.
 */

const KIND_LABEL = {
  sale: 'Sales',
  credit_payment: 'Credit payments',
  deposit: 'Order deposits',
  loan_received: 'Money borrowed',
  owner_in: 'Owner added money',
  expense: 'Expenses',
  purchase: 'Stock bought',
  loan_payment: 'Loans repaid',
  credit_given: 'Money lent',
  deposit_refund: 'Deposit refunds',
  owner_out: 'Owner took money',
};

const fmt = (d) => d.toLocaleDateString('en-CA');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The 14 days up to `day` (the chart of a single day's view). */
export function lastDays(day, n = 14) {
  const end = new Date(day + 'T12:00:00');
  const buckets = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(d.getDate() - i);
    buckets.push({ key: fmt(d), label: `${d.getDate()} ${MONTHS[d.getMonth()]}` });
  }
  return { start: buckets[0].key, end: day, buckets, keyLength: 10 };
}

function expensesIn(range) {
  return db
    .prepare(
      "SELECT * FROM expenses WHERE scope = 'business' AND spent_on BETWEEN ? AND ?",
    )
    .all(range.start, range.end);
}

/** Profit / loss and money in / out for one range, with a row per bucket (day or month). */
function figures(range, f) {
  const pl = f.sales ? profitReport(range, { expenses: f.expenses }) : null;
  const timeline = range.buckets.map((b) => ({
    key: b.key,
    label: b.label,
    revenue: 0,
    cost: 0,
    profit: 0,
    expenses: 0,
    net: 0,
    count: 0,
    moneyIn: 0,
    moneyOut: 0,
  }));
  const byKey = Object.fromEntries(timeline.map((b) => [b.key, b]));
  if (pl)
    for (const b of pl.timeline) {
      const t = byKey[b.key];
      if (!t) continue;
      Object.assign(t, {
        revenue: b.revenue,
        profit: b.profit,
        cost: round2(b.revenue - b.profit),
        expenses: b.expenses,
        net: b.net,
        count: b.count,
      });
    }
  else if (f.expenses)
    // no sales feature: the expenses alone (a loss of the same amount)
    for (const e of expensesIn(range)) {
      const t = byKey[e.spent_on.slice(0, range.keyLength)];
      if (t) {
        t.expenses = round2(t.expenses + e.amount);
        t.net = -t.expenses;
      }
    }

  const moneyIn = {};
  const moneyOut = {};
  for (const m of movements(range.start, range.end)) {
    if (m.kind === 'transfer') continue; // between our own accounts: not money in or out
    const t = byKey[m.day.slice(0, range.keyLength)];
    if (t) {
      t.moneyIn = round2(t.moneyIn + m.in);
      t.moneyOut = round2(t.moneyOut + m.out);
    }
    if (m.in) moneyIn[m.kind] = (moneyIn[m.kind] || 0) + m.in;
    if (m.out) moneyOut[m.kind] = (moneyOut[m.kind] || 0) + m.out;
  }
  const list = (o) =>
    Object.entries(o)
      .map(([kind, amount]) => ({ kind, label: KIND_LABEL[kind] || kind, amount: round2(amount) }))
      .sort((a, b) => b.amount - a.amount);
  const sum = (k) => round2(timeline.reduce((t, b) => t + b[k], 0));

  const expenses = pl ? pl.totals.expenses : sum('expenses');
  const totals = {
    revenue: pl?.totals.revenue ?? 0,
    cost: pl?.totals.cost ?? 0,
    grossProfit: pl?.totals.grossProfit ?? 0,
    margin: pl?.totals.margin ?? 0,
    expenses,
    netProfit: pl ? pl.totals.netProfit : round2(-expenses),
    transactions: pl?.totals.transactions ?? 0,
    itemsSold: pl?.totals.itemsSold ?? 0,
    received: pl?.totals.received ?? 0,
    onCredit: pl?.totals.onCredit ?? 0,
    discount: pl?.totals.discount ?? 0,
    moneyIn: sum('moneyIn'),
    moneyOut: sum('moneyOut'),
  };
  totals.cashNet = round2(totals.moneyIn - totals.moneyOut);
  return { pl, totals, timeline, moneyIn: list(moneyIn), moneyOut: list(moneyOut) };
}

const shiftDay = (day, n) => {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return fmt(d);
};

/**
 * Stock advice from what really sells:
 *  restock: products selling in the last 30 days whose stock runs out within 14 days at that pace
 *           (with how many to order for 30 more days)
 *  slow:    products on the shelf (in stock for 60+ days) that have not sold in 60 days: money tied up
 */
export function stockInsights({ day = todayStr(), window = 30, horizon = 14, slowDays = 60 } = {}) {
  const from = shiftDay(day, -(window - 1));
  const slowFrom = shiftDay(day, -slowDays);
  const sold = Object.fromEntries(
    db
      .prepare(
        `SELECT si.item_id AS id,
           SUM(CASE WHEN substr(s.created_at, 1, 10) >= ? THEN si.qty ELSE 0 END) AS recent,
           MAX(substr(s.created_at, 1, 10)) AS last
         FROM sale_items si JOIN sales s ON s.id = si.sale_id
         WHERE s.voided = 0 AND si.item_id IS NOT NULL AND substr(s.created_at, 1, 10) <= ?
         GROUP BY si.item_id`,
      )
      .all(from, day)
      .map((r) => [r.id, r]),
  );
  const items = db.prepare('SELECT * FROM stock').all();
  const restock = [];
  const slow = [];
  for (const s of items) {
    const r = sold[s.id];
    const qty = s.quantity || 0;
    if (r?.recent > 0) {
      const perDay = r.recent / window;
      const daysLeft = qty / perDay;
      if (daysLeft <= horizon)
        restock.push({
          id: s.id,
          name: s.name,
          quantity: qty,
          unit: s.unit,
          soldRecently: r.recent,
          perWeek: round2(perDay * 7),
          daysLeft: Math.floor(daysLeft),
          order: Math.max(1, Math.ceil(perDay * window - qty)),
          cost: s.cost_price || 0,
        });
    } else if (qty > 0 && (!r || r.last < slowFrom) && String(s.created_at || '').slice(0, 10) <= slowFrom) {
      slow.push({
        id: s.id,
        name: s.name,
        quantity: qty,
        unit: s.unit,
        lastSold: r?.last || null,
        value: round2(qty * (s.cost_price || 0)),
      });
    }
  }
  restock.sort((a, b) => a.daysLeft - b.daysLeft);
  slow.sort((a, b) => b.value - a.value);
  return {
    window,
    horizon,
    slowDays,
    restock,
    restockCost: round2(restock.reduce((t, r) => t + r.order * r.cost, 0)),
    slow: slow.slice(0, 30),
    slowCount: slow.length,
    slowValue: round2(slow.reduce((t, s) => t + s.value, 0)),
  };
}

/** Monthly goals the admin sets on Analytics (0 = none). */
export function getTargets() {
  try {
    const t = JSON.parse(getSetting('targets') || '{}');
    return { sales: Number(t.sales) || 0, profit: Number(t.profit) || 0 };
  } catch {
    return { sales: 0, profit: 0 };
  }
}

/** The month that holds `day`, measured against the targets. */
function targetProgress(day, f, monthFigures) {
  const t = getTargets();
  const range = periodRange('month', day);
  const m = monthFigures || figures(range, f);
  const daysIn = range.buckets.length;
  const isNow = range.start <= todayStr() && todayStr() <= range.end;
  const passed = isNow ? Number(todayStr().slice(8, 10)) : daysIn;
  return {
    ...t,
    label: range.label,
    revenue: m.totals.revenue,
    netProfit: m.totals.netProfit,
    daysIn,
    passed,
    isNow,
  };
}

/** Yesterday (or `day`) in a few figures, for the morning email. */
export function dailySummary(day = shiftDay(todayStr(), -1)) {
  const f = getFeatures();
  const d = figures(periodRange('day', day), f);
  const c = cashDay(day);
  const counted = c.accounts.every((a) => a.counted !== null);
  return {
    day,
    label: periodRange('day', day).label,
    features: f,
    totals: d.totals,
    cash: {
      closing: c.totals.closing,
      counted,
      difference: round2(c.accounts.reduce((t, a) => t + (a.difference || 0), 0)),
    },
    target: targetProgress(day, f),
    stock: stockInsights({ day }),
  };
}

export function registerAnalyticsRoutes(app, { requireUnlocked }) {
  app.put(
    '/api/analytics/targets',
    requireAdmin,
    requireUnlocked,
    wrap((req, res) => {
      const n = (v) => {
        const x = Number(v || 0);
        if (!Number.isFinite(x) || x < 0) throw new Error('Targets must be 0 or more');
        return round2(x);
      };
      const t = { sales: n(req.body?.sales), profit: n(req.body?.profit) };
      setSetting('targets', JSON.stringify(t));
      res.json(t);
    }),
  );

  app.get(
    '/api/analytics',
    (req, res, next) =>
      canSeeCash(req.user)
        ? next()
        : res.status(403).json({ error: 'Analytics is for the admin and accountants' }),
    requireUnlocked,
    wrap((req, res) => {
      const f = getFeatures();
      const period = ['day', 'week', 'month', 'year'].includes(req.query.period)
        ? req.query.period
        : 'day';
      const range = periodRange(period, req.query.date);
      const now = figures(range, f);
      const before = figures(periodRange(period, range.prev), f);
      // one day alone makes no chart: show it with the 13 days before it
      const chart = period === 'day' ? figures(lastDays(range.start), f).timeline : now.timeline;
      const today = fmt(new Date());
      const products = now.pl?.byProduct || [];
      // the last day of the period that has happened (targets and stock advice are measured there)
      const upTo = range.end < today ? range.end : today;

      res.json({
        period,
        label: range.label,
        start: range.start,
        end: range.end,
        prev: range.prev,
        next: range.next,
        isCurrent: range.start <= today && today <= range.end,
        features: { sales: f.sales, expenses: f.expenses },
        totals: now.totals,
        previous: { label: periodRange(period, range.prev).label, ...before.totals },
        timeline: now.timeline,
        chart,
        moneyIn: now.moneyIn,
        moneyOut: now.moneyOut,
        byMethod: now.pl?.byMethod || [],
        expensesByCategory: now.pl
          ? now.pl.expensesByCategory
          : Object.entries(
              expensesIn(range).reduce((o, e) => {
                const c = e.category || 'Other';
                o[c] = (o[c] || 0) + e.amount;
                return o;
              }, {}),
            )
              .map(([category, amount]) => ({ category, amount: round2(amount) }))
              .sort((a, b) => b.amount - a.amount),
        topProducts: products.filter((p) => p.profit > 0).slice(0, 8),
        // who sold what, and the profit on it
        byStaff: now.pl?.byStaff || [],
        target: targetProgress(upTo, f, period === 'month' ? now : null),
        stock: stockInsights({ day: upTo }),
        // sold for less than they cost to buy
        lossProducts: products
          .filter((p) => p.profit < 0)
          .sort((a, b) => a.profit - b.profit)
          .slice(0, 8),
      });
    }),
  );
}
