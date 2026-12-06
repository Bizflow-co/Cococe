import { useEffect, useState } from 'react';
import { POWERED_BY } from '../poweredBy.js';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  AlertTriangle,
  CalendarClock,
  Package,
  ShoppingCart,
  TrendingUp,
  Receipt,
  Wallet,
  Percent,
} from 'lucide-react';
import {
  api,
  canExportStock,
  canView,
  dueText,
  hasFeature,
  isAdmin,
  todayStr,
  useApp,
} from '../lib.js';
import { Badge, Empty } from '../components/ui.jsx';
import { BarsChart, COLORS } from '../components/charts.jsx';

const TYPES = [
  { id: 'sales', label: 'Sales', allowed: (me) => hasFeature(me, 'sales') && canView(me, 'sales') },
  { id: 'profit', label: 'Profit', allowed: (me) => hasFeature(me, 'profit') && isAdmin(me) },
  { id: 'stock', label: 'Stock', allowed: (me) => canView(me, 'stock') },
  { id: 'loans', label: 'Loans (I owe)', allowed: (me) => canView(me, 'loans') },
  { id: 'credits', label: 'Credits (owed to me)', allowed: (me) => canView(me, 'credits') },
];
const PERIODS = [
  ['day', 'Daily'],
  ['week', 'Weekly'],
  ['month', 'Monthly'],
  ['year', 'Annual'],
];

// Words that change between loans and credits
const WORDS = {
  loans: {
    new: 'Borrowed',
    paid: 'Repaid',
    person: 'Lender',
    newSub: 'new loans taken',
    paidSub: 'payments made',
  },
  credits: {
    new: 'Given on credit',
    paid: 'Collected',
    person: 'Debtor',
    newSub: 'new credits given',
    paidSub: 'payments received',
  },
};

