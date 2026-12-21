import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Calculator, Trash2 } from 'lucide-react';
import { api, useApp } from '../lib.js';
import { Empty, FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';
import { Calc, cashParts } from './calc.jsx';

const fmtDay = (d) =>
  d ? new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

/*
 * Dashboard › Cash book: all money in and out on the picked day (all money is cash).
 * Opening = the day before's closing; closing = opening + money in − money out.
 * The admin records money the owner adds or takes; the evening count shows cash over or short.
 */

export default function CashBook({ date }) {
  const { money, toast } = useApp();
  const [c, setC] = useState(null);
  const [modal, setModal] = useState(null);

  const load = useCallback(
    () =>
      api('/cashbook?date=' + date)
        .then(setC)
        .catch((e) => toast(e.message)),
    [date, toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!c) return <div className="card">Loading…</div>;
  const a = c.accounts[0]; // cash

  function addMove(kind) {
    setModal({
      title: kind === 'owner_in' ? 'Owner adds money' : 'Owner takes money',
      intro:
        kind === 'owner_out'
          ? 'Cash taken out of the business for personal use. It is not a shop expense.'
          : 'Cash the owner puts into the business.',
      fields: [
        { name: 'amount', label: 'Amount', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'note', label: 'Note (optional)' },
      ],
      initial: {},
      onSave: async (v) => {
        const r = await api('/cashbook/moves', {
          method: 'POST',
          body: { ...v, kind, account: 'cash', day: date },
        });
        setC((old) => ({ ...old, ...r }));
        toast('Saved');
      },
    });
  }

  function count() {
    setModal({
      title: 'Count the cash',
      intro: `Expected closing: ${money(a.closing)}. Count the cash in the drawer and type the real amount. Leave empty to remove the count.`,
      fields: [
        { name: 'counted', label: 'Cash counted', type: 'number', step: '0.01', min: 0 },
        { name: 'note', label: 'Note (optional)' },
      ],
      initial: { counted: a.counted ?? '', note: a.count_note || '' },
      submitLabel: 'Save count',
      onSave: async (v) => {
        const r = await api('/cashbook/count', {
          method: 'PUT',
          body: { ...v, account: 'cash', day: date },
        });
        setC((old) => ({ ...old, ...r }));
        toast('Count saved');
      },
    });
  }

  async function removeMove(r) {
    if (!(await askConfirm(`Remove "${r.label}" (${money(r.in || r.out)})?`))) return;
    const res = await api('/cashbook/moves/' + r.move_id, { method: 'DELETE' }).catch((e) =>
      toast(e.message),
    );
    if (res) setC((old) => ({ ...old, ...res }));
  }

  return (
    <>
      {!c.started && (
        <div className="card" style={{ marginBottom: 16 }}>
          <p className="hint" style={{ margin: 0 }}>
            The cash book starts on <b>{c.start_date}</b> (Settings › Starting cash). Pick that day
            or later.
          </p>
        </div>
      )}

      <div className="grid kpis">
        <div className="card kpi">
          <div className="top">
            <span className="label">Opening</span>
          </div>
          <div className="value" style={{ color: a.opening < 0 ? '#ef4444' : undefined }}>
            {money(a.opening)}
          </div>
          <div className="note">
            {c.is_start_day ? 'Starting cash (Settings)' : `Closing of ${fmtDay(c.prev_day)}`}
          </div>
          {c.started && (
            <Calc
              money={money}
              parts={
                c.is_start_day || (!c.before.in && !c.before.out)
                  ? [{ label: 'Starting cash', value: c.before.start }]
                  : [
                      { label: 'Starting cash', value: c.before.start },
                      { label: `in since ${fmtDay(c.before.from)}`, value: c.before.in },
                      { label: `out up to ${fmtDay(c.prev_day)}`, value: c.before.out, sign: '−' },
                    ]
              }
              total={a.opening}
            />
          )}
        </div>
        <div className="card kpi">
          <div className="top">
            <span className="label">Money in</span>
          </div>
          <div className="value cash-in">+{money(a.in)}</div>
          <div className="note">Sales, credit payments, money borrowed, owner adds</div>
          <Calc money={money} parts={cashParts(c.by_kind, 'in')} total={a.in} />
        </div>
        <div className="card kpi">
          <div className="top">
            <span className="label">Money out</span>
          </div>
          <div className="value cash-out">−{money(a.out)}</div>
          <div className="note">Expenses, stock bought, loan repaid, money lent, owner takes</div>
          <Calc money={money} parts={cashParts(c.by_kind, 'out')} total={a.out} />
        </div>
        <div className="card kpi">
          <div className="top">
            <span className="label">Closing (expected)</span>
          </div>
          <div className="value" style={{ color: a.closing < 0 ? '#ef4444' : undefined }}>
            {money(a.closing)}
          </div>
          <div className="note">
            {a.counted === null ? (
              'Not counted yet'
            ) : (
              <>
                Counted <b>{money(a.counted)}</b> ·{' '}
                <b className={`cash-diff ${a.difference === 0 ? 'ok' : a.difference > 0 ? 'over' : 'short'}`}>
                  {a.difference === 0
                    ? 'matches'
                    : a.difference > 0
                      ? `over by ${money(a.difference)}`
                      : `short by ${money(-a.difference)}`}
                </b>
              </>
            )}
          </div>
          <Calc
            money={money}
            parts={[
              { label: 'Opening', value: a.opening },
              { label: 'in', value: a.in },
              { label: 'out', value: a.out, sign: '−' },
            ]}
            total={a.closing}
          />
          {a.counted !== null && (
            <Calc
              money={money}
              parts={[
                { label: 'Counted', value: a.counted },
                { label: 'expected', value: a.closing, sign: '−' },
              ]}
              total={a.difference}
            />
          )}
          {c.started && c.can_count && (
            <button className="small" onClick={count} style={{ marginTop: 8, alignSelf: 'flex-start' }}>
              <Calculator /> {a.counted === null ? 'Count the cash' : 'Change count'}
            </button>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title">
          <div>
            <h3>Money in and out</h3>
            <p className="hint" style={{ margin: 0 }}>
              Everything that changed the cash on this day.
            </p>
          </div>
          {c.can_edit && c.started && (
            <div className="cash-actions">
              <button className="small" onClick={() => addMove('owner_in')}>
                <ArrowDownLeft /> Owner adds money
              </button>
              <button className="small" onClick={() => addMove('owner_out')}>
                <ArrowUpRight /> Owner takes money
              </button>
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>What</th>
                <th className="num">In</th>
                <th className="num">Out</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {c.rows.length === 0 && <Empty cols={5}>No money in or out on this day.</Empty>}
              {c.rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.time || '—'}</td>
                  <td>{r.label}</td>
                  <td className="num cash-in">{r.in ? money(r.in) : ''}</td>
                  <td className="num cash-out">{r.out ? money(r.out) : ''}</td>
                  <td>
                    {c.can_edit && r.move_id ? (
                      <button className="small danger" onClick={() => removeMove(r)} title="Remove">
                        <Trash2 />
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
            {c.rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>
                    <b>Day total</b>
                  </td>
                  <td className="num cash-in">
                    <b>{money(a.in)}</b>
                  </td>
                  <td className="num cash-out">
                    <b>{money(a.out)}</b>
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </>
  );
}
