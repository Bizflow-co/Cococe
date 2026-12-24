import { db, listDebts, stockStatus } from './db.js';

/* ---------------- periods ---------------- */

const fmt = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * period: 'week' (Mon–Sun) | 'month' | 'year', anchored on dateStr (default today).
 * Returns start/end (inclusive, YYYY-MM-DD), a label, prev/next anchor dates and
 * the empty time buckets the charts use (days for week/month, months for year).
 */
export function periodRange(period = 'month', dateStr) {
  const d =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(dateStr + 'T12:00:00') : new Date();
  d.setHours(12, 0, 0, 0);
  let start, end, label;
  const buckets = [];

  if (period === 'day') {
    start = d;
    end = d;
    label = d.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    buckets.push({ key: fmt(d), label: `${d.getDate()} ${MONTHS[d.getMonth()]}` });
  } else if (period === 'week') {
    start = addDays(d, -((d.getDay() + 6) % 7));
    end = addDays(start, 6);
    label = `Week of ${start.getDate()} ${MONTHS[start.getMonth()]} – ${end.getDate()} ${MONTHS[end.getMonth()]} ${end.getFullYear()}`;
    for (let i = 0; i < 7; i++) {
      const day = addDays(start, i);
      buckets.push({ key: fmt(day), label: `${DAYS[i]} ${day.getDate()}` });
    }
  } else if (period === 'year') {
    start = new Date(d.getFullYear(), 0, 1, 12);
    end = new Date(d.getFullYear(), 11, 31, 12);
    label = String(d.getFullYear());
    for (let m = 0; m < 12; m++) {
      buckets.push({
        key: `${d.getFullYear()}-${String(m + 1).padStart(2, '0')}`,
        label: MONTHS[m],
      });
    }
  } else {
    period = 'month';
    start = new Date(d.getFullYear(), d.getMonth(), 1, 12);
    end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12);
    label = start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    for (let day = start; day <= end; day = addDays(day, 1)) {
      buckets.push({ key: fmt(day), label: String(day.getDate()) });
    }
  }
  return {
    period,
    start: fmt(start),
    end: fmt(end),
    label,
    buckets,
    keyLength: period === 'year' ? 7 : 10, // substr length to match a date to a bucket
    prev: fmt(addDays(start, -1)),
    next: fmt(addDays(end, 1)),
  };
}

const emptySeries = (range, fields) =>
  range.buckets.map((b) => ({ ...b, ...Object.fromEntries(fields.map((f) => [f, 0])) }));

const round = (n) => Math.round(n * 100) / 100;

/* ---------------- stock ---------------- */

/**
 * Stock in/out for a period. `onlyExisting` leaves out the movements of products that were deleted
 * since (the dashboard uses it, so emptied stock shows zero instead of old history).
 */
