import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Printer,
  Pencil,
  Trash2,
  Wallet,
  CheckCircle2,
  ImageIcon,
  Globe,
} from 'lucide-react';
import { api, canEdit, canDelete, todayStr, useApp } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';
import { CococeDeposit } from '../components/CococeDocs.jsx';
import { printInvoice, invoiceFileName } from '../components/InvoiceSheet.jsx';

/*
 * Orders with a deposit. A customer orders a product (in the shop, by phone or on the storefront)
 * and pays part of the price; the receipt is the DEPOSIT SLIP. Storefront orders arrive as
 * "Check deposit" until staff confirm the money they say they sent.
 */

export const DEPOSIT_STATUS = [
  ['pending', 'Check deposit'],
  ['open', 'Deposit paid'],
  ['ready', 'Ready to collect'],
  ['collected', 'Collected'],
  ['cancelled', 'Cancelled'],
];
const statusLabel = Object.fromEntries(DEPOSIT_STATUS);
export const DepositBadge = ({ status }) => (
  <span className={`badge d_${status}`}>{statusLabel[status] || status}</span>
);

const imgUrl = (o) => `/api/deposits/${o.id}/image?v=${encodeURIComponent(o.updated_at || '')}`;

export default function Deposits({ intent }) {
  const { me, money, toast, shop, refresh } = useApp();
  const edit = canEdit(me, 'deposits');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [modal, setModal] = useState(null);
  const [catalog, setCatalog] = useState([]);
  useEffect(() => {
    api('/catalog')
      .then(setCatalog)
      .catch(() => {});
  }, []);
  const methods = (shop?.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

  const load = useCallback(
    () =>
      api(`/deposits?q=${encodeURIComponent(q)}&status=${status}`)
        .then(setRows)
        .catch((e) => toast(e.message)),
    [q, status, toast],
  );
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const show = (id) =>
    api('/deposits/' + id)
      .then(setOpen)
      .catch((e) => toast(e.message));
  useEffect(() => {
    if (intent?.q) setQ(intent.q);
    if (intent?.id) show(intent.id);
    if (intent?.action === 'add' && canEdit(me, 'deposits')) openForm();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const after = (o) => {
    load();
    refresh?.();
    if (o?.id && open?.id === o.id) show(o.id);
  };

  function openForm(o) {
    setModal({
      title: o ? `Edit order ${o.number}` : 'New order with deposit',
      intro: o
        ? null
        : 'The customer orders a product and pays a deposit now. Print the deposit slip as their receipt.',
      initial: o
        ? { ...o, item_id: o.item_id ? String(o.item_id) : '', image: o.has_image ? imgUrl(o) : '' }
        : { qty: 1, paid_on: todayStr(), method: methods[0] },
      fields: [
        { name: 'client_name', label: 'Client name', required: true },
        { name: 'client_phone', label: 'Telephone' },
        { name: 'client_email', label: 'Email', type: 'email' },
        { name: 'due_date', label: 'Balance due by', type: 'date' },
        {
          name: 'item_id',
          label: 'Product from stock',
          type: 'select',
          full: true,
          options: [
            ['', '— Not in stock: type the product name below —'],
            ...catalog.map((c) => [
              String(c.id),
              `${c.name}${c.unit_price ? ` · ${money(c.unit_price)}` : ''}${c.quantity != null ? ` · ${c.quantity} in stock` : ''}`,
            ]),
          ],
        },
        {
          name: 'product_name',
          label: 'Product name (not in stock)',
          placeholder: 'e.g. Dell UltraSharp U3417W 34" monitor',
          required: true,
          full: true,
          showIf: (v) => !v.item_id,
        },
        {
          name: 'description',
          label: 'Details: specifications, model or reference (optional)',
          type: 'textarea',
          full: true,
        },
        { name: 'qty', label: 'Quantity', type: 'number', step: 'any' },
        {
          name: 'total',
          label: 'Total price (RWF)',
          type: 'number',
          step: 'any',
          required: true,
          showIf: (v) => !v.item_id,
        },
        {
          name: 'total',
          label: 'Total price (RWF, empty = stock price × quantity)',
          type: 'number',
          step: 'any',
          showIf: (v) => Boolean(v.item_id),
        },
        ...(o
          ? [{ name: 'status', label: 'Status', type: 'select', options: DEPOSIT_STATUS }]
          : [
              { name: 'deposit', label: 'Deposit paid now (RWF)', type: 'number', step: 'any' },
              {
                name: 'method',
                label: 'Paid through',
                type: 'select',
                options: methods.map((m) => [m, m]),
              },
              { name: 'ref', label: 'Payment reference (optional)' },
              { name: 'paid_on', label: 'Date paid', type: 'date' },
            ]),
        {
          name: 'image',
          label: 'Picture (product, model label or payment proof)',
          type: 'image',
          imageMax: 1280,
          full: true,
        },
        { name: 'note', label: 'Note', type: 'textarea', full: true },
      ],
      onSave: async (d) => {
        const body = { ...d };
        if (body.item_id) delete body.product_name; // the stock item gives the name
        // keep the stored picture unless a new one was chosen or it was removed
        if (typeof body.image === 'string' && body.image.startsWith('/api/')) delete body.image;
        const saved = o
          ? await api('/deposits/' + o.id, { method: 'PUT', body })
          : await api('/deposits', { method: 'POST', body });
        toast(o ? 'Order saved' : `Order ${saved.number} saved`);
        after(saved);
        if (!o) show(saved.id);
      },
    });
  }

  function openPayment(o, refund = false) {
    const pending = o.status === 'pending';
    setModal({
      title: refund ? `Give money back · ${o.number}` : `${pending ? 'Confirm deposit' : 'Record payment'} · ${o.number}`,
      intro: pending
        ? `The customer says they paid ${money(o.claimed_amount || 0)}${o.claimed_method ? ` by ${o.claimed_method}` : ''}${o.claimed_ref ? ` (ref ${o.claimed_ref})` : ''}. Record what actually arrived.`
        : refund
          ? 'Money given back to the customer (for example when the order is cancelled).'
          : `Balance left: ${money(o.balance)}. Record the money received; it counts in the cash book under its payment method.`,
      initial: {
        amount: pending ? o.claimed_amount || '' : refund ? o.paid : o.balance || '',
        method:
          (pending && methods.find((m) => m === o.claimed_method)) || methods[0] || 'Cash',
        ref: pending ? o.claimed_ref || '' : '',
        paid_on: todayStr(),
      },
      fields: [
        { name: 'amount', label: 'Amount (RWF)', type: 'number', step: 'any', required: true },
        {
          name: 'method',
          label: refund ? 'Given back through' : 'Paid through',
          type: 'select',
          options: methods.map((m) => [m, m]),
        },
        { name: 'ref', label: 'Reference (optional)' },
        { name: 'paid_on', label: 'Date', type: 'date' },
        { name: 'note', label: 'Note', full: true },
      ],
      onSave: async (d) => {
        const saved = await api(`/deposits/${o.id}/payments`, {
          method: 'POST',
          body: { ...d, kind: refund ? 'refund' : 'payment' },
        });
        toast(refund ? 'Refund recorded' : 'Payment recorded');
        after(saved);
      },
    });
  }

  async function setOrderStatus(o, s) {
    try {
      const saved = await api('/deposits/' + o.id, { method: 'PUT', body: { status: s } });
      toast(`Order ${statusLabel[s].toLowerCase()}`);
      after(saved);
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function remove(o) {
    if (!(await askConfirm(`Delete order ${o.number} for ${o.client_name}? Its payments are removed from the cash book too.`)))
      return;
    try {
      await api('/deposits/' + o.id, { method: 'DELETE' });
      toast('Order deleted');
      setOpen(null);
      after();
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function removePayment(o, p) {
    if (!(await askConfirm(`Delete the payment of ${money(p.amount)} on ${p.paid_on}?`))) return;
    try {
      const saved = await api(`/deposits/${o.id}/payments/${p.id}`, { method: 'DELETE' });
      toast('Payment deleted');
      after(saved);
    } catch (e) {
      showAlert(e.message);
    }
  }

  const pending = rows.filter((r) => r.status === 'pending').length;
  const live = rows.filter((r) => ['open', 'ready'].includes(r.status));
  const held = live.reduce((t, r) => t + r.paid, 0);
  const left = live.reduce((t, r) => t + r.balance, 0);

  return (
    <>
      <div className="dep-stats">
        <div className={pending ? 'warn' : ''}>
          <span>Online orders to check</span>
          <b>{pending}</b>
        </div>
        <div>
          <span>Open orders</span>
          <b>{live.length}</b>
        </div>
        <div>
          <span>Deposits held</span>
          <b>{money(held)}</b>
        </div>
        <div>
          <span>Balance to collect</span>
          <b>{money(left)}</b>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Order number, client, phone or product…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="">All orders</option>
          {DEPOSIT_STATUS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {edit && (
          <button className="primary" onClick={() => openForm()}>
            <Plus />
            New order
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Client</th>
              <th>Product</th>
              <th className="num">Total</th>
              <th className="num">Paid · balance</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <Empty cols={7}>
                {q || status
                  ? 'No orders found.'
                  : 'No orders yet. Click "New order" when a customer orders and pays a deposit.'}
              </Empty>
            )}
            {rows.map((r) => (
              <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => show(r.id)}>
                <td>
                  <b>{r.number}</b>
                  <span className="sub">
                    {r.created_at.slice(0, 10)}
                    {r.source === 'store' && (
                      <>
                        {' '}
                        · <Globe size={11} /> online
                      </>
                    )}
                  </span>
                </td>
                <td>
                  {r.client_name}
                  <span className="sub">{r.client_phone}</span>
                </td>
                <td style={{ whiteSpace: 'normal', minWidth: 230 }}>
                  <div className="dep-prod">
                    {r.has_image ? (
                      <img src={imgUrl(r)} alt="" loading="lazy" />
                    ) : (
                      <span className="dep-noimg">
                        <ImageIcon size={14} />
                      </span>
                    )}
                    <span>
                      <b>{r.product_name || ''}</b>
                      {r.product_name && r.description ? ' — ' : ''}
                      {r.description.length > 70 ? r.description.slice(0, 70) + '…' : r.description}
                      <span className="sub">Qty {r.qty}</span>
                    </span>
                  </div>
                </td>
                <td className="num">{money(r.total)}</td>
                <td className="num">
                  {money(r.paid)}
                  <span className="sub">
                    {r.status === 'pending' && r.claimed_amount > 0
                      ? `says ${money(r.claimed_amount)}`
                      : `left ${money(r.balance)}`}
                  </span>
                </td>
                <td>
                  <DepositBadge status={r.status} />
                  {r.due_date && (
                    <span
                      className="sub"
                      style={
                        r.due_date < todayStr() && r.balance > 0 && r.status !== 'cancelled'
                          ? { color: 'var(--bad)' }
                          : undefined
                      }
                    >
                      due {r.due_date}
                      {r.due_date < todayStr() && r.balance > 0 && r.status !== 'cancelled' ? ' · overdue' : ''}
                    </span>
                  )}
                </td>
                <td className="actions" onClick={(e) => e.stopPropagation()}>
                  {edit && r.status === 'pending' && (
                    <button className="small primary" onClick={() => openPayment(r)}>
                      <CheckCircle2 />
                      Confirm
                    </button>
                  )}
                  {edit && ['open', 'ready'].includes(r.status) && r.balance > 0 && (
                    <button className="small" onClick={() => openPayment(r)}>
                      <Wallet />
                      Pay
                    </button>
                  )}
                  <button className="small" onClick={() => show(r.id)}>
                    <Printer />
                    Slip
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Deposits and balance payments count in the cash book under the payment method used. When
        the customer collects, record the last payment here and mark the order Collected — don't
        ring it up again as a sale.
      </p>

      {open && (
        <SlipModal
          o={open}
          onClose={() => setOpen(null)}
          edit={edit}
          me={me}
          money={money}
          onEdit={() => openForm(open)}
          onPay={() => openPayment(open)}
          onRefund={() => openPayment(open, true)}
          onStatus={(s) => setOrderStatus(open, s)}
          onDelete={() => remove(open)}
          onDeletePayment={(p) => removePayment(open, p)}
        />
      )}
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </>
  );
}

function SlipModal({ o, onClose, edit, me, money, onEdit, onPay, onRefund, onStatus, onDelete, onDeletePayment }) {
  return (
    <Modal title={`Deposit slip ${o.number}`} onClose={onClose} wide>
      {o.status === 'pending' && (
        <div className="pf-banner">
          Online order: the customer says they paid <b>{money(o.claimed_amount || 0)}</b>
          {o.claimed_method ? ` by ${o.claimed_method}` : ''}
          {o.claimed_ref ? ` (ref ${o.claimed_ref})` : ''}. Check the money, then confirm it.
        </div>
      )}
      <CococeDeposit order={o} company={o.company} terms={o.terms} imageUrl={o.has_image ? imgUrl(o) : null} />

      {o.payments?.length > 0 && (
        <>
          <h3 className="section-title">Payments</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="num">Amount</th>
                  <th>By</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {o.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{p.paid_on}</td>
                    <td>{p.method || 'Cash'}</td>
                    <td>{p.ref || '—'}</td>
                    <td className="num">
                      {p.amount < 0 ? `Refund ${money(-p.amount)}` : money(p.amount)}
                    </td>
                    <td>{p.user_name}</td>
                    <td className="actions">
                      {edit && canDelete(me) && (
                        <button className="small danger" title="Delete" onClick={() => onDeletePayment(p)}>
                          <Trash2 />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="row end" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        {edit && canDelete(me) && (
          <button className="danger" onClick={onDelete}>
            <Trash2 />
            Delete
          </button>
        )}
        {edit && (
          <select
            value={o.status}
            onChange={(e) => onStatus(e.target.value)}
            style={{ width: 'auto' }}
            aria-label="Order status"
          >
            {DEPOSIT_STATUS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        )}
        {edit && o.paid > 0 && (
          <button onClick={onRefund}>Give money back</button>
        )}
        {edit && (
          <button onClick={onEdit}>
            <Pencil />
            Edit
          </button>
        )}
        {edit && (o.status === 'pending' || o.balance > 0) && o.status !== 'cancelled' && (
          <button onClick={onPay}>
            <Wallet />
            {o.status === 'pending' ? 'Confirm deposit' : 'Record payment'}
          </button>
        )}
        <button onClick={onClose}>Close</button>
        <button
          className="primary"
          onClick={() => printInvoice(invoiceFileName(o.client_name, o.number))}
        >
          <Printer />
          Print A4
        </button>
      </div>
    </Modal>
  );
}
