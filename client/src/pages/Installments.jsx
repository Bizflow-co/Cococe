import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Eye,
  FileSignature,
  Receipt as ReceiptIcon,
  Printer,
  Pencil,
  Wallet,
  IdCard,
  Trash2,
} from 'lucide-react';
import { api, canEdit, todayStr, useApp, canDelete } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import InstallmentForm, { ID_TYPE_LABEL } from '../components/InstallmentForm.jsx';
import { InstallmentAgreement, InstallmentReceipt } from '../components/InstallmentDocs.jsx';
import { printInvoice, invoiceFileName, dayMonthYear } from '../components/InvoiceSheet.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

const STATUS = { active: 'active', overdue: 'overdue', paid: 'paid', voided: 'disabled' };
const STATUS_TEXT = { active: 'Active', overdue: 'Overdue', paid: 'Fully paid', voided: 'Voided' };
const ROW_BADGE = {
  paid: 'paid',
  partial: 'partial',
  overdue: 'overdue',
  upcoming: 'unpaid',
  none: 'disabled',
  cancelled: 'disabled',
};

/**
 * Installment sales: products sold now and paid over time under a signed agreement.
 * Each one is also a sale (receipt, stock out) and a credit (the unpaid balance).
 */
export default function Installments({ intent }) {
  const { me, money, toast, refresh } = useApp();
  const edit = canEdit(me, 'installments');
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState(null); // { plan? }
  const [open, setOpen] = useState(null); // { id, tab }

  const load = useCallback(() => {
    refresh();
    return api('/installments')
      .then(setRows)
      .catch((e) => {
        toast(e.message);
        setRows([]);
      });
  }, [toast, refresh]);
  useEffect(() => {
    load();
  }, [load]);
  async function editPlan(p) {
    try {
      setForm({ plan: await api('/installments/' + p.id) });
    } catch (e) {
      toast(e.message);
    }
  }
  async function removePlan(p) {
    if (
      !await askConfirm(
        `Delete agreement ${p.contract_no} for ${p.buyer_name}? The sale and its credit stay. Void or delete the sale in Sales to undo it completely.`,
      )
    )
      return;
    try {
      await api('/installments/' + p.id, { method: 'DELETE' });
      toast('Agreement deleted');
      load();
    } catch (e) {
      showAlert(e.message);
    }
  }

  useEffect(() => {
    if (!intent) return;
    if (intent.q) setQ(intent.q);
    if (intent.action === 'add' && edit) setForm({});
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = rows || [];
  const shown = list.filter(
    (p) =>
      (!filter || p.status === filter) &&
      (!q ||
        [
          p.contract_no,
          p.receipt_no,
          p.buyer_name,
          p.buyer_phone,
          p.id_number,
          ...p.equipment.map((e) => `${e.make_model} ${e.serial}`),
        ].some((x) => (x || '').toLowerCase().includes(q.toLowerCase()))),
  );
  const active = list.filter((p) => p.status === 'active' || p.status === 'overdue');
  const outstanding = active.reduce((t, p) => t + p.balance, 0);
  const overdue = list.filter((p) => p.status === 'overdue');
  const dueSoon = active.filter(
    (p) => p.next_due && p.next_due.date >= todayStr() && p.next_due.date <= addDays(todayStr(), 7),
  );

  return (
    <section>
      <div className="grid kpis">
        <div className="card kpi-plain">
          <div className="label">Active agreements</div>
          <div className="value">{active.length}</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Still to collect</div>
          <div className="value">{money(outstanding)}</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Overdue</div>
          <div className={`value${overdue.length ? ' neg' : ''}`}>{overdue.length}</div>
        </div>
        <div className="card kpi-plain">
          <div className="label">Due in the next 7 days</div>
          <div className="value">{dueSoon.length}</div>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search buyer, ID, contract, receipt, serial…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All</option>
          <option value="active">Active</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Fully paid</option>
          <option value="voided">Voided</option>
        </select>
        {edit && (
          <button className="primary" onClick={() => setForm({})}>
            <Plus />
            New installment sale
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Agreement</th>
              <th>Buyer</th>
              <th>Equipment</th>
              <th className="num">Total</th>
              <th className="num">Paid</th>
              <th className="num">Balance</th>
              <th>Next payment</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows && shown.length === 0 && (
              <Empty cols={9}>
                No installment sales
                {edit && !q && !filter ? '. Click “New installment sale”.' : '.'}
              </Empty>
            )}
            {shown.map((p) => (
              <tr key={p.id}>
                <td>
                  <b>{p.contract_no}</b>
                  <span className="sub">
                    {p.receipt_no} · {dayMonthYear(p.created_at)}
                  </span>
                </td>
                <td>
                  {p.buyer_name}
                  <span className="sub">
                    {[p.buyer_phone, `${ID_TYPE_LABEL[p.id_type]} ${p.id_number}`]
                      .filter(Boolean)
                      .join(' · ')}
                    {!p.has_id_image && (
                      <>
                        {' '}
                        · <span className="neg">no ID photo</span>
                      </>
                    )}
                  </span>
                </td>
                <td>
                  {p.equipment.map((e) => e.make_model).join(', ')}
                  <span className="sub">
                    {p.equipment
                      .map((e) => e.serial)
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </td>
                <td className="num">{money(p.total)}</td>
                <td className="num">{money(p.paid)}</td>
                <td className="num">
                  <b>{money(p.balance)}</b>
                </td>
                <td>
                  {p.next_due ? (
                    <>
                      {dayMonthYear(p.next_due.date)}
                      <span className="sub">{money(p.next_due.amount)}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <span className={`badge ${STATUS[p.status]}`}>{STATUS_TEXT[p.status]}</span>
                  {p.verification === 'pending' && (
                    <span className="sub">payment to verify in Credits</span>
                  )}
                </td>
                <td className="actions">
                  <button
                    className="small"
                    onClick={() => setOpen({ id: p.id, tab: 'details' })}
                    title="Details"
                  >
                    <Eye />
                  </button>
                  <button
                    className="small"
                    onClick={() => setOpen({ id: p.id, tab: 'agreement' })}
                    title="Agreement"
                  >
                    <FileSignature />
                  </button>
                  <button
                    className="small"
                    onClick={() => setOpen({ id: p.id, tab: 'receipt' })}
                    title="Receipt"
                  >
                    <ReceiptIcon />
                  </button>
                  {edit && !p.voided && (
                    <button className="small" onClick={() => editPlan(p)} title="Edit">
                      <Pencil />
                    </button>
                  )}
                  {edit && canDelete(me) && (
                    <button className="small danger" onClick={() => removePlan(p)} title="Delete">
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
        Each installment sale is also in <b>Sales</b> (its receipt) and in <b>Credits</b> (the
        unpaid balance). Payments recorded in either place show here. To cancel one, void its sale
        in Sales: the products go back to stock.
      </p>

      {form && (
        <InstallmentForm
          plan={form.plan}
          onClose={() => setForm(null)}
          onSaved={(p) => {
            setForm(null);
            load();
            setOpen({ id: p.id, tab: form.plan ? 'details' : 'agreement' });
          }}
        />
      )}
      {open && (
        <InstallmentView
          id={open.id}
          tab={open.tab}
          edit={edit}
          onClose={() => setOpen(null)}
          onChanged={load}
          onEdit={(plan) => {
            setOpen(null);
            setForm({ plan });
          }}
        />
      )}
    </section>
  );
}

const addDays = (d, n) => {
  const t = new Date(d + 'T12:00:00');
  t.setDate(t.getDate() + n);
  return t.toLocaleDateString('en-CA');
};

function InstallmentView({ id, tab: startTab, edit, onClose, onChanged, onEdit }) {
  const { me, money, toast, shop } = useApp();
  const mayDelete = edit && canDelete(me);
  async function removePayment(x) {
    if (!(await askConfirm(`Delete the payment of ${money(x.amount)} from ${dayMonthYear(x.paid_on)}? The balance goes back up.`)))
      return;
    try {
      await api('/payments/' + x.id, { method: 'DELETE' });
      toast('Payment deleted');
      await load();
      onChanged();
    } catch (e) {
      showAlert(e.message);
    }
  }
  const [p, setP] = useState(null);
  const [tab, setTab] = useState(startTab);
  const [paying, setPaying] = useState(false);
  const methods = (shop.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const load = useCallback(
    () =>
      api('/installments/' + id)
        .then(setP)
        .catch((e) => {
          toast(e.message);
          onClose();
        }),
    [id],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);

  if (!p)
    return (
      <Modal title="Installment sale" onClose={onClose}>
        <p className="hint">Loading…</p>
      </Modal>
    );
  const canPay = edit && !p.voided && p.balance > 0;

  return (
    <Modal wide title={`${p.contract_no} · ${p.buyer_name}`} onClose={onClose}>
      <div className="seg inst-tabs" role="tablist">
        {[
          ['details', 'Details'],
          ['agreement', 'Agreement'],
          ['receipt', 'Receipt'],
        ].map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? 'on' : ''}
            onClick={() => setTab(k)}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === 'details' && (
        <div className="inst-detail">
          <div className="inst-sum">
            <div>
              <small>Total</small>
              <b>{money(p.total)}</b>
            </div>
            <div>
              <small>Paid</small>
              <b className="inst-paid">{money(p.paid)}</b>
            </div>
            <div>
              <small>Balance</small>
              <b className={p.balance > 0 ? 'neg' : ''}>{money(p.balance)}</b>
            </div>
            <div>
              <small>Status</small>
              <span className={`badge ${STATUS[p.status]}`}>{STATUS_TEXT[p.status]}</span>
            </div>
          </div>
          {p.verification === 'pending' && (
            <p className="hint">
              Fully paid. An admin or accountant must verify the money in <b>Credits</b> before it
              counts in sales reports.
            </p>
          )}

          <h3 className="form-section">Payment schedule</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Due date</th>
                  <th className="num">Amount</th>
                  <th className="num">Paid</th>
                  <th>Status</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {p.schedule.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.label}</b>
                    </td>
                    <td>{dayMonthYear(r.due_date)}</td>
                    <td className="num">{money(r.amount)}</td>
                    <td className="num">{money(r.paid)}</td>
                    <td>
                      <Badge status={r.status} />
                    </td>
                    <td>{r.remark}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="form-section">Payments received</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Amount</th>
                  <th>Method / note</th>
                  <th>Recorded by</th>
                  {mayDelete && <th />}
                </tr>
              </thead>
              <tbody>
                {p.deposit > 0 && (
                  <tr>
                    <td>{dayMonthYear(p.sale?.created_at)}</td>
                    <td className="num">{money(p.deposit)}</td>
                    <td>Deposit · {p.deposit_method}</td>
                    <td>{p.sale?.user_name}</td>
                    {mayDelete && <td />}
                  </tr>
                )}
                {p.payments.map((x) => (
                  <tr key={x.id}>
                    <td>{dayMonthYear(x.paid_on)}</td>
                    <td className="num">{money(x.amount)}</td>
                    <td>{x.note}</td>
                    <td>{x.user_name}</td>
                    {mayDelete && (
                      <td className="actions">
                        <button className="small danger" title="Delete payment" onClick={() => removePayment(x)}>
                          <Trash2 />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {!p.deposit && !p.payments.length && <Empty cols={mayDelete ? 5 : 4}>No payments yet.</Empty>}
              </tbody>
            </table>
          </div>

          <h3 className="form-section">Buyer &amp; ID document</h3>
          <div className="inst-buyer">
            {p.id_image ? (
              <a href={p.id_image} target="_blank" rel="noreferrer">
                <img src={p.id_image} alt="ID document" />
              </a>
            ) : (
              <div className="inst-noid">
                <IdCard />
                No ID photo
              </div>
            )}
            {p.id_image_back && (
              <a href={p.id_image_back} target="_blank" rel="noreferrer">
                <img src={p.id_image_back} alt="" />
              </a>
            )}
            <dl>
              <dt>Name</dt>
              <dd>{p.buyer_name}</dd>
              <dt>{ID_TYPE_LABEL[p.id_type]} No</dt>
              <dd>{p.id_number}</dd>
              {p.buyer_phone && (
                <>
                  <dt>Phone</dt>
                  <dd>{p.buyer_phone}</dd>
                </>
              )}
              {p.date_of_birth && (
                <>
                  <dt>Date of birth</dt>
                  <dd>{dayMonthYear(p.date_of_birth)}</dd>
                </>
              )}
              {p.place_of_issue && (
                <>
                  <dt>Place of issue</dt>
                  <dd>{p.place_of_issue}</dd>
                </>
              )}
              {p.witness_name && (
                <>
                  <dt>Witness</dt>
                  <dd>
                    {p.witness_name} {p.witness_contact && `(${p.witness_contact})`}
                  </dd>
                </>
              )}
              {p.notes && (
                <>
                  <dt>Note</dt>
                  <dd>{p.notes}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      )}
      {tab === 'agreement' && <InstallmentAgreement p={p} />}
      {tab === 'receipt' && <InstallmentReceipt p={p} />}

      <div className="row end" style={{ marginTop: 12 }}>
        {edit && !p.voided && (
          <button onClick={() => onEdit(p)}>
            <Pencil />
            Edit agreement
          </button>
        )}
        {canPay && (
          <button onClick={() => setPaying(true)}>
            <Wallet />
            Record payment
          </button>
        )}
        <button onClick={onClose}>Close</button>
        {tab !== 'details' && (
          <button
            className="primary"
            onClick={() =>
              printInvoice(
                invoiceFileName(
                  p.buyer_name,
                  tab === 'agreement' ? p.contract_no : `${p.receipt_no}-${p.contract_no}`,
                ),
              )
            }
          >
            <Printer />
            Print {tab === 'agreement' ? 'agreement' : 'receipt'}
          </button>
        )}
      </div>

      {paying && (
        <FormModal
          title={`Payment from ${p.buyer_name}`}
          intro={`Balance ${money(p.balance)}${p.next_due ? ` · next due ${dayMonthYear(p.next_due.date)}: ${money(p.next_due.amount)}` : ''}`}
          fields={[
            {
              name: 'amount',
              label: 'Amount',
              type: 'number',
              min: 0.01,
              step: 'any',
              required: true,
              default: p.next_due ? Math.min(p.next_due.amount, p.balance) : p.balance,
            },
            {
              name: 'paid_on',
              label: 'Date paid',
              type: 'date',
              required: true,
              default: todayStr(),
            },
            {
              name: 'method',
              label: 'Paid with',
              type: 'select',
              options: methods.map((m) => [m, m]),
            },
            { name: 'note', label: 'Reference / note' },
          ]}
          submitLabel="Record payment"
          onClose={() => setPaying(false)}
          onSave={async (d) => {
            const after = await api(`/installments/${p.id}/payments`, { method: 'POST', body: d });
            toast(
              after.balance > 0
                ? `Payment recorded · balance ${money(after.balance)}`
                : 'Fully paid! Verify it in Credits.',
            );
            await load();
            onChanged();
            setTab('receipt');
          }}
        />
      )}
    </Modal>
  );
}
