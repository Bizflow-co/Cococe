import { useEffect, useMemo, useState } from 'react';
import { Plus, X, CalendarRange, IdCard, Upload, Trash2 } from 'lucide-react';
import { api, todayStr, useApp, resizeImage } from '../lib.js';
import { Modal } from './ui.jsx';

const key = () => Math.random().toString(36).slice(2);
const newLine = () => ({ key: key(), item_id: '', qty: 1, unit_price: '', serial_ids: [] });
const newInst = (patch = {}) => ({
  key: key(),
  label: '',
  due_date: '',
  amount: '',
  remark: '',
  ...patch,
});

const DEVICE_LABEL = {
  computer: 'Laptop Computer',
  phone: 'Smartphone',
  tablet: 'Tablet',
  watch: 'Smart Watch',
  screen: 'TV / Monitor',
  other: 'Electronic Device',
};
const CONDITION_TEXT = {
  new: 'Brand New',
  refurbished: 'Refurbished · Tested & Working Order',
  used: 'Used · Tested & Working Order',
};
export const ID_TYPE_LABEL = { national_id: 'National ID', passport: 'Passport' };

/** "2026-11-20" + n months, keeping the day of the month where possible. */
function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  const out = new Date(y, m - 1 + n, Math.min(d, last));
  return out.toLocaleDateString('en-CA');
}

/** The equipment row printed on the agreement, built from the chosen product (staff can still edit it). */
function equipmentFor(item, serials) {
  return {
    key: key(),
    item_id: item.id,
    description: DEVICE_LABEL[item.device_type] || item.category || 'Equipment',
    make_model: [item.brand, item.model].filter(Boolean).join(' ') || item.name,
    generation: [item.cpu, item.ram && `${item.ram} RAM`, item.storage].filter(Boolean).join(' · '),
    serial: serials.join(', '),
    condition: CONDITION_TEXT[item.item_condition] || 'Tested & Working Order',
  };
}

/**
 * New installment sale (or edit of the contract details). Follows the paper agreement:
 * seller, buyer + ID document, equipment, price & payment schedule, terms, witness.
 */
