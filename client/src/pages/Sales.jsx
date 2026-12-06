import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Laptop,
  Trash2,
  Plus,
  Repeat,
  X,
  CheckCircle2,
  UserRound,
  FileText,
  Printer,
  Pencil,
} from 'lucide-react';
import { api, canDelete, canEdit, isAdmin, todayStr, useApp, CONDITION_LABEL } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import Receipt from '../components/Receipt.jsx';
import { printList, esc } from '../printList.js';
import { tradeinDetailFields } from './TradeIns.jsx';
import { specLine, useBrandNames } from './Stock.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

export default function Sales({ intent }) {
  const { me } = useApp();
  const edit = canEdit(me, 'sales');
  const [tab, setTab] = useState(edit ? 'new' : 'history');
  const [historyQuery, setHistoryQuery] = useState('');

  useEffect(() => {
    if (!intent) return;
    if (intent.q) {
      setHistoryQuery(intent.q);
      setTab('history');
    }
    if (intent.action === 'add' && edit) setTab('new');
    if (intent.proforma && edit) setTab('new');
  }, [intent, edit]);

  return (
    <>
      <div className="tabs-line">
        <div className="segmented">
          {edit && (
            <button className={tab === 'new' ? 'on' : ''} onClick={() => setTab('new')}>
              New sale
            </button>
          )}
          <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
            Sales history
          </button>
        </div>
      </div>
      {tab === 'new' ? (
        <PointOfSale
          key={intent?.proforma ? 'pf' + intent.n : 'pos'}
          fromProforma={intent?.proforma}
        />
      ) : (
        <History initialQuery={historyQuery} />
      )}
    </>
  );
}

/* ================= till / point of sale ================= */

