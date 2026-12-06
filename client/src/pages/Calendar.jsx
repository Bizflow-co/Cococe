import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Check,
  Trash2,
  Plus,
  HandCoins,
  Wallet,
  Pencil,
} from 'lucide-react';
import { api, todayStr, useApp } from '../lib.js';
import { FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const TAGS = [
  ['personal', 'Personal'],
  ['business', 'Business'],
  ['loan', 'Loan'],
  ['credit', 'Credit'],
  ['routine', 'Routine'],
];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const toStr = (d) => d.toLocaleDateString('en-CA');
const parse = (s) => new Date(s + 'T12:00:00');
const addDays = (s, n) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return toStr(d);
};
const mondayOf = (s) => {
  const d = parse(s);
  return addDays(s, -((d.getDay() + 6) % 7));
};
const longDate = (s) =>
  parse(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/** Personal › Calendar: the admin's daily plan plus personal loan/credit due dates. */
export default function Calendar({ intent }) {
  const { money, toast } = useApp();
  const today = todayStr();
  const [day, setDay] = useState(today);
  const [plans, setPlans] = useState([]);
  const [debts, setDebts] = useState([]);
  const [form, setForm] = useState({ title: '', time: '', tag: 'personal', note: '' });
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const titleRef = useRef();

  const weekStart = mondayOf(day);
  const weekEnd = addDays(weekStart, 6);
  const week = useMemo(
    () => DOW.map((dow, i) => ({ dow, date: addDays(weekStart, i) })),
    [weekStart],
  );

  const load = useCallback(() => {
    api(`/personal/plans?from=${weekStart}&to=${weekEnd}`)
      .then(setPlans)
      .catch((e) => toast(e.message));
  }, [weekStart, weekEnd, toast]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    Promise.all([api('/personal/loans'), api('/personal/credits')])
      .then(([l, c]) => setDebts([...l, ...c].filter((d) => d.status !== 'paid')))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (intent?.action === 'add') titleRef.current?.focus();
  }, [intent]);

  const dayPlans = plans.filter((p) => p.day === day);
  const todays = plans.filter((p) => p.day === today);
  const doneToday = todays.filter((p) => p.done).length;
  const dueByDay = (d) => debts.filter((x) => x.due_date === d);
  const dueList = debts
    .filter((d) => d.due_date <= weekEnd)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function add(e) {
    e.preventDefault();
    setError('');
    try {
      const p = await api('/personal/plans', { method: 'POST', body: { ...form, day } });
      setPlans((list) => [...list, p]);
      setForm((f) => ({ ...f, title: '', note: '' }));
      titleRef.current?.focus();
    } catch (err) {
      setError(err.message);
    }
  }
  async function toggle(p) {
    setPlans((list) => list.map((x) => (x.id === p.id ? { ...x, done: x.done ? 0 : 1 } : x)));
    try {
      await api('/personal/plans/' + p.id, { method: 'PUT', body: { done: !p.done } });
    } catch (err) {
      toast(err.message);
      load();
    }
  }
  async function remove(p) {
    if (!await askConfirm(`Delete “${p.title}”?`)) return;
    try {
      await api('/personal/plans/' + p.id, { method: 'DELETE' });
      setPlans((l) => l.filter((x) => x.id !== p.id));
    } catch (err) {
      toast(err.message);
    }
  }

  const sorted = [...dayPlans].sort(
    (a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.id - b.id,
  );
  const pct = todays.length ? Math.round((doneToday / todays.length) * 100) : 0;

  return (
    <section className="cal">
      {editing && (
        <FormModal
          title="Edit plan"
          fields={[
            { name: 'title', label: 'Title', required: true, full: true },
            { name: 'day', label: 'Day', type: 'date', required: true },
            { name: 'time', label: 'Time', type: 'time' },
            { name: 'tag', label: 'Type', type: 'select', options: TAGS },
            { name: 'note', label: 'Note', type: 'textarea', full: true },
          ]}
          initial={editing}
          onClose={() => setEditing(null)}
          onSave={async (d) => {
            const after = await api('/personal/plans/' + editing.id, { method: 'PUT', body: d });
            setPlans((list) => list.map((x) => (x.id === after.id ? after : x)));
            toast('Saved');
          }}
        />
      )}
      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">Today's plan</div>
          <div className="value">
            {doneToday} of {todays.length} done
          </div>
          <div className="progress">
            <span style={{ width: pct + '%' }} />
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">I owe (personal loans)</div>
          <div className="value">
            {money(debts.filter((d) => d.kind === 'loan').reduce((t, d) => t + d.balance, 0))}
          </div>
          <div className="note">
            {debts.filter((d) => d.kind === 'loan' && d.due_date <= weekEnd).length} due by{' '}
            {parse(weekEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Owed to me (personal credits)</div>
          <div className="value">
            {money(debts.filter((d) => d.kind === 'credit').reduce((t, d) => t + d.balance, 0))}
          </div>
          <div className="note">
            {debts.filter((d) => d.kind === 'credit' && d.due_date <= weekEnd).length} expected by{' '}
            {parse(weekEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
          </div>
        </div>
      </div>

      <div className="cal-layout">
        <div className="card cal-main">
          <div className="card-title">
            <h3>
              {parse(weekStart).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
            </h3>
            <div className="row" style={{ marginTop: 0 }}>
              <button
                className="small"
                onClick={() => setDay(addDays(day, -7))}
                aria-label="Previous week"
              >
                <ChevronLeft />
              </button>
              <button className="small" onClick={() => setDay(today)} disabled={day === today}>
                Today
              </button>
              <button
                className="small"
                onClick={() => setDay(addDays(day, 7))}
                aria-label="Next week"
              >
                <ChevronRight />
              </button>
            </div>
          </div>

          <div className="week-strip" role="group" aria-label="Pick a day">
            {week.map((w) => {
              const has = plans.some((p) => p.day === w.date) || dueByDay(w.date).length > 0;
              return (
                <button
                  key={w.date}
                  aria-pressed={w.date === day}
                  className={`${w.date === day ? 'on' : ''} ${w.date === today ? 'today' : ''}`}
                  onClick={() => setDay(w.date)}
                >
                  <small>{w.dow}</small>
                  <b>{parse(w.date).getDate()}</b>
                  <i className={has ? 'dot' : ''} />
                </button>
              );
            })}
          </div>

          <h4 className="cal-day">
            {day === today ? 'Today · ' : ''}
            {longDate(day)}
          </h4>

          <form className="plan-form" onSubmit={add}>
            <input
              ref={titleRef}
              aria-label="What do you need to do?"
              placeholder="Add something to this day…"
              required
              value={form.title}
              onChange={set('title')}
            />
            <input
              type="time"
              aria-label="Time (optional)"
              value={form.time}
              onChange={set('time')}
            />
            <select aria-label="Type" value={form.tag} onChange={set('tag')}>
              {TAGS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <button className="primary">
              <Plus />
              Add
            </button>
          </form>
          <p className="error">{error}</p>

          {dueByDay(day).map((d) => (
            <div key={'d' + d.id} className={`plan due-${d.kind}`}>
              <span className="plan-time">Due</span>
              <div className="plan-card">
                <span className={`ico ${d.kind === 'loan' ? 'loans' : 'credits'}`}>
                  {d.kind === 'loan' ? <HandCoins /> : <Wallet />}
                </span>
                <div className="grow">
                  <b>{d.kind === 'loan' ? `Pay ${d.person}` : `Collect from ${d.person}`}</b>
                  <small>{money(d.balance)} remaining</small>
                </div>
                <span className={`plan-tag tag-${d.kind}`}>
                  {d.kind === 'loan' ? 'Loan' : 'Credit'}
                </span>
              </div>
            </div>
          ))}

          {sorted.length === 0 && dueByDay(day).length === 0 && (
            <p className="empty cal-empty">Nothing planned for this day yet.</p>
          )}
          <ul className="plan-list">
            {sorted.map((p) => (
              <li key={p.id} className={`plan ${p.done ? 'done' : ''}`}>
                <span className="plan-time">{p.time || '—'}</span>
                <div className="plan-card">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(p.done)}
                    aria-label={`Mark “${p.title}” done`}
                    className="plan-check"
                    onClick={() => toggle(p)}
                  >
                    {p.done ? <Check /> : null}
                  </button>
                  <div className="grow">
                    <b>{p.title}</b>
                    {p.note && <small>{p.note}</small>}
                  </div>
                  <span className={`plan-tag tag-${p.tag}`}>
                    {TAGS.find(([v]) => v === p.tag)?.[1] || p.tag}
                  </span>
                  <button
                    className="small ghost"
                    onClick={() => setEditing(p)}
                    aria-label={`Edit “${p.title}”`}
                    title="Edit"
                  >
                    <Pencil />
                  </button>
                  <button
                    className="small ghost danger"
                    title="Delete"
                    onClick={() => remove(p)}
                    aria-label={`Delete “${p.title}”`}
                  >
                    <Trash2 />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="card cal-side">
          <div className="card-title">
            <h3>Due this week</h3>
          </div>
          {dueList.length === 0 && (
            <p className="hint">No personal loans or credits due this week.</p>
          )}
          <ul className="list">
            {dueList.map((d) => (
              <li
                key={d.id}
                style={{ cursor: 'pointer' }}
                onClick={() => setDay(d.due_date < weekStart ? today : d.due_date)}
              >
                <span className={`ico ${d.kind === 'loan' ? 'loans' : 'credits'}`}>
                  {d.kind === 'loan' ? <HandCoins /> : <Wallet />}
                </span>
                <span className="grow">
                  <b>{d.person}</b>
                  <small>
                    {d.status === 'overdue'
                      ? `${-d.days_left} day(s) overdue`
                      : parse(d.due_date).toLocaleDateString('en-GB', {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                        })}
                  </small>
                </span>
                <span style={{ textAlign: 'right' }}>
                  <span className="amt">{money(d.balance)}</span>
                  <small
                    className={d.kind === 'loan' ? 'neg' : 'pos'}
                    style={{ display: 'block', fontSize: 12, fontWeight: 600 }}
                  >
                    {d.kind === 'loan' ? 'I pay' : 'I receive'}
                  </small>
                </span>
              </li>
            ))}
          </ul>
          <p className="hint" style={{ marginTop: 12, marginBottom: 0 }}>
            Due dates from your personal Loans and Credits show on the calendar automatically.
          </p>
        </div>
      </div>
    </section>
  );
}
