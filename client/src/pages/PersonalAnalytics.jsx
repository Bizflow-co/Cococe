import { POWERED_BY } from '../poweredBy.js';
import { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Printer,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api, todayStr, useApp } from '../lib.js';
import { Empty } from '../components/ui.jsx';
import { BarsChart, COLORS, Donut } from '../components/charts.jsx';
import { AmountList, Change, DONUT_COLORS, Kpi, PERIODS, REPORT_NAME, Rolling } from './Analytics.jsx';

/** Personal › Analytics: the admin's own income, spending and savings for a day, week, month or year. */
export default function PersonalAnalytics() {
  const { money, toast } = useApp();
  const [period, setPeriod] = useState('month');
  const [date, setDate] = useState(todayStr());
  const [a, setA] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api(`/personal/analytics?period=${period}&date=${date}`)
      .then((r) => live && setA(r))
      .catch((e) => live && toast(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [period, date, toast]);

  // the browser's print dialog; the file name of a saved PDF comes from the page title
  function printReport() {
    const old = document.title;
    document.title = `Personal ${REPORT_NAME[a.period]} report ${a.start}${a.start === a.end ? '' : ` to ${a.end}`}`;
    window.print();
    setTimeout(() => {
      document.title = old;
    }, 500);
  }

  const controls = (
    <div className="report-controls">
      <div className="segmented">
        {PERIODS.map(([id, l]) => (
          <button
            key={id}
            className={period === id ? 'on' : ''}
            aria-pressed={period === id}
            onClick={() => setPeriod(id)}
          >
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
          onClick={() => setDate(a.next)}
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
        aria-label="Date"
      />
      {a && !a.isCurrent && <button onClick={() => setDate(todayStr())}>Today</button>}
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

  if (!a) return <>{controls}{loading && <p className="hint">Loading…</p>}</>;

  const t = a.totals;
  const p = a.previous;
  const prevName = { day: 'the day before', week: 'last week', month: 'last month', year: 'last year' }[a.period];
  const over = t.saved < 0;
  const rows = a.timeline.filter((b) => b.moneyIn || b.moneyOut);

  return (
    <div className="analytics" style={{ opacity: loading ? 0.55 : 1, transition: 'opacity .15s' }}>
      {controls}

      {/* only on paper: what period, when printed */}
      <div className="report-title">
        <h1>Personal · {REPORT_NAME[a.period]} report</h1>
        <p>
          {a.label}
          {a.start !== a.end && ` (${a.start} to ${a.end})`} · printed {new Date().toLocaleString()}
        </p>
      </div>

      <div className={`card an-result ${over ? 'loss' : 'profit'}`}>
        <div>
          <small>{a.label}</small>
          <h2>{over ? 'Overspent' : 'Saved'}</h2>
          <div className="big" aria-live="polite">
            <Rolling value={Math.abs(t.saved)} money={money} />
          </div>
          <Change now={t.saved} before={p.saved} label={prevName} />
        </div>
        <div className="an-sum">
          <div>
            <span>Income</span>
            <b>{money(t.income)}</b>
          </div>
          <div>
            <span>− Expenses</span>
            <b>{money(t.expenses)}</b>
          </div>
          <div className="line total">
            <span>= {over ? 'Overspent' : 'Saved'}</span>
            <b className={over ? 'neg' : 'gain'}>{money(t.saved)}</b>
          </div>
        </div>
      </div>

      <div className="grid kpis">
        <Kpi icon={TrendingUp} tone="stock" label="Income" value={<Rolling value={t.income} money={money} />}>
          Salary, rent received, gifts…
          <br />
          <Change now={t.income} before={p.income} label={prevName} />
        </Kpi>
        <Kpi icon={Receipt} tone="loans" label="Expenses" value={<Rolling value={t.expenses} money={money} />}>
          Food, transport, rent…
          <br />
          <Change now={t.expenses} before={p.expenses} label={prevName} goodWhenDown />
        </Kpi>
        <Kpi icon={ArrowDownLeft} tone="stock" label="Money in" value={<Rolling value={t.moneyIn} money={money} />}>
          Income, credits paid back, borrowed
          <br />
          <Change now={t.moneyIn} before={p.moneyIn} label={prevName} />
        </Kpi>
        <Kpi icon={ArrowUpRight} tone="credits" label="Money out" value={<Rolling value={t.moneyOut} money={money} />}>
          Expenses, loans paid back, lent
          <br />
          <Change now={t.moneyOut} before={p.moneyOut} label={prevName} goodWhenDown />
        </Kpi>
        <Kpi
          icon={Wallet}
          tone={t.net < 0 ? 'bad' : 'stock'}
          label="Balance change"
          value={<Rolling value={t.net} money={money} />}
          valueClass={t.net < 0 ? 'neg' : 'gain'}
        >
          Money in − money out
        </Kpi>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">
          <h3>Income, expenses and savings</h3>
          <span className="sub">{a.period === 'day' ? `14 days up to ${a.label}` : a.label}</span>
        </div>
        <BarsChart
          data={a.chart}
          format={money}
          series={[
            { key: 'income', label: 'Income', color: COLORS.blue },
            { key: 'expenses', label: 'Expenses', color: COLORS.orange },
            { key: 'saved', label: 'Saved', color: COLORS.violet },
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
        <div className="card">
          <div className="card-title">
            <h3>Where income came from</h3>
          </div>
          <AmountList rows={a.incomeBySource} money={money} empty="No income recorded." />
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Expenses by payment method</h3>
          </div>
          <AmountList rows={a.expensesByMethod} money={money} empty="No expenses." />
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">
          <h3>Biggest expenses</h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Expense</th>
                <th>Paid with</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {a.topExpenses.length === 0 && <Empty cols={4}>No expenses in this period.</Empty>}
              {a.topExpenses.map((e, i) => (
                <tr key={i}>
                  <td>{e.day}</td>
                  <td>{e.label}</td>
                  <td>{e.method}</td>
                  <td className="num">{money(e.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {a.period !== 'day' && (
        <>
          <h3 className="section-title">{a.period === 'year' ? 'Month by month' : 'Day by day'}</h3>
          <div className="table-wrap card" style={{ padding: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>{a.period === 'year' ? 'Month' : 'Day'}</th>
                  <th className="num">Income</th>
                  <th className="num">Expenses</th>
                  <th className="num">Saved</th>
                  <th className="num">Money in</th>
                  <th className="num">Money out</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <Empty cols={6}>Nothing recorded in this period.</Empty>}
                {rows.map((b) => (
                  <tr key={b.key}>
                    <td>{a.period === 'year' ? b.label : `${b.label} · ${b.key}`}</td>
                    <td className="num">{money(b.income)}</td>
                    <td className="num">{money(b.expenses)}</td>
                    <td className={`num ${b.saved < 0 ? 'neg' : 'gain'}`}>{money(b.saved)}</td>
                    <td className="num">{money(b.moneyIn)}</td>
                    <td className="num">{money(b.moneyOut)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hint" style={{ marginTop: 14 }}>
        Saved = income − expenses. Loans, credits and money moved between your own payment methods are not
        income or expenses.
      </p>
      <div className="powered-by print-only">{POWERED_BY}</div>
    </div>
  );
}
