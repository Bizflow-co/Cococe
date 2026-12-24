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
  ShoppingBag,
  Wallet,
  HandCoins,
  Package,
  Gift,
} from 'lucide-react';
import { api, canDelete, canEdit, todayStr, useApp, CONDITION_LABEL, withPending } from '../lib.js';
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
  // the shop's methods + "Pending" (customer pays later: the whole total goes to Credits)
  const methods = withPending(
    (shop.payment_methods || 'Cash')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean),
  );
  const [method, setMethod] = useState(methods[0]);
  const [ref, setRef] = useState('');
  const [paid, setPaid] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(null); // { item, included } while choosing serial numbers
  const [addingIncluded, setAddingIncluded] = useState(false);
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
  // every word typed must appear somewhere: "hp 840 i5" finds "HP EliteBook 840 G5, Core i5"
  const searchText = (p) =>
    [p.name, p.brand, p.model, p.sku, p.barcode, p.category, p.specs]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  const matches = (p, text) => {
    const has = searchText(p);
    return text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => has.includes(w));
  };
  const shown = catalog.filter((p) => (!cat || p.category === cat) && matches(p, q));

  const inCart = (id) =>
    cart
      .filter((l) => l.item.id === id)
      .reduce((t, l) => t + (l.serials ? l.serials.length : Number(l.qty) || 0), 0);
  const tracks = (item) => feature('serials') && item.track_serials;

  // The same product can be on a sale twice: one the customer pays for and one included in the package.
  const sameLine = (l, item, included) => l.item.id === item.id && Boolean(l.included) === included;
  const priceOf = (item, included) =>
    included ? { price: 0, included: true, fullPrice: item.unit_price } : { price: item.unit_price };

  function addProduct(item, included = false) {
    if (tracks(item)) {
      setAddingIncluded(false);
      return setPicking({ item, included });
    }
    setCart((c) => {
      const existing = c.find((l) => sameLine(l, item, included) && !l.serials);
      if (existing) return c.map((l) => (l === existing ? { ...l, qty: Number(l.qty) + 1 } : l));
      return [...c, { key: `${item.id}-${included ? 'i' : ''}${Date.now()}`, item, qty: 1, ...priceOf(item, included) }];
    });
  }

  function addSerials(item, chosen, included) {
    setCart((c) => {
      const existing = c.find((l) => sameLine(l, item, included) && l.serials);
      if (existing)
        return c.map((l) => (l === existing ? { ...l, serials: [...l.serials, ...chosen] } : l));
      return [
        ...c,
        {
          key: `${item.id}-${included ? 'i' : ''}${Date.now()}`,
          item,
          serials: chosen,
          ...priceOf(item, included),
        },
      ];
    });
    setPicking(null);
  }

  const updateLine = (key, patch) =>
    setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** Included in the package (a mouse with the laptop): nothing to pay, no price shown; press again to charge. */
  const isFree = (l) => l.price !== '' && Number(l.price) === 0;
  const toggleIncluded = (l) =>
    updateLine(
      l.key,
      l.included
        ? { included: false, price: l.fullPrice || l.item.unit_price }
        : { included: true, price: 0, fullPrice: l.price },
    );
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
              placeholder="Search product, brand, model, specs…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                // one product found: Enter adds it to the sale (handy with a barcode scanner)
                if (e.key !== 'Enter' || shown.length !== 1) return;
                e.preventDefault();
                if (shown[0].quantity - inCart(shown[0].id) > 0) {
                  addProduct(shown[0]);
                  setQ('');
                }
              }}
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
            {isFree(l) ? (
              <span className="badge paid">Included</span>
            ) : (
              <b>{money(qtyOf(l) * (Number(l.price) || 0))}</b>
            )}
            <div className="ctl">
              {l.serials ? (
                <button className="small" onClick={() => setPicking({ item: l.item, included: Boolean(l.included) })}>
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
              {!l.included && (
                <>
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
                </>
              )}
              <button
                type="button"
                className={`small free-btn ${l.included ? 'on' : ''}`}
                aria-pressed={Boolean(l.included)}
                onClick={() => toggleIncluded(l)}
                title="Included in the package: it leaves stock but the customer pays nothing for it"
              >
                <Gift />
                Included
              </button>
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

        <button
          type="button"
          className="small add-included"
          onClick={() => setAddingIncluded(true)}
          title="A mouse, bag or cable given with the package: it leaves stock, and no price shows"
        >
          <Gift />
          Add included item
        </button>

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
          item={picking.item}
          exclude={cart.flatMap((l) => (l.serials || []).map((s) => s.id))}
          onPick={(chosen) => addSerials(picking.item, chosen, picking.included)}
          onClose={() => setPicking(null)}
        />
      )}
      {addingIncluded && (
        <IncludedPicker
          products={catalog}
          matches={matches}
          left={(p) => p.quantity - inCart(p.id)}
          added={(p) =>
            cart.filter((l) => sameLine(l, p, true)).reduce((t, l) => t + qtyOf(l), 0)
          }
          onAdd={(p) => addProduct(p, true)}
          onClose={() => setAddingIncluded(false)}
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

/** Choose what goes with the package (mouse, bag, cable). Prices are never shown here. */
function IncludedPicker({ products, matches, left, added, onAdd, onClose }) {
  const [q, setQ] = useState('');
  const shown = products.filter((p) => matches(p, q));
  return (
    <Modal title="Add included item" onClose={onClose}>
      <p className="hint" style={{ marginTop: 0 }}>
        Given with the package: it leaves stock and the receipt says “Included”, with no price.
      </p>
      <input
        type="search"
        placeholder="Search mouse, bag, cable…"
        aria-label="Search product"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (shown.length === 1 && left(shown[0]) > 0) {
            onAdd(shown[0]);
            setQ('');
          }
        }}
      />
      <div className="inc-list">
        {shown.length === 0 && <p className="hint">No products found.</p>}
        {shown.map((p) => {
          const n = left(p);
          const has = added(p);
          return (
            <button key={p.id} type="button" disabled={n <= 0} onClick={() => onAdd(p)}>
              <span>
                <b>{p.name}</b>
                <small>{n > 0 ? `${n} ${p.unit} left` : 'Out of stock'}</small>
              </span>
              {has > 0 && <span className="badge paid">{has} included</span>}
              <Plus />
            </button>
          );
        })}
      </div>
      <div className="row end">
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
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

const RANGES = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['last', 'Last month'],
  ['year', 'This year'],
  ['all', 'All time'],
];
// [from, to] for a quick range, in the shop's calendar days
function rangeDates(id) {
  const t = todayStr();
  const d = new Date(t + 'T12:00:00');
  const f = (x) => x.toLocaleDateString('en-CA');
  if (id === 'today') return [t, t];
  if (id === 'week') {
    const x = new Date(d);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // back to Monday
    return [f(x), t];
  }
  if (id === 'month') return [t.slice(0, 8) + '01', t];
  if (id === 'last')
    return [
      f(new Date(d.getFullYear(), d.getMonth() - 1, 1, 12)),
      f(new Date(d.getFullYear(), d.getMonth(), 0, 12)),
    ];
  if (id === 'year') return [t.slice(0, 5) + '01-01', t];
  return ['2000-01-01', t];
}
const STATUSES = [
  ['all', 'All'],
  ['paid', 'Paid'],
  ['credit', 'On credit'],
  ['voided', 'Voided'],
];
const saleStatus = (r) => (r.voided ? 'voided' : r.paid < r.total ? 'credit' : 'paid');
const initials = (name) =>
  (name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '—';

function History({ initialQuery }) {
  const { me, money, toast, refresh, shop } = useApp();
  const monthStart = todayStr().slice(0, 8) + '01';
  const [from, setFrom] = useState(initialQuery ? '2000-01-01' : monthStart);
  const [to, setTo] = useState(todayStr());
  const [q, setQ] = useState(initialQuery || '');
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState('all');
  const canChange = canEdit(me, 'sales');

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
        `Delete ${r.receipt_no} for good?${r.voided ? '' : ' Its items go back into stock and any credit from it is removed.'} The admin can restore it from Activity within 72 hours.`,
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

  const shown = status === 'all' ? rows : rows.filter((r) => saleStatus(r) === status);
  const live = shown.filter((r) => !r.voided);
  const totals = live.reduce((t, r) => ({ total: t.total + r.total, paid: t.paid + r.paid }), {
    total: 0,
    paid: 0,
  });
  const owed = live.reduce((t, r) => t + Math.max(0, r.total - r.paid), 0);
  const onCredit = live.filter((r) => r.paid < r.total).length;
  const itemsSold = live.reduce((t, r) => t + (Number(r.items_count) || 0), 0);
  const avg = live.length ? totals.total / live.length : 0;
  const voidedCount = rows.filter((r) => r.voided).length;
  const byMethod = Object.values(
    live.reduce((m, r) => {
      const k = r.payment_method || 'Other';
      m[k] = m[k] || { method: k, count: 0, amount: 0 };
      m[k].count++;
      m[k].amount += r.total;
      return m;
    }, {}),
  ).sort((a, b) => b.amount - a.amount);
  const range = RANGES.find(([id]) => {
    const [f, t] = rangeDates(id);
    return f === from && t === to;
  })?.[0];
  const pick = (id) => {
    const [f, t] = rangeDates(id);
    setFrom(f);
    setTo(t);
  };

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
    const rangeName = RANGES.find(([id]) => id === range)?.[1];
    const footer = columns.map(() => '');
    const at = (label) => columns.findIndex((c) => c.label === label);
    footer[0] = `${live.length} sale(s)`;
    footer[at('Items')] = esc(sum('items_count'));
    footer[at('Total')] = esc(money(totals.total));
    footer[at('Paid')] = esc(money(totals.paid));
    footer[at('Balance')] = esc(money(Math.max(0, totals.total - totals.paid)));
    const voided = shown.length - live.length;
    printList({
      shop,
      title: 'SALES HISTORY',
      landscape: true,
      subtitle: [
        rangeName,
        rangeName === 'All time' ? null : from === to ? from : `${from} → ${to}`,
        status !== 'all' && STATUSES.find(([id]) => id === status)[1],
        q && `“${q}”`,
      ]
        .filter(Boolean)
        .join(' · '),
      fileName: `Sales history ${from}${from === to ? '' : ` to ${to}`}`,
      summary: [
        { label: 'Sales', value: money(totals.total), note: `${live.length} sale(s) · avg ${money(avg)}` },
        { label: 'Money received', value: money(totals.paid) },
        { label: 'Still owed', value: money(owed), note: `${onCredit} on credit` },
        { label: 'Items sold', value: String(itemsSold), note: voided ? `${voided} voided not counted` : '' },
      ],
      breakdowns: byMethod.length
        ? [
            {
              title: 'By payment method',
              rows: byMethod.map((m) => [`${m.method} (${m.count})`, money(m.amount)]),
            },
          ]
        : [],
      columns,
      rows: shown.map((r) => ({ ...r, __muted: Boolean(r.voided) })),
      footer,
      note: voided
        ? `${voided} voided sale(s) are shown crossed out and not counted in the totals.`
        : '',
    });
  }

  return (
    <>
      <div className="card sh-bar">
        <div className="sh-row">
          <div className="search-inline sh-search">
            <Search />
            <input
              type="search"
              placeholder="Receipt, customer, phone, product or serial…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search sales"
            />
          </div>
          <div className="sh-dates">
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              aria-label="From"
            />
            <span aria-hidden="true">→</span>
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              aria-label="To"
            />
          </div>
          <button
            className="primary"
            onClick={printSales}
            disabled={!shown.length}
            title="Print the sales shown"
          >
            <Printer />
            Print / PDF
          </button>
        </div>
        <div className="sh-row">
          <div className="sh-chips" role="group" aria-label="Period">
            {RANGES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`sh-chip ${range === id ? 'on' : ''}`}
                aria-pressed={range === id}
                onClick={() => pick(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="segmented sh-status" role="group" aria-label="Status">
            {STATUSES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={status === id ? 'on' : ''}
                aria-pressed={status === id}
                onClick={() => setStatus(id)}
              >
                {label}
                {id === 'voided' && voidedCount > 0 && <span className="sh-count">{voidedCount}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">
            <span className="kpi-ico t-green" aria-hidden="true">
              <ShoppingBag />
            </span>
            Sales
          </div>
          <div className="value">{money(totals.total)}</div>
          <div className="note">
            {live.length} sale(s) · avg {money(avg)}
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">
            <span className="kpi-ico t-teal" aria-hidden="true">
              <Wallet />
            </span>
            Money received
          </div>
          <div className="value">{money(totals.paid)}</div>
          <div className="note">
            {totals.total ? Math.round((totals.paid / totals.total) * 100) : 0}% of sales collected
          </div>
        </div>
        <div className="card kpi-plain">
          <div className="label">
            <span className="kpi-ico t-amber" aria-hidden="true">
              <HandCoins />
            </span>
            Still owed
          </div>
          <div className="value">{money(owed)}</div>
          <div className="note">{onCredit} sale(s) on credit</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">
            <span className="kpi-ico t-slate" aria-hidden="true">
              <Package />
            </span>
            Items sold
          </div>
          <div className="value">{itemsSold.toLocaleString()}</div>
          <div className="note">
            {voidedCount ? `${voidedCount} voided sale(s) not counted` : 'No voided sales'}
          </div>
        </div>
      </div>

      {byMethod.length > 0 && (
        <div className="card sh-methods">
          <span className="sh-methods-title">By payment method</span>
          <div className="sh-methods-bar" aria-hidden="true">
            {byMethod.map((m, i) => (
              <span
                key={m.method}
                style={{ flexGrow: m.amount || 0.0001, background: `var(--m${i % 5})` }}
                title={`${m.method}: ${money(m.amount)}`}
              />
            ))}
          </div>
          <ul>
            {byMethod.map((m, i) => (
              <li key={m.method}>
                <i style={{ background: `var(--m${i % 5})` }} aria-hidden="true" />
                {m.method} <small>({m.count})</small>
                <b>{money(m.amount)}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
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
              <th className="num">Balance</th>
              <th>Method</th>
              <th>By</th>
              <th>Status</th>
              {(canChange || canDelete(me)) && <th></th>}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={11}>
                {rows.length ? 'No sales with this status.' : 'No sales found for these dates.'}
              </Empty>
            )}
            {shown.map((r) => (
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
                  <span className="sh-cust">
                    <span className="sh-avatar" aria-hidden="true">
                      {r.customer_name ? initials(r.customer_name) : <UserRound />}
                    </span>
                    <span>
                      {r.customer_name || 'Walk-in customer'}
                      <span className="sub">{r.customer_phone}</span>
                    </span>
                  </span>
                </td>
                <td className="num">{r.items_count}</td>
                <td className="num">
                  <b>{money(r.total)}</b>
                </td>
                <td className="num">{money(r.paid)}</td>
                <td className={`num ${!r.voided && r.total - r.paid > 0 ? 'neg' : 'muted'}`}>
                  {money(Math.max(0, r.total - r.paid))}
                </td>
                <td>{r.payment_method && <span className="sh-method">{r.payment_method}</span>}</td>
                <td>{r.user_name}</td>
                <td>
                  <Badge status={saleStatus(r)} />
                </td>
                {(canChange || canDelete(me)) && (
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    {canChange && (
                      <button className="small" title="Edit" onClick={() => setEditing(r)}>
                        <Pencil />
                      </button>
                    )}
                    {canDelete(me) && (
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
                <td className="num">{money(owed)}</td>
                <td colSpan={canChange || canDelete(me) ? 4 : 3}></td>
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
