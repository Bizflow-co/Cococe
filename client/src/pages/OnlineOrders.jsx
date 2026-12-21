import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Package,
  Eye,
  Phone,
  MessageCircle,
  CreditCard,
  CheckCircle2,
  PackageCheck,
  XCircle,
  ExternalLink,
  Truck,
  Pencil,
  Trash2,
  RotateCcw,
  UserRound,
} from 'lucide-react';
import { api, canDelete, canEdit, isAdmin, useApp } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const FILTERS = [
  ['', 'All orders'],
  ['new', 'New'],
  ['paid', 'Paid'],
  ['ready', 'Ready / out for delivery'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
];
const waNumber = (phone) => (phone || '').replace(/\D/g, '');

/** Business › Online orders: orders from the storefront checkout, and customers' requests. */
export default function OnlineOrders({ intent }) {
  const [tab, setTab] = useState('orders');
  const [open, setOpen] = useState(0);
  const loadCount = useCallback(
    () =>
      api('/order-requests')
        .then((r) => setOpen(r.filter((x) => x.status === 'pending' || x.status === 'approved').length))
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    loadCount();
  }, [loadCount, tab]);
  return (
    <>
      <div className="tabs-line">
        <div className="segmented">
          <button className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>
            Orders
          </button>
          <button className={tab === 'requests' ? 'on' : ''} onClick={() => setTab('requests')}>
            Customer requests{open ? ` (${open})` : ''}
          </button>
        </div>
      </div>
      {tab === 'orders' ? (
        <OrdersList key={intent?.n || 'list'} initialQuery={intent?.q} onRequests={() => setTab('requests')} />
      ) : (
        <CustomerRequests onChanged={loadCount} />
      )}
    </>
  );
}

