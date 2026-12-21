import { POWERED_BY } from '../poweredBy.js';
import { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Coins,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Wallet,
  Target,
  PackageSearch,
  Snail,
  Users,
  Pencil,
  Printer,
} from 'lucide-react';
import { api, isAdmin, todayStr, useApp } from '../lib.js';
import { Empty, FormModal } from '../components/ui.jsx';
import { BarsChart, COLORS, Donut } from '../components/charts.jsx';

export const PERIODS = [
  ['day', 'Daily'],
  ['week', 'Weekly'],
  ['month', 'Monthly'],
  ['year', 'Annual'],
];
export const REPORT_NAME = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Annual' };
export const DONUT_COLORS = [COLORS.orange, COLORS.pink, COLORS.violet, COLORS.sky, COLORS.teal, COLORS.blue];

/** Percent change against the period before (null when there is nothing to compare with). */
function change(now, before) {
  if (!before) return now ? null : 0;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}

export function Change({ now, before, label, goodWhenDown = false }) {
  const c = change(now, before);
  if (c === null) return <span className="note">nothing {label} to compare</span>;
  const up = c >= 0;
  const good = goodWhenDown ? !up : up;
  return (
    <span className={`note ${c === 0 ? '' : good ? 'pos' : 'neg'}`}>
      {up ? '▲' : '▼'} {Math.abs(c)}% vs {label}
    </span>
  );
}

/** A money figure. */
export function Rolling({ value, money }) {
  return money(value);
}

export function Kpi({ icon: Icon, tone, label, value, valueClass, children }) {
  return (
    <div className="card kpi-plain">
      <div className="label">
        <span className={`ico ${tone}`}>
          <Icon />
        </span>
        {label}
      </div>
      <div className={`value ${valueClass || ''}`}>{value}</div>
      <div className="note">{children}</div>
    </div>
  );
}

export function AmountList({ rows, money, empty }) {
  const total = rows.reduce((t, r) => t + r.amount, 0);
  if (!rows.length) return <p className="hint">{empty}</p>;
  return (
    <ul className="an-list">
      {rows.map((r) => (
        <li key={r.kind || r.method || r.category}>
          <span>{r.label || r.method || r.category}</span>
          <b>{money(r.amount)}</b>
          <i aria-hidden="true" style={{ width: `${total ? (r.amount / total) * 100 : 0}%` }} />
        </li>
      ))}
    </ul>
  );
}

function Progress({ label, now, goal, money, expected }) {
  const pct = goal ? Math.max(0, Math.round((now / goal) * 100)) : 0;
  const behind = expected != null && pct < expected;
  return (
    <div className="an-goal">
      <div className="an-goal-top">
        <span>{label}</span>
        <b>
          {money(now)} <small>of {money(goal)}</small>
        </b>
      </div>
      <div
        className="an-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label}: ${pct}% of target`}
      >
        <i className={behind ? 'behind' : ''} style={{ width: `${Math.min(pct, 100)}%` }} />
        {expected != null && <em style={{ left: `${expected}%` }} title="Where you should be today" />}
      </div>
      <small className={behind ? 'neg' : 'pos'}>
        {pct}% {behind ? `· behind: ${expected}% of the month has passed` : pct >= 100 ? '· target reached 🎉' : '· on track'}
      </small>
    </div>
  );
}

