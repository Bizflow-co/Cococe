import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  PiggyBank,
  Plus,
  Receipt,
  Scale,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { api, dueText, todayStr, useApp } from '../lib.js';
import { FormModal } from '../components/ui.jsx';
import { COLORS, Donut, FlowChart, Spark } from '../components/charts.jsx';
import { askConfirm } from '../dialog.jsx';
import AccountTransactions from './AccountTransactions.jsx';
import { RecentlyDeleted } from './Activity.jsx';
import { DONUT_COLORS } from './Analytics.jsx';

const fmtDay = (d) =>
  new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function Card({ icon: Icon, tone, label, value, bad, children, spark }) {
  return (
    <div className="card kpi">
      <div className="top">
        <span className="kpi-head">
          <span className={`kpi-ico ${tone}`} aria-hidden="true">
            <Icon />
          </span>
          <span className="label">{label}</span>
        </span>
      </div>
      <div className="value" style={{ color: bad ? COLORS.bad : undefined }}>
        {value}
      </div>
      <div className="note">{children}</div>
      {spark || <Spark data={[]} />}
    </div>
  );
}

/** Personal › Dashboard: the admin's own money by payment method, spending, debts and the day's plan. */
export default function PersonalDashboard() {
  const { money, toast, go } = useApp();
  const [date, setDate] = useState(todayStr());
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [accountId, setAccountId] = useState(null);
  const [modal, setModal] = useState(null);

  useEffect(() => {
    let live = true;
    setError('');
    api('/personal/dashboard?date=' + date)
      .then((r) => live && setD(r))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [date, reload]);

  const again = () => setReload((n) => n + 1);
  const shift = (n) => {
    const x = new Date(date + 'T12:00:00');
    x.setDate(x.getDate() + n);
    const s = x.toLocaleDateString('en-CA');
    setDate(s > todayStr() ? todayStr() : s);
  };

  if (!d)
    return error ? (
      <div className="dashboard dashboard-load-error" role="alert">
        <h2>Dashboard couldn't load</h2>
        <p>{error}</p>
        <button className="primary" onClick={again}>
          Try again
        </button>
      </div>
    ) : (
      <p className="hint" role="status">
        Loading…
      </p>
    );

  const isToday = d.date === todayStr();
  const dayLabel = isToday ? 'Today' : fmtDay(d.date);
  const onDay = isToday ? 'today' : `on ${fmtDay(d.date)}`;
  const monthName = new Date(d.date + 'T12:00:00').toLocaleDateString('en-GB', { month: 'long' });
  const account = d.accounts.find((a) => a.id === accountId) || d.accounts[0];
  const real = d.accounts.filter((a) => a.id !== 'other'); // where money can be added or moved
  const balance = d.accounts.reduce((t, a) => t + a.closing, 0);
  const worth = balance + d.credits.balance - d.loans.balance;
  const options = real.map((a) => [a.id, `${a.label} (${money(a.closing)})`]);
  const picked = account.id === 'other' ? real[0] : account;

  const save = (kind, done) => async (v) => {
    await api('/personal/moves', { method: 'POST', body: { ...v, kind } });
    toast(done);
    again();
  };
  const addIncome = () =>
    setModal({
      title: 'Add money in',
      intro:
        'Money you received: salary, rent, a gift… Loans, credits and expenses are recorded on their own pages and counted here automatically.',
      fields: [
        { name: 'account', label: 'Received through', type: 'select', options },
        { name: 'category', label: 'From', type: 'select', options: d.income_categories.map((c) => [c, c]) },
        { name: 'amount', label: 'Amount', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'day', label: 'Day', type: 'date', required: true },
        { name: 'note', label: 'Note (optional)', full: true },
      ],
      initial: { account: picked.id, day: d.date },
      onSave: save('income', 'Money in saved'),
    });
  const moveMoney = () => {
    // a negative payment method is the one that needs the money; take it from the fullest other one
    const to = picked.closing < 0 ? picked : real.find((a) => a.id !== picked.id);
    const from = real.filter((a) => a.id !== to.id).sort((a, b) => b.closing - a.closing)[0];
    setModal({
      title: 'Move money',
      intro: 'Money moved between your own payment methods. It does not count as income or spending.',
      fields: [
        { name: 'account', label: 'From', type: 'select', options },
        { name: 'to_account', label: 'To', type: 'select', options },
        { name: 'amount', label: 'Amount', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'day', label: 'Day it moved', type: 'date', required: true },
        { name: 'note', label: 'Note (optional)', full: true },
      ],
      initial: { account: from.id, to_account: to.id, day: d.date },
      submitLabel: 'Move money',
      onSave: save('transfer', 'Money moved'),
    });
  };
  const setStart = () =>
    setModal({
      title: 'Starting balances',
      intro:
        'What each payment method held at the beginning of the start day. Balances are worked out from that day; anything recorded before it is not counted in them.',
      fields: [
        { name: 'date', label: 'Start day', type: 'date', required: true, full: true },
        ...real.map((a) => ({ name: a.id, label: a.label, type: 'number', step: '0.01', min: 0 })),
      ],
      initial: {
        date: d.start.date || todayStr(),
        ...Object.fromEntries(Object.entries(d.start.accounts).map(([k, v]) => [k, v || ''])),
      },
      onSave: async (v) => {
        await api('/personal/start', { method: 'PUT', body: v });
        toast('Starting balances saved');
        again();
      },
    });
  async function removeMove(r) {
    if (!(await askConfirm(`Delete “${r.label}” (${money(r.in || r.out)})?`))) return;
    try {
      await api('/personal/moves/' + r.move_id, { method: 'DELETE' });
      again();
    } catch (e) {
      toast(e.message);
    }
  }

  return (
    <div className="dashboard">
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      <div className="report-controls">
        <div className="period-nav">
          <button className="ghost" onClick={() => shift(-1)} aria-label="Previous day">
            <ChevronLeft />
          </button>
          <span className="dashboard-date">{date === todayStr() ? 'Today' : fmtDay(date)}</span>
          <button className="ghost" onClick={() => shift(1)} disabled={date === todayStr()} aria-label="Next day">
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
        {date !== todayStr() && <button onClick={() => setDate(todayStr())}>Today</button>}
      </div>
      {error && (
        <div className="dashboard-refresh is-error" role="alert">
          <span>Couldn’t refresh: {error}</span>
          <button type="button" className="link-btn" onClick={again}>
            Try again
          </button>
        </div>
      )}

      <section className="dashboard-account-breakdown" aria-labelledby="p-accounts-title">
        <div className="dashboard-account-heading" style={{ flexWrap: 'wrap' }}>
          <h2 id="p-accounts-title">Balances by payment method</h2>
          <span>{dayLabel}</span>
          <div className="actions">
            <button type="button" className="small primary" onClick={addIncome}>
              <Plus /> Add money in
            </button>
            <button type="button" className="small" onClick={moveMoney}>
              <ArrowLeftRight /> Move money
            </button>
            <button type="button" className="small" onClick={setStart}>
              <Scale /> Starting balances
            </button>
          </div>
        </div>
        <div className="dashboard-account-tabs many" role="tablist" aria-label="Payment method">
          {d.accounts.map((a) => (
            <button
              key={a.id}
              id={`p-account-${a.id}`}
              type="button"
              role="tab"
              aria-selected={a.id === account.id}
              aria-controls="p-account-panel"
              className={a.id === account.id ? 'on' : ''}
              onClick={() => setAccountId(a.id)}
            >
              <span>{a.label}</span>
              <strong className={a.closing < 0 ? 'neg' : ''}>{money(a.closing)}</strong>
            </button>
          ))}
        </div>
        <div
          id="p-account-panel"
          className="dashboard-account-panel"
          role="tabpanel"
          aria-labelledby={`p-account-${account.id}`}
        >
          <dl>
            <div>
              <dt>Opening balance</dt>
              <dd className={account.opening < 0 ? 'neg' : ''}>{money(account.opening)}</dd>
            </div>
            <div>
              <dt>Received {onDay}</dt>
              <dd>{money(account.received)}</dd>
            </div>
            <div>
              <dt>Paid out {onDay}</dt>
              <dd>{money(account.spent)}</dd>
            </div>
            <div className="current">
              <dt>Closing balance</dt>
              <dd className={account.closing < 0 ? 'neg' : ''}>{money(account.closing)}</dd>
            </div>
          </dl>
          <p>
            {d.started
              ? `Balances count from ${fmtDay(d.start_date)}. Money moved between your own payment methods is not in received or paid out.`
              : `Your balances start on ${fmtDay(d.start_date)}. Pick that day or later, or change it in Starting balances.`}
            {account.id === 'other' &&
              ' These records have no payment method, or an old one such as BK Transfer: edit them to pick one of yours.'}
          </p>
          <AccountTransactions
            key={account.id}
            path="/personal/account"
            account={account}
            date={d.date}
            dayLabel={dayLabel}
            version={d}
            onRemove={removeMove}
          />
        </div>
      </section>

      <div className="grid kpis">
        <Card icon={Wallet} tone="t-green" label="Total balance" value={money(balance)} bad={balance < 0}>
          In all your payment methods {onDay}
        </Card>
        <Card
          icon={TrendingUp}
          tone="t-green"
          label={`Income in ${monthName}`}
          value={money(d.month.income)}
          spark={<Spark data={d.timeline} dataKey="income" color={COLORS.ok} type="bars" />}
        >
          {dayLabel} <b>{money(d.day.income)}</b>
        </Card>
        <Card
          icon={Receipt}
          tone="t-red"
          label={`Expenses in ${monthName}`}
          value={money(d.month.expenses)}
          spark={<Spark data={d.timeline} dataKey="expenses" color={COLORS.bad} type="bars" />}
        >
          {dayLabel} <b>{money(d.day.expenses)}</b>
        </Card>
        <Card
          icon={PiggyBank}
          tone="t-forest"
          label={d.month.saved < 0 ? `Overspent in ${monthName}` : `Saved in ${monthName}`}
          value={money(Math.abs(d.month.saved))}
          bad={d.month.saved < 0}
          spark={<Spark data={d.timeline} dataKey="saved" color={COLORS.blue} />}
        >
          Income − expenses
        </Card>
        <Card icon={HandCoins} tone="t-amber" label="I owe (loans)" value={money(d.loans.balance)}>
          {d.loans.count} open · <b style={{ color: COLORS.bad }}>{d.loans.overdue} overdue</b>
        </Card>
        <Card icon={Users} tone="t-teal" label="Owed to me (credits)" value={money(d.credits.balance)}>
          {d.credits.count} open · <b style={{ color: COLORS.bad }}>{d.credits.overdue} overdue</b>
        </Card>
        <Card icon={Scale} tone="t-slate" label="What I'm worth" value={money(worth)} bad={worth < 0}>
          Total balance + owed to me − I owe
        </Card>
      </div>

      <div className="grid row-main">
        <div className="card">
          <div className="chart-head">
            <h3>Income and expenses · {d.year}</h3>
          </div>
          <FlowChart
            data={d.timeline}
            format={money}
            series={[
              { key: 'income', label: 'Income', color: COLORS.blue },
              { key: 'expenses', label: 'Expenses', color: COLORS.orange },
            ]}
          />
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Spending in {monthName}</h3>
            <button className="small" onClick={() => go('p-expenses')}>
              View expenses
            </button>
          </div>
          <Donut
            data={d.expensesByCategory.map((e, i) => ({
              name: e.category,
              value: e.amount,
              color: DONUT_COLORS[i % DONUT_COLORS.length],
            }))}
            centerValue={money(d.month.expenses)}
            centerLabel="Expenses"
            format={money}
          />
        </div>
      </div>

      <div className="grid row-3">
        <div className="card">
          <div className="card-title">
            <h3>Plan for {isToday ? 'today' : fmtDay(d.date)}</h3>
            <button className="small" onClick={() => go('calendar')}>
              Open calendar
            </button>
          </div>
          {d.plans.length === 0 && <p className="hint">Nothing planned for this day.</p>}
          <ul className="list">
            {d.plans.map((p) => (
              <li key={p.id}>
                <span className="grow">
                  <b>{p.title}</b>
                  <small>{[p.time, p.note].filter(Boolean).join(' · ')}</small>
                </span>
                {p.done ? (
                  <span className="badge paid">
                    <Check style={{ width: 12, height: 12 }} /> Done
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <div className="card-title">
            <h3>Loans and credits to settle</h3>
          </div>
          {d.due.length === 0 && <p className="hint">No open personal loans or credits.</p>}
          <ul className="list">
            {d.due.map((x) => {
              const open = () => go(x.kind === 'loan' ? 'p-loans' : 'p-credits', { q: x.person });
              return (
                <li
                  key={x.id}
                  className="dashboard-clickable"
                  role="button"
                  tabIndex={0}
                  onClick={open}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open();
                    }
                  }}
                >
                  <span className={`ico ${x.kind === 'loan' ? 'loans' : 'credits'}`}>
                    {x.kind === 'loan' ? <HandCoins /> : <Wallet />}
                  </span>
                  <span className="grow">
                    <b>
                      {x.kind === 'loan' ? 'Pay' : 'Collect from'} {x.person}
                    </b>
                    <small>
                      {x.due_date} · {dueText(x)}
                    </small>
                  </span>
                  <span className="amt">{money(x.balance)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <RecentlyDeleted personal key={'deleted' + reload} onRestored={again} />
    </div>
  );
}