export function stockReport(range, { onlyExisting = false } = {}) {
  const moves = db
    .prepare(
      `
    SELECT * FROM stock_movements WHERE substr(at, 1, 10) BETWEEN ? AND ?
      ${onlyExisting ? 'AND item_id IN (SELECT id FROM stock)' : ''} ORDER BY at
  `,
    )
    .all(range.start, range.end);

  const timeline = emptySeries(range, ['in', 'out', 'inValue', 'outValue']);
  const byKey = Object.fromEntries(timeline.map((b) => [b.key, b]));
  const items = new Map();
  const totals = { inQty: 0, outQty: 0, inValue: 0, outValue: 0, movements: moves.length };

  for (const m of moves) {
    const b = byKey[m.at.slice(0, range.keyLength)];
    const value = Math.abs(m.change) * (m.unit_price || 0);
    const it = items.get(m.item_id) || {
      item_id: m.item_id,
      name: m.item_name,
      unit: m.unit,
      in: 0,
      out: 0,
      inValue: 0,
      outValue: 0,
    };
    if (m.change > 0) {
      totals.inQty += m.change;
      totals.inValue += value;
      it.in += m.change;
      it.inValue += value;
      if (b) {
        b.in += m.change;
        b.inValue += value;
      }
    } else {
      totals.outQty += -m.change;
      totals.outValue += value;
      it.out += -m.change;
      it.outValue += value;
      if (b) {
        b.out += -m.change;
        b.outValue += value;
      }
    }
    items.set(m.item_id, it);
  }

  const current = db.prepare('SELECT * FROM stock').all();
  const currentById = new Map(current.map((s) => [s.id, s]));
  const itemRows = [...items.values()]
    .map((it) => {
      const s = currentById.get(it.item_id);
      return {
        ...it,
        net: round(it.in - it.out),
        current: s ? s.quantity : null,
        status: s ? stockStatus(s) : 'deleted',
      };
    })
    .sort((a, b) => b.out - a.out);

  const reasons = {};
  for (const m of moves) {
    const r = m.reason || (m.change > 0 ? 'Stock in' : 'Stock out');
    reasons[r] = reasons[r] || { reason: r, in: 0, out: 0 };
    if (m.change > 0) reasons[r].in += m.change;
    else reasons[r].out += -m.change;
  }

  return {
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, round(v)])),
    timeline,
    items: itemRows,
    reasons: Object.values(reasons),
    snapshot: {
      items: current.length,
      value: round(current.reduce((t, s) => t + s.quantity * s.unit_price, 0)),
      ok: current.filter((s) => stockStatus(s) === 'ok').length,
      low: current.filter((s) => stockStatus(s) === 'low').map((s) => ({ ...s, status: 'low' })),
      out: current.filter((s) => stockStatus(s) === 'out').map((s) => ({ ...s, status: 'out' })),
    },
    movements: moves.slice(-200).reverse(),
  };
}

/* ---------------- sales ---------------- */

/**
 * Sales that count in a period, as rows dated by when the money came in.
 * A normal sale is one row on its sale day. A sale with a credit (unpaid balance) is split:
 * what was paid at the counter counts on the sale day, and each later payment counts on the
 * day it was paid — revenue and cost are shared out in proportion to the money.
 * Each row: created_at (the day it counts), revenue, cost, paid, first (1 on the sale's first counted row).
 */
export function salesData(range) {
  const inRange = (d) => d.slice(0, 10) >= range.start && d.slice(0, 10) <= range.end;
  const itemsOf = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?');
  const sales = [];
  const items = [];
  const push = (s, slice, share, first, lines) => {
    const revenue = (s.subtotal - s.discount) * share;
    let cost = 0;
    for (const i of lines) {
      cost += i.qty * i.cost_price * share;
      items.push({
        ...i,
        user_name: s.user_name,
        created_at: slice.date,
        qty: first ? i.qty : 0, // products are counted once, on the sale's first counted day
        revenue: i.qty * i.unit_price * share,
        cost: i.qty * i.cost_price * share,
      });
    }
    sales.push({
      ...s,
      id: slice.key,
      sale_id: s.id,
      sold_at: s.created_at,
      created_at: slice.date,
      revenue,
      cost,
      discount: s.discount * share,
      tradein_value: slice.tradein,
      paid: slice.paid,
      onCredit: slice.onCredit,
      payment_method: slice.method,
      first,
    });
  };

  // normal sales: everything on the sale day
  for (const s of db
    .prepare(
      'SELECT * FROM sales WHERE voided = 0 AND debt_id IS NULL AND substr(created_at, 1, 10) BETWEEN ? AND ? ORDER BY id',
    )
    .all(range.start, range.end))
    push(
      s,
      { key: s.id, date: s.created_at, paid: s.paid, tradein: s.tradein_value, onCredit: 0, method: s.payment_method },
      1,
      1,
      itemsOf.all(s.id),
    );

  // sales with a credit: the upfront part on the sale day, each payment on its own day
  const paymentsOf = db.prepare('SELECT * FROM payments WHERE debt_id = ? ORDER BY paid_on, id');
  for (const s of db
    .prepare('SELECT * FROM sales WHERE voided = 0 AND debt_id IS NOT NULL ORDER BY id')
    .all()) {
    const revenue = s.subtotal - s.discount;
    const slices = [];
    const upfront = s.paid + s.tradein_value;
    if (upfront > 0)
      slices.push({
        key: s.id,
        date: s.created_at,
        money: upfront,
        paid: s.paid,
        tradein: s.tradein_value,
        onCredit: s.total - s.paid,
        method: s.payment_method === 'Pending' ? 'Cash' : s.payment_method,
      });
    for (const p of paymentsOf.all(s.debt_id))
      slices.push({
        key: `${s.id}-p${p.id}`,
        date: p.paid_on,
        money: p.amount,
        paid: p.amount,
        tradein: 0,
        onCredit: 0,
        method: 'Credit payment',
      });
    if (!slices.some((x) => inRange(x.date))) continue;
    const lines = itemsOf.all(s.id);
    let counted = 0;
    slices.forEach((x, n) => {
      const share = revenue > 0 ? Math.min(x.money / revenue, 1 - counted) : n === 0 ? 1 : 0;
      counted += share;
      if (inRange(x.date) && share > 0) push(s, x, share, n === 0 ? 1 : 0, lines);
    });
  }
  sales.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  return { sales, items };
}

