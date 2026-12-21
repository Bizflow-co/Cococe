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
/** Every day the month's page shows: whole weeks, Monday to Sunday. */
const monthDays = (month) => {
  const [y, m] = month.split('-').map(Number);
  const last = addDays(mondayOf(toStr(new Date(y, m, 0, 12))), 6);
  const days = [];
  for (let d = mondayOf(month + '-01'); d <= last; d = addDays(d, 1)) days.push(d);
  return days;
};
const monthOf = (d) => d.slice(0, 7);
const addMonths = (m, n) => monthOf(toStr(new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1, 12)));
const endOf = (m) => toStr(new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0, 12));
const monthLabel = (m) => parse(m + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const MAX_DOTS = 3;
const POP_WIDTH = 270;
const longDate = (s) =>
  parse(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/**
 * Personal › Calendar: two small months side by side with the admin's plans and personal loan/credit
 * due dates as dots. Pointing at a day (or pressing it) shows what has to be done that day.
 */
export default function Calendar({ intent }) {
  const { money, toast } = useApp();
  const today = todayStr();
  const [day, setDay] = useState(today);
  const [view, setView] = useState(monthOf(today)); // the first of the two months shown
  const [pop, setPop] = useState(null); // the day whose details are open: { day, pinned, style }
  const [plans, setPlans] = useState([]);
  const [debts, setDebts] = useState([]);
  const [form, setForm] = useState({ title: '', time: '', tag: 'personal', note: '' });
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const titleRef = useRef();
  const dayRef = useRef();
  const calRef = useRef();
  const popRef = useRef();
  const closing = useRef();

  const next = addMonths(view, 1);
  const months = useMemo(() => [view, next].map((m) => ({ month: m, cells: monthDays(m) })), [view, next]);
  const first = view + '-01';
  const last = endOf(next);
  const month = monthOf(day);
  const monthEnd = endOf(month);

  const load = useCallback(() => {
    let live = true;
    // today's plans are always needed (for "done today"), also while looking at other months
    const other = today < first || today > last ? api(`/personal/plans?from=${today}&to=${today}`) : [];
    Promise.all([api(`/personal/plans?from=${first}&to=${last}`), other])
      .then(([a, b]) => live && setPlans([...a, ...b]))
      .catch((e) => live && toast(e.message));
    return () => {
      live = false;
    };
  }, [first, last, today, toast]);
  useEffect(() => load(), [load]);
  useEffect(() => {
    Promise.all([api('/personal/loans'), api('/personal/credits')])
      .then(([l, c]) => setDebts([...l, ...c].filter((d) => d.status !== 'paid')))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (intent?.action === 'add') titleRef.current?.focus();
  }, [intent]);

  const popOpen = Boolean(pop);
  useEffect(() => {
    if (!popOpen) return;
    const away = (e) => {
      if (!popRef.current?.contains(e.target) && !e.target.closest?.('.month-grid button')) setPop(null);
    };
    const esc = (e) => e.key === 'Escape' && setPop(null);
    const close = () => setPop(null);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', close);
    };
  }, [popOpen]);
  useEffect(() => () => clearTimeout(closing.current), []);

  const dayPlans = plans.filter((p) => p.day === day);
  const todays = plans.filter((p) => p.day === today);
  const doneToday = todays.filter((p) => p.done).length;
  const dueByDay = (d) => debts.filter((x) => x.due_date === d);
  const dueList = debts
    .filter((d) => d.due_date <= monthEnd)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  /** Shows two months starting with `m`; the picked day moves along when it would be out of sight. */
  const showMonths = (m) => {
    const inView = (d) => [m, addMonths(m, 1)].includes(monthOf(d));
    setPop(null);
    setView(m);
    if (!inView(day)) setDay(inView(today) ? today : m + '-01');
  };
  const toDay = () => dayRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const pick = (d) => {
    setDay(d);
    if (![view, next].includes(monthOf(d))) setView(monthOf(d));
    toDay();
  };
  const goToday = () => {
    setPop(null);
    setDay(today);
    setView(monthOf(today));
  };
  const itemsOf = (d) => [
    ...dueByDay(d).map((x) => ({
      key: 'd' + x.id,
      tag: x.kind,
      text: `${x.kind === 'loan' ? 'Pay' : 'Collect from'} ${x.person}`,
      note: `${money(x.balance)} remaining`,
    })),
    ...plans
      .filter((p) => p.day === d)
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.id - b.id)
      .map((p) => ({ key: p.id, tag: p.tag, done: p.done, time: p.time, text: p.title, note: p.note })),
  ];

  /** Opens the details next to a day: below it, or above when there is no room below. */
  const openPop = (d, cell, pinned) => {
    clearTimeout(closing.current);
    const box = calRef.current.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    const width = Math.min(POP_WIDTH, box.width - 16);
    const left = Math.max(8, Math.min(c.left - box.left + c.width / 2 - width / 2, box.width - width - 8));
    const up = window.innerHeight - c.bottom < 260 && c.top > 260;
    const place = up ? { bottom: box.bottom - c.top + 4 } : { top: c.bottom - box.top + 4 };
    setPop({ day: d, pinned, style: { width, left, ...place } });
  };
  const closeSoon = () => {
    clearTimeout(closing.current);
    closing.current = setTimeout(() => setPop((p) => (p?.pinned ? p : null)), 180);
  };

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
      <div className="card cal-month" ref={calRef}>
        <div className="cal-bar">
          <div className="cal-legend">
            {TAGS.map(([v, l]) => (
              <span key={v}>
                <i className={`cal-dot tag-${v}`} />
                {l}
              </span>
            ))}
          </div>
          <div className="row" style={{ marginTop: 0 }}>
            <button className="small" onClick={() => showMonths(addMonths(view, -1))} aria-label="Previous month">
              <ChevronLeft />
            </button>
            <button className="small" onClick={goToday} disabled={day === today && view === monthOf(today)}>
              Today
            </button>
            <button className="small" onClick={() => showMonths(next)} aria-label="Next month">
              <ChevronRight />
            </button>
            <input
              type="month"
              value={view}
              onChange={(e) => e.target.value && showMonths(e.target.value)}
              aria-label="Go to month"
            />
          </div>
        </div>
        <div className="cal-months">
          {months.map(({ month: m, cells }) => (
            <div key={m}>
              <h3 aria-live="polite">{monthLabel(m)}</h3>
              <div className="month-head" aria-hidden="true">
                {DOW.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="month-grid" role="group" aria-label={`${monthLabel(m)}: pick a day`}>
                {cells.map((d) => {
                  if (monthOf(d) !== m) return <span key={d} />;
                  const items = itemsOf(d);
                  const dots = items.length > MAX_DOTS ? items.slice(0, MAX_DOTS - 1) : items;
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={d === day}
                      aria-current={d === today ? 'date' : undefined}
                      aria-label={`${longDate(d)}: ${items.map((i) => i.text).join(', ') || 'nothing planned'}`}
                      className={[
                        items.length ? 'has' : '',
                        d === today ? 'today' : '',
                        d === day ? 'on' : '',
                      ].join(' ')}
                      onPointerEnter={(e) => {
                        if (e.pointerType !== 'mouse') return;
                        if (pop?.pinned && pop.day === d) return;
                        if (items.length) openPop(d, e.currentTarget, false);
                      }}
                      onPointerLeave={closeSoon}
                      onClick={(e) => {
                        setDay(d);
                        openPop(d, e.currentTarget, true);
                      }}
                    >
                      <b>{parse(d).getDate()}</b>
                      <span className="cal-dots">
                        {dots.map((i) => (
                          <i key={i.key} className={`cal-dot tag-${i.tag} ${i.done ? 'done' : ''}`} />
                        ))}
                        {items.length > dots.length && <small>+{items.length - dots.length}</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {pop && (
          <div
            className="cal-pop"
            ref={popRef}
            style={pop.style}
            role="group"
            aria-label={`Details for ${longDate(pop.day)}`}
            onPointerEnter={() => clearTimeout(closing.current)}
            onPointerLeave={closeSoon}
          >
            <h4>
              {pop.day === today ? 'Today · ' : ''}
              {longDate(pop.day)}
            </h4>
            {itemsOf(pop.day).length === 0 && <p className="hint">Nothing to do on this day.</p>}
            <ul>
              {itemsOf(pop.day).map((i) => (
                <li key={i.key} className={i.done ? 'done' : ''}>
                  <i className={`cal-dot tag-${i.tag}`} />
                  <span>
                    <b>{i.text}</b>
                    <small>
                      {[i.time, TAGS.find(([v]) => v === i.tag)?.[1], i.done && 'Done'].filter(Boolean).join(' · ')}
                    </small>
                    {i.note && <small>{i.note}</small>}
                  </span>
                </li>
              ))}
            </ul>
            <button
              className="small"
              onClick={() => {
                setPop(null);
                pick(pop.day);
                titleRef.current?.focus({ preventScroll: true });
              }}
            >
              <Plus />
              Add or edit
            </button>
          </div>
        )}
      </div>

      <div className="grid kpis" style={{ marginTop: 16 }}>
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
            {debts.filter((d) => d.kind === 'loan' && d.due_date <= monthEnd).length} due by{' '}
            {parse(monthEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Owed to me (personal credits)</div>
          <div className="value">
            {money(debts.filter((d) => d.kind === 'credit').reduce((t, d) => t + d.balance, 0))}
          </div>
          <div className="note">
            {debts.filter((d) => d.kind === 'credit' && d.due_date <= monthEnd).length} expected by{' '}
            {parse(monthEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
          </div>
        </div>
      </div>

      <div className="cal-layout">
        <div className="card cal-main" ref={dayRef}>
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
            <h3>Due by the end of {parse(month + '-01').toLocaleDateString('en-GB', { month: 'long' })}</h3>
          </div>
          {dueList.length === 0 && (
            <p className="hint">No personal loans or credits due by then.</p>
          )}
          <ul className="list">
            {dueList.map((d) => (
              <li
                key={d.id}
                style={{ cursor: 'pointer' }}
                onClick={() => pick(d.due_date)}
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