export default function InstallmentForm({ plan, onClose, onSaved }) {
  const { money, toast, feature, shop } = useApp();
  const editing = Boolean(plan);
  const methods = (shop.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const [catalog, setCatalog] = useState([]);
  const [serials, setSerials] = useState({});
  const [lines, setLines] = useState([newLine()]);
  const [equipment, setEquipment] = useState(
    plan?.equipment?.map((e) => ({ ...e, key: key() })) || [],
  );
  const [f, setF] = useState(() => ({
    seller_rep: shop.director_name || '',
    seller_title: shop.director_title || 'Managing Director',
    buyer_name: '',
    buyer_phone: '',
    buyer_email: '',
    buyer_address: '',
    id_type: 'national_id',
    id_number: '',
    date_of_birth: '',
    sex: '',
    nationality: '',
    place_of_issue: '',
    id_image: '',
    id_image_back: '',
    discount: '',
    deposit: 0,
    deposit_method: methods[0] || 'Cash',
    deposit_ref: '',
    warranty: '',
    terms: '',
    witness_name: '',
    witness_contact: '',
    notes: '',
    ...(plan || {}),
  }));
  const [schedule, setSchedule] = useState(() =>
    plan
      ? plan.schedule
          .filter((r) => r.seq > 0)
          .map((r) =>
            newInst({
              label: r.label,
              due_date: r.due_date,
              amount: r.amount,
              remark: r.remark || '',
            }),
          )
      : [newInst(), newInst()],
  );
  const [plan2, setPlan2] = useState({ count: 2, first: addMonths(todayStr(), 1) });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    if (editing) return;
    api('/catalog')
      .then((r) => setCatalog(r.filter((i) => i.quantity > 0)))
      .catch((e) => setError(e.message));
    api('/installments/defaults')
      .then((d) =>
        setF((x) => ({ ...x, terms: x.terms || d.terms, warranty: x.warranty || d.warranty })),
      )
      .catch(() => {});
  }, [editing]);
  const byId = useMemo(() => Object.fromEntries(catalog.map((i) => [String(i.id), i])), [catalog]);
  const tracks = (item) => feature('serials') && item?.track_serials;

  /* ---------- products ---------- */
  function setLine(k, patch) {
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== k) return l;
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

  // Keep the equipment table in step with the chosen products (and their serial numbers).
  useEffect(() => {
    if (editing) return;
    setEquipment((eq) =>
      filled.map((l) => {
        const item = byId[l.item_id];
        const sns = (serials[item.id] || [])
          .filter((s) => l.serial_ids.includes(s.id))
          .map((s) => s.serial);
        const auto = equipmentFor(item, sns);
        const prev = eq.find((e) => e.line === l.key && e.item_id === item.id);
        return prev
          ? { ...prev, serial: prev.serialEdited ? prev.serial : auto.serial }
          : { ...auto, line: l.key };
      }),
    );
  }, [lines, serials, catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  const setEq = (k, patch) =>
    setEquipment((eq) => eq.map((e) => (e.key === k ? { ...e, ...patch } : e)));

  /* ---------- money ---------- */
  const subtotal = filled.reduce((t, l) => t + qtyOf(l) * (Number(l.unit_price) || 0), 0);
  const total = editing ? plan.total : Math.max(0, subtotal - (Number(f.discount) || 0));
  const deposit = editing ? plan.deposit : Number(f.deposit) || 0;
  const toSchedule = Math.max(0, total - deposit);
  const scheduled = schedule.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const diff = Math.round((toSchedule - scheduled) * 100) / 100;

  function splitEvenly() {
    const n = Math.max(1, Math.min(36, Number(plan2.count) || 1));
    if (!plan2.first) return setError('Choose the date of the first installment');
    const each = Math.floor(toSchedule / n);
    setSchedule(
      Array.from({ length: n }, (_, i) =>
        newInst({
          due_date: addMonths(plan2.first, i),
          amount: i === n - 1 ? Math.round((toSchedule - each * (n - 1)) * 100) / 100 : each,
          remark: i === n - 1 ? 'Final balance completion' : '',
        }),
      ),
    );
    setError('');
  }
  const setInst = (k, patch) =>
    setSchedule((s) => s.map((r) => (r.key === k ? { ...r, ...patch } : r)));

  /* ---------- ID pictures ---------- */
  async function pickImage(field, file) {
    if (!file) return;
    try {
      const img = await resizeImage(file, 1400);
      setF((x) => ({ ...x, [field]: img }));
    } catch (e) {
      setError(e.message);
    }
  }

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!editing) {
      if (!filled.length) return setError('Choose the product(s) being sold');
      const noSerial = filled.find((l) => tracks(byId[l.item_id]) && !l.serial_ids.length);
      if (noSerial) return setError(`Tick the serial number for ${byId[noSerial.item_id].name}`);
      if (deposit >= total)
        return setError('The deposit covers the whole price. Use a normal sale instead.');
    }
    if (!f.id_image) return setError(`Upload a picture of the buyer's ${ID_TYPE_LABEL[f.id_type]}`);
    if (Math.abs(diff) > 0.009)
      return setError(
        `The installments must add up to ${money(toSchedule)} (they are ${money(scheduled)})`,
      );
    setBusy(true);
    const body = {
      ...f,
      equipment: equipment.map(({ description, make_model, generation, serial, condition }) => ({
        description,
        make_model,
        generation,
        serial,
        condition,
      })),
      schedule: schedule.map(({ label, due_date, amount, remark }) => ({
        label,
        due_date,
        amount: Number(amount),
        remark,
      })),
    };
    try {
      let saved;
      if (editing) {
        saved = await api('/installments/' + plan.id, { method: 'PUT', body });
        toast('Agreement updated');
      } else {
        body.items = filled.map((l) =>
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
        );
        saved = await api('/installments', { method: 'POST', body });
        toast(
          `Installment sale ${saved.contract_no} saved · receipt ${saved.receipt_no} · products taken out of stock`,
        );
      }
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const idLabel = ID_TYPE_LABEL[f.id_type];

  return (
    <Modal
      title={editing ? `Edit agreement ${plan.contract_no}` : 'New installment sale'}
      onClose={onClose}
      wide
    >
      <form onSubmit={save} className="inst-form">
        {!editing && (
          <p className="hint" style={{ marginTop: 0 }}>
            The products leave stock now and a sale receipt is made. The unpaid balance is added to{' '}
            <b>Credits</b> (money owed to you) and follows this payment schedule.
          </p>
        )}

        <h3 className="form-section">1. The seller</h3>
        <div className="grid2">
          <label>
            Company
            <input value={shop.shop_name || ''} disabled />
          </label>
          <label>
            TIN
            <input value={shop.shop_tin || ''} disabled />
          </label>
          <label>
            Representative
            <input value={f.seller_rep} onChange={set('seller_rep')} placeholder="Full names" />
          </label>
          <label>
            Title
            <input
              value={f.seller_title}
              onChange={set('seller_title')}
              placeholder="Managing Director"
            />
          </label>
        </div>

        <h3 className="form-section">2. The buyer</h3>
        <div className="grid2">
          <label style={{ gridColumn: '1 / -1' }}>
            Full names *
            <input required autoFocus value={f.buyer_name} onChange={set('buyer_name')} />
          </label>
          <label>
            Phone number
            <input
              type="tel"
              value={f.buyer_phone}
              onChange={set('buyer_phone')}
              placeholder="+250 7…"
            />
          </label>
          <label>
            Email
            <input type="email" value={f.buyer_email} onChange={set('buyer_email')} />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            Address
            <input
              value={f.buyer_address}
              onChange={set('buyer_address')}
              placeholder="District / Sector / Cell"
            />
          </label>
          <label>
            Identity document *
            <select value={f.id_type} onChange={set('id_type')}>
              <option value="national_id">National ID</option>
              <option value="passport">Passport</option>
            </select>
          </label>
          <label>
            {f.id_type === 'passport' ? 'Passport No' : 'National ID No'} *
            <input required value={f.id_number} onChange={set('id_number')} />
          </label>
          <label>
            Date of birth
            <input
              type="date"
              value={f.date_of_birth || ''}
              onChange={set('date_of_birth')}
              max={todayStr()}
            />
          </label>
          <label>
            Sex
            <select value={f.sex || ''} onChange={set('sex')}>
              <option value="">—</option>
              <option value="F">Female (F)</option>
              <option value="M">Male (M)</option>
            </select>
          </label>
          {f.id_type === 'passport' && (
            <label>
              Nationality
              <input value={f.nationality || ''} onChange={set('nationality')} />
            </label>
          )}
          <label>
            Place of issue
            <input
              value={f.place_of_issue || ''}
              onChange={set('place_of_issue')}
              placeholder="e.g. Nyarugenge / Nyakabanda"
            />
          </label>
        </div>

        <div className="id-uploads">
          <IdUpload
            label={`${idLabel} picture (front) *`}
            value={f.id_image}
            onPick={(file) => pickImage('id_image', file)}
            onClear={() => setF((x) => ({ ...x, id_image: '' }))}
          />
          <IdUpload
            label={f.id_type === 'passport' ? 'Other page (optional)' : 'Back of the ID (optional)'}
            value={f.id_image_back}
            onPick={(file) => pickImage('id_image_back', file)}
            onClear={() => setF((x) => ({ ...x, id_image_back: '' }))}
          />
        </div>

        {!editing && (
          <>
            <h3 className="form-section">Products sold</h3>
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
                    <select
                      value={l.item_id}
                      onChange={(e) => setLine(l.key, { item_id: e.target.value })}
                      aria-label="Product"
                    >
                      <option value="">Choose a product…</option>
                      {catalog.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} · {i.quantity} {i.unit} left
                        </option>
                      ))}
                    </select>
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
            <button
              type="button"
              className="small"
              style={{ marginTop: 8 }}
              onClick={() => setLines((ls) => [...ls, newLine()])}
            >
              <Plus />
              Add product
            </button>
          </>
        )}

        <h3 className="form-section">Equipment specification (printed on the agreement)</h3>
        {equipment.length === 0 && (
          <p className="hint">Choose a product above; its details appear here.</p>
        )}
        {equipment.length > 0 && (
          <div className="inst-eq">
            <div className="inst-eq-row head">
              <span>Item description</span>
              <span>Model &amp; make</span>
              <span>Generation / specs</span>
              <span>Serial number (S/N)</span>
              <span>Condition</span>
            </div>
            {equipment.map((e) => (
              <div key={e.key} className="inst-eq-row">
                <input
                  aria-label="Item description"
                  value={e.description}
                  onChange={(ev) => setEq(e.key, { description: ev.target.value })}
                />
                <input
                  aria-label="Model and make"
                  value={e.make_model}
                  onChange={(ev) => setEq(e.key, { make_model: ev.target.value })}
                />
                <input
                  aria-label="Generation"
                  value={e.generation}
                  placeholder="11th Gen Processor"
                  onChange={(ev) => setEq(e.key, { generation: ev.target.value })}
                />
                <input
                  aria-label="Serial number"
                  value={e.serial}
                  onChange={(ev) => setEq(e.key, { serial: ev.target.value, serialEdited: true })}
                />
                <input
                  aria-label="Condition"
                  value={e.condition}
                  onChange={(ev) => setEq(e.key, { condition: ev.target.value })}
                />
              </div>
            ))}
          </div>
        )}

        <h3 className="form-section">Price &amp; payment schedule</h3>
        <div className="grid2">
          {!editing && (
            <>
              <label>
                Discount
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={f.discount}
                  onChange={set('discount')}
                  placeholder="0"
                />
              </label>
              <label>
                Total agreed sale price
                <input value={money(total)} disabled />
              </label>
              <label>
                Upfront / advance deposit (paid now)
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={f.deposit}
                  onChange={set('deposit')}
                />
                <small className="help">0 = no upfront payment.</small>
              </label>
              <label>
                Deposit paid with
                <select
                  value={f.deposit_method}
                  onChange={set('deposit_method')}
                  disabled={!deposit}
                >
                  {methods.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              {deposit > 0 && (
                <label>
                  Deposit reference (optional)
                  <input
                    value={f.deposit_ref}
                    onChange={set('deposit_ref')}
                    placeholder="MoMo / bank ref"
                  />
                </label>
              )}
            </>
          )}
          {editing && (
            <>
              <label>
                Total agreed sale price
                <input value={money(total)} disabled />
              </label>
              <label>
                Deposit paid at signing
                <input value={money(deposit)} disabled />
              </label>
            </>
          )}
        </div>

        <div className="inst-split">
          <CalendarRange />
          <span>
            Split <b>{money(toSchedule)}</b> into
          </span>
          <input
            type="number"
            min="1"
            max="36"
            value={plan2.count}
            onChange={(e) => setPlan2((p) => ({ ...p, count: e.target.value }))}
            aria-label="Number of installments"
          />
          <span>monthly installments, first on</span>
          <input
            type="date"
            value={plan2.first}
            min={todayStr()}
            onChange={(e) => setPlan2((p) => ({ ...p, first: e.target.value }))}
            aria-label="First installment date"
          />
          <button type="button" className="small" onClick={splitEvenly}>
            Fill schedule
          </button>
        </div>

        <div className="inst-sched">
          <div className="inst-sched-row head">
            <span>Payment stage</span>
            <span>Due date</span>
            <span>Amount</span>
            <span>Remarks</span>
            <span />
          </div>
          {schedule.map((r, i) => (
            <div key={r.key} className="inst-sched-row">
              <input
                aria-label="Payment stage"
                value={r.label}
                placeholder={
                  i === schedule.length - 1 && schedule.length > 1
                    ? 'Final Installment'
                    : `Installment ${i + 1}`
                }
                onChange={(e) => setInst(r.key, { label: e.target.value })}
              />
              <input
                type="date"
                required
                aria-label="Due date"
                value={r.due_date}
                onChange={(e) => setInst(r.key, { due_date: e.target.value })}
              />
              <input
                type="number"
                required
                min="0.01"
                step="any"
                aria-label="Amount"
                value={r.amount}
                onChange={(e) => setInst(r.key, { amount: e.target.value })}
              />
              <input
                aria-label="Remarks"
                value={r.remark}
                placeholder="Payment via Bank / MoMo"
                onChange={(e) => setInst(r.key, { remark: e.target.value })}
              />
              <button
                type="button"
                className="small ghost danger"
                aria-label="Remove installment"
                disabled={schedule.length === 1}
                onClick={() => setSchedule((s) => s.filter((x) => x.key !== r.key))}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="small"
              onClick={() => setSchedule((s) => [...s, newInst()])}
            >
              <Plus />
              Add installment
            </button>
            <span className={Math.abs(diff) > 0.009 ? 'inst-diff bad' : 'inst-diff ok'}>
              Scheduled {money(scheduled)} of {money(toSchedule)}
              {Math.abs(diff) > 0.009 && (
                <> · {diff > 0 ? `${money(diff)} not scheduled yet` : `${money(-diff)} too much`}</>
              )}
            </span>
          </div>
        </div>

        <h3 className="form-section">Terms &amp; conditions</h3>
        <label>
          Warranty
          <input
            value={f.warranty || ''}
            onChange={set('warranty')}
            placeholder="1-year technical warranty"
          />
        </label>
        <label>
          Terms (one per line, printed as a numbered list)
          <textarea rows={6} value={f.terms || ''} onChange={set('terms')} />
        </label>

        <h3 className="form-section">Witness</h3>
        <div className="grid2">
          <label>
            Name
            <input value={f.witness_name || ''} onChange={set('witness_name')} />
          </label>
          <label>
            Tel / ID
            <input value={f.witness_contact || ''} onChange={set('witness_contact')} />
          </label>
        </div>
        <label>
          Internal note (not printed)
          <input value={f.notes || ''} onChange={set('notes')} />
        </label>

        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Save installment sale'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdUpload({ label, value, onPick, onClear }) {
  return (
    <div className="id-upload">
      <span className="id-upload-label">{label}</span>
      {value ? (
        <div className="id-upload-preview">
          <img src={value} alt="" />
          <div className="row">
            <label className="button small">
              <Upload />
              Replace
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => onPick(e.target.files?.[0])}
              />
            </label>
            <button type="button" className="small danger" onClick={onClear}>
              <Trash2 />
              Remove
            </button>
          </div>
        </div>
      ) : (
        <label className="id-upload-drop">
          <IdCard />
          <b>Upload or take a photo</b>
          <small>JPG or PNG. The photo is resized automatically.</small>
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => onPick(e.target.files?.[0])}
          />
        </label>
      )}
    </div>
  );
}