/**
 * Revenue = item prices − discounts (trade-ins are a form of payment, not a reduction in revenue).
 * Profit = revenue − cost of the items sold. Cost/profit fields are only included when showProfit is true.
 */
export function salesReport(range, { showProfit = false, byStaff = false } = {}) {
  const { sales, items } = salesData(range);
  const timeline = emptySeries(range, ['revenue', 'profit', 'count']);
  const byKey = Object.fromEntries(timeline.map((b) => [b.key, b]));
  const t = {
    transactions: 0,
    itemsSold: 0,
    revenue: 0,
    discount: 0,
    tradeinValue: 0,
    received: 0,
    onCredit: 0,
    cost: 0,
  };
  const methods = {};
  const staff = {};
  for (const s of sales) {
    const { revenue, cost } = s;
    t.transactions += s.first;
    t.revenue += revenue;
    t.discount += s.discount;
    t.tradeinValue += s.tradein_value;
    t.received += s.paid;
    t.onCredit += s.onCredit;
    t.cost += cost;
    const b = byKey[s.created_at.slice(0, range.keyLength)];
    if (b) {
      b.revenue += revenue;
      b.profit += revenue - cost;
      b.count += s.first;
    }
    const m = s.payment_method || 'Cash';
    methods[m] = methods[m] || { method: m, count: 0, amount: 0 };
    methods[m].count += 1;
    methods[m].amount += s.paid;
    const u = s.user_name || '—';
    staff[u] = staff[u] || { name: u, count: 0, items: 0, revenue: 0, profit: 0 };
    staff[u].count += s.first;
    staff[u].revenue += revenue;
    staff[u].profit += revenue - cost;
  }

  const products = {};
  for (const i of items) {
    t.itemsSold += i.qty;
    const p = (products[i.item_id ?? i.name] ||= { name: i.name, qty: 0, revenue: 0, cost: 0 });
    p.qty += i.qty;
    p.revenue += i.revenue;
    p.cost += i.cost;
    if (staff[i.user_name || '—']) staff[i.user_name || '—'].items += i.qty;
  }

  const r2 = (o) =>
    Object.fromEntries(
      Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]),
    );
  const totals = r2({
    ...t,
    avgSale: t.transactions ? t.revenue / t.transactions : 0,
    profit: t.revenue - t.cost,
    margin: t.revenue ? ((t.revenue - t.cost) / t.revenue) * 100 : 0,
  });
  let byProduct = Object.values(products)
    .map((p) => r2({ ...p, profit: p.revenue - p.cost }))
    .sort((a, b) => b.revenue - a.revenue);
  let tl = timeline.map(r2);
  let staffRows = Object.values(staff)
    .map(r2)
    .sort((a, b) => b.revenue - a.revenue);

  if (!showProfit) {
    delete totals.cost;
    delete totals.profit;
    delete totals.margin;
    byProduct = byProduct.map(({ cost, profit, ...rest }) => rest);
    tl = tl.map(({ profit, ...rest }) => rest);
    staffRows = staffRows.map(({ profit, ...rest }) => rest);
  }

  return {
    totals,
    timeline: tl,
    byProduct,
    byMethod: Object.values(methods)
      .map(r2)
      .sort((a, b) => b.amount - a.amount),
    byStaff: byStaff ? staffRows : undefined,
    sales: sales.slice(-200).reverse(),
  };
}