function OrdersList({ initialQuery, onRequests }) {
  const { me, money, toast, refresh } = useApp();
  const edit = canEdit(me, 'orders');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState(initialQuery || '');
  const [product, setProduct] = useState('');
  const [filter, setFilter] = useState('');
  const [openId, setOpenId] = useState(null);
  const [payOpen, setPayOpen] = useState(false);
  const [pick, setPick] = useState(null); // { o, list }: choose serial numbers before completing
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(() => {
    refresh();
    return api('/online-orders')
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [toast, refresh]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  // Every typed word must match: the main box looks at the order and its products, the Product box
  // only at the products ordered.
  const wordsOf = (t) => t.toLowerCase().split(/\s+/).filter(Boolean);
  const qWords = wordsOf(q);
  const pWords = wordsOf(product);
  const shown = rows.filter((o) => {
    if (filter && o.status !== filter) return false;
    const names = o.items.map((i) => i.name).join(' ').toLowerCase();
    if (pWords.length && !o.items.some((i) => pWords.every((w) => i.name.toLowerCase().includes(w))))
      return false;
    const text = [o.order_no, o.customer_name, o.phone, o.payment_ref].join(' ').toLowerCase() + ' ' + names;
    return qWords.every((w) => text.includes(w));
  });
  // product names that appear in orders, for the Product box's suggestions
  const productNames = [...new Set(rows.flatMap((o) => o.items.map((i) => i.name)))].sort((a, b) =>
    a.localeCompare(b),
  );
  const count = (s) => rows.filter((o) => o.status === s).length;
  const open = rows.find((o) => o.id === openId);

  const [noteFor, setNoteFor] = useState(null);

  async function removeOrder(o) {
    const holding = o.stock_taken && !['completed', 'cancelled'].includes(o.status);
    if (
      !(await askConfirm(
        `Delete order ${o.order_no} from ${o.customer_name}?${holding ? ' The stock it is holding goes back on the shelf.' : ''} This can't be undone.`,
      ))
    )
      return;
    try {
      await api('/online-orders/' + o.id, { method: 'DELETE' });
      setRows((r) => r.filter((x) => x.id !== o.id));
      if (openId === o.id) setOpenId(null);
      toast(`${o.order_no} deleted`);
      refresh();
    } catch (e) {
      toast(e.message);
    }
  }

  // `from` = the status this screen shows: the server refuses if someone changed the order meanwhile.
  async function setStatus(o, status, extra = {}) {
    if (busyId) return;
    if (status === 'cancelled' && !await askConfirm(`Cancel order ${o.order_no}?`)) return;
    setBusyId(o.id);
    try {
      if (status === 'completed' && !extra.serials) {
        const list = await api(`/online-orders/${o.id}/serials`);
        if (list.length) {
          setPick({ o, list });
          return;
        }
      }
      const after = await api('/online-orders/' + o.id, {
        method: 'PUT',
        body: { status, from: o.status, ...extra },
      });
      setRows((r) => r.map((x) => (x.id === o.id ? after : x)));
      setPick(null);
      toast(
        status === 'completed' && after.receipt_no
          ? `${o.order_no} completed · sale ${after.receipt_no}`
          : `${o.order_no} marked ${status}`,
      );
      refresh();
    } catch (e) {
      toast(e.message);
      load(); // show what the order is now
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="grid kpis">
        <Kpi label="New" value={count('new')} note="Waiting for payment check" tone="warn" />
        <Kpi
          label="Paid / ready"
          value={count('paid') + count('ready')}
          note="To hand over or deliver"
          tone="ok"
        />
        <Kpi label="Completed" value={count('completed')} note="Delivered or collected" />
        <Kpi
          label="Value of open orders"
          value={money(
            rows
              .filter((o) => ['new', 'paid', 'ready'].includes(o.status))
              .reduce((t, o) => t + o.total, 0),
          )}
          note="New + paid + ready"
        />
      </div>

      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search order, customer, phone, product…"
            title="Order no, customer, phone, transaction ID or product"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="search-inline oo-product">
          <Package />
          <input
            type="search"
            list="oo-products"
            placeholder="Product…"
            aria-label="Show orders with this product"
            value={product}
            onChange={(e) => setProduct(e.target.value)}
          />
          <datalist id="oo-products">
            {productNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          {FILTERS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
              {v ? ` (${count(v)})` : ''}
            </option>
          ))}
        </select>
        {isAdmin(me) && (
          <button onClick={() => setPayOpen(true)}>
            <CreditCard />
            Payment methods
          </button>
        )}
        <a className="btn-link" href="/" target="_blank" rel="noreferrer">
          <ExternalLink />
          View store
        </a>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer</th>
              <th>Items</th>
              <th className="num">Total</th>
              <th>Payment</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={7}>
                {rows.length
                  ? 'No orders match.'
                  : 'No online orders yet. They appear here as soon as a customer checks out on the store.'}
              </Empty>
            )}
            {shown.map((o) => (
              <tr key={o.id}>
                <td>
                  <b
                    role="button"
                    tabIndex={0}
                    style={{ cursor: 'pointer', textDecoration: 'underline dotted' }}
                    title="Open the order"
                    onClick={() => setOpenId(o.id)}
                    onKeyDown={(e) => e.key === 'Enter' && setOpenId(o.id)}
                  >
                    {o.order_no}
                  </b>
                  <span className="sub">{o.created_at}</span>
                </td>
                <td>
                  <b>{o.customer_name}</b>
                  <span className="sub">
                    {o.phone} · {o.fulfilment === 'delivery' ? 'Delivery' : 'Pick up'}
                  </span>
                  {o.account_email && (
                    <span className="sub" title="Customer account">
                      <UserRound style={{ width: 12, height: 12, verticalAlign: -2 }} /> {o.account_email}
                    </span>
                  )}
                </td>
                <td style={{ maxWidth: 150 }}>
                  {o.items.reduce((t, i) => t + i.qty, 0)} item(s)
                  <span
                    className="sub"
                    title={o.items.map((i) => i.name).join(', ')}
                    style={{
                      display: 'block',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {o.items.map((i) => i.name).join(', ')}
                  </span>
                </td>
                <td className="num">
                  <b>{money(o.total)}</b>
                </td>
                <td>
                  {o.payment_label}
                  <span className="sub">
                    {o.payment_ref
                      ? `Ref: ${o.payment_ref}`
                      : o.payment_method === 'card'
                        ? 'Card on collection'
                        : 'No reference yet'}
                  </span>
                </td>
                <td>
                  <Badge status={'o_' + o.status} />
                  {o.receipt_no && <span className="sub">Sale {o.receipt_no}</span>}
                  {o.open_requests > 0 && (
                    <button className="small" style={{ marginTop: 4 }} onClick={onRequests}>
                      <RotateCcw />
                      Customer request
                    </button>
                  )}
                  {o.manual_sale === 1 && o.status !== 'cancelled' && (
                    <span className="sub">Record the sale in Sales (older order)</span>
                  )}
                </td>
                <td className="actions">
                  {edit && o.status === 'new' && (
                    <button
                      className="small"
                      disabled={busyId === o.id}
                      onClick={() => setStatus(o, 'paid')}
                    >
                      <CheckCircle2 />
                      Paid
                    </button>
                  )}
                  {edit && o.status === 'paid' && (
                    <button
                      className="small"
                      disabled={busyId === o.id}
                      onClick={() => setStatus(o, 'ready')}
                    >
                      <Truck />
                      {o.fulfilment === 'delivery' ? 'Sent' : 'Ready'}
                    </button>
                  )}
                  {edit && o.status === 'ready' && (
                    <button
                      className="small"
                      disabled={busyId === o.id}
                      onClick={() => setStatus(o, 'completed')}
                    >
                      <PackageCheck />
                      Done
                    </button>
                  )}
                  <button className="small" onClick={() => setOpenId(o.id)} title="View order">
                    <Eye />
                  </button>
                  {edit && (
                    <button className="small" title="Edit note" onClick={() => setNoteFor(o)}>
                      <Pencil />
                    </button>
                  )}
                  {edit && canDelete(me) && (isAdmin(me) || ['new', 'completed', 'cancelled'].includes(o.status)) && (
                    <button className="small danger" title="Delete" onClick={() => removeOrder(o)}>
                      <Trash2 />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Check the transaction ID in your MoMo / Airtel Money messages before marking an order paid.
        Marking it paid (or ready) takes the products out of stock; cancelling puts them back.
        Marking it done records the sale and receipt automatically — don't record it again in
        Sales.
      </p>

      {noteFor && (
        <FormModal
          title={'Edit ' + noteFor.order_no}
          intro="Status changes are made with the buttons in the list or in the order view."
          fields={[{ name: 'staff_note', label: 'Staff note', type: 'textarea', full: true }]}
          initial={noteFor}
          onClose={() => setNoteFor(null)}
          onSave={async (d) => {
            const after = await api('/online-orders/' + noteFor.id, {
              method: 'PUT',
              body: { staff_note: d.staff_note, from: noteFor.status },
            });
            setRows((r) => r.map((x) => (x.id === noteFor.id ? after : x)));
            toast('Saved');
          }}
        />
      )}

      {pick && (
        <SerialPicker
          pick={pick}
          busy={busyId === pick.o.id}
          onCancel={() => setPick(null)}
          onDone={(serials) => setStatus(pick.o, 'completed', { serials })}
        />
      )}

      {open && (
        <OrderModal
          o={open}
          edit={edit}
          money={money}
          onStatus={setStatus}
          onClose={() => setOpenId(null)}
        />
      )}
      {payOpen && <PaymentSettings onClose={() => setPayOpen(false)} />}
    </section>
  );
}

function OrderModal({ o, edit, money, onStatus, onClose }) {
  const wa = waNumber(o.phone);
  return (
    <Modal wide title={`Order ${o.order_no}`} onClose={onClose}>
      <p className="hint">
        {o.created_at} · <Badge status={'o_' + o.status} />
      </p>
      <div className="grid2" style={{ gap: 14 }}>
        <div className="card" style={{ boxShadow: 'none', border: '1px solid var(--border)' }}>
          <b>{o.customer_name}</b>
          <div className="sub" style={{ marginTop: 4 }}>
            {o.phone}
            {o.email ? ` · ${o.email}` : ''}
          </div>
          <div style={{ marginTop: 8 }}>
            {o.fulfilment === 'delivery' ? (
              <>
                Delivery to: <b>{o.address}</b>
              </>
            ) : (
              'Pick up in store'
            )}
          </div>
          {o.note && (
            <div className="hint" style={{ marginTop: 8, marginBottom: 0 }}>
              Note: {o.note}
            </div>
          )}
          <div className="row">
            <a className="btn-link" href={`tel:${o.phone}`}>
              <Phone />
              Call
            </a>
            {wa && (
              <a
                className="btn-link"
                href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${o.customer_name}, about your order ${o.order_no}:`)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle />
                WhatsApp
              </a>
            )}
          </div>
        </div>
        <div className="card" style={{ boxShadow: 'none', border: '1px solid var(--border)' }}>
          <b>{o.payment_label}</b>
          <div style={{ marginTop: 8 }}>
            Transaction ID: <b>{o.payment_ref || '—'}</b>
          </div>
          {o.payer_phone && <div className="sub">Paid from {o.payer_phone}</div>}
          {o.payment_method === 'card' && (
            <div className="hint" style={{ marginTop: 8, marginBottom: 0 }}>
              Customer pays by card on collection / delivery.
            </div>
          )}
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Qty</th>
              <th className="num">Price</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {o.items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}</td>
                <td className="num">{i.qty}</td>
                <td className="num">{money(i.price)}</td>
                <td className="num">{money(i.qty * i.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Total</td>
              <td className="num">{money(o.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="row end">
        {edit && o.status !== 'cancelled' && o.status !== 'completed' && (
          <button className="danger" onClick={() => onStatus(o, 'cancelled')}>
            <XCircle />
            Cancel order
          </button>
        )}
        {edit && o.status === 'new' && (
          <button className="primary" onClick={() => onStatus(o, 'paid')}>
            <CheckCircle2 />
            Mark paid
          </button>
        )}
        {edit && o.status === 'paid' && (
          <button onClick={() => onStatus(o, 'ready')}>
            <Truck />
            {o.fulfilment === 'delivery' ? 'Mark out for delivery' : 'Mark ready for pickup'}
          </button>
        )}
        {edit && (o.status === 'paid' || o.status === 'ready') && (
          <button className="primary" onClick={() => onStatus(o, 'completed')}>
            <PackageCheck />
            Mark completed
          </button>
        )}
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

/** Serial-tracked products: pick which units are handed over before the order becomes a sale. */
function SerialPicker({ pick, busy, onCancel, onDone }) {
  const [chosen, setChosen] = useState({});
  const toggle = (itemId, sid, max) =>
    setChosen((c) => {
      const cur = c[itemId] || [];
      if (cur.includes(sid)) return { ...c, [itemId]: cur.filter((x) => x !== sid) };
      return cur.length >= max ? c : { ...c, [itemId]: [...cur, sid] };
    });
  const ready = pick.list.every((p) => (chosen[p.id] || []).length === p.qty);
  return (
    <Modal title={`Complete ${pick.o.order_no}: serial numbers`} onClose={onCancel}>
      <p className="hint">Choose the unit(s) you are handing over.</p>
      {pick.list.map((p) => (
        <div key={p.id} style={{ marginBottom: 12 }}>
          <b>
            {p.name} · {(chosen[p.id] || []).length}/{p.qty}
          </b>
          {p.serials.length < p.qty && (
            <p className="error">Only {p.serials.length} serial number(s) in stock.</p>
          )}
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {p.serials.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={(chosen[p.id] || []).includes(s.id)}
                  onChange={() => toggle(p.id, s.id, p.qty)}
                />
                <span>{s.serial}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
      <div className="row end">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={!ready || busy} onClick={() => onDone(chosen)}>
          <PackageCheck />
          Complete order
        </button>
      </div>
    </Modal>
  );
}

const PAY_ROWS = [
  ['mtn', 'MTN Mobile Money'],
  ['airtel', 'Airtel Money'],
  ['card', 'Visa / Mastercard'],
];

function PaymentSettings({ onClose }) {
  const { toast } = useApp();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/store-payments')
      .then(setP)
      .catch((e) => setError(e.message));
  }, []);
  const set = (k, field, v) => setP((s) => ({ ...s, [k]: { ...s[k], [field]: v } }));
  async function save() {
    setError('');
    try {
      await api('/store-payments', { method: 'PUT', body: p });
      toast('Payment methods saved');
      onClose();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <Modal title="Checkout payment methods" onClose={onClose}>
      <p className="hint">
        Customers choose one of these at checkout. For mobile money they see your number, the exact
        amount and their order number, then send you the transaction ID.
      </p>
      {!p ? (
        <p className="hint">Loading…</p>
      ) : (
        PAY_ROWS.map(([k, label]) => (
          <div
            key={k}
            className={`feature ${p[k].enabled ? 'on' : ''}`}
            style={{ marginBottom: 10, flexWrap: 'wrap' }}
          >
            <button
              type="button"
              role="switch"
              aria-checked={p[k].enabled}
              aria-label={`Offer ${label}`}
              className={`switch-btn ${p[k].enabled ? 'on' : ''}`}
              onClick={() => set(k, 'enabled', !p[k].enabled)}
            >
              <span />
            </button>
            <div className="grow">
              <b>{label}</b>
              {k === 'card' ? (
                <p>
                  Customers pay by card on your card machine when they collect or receive the order.
                  Online card charging needs a payment provider account (e.g. Flutterwave, Pesapal,
                  DPO).
                </p>
              ) : (
                p[k].enabled && (
                  <div className="grid2">
                    <label>
                      Merchant / phone number
                      <input
                        value={p[k].number}
                        onChange={(e) => set(k, 'number', e.target.value)}
                        placeholder="e.g. 0770 000 000"
                      />
                    </label>
                    <label>
                      Registered name
                      <input
                        value={p[k].name}
                        onChange={(e) => set(k, 'name', e.target.value)}
                        placeholder="Name customers will see"
                      />
                    </label>
                  </div>
                )
              )}
            </div>
          </div>
        ))
      )}
      <p className="error">{error}</p>
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={save} disabled={!p}>
          Save
        </button>
      </div>
    </Modal>
  );
}

function Kpi({ label, value, note, tone = '' }) {
  return (
    <div className="card kpi-plain">
      <div className="label">{label}</div>
      <div className={`value ${tone === 'warn' ? '' : ''}`}>{value}</div>
      <div className="note">{note}</div>
    </div>
  );
}

/* ---------------- customer requests: cancellations, returns, refunds ---------------- */

const KIND_LABEL = { cancel: 'Cancellation', return: 'Return', refund: 'Refund' };
const REQ_LABEL = {
  pending: 'Waiting for answer',
  approved: 'Approved',
  rejected: 'Declined',
  completed: 'Done',
};
// reuse the order status badge colours
const REQ_BADGE = { pending: 'o_new', approved: 'o_paid', rejected: 'o_cancelled', completed: 'o_completed' };

/**
 * Requests customers send from their order page. Staff with "edit" on Online orders answer them:
 * - Cancellation: approving cancels the order (stock goes back). If it was paid, it stays "approved"
 *   until you mark the refund sent.
 * - Return: approve, then mark done when the product is back.
 * - Refund: approve, then mark done when the money is sent.
 * Every answer is shown to the customer and sent to them (in their account and by email).
 */
function CustomerRequests({ onChanged }) {
  const { me, money, toast, refresh } = useApp();
  const edit = canEdit(me, 'orders');
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('open');
  const [answer, setAnswer] = useState(null); // { r, status }

  const load = useCallback(
    () =>
      api('/order-requests')
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!rows) return <p className="hint">Loading…</p>;
  const shown = rows.filter((r) =>
    filter === 'open'
      ? r.status === 'pending' || r.status === 'approved'
      : !filter || r.status === filter,
  );
  const doneLabel = (r) => (r.kind === 'return' ? 'Product received' : 'Refund sent');

  return (
    <section>
      <div className="toolbar">
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="open">Open (to answer or finish)</option>
          <option value="pending">Waiting for answer</option>
          <option value="approved">Approved</option>
          <option value="completed">Done</option>
          <option value="rejected">Declined</option>
          <option value="">All requests</option>
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Request</th>
              <th>Order</th>
              <th>Customer</th>
              <th>Details</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={6}>
                {rows.length
                  ? 'No requests match.'
                  : 'No customer requests yet. Customers can ask to cancel, return or get a refund from their order page.'}
              </Empty>
            )}
            {shown.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{KIND_LABEL[r.kind]}</b>
                  <span className="sub">{r.created_at}</span>
                </td>
                <td>
                  <b>{r.order_no}</b>
                  <span className="sub">
                    {money(r.total)} · order {r.order_status}
                  </span>
                </td>
                <td>
                  <b>{r.customer_name}</b>
                  <span className="sub">{r.phone}</span>
                  {(r.account_email || r.email) && (
                    <span className="sub">{r.account_email || r.email}</span>
                  )}
                </td>
                <td style={{ minWidth: 220, maxWidth: 320, whiteSpace: 'normal' }}>
                  {r.amount != null && (
                    <div>
                      Amount: <b>{money(r.amount)}</b>
                    </div>
                  )}
                  {r.items?.length > 0 && (
                    <div>{r.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</div>
                  )}
                  <span className="sub">Reason: {r.reason}</span>
                  {r.admin_note && (
                    <span className="sub">
                      Answer: {r.admin_note}
                      {r.decided_by ? ` (${r.decided_by})` : ''}
                    </span>
                  )}
                </td>
                <td>
                  <span className={`badge ${REQ_BADGE[r.status] || ''}`}>
                    {r.status === 'approved' && r.kind !== 'return'
                      ? 'Approved · refund to send'
                      : REQ_LABEL[r.status]}
                  </span>
                </td>
                <td className="actions">
                  {edit && r.status === 'pending' && (
                    <>
                      <button
                        className="small"
                        onClick={() => setAnswer({ r, status: 'approved' })}
                      >
                        <CheckCircle2 />
                        Approve
                      </button>
                      <button
                        className="small danger"
                        onClick={() => setAnswer({ r, status: 'rejected' })}
                      >
                        <XCircle />
                        Decline
                      </button>
                    </>
                  )}
                  {edit && r.status === 'approved' && (
                    <button
                      className="small"
                      onClick={() => setAnswer({ r, status: 'completed' })}
                    >
                      <PackageCheck />
                      {doneLabel(r)}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Approving a cancellation cancels the order and puts its products back in stock. Returns and
        refunds don't change stock or sales by themselves: record the returned product or the money
        you send back as you normally do. Your note is shown to the customer.
      </p>

      {answer && (
        <FormModal
          title={`${
            answer.status === 'approved'
              ? 'Approve'
              : answer.status === 'rejected'
                ? 'Decline'
                : doneLabel(answer.r)
          }: ${KIND_LABEL[answer.r.kind]} for ${answer.r.order_no}`}
          intro={
            answer.status === 'approved' && answer.r.kind === 'cancel'
              ? 'The order will be cancelled and any stock it took goes back.'
              : answer.status === 'rejected'
                ? 'Tell the customer why. They will see this note.'
                : 'Optional note for the customer (e.g. how and when they get their money, or what to do next).'
          }
          fields={[
            {
              name: 'admin_note',
              label:
                answer.status === 'rejected'
                  ? 'Reason (shown to the customer) *'
                  : 'Note to the customer',
              type: 'textarea',
              full: true,
            },
          ]}
          submitLabel={answer.status === 'rejected' ? 'Decline request' : 'Save'}
          onClose={() => setAnswer(null)}
          onSave={async (d) => {
            const after = await api('/order-requests/' + answer.r.id, {
              method: 'PUT',
              body: { status: answer.status, admin_note: d.admin_note, from: answer.r.status },
            });
            setRows((list) => list.map((x) => (x.id === after.id ? after : x)));
            toast('Saved. The customer has been told.');
            onChanged();
            refresh();
          }}
        />
      )}
    </section>
  );
}
