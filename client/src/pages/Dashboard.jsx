import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Package,
  Wallet,
  History,
} from 'lucide-react';
import { api, dueText, isAdmin, todayStr, useApp } from '../lib.js';
import { Badge, FormModal } from '../components/ui.jsx';
import { COLORS, Donut, FlowChart, Spark, Trend } from '../components/charts.jsx';
import CashBook from './CashBook.jsx';
import { DepositBadge } from './Deposits.jsx';
import { ClipboardList, ImageIcon } from 'lucide-react';
import AccountTransactions from './AccountTransactions.jsx';
import { Calc, cashParts } from './calc.jsx';
import { HolidayInsights } from '../components/Holiday.jsx';

export default function Dashboard() {
  const { me, money, toast, go } = useApp();
  const [d, setD] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState(null);
  const [date, setDate] = useState(todayStr());
  const [loadedDate, setLoadedDate] = useState(date);
  const [tab, setTab] = useState('overview'); // overview | cash
  const [accountTab, setAccountTab] = useState('cash');
  const [moving, setMoving] = useState(null); // the "Move money" form

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    api('/dashboard?date=' + date)
      .then((result) => {
        if (!active) return;
        setD(result);
        setLoadedDate(date);
        setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setLoadError(e.message);
        setLoading(false);
        toast(e.message);
      });
    return () => {
      active = false;
    };
  }, [toast, date, retry]);

  // move the picked day by n days (never past today)
  const shift = (n) => {
    const x = new Date(date + 'T12:00:00');
    x.setDate(x.getDate() + n);
    const s = x.toLocaleDateString('en-CA');
    setDate(s > todayStr() ? todayStr() : s);
  };

  const moneyFlow = useMemo(() => {
    if (!d || (!d.loans && !d.credits)) return null;
    const base = (d.credits || d.loans).timeline;
    return base.map((b, i) => ({
      label: b.label,
      collected: d.credits?.timeline[i]?.paid || 0,
      repaid: d.loans?.timeline[i]?.paid || 0,
    }));
  }, [d]);

  if (!d) {
    if (loadError) {
      return (
        <div className="dashboard dashboard-load-error" role="alert">
          <h2>Dashboard couldn't load</h2>
          <p>{loadError}</p>
          <button className="primary" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      );
    }
    return (
      <div className="dashboard dashboard-loading" role="status" aria-live="polite">
        <span className="dashboard-sr-only">Loading dashboard data</span>
        <div className="dashboard-skeleton dashboard-skeleton-kpis">
          <span />
          <span />
          <span />
        </div>
        <div className="dashboard-skeleton dashboard-skeleton-chart" />
      </div>
    );
  }

  const dataDate = loadedDate || date;
  const selectedIsToday = date === todayStr();
  const selectedDayLabel = selectedIsToday
    ? 'Today'
    : new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
  const views = [d.sales && 'sales', moneyFlow && 'money', d.stock && 'stock'].filter(Boolean);
  const VIEW_LABEL = { sales: 'Sales', money: 'Money flow', stock: 'Stock movement' };
  const active = views.includes(view) ? view : views[0];
  const sum = (arr, k) => arr.reduce((t, x) => t + (x[k] || 0), 0);
  const a = d.alerts;
  const attention = [
    ...a.stock.map((s) => ({
      key: 's' + s.id,
      mod: 'stock',
      q: s.name,
      bad: s.status === 'out',
      title: s.name,
      sub: `${s.quantity} ${s.unit} left · low level ${s.low_threshold}`,
      badge: s.status,
    })),
    ...a.loans.map((x) => ({
      key: 'l' + x.id,
      mod: 'loans',
      q: x.person,
      bad: x.status === 'overdue',
      title: `Pay ${x.person}`,
      sub: `${x.due_date} · ${dueText(x)}`,
      amt: money(x.balance),
    })),
    ...a.credits.map((x) => ({
      key: 'c' + x.id,
      mod: 'credits',
      q: x.person,
      bad: x.status === 'overdue',
      title: `Collect from ${x.person}`,
      sub: `${x.due_date} · ${dueText(x)}`,
      amt: money(x.balance),
    })),
  ];
  const ICON = { stock: Package, loans: HandCoins, credits: Wallet };

  if (!d.stock && !d.loans && !d.credits && !d.sales && !d.expenses && !d.deposits) {
    return (
      <div className="card">
        <p className="hint" style={{ margin: 0 }}>
          You don't have access to any section yet. Ask the admin to give you access.
        </p>
      </div>
    );
  }

  const isToday = dataDate === todayStr();
  const dayLabel = isToday
    ? 'today'
    : 'on ' +
      new Date(dataDate + 'T12:00:00').toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
  // the day before the picked day, for "Opening = closing of …"
  const mi = Number(dataDate.slice(5, 7)) - 1; // the picked month in the year timelines
  const prevDayLabel = (() => {
    const p = new Date(dataDate + 'T12:00:00');
    p.setDate(p.getDate() - 1);
    return isToday
      ? 'yesterday'
      : p.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  })();
  // income − expenses per month of the year (small chart on the cash cards); left empty when Sales or
  // Expenses is off in Settings or hidden from this person, as one side alone is not the net
  const netByMonth = d.cash && d.sales && d.expenses
    ? d.sales.timeline.map((b, i) => ({
        net: (b.revenue || 0) - (d.expenses.timeline[i]?.amount || 0),
      }))
    : [];
  const monthLabel = isToday
    ? 'this month'
    : 'in ' +
      new Date(dataDate + 'T12:00:00').toLocaleDateString('en-GB', {
        month: 'long',
        year: 'numeric',
      });
  const accounts = d.cash?.accounts || [];
  const activeAccount = accounts.find((account) => account.id === accountTab) || accounts[0];

  /** Money taken from one payment method to another (bank to MoMo…): no income, no expense. */
  function moveMoney() {
    const options = accounts.map((x) => [x.id, `${x.label} (${money(x.closing)})`]);
    const label = (id) => accounts.find((x) => x.id === id)?.label;
    // a negative payment method is the one that needs the money; take it from the fullest other one
    const to = activeAccount.closing < 0 ? activeAccount : accounts.find((x) => x.id !== activeAccount.id);
    const from = accounts.filter((x) => x.id !== to.id).sort((x, y) => y.closing - x.closing)[0];
    setMoving({
      title: 'Move money',
      intro:
        'Record money that really moved between your own payment methods, such as from the bank to MoMo. It changes both balances and does not count as income or an expense.',
      fields: [
        { name: 'account', label: 'From', type: 'select', options },
        { name: 'to_account', label: 'To', type: 'select', options },
        { name: 'amount', label: 'Amount', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'day', label: 'Day it moved', type: 'date', required: true },
        { name: 'note', label: 'Note (optional)', full: true },
      ],
      initial: { account: from.id, to_account: to.id, day: dataDate },
      submitLabel: 'Move money',
      onSave: async (v) => {
        await api('/cashbook/moves', { method: 'POST', body: { ...v, kind: 'transfer' } });
        toast(`Moved ${money(Number(v.amount))} from ${label(v.account)} to ${label(v.to_account)}`);
        setRetry((n) => n + 1);
      },
    });
  }

  return (
    <div className="dashboard" aria-busy={loading}>
      {moving && <FormModal {...moving} onClose={() => setMoving(null)} />}
      <div className="report-controls">
        <div className="period-nav">
          <button className="ghost" onClick={() => shift(-1)} aria-label="Previous day">
            <ChevronLeft />
          </button>
          <span key={date} className="dashboard-date">
            {selectedDayLabel}
          </span>
          <button
            className="ghost"
            onClick={() => shift(1)}
            disabled={selectedIsToday}
            aria-label="Next day"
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
          aria-label="Dashboard date"
        />
        {!selectedIsToday && <button onClick={() => setDate(todayStr())}>Today</button>}
        {d.cash && (
          <div className="segmented" role="tablist" aria-label="Dashboard view" style={{ marginLeft: 'auto' }}>
            <button
              role="tab"
              aria-selected={tab === 'overview'}
              className={tab === 'overview' ? 'on' : ''}
              onClick={() => setTab('overview')}
            >
              Overview
            </button>
            <button
              role="tab"
              aria-selected={tab === 'cash'}
              className={tab === 'cash' ? 'on' : ''}
              onClick={() => setTab('cash')}
            >
              Cash book
            </button>
          </div>
        )}
      </div>

      {loading && (
        <div className="dashboard-refresh" role="status" aria-live="polite">
          Updating dashboard for {selectedDayLabel.toLowerCase()}…
        </div>
      )}
      {!loading && loadError && (
        <div className="dashboard-refresh is-error" role="status">
          <span>Couldn’t refresh the dashboard. Showing the last loaded data.</span>
          <button type="button" className="link-btn" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {tab === 'cash' && d.cash ? (
        <CashBook date={date} />
      ) : (
      <>
      {d.cash && activeAccount && (
        <section className="dashboard-account-breakdown" aria-labelledby="dashboard-account-title">
          <div className="dashboard-account-heading">
            <h2 id="dashboard-account-title">Balances by payment method</h2>
            <span>{selectedDayLabel}</span>
            {isAdmin(me) && d.cash.started && (
              <button type="button" className="small" onClick={moveMoney}>
                <ArrowLeftRight /> Move money
              </button>
            )}
          </div>
          <div className="dashboard-account-tabs" role="tablist" aria-label="Payment account">
            {accounts.map((account) => (
              <button
                key={account.id}
                id={`account-tab-${account.id}`}
                type="button"
                role="tab"
                aria-selected={account.id === activeAccount.id}
                aria-controls="dashboard-account-panel"
                className={account.id === activeAccount.id ? 'on' : ''}
                onClick={() => setAccountTab(account.id)}
              >
                <span>{account.label}</span>
                <strong className={account.closing < 0 ? 'neg' : ''}>{money(account.closing)}</strong>
              </button>
            ))}
          </div>
          <div
            id="dashboard-account-panel"
            className="dashboard-account-panel"
            role="tabpanel"
            aria-labelledby={`account-tab-${activeAccount.id}`}
          >
            <dl>
              <div>
                <dt>Opening balance</dt>
                <dd className={activeAccount.opening < 0 ? 'neg' : ''}>{money(activeAccount.opening)}</dd>
              </div>
              <div>
                <dt>Received {dayLabel}</dt>
                <dd>{money(activeAccount.received)}</dd>
              </div>
              <div>
                <dt>Paid out {dayLabel}</dt>
                <dd>{money(activeAccount.spent)}</dd>
              </div>
              <div className="current">
                <dt>Closing balance</dt>
                <dd className={activeAccount.closing < 0 ? 'neg' : ''}>{money(activeAccount.closing)}</dd>
              </div>
            </dl>
            <p>Internal transfers affect the balance but are excluded from received and paid-out totals.</p>
            <AccountTransactions
              key={activeAccount.id}
              account={activeAccount}
              date={dataDate}
              dayLabel={isToday ? 'Today' : selectedDayLabel}
              version={d}
            />
          </div>
        </section>
      )}
      {/* Christmas & New Year: holiday sales tracker and the year in review (seasonal.js) */}
      <HolidayInsights />
      {d.deposits && <DepositsPanel dep={d.deposits} money={money} go={go} />}
      {/* KPI cards */}
      <div className="grid kpis">
        {d.cash && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Opening {dayLabel}</span>
            </div>
            <div className="value" style={{ color: d.cash.opening < 0 ? COLORS.bad : undefined }}>
              {money(d.cash.opening)}
            </div>
            <div className="note">
              {d.cash.isStartDay
                ? 'Starting money (Settings)'
                : !d.cash.started
                  ? `Cash book starts on ${d.cash.startDate}`
                  : `Closing of ${prevDayLabel}`}
              {' · '}
              <button type="button" className="link-btn" onClick={() => setTab('cash')}>
                Cash book
              </button>
            </div>
            {d.cash.started && (
              <Calc
                money={money}
                parts={
                  d.cash.isStartDay || (!d.cash.before.in && !d.cash.before.out)
                    ? [{ label: 'Starting cash', value: d.cash.before.start }]
                    : [
                        { label: 'Starting cash', value: d.cash.before.start },
                        { label: 'all in', value: d.cash.before.in },
                        { label: `all out up to ${prevDayLabel}`, value: d.cash.before.out, sign: '−' },
                      ]
                }
                total={d.cash.opening}
              />
            )}
            <Spark data={netByMonth} dataKey="net" color={COLORS.teal} />
          </div>
        )}
        {d.sales && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Income {dayLabel}</span>
            </div>
            <div className="value">{money(d.sales.today)}</div>
            <div className="note">
              {d.sales.todayCount} sale(s) {money(d.sales.todaySales)}
              {d.sales.todayCreditPaid > 0 &&
                ` · ${d.sales.todayCreditCount} credit payment(s) ${money(d.sales.todayCreditPaid)}`}
            </div>
            <Calc
              money={money}
              parts={[
                { label: 'Paid on sales', value: d.sales.todaySales },
                { label: 'credit payments', value: d.sales.todayCreditPaid },
              ]}
              total={d.sales.today}
            />
            <Spark data={d.sales.timeline} dataKey="count" color={COLORS.violet} type="bars" />
          </div>
        )}
        {d.sales && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Sales {monthLabel}</span>
              <Trend value={d.sales.trend} />
            </div>
            <div className="value">{money(d.sales.month)}</div>
            <div className="note">
              {d.sales.monthProfit !== undefined ? (
                <>
                  Profit <b style={{ color: COLORS.ok }}>{money(d.sales.monthProfit)}</b>
                </>
              ) : (
                'Revenue after discounts'
              )}
            </div>
            {d.sales.monthProfit !== undefined ? (
              <Calc
                money={money}
                parts={[
                  { label: 'Profit = sales', value: d.sales.month },
                  { label: 'cost of items sold', value: d.sales.month - d.sales.monthProfit, sign: '−' },
                ]}
                total={d.sales.monthProfit}
              />
            ) : (
              <Calc money={money}>
                {d.sales.timeline[mi]?.count || 0} sale(s) recorded {monthLabel} ={' '}
                <b className="eq">{money(d.sales.month)}</b>
              </Calc>
            )}
            <Spark data={d.sales.timeline} dataKey="revenue" color={COLORS.blue} />
          </div>
        )}
        {d.expenses && (
          <div
            className="card kpi dashboard-clickable"
            role="button"
            tabIndex={0}
            onClick={() => go('expenses')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                go('expenses');
              }
            }}
            title="Open expenses"
          >
            <div className="top">
              <span className="label">Total expenses</span>
            </div>
            <div className="value" style={{ color: COLORS.bad }}>
              {money(d.expenses.total)}
            </div>
            <div className="note">
              {d.expenses.totalCount} expense(s) · {monthLabel}{' '}
              <b>{money(d.expenses.month)}</b> · {dayLabel} <b>{money(d.expenses.day)}</b>
            </div>
            <Calc
              money={money}
              parts={[
                { label: 'Before', value: d.expenses.total - d.expenses.month },
                { label: monthLabel, value: d.expenses.month },
              ]}
              total={d.expenses.total}
            >
              {d.expenses.totalCount} expense(s) recorded:{' '}
            </Calc>
            <Spark data={d.expenses.timeline} dataKey="amount" color={COLORS.orange} type="bars" />
          </div>
        )}
        {d.cash && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Closing {dayLabel}</span>
            </div>
            <div className="value" style={{ color: d.cash.closing < 0 ? COLORS.bad : COLORS.ok }}>
              {money(d.cash.closing)}
            </div>
            <div className="note">
              {!d.cash.counted ? (
                'Not counted yet'
              ) : Math.abs(d.cash.difference) > 0.001 ? (
                <b style={{ color: COLORS.bad }}>
                  Count {d.cash.difference > 0 ? 'over' : 'short'} {money(Math.abs(d.cash.difference))}
                </b>
              ) : (
                <b style={{ color: COLORS.ok }}>Count matches</b>
              )}
            </div>
            <Calc
              money={money}
              parts={[
                { label: 'Opening', value: d.cash.opening },
                { label: 'in', value: d.cash.in },
                { label: 'out', value: d.cash.out, sign: '−' },
              ]}
              total={d.cash.closing}
            />
            <Calc money={money} parts={cashParts(d.cash.byKind, 'in')} total={d.cash.in}>
              In:{' '}
            </Calc>
            <Calc money={money} parts={cashParts(d.cash.byKind, 'out')} total={d.cash.out}>
              Out:{' '}
            </Calc>
            <Spark data={netByMonth} dataKey="net" color={COLORS.ok} />
          </div>
        )}
        {d.stock && d.stock.purchaseValue !== undefined && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Stock purchase value</span>
              <Trend value={d.stock.inTrend} />
            </div>
            <div className="value">{money(d.stock.purchaseValue)}</div>
            <div className="note">
              What the {d.stock.units.toLocaleString()} units in stock cost to buy
            </div>
            <Calc money={money}>
              {d.stock.units.toLocaleString()} units × their buying prices ={' '}
              <b className="eq">{money(d.stock.purchaseValue)}</b>
            </Calc>
            <Spark data={d.stock.timeline} dataKey="in" color={COLORS.orange} />
          </div>
        )}
        {d.stock && d.stock.sellingValue !== undefined && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Stock selling value</span>
              <Trend value={d.stock.inTrend} />
            </div>
            <div className="value">{money(d.stock.sellingValue)}</div>
            <div className="note">
              {d.stock.purchaseValue !== undefined ? (
                <>
                  Expected profit{' '}
                  <b style={{ color: COLORS.ok }}>
                    {money(d.stock.sellingValue - d.stock.purchaseValue)}
                  </b>
                </>
              ) : (
                `${d.stock.items} items in stock`
              )}
            </div>
            {d.stock.purchaseValue !== undefined ? (
              <Calc
                money={money}
                parts={[
                  { label: 'Expected profit = selling', value: d.stock.sellingValue },
                  { label: 'buying', value: d.stock.purchaseValue, sign: '−' },
                ]}
                total={d.stock.sellingValue - d.stock.purchaseValue}
              />
            ) : (
              <Calc money={money}>
                {d.stock.units.toLocaleString()} units × their selling prices ={' '}
                <b className="eq">{money(d.stock.sellingValue)}</b>
              </Calc>
            )}
            <Spark data={d.stock.timeline} dataKey="in" color={COLORS.sky} />
          </div>
        )}
        {d.stock && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Stock on hand</span>
            </div>
            <div className="value">
              {d.stock.units.toLocaleString()}{' '}
              <small style={{ fontSize: 13, color: '#7b8194' }}>units</small>
            </div>
            <div className="note">
              <b style={{ color: COLORS.warn }}>{d.stock.belowThree} products below 3 units</b> ·{' '}
              <b style={{ color: COLORS.bad }}>{d.stock.out} out of stock</b>
            </div>
            <Calc money={money}>
              Total quantity across all products currently in stock ={' '}
              <b className="eq">{d.stock.units.toLocaleString()}</b>
            </Calc>
          </div>
        )}
        {d.loans && (
          <div className="card kpi">
            <div className="top">
              <span className="label">I owe (loans)</span>
              <Trend value={d.loans.paidTrend} />
            </div>
            <div className="value">{money(d.loans.balance)}</div>
            <div className="note">
              {d.loans.count} open · <b style={{ color: COLORS.bad }}>{d.loans.overdue} overdue</b>
            </div>
            <Calc
              money={money}
              parts={[
                { label: 'Open loans', value: d.loans.openAmount },
                { label: 'repaid', value: d.loans.openPaid, sign: '−' },
              ]}
              total={d.loans.balance}
            />
            <Spark data={d.loans.timeline} dataKey="paid" color={COLORS.teal} type="dots" />
          </div>
        )}
        {d.credits && (
          <div className="card kpi">
            <div className="top">
              <span className="label">Owed to me (credits)</span>
              <Trend value={d.credits.paidTrend} />
            </div>
            <div className="value">{money(d.credits.balance)}</div>
            <div className="note">
              {d.credits.count} open ·{' '}
              <b style={{ color: COLORS.bad }}>{d.credits.overdue} overdue</b>
            </div>
            <Calc
              money={money}
              parts={[
                { label: 'Open credits', value: d.credits.openAmount },
                { label: 'paid', value: d.credits.openPaid, sign: '−' },
              ]}
              total={d.credits.balance}
            />
            <Spark data={d.credits.timeline} dataKey="paid" color={COLORS.pink} />
          </div>
        )}
      </div>

      {/* Big chart + side card */}
      <div className="grid row-main">
        {active && (
        <div className="card">
          <div className="chart-head">
            <div>
              <h3>
                {VIEW_LABEL[active]} · {d.year}
              </h3>
              {views.length > 1 && (
                <div className="segmented" style={{ marginTop: 8 }}>
                  {views.map((v) => (
                    <button key={v} className={active === v ? 'on' : ''} onClick={() => setView(v)}>
                      {VIEW_LABEL[v].split(' ')[0]}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="legend-stats">
              {active === 'sales' ? (
                <>
                  <div className="ls">
                    <small>
                      <span className="swatch" style={{ background: COLORS.blue }} />
                      Sales
                    </small>
                    <b>{money(sum(d.sales.timeline, 'revenue'))}</b>
                  </div>
                  {d.sales.monthProfit !== undefined && (
                    <div className="ls">
                      <small>
                        <span className="swatch" style={{ background: COLORS.orange }} />
                        Profit
                      </small>
                      <b>{money(sum(d.sales.timeline, 'profit'))}</b>
                    </div>
                  )}
                </>
              ) : active === 'money' ? (
                <>
                  {d.credits && (
                    <div className="ls">
                      <small>
                        <span className="swatch" style={{ background: COLORS.blue }} />
                        Collected from debtors
                      </small>
                      <b>{money(sum(moneyFlow, 'collected'))}</b>
                    </div>
                  )}
                  {d.loans && (
                    <div className="ls">
                      <small>
                        <span className="swatch" style={{ background: COLORS.orange }} />
                        Repaid to lenders
                      </small>
                      <b>{money(sum(moneyFlow, 'repaid'))}</b>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="ls">
                    <small>
                      <span className="swatch" style={{ background: COLORS.blue }} />
                      Stock in
                    </small>
                    <b>{sum(d.stock.timeline, 'in').toLocaleString()}</b>
                  </div>
                  <div className="ls">
                    <small>
                      <span className="swatch" style={{ background: COLORS.orange }} />
                      Stock out
                    </small>
                    <b>{sum(d.stock.timeline, 'out').toLocaleString()}</b>
                  </div>
                </>
              )}
            </div>
          </div>
          {active === 'sales' ? (
            <FlowChart
              data={d.sales.timeline}
              format={money}
              series={[
                { key: 'revenue', label: 'Sales', color: COLORS.blue },
                d.sales.monthProfit !== undefined && {
                  key: 'profit',
                  label: 'Profit',
                  color: COLORS.orange,
                },
              ].filter(Boolean)}
            />
          ) : active === 'money' ? (
            <FlowChart
              data={moneyFlow}
              format={money}
              series={[
                d.credits && { key: 'collected', label: 'Collected', color: COLORS.blue },
                d.loans && { key: 'repaid', label: 'Repaid', color: COLORS.orange },
              ].filter(Boolean)}
            />
          ) : (
            <FlowChart
              data={d.stock.timeline}
              format={(v) => v.toLocaleString()}
              series={[
                { key: 'in', label: 'Stock in', color: COLORS.blue },
                { key: 'out', label: 'Stock out', color: COLORS.orange },
              ]}
            />
          )}
        </div>
        )}

        {d.stock ? (
          <div className="card">
            <div className="card-title">
              <h3>Stock health</h3>
              <button className="small" onClick={() => go('stock')}>
                View stock
              </button>
            </div>
            <Donut
              centerValue={d.stock.items}
              centerLabel="items"
              data={[
                { name: 'In stock', value: d.stock.ok, color: COLORS.ok },
                { name: 'Low', value: d.stock.low, color: COLORS.warn },
                { name: 'Out of stock', value: d.stock.out, color: COLORS.bad },
              ]}
            />
          </div>
        ) : (
          <Outstanding d={d} money={money} />
        )}
      </div>

      {/* Bottom row */}
      <div className="grid row-3">
        <div className="card">
          <div className="card-title">
            <h3>Needs attention</h3>
            <span className="sub">{attention.length} item(s)</span>
          </div>
          {attention.length === 0 ? (
            <p className="hint">Nothing needs attention right now. 🎉</p>
          ) : (
            <ul className="list">
              {attention.slice(0, 6).map((i) => {
                const Icon = i.bad ? AlertTriangle : ICON[i.mod];
                return (
                  <li
                    key={i.key}
                    className="dashboard-clickable"
                    role="button"
                    tabIndex={0}
                    onClick={() => go(i.mod, { q: i.q })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        go(i.mod, { q: i.q });
                      }
                    }}
                  >
                    <span className={`ico ${i.bad ? 'bad' : i.mod}`}>
                      <Icon />
                    </span>
                    <span className="grow">
                      <b>{i.title}</b>
                      <small>{i.sub}</small>
                    </span>
                    {i.amt ? <span className="amt">{i.amt}</span> : <Badge status={i.badge} />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {d.stock && (d.loans || d.credits) && <Outstanding d={d} money={money} />}

        {d.recent ? (
          <div className="card">
            <div className="card-title">
              <h3>Recent activity</h3>
              <button className="small" onClick={() => go('activity')}>
                View all
              </button>
            </div>
            <ul className="list">
              {d.recent.map((r) => (
                <li key={r.id}>
                  <span className="ico stock">
                    <History />
                  </span>
                  <span className="grow">
                    <b>
                      {r.user_name} · {r.action}
                    </b>
                    <small>{r.details || r.at}</small>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          d.stock && (
            <div className="card">
              <div className="card-title">
                <h3>Top stock by {d.stock.sellingValue !== undefined ? 'value' : 'quantity'}</h3>
              </div>
              <ul className="list">
                {d.stock.top.length === 0 && <li className="hint">No stock yet.</li>}
                {d.stock.top.map((s) => (
                  <li key={s.id}>
                    <span className="ico stock">
                      <Package />
                    </span>
                    <span className="grow">
                      <b>{s.name}</b>
                      <small>
                        {s.quantity} {s.unit}
                      </small>
                    </span>
                    {s.value !== undefined && <span className="amt">{money(s.value)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )
        )}
      </div>

      {d.orders && d.orders.total > 0 && <OrdersCard o={d.orders} money={money} go={go} />}
      </>
      )}
    </div>
  );
}

/** Online orders from the storefront: how many are in each step, and the latest ones. */
function OrdersCard({ o, money, go }) {
  const steps = [
    ['new', 'Waiting for payment'],
    ['paid', 'Paid'],
    ['ready', 'Ready / on the way'],
    ['completed', 'Completed'],
    ['cancelled', 'Cancelled'],
  ];
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-title">
        <h3>Online orders</h3>
        <button className="small" onClick={() => go('orders')}>
          View orders
        </button>
      </div>
      <div className="grid kpis" style={{ marginBottom: 12 }}>
        {steps.map(([k, label]) => (
          <div key={k} className="kpi-plain">
            <div className="label">{label}</div>
            <div className="value">{o.counts[k] || 0}</div>
          </div>
        ))}
      </div>
      <p className="hint">
        Open orders (waiting, paid or ready): <b>{money(o.openValue)}</b>
      </p>
      <ul className="list">
        {o.recent.map((r) => (
          <li
            key={r.id}
            className="dashboard-clickable"
            role="button"
            tabIndex={0}
            onClick={() => go('orders')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                go('orders');
              }
            }}
          >
            <span className="grow">
              <b>
                {r.order_no} · {r.customer_name}
              </b>
              <small>{r.created_at}</small>
            </span>
            <span className="amt">{money(r.total)}</span>
            <Badge status={'o_' + r.status} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Outstanding({ d, money }) {
  const owedToMe = d.credits?.balance || 0;
  const iOwe = d.loans?.balance || 0;
  return (
    <div className="card">
      <div className="card-title">
        <h3>Outstanding balances</h3>
      </div>
      <Donut
        format={money}
        centerValue={money(owedToMe - iOwe)}
        centerLabel="net position"
        data={[
          d.credits && { name: 'Owed to me', value: owedToMe, color: COLORS.blue },
          d.loans && { name: 'I owe', value: iOwe, color: COLORS.orange },
        ].filter(Boolean)}
      />
    </div>
  );
}

/** Orders with a deposit: what needs checking, what is held, and the latest orders with their pictures. */
function DepositsPanel({ dep, money, go }) {
  return (
    <section className="card dep-panel" aria-labelledby="dep-panel-title">
      <div className="dep-panel-head">
        <h3 id="dep-panel-title">
          <ClipboardList size={18} /> Orders &amp; deposits
        </h3>
        <button className="small" onClick={() => go('deposits')}>
          Open orders
        </button>
      </div>
      <div className="dep-stats">
        <div className={dep.pending ? 'warn' : ''}>
          <span>Online orders to check</span>
          <b>{dep.pending}</b>
        </div>
        <div>
          <span>Open orders</span>
          <b>
            {dep.open}
            {dep.ready > 0 && <small> · {dep.ready} ready</small>}
          </b>
        </div>
        <div>
          <span>Deposits held</span>
          <b>{money(dep.held)}</b>
        </div>
        <div className={dep.overdue ? 'warn' : ''}>
          <span>Balance to collect{dep.overdue ? ` · ${dep.overdue} overdue` : ''}</span>
          <b>{money(dep.balance)}</b>
        </div>
      </div>
      {dep.recent.length > 0 && (
        <ul className="dep-recent">
          {dep.recent.map((o) => (
            <li key={o.id}>
              <button onClick={() => go('deposits', { id: o.id })}>
                {o.has_image ? (
                  <img src={`/api/deposits/${o.id}/image?v=${encodeURIComponent(o.updated_at || '')}`} alt="" loading="lazy" />
                ) : (
                  <span className="dep-noimg">
                    <ImageIcon size={16} />
                  </span>
                )}
                <span className="dep-recent-text">
                  <b>{o.client_name}</b>
                  <span>
                    {o.number} · {(() => {
                      const t = [o.product_name, o.description].filter(Boolean).join(' — ');
                      return t.length > 48 ? t.slice(0, 48) + '…' : t;
                    })()}
                  </span>
                </span>
                <span className="dep-recent-amt">
                  <b>{money(o.paid)}</b>
                  <span>of {money(o.total)}</span>
                </span>
                <DepositBadge status={o.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