function PointOfSale({ fromProforma }) {
  const { money, toast, shop, feature, refresh } = useApp();
  const [catalog, setCatalog] = useState([]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState([]);
  const [customer, setCustomer] = useState({ id: null, name: '', phone: '' });
  const [tradeins, setTradeins] = useState([]);
  const [discount, setDiscount] = useState('');
  const methods = (shop.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const [method, setMethod] = useState(methods[0]);
  const [ref, setRef] = useState('');
  const [paid, setPaid] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(null);
  const [addingTrade, setAddingTrade] = useState(false);
  const brandNames = useBrandNames();
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proforma, setProforma] = useState(null); // { id, number, missing: [lines that need attention] }
  const prefilled = useRef(false);

  const loadCatalog = useCallback(
    () =>
      api('/catalog')
        .then(setCatalog)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Converting a proforma: fill the sale with its client and items once the stock list has loaded
  useEffect(() => {
    if (!fromProforma || prefilled.current || catalog.length === 0) return;
    prefilled.current = true;
    const p = fromProforma;
    const find = (d) => {
      const name = d.trim().toLowerCase();
      const exact = catalog.find((c) => c.name.trim().toLowerCase() === name);
      if (exact) return exact;
      const near = catalog.filter(
        (c) => c.name.toLowerCase().includes(name) || name.includes(c.name.toLowerCase()),
      );
      return near.length === 1 ? near[0] : null;
    };
    const lines = [];
    const missing = [];
    const factor = p.tax_mode === 'added' && p.tax_rate > 0 ? 1 + p.tax_rate / 100 : 1;
    p.items.forEach((i, n) => {
      const price = Math.round(i.unit_price * factor * 100) / 100;
      const item = find(i.description);
      if (!item) {
        missing.push({ ...i, why: 'not found in stock' });
        return;
      }
      if (item.quantity < i.qty)
        missing.push({ ...i, why: `only ${item.quantity} ${item.unit} in stock` });
      const key = `${item.id}-pf${n}`;
      lines.push(
        tracks(item)
          ? { key, item, serials: [], need: i.qty, price }
          : { key, item, qty: i.qty, price },
      );
    });
    setCart(lines);
    setCustomer({ id: null, name: p.client_name || '', phone: p.client_tin || '' });
    setNote(`From proforma ${p.number}`);
    setProforma({ id: p.id, number: p.number, missing });
  }, [fromProforma, catalog]); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(
    () => [...new Set(catalog.map((c) => c.category).filter(Boolean))].sort(),
    [catalog],
  );
  const shown = catalog.filter(
    (p) =>
      (!cat || p.category === cat) &&
      (!q ||
        [p.name, p.brand, p.model, p.sku, p.category].some((x) =>
          (x || '').toLowerCase().includes(q.toLowerCase()),
        )),
  );

  const inCart = (id) =>
    cart
      .filter((l) => l.item.id === id)
      .reduce((t, l) => t + (l.serials ? l.serials.length : Number(l.qty) || 0), 0);
  const tracks = (item) => feature('serials') && item.track_serials;

  function addProduct(item) {
    if (tracks(item)) return setPicking(item);
    setCart((c) => {
      const existing = c.find((l) => l.item.id === item.id && !l.serials);
      if (existing) return c.map((l) => (l === existing ? { ...l, qty: Number(l.qty) + 1 } : l));
      return [...c, { key: `${item.id}-${Date.now()}`, item, qty: 1, price: item.unit_price }];
    });
  }

  function addSerials(item, chosen) {
    setCart((c) => {
      const existing = c.find((l) => l.item.id === item.id && l.serials);
      if (existing)
        return c.map((l) => (l === existing ? { ...l, serials: [...l.serials, ...chosen] } : l));
      return [
        ...c,
        { key: `${item.id}-${Date.now()}`, item, serials: chosen, price: item.unit_price },
      ];
    });
    setPicking(null);
  }

  const updateLine = (key, patch) =>
    setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key) => setCart((c) => c.filter((l) => l.key !== key));
  const removeSerial = (key, id) =>
    setCart((c) =>
      c
        .map((l) => (l.key === key ? { ...l, serials: l.serials.filter((s) => s.id !== id) } : l))
        .filter((l) => !l.serials || l.serials.length),
    );

  const qtyOf = (l) => (l.serials ? l.serials.length : Number(l.qty) || 0);
  const subtotal = cart.reduce((t, l) => t + qtyOf(l) * (Number(l.price) || 0), 0);
  const tradeValue = tradeins.reduce((t, x) => t + Number(x.value || 0), 0);
  const total = Math.max(0, subtotal - (Number(discount) || 0) - tradeValue);
  const pending = method.trim().toLowerCase() === 'pending';
  const paidNum = pending ? 0 : paid === '' ? total : Number(paid) || 0;
  const balance = Math.max(0, total - paidNum);
  const change = Math.max(0, paidNum - total);

  function reset() {
    setCart([]);
    setTradeins([]);
    setDiscount('');
    setPaid('');
    setDue('');
    setNote('');
    setRef('');
    setCustomer({ id: null, name: '', phone: '' });
    setError('');
    setProforma(null);
  }

  async function complete() {
    setError('');
    const noSerial = cart.find((l) => l.serials && l.serials.length === 0);
    if (noSerial)
      return setError(`Choose the serial number(s) for ${noSerial.item.name} (click "+ Unit")`);
    setBusy(true);
    try {
      const sale = await api('/sales', {
        method: 'POST',
        body: {
          customer_id: customer.id,
          customer_name: customer.name,
          customer_phone: customer.phone,
          items: cart.map((l) =>
            l.serials
              ? {
                  item_id: l.item.id,
                  serial_ids: l.serials.map((s) => s.id),
                  unit_price: Number(l.price),
                }
              : { item_id: l.item.id, qty: Number(l.qty), unit_price: Number(l.price) },
          ),
          discount: Number(discount) || 0,
          tradeins,
          paid: pending ? 0 : paid === '' ? '' : Math.min(Number(paid), total),
          payment_method: method,
          payment_ref: ref,
          due_date: balance > 0 ? due : undefined,
          note,
          proforma_id: proforma?.id,
        },
      });
      setReceipt(sale);
      reset();
      loadCatalog();
      refresh();
      toast(`Sale ${sale.receipt_no} saved`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pos">
      {/* products */}
      <div>
        <div className="toolbar">
          <div className="search-inline">
            <Search />
            <input
              type="search"
              placeholder="Search product, brand, model…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
          </div>
          {categories.length > 0 && (
            <select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </div>
        <div className="products">
          {shown.length === 0 && <p className="hint">No products found.</p>}
          {shown.map((p) => {
            const left = p.quantity - inCart(p.id);
            return (
              <button
                key={p.id}
                className="product"
                disabled={left <= 0}
                onClick={() => addProduct(p)}
              >
                <div className="thumb">{p.image ? <img src={p.image} alt="" /> : <Laptop />}</div>
                <b>{p.name}</b>
                <span className="meta">
                  {[p.brand, p.model].filter(Boolean).join(' ')}
                  {feature('product_details') && p.item_condition && p.item_condition !== 'new' && (
                    <> · {CONDITION_LABEL[p.item_condition]}</>
                  )}
                </span>
                <span className="price">{money(p.unit_price)}</span>
                <span className="meta">{left > 0 ? `${left} ${p.unit} left` : 'Out of stock'}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* cart */}
      <div className="card cart">
        <div className="card-title">
          <h3>Current sale</h3>
          {cart.length > 0 && (
            <button className="small ghost" onClick={reset}>
              <X />
              Clear
            </button>
          )}
        </div>

        {proforma && (
          <div className="pf-banner">
            <div className="pf-banner-head">
              <span>
                <FileText size={15} /> Converting proforma <b>{proforma.number}</b>
              </span>
              <button
                className="small ghost"
                onClick={() => setProforma(null)}
                title="Don't link this sale to the proforma"
              >
                <X />
                Unlink
              </button>
            </div>
            {proforma.missing.length > 0 && (
              <ul>
                {proforma.missing.map((m, i) => (
                  <li key={i}>
                    <b>{m.description}</b> × {m.qty} at {money(m.unit_price)}: {m.why}.
                    {m.why === 'not found in stock' &&
                      ' Tap the right product on the left and set its price.'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {cart.length === 0 && <p className="hint">Tap a product to add it.</p>}
        {cart.map((l) => (
          <div key={l.key} className="cart-line">
            <div>
              <b>{l.item.name}</b>
              {l.serials && (
                <div style={{ marginTop: 4 }}>
                  {l.serials.map((s) => (
                    <span key={s.id} className="tag">
                      {s.serial}{' '}
                      <a
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          removeSerial(l.key, s.id);
                        }}
                      >
                        ×
                      </a>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <b>{money(qtyOf(l) * (Number(l.price) || 0))}</b>
            <div className="ctl">
              {l.serials ? (
                <button className="small" onClick={() => setPicking(l.item)}>
                  <Plus />
                  Unit
                  {l.need && l.serials.length < l.need ? ` (${l.serials.length}/${l.need})` : ''}
                </button>
              ) : (
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={l.qty}
                  aria-label="Quantity"
                  onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                />
              )}
              <span className="hint" style={{ margin: 0 }}>
                ×
              </span>
              <input
                className="price"
                type="number"
                min="0"
                step="any"
                value={l.price}
                aria-label="Price"
                onChange={(e) => updateLine(l.key, { price: e.target.value })}
              />
              <button
                className="small ghost danger"
                onClick={() => removeLine(l.key)}
                aria-label="Remove"
              >
                <Trash2 />
              </button>
            </div>
          </div>
        ))}

        <CustomerBox customer={customer} setCustomer={setCustomer} />

        {feature('tradeins') && (
          <div style={{ marginTop: 10 }}>
            {tradeins.map((t, i) => (
              <div key={i} className="sum-row">
                <span>
                  {t.image ? (
                    <img
                      className="item-thumb"
                      src={t.image}
                      alt=""
                      style={{ width: 28, height: 28, marginRight: 6 }}
                    />
                  ) : (
                    <Repeat size={14} />
                  )}{' '}
                  {t.description}
                  {t.serial ? ` (${t.serial})` : ''}
                  {specLine(t) && <small className="sub">{specLine(t)}</small>}
                </span>
                <span>
                  −{money(t.value)}{' '}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      setTradeins((x) => x.filter((_, j) => j !== i));
                    }}
                  >
                    ×
                  </a>
                </span>
              </div>
            ))}
            <button className="small" onClick={() => setAddingTrade(true)}>
              <Repeat />
              Add trade-in
            </button>
          </div>
        )}

        <div className="grid2" style={{ marginTop: 6 }}>
          <label>
            Discount{' '}
            <input
              type="number"
              min="0"
              step="any"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </label>
          <label>
            Payment method
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {methods.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Amount paid{' '}
            <input
              type="number"
              min="0"
              step="any"
              placeholder={pending ? '0 (pays later)' : `${total} (full)`}
              value={pending ? '' : paid}
              disabled={pending}
              onChange={(e) => setPaid(e.target.value)}
            />
          </label>
          <label>
            Reference{' '}
            <input
              placeholder="Transaction ID (optional)"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
            />
          </label>
          {balance > 0 && (
            <label style={{ gridColumn: '1 / -1' }}>
              Balance {money(balance)} goes to Credits. Due date *
              <input type="date" required value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
          )}
          <label style={{ gridColumn: '1 / -1' }}>
            Note <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <div className="sum-row">
          <span>Subtotal</span>
          <span>{money(subtotal)}</span>
        </div>
        {Number(discount) > 0 && (
          <div className="sum-row">
            <span>Discount</span>
            <span>−{money(discount)}</span>
          </div>
        )}
        {tradeValue > 0 && (
          <div className="sum-row">
            <span>Trade-in</span>
            <span>−{money(tradeValue)}</span>
          </div>
        )}
        <div className="sum-row total">
          <span>Total</span>
          <span>{money(total)}</span>
        </div>
        {change > 0 && (
          <div className="sum-row">
            <span>Change to give</span>
            <b>{money(change)}</b>
          </div>
        )}

        <p className="error">{error}</p>
        <button
          className="primary wide"
          style={{ width: '100%', padding: 13 }}
          disabled={busy || cart.length === 0}
          onClick={complete}
        >
          <CheckCircle2 />
          {busy ? 'Saving…' : `Complete sale · ${money(total)}`}
        </button>
      </div>

      {picking && (
        <SerialPicker
          item={picking}
          exclude={cart.flatMap((l) => (l.serials || []).map((s) => s.id))}
          onPick={(chosen) => addSerials(picking, chosen)}
          onClose={() => setPicking(null)}
        />
      )}
      {addingTrade && (
        <FormModal
          title="Add trade-in"
          intro="The customer's device is added to stock as a Used item. Its value is taken off the total."
          fields={[
            {
              name: 'description',
              label: 'Device (e.g. Dell Latitude 5490 i5 8GB)',
              required: true,
              full: true,
            },
            { name: 'serial', label: 'Serial number', required: feature('serials') },
            {
              name: 'value',
              label: 'Value given',
              type: 'number',
              min: 0,
              step: 'any',
              required: true,
            },
            ...tradeinDetailFields(brandNames),
          ]}
          onSave={async (d) => {
            setTradeins((t) => [...t, { ...d, condition: 'used' }]);
          }}
          onClose={() => setAddingTrade(false)}
          submitLabel="Add"
        />
      )}
      {receipt && <Receipt sale={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

function CustomerBox({ customer, setCustomer }) {
  const { feature } = useApp();
  const [results, setResults] = useState([]);
  const timer = useRef();

  function onName(v) {
    setCustomer({ id: null, name: v, phone: customer.phone });
    if (!feature('customers')) return;
    clearTimeout(timer.current);
    if (v.trim().length < 2) return setResults([]);
    timer.current = setTimeout(
      () =>
        api('/customers?q=' + encodeURIComponent(v))
          .then((r) => setResults(r.slice(0, 6)))
          .catch(() => {}),
      200,
    );
  }

  if (customer.id) {
    return (
      <div className="sum-row" style={{ marginTop: 10, alignItems: 'center' }}>
        <span>
          <UserRound size={15} /> <b>{customer.name}</b> {customer.phone}
        </span>
        <button
          className="small ghost"
          onClick={() => setCustomer({ id: null, name: '', phone: '' })}
        >
          <X />
        </button>
      </div>
    );
  }
  return (
    <div className="grid2" style={{ marginTop: 10, position: 'relative' }}>
      <label>
        Customer name{' '}
        <input
          value={customer.name}
          onChange={(e) => onName(e.target.value)}
          placeholder="Optional"
        />
      </label>
      <label>
        Phone{' '}
        <input
          value={customer.phone}
          onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
          placeholder="Optional"
        />
      </label>
      {results.length > 0 && (
        <div className="search-results" style={{ top: 70 }}>
          {results.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setCustomer({ id: c.id, name: c.name, phone: c.phone || '' });
                setResults([]);
              }}
            >
              <UserRound size={16} />
              <span>
                <b>{c.name}</b>
                <span className="sub">{c.phone}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SerialPicker({ item, exclude, onPick, onClose }) {
  const [list, setList] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [q, setQ] = useState('');
  useEffect(() => {
    api(`/catalog/${item.id}/serials`)
      .then((r) => setList(r.filter((s) => !exclude.includes(s.id))))
      .catch(() => setList([]));
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (s) =>
    setChosen((c) => (c.some((x) => x.id === s.id) ? c.filter((x) => x.id !== s.id) : [...c, s]));
  const shown = (list || []).filter((s) => !q || s.serial.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title={`Choose serial number · ${item.name}`} onClose={onClose}>
      <input
        placeholder="Type or scan serial…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
        style={{ marginBottom: 10 }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && shown.length === 1) {
            e.preventDefault();
            onPick([shown[0]]);
          }
        }}
      />
      <div className="serial-pick">
        {list && shown.length === 0 && (
          <p className="hint">No serial numbers in stock{q ? ' match' : ''}.</p>
        )}
        {shown.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              checked={chosen.some((x) => x.id === s.id)}
              onChange={() => toggle(s)}
            />
            <b>{s.serial}</b>
            <span className="hint" style={{ margin: '0 0 0 auto' }}>
              added {s.added_at?.slice(0, 10)}
            </span>
          </label>
        ))}
      </div>
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!chosen.length} onClick={() => onPick(chosen)}>
          Add {chosen.length || ''} to sale
        </button>
      </div>
    </Modal>
  );
}

/* ================= history ================= */

function History({ initialQuery }) {
  const { me, money, toast, refresh, shop } = useApp();
  const monthStart = todayStr().slice(0, 8) + '01';
  const [from, setFrom] = useState(initialQuery ? '2000-01-01' : monthStart);
  const [to, setTo] = useState(todayStr());
  const [q, setQ] = useState(initialQuery || '');
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);
  const canChange = canEdit(me, 'sales');
  const admin = isAdmin(me);

  const load = useCallback(
    () =>
      api(`/sales?from=${from}&to=${to}&q=${encodeURIComponent(q)}`)
        .then(setRows)
        .catch((e) => toast(e.message)),
    [from, to, q, toast],
  );
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function openSale(id) {
    try {
      setOpen(await api('/sales/' + id));
    } catch (e) {
      toast(e.message);
    }
  }
  async function voidSale() {
    if (
      !await askConfirm(
        `Void ${open.receipt_no}? Items go back into stock and any credit from this sale is removed. Trade-in devices stay in stock.`,
      )
    )
      return;
    try {
      setOpen(await api(`/sales/${open.id}/void`, { method: 'POST' }));
      toast('Sale voided');
      load();
      refresh();
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function deleteSale(r) {
    if (
      !await askConfirm(
        `Delete ${r.receipt_no} for good?${r.voided ? '' : ' Its items go back into stock and any credit from it is removed.'} This can't be undone.`,
      )
    )
      return;
    try {
      await api('/sales/' + r.id, { method: 'DELETE' });
      toast('Sale deleted');
      if (open?.id === r.id) setOpen(null);
      load();
      refresh();
    } catch (e) {
      showAlert(e.message);
    }
  }

  const live = rows.filter((r) => !r.voided);
  const totals = live.reduce((t, r) => ({ total: t.total + r.total, paid: t.paid + r.paid }), {
    total: 0,
    paid: 0,
  });

  function printSales() {
    const columns = [
      {
        label: 'Receipt',
        value: (r) =>
          `<b>${esc(r.receipt_no)}</b>${r.voided ? ' <span class="sub">(voided)</span>' : ''}`,
      },
      { label: 'Date', value: (r) => esc(r.created_at) },
      {
        label: 'Customer',
        value: (r) =>
          `${esc(r.customer_name || '—')}${r.customer_phone ? `<div class="sub">${esc(r.customer_phone)}</div>` : ''}`,
      },
      { label: 'Items', num: true, value: (r) => esc(r.items_count) },
      { label: 'Total', num: true, value: (r) => esc(money(r.total)) },
      { label: 'Paid', num: true, value: (r) => esc(money(r.paid)) },
      { label: 'Balance', num: true, value: (r) => esc(money(Math.max(0, r.total - r.paid))) },
      { label: 'Method', value: (r) => esc(r.payment_method || '') },
      { label: 'By', value: (r) => esc(r.user_name || '') },
    ];
    const sum = (k) => live.reduce((t, r) => t + (Number(r[k]) || 0), 0);
    const footer = columns.map(() => '');
    const at = (label) => columns.findIndex((c) => c.label === label);
    footer[0] = `${live.length} sale(s)`;
    footer[at('Items')] = esc(sum('items_count'));
    footer[at('Total')] = esc(money(totals.total));
    footer[at('Paid')] = esc(money(totals.paid));
    footer[at('Balance')] = esc(money(Math.max(0, totals.total - totals.paid)));
    const voided = rows.length - live.length;
    printList({
      shop,
      title: 'SALES REPORT',
      landscape: true,
      subtitle: [from === to ? from : `${from} → ${to}`, q && `“${q}”`].filter(Boolean).join(' · '),
      fileName: `Sales ${from}${from === to ? '' : ` to ${to}`}`,
      columns,
      rows: rows.map((r) => ({ ...r, __muted: Boolean(r.voided) })),
      footer,
      note: voided
        ? `${voided} voided sale(s) are shown crossed out and not counted in the totals.`
        : '',
    });
  }

  return (
    <>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Receipt, customer, phone, product or serial…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          aria-label="From"
        />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        <button onClick={printSales} disabled={!rows.length} title="Print the sales shown">
          <Printer />
          Print
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Receipt</th>
              <th>Date</th>
              <th>Customer</th>
              <th className="num">Items</th>
              <th className="num">Total</th>
              <th className="num">Paid</th>
              <th>Method</th>
              <th>By</th>
              <th>Status</th>
              {(canChange || admin) && <th></th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <Empty cols={10}>No sales found.</Empty>}
            {rows.map((r) => (
              <tr
                key={r.id}
                style={{ cursor: 'pointer', opacity: r.voided ? 0.55 : 1 }}
                onClick={() => openSale(r.id)}
              >
                <td>
                  <b>{r.receipt_no}</b>
                </td>
                <td>{r.created_at}</td>
                <td>
                  {r.customer_name || '—'}
                  <span className="sub">{r.customer_phone}</span>
                </td>
                <td className="num">{r.items_count}</td>
                <td className="num">
                  <b>{money(r.total)}</b>
                </td>
                <td className="num">{money(r.paid)}</td>
                <td>{r.payment_method}</td>
                <td>{r.user_name}</td>
                <td>
                  <Badge status={r.voided ? 'voided' : r.paid < r.total ? 'credit' : 'paid'} />
                </td>
                {(canChange || admin) && (
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    {canChange && (
                      <button className="small" title="Edit" onClick={() => setEditing(r)}>
                        <Pencil />
                      </button>
                    )}
                    {admin && (
                      <button className="small danger" title="Delete" onClick={() => deleteSale(r)}>
                        <Trash2 />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          {live.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>Total ({live.length} sales)</td>
                <td className="num">{money(totals.total)}</td>
                <td className="num">{money(totals.paid)}</td>
                <td colSpan={canChange || admin ? 4 : 3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {editing && (
        <FormModal
          title={'Edit ' + editing.receipt_no}
          intro="To change products or amounts, void the sale and make it again."
          fields={[
            { name: 'customer_name', label: 'Customer name' },
            { name: 'customer_phone', label: 'Customer phone' },
            { name: 'payment_method', label: 'Payment method' },
            { name: 'payment_ref', label: 'Payment reference' },
            { name: 'note', label: 'Note', type: 'textarea', full: true },
          ]}
          initial={editing}
          onClose={() => setEditing(null)}
          onSave={async (d) => {
            await api('/sales/' + editing.id, { method: 'PUT', body: d });
            toast('Saved');
            load();
          }}
        />
      )}
      {open && (
        <Receipt
          sale={open}
          onClose={() => setOpen(null)}
          onVoid={canDelete(me) ? voidSale : undefined}
        />
      )}
    </>
  );
}