function Targets({ g, money, onSaved }) {
  const { me, toast } = useApp();
  const [editing, setEditing] = useState(false);
  const expected = g.isNow ? Math.round((g.passed / g.daysIn) * 100) : null;
  return (
    <div className="card an-targets">
      <div className="card-title">
        <h3>
          <Target /> Targets · {g.label}
        </h3>
        {isAdmin(me) && (
          <button type="button" className="small no-print" onClick={() => setEditing(true)}>
            <Pencil />
            {g.sales || g.profit ? 'Change' : 'Set targets'}
          </button>
        )}
      </div>
      {!g.sales && !g.profit ? (
        <p className="hint">
          No monthly target yet.{' '}
          {isAdmin(me) ? 'Set one so the team knows every day if the month is on track.' : 'The admin can set one.'}
        </p>
      ) : (
        <div className="an-goals">
          {g.sales > 0 && <Progress label="Sales" now={g.revenue} goal={g.sales} money={money} expected={expected} />}
          {g.profit > 0 && (
            <Progress label="Profit" now={g.netProfit} goal={g.profit} money={money} expected={expected} />
          )}
        </div>
      )}
      {editing && (
        <FormModal
          title="Monthly targets"
          intro="The sales and profit you aim for each month. 0 = no target."
          fields={[
            { name: 'sales', label: 'Sales (income) per month', type: 'number', min: 0, step: '1' },
            { name: 'profit', label: 'Profit per month', type: 'number', min: 0, step: '1' },
          ]}
          initial={{ sales: g.sales || '', profit: g.profit || '' }}
          submitLabel="Save targets"
          onClose={() => setEditing(false)}
          onSave={async (v) => {
            await api('/analytics/targets', { method: 'PUT', body: v });
            toast('Targets saved');
            onSaved();
          }}
        />
      )}
    </div>
  );
}

