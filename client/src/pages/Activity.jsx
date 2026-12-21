import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, isAdmin, todayStr, useApp } from '../lib.js';
import { Empty } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

const TABLE_NAMES = {
  stock: 'stock item',
  debts: 'credit / loan',
  payments: 'payment',
  sales: 'sale',
  sale_items: 'sale line',
  expenses: 'expense',
  purchases: 'purchase',
  purchase_items: 'purchase line',
  customers: 'customer',
  suppliers: 'supplier',
  users: 'staff account',
  repair_tickets: 'repair ticket',
  repair_parts: 'repair part',
  installations: 'installation',
  installments: 'installment plan',
  installment_schedule: 'installment',
  serials: 'serial number',
  stock_movements: 'stock history line',
  online_orders: 'online order',
  payroll: 'payroll entry',
  deposit_orders: 'order with deposit',
  deposit_payments: 'order payment',
};

function timeLeft(ms) {
  if (ms <= 0) return 'expired';
  const h = Math.floor(ms / 3600000);
  return h >= 1 ? `${h} h left` : `${Math.max(1, Math.round(ms / 60000))} min left`;
}

/**
 * Admin only: what was deleted or voided in the last 72 hours, with a Restore button.
 * Personal records are listed on the personal dashboard only (`personal`), business ones here.
 */
export function RecentlyDeleted({ onRestored, personal = false }) {
  const { toast } = useApp();
  const [rows, setRows] = useState(null);
  const load = useCallback(
    () =>
      api('/trash' + (personal ? '?scope=personal' : ''))
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast, personal],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function restore(t) {
    if (!(await askConfirm(`Restore "${t.action}"${t.details ? ` (${t.details})` : ''}?`))) return;
    try {
      await api(`/trash/${t.id}/restore`, { method: 'POST' });
      toast('Restored');
      load();
      onRestored();
    } catch (e) {
      toast(e.message);
    }
  }

  if (!rows || (personal && !rows.length)) return null;
  return (
    <>
      <h2>Recently deleted</h2>
      <p className="hint">
        {personal ? 'Personal records you delete' : 'Anything deleted, and every voided sale,'} can be restored here for 72 hours. After that it is
        gone for good.
      </p>
      <div className="table-wrap" style={{ marginBottom: 24 }}>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What</th>
              <th>Removed</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <Empty cols={5}>Nothing deleted in the last 72 hours.</Empty>}
            {rows.map((t) => (
              <tr key={t.id}>
                <td>{t.at}</td>
                <td>{t.user_name}</td>
                <td>
                  <b>{t.action}</b>
                  {t.details && <span className="sub">{t.details}</span>}
                </td>
                <td>
                  {Object.entries(t.removed)
                    .map(([k, n]) => `${n} ${TABLE_NAMES[k] || k.replace(/_/g, ' ')}`)
                    .join(', ') || '—'}
                </td>
                <td className="actions">
                  {t.restored_at ? (
                    <span className="sub">
                      Restored by {t.restored_by}
                      <br />
                      {t.restored_at}
                    </span>
                  ) : (
                    <>
                      <span className="sub">{timeLeft(t.expires_at - Date.now())}</span>
                      <button className="small primary" onClick={() => restore(t)}>
                        Restore
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function Activity() {
  const { me, toast } = useApp();
  const admin = isAdmin(me);
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [before, setBefore] = useState('');

  const load = useCallback(
    () =>
      api('/activity')
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const shown = rows.filter(
    (a) => !q || `${a.user_name} ${a.action} ${a.details}`.toLowerCase().includes(q.toLowerCase()),
  );

  async function removeOne(a) {
    if (!(await askConfirm(`Delete this entry? "${a.action}${a.details ? ' · ' + a.details : ''}"`))) return;
    try {
      await api('/activity/' + a.id, { method: 'DELETE' });
      setRows((list) => list.filter((x) => x.id !== a.id));
      toast('Entry deleted');
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function clearLog() {
    const what = before ? `every entry before ${before}` : 'the whole activity log';
    if (!(await askConfirm(`Delete ${what}? This can't be undone.`))) return;
    try {
      const r = await api('/activity' + (before ? '?before=' + before : ''), { method: 'DELETE' });
      toast(`${r.deleted} entr${r.deleted === 1 ? 'y' : 'ies'} deleted`);
      load();
    } catch (e) {
      showAlert(e.message);
    }
  }

  return (
    <section>
      {isAdmin(me) && (
        <>
          <RecentlyDeleted onRestored={load} />
          <h2>All activity</h2>
        </>
      )}
      <p className="hint">The latest 200 actions: who did what, and when.</p>
      <div className="toolbar">
        <input
          type="search"
          placeholder="Filter by person or action…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {admin && (
          <>
            <label className="hint" style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
              Before
              <input
                type="date"
                value={before}
                max={todayStr()}
                onChange={(e) => setBefore(e.target.value)}
                title="Leave empty to clear everything"
              />
            </label>
            <button className="danger" onClick={clearLog}>
              <Trash2 /> {before ? 'Clear older entries' : 'Clear log'}
            </button>
          </>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Details</th>
              {admin && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <Empty cols={admin ? 5 : 4}>No activity yet.</Empty>}
            {shown.map((a) => (
              <tr key={a.id}>
                <td>{a.at}</td>
                <td>{a.user_name}</td>
                <td>{a.action}</td>
                <td>{a.details}</td>
                {admin && (
                  <td className="actions">
                    <button className="small danger" title="Delete entry" onClick={() => removeOne(a)}>
                      <Trash2 />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
