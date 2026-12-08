import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, isAdmin, todayStr, useApp } from '../lib.js';
import { Empty } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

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
