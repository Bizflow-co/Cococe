import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, Search } from 'lucide-react';
import { api, canDelete, canEdit, isPending, paymentMethods, todayStr, useApp, withPending } from '../lib.js';
import { Badge, Empty, FormFields, FormModal, Modal, initialValues } from '../components/ui.jsx';
import { useItemFields } from './Stock.jsx';
import ProductSearch from '../components/ProductSearch.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

const SUPPLIER_FIELDS = [
  { name: 'name', label: 'Supplier name', required: true, full: true },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'address', label: 'Address', full: true },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];

/** How the money paid at purchase time left; nothing when all of it is still owed. */
const paidWith = (p) => (p.paid > 0 ? p.payment_method || 'Cash' : '—');

export default function Purchases({ intent }) {
  const { me, money, toast, refresh, shop } = useApp();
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
                <th>Paid with</th>
                <th className="num">Still owed</th>
                <th>By</th>
                {edit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {purchases.filter((p) => match(p.ref_no, p.supplier_name)).length === 0 && (
                <Empty cols={edit ? 10 : 9}>No purchases recorded yet.</Empty>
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
                    <td>{paidWith(p)}</td>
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
                                ...(p.paid > 0
                                  ? [
                                      {
                                        name: 'payment_method',
                                        label: 'Paid with',
                                        type: 'select',
                                        options: [...new Set([p.payment_method || 'Cash', ...paymentMethods(shop)])].map(
                                          (m) => [m, m],
                                        ),
                                      },
                                    ]
                                  : []),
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
            toast('Purchase recorded');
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
  const { me, money, feature, shop } = useApp();
  const methods = paymentMethods(shop);
  const [catalog, setCatalog] = useState([]);
  const [pickedSupplier, setSupplierId] = useState('');
  // the first supplier until another is picked (the list may still be loading when this opens)
  const supplierId = pickedSupplier || String(suppliers[0]?.id || 'new');
  const [supplierName, setSupplierName] = useState('');
  const [lines, setLines] = useState([]);
  const [form, setForm] = useState({
    purchase_date: todayStr(),
    ref_no: '',
    paid: '',
    payment_method: '',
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
  // A custom product put in Stock gets the same fields as Stock › Add product. Its name, quantity and
  // cost come from the purchase line, so those are left out here.
  const itemFields = useItemFields(false);
  const detailFields = useMemo(
    () =>
      itemFields
        .filter((f) => !['name', 'quantity', 'cost_price'].includes(f.name))
        .map((f) =>
          f.name === 'unit_price'
            ? { ...f, required: true, min: 0.01, default: '' }
            : f.name === 'serials'
              ? { ...f, label: 'Serial numbers / IMEI bought (one per line)', required: true }
              : f,
        ),
    [itemFields],
  );
  const on = (v) => Boolean(v) && v !== '0' && v !== 'false';
  /** Is this line counted by serial number (a stock product that tracks them, or a new one that will)? */
  const tracks = (l) =>
    Boolean(
      feature('serials') &&
        (l.custom ? l.to_stock && on(l.details?.track_serials) : item(l.item_id)?.track_serials),
    );
  const qtyOf = (l) =>
    tracks(l)
      ? String((l.custom ? l.details?.serials : l.serials) || '')
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean).length
      : Number(l.qty) || 0;
  const total = lines.reduce((t, l) => t + qtyOf(l) * (Number(l.unit_cost) || 0), 0);
  // "Pending" = nothing paid now: the whole purchase is owed to the supplier (Loans)
  const pending = isPending(form.payment_method);
  const paidNum = pending ? 0 : form.paid === '' ? total : Number(form.paid) || 0;
  const balance = Math.max(0, total - paidNum);
  const setLine = (i, patch) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  /** Adds a product to the list; picking one that is already there adds one more of it. */
  const addProduct = (id) =>
    setLines((ls) => {
      const at = ls.findIndex((l) => String(l.item_id) === id);
      if (at < 0) return [...ls, { item_id: id, qty: 1, unit_cost: item(id)?.cost_price ?? '', serials: '' }];
      return tracks(ls[at]) ? ls : ls.map((l, j) => (j === at ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l));
    });
  /** A product typed in by hand: it isn't in stock (it can be put there with its tick box). */
  const addCustom = (name = '') =>
    setLines((ls) => [
      ...ls,
      { key: `c${Date.now()}-${ls.length}`, custom: true, name, qty: 1, unit_cost: '', to_stock: false, details: null },
    ]);
  const close = async () => {
    if (lines.length && !(await askConfirm('Close without saving this purchase? The products you added will be lost.')))
      return;
    onClose();
  };
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    if (!lines.length) return setError('Add at least one product.');
    setError('');
    setBusy(true);
    try {
      await api('/purchases', {
        method: 'POST',
        body: {
          ...form,
          ...(pending && { paid: 0 }),
          supplier_id: supplierId === 'new' ? null : Number(supplierId),
          supplier_name: supplierName,
          items: lines.map((l) =>
            l.custom
              ? {
                  name: l.name,
                  qty: qtyOf(l),
                  unit_cost: Number(l.unit_cost),
                  to_stock: l.to_stock,
                  ...(l.to_stock && { details: l.details, unit_price: l.details?.unit_price }),
                }
              : {
                  item_id: Number(l.item_id),
                  qty: Number(l.qty),
                  unit_cost: Number(l.unit_cost),
                  serials: l.serials,
                },
          ),
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal wide title="Record purchase" onClose={close}>
      <form onSubmit={save}>
        <p className="hint">
          Products from your stock go up in quantity and their buying price is updated. If you don't pay in full, the balance is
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
          Products
        </h3>
        {/* Enter picks a product here; it must not save the purchase */}
        <div onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}>
          <ProductSearch
            catalog={catalog}
            value=""
            onPick={addProduct}
            onCustom={addCustom}
            placeholder="Search a product to add… add as many as you need"
          />
        </div>
        <div className="buy-custom">
          <button type="button" className="small" onClick={() => addCustom()}>
            <Plus />
            Add custom product
          </button>
          <span className="hint">For something that is not in your stock.</span>
        </div>
        {lines.length > 0 && (
          <div className="buy-lines">
            <div className="buy-line head" aria-hidden="true">
              <span>Product</span>
              <span>Quantity</span>
              <span>Cost each</span>
              <span className="num">Total</span>
              <span />
            </div>
            {lines.map((l, i) => {
              const name = (l.custom ? l.name.trim() : item(l.item_id)?.name) || 'Product';
              return (
                <div key={l.key || l.item_id} className="buy-line">
                  {l.custom ? (
                    <input
                      className="buy-name"
                      required
                      autoFocus={!l.name}
                      maxLength={200}
                      placeholder="Product name"
                      aria-label="Name of the custom product"
                      value={l.name}
                      onChange={(e) => setLine(i, { name: e.target.value })}
                    />
                  ) : (
                    <b>{name}</b>
                  )}
                  {tracks(l) ? (
                    <input disabled value={qtyOf(l)} aria-label={`Quantity of ${name}, from its serial numbers`} />
                  ) : (
                    <input
                      type="number"
                      min="0.0001"
                      step="any"
                      required
                      placeholder="Quantity"
                      aria-label={`Quantity of ${name}`}
                      value={l.qty}
                      onChange={(e) => setLine(i, { qty: e.target.value })}
                    />
                  )}
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="Cost each"
                    aria-label={`Cost of one ${name}`}
                    value={l.unit_cost}
                    onChange={(e) => setLine(i, { unit_cost: e.target.value })}
                  />
                  <span className="num">{money(qtyOf(l) * (Number(l.unit_cost) || 0))}</span>
                  <button
                    type="button"
                    className="small ghost danger"
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    aria-label={`Remove ${name}`}
                    title="Remove"
                  >
                    <Trash2 />
                  </button>
                  {l.custom && (
                    <div className="buy-extra">
                      {canEdit(me, 'stock') ? (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={l.to_stock}
                            onChange={(e) =>
                              setLine(i, {
                                to_stock: e.target.checked,
                                details: l.details || initialValues(detailFields),
                              })
                            }
                          />
                          Also add it to my Stock
                        </label>
                      ) : (
                        <span className="hint">Not added to stock</span>
                      )}
                    </div>
                  )}
                  {l.custom && l.to_stock && l.details && (
                    <div className="buy-stock-details">
                      <h4>
                        Stock details for {name}
                        <small>
                          The same as Stock › Add product. Quantity and buying price come from this purchase.
                        </small>
                      </h4>
                      <FormFields
                        fields={detailFields}
                        values={l.details}
                        autoFocus={false}
                        set={(k, v) =>
                          setLines((ls) =>
                            ls.map((x, j) => (j === i ? { ...x, details: { ...x.details, [k]: v } } : x)),
                          )
                        }
                      />
                    </div>
                  )}
                  {!l.custom && tracks(l) && (
                    <label className="buy-serials">
                      Serial numbers of {name} (one per line) *
                      <textarea
                        rows={3}
                        required
                        value={l.serials}
                        onChange={(e) => setLine(i, { serials: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="grid2">
          <label>
            Amount paid{' '}
            <input
              type="number"
              min="0"
              step="any"
              placeholder={pending ? '0 (pay later)' : `${total} (full)`}
              value={pending ? '' : form.paid}
              disabled={pending}
              onChange={setF('paid')}
            />
          </label>
          {(paidNum > 0 || total === 0 || pending) && (
            <label>
              Paid with *
              <select required value={form.payment_method} onChange={setF('payment_method')}>
                <option value="">Choose…</option>
                {withPending(methods).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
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
          <span>
            Total · {lines.length} product{lines.length === 1 ? '' : 's'}
          </span>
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
          <button type="button" onClick={close}>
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
        {p.supplier_name} · {p.purchase_date}
        {p.paid > 0 ? ` · paid with ${paidWith(p)}` : ''} · recorded by {p.user_name}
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
                <td>
                  {i.name}
                  {!i.item_id && <span className="sub">Not from stock</span>}
                </td>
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
