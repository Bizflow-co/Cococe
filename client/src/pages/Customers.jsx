import { useCallback, useEffect, useState } from 'react';
import { Search, Plus, Pencil, Trash2 } from 'lucide-react';
import { api, canEdit, useApp, canDelete } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const FIELDS = [
  { name: 'name', label: 'Full name', required: true, full: true },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'address', label: 'Address', full: true },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];

export default function Customers({ intent }) {
  const { me, money, toast } = useApp();
  const edit = canEdit(me, 'customers');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [detail, setDetail] = useState(null);

  const load = useCallback(
    () =>
      api('/customers')
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title: 'Add customer',
        fields: FIELDS,
        onSave: async (d) => {
          await api('/customers', { method: 'POST', body: d });
          toast('Customer added');
          load();
        },
      }),
    [toast, load],
  );

  useEffect(() => {
    if (!intent) return;
    if (intent.q) setQ(intent.q);
    if (intent.action === 'add' && edit) openAdd();
  }, [intent, edit, openAdd]);

  const shown = rows.filter(
    (c) =>
      !q ||
      [c.name, c.phone, c.email].some((x) => (x || '').toLowerCase().includes(q.toLowerCase())),
  );

  async function remove(c) {
    if (!await askConfirm(`Delete ${c.name}? Their past sales are kept.`)) return;
    await api('/customers/' + c.id, { method: 'DELETE' });
    toast('Deleted');
    load();
  }

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search name, phone or email…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add customer
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Customer</th>
              <th>Phone</th>
              <th className="num">Purchases</th>
              <th className="num">Total spent</th>
              <th>Last purchase</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={6}>
                No customers yet. Customers are also saved automatically when you make a sale with a
                name.
              </Empty>
            )}
            {shown.map((c) => (
              <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => setDetail(c.id)}>
                <td>
                  <b>{c.name}</b>
                  <span className="sub">{c.email}</span>
                </td>
                <td>{c.phone}</td>
                <td className="num">{c.sales_count}</td>
                <td className="num">{money(c.total_spent)}</td>
                <td>{c.last_purchase?.slice(0, 10) || '—'}</td>
                <td className="actions" onClick={(e) => e.stopPropagation()}>
                  {edit && (
                    <>
                      <button
                        className="small"
                        title="Edit"
                        onClick={() =>
                          setModal({
                            title: 'Edit ' + c.name,
                            fields: FIELDS,
                            initial: c,
                            onSave: async (d) => {
                              await api('/customers/' + c.id, { method: 'PUT', body: d });
                              toast('Saved');
                              load();
                            },
                          })
                        }
                      >
                        <Pencil />
                      </button>
                      {canDelete(me) && (
                        <button className="small danger" title="Delete" onClick={() => remove(c)}>
                          <Trash2 />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {detail && <CustomerDetail id={detail} onClose={() => setDetail(null)} />}
    </section>
  );
}

function CustomerDetail({ id, onClose }) {
  const { money } = useApp();
  const [c, setC] = useState(null);
  useEffect(() => {
    api('/customers/' + id)
      .then(setC)
      .catch(() => onClose());
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!c) return null;
  const today = new Date().toLocaleDateString('en-CA');
  return (
    <Modal wide title={c.name} onClose={onClose}>
      <p className="hint">
        {[c.phone, c.email, c.address].filter(Boolean).join(' · ') || 'No contact details'}
      </p>
      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">Purchases</div>
          <div className="value">{c.sales.filter((s) => !s.voided).length}</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Total spent</div>
          <div className="value">
            {money(c.sales.filter((s) => !s.voided).reduce((t, s) => t + s.total, 0))}
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Owes you</div>
          <div className="value" style={{ color: c.owed > 0 ? '#dc2626' : undefined }}>
            {money(c.owed)}
          </div>
        </div>
      </div>
      <h3 className="section-title">Purchases</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Receipt</th>
              <th>Date</th>
              <th className="num">Total</th>
              <th className="num">Paid</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {c.sales.length === 0 && <Empty cols={5}>No purchases yet.</Empty>}
            {c.sales.map((s) => (
              <tr key={s.id}>
                <td>{s.receipt_no}</td>
                <td>{s.created_at}</td>
                <td className="num">{money(s.total)}</td>
                <td className="num">{money(s.paid)}</td>
                <td>
                  <Badge status={s.voided ? 'voided' : s.paid < s.total ? 'credit' : 'paid'} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.warranties.length > 0 && (
        <>
          <h3 className="section-title">Warranties</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Serial</th>
                  <th>Receipt</th>
                  <th>Warranty until</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {c.warranties.map((w, i) => (
                  <tr key={i}>
                    <td>{w.name}</td>
                    <td>{w.serial || '—'}</td>
                    <td>{w.receipt_no}</td>
                    <td>{w.warranty_until}</td>
                    <td>
                      <Badge status={w.warranty_until >= today ? 'active_w' : 'expired'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row end">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