/** Admin-only: revenue, cost of goods, gross profit, expenses and net profit. */
export function profitReport(range, { expenses: withExpenses = false } = {}) {
  const s = salesReport(range, { showProfit: true, byStaff: true });
  const timeline = s.timeline.map((b) => ({ ...b, expenses: 0 }));
  const byKey = Object.fromEntries(timeline.map((b) => [b.key, b]));
  let expenseRows = [];
  if (withExpenses) {
    expenseRows = db
      .prepare("SELECT * FROM expenses WHERE scope = 'business' AND spent_on BETWEEN ? AND ?")
      .all(range.start, range.end);
    for (const e of expenseRows) {
      const b = byKey[e.spent_on.slice(0, range.keyLength)];
      if (b) b.expenses += e.amount;
    }
  }
  const byCategory = {};
  for (const e of expenseRows) {
    const c = e.category || 'Other';
    byCategory[c] = (byCategory[c] || 0) + e.amount;
  }
  const expensesTotal = expenseRows.reduce((t, e) => t + e.amount, 0);

  // Stock that did not sell at all in this period (money tied up at cost)
  const soldIds = new Set(salesData(range).items.map((i) => i.item_id));
  const slow = db
    .prepare('SELECT * FROM stock WHERE quantity > 0')
    .all()
    .filter((i) => !soldIds.has(i.id))
    .map((i) => ({
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      unit: i.unit,
      value: round(i.quantity * (i.cost_price || 0)),
    }))
    .sort((a, b) => b.value - a.value);

  return {
    totals: {
      revenue: s.totals.revenue,
      cost: s.totals.cost,
      grossProfit: s.totals.profit,
      margin: s.totals.margin,
      expenses: round(expensesTotal),
      netProfit: round(s.totals.profit - expensesTotal),
      transactions: s.totals.transactions,
      itemsSold: s.totals.itemsSold,
      received: s.totals.received,
      onCredit: s.totals.onCredit,
      discount: s.totals.discount,
      includesExpenses: withExpenses,
    },
    byMethod: s.byMethod,
    byStaff: s.byStaff,
    timeline: timeline.map((b) => ({
      ...b,
      expenses: round(b.expenses),
      net: round(b.profit - b.expenses),
    })),
    byProduct: s.byProduct
      .map((p) => ({ ...p, margin: p.revenue ? round((p.profit / p.revenue) * 100) : 0 }))
      .sort((a, b) => b.profit - a.profit),
    expensesByCategory: Object.entries(byCategory)
      .map(([category, amount]) => ({ category, amount: round(amount) }))
      .sort((a, b) => b.amount - a.amount),
    slowMoving: slow.slice(0, 50),
    slowMovingValue: round(slow.reduce((t, i) => t + i.value, 0)),
  };
}

/* ---------------- loans / credits ---------------- */