export default function Reports() {
  const { me, money, toast, shop } = useApp();
  const types = TYPES.filter((t) => t.allowed(me));
  const [type, setType] = useState(types[0]?.id);
  const [period, setPeriod] = useState('month');
  const [date, setDate] = useState(todayStr());
  const [r, setR] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!type) return;
    setLoading(true);
    api(`/reports?type=${type}&period=${period}&date=${date}`)
      .then(setR)
      .catch((e) => toast(e.message))
      .finally(() => setLoading(false));
  }, [type, period, date, toast]);

  if (!type) return <p className="hint">You don't have access to any reports.</p>;

  const title = `${TYPES.find((t) => t.id === type).label} report`;

  function printReport() {
    const old = document.title;
    document.title = `${title} ${r.start}${r.start === r.end ? '' : ` to ${r.end}`}`; // names the saved PDF
    window.print();
    setTimeout(() => {
      document.title = old;
    }, 500);
  }

  return (
    <>
      <div className="report-controls">
        <div className="segmented">
          {types.map((t) => (
            <button key={t.id} className={type === t.id ? 'on' : ''} onClick={() => setType(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="segmented">
          {PERIODS.map(([id, l]) => (
            <button key={id} className={period === id ? 'on' : ''} onClick={() => setPeriod(id)}>
              {l}
            </button>
          ))}
        </div>
        <div className="period-nav">
          <button
            className="ghost"
            onClick={() => r && setDate(r.prev)}
            aria-label="Previous period"
          >
            <ChevronLeft />
          </button>
          <span>{r?.label || '…'}</span>
          <button className="ghost" onClick={() => r && setDate(r.next)} aria-label="Next period">
            <ChevronRight />
          </button>
        </div>
        <input
          type="date"
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          style={{ width: 'auto' }}
        />
        <button onClick={() => setDate(todayStr())}>Current</button>
        <span className="spacer" />
        {(type !== 'stock' || canExportStock(me)) && (
          <>
            <button onClick={() => r && exportCsv(r, title, shop?.shop_name)} disabled={!r}>
              <Download />
              Export CSV
            </button>
            <button className="primary" onClick={printReport} disabled={!r}>
              <Printer />
              Print / PDF
            </button>
          </>
        )}
      </div>

      {r && r.type === type && (
        <div style={{ opacity: loading ? 0.5 : 1, transition: 'opacity .15s' }}>
          <div className="report-title">
            <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {shop?.shop_logo && <img src={shop.shop_logo} alt="" style={{ maxHeight: 40 }} />}
              {shop?.shop_name || 'Max Computer Ltd'} · {title}
            </h1>
            <p>
              {r.label} ({r.start} to {r.end}) · printed {new Date().toLocaleString()}
            </p>
          </div>
          {type === 'stock' ? (
            <StockReport r={r} money={money} />
          ) : type === 'sales' ? (
            <SalesReport r={r} money={money} />
          ) : type === 'profit' ? (
            <ProfitReport r={r} money={money} />
          ) : (
            <DebtReport r={r} kind={type} money={money} />
          )}
          <div className="powered-by print-only">{POWERED_BY}</div>
        </div>
      )}
    </>
  );
}

function Kpi({ icon: Icon, tone, label, value, note }) {
  return (
    <div className="card kpi-plain">
      <div className="label">
        <span className={`ico ${tone}`}>
          <Icon />
        </span>
        {label}
      </div>
      <div className="value">{value}</div>
      {note && <div className="note">{note}</div>}
    </div>
  );
}

/* ---------------- stock ---------------- */

function StockReport({ r, money }) {
  const t = r.totals;
  const net = t.inQty - t.outQty;
  return (
    <>
      <div className="grid kpis">
        <Kpi
          icon={ArrowDownLeft}
          tone="stock"
          label="Stock in"
          value={t.inQty.toLocaleString()}
          note={t.inValue === undefined ? 'Value hidden' : `Worth ${money(t.inValue)}`}
        />
        <Kpi
          icon={ArrowUpRight}
          tone="loans"
          label="Stock out"
          value={t.outQty.toLocaleString()}
          note={t.outValue === undefined ? 'Value hidden' : `Worth ${money(t.outValue)}`}
        />
        <Kpi
          icon={Scale}
          tone="credits"
          label="Net change"
          value={(net > 0 ? '+' : '') + net.toLocaleString()}
          note={`${t.movements} movement(s)`}
        />
        <Kpi
          icon={Package}
          tone="stock"
          label="Current stock value"
          value={r.snapshot.value === undefined ? '—' : money(r.snapshot.value)}
          note={`${r.snapshot.items} items · ${r.snapshot.low.length} low · ${r.snapshot.out.length} out`}
        />
      </div>

      <div className="card">
        <div className="card-title">
          <h3>Stock in vs out</h3>
          <span className="sub">{r.label}</span>
        </div>
        <BarsChart
          data={r.timeline}
          format={(v) => v.toLocaleString()}
          series={[
            { key: 'in', label: 'In', color: COLORS.blue },
            { key: 'out', label: 'Out', color: COLORS.orange },
          ]}
        />
      </div>

      <h3 className="section-title">By item</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">In</th>
              <th className="num">Out</th>
              <th className="num">Net</th>
              <th className="num">Out value</th>
              <th className="num">Qty now</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {r.items.length === 0 && <Empty cols={7}>No stock movements in this period.</Empty>}
            {r.items.map((i) => (
              <tr key={i.item_id}>
                <td>
                  <b>{i.name}</b>
                </td>
                <td className="num">{i.in.toLocaleString()}</td>
                <td className="num">{i.out.toLocaleString()}</td>
                <td className={`num ${i.net > 0 ? 'pos' : i.net < 0 ? 'neg' : ''}`}>
                  {i.net > 0 ? '+' : ''}
                  {i.net.toLocaleString()}
                </td>
                <td className="num">{i.outValue === undefined ? '—' : money(i.outValue)}</td>
                <td className="num">{i.current == null ? '—' : `${i.current} ${i.unit || ''}`}</td>
                <td>
                  <Badge status={i.status} />
                </td>
              </tr>
            ))}
          </tbody>
          {r.items.length > 0 && (
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{t.inQty.toLocaleString()}</td>
                <td className="num">{t.outQty.toLocaleString()}</td>
                <td className="num">{net.toLocaleString()}</td>
                <td className="num">{t.outValue === undefined ? '—' : money(t.outValue)}</td>
                <td></td>
                <td></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="grid row-3" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-title">
            <h3>By reason</h3>
          </div>
          <ul className="list">
            {r.reasons.length === 0 && <li className="hint">No movements.</li>}
            {r.reasons.map((x) => (
              <li key={x.reason}>
                <span className="grow">
                  <b>{x.reason}</b>
                </span>
                {x.in > 0 && <span className="pos">+{x.in.toLocaleString()}</span>}
                {x.out > 0 && <span className="neg">−{x.out.toLocaleString()}</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Low & out of stock now</h3>
          </div>
          <ul className="list">
            {r.snapshot.low.length + r.snapshot.out.length === 0 && (
              <li className="hint">All items are above their low level.</li>
            )}
            {[...r.snapshot.out, ...r.snapshot.low].map((s) => (
              <li key={s.id}>
                <span className="grow">
                  <b>{s.name}</b>
                  <small>
                    {s.quantity} {s.unit} · low level {s.low_threshold}
                  </small>
                </span>
                <Badge status={s.status} />
              </li>
            ))}
          </ul>
        </div>
      </div>

      <h3 className="section-title">Movements</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Item</th>
              <th className="num">Change</th>
              <th className="num">Qty after</th>
              <th>Reason</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {r.movements.length === 0 && <Empty cols={6}>No movements in this period.</Empty>}
            {r.movements.map((m) => (
              <tr key={m.id}>
                <td>{m.at}</td>
                <td>{m.item_name}</td>
                <td className={`num ${m.change > 0 ? 'pos' : 'neg'}`}>
                  {m.change > 0 ? '+' : ''}
                  {m.change}
                </td>
                <td className="num">{m.qty_after}</td>
                <td>{m.reason}</td>
                <td>{m.user_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------- sales ---------------- */

function SalesReport({ r, money }) {
  const t = r.totals;
  const profit = t.profit !== undefined;
  return (
    <>
      <div className="grid kpis">
        <Kpi
          icon={ShoppingCart}
          tone="stock"
          label="Sales (revenue)"
          value={money(t.revenue)}
          note={`${t.transactions} sale(s) · avg ${money(t.avgSale)}`}
        />
        <Kpi
          icon={Package}
          tone="credits"
          label="Items sold"
          value={t.itemsSold.toLocaleString()}
          note={t.discount ? `Discounts ${money(t.discount)}` : 'No discounts'}
        />
        <Kpi
          icon={Wallet}
          tone="stock"
          label="Money received"
          value={money(t.received)}
          note={`${money(t.onCredit)} on credit${t.tradeinValue ? ` · ${money(t.tradeinValue)} in trade-ins` : ''}`}
        />
        {profit && (
          <Kpi
            icon={TrendingUp}
            tone="loans"
            label="Gross profit"
            value={money(t.profit)}
            note={`${t.margin}% margin`}
          />
        )}
      </div>

      <div className="card">
        <div className="card-title">
          <h3>Sales{profit ? ' and profit' : ''}</h3>
          <span className="sub">{r.label}</span>
        </div>
        <BarsChart
          data={r.timeline}
          format={money}
          series={[
            { key: 'revenue', label: 'Sales', color: COLORS.blue },
            profit && { key: 'profit', label: 'Profit', color: COLORS.teal },
          ].filter(Boolean)}
        />
      </div>

      <h3 className="section-title">Best-selling products</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Qty sold</th>
              <th className="num">Revenue</th>
              {profit && (
                <>
                  <th className="num">Cost</th>
                  <th className="num">Profit</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {r.byProduct.length === 0 && (
              <Empty cols={profit ? 5 : 3}>No sales in this period.</Empty>
            )}
            {r.byProduct.map((p) => (
              <tr key={p.name}>
                <td>
                  <b>{p.name}</b>
                </td>
                <td className="num">{p.qty.toLocaleString()}</td>
                <td className="num">{money(p.revenue)}</td>
                {profit && (
                  <>
                    <td className="num">{money(p.cost)}</td>
                    <td className={`num ${p.profit < 0 ? 'neg' : 'pos'}`}>{money(p.profit)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid row-3" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-title">
            <h3>By payment method</h3>
          </div>
          <ul className="list">
            {r.byMethod.length === 0 && <li className="hint">No payments.</li>}
            {r.byMethod.map((m) => (
              <li key={m.method}>
                <span className="grow">
                  <b>{m.method}</b>
                  <small>{m.count} sale(s)</small>
                </span>
                <span className="amt">{money(m.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
        {r.byStaff && (
          <div className="card">
            <div className="card-title">
              <h3>Sales by staff</h3>
            </div>
            <ul className="list">
              {r.byStaff.length === 0 && <li className="hint">No sales.</li>}
              {r.byStaff.map((s) => (
                <li key={s.name}>
                  <span className="grow">
                    <b>{s.name}</b>
                    <small>
                      {s.count} sale(s) · {s.items} item(s)
                      {s.profit !== undefined ? ` · profit ${money(s.profit)}` : ''}
                    </small>
                  </span>
                  <span className="amt">{money(s.revenue)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <h3 className="section-title">Sales in this period</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Receipt</th>
              <th>Date</th>
              <th>Customer</th>
              <th className="num">Total</th>
              <th className="num">Paid</th>
              <th>Method</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {r.sales.length === 0 && <Empty cols={7}>No sales.</Empty>}
            {r.sales.map((s) => (
              <tr key={s.id}>
                <td>{s.receipt_no}</td>
                <td>{s.created_at}</td>
                <td>{s.customer_name || '—'}</td>
                <td className="num">{money(s.total)}</td>
                <td className="num">{money(s.paid)}</td>
                <td>{s.payment_method}</td>
                <td>{s.user_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------- profit (admin) ---------------- */

function ProfitReport({ r, money }) {
  const t = r.totals;
  return (
    <>
      <div className="grid kpis">
        <Kpi
          icon={ShoppingCart}
          tone="stock"
          label="Revenue"
          value={money(t.revenue)}
          note={`${t.transactions} sale(s)`}
        />
        <Kpi
          icon={Package}
          tone="loans"
          label="Cost of goods sold"
          value={money(t.cost)}
          note="What the sold items cost you"
        />
        <Kpi
          icon={TrendingUp}
          tone="credits"
          label="Gross profit"
          value={money(t.grossProfit)}
          note={`${t.margin}% margin`}
        />
        {t.includesExpenses && (
          <Kpi
            icon={Receipt}
            tone="bad"
            label="Expenses"
            value={money(t.expenses)}
            note="Rent, salaries, bills…"
          />
        )}
        <Kpi
          icon={Percent}
          tone={t.netProfit < 0 ? 'bad' : 'stock'}
          label={t.includesExpenses ? 'Net profit' : 'Profit'}
          value={money(t.netProfit)}
          note={t.includesExpenses ? 'Gross profit − expenses' : 'Turn on Expenses for net profit'}
        />
      </div>

      <div className="card">
        <div className="card-title">
          <h3>Profit over time</h3>
          <span className="sub">{r.label}</span>
        </div>
        <BarsChart
          data={r.timeline}
          format={money}
          series={[
            { key: 'revenue', label: 'Revenue', color: COLORS.blue },
            { key: 'profit', label: 'Gross profit', color: COLORS.teal },
            t.includesExpenses && { key: 'expenses', label: 'Expenses', color: COLORS.orange },
          ].filter(Boolean)}
        />
      </div>

      <h3 className="section-title">Profit by product</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Qty</th>
              <th className="num">Revenue</th>
              <th className="num">Cost</th>
              <th className="num">Profit</th>
              <th className="num">Margin</th>
            </tr>
          </thead>
          <tbody>
            {r.byProduct.length === 0 && <Empty cols={6}>No sales in this period.</Empty>}
            {r.byProduct.map((p) => (
              <tr key={p.name}>
                <td>
                  <b>{p.name}</b>
                </td>
                <td className="num">{p.qty}</td>
                <td className="num">{money(p.revenue)}</td>
                <td className="num">{money(p.cost)}</td>
                <td className={`num ${p.profit < 0 ? 'neg' : 'pos'}`}>{money(p.profit)}</td>
                <td className="num">{p.margin}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid row-3" style={{ marginTop: 16 }}>
        {t.includesExpenses && (
          <div className="card">
            <div className="card-title">
              <h3>Expenses by category</h3>
            </div>
            <ul className="list">
              {r.expensesByCategory.length === 0 && <li className="hint">No expenses.</li>}
              {r.expensesByCategory.map((e) => (
                <li key={e.category}>
                  <span className="grow">
                    <b>{e.category}</b>
                  </span>
                  <span className="amt">{money(e.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="card">
          <div className="card-title">
            <h3>Slow-moving stock</h3>
            <span className="sub">{money(r.slowMovingValue)} tied up</span>
          </div>
          <p className="hint">
            In stock but not sold at all in this period (value at buying price).
          </p>
          <ul className="list">
            {r.slowMoving.length === 0 && (
              <li className="hint">Everything in stock sold at least once.</li>
            )}
            {r.slowMoving.slice(0, 10).map((s) => (
              <li key={s.id}>
                <span className="grow">
                  <b>{s.name}</b>
                  <small>
                    {s.quantity} {s.unit}
                  </small>
                </span>
                <span className="amt">{money(s.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

/* ---------------- loans / credits ---------------- */

function DebtReport({ r, kind, money }) {
  const t = r.totals;
  const w = WORDS[kind];
  return (
    <>
      <div className="grid kpis">
        <Kpi
          icon={kind === 'loans' ? ArrowDownLeft : ArrowUpRight}
          tone="stock"
          label={w.new}
          value={money(t.newAmount)}
          note={`${t.newCount} ${w.newSub}`}
        />
        <Kpi
          icon={kind === 'loans' ? ArrowUpRight : ArrowDownLeft}
          tone="credits"
          label={w.paid}
          value={money(t.paidAmount)}
          note={`${t.paymentsCount} ${w.paidSub} · ${t.settledInPeriod} fully settled`}
        />
        <Kpi
          icon={Scale}
          tone="loans"
          label="Outstanding now"
          value={money(t.outstanding)}
          note={`${t.openCount} open`}
        />
        <Kpi
          icon={AlertTriangle}
          tone="bad"
          label="Overdue now"
          value={money(t.overdueAmount)}
          note={`${t.overdueCount} overdue`}
        />
        <Kpi
          icon={CalendarClock}
          tone="stock"
          label="Due in this period"
          value={money(t.dueInPeriod)}
          note="unpaid balance"
        />
      </div>

      <div className="card">
        <div className="card-title">
          <h3>
            {w.new} vs {w.paid.toLowerCase()}
          </h3>
          <span className="sub">{r.label}</span>
        </div>
        <BarsChart
          data={r.timeline}
          format={money}
          series={[
            { key: 'new', label: w.new, color: COLORS.orange },
            { key: 'paid', label: w.paid, color: COLORS.blue },
          ]}
        />
      </div>

      <h3 className="section-title">By person</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{w.person}</th>
              <th className="num">{w.new} (period)</th>
              <th className="num">{w.paid} (period)</th>
              <th className="num">Balance now</th>
              <th className="num">Overdue now</th>
            </tr>
          </thead>
          <tbody>
            {r.people.length === 0 && <Empty cols={5}>No activity in this period.</Empty>}
            {r.people.map((p) => (
              <tr key={p.person}>
                <td>
                  <b>{p.person}</b>
                  {p.count > 0 && <span className="sub">{p.count} open</span>}
                </td>
                <td className="num">{money(p.newAmount)}</td>
                <td className="num">{money(p.paid)}</td>
                <td className="num">
                  <b>{money(p.balance)}</b>
                </td>
                <td className={`num ${p.overdue > 0 ? 'neg' : ''}`}>{money(p.overdue)}</td>
              </tr>
            ))}
          </tbody>
          {r.people.length > 0 && (
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{money(t.newAmount)}</td>
                <td className="num">{money(t.paidAmount)}</td>
                <td className="num">{money(t.outstanding)}</td>
                <td className="num">{money(t.overdueAmount)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <h3 className="section-title">Due in this period & overdue</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{w.person}</th>
              <th className="num">Amount</th>
              <th className="num">Paid</th>
              <th className="num">Balance</th>
              <th>Due</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {r.due.length === 0 && <Empty cols={6}>Nothing due.</Empty>}
            {r.due.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.person}</b>
                  <span className="sub">{d.phone}</span>
                </td>
                <td className="num">{money(d.amount)}</td>
                <td className="num">{money(d.paid)}</td>
                <td className="num">
                  <b>{money(d.balance)}</b>
                </td>
                <td>
                  {d.due_date}
                  <span className="sub">{dueText(d)}</span>
                </td>
                <td>
                  <Badge status={d.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {r.given && <CreditStock r={r} money={money} />}

      <h3 className="section-title">Payments in this period</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>{w.person}</th>
              <th className="num">Amount</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {r.payments.length === 0 && <Empty cols={4}>No payments in this period.</Empty>}
            {r.payments.map((p) => (
              <tr key={p.id}>
                <td>{p.paid_on}</td>
                <td>{p.person}</td>
                <td className="num">{money(p.amount)}</td>
                <td>{p.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Credits from stock: products given, by staff, and verification. */
function CreditStock({ r, money }) {
  const c = r.creditTotals;
  return (
    <>
      <div className="grid kpis" style={{ marginTop: 16 }}>
        <Kpi
          icon={Package}
          tone="stock"
          label="Products given on credit"
          value={c.givenQty.toLocaleString()}
          note={`worth ${money(c.givenValue)}`}
        />
        <Kpi
          icon={AlertTriangle}
          tone="loans"
          label="Paid, waiting verification"
          value={money(c.toVerifyAmount)}
          note={`${r.toVerify.length} credit(s) · money to confirm`}
        />
        <Kpi
          icon={ShoppingCart}
          tone="credits"
          label="Verified"
          value={money(c.verifiedAmount)}
          note={`${r.verified.length} credit(s) verified in this period`}
        />
      </div>

      <h3 className="section-title">Products given on credit</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Customer</th>
              <th>Product</th>
              <th className="num">Qty</th>
              <th className="num">Price</th>
              <th className="num">Total</th>
              <th>Given by</th>
              <th>Receipt</th>
            </tr>
          </thead>
          <tbody>
            {r.given.length === 0 && (
              <Empty cols={8}>No products given on credit in this period.</Empty>
            )}
            {r.given.map((g, i) => (
              <tr key={i}>
                <td>{g.start_date}</td>
                <td>{g.customer_name}</td>
                <td>
                  {g.name}
                  {g.serial && <span className="sub">{g.serial}</span>}
                </td>
                <td className="num">{g.qty}</td>
                <td className="num">{money(g.unit_price)}</td>
                <td className="num">
                  <b>{money(g.total)}</b>
                </td>
                <td>{g.user_name}</td>
                <td>{g.receipt_no}</td>
              </tr>
            ))}
          </tbody>
          {r.given.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={3}>Total</td>
                <td className="num">{c.givenQty}</td>
                <td />
                <td className="num">{money(c.givenValue)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <h3 className="section-title">Credit given by staff</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Staff</th>
              <th className="num">Credits</th>
              <th className="num">Amount given</th>
              <th className="num">Collected</th>
              <th className="num">Still owed</th>
            </tr>
          </thead>
          <tbody>
            {r.byStaff.length === 0 && <Empty cols={5}>No credit given in this period.</Empty>}
            {r.byStaff.map((s) => (
              <tr key={s.name}>
                <td>
                  <b>{s.name}</b>
                </td>
                <td className="num">{s.count}</td>
                <td className="num">{money(s.amount)}</td>
                <td className="num">{money(s.collected)}</td>
                <td className="num">
                  <b>{money(s.balance)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="section-title">Paid credits waiting for verification</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Customer</th>
              <th className="num">Amount</th>
              <th>Given</th>
              <th>Given by</th>
            </tr>
          </thead>
          <tbody>
            {r.toVerify.length === 0 && <Empty cols={4}>Nothing waiting.</Empty>}
            {r.toVerify.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.person}</b>
                  <span className="sub">{d.phone}</span>
                </td>
                <td className="num">{money(d.amount)}</td>
                <td>{d.start_date}</td>
                <td>{d.user_name || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="section-title">Verified in this period</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Customer</th>
              <th className="num">Amount</th>
              <th>Verified</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {r.verified.length === 0 && <Empty cols={4}>None verified in this period.</Empty>}
            {r.verified.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.person}</b>
                </td>
                <td className="num">{money(d.amount)}</td>
                <td>{d.verified_at}</td>
                <td>{d.verified_by}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------- CSV export ---------------- */

function exportCsv(r, title, shopName) {
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [];
  const add = (...row) => lines.push(row.map(cell).join(','));
  const section = (name, cols, rows, pick) => {
    add();
    add(name);
    add(...cols);
    rows.forEach((x) => add(...pick(x)));
  };

  add(`${shopName || 'MAX COMPUTER LTD'} - ${title}`);
  add('Period', r.label);
  add('From', r.start);
  add('To', r.end);
  add('Summary');
  Object.entries(r.totals).forEach(([k, v]) => add(k, v));

  const tlCols = Object.keys(r.timeline[0] || {}).filter((k) => k !== 'label');
  section(
    'Timeline',
    tlCols.map((k) => (k === 'key' ? 'Period' : k)),
    r.timeline,
    (b) => tlCols.map((k) => b[k]),
  );

  if (r.type === 'sales') {
    const cols = Object.keys(r.byProduct[0] || { name: 1, qty: 1, revenue: 1 });
    section('By product', cols, r.byProduct, (p) => cols.map((k) => p[k]));
    section('By payment method', ['Method', 'Sales', 'Amount'], r.byMethod, (m) => [
      m.method,
      m.count,
      m.amount,
    ]);
    if (r.byStaff)
      section('By staff', ['Staff', 'Sales', 'Items', 'Revenue', 'Profit'], r.byStaff, (s) => [
        s.name,
        s.count,
        s.items,
        s.revenue,
        s.profit,
      ]);
    section(
      'Sales',
      ['Receipt', 'Date', 'Customer', 'Total', 'Paid', 'Method', 'By'],
      r.sales,
      (s) => [
        s.receipt_no,
        s.created_at,
        s.customer_name,
        s.total,
        s.paid,
        s.payment_method,
        s.user_name,
      ],
    );
  } else if (r.type === 'profit') {
    section(
      'By product',
      ['Product', 'Qty', 'Revenue', 'Cost', 'Profit', 'Margin %'],
      r.byProduct,
      (p) => [p.name, p.qty, p.revenue, p.cost, p.profit, p.margin],
    );
    section('Expenses by category', ['Category', 'Amount'], r.expensesByCategory, (e) => [
      e.category,
      e.amount,
    ]);
    section('Slow-moving stock', ['Product', 'Qty', 'Value at cost'], r.slowMoving, (s) => [
      s.name,
      s.quantity,
      s.value,
    ]);
  } else if (r.type === 'stock') {
    section(
      'By item',
      ['Item', 'In', 'Out', 'Net', 'Out value', 'Qty now', 'Status'],
      r.items,
      (i) => [i.name, i.in, i.out, i.net, i.outValue, i.current, i.status],
    );
    section(
      'Movements',
      ['When', 'Item', 'Change', 'Qty after', 'Reason', 'By'],
      r.movements,
      (m) => [m.at, m.item_name, m.change, m.qty_after, m.reason, m.user_name],
    );
  } else {
    section(
      'By person',
      ['Person', 'New in period', 'Paid in period', 'Balance now', 'Overdue now'],
      r.people,
      (p) => [p.person, p.newAmount, p.paid, p.balance, p.overdue],
    );
    section(
      'Due & overdue',
      ['Person', 'Phone', 'Amount', 'Paid', 'Balance', 'Due date', 'Status'],
      r.due,
      (d) => [d.person, d.phone, d.amount, d.paid, d.balance, d.due_date, d.status],
    );
    section('Payments', ['Date', 'Person', 'Amount', 'Note'], r.payments, (p) => [
      p.paid_on,
      p.person,
      p.amount,
      p.note,
    ]);
  }

  add();
  add(POWERED_BY);

  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: `${r.type}-report-${r.period}-${r.start}.csv`,
  });
  link.click();
  URL.revokeObjectURL(url);
}
