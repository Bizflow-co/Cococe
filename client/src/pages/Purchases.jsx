import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Search } from 'lucide-react';
import { api, canEdit, todayStr, useApp, canDelete } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

const SUPPLIER_FIELDS = [
  { name: 'name', label: 'Supplier name', required: true, full: true },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'address', label: 'Address', full: true },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];

export default function Purchases({ intent }) {
  const { me, money, toast, refresh } = useApp();
  const edit = canEdit(me, 'suppliers');
  const [tab, setTab] = useState('purchases');
  const [purchases, setPurchases] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [modal, setModal] = useState(null);
  const [viewing, setViewing] = useState(null);

  const load = useCallback(() => {
    api('/purchases')
      .then(setPurchases)
      .catch((e) => toast(e.message));
    api('/suppliers')
      .then(setSuppliers)
      .catch(() => {});
  }, [toast]);
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (intent?.action === 'add' && edit) setCreating(true);
    if (intent?.q) setQ(intent.q);
  }, [intent, edit]);

  async function removePurchase(p) {
    if (
      !await askConfirm(
        `Delete purchase ${p.ref_no}? Its quantities are taken back out of stock and any amount still owed to ${p.supplier_name} is removed.`,
      )
    )
      return;
    try {
      await api('/purchases/' + p.id, { method: 'DELETE' });
      toast('Purchase deleted');
      load();
      refresh();
    } catch (e) {
      showAlert(e.message);
    }
  }

  const match = (...xs) => !q || xs.some((x) => (x || '').toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <div className="toolbar">
        <div className="segmented">
          <button className={tab === 'purchases' ? 'on' : ''} onClick={() => setTab('purchases')}>
            Purchases
          </button>
          <button className={tab === 'suppliers' ? 'on' : ''} onClick={() => setTab('suppliers')}>
            Suppliers
          </button>
        </div>
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {edit && tab === 'purchases' && (
          <button className="primary" onClick={() => setCreating(true)}>
            <Plus />
            Record purchase
          </button>
        )}
        {edit && tab === 'suppliers' && (
          <button
            className="primary"
            onClick={() =>
              setModal({
                title: 'Add supplier',
                fields: SUPPLIER_FIELDS,
                onSave: async (d) => {
                  await api('/suppliers', { method: 'POST', body: d });
                  toast('Supplier added');
                  load();
                },
              })
            }
          >
            <Plus />
            Add supplier
          </button>
        )}
      </div>

      {tab === 'purchases' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ref</th>
                <th>Date</th>
                <th>Supplier</th>
                <th className="num">Items</th>
                <th className="num">Total</th>
                <th className="num">Paid</th>
                <th className="num">Still owed</th>
                <th>By</th>
                {edit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {purchases.filter((p) => match(p.ref_no, p.supplier_name)).length === 0 && (
                <Empty cols={edit ? 9 : 8}>No purchases recorded yet.</Empty>
              )}
              {purchases
                .filter((p) => match(p.ref_no, p.supplier_name))
                .map((p) => (
                  <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setViewing(p.id)}>
                    <td>
                      <b>{p.ref_no}</b>
                    </td>
                    <td>{p.purchase_date}</td>
                    <td>{p.supplier_name}</td>
                    <td className="num">{p.items_count}</td>
                    <td className="num">{money(p.total)}</td>
                    <td className="num">{money(p.paid)}</td>
                    <td className={`num ${p.balance > 0 ? 'neg' : ''}`}>{money(p.balance)}</td>
                    <td>{p.user_name}</td>
                    {edit && (
                      <td className="actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="small"
                          title="Edit"
                          onClick={() =>
                            setModal({
                              title: 'Edit purchase ' + p.ref_no,
                              intro:
                                'To change products or quantities, delete the purchase and record it again.',
                              fields: [
                                { name: 'ref_no', label: 'Reference' },
                                { name: 'purchase_date', label: 'Date', type: 'date', required: true },
                                { name: 'note', label: 'Note', type: 'textarea', full: true },
                              ],
                              initial: p,
                              onSave: async (d) => {
                                await api('/purchases/' + p.id, { method: 'PUT', body: d });
                                toast('Saved');
                                load();
                              },
                            })
                          }
                        >
                          <Pencil />
                        </button>
                        {canDelete(me) && (
                          <button
                            className="small danger"
                            title="Delete"
                            onClick={() => removePurchase(p)}
                          >
                            <Trash2 />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Phone</th>
                <th className="num">Purchases</th>
                <th className="num">Total bought</th>
                <th className="num">You owe</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {suppliers.filter((s) => match(s.name, s.phone)).length === 0 && (
                <Empty cols={6}>No suppliers yet.</Empty>
              )}
              {suppliers
                .filter((s) => match(s.name, s.phone))
                .map((s) => (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                      <span className="sub">{s.email}</span>
                    </td>
                    <td>{s.phone}</td>
                    <td className="num">{s.purchases_count}</td>
                    <td className="num">{money(s.total_bought)}</td>
                    <td className={`num ${s.owed > 0 ? 'neg' : ''}`}>{money(s.owed)}</td>
                    <td className="actions">
                      {edit && (
                        <>
                          <button
                            className="small"
                            title="Edit"
                            onClick={() =>
                              setModal({
                                title: 'Edit ' + s.name,
                                fields: SUPPLIER_FIELDS,
                                initial: s,
                                onSave: async (d) => {
                                  await api('/suppliers/' + s.id, { method: 'PUT', body: d });
                                  toast('Saved');
                                  load();
                                },
                              })
                            }
                          >
                            <Pencil />
                          </button>
                          {canDelete(me) && (
                            <button
                              className="small danger"
                              title="Delete"
                              onClick={async () => {
                                if (!await askConfirm(`Delete supplier ${s.name}? Purchase history is kept.`))
                                  return;
                                await api('/suppliers/' + s.id, { method: 'DELETE' });
                                load();
                              }}
                            >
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
      )}

      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {creating && (
        <NewPurchase
          suppliers={suppliers}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            toast('Purchase recorded. Stock updated.');
            load();
            refresh();
          }}
        />
      )}
      {viewing && <PurchaseDetail id={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function NewPurchase({ suppliers, onClose, onSaved }) {
  const { money, feature } = useApp();
  const [catalog, setCatalog] = useState([]);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ? String(suppliers[0].id) : 'new');
  const [supplierName, setSupplierName] = useState('');
  const [lines, setLines] = useState([{ item_id: '', qty: 1, unit_cost: '', serials: '' }]);
  const [form, setForm] = useState({
    purchase_date: todayStr(),
    ref_no: '',
    paid: '',
    due_date: '',
    note: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/catalog')
      .then(setCatalog)
      .catch(() => {});
  }, []);
  const item = (id) => catalog.find((c) => String(c.id) === String(id));
  const tracks = (id) => feature('serials') && item(id)?.track_serials;
  const qtyOf = (l) =>
    tracks(l.item_id)
      ? l.serials
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean).length
      : Number(l.qty) || 0;
  const total = lines.reduce((t, l) => t + qtyOf(l) * (Number(l.unit_cost) || 0), 0);
  const paidNum = form.paid === '' ? total : Number(form.paid) || 0;
  const balance = Math.max(0, total - paidNum);
  const setLine = (i, patch) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api('/purchases', {
        method: 'POST',
        body: {
          ...form,
          supplier_id: supplierId === 'new' ? null : Number(supplierId),
          supplier_name: supplierName,
          items: lines
            .filter((l) => l.item_id)
            .map((l) => ({
              item_id: Number(l.item_id),
              qty: Number(l.qty),
              unit_cost: Number(l.unit_cost),
              serials: l.serials,
            })),
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal wide title="Record purchase" onClose={onClose}>
      <form onSubmit={save}>
        <p className="hint">
          Stock goes up and the buying price is updated. If you don't pay in full, the balance is
          added to <b>Loans</b>.
        </p>
        <div className="grid2">
          <label>
            Supplier *
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="new">+ New supplier…</option>
            </select>
          </label>
          {supplierId === 'new' ? (
            <label>
              New supplier name *{' '}
              <input
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
            </label>
          ) : (
            <label>
              Invoice / reference{' '}
              <input value={form.ref_no} onChange={setF('ref_no')} placeholder="Optional" />
            </label>
          )}
          <label>
            Date <input type="date" value={form.purchase_date} onChange={setF('purchase_date')} />
          </label>
          {supplierId === 'new' && (
            <label>
              Invoice / reference{' '}
              <input value={form.ref_no} onChange={setF('ref_no')} placeholder="Optional" />
            </label>
          )}
        </div>

        <h3 className="section-title" style={{ margin: '12px 0 4px' }}>
          Items
        </h3>
        {lines.map((l, i) => (
          <div
            key={i}
            className="grid2"
            style={{ gridTemplateColumns: '2fr 1fr 1fr auto', alignItems: 'end', gap: '0 10px' }}
          >
            <label>
              Product
              <select
                required
                value={l.item_id}
                onChange={(e) =>
                  setLine(i, {
                    item_id: e.target.value,
                    unit_cost: item(e.target.value)?.cost_price ?? l.unit_cost,
                  })
                }
              >
                <option value="">Choose…</option>
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.brand ? ` · ${c.brand}` : ''}
                  </option>
                ))}
              </select>
            </label>
            {tracks(l.item_id) ? (
              <label>
                Units <input disabled value={qtyOf(l)} />
              </label>
            ) : (
              <label>
                Quantity{' '}
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  required
                  value={l.qty}
                  onChange={(e) => setLine(i, { qty: e.target.value })}
                />
              </label>
            )}
            <label>
              Cost each{' '}
              <input
                type="number"
                min="0"
                step="any"
                required
                value={l.unit_cost}
                onChange={(e) => setLine(i, { unit_cost: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="small ghost danger"
              style={{ marginBottom: 14 }}
              onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              disabled={lines.length === 1}
              aria-label="Remove line"
            >
              <Trash2 />
            </button>
            {tracks(l.item_id) && (
              <label style={{ gridColumn: '1 / -1', marginTop: 0 }}>
                Serial numbers (one per line) *
                <textarea
                  rows={3}
                  required
                  value={l.serials}
                  onChange={(e) => setLine(i, { serials: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
        <button
          type="button"
          className="small"
          onClick={() =>
            setLines((ls) => [...ls, { item_id: '', qty: 1, unit_cost: '', serials: '' }])
          }
        >
          <Plus />
          Add line
        </button>
        <p className="hint" style={{ marginTop: 8 }}>
          Product not listed? Add it in <b>Stock</b> first (quantity 0).
        </p>

        <div className="grid2">
          <label>
            Amount paid{' '}
            <input
              type="number"
              min="0"
              step="any"
              placeholder={`${total} (full)`}
              value={form.paid}
              onChange={setF('paid')}
            />
          </label>
          {balance > 0 && (
            <label>
              Pay balance by *{' '}
              <input type="date" required value={form.due_date} onChange={setF('due_date')} />
            </label>
          )}
          <label style={{ gridColumn: '1 / -1' }}>
            Note <input value={form.note} onChange={setF('note')} />
          </label>
        </div>
        <div className="sum-row total">
          <span>Total</span>
          <span>{money(total)}</span>
        </div>
        {balance > 0 && (
          <div className="sum-row">
            <span>Balance added to Loans</span>
            <b className="neg">{money(balance)}</b>
          </div>
        )}
        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save purchase'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PurchaseDetail({ id, onClose }) {
  const { money } = useApp();
  const [p, setP] = useState(null);
  useEffect(() => {
    api('/purchases/' + id)
      .then(setP)
      .catch(() => onClose());
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return null;
  return (
    <Modal wide title={`Purchase ${p.ref_no}`} onClose={onClose}>
      <p className="hint">
        {p.supplier_name} · {p.purchase_date} · recorded by {p.user_name}
        {p.note ? ` · ${p.note}` : ''}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Qty</th>
              <th className="num">Cost each</th>
              <th className="num">Total</th>
              <th>Serials</th>
            </tr>
          </thead>
          <tbody>
            {p.items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}</td>
                <td className="num">{i.qty}</td>
                <td className="num">{money(i.unit_cost)}</td>
                <td className="num">{money(i.qty * i.unit_cost)}</td>
                <td style={{ whiteSpace: 'normal' }}>{i.serials?.split('\n').join(', ')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Total · paid {money(p.paid)}</td>
              <td className="num">{money(p.total)}</td>
              <td>{p.total > p.paid ? <Badge status="credit" /> : <Badge status="paid" />}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="row end">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