export function debtReport(kind, range) {
  const all = listDebts(kind);
  const inRange = (d) => d && d >= range.start && d <= range.end;

  const payments = db
    .prepare(
      `
    SELECT p.*, d.person FROM payments p JOIN debts d ON d.id = p.debt_id
    WHERE d.kind = ? AND COALESCE(d.scope, 'business') = 'business' AND p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on
  `,
    )
    .all(kind, range.start, range.end);

  const timeline = emptySeries(range, ['new', 'paid']);
  const byKey = Object.fromEntries(timeline.map((b) => [b.key, b]));
  const people = new Map();
  const person = (name) => {
    const k = name.trim().toLowerCase();
    if (!people.has(k))
      people.set(k, { person: name, newAmount: 0, paid: 0, balance: 0, overdue: 0, count: 0 });
    return people.get(k);
  };

  const created = all.filter((d) => inRange(d.start_date));
  for (const d of created) {
    const b = byKey[d.start_date.slice(0, range.keyLength)];
    if (b) b.new += d.amount;
    person(d.person).newAmount += d.amount;
  }
  for (const p of payments) {
    const b = byKey[p.paid_on.slice(0, range.keyLength)];
    if (b) b.paid += p.amount;
    person(p.person).paid += p.amount;
  }
  for (const d of all) {
    if (d.status === 'paid') continue;
    const r = person(d.person);
    r.balance += d.balance;
    r.count += 1;
    if (d.status === 'overdue') r.overdue += d.balance;
  }

  const open = all.filter((d) => d.status !== 'paid');
  const overdue = open.filter((d) => d.status === 'overdue');
  const sum = (arr, k) => round(arr.reduce((t, x) => t + x[k], 0));

  return {
    totals: {
      newCount: created.length,
      newAmount: sum(created, 'amount'),
      paidAmount: sum(payments, 'amount'),
      paymentsCount: payments.length,
      outstanding: sum(open, 'balance'),
      openAmount: sum(open, 'amount'),
      openPaid: sum(open, 'paid'),
      openCount: open.length,
      overdueAmount: sum(overdue, 'balance'),
      overdueCount: overdue.length,
      dueInPeriod: sum(
        open.filter((d) => inRange(d.due_date)),
        'balance',
      ),
      settledInPeriod: all.filter(
        (d) => d.status === 'paid' && payments.some((p) => p.debt_id === d.id),
      ).length,
    },
    timeline: timeline.map((b) => ({ ...b, new: round(b.new), paid: round(b.paid) })),
    people: [...people.values()]
      .filter((p) => p.newAmount || p.paid || p.balance)
      .map((p) => ({
        ...p,
        newAmount: round(p.newAmount),
        paid: round(p.paid),
        balance: round(p.balance),
        overdue: round(p.overdue),
      }))
      .sort((a, b) => b.balance - a.balance),
    due: all
      .filter((d) => d.status !== 'paid' && (inRange(d.due_date) || d.status === 'overdue'))
      .sort((a, b) => a.due_date.localeCompare(b.due_date)),
    payments: payments.reverse(),
    ...(kind === 'credit' ? creditExtras(all, range) : {}),
  };
}

/** Credits only: products given on credit, who gave them, and paid credits waiting for verification. */
function creditExtras(all, range) {
  const inRange = (d) => d && d.slice(0, 10) >= range.start && d.slice(0, 10) <= range.end;
  const given = db
    .prepare(
      `
    SELECT si.name, si.serial, si.qty, si.unit_price, s.receipt_no, s.customer_name, s.user_name, d.start_date, d.id AS debt_id
    FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN debts d ON d.id = s.debt_id
    WHERE s.voided = 0 AND d.kind = 'credit' AND d.start_date BETWEEN ? AND ? ORDER BY d.start_date, s.id
  `,
    )
    .all(range.start, range.end)
    .map((r) => ({ ...r, total: round(r.qty * r.unit_price) }));
  const staff = {};
  for (const d of all.filter((x) => inRange(x.start_date))) {
    const k = d.user_name || '—';
    staff[k] ||= { name: k, count: 0, amount: 0, collected: 0, balance: 0 };
    staff[k].count += 1;
    staff[k].amount += d.amount;
    staff[k].collected += d.paid;
    staff[k].balance += d.balance;
  }
  const verified = all.filter(
    (d) =>
      d.verification === 'verified' &&
      inRange(d.verified_at) &&
      d.verified_by !== 'before verification',
  );
  return {
    given,
    byStaff: Object.values(staff)
      .map((s) => ({
        ...s,
        amount: round(s.amount),
        collected: round(s.collected),
        balance: round(s.balance),
      }))
      .sort((a, b) => b.amount - a.amount),
    toVerify: all.filter((d) => d.verification === 'pending'),
    verified,
    creditTotals: {
      givenQty: round(given.reduce((t, g) => t + g.qty, 0)),
      givenValue: round(given.reduce((t, g) => t + g.total, 0)),
      toVerifyAmount: round(
        all.filter((d) => d.verification === 'pending').reduce((t, d) => t + d.amount, 0),
      ),
      verifiedAmount: round(verified.reduce((t, d) => t + d.amount, 0)),
    },
  };
}
