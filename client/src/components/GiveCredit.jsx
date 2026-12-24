import { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { api, todayStr, useApp } from '../lib.js';
import { Modal } from './ui.jsx';
import ProductSearch from './ProductSearch.jsx';

const newLine = () => ({
  key: Math.random().toString(36).slice(2),
  item_id: '',
  qty: 1,
  unit_price: '',
  serial_ids: [],
});

/**
 * Credits › "Give products on credit": products leave stock now, the customer pays later.
 * It is saved as a sale with nothing paid; it only counts in sales once paid and verified.
 */
export default function GiveCredit({ onClose, onSaved }) {
  const { money, toast, feature, shop } = useApp();
  const methods = (shop?.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const [catalog, setCatalog] = useState([]);
  const [serials, setSerials] = useState({}); // item_id -> available serials
  const [lines, setLines] = useState([newLine()]);
  const [c, setC] = useState({
    customer_name: '',
    customer_phone: '',
    due_date: '',
    note: '',
    paid: '',
    payment_method: methods[0] || 'Cash',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // people already saved: picking a known name fills in their phone
  const [people, setPeople] = useState([]);
  useEffect(() => {
    api('/people')
      .then(setPeople)
      .catch(() => {});
  }, []);
  const pickName = (e) => {
    const v = e.target.value;
    const p = people.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
    setC((o) => ({ ...o, customer_name: v, ...(p?.phone && { customer_phone: p.phone }) }));
  };
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    api('/catalog')
      .then((r) => setCatalog(r.filter((i) => i.quantity > 0)))
      .catch((e) => setError(e.message));
  }, []);
  const byId = useMemo(() => Object.fromEntries(catalog.map((i) => [String(i.id), i])), [catalog]);
  const tracks = (item) => feature('serials') && item?.track_serials;

  function setLine(key, patch) {
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        if (patch.item_id !== undefined) {
          const item = byId[patch.item_id];
          next.unit_price = item ? item.unit_price : '';
          next.serial_ids = [];
          next.qty = 1;
          if (tracks(item) && !serials[item.id]) {
            api(`/catalog/${item.id}/serials`)
              .then((s) => setSerials((m) => ({ ...m, [item.id]: s })))
              .catch(() => {});
          }
        }
        return next;
      }),
    );
  }
  const toggleSerial = (l, id) =>
    setLine(l.key, {
      serial_ids: l.serial_ids.includes(id)
        ? l.serial_ids.filter((x) => x !== id)
        : [...l.serial_ids, id],
    });

  const qtyOf = (l) => (tracks(byId[l.item_id]) ? l.serial_ids.length : Number(l.qty) || 0);
  const filled = lines.filter((l) => l.item_id);
  const total = filled.reduce((t, l) => t + qtyOf(l) * (Number(l.unit_price) || 0), 0);
  const paidNow = Math.max(0, Number(c.paid) || 0);
  const onCredit = Math.max(0, total - paidNow);
  const set = (k) => (e) => setC((x) => ({ ...x, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!filled.length) return setError('Choose at least one product');
    const noSerial = filled.find((l) => tracks(byId[l.item_id]) && !l.serial_ids.length);
    if (noSerial) return setError(`Tick the serial number(s) for ${byId[noSerial.item_id].name}`);
    if (paidNow >= total)
      return setError('The customer is paying everything now. Record it as a normal sale instead.');
    setBusy(true);
    try {
      const sale = await api('/credits/give', {
        method: 'POST',
        body: {
          ...c,
          paid: paidNow,
          items: filled.map((l) =>
            tracks(byId[l.item_id])
              ? {
                  item_id: Number(l.item_id),
                  serial_ids: l.serial_ids,
                  unit_price: Number(l.unit_price) || 0,
                }
              : {
                  item_id: Number(l.item_id),
                  qty: Number(l.qty),
                  unit_price: Number(l.unit_price) || 0,
                },
          ),
        },
      });
      toast(
        `Credit saved (${sale.receipt_no}) — ${paidNow > 0 ? `${money(paidNow)} paid now, ` : ''}${money(onCredit)} on credit`,
      );
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Give products on credit" onClose={onClose} wide>
      <form onSubmit={save}>
        <p className="hint" style={{ marginTop: 0 }}>
          The products leave stock now. What the customer pays now counts in today's income; each
          later payment counts on the day it is paid. When the credit is fully paid, an admin or
          accountant verifies it.
        </p>
        <div className="grid2">
          <label>
            Customer name *
            <input
              required
              autoFocus
              value={c.customer_name}
              onChange={pickName}
              list="give-credit-people"
              placeholder={people.length ? 'Type a name or pick someone saved…' : undefined}
            />
            <datalist id="give-credit-people">
              {people.map((p) => (
                <option key={p.name} value={p.name} />
              ))}
            </datalist>
          </label>
          <label>
            Phone
            <input value={c.customer_phone} onChange={set('customer_phone')} />
          </label>
          <label>
            Date &amp; time given
            <input
              readOnly
              disabled
              value={now.toLocaleString('en-GB')}
              title="Set automatically when you save — can't be changed"
            />
            <small className="help">Set automatically, can't be changed.</small>
          </label>
          <label>
            Date of payment *{' '}
            <input
              type="date"
              required
              min={todayStr()}
              value={c.due_date}
              onChange={set('due_date')}
            />
            <small className="help">The day the customer will pay.</small>
          </label>
        </div>

        <h3 className="form-section">Products</h3>
        <div className="credit-lines">
          <div className="credit-line head">
            <span>Product</span>
            <span>Quantity</span>
            <span>Price (each)</span>
            <span>Total</span>
            <span />
          </div>
          {lines.map((l) => {
            const item = byId[l.item_id];
            const ser = tracks(item);
            return (
              <div key={l.key} className="credit-line">
                <ProductSearch
                  catalog={catalog}
                  value={l.item_id}
                  onPick={(id) => setLine(l.key, { item_id: id })}
                />
                {ser ? (
                  <span className="sub">{l.serial_ids.length} selected</span>
                ) : (
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    max={item?.quantity}
                    value={l.qty}
                    aria-label="Quantity"
                    onChange={(e) => setLine(l.key, { qty: e.target.value })}
                    disabled={!item}
                  />
                )}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={l.unit_price}
                  aria-label="Price"
                  disabled={!item}
                  onChange={(e) => setLine(l.key, { unit_price: e.target.value })}
                />
                <b className="num">{money(qtyOf(l) * (Number(l.unit_price) || 0))}</b>
                <button
                  type="button"
                  className="small ghost danger"
                  aria-label="Remove line"
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                >
                  <X />
                </button>
                {ser && (
                  <div className="credit-serials">
                    {(serials[item.id] || []).length === 0 && (
                      <span className="sub">No serial numbers in stock for this product.</span>
                    )}
                    {(serials[item.id] || []).map((s) => (
                      <label key={s.id} className="tag-check">
                        <input
                          type="checkbox"
                          checked={l.serial_ids.includes(s.id)}
                          onChange={() => toggleSerial(l, s.id)}
                        />
                        {s.serial}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="hint" style={{ margin: '6px 0 0' }}>
          Including something in the package, like a mouse or a cable? Add it and set its price to 0.
        </p>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <button
            type="button"
            className="small"
            onClick={() => setLines((ls) => [...ls, newLine()])}
          >
            <Plus />
            Add product
          </button>
          <b style={{ fontSize: 16 }}>Total: {money(total)}</b>
        </div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <label>
            Paid now (upfront)
            <input
              type="number"
              min="0"
              step="any"
              max={total || undefined}
              value={c.paid}
              placeholder="0"
              onChange={set('paid')}
            />
            <small className="help">Counts in today's income. Only the rest goes on credit.</small>
          </label>
          {paidNow > 0 && (
            <label>
              Payment method
              <select value={c.payment_method} onChange={set('payment_method')}>
                {methods.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="row end" style={{ marginTop: 6 }}>
          <b style={{ fontSize: 16 }}>On credit: {money(onCredit)}</b>
        </div>
        <label style={{ marginTop: 10 }}>
          Note (optional)
          <input value={c.note} onChange={set('note')} />
        </label>

        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Give on credit'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