export default function Analytics() {
  const { money, toast, shop } = useApp();
  const [reload, setReload] = useState(0);
  const [period, setPeriod] = useState('day');
  const [date, setDate] = useState(todayStr());
  const [a, setA] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api(`/analytics?period=${period}&date=${date}`)
      .then((r) => live && setA(r))
      .catch((e) => toast(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [period, date, toast, reload]);

  const controls = (
    <div className="report-controls">
      <div className="segmented">
        {PERIODS.map(([id, l]) => (
          <button key={id} className={period === id ? 'on' : ''} onClick={() => setPeriod(id)}>
            {l}
          </button>
        ))}
      </div>
      <div className="period-nav">
        <button className="ghost" onClick={() => a && setDate(a.prev)} aria-label="Previous">
          <ChevronLeft />
        </button>
        <span>{a?.label || '…'}</span>
        <button
          className="ghost"
          onClick={() => a && a.next <= todayStr() && setDate(a.next)}
          disabled={!a || a.next > todayStr()}
          aria-label="Next"
        >
          <ChevronRight />
        </button>
      </div>
      <input
        type="date"
        value={date}
        max={todayStr()}
        onChange={(e) => e.target.value && setDate(e.target.value)}
        style={{ width: 'auto' }}
      />
      {!a?.isCurrent && <button onClick={() => setDate(todayStr())}>Today</button>}
      <button
        type="button"
        className="primary"
        style={{ marginLeft: 'auto' }}
        onClick={printReport}
        disabled={!a || loading}
      >
        <Printer />
        Print / PDF
      </button>
    </div>
  );

  // the browser's print dialog; the file name of a saved PDF comes from the page title
  function printReport() {
    const old = document.title;
    document.title = `${REPORT_NAME[a.period]} report ${a.start}${a.start === a.end ? '' : ` to ${a.end}`}`;
    window.print();
    setTimeout(() => {
      document.title = old;
    }, 500);
  }

  if (!a) return <>{controls}{loading && <p className="hint">Loading…</p>}</>;

  const t = a.totals;
  const p = a.previous;
  const prevName =
    { day: 'the day before', week: 'last week', month: 'last month', year: 'last year' }[a.period];
  const loss = t.netProfit < 0;
  const many = a.period !== 'day';
  const rows = a.timeline.filter(
    (b) => b.revenue || b.expenses || b.moneyIn || b.moneyOut || b.count,
  );

  return (
    <div className="analytics" style={{ opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }}>
      {controls}

      {/* only on paper: who, what period, when printed */}
      <div className="report-title">
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {shop?.shop_logo && <img src={shop.shop_logo} alt="" style={{ maxHeight: 40 }} />}
          {shop?.shop_name || 'COCOCE Ltd'} · {REPORT_NAME[a.period]} report
        </h1>
        <p>
          {a.label}
          {a.start !== a.end && ` (${a.start} to ${a.end})`} · printed {new Date().toLocaleString()}
        </p>
      </div>

      {!a.features.sales && (
        <p className="setup-note">
          Sales is turned off in Settings, so income and profit can't be worked out. Money in and
          out below comes from the cash book.
        </p>
      )}

      {/* The result: profit or loss */}
      <div className={`card an-result ${loss ? 'loss' : 'profit'}`}>
        <div>
          <small>{a.label}</small>
          <h2>{loss ? 'Loss' : 'Profit'}</h2>
          <div className="big">{money(Math.abs(t.netProfit))}</div>
          <Change now={t.netProfit} before={p.netProfit} label={prevName} />
        </div>
        <div className="an-sum">
          <div>
            <span>Income (sales)</span>
            <b>{money(t.revenue)}</b>
          </div>
          <div>
            <span>− Cost of products sold</span>
            <b>{money(t.cost)}</b>
          </div>
          <div className="line">
            <span>= Gross profit</span>
            <b className={t.grossProfit < 0 ? 'neg' : ''}>{money(t.grossProfit)}</b>
          </div>
          <div>
            <span>− Expenses{a.features.expenses ? '' : ' (turned off)'}</span>
            <b>{money(t.expenses)}</b>
          </div>
          <div className="line total">
            <span>= {loss ? 'Loss' : 'Net profit'}</span>
            <b className={loss ? 'neg' : 'pos'}>{money(t.netProfit)}</b>
          </div>
        </div>
      </div>

      {a.features.sales && <Targets g={a.target} money={money} onSaved={() => setReload((n) => n + 1)} />}

      <div className="grid kpis">
        <Kpi icon={ShoppingCart} tone="stock" label="Income" value={money(t.revenue)}>
          {t.transactions} sale(s) · {t.itemsSold} item(s)
          <br />
          <Change now={t.revenue} before={p.revenue} label={prevName} />
        </Kpi>
        <Kpi
          icon={t.grossProfit < 0 ? TrendingDown : TrendingUp}
          tone={t.grossProfit < 0 ? 'bad' : 'stock'}
          label="Gross profit"
          value={money(t.grossProfit)}
          valueClass={t.grossProfit < 0 ? 'neg' : ''}
        >
          Margin {Math.round(t.margin * 10) / 10}%
          <br />
          <Change now={t.grossProfit} before={p.grossProfit} label={prevName} />
        </Kpi>
        <Kpi icon={Receipt} tone="loans" label="Expenses" value={money(t.expenses)}>
          Rent, salaries, bills…
          <br />
          <Change now={t.expenses} before={p.expenses} label={prevName} goodWhenDown />
        </Kpi>
        <Kpi icon={ArrowDownLeft} tone="stock" label="Money in" value={money(t.moneyIn)}>
          Cash, MoMo and bank received
          <br />
          <Change now={t.moneyIn} before={p.moneyIn} label={prevName} />
        </Kpi>
        <Kpi icon={ArrowUpRight} tone="credits" label="Money out" value={money(t.moneyOut)}>
          Expenses, stock bought, repayments
          <br />
          <Change now={t.moneyOut} before={p.moneyOut} label={prevName} goodWhenDown />
        </Kpi>
        <Kpi
          icon={Wallet}
          tone={t.cashNet < 0 ? 'bad' : 'stock'}
          label="Cash balance change"
          value={money(t.cashNet)}
          valueClass={t.cashNet < 0 ? 'neg' : 'pos'}
        >
          Money in − money out
          {t.onCredit > 0 && (
            <>
              <br />
              {money(t.onCredit)} sold on credit, not paid yet
            </>
          )}
        </Kpi>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">
          <h3>Income, expenses and profit</h3>
          <span className="sub">{many ? a.label : `14 days up to ${a.label}`}</span>
        </div>
        <BarsChart
          data={a.chart}
          format={money}
          series={[
            { key: 'revenue', label: 'Income', color: COLORS.blue },
            { key: 'expenses', label: 'Expenses', color: COLORS.orange },
            { key: 'net', label: 'Net profit', color: COLORS.violet },
          ]}
        />
      </div>

      <div className="grid row-3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-title">
            <h3>Money in</h3>
            <span className="sub">{money(t.moneyIn)}</span>
          </div>
          <AmountList rows={a.moneyIn} money={money} empty="No money came in." />
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Money out</h3>
            <span className="sub">{money(t.moneyOut)}</span>
          </div>
          <AmountList rows={a.moneyOut} money={money} empty="No money went out." />
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Expenses by category</h3>
          </div>
          <Donut
            data={a.expensesByCategory.map((e, i) => ({
              name: e.category,
              value: e.amount,
              color: DONUT_COLORS[i % DONUT_COLORS.length],
            }))}
            centerValue={money(t.expenses)}
            centerLabel="Expenses"
            format={money}
          />
        </div>
        {a.features.sales && (
          <div className="card">
            <div className="card-title">
              <h3>Paid by</h3>
              <span className="sub">{money(t.received)} received on sales</span>
            </div>
            <AmountList rows={a.byMethod} money={money} empty="No sales paid." />
          </div>
        )}
      </div>

      {a.features.sales && (
        <div className="grid row-3" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="card-title">
              <h3>Most profitable products</h3>
            </div>
            <ProductTable rows={a.topProducts} money={money} empty="No profit made on products." />
          </div>
          <div className="card">
            <div className="card-title">
              <h3>Sold at a loss</h3>
              <span className="sub">sold for less than they cost</span>
            </div>
            <ProductTable rows={a.lossProducts} money={money} empty="No product was sold at a loss." />
          </div>
        </div>
      )}

      <div className="grid row-3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-title">
            <h3>
              <PackageSearch /> Restock soon
            </h3>
            <span className="sub">
              runs out within {a.stock.horizon} days at the pace of the last {a.stock.window}
            </span>
          </div>
          {a.stock.restock.length === 0 ? (
            <p className="hint">Nothing will run out soon at the current pace of sales.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Left</th>
                    <th className="num">Sells / week</th>
                    <th className="num">Runs out</th>
                    <th className="num">Order</th>
                  </tr>
                </thead>
                <tbody>
                  {a.stock.restock.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td className="num">{r.quantity}</td>
                      <td className="num">{r.perWeek}</td>
                      <td className={`num ${r.daysLeft <= 3 ? 'neg' : ''}`}>
                        {r.daysLeft <= 0 ? 'Out now' : `${r.daysLeft} day(s)`}
                      </td>
                      <td className="num">
                        <b>{r.order}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {a.stock.restockCost > 0 && (
                <p className="hint" style={{ marginTop: 8 }}>
                  Ordering all of it costs about {money(a.stock.restockCost)} (buying prices).
                </p>
              )}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title">
            <h3>
              <Snail /> Not selling
            </h3>
            <span className="sub">
              no sale in {a.stock.slowDays} days · {money(a.stock.slowValue)} tied up
            </span>
          </div>
          {a.stock.slow.length === 0 ? (
            <p className="hint">Everything on the shelf sold in the last {a.stock.slowDays} days.</p>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Qty</th>
                      <th>Last sold</th>
                      <th className="num">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.stock.slow.slice(0, 10).map((s) => (
                      <tr key={s.id}>
                        <td>{s.name}</td>
                        <td className="num">{s.quantity}</td>
                        <td>{s.lastSold || 'Never'}</td>
                        <td className="num">{money(s.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint" style={{ marginTop: 8 }}>
                A discount, a bundle or a post on the store turns this stock back into cash.
              </p>
            </>
          )}
        </div>
      </div>

      {a.byStaff.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-title">
            <h3>
              <Users /> Sales by staff member
            </h3>
            <span className="sub">{a.label}</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Staff member</th>
                  <th className="num">Sales</th>
                  <th className="num">Items</th>
                  <th className="num">Income</th>
                  <th className="num">Profit</th>
                  <th className="num">Margin</th>
                </tr>
              </thead>
              <tbody>
                {a.byStaff.map((s) => (
                  <tr key={s.name}>
                    <td>{s.name}</td>
                    <td className="num">{s.count}</td>
                    <td className="num">{s.items}</td>
                    <td className="num">{money(s.revenue)}</td>
                    <td className={`num ${s.profit < 0 ? 'neg' : 'pos'}`}>{money(s.profit)}</td>
                    <td className="num">{s.revenue ? Math.round((s.profit / s.revenue) * 1000) / 10 : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {many && (
        <>
          <h3 className="section-title">{a.period === 'year' ? 'Month by month' : 'Day by day'}</h3>
          <div className="table-wrap card" style={{ padding: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>{a.period === 'year' ? 'Month' : 'Day'}</th>
                  <th className="num">Sales</th>
                  <th className="num">Income</th>
                  <th className="num">Cost</th>
                  <th className="num">Gross profit</th>
                  <th className="num">Expenses</th>
                  <th className="num">Profit / loss</th>
                  <th className="num">Money in</th>
                  <th className="num">Money out</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <Empty cols={9}>Nothing recorded in this period.</Empty>}
                {rows.map((b) => (
                  <tr key={b.key}>
                    <td>{a.period === 'year' ? b.label : `${b.label} · ${b.key}`}</td>
                    <td className="num">{b.count}</td>
                    <td className="num">{money(b.revenue)}</td>
                    <td className="num">{money(b.cost)}</td>
                    <td className="num">{money(b.profit)}</td>
                    <td className="num">{money(b.expenses)}</td>
                    <td className={`num ${b.net < 0 ? 'neg' : 'pos'}`}>
                      <b>{money(b.net)}</b>
                      {b.net < 0 && <span className="an-tag">Loss</span>}
                    </td>
                    <td className="num">{money(b.moneyIn)}</td>
                    <td className="num">{money(b.moneyOut)}</td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr>
                    <th>Total</th>
                    <th className="num">{t.transactions}</th>
                    <th className="num">{money(t.revenue)}</th>
                    <th className="num">{money(t.cost)}</th>
                    <th className="num">{money(t.grossProfit)}</th>
                    <th className="num">{money(t.expenses)}</th>
                    <th className={`num ${loss ? 'neg' : 'pos'}`}>{money(t.netProfit)}</th>
                    <th className="num">{money(t.moneyIn)}</th>
                    <th className="num">{money(t.moneyOut)}</th>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}
      <p className="hint" style={{ marginTop: 14 }}>
        <Coins style={{ width: 14, verticalAlign: -2 }} /> Income counts a credit sale as its money
        comes in. Profit = income − what the products cost to buy − expenses (paid salaries are
        expenses). Money in and out comes from the cash book; moving money between your own
        accounts is not counted.
      </p>
      <div className="powered-by print-only">{POWERED_BY}</div>
    </div>
  );
}

function ProductTable({ rows, money, empty }) {
  if (!rows.length) return <p className="hint">{empty}</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th className="num">Qty</th>
            <th className="num">Income</th>
            <th className="num">Profit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td className="num">{r.qty}</td>
              <td className="num">{money(r.revenue)}</td>
              <td className={`num ${r.profit < 0 ? 'neg' : 'pos'}`}>
                {money(r.profit)}
                {r.profit < 0 && <span className="an-tag">Loss</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
