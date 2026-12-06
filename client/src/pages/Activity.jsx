import { useEffect, useState } from 'react';
import { api, useApp } from '../lib.js';
import { Empty } from '../components/ui.jsx';

export default function Activity() {
  const { toast } = useApp();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');

  useEffect(() => {
    api('/activity')
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [toast]);

  const shown = rows.filter(
    (a) => !q || `${a.user_name} ${a.action} ${a.details}`.toLowerCase().includes(q.toLowerCase()),
  );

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
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <Empty cols={4}>No activity yet.</Empty>}
            {shown.map((a) => (
              <tr key={a.id}>
                <td>{a.at}</td>
                <td>{a.user_name}</td>
                <td>{a.action}</td>
                <td>{a.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
