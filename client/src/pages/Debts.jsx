import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  Receipt,
  PackageMinus,
  BadgeCheck,
  Undo2,
} from 'lucide-react';
import { api, canEdit, dueText, isAdmin, todayStr, useApp, canDelete } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import GiveCredit from '../components/GiveCredit.jsx';
import { askConfirm } from '../dialog.jsx';

/** Admins and Accountant staff confirm the money of a fully paid credit was received. */
export const canVerify = (me) => isAdmin(me) || me?.staff_type === 'accountant';
const itemsText = (d) =>
  d.items.map((i) => `${i.name}${i.serial ? ` (${i.serial})` : ''} × ${i.qty}`).join(', ');

function VerifyBadge({ d }) {
  if (d.verification === 'pending')
    return <span className="badge to_verify">Waiting verification</span>;
  if (d.verification === 'verified')
    return (
      <span className="badge verified" title={d.verified_by ? `by ${d.verified_by}` : ''}>
        Verified
      </span>
    );
  return null;
}

/**
 * Business loans of a product also put it in stock: quantity (only when adding) and selling price.
 * `stock` = 'add' (new loan) | 'edit' (loan already linked to a stock item) | false
 */
const loanStockFields = (stock) =>
  stock
    ? [
        ...(stock === 'add'
          ? [{ name: 'qty', label: 'Quantity', type: 'number', min: 1, step: '1', default: 1 }]
          : []),
        {
          name: 'selling_price',
          label: 'Selling price (each)',
          type: 'number',
          step: '0.01',
          min: 0,
        },
      ]
    : [];

/** "How the money moved" field: counted in that account of the dashboard's Balances by payment method. */
const methodField = (kind, methods) =>
  methods?.length
    ? [
        {
          name: 'method',
          label: kind === 'credit' ? 'Money given through' : 'Money received through',
          type: 'select',
          options: methods.map((m) => [m, m]),
          // a loan of a product moves no money
          showIf: kind === 'loan' ? (v) => !String(v.product || '').trim() : undefined,
        },
      ]
    : [];

const fieldsFor = (kind, stock = false, methods = null) =>
  kind === 'credit'
    ? [
        { name: 'person', label: 'Debtor name (who owes me)', required: true, full: true },
        { name: 'phone', label: 'Phone' },
        { name: 'email', label: 'Email', type: 'email' },
        {
          name: 'amount',
          label: 'Total amount',
          type: 'number',
          step: '0.01',
          min: 0.01,
          required: true,
        },
        ...methodField(kind, methods),
        {
          name: 'due_date',
          label: 'Date of payment (when they will pay)',
          type: 'date',
          required: true,
        },
        {
          name: 'product',
          label: 'Description (what the money is for)',
          type: 'textarea',
          full: true,
          required: true,
        },
        { name: 'notes', label: 'Notes', type: 'textarea', full: true },
      ]
    : [
        {
          name: 'person',
          label: 'Lender name (who gave the loan)',
          required: true,
          full: true,
        },
        { name: 'phone', label: 'Phone' },
        { name: 'email', label: 'Email', type: 'email' },
        {
          name: 'product',
          label: 'Product he gave (e.g. HP EliteBook 840 G5)',
          full: true,
        },
        {
          name: 'specs',
          label: 'Specs (e.g. Core i5, 8GB RAM, 256GB SSD, 14")',
          type: 'textarea',
          full: true,
        },
        {
          name: 'notes',
          label: 'Other description (colour, condition, serial…)',
          type: 'textarea',
          full: true,
        },
        {
          name: 'amount',
          label: stock ? 'Loan price (total) = purchase price' : 'Total amount',
          type: 'number',
          step: '0.01',
          min: 0.01,
          required: true,
        },
        ...loanStockFields(stock),
        ...methodField(kind, methods),
        { name: 'start_date', label: 'Date given', type: 'date', default: todayStr() },
        { name: 'due_date', label: 'Due date (pay by)', type: 'date', required: true },
      ];

/** Loans (money I owe) and Credits (money owed to me) share this page. */
export default function Debts({ kind, intent, personal = false }) {
  const { me, money, toast, refresh, shop } = useApp();
  // business loans / credits record how the money moved (personal ones are not in the cash book)
  const methods = personal
    ? null
    : (shop?.payment_methods || 'Cash')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
  // API path: business = /loans, personal (admin only) = /personal/loans
  const mod = (personal ? 'personal/' : '') + kind + 's';
  const edit = personal || canEdit(me, kind + 's');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [modal, setModal] = useState(null);
  const [payingId, setPayingId] = useState(null);
  const [giving, setGiving] = useState(false);
  const stockCredit = kind === 'credit' && !personal; // business credits are linked to stock
  const isLoan = kind === 'loan';

  const load = useCallback(() => {
    refresh();
    return api('/' + mod)
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [mod, toast, refresh]);
  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title:
          (personal ? 'Add personal ' : 'Add ') +
          (kind === 'loan' ? 'loan (money I owe)' : 'credit (money owed to me)'),
        fields: fieldsFor(kind, isLoan && !personal && 'add', methods),
        intro:
          kind === 'credit'
            ? `Date given: ${new Date().toLocaleString('en-GB')} (set automatically, can't be changed).`
            : isLoan && !personal
              ? 'The product goes into stock with the loan price as its purchase price. When the loan is fully paid it shows as cleared.'
              : undefined,
        onSave: async (d) => {
          await api('/' + mod, { method: 'POST', body: d });
          toast(isLoan && !personal && d.product ? 'Saved · product added to stock' : 'Saved');
          load();
        },
      }),
    [kind, mod, toast, load, shop?.payment_methods], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (!intent) return;
    if (intent.q) setQ(intent.q);
    if (intent.action === 'add' && edit) stockCredit ? setGiving(true) : openAdd();
  }, [intent, edit, openAdd]); // eslint-disable-line react-hooks/exhaustive-deps

  async function verify(d) {
    if (
      !await askConfirm(
        `Confirm that ${money(d.amount)} from ${d.person} was received?`,
      )
    )
      return;
    try {
      await api(`/credits/${d.id}/verify`, { method: 'POST' });
      toast('Verified');
      load();
    } catch (e) {
      toast(e.message);
    }
  }
  async function unverify(d) {
    if (!await askConfirm(`Undo the verification for ${d.person}? It goes back to waiting verification.`)) return;
    try {
      await api(`/credits/${d.id}/unverify`, { method: 'POST' });
      toast('Verification removed');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const shown = rows.filter(
    (d) =>
      (!q ||
        [
          d.person,
          d.phone,
          d.email,
          d.notes,
          d.product,
          d.specs,
          d.given_by,
          d.receipt_no,
          d.items && itemsText(d),
        ].some((x) => (x || '').toLowerCase().includes(q.toLowerCase()))) &&
      (!filter ||
        (filter === 'open'
          ? d.status !== 'paid'
          : filter === 'verify'
            ? d.verification === 'pending'
            : filter === 'verified'
              ? d.verification === 'verified'
              : d.status === filter)),
  );
  const totals = shown.reduce(
    (t, d) => ({
      amount: t.amount + d.amount,
      paid: t.paid + d.paid,
      balance: t.balance + d.balance,
    }),
    { amount: 0, paid: 0, balance: 0 },
  );
  const openEdit = (d) =>
    setModal({
      title: 'Edit ' + d.person,
      fields: fieldsFor(kind, isLoan && d.stock_id && d.selling_price !== null && 'edit', methods)
        .filter(
          (f) => !(d.sale_id && f.name === 'product'), // products given on credit need no description
        )
        // products given on credit or received on loan move no money
        .filter((f) => !(f.name === 'method' && (d.sale_id || d.stock_id)))
        .map((f) =>
          d.sale_id && f.name === 'amount'
            ? {
                ...f,
                label: 'Amount on credit',
                help: `Fix a mistyped amount here: the prices on sale ${d.receipt_no || ''} change to match.${
                  d.upfront > 0 ? ` The ${money(d.upfront)} paid upfront stays.` : ''
                }`,
              }
            : f,
        ),
      initial: d,
      onSave: async (v) => {
        await api(`/${mod}/${d.id}`, { method: 'PUT', body: v });
        toast('Updated');
        load();
      },
    });
  async function remove(d) {
    if (
      !await askConfirm(
        d.stock_id
          ? `Delete the loan from "${d.person}"? This also removes its payments and "${d.product}" from stock. It can't be undone.`
          : `Delete ${kind} for "${d.person}" and all its payments?`,
      )
    )
      return;
    try {
      await api(`/${mod}/${d.id}`, { method: 'DELETE' });
      toast('Deleted');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const paying = rows.find((d) => d.id === payingId);

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder={kind === 'loan' ? 'Search lenders or products…' : 'Search debtors…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All</option>
          <option value="open">Not fully paid</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Paid</option>
          {kind === 'credit' && !personal && (
            <option value="verify">Paid · waiting verification</option>
          )}
          {kind === 'credit' && !personal && <option value="verified">Verified</option>}
        </select>
        {edit && stockCredit && (
          <button className="primary" onClick={() => setGiving(true)}>
            <PackageMinus />
            Give products on credit
          </button>
        )}
        {edit && (
          <button className={stockCredit ? '' : 'primary'} onClick={openAdd}>
            <Plus />
            {stockCredit ? 'Money-only credit' : `Add ${personal ? 'personal ' : ''}${kind}`}
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{kind === 'loan' ? 'Lender' : 'Debtor'}</th>
              {isLoan && <th>Product · specs · description</th>}
              {stockCredit && (
                <>
                  <th>Products given</th>
                  <th>Given by</th>
                </>
              )}
              <th className="num">Amount</th>
              <th className="num">Paid</th>
              <th className="num">Balance</th>
              <th>{kind === 'credit' ? 'Date of payment' : 'Due date'}</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={stockCredit ? 9 : isLoan ? 8 : 7}>Nothing here yet.</Empty>
            )}
            {shown.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.person}</b>
                  <span className="sub">{[d.phone, d.email].filter(Boolean).join(' · ')}</span>
                  {!isLoan && !stockCredit && d.product && (
                    <span className="sub" style={{ whiteSpace: 'pre-line' }}>
                      {d.product}
                    </span>
                  )}
                </td>
                {isLoan && (
                  <td style={{ whiteSpace: 'pre-line', maxWidth: 320 }}>
                    {d.product ? <b>{d.product}</b> : <span className="sub">—</span>}
                    {d.qty > 1 && <span className="sub">× {d.qty}</span>}
                    {d.specs && <span className="sub">{d.specs}</span>}
                    {d.notes && <span className="sub">{d.notes}</span>}
                    {d.stock_id && (
                      <span className="sub">
                        {[
                          d.purchase_price != null && `Purchase ${money(d.purchase_price)}`,
                          d.selling_price != null && `Selling ${money(d.selling_price)}`,
                          d.in_stock != null && `${d.in_stock} in stock`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </td>
                )}
                {stockCredit && (
                  <>
                    <td style={{ whiteSpace: 'normal', maxWidth: 280 }}>
                      {d.items.length ? (
                        d.items.map((i, n) => (
                          <div key={n}>
                            {i.name}
                            {i.serial ? <small> ({i.serial})</small> : null}{' '}
                            <span className="sub" style={{ display: 'inline' }}>
                              × {i.qty} @ {money(i.unit_price)}
                            </span>
                          </div>
                        ))
                      ) : (
                        <>
                          <span className="sub">Money only</span>
                          {d.product && (
                            <span style={{ whiteSpace: 'pre-line' }}>{d.product}</span>
                          )}
                        </>
                      )}
                      {d.receipt_no && <span className="sub">{d.receipt_no}</span>}
                      {d.upfront > 0 && (
                        <span className="sub">{money(d.upfront)} paid upfront</span>
                      )}
                    </td>
                    <td>
                      {d.given_by || '—'}
                      <span className="sub">{d.given_at}</span>
                    </td>
                  </>
                )}
                <td className="num">{money(d.amount)}</td>
                <td className="num">{money(d.paid)}</td>
                <td className="num">
                  <b>{money(d.balance)}</b>
                </td>
                <td>
                  {d.due_date}
                  <span className="sub">{dueText(d)}</span>
                </td>
                <td>
                  <Badge status={d.status} /> <VerifyBadge d={d} />
                  {d.last_paid_on && d.status === 'paid' && (
                    <span className="sub">paid {d.last_paid_on}</span>
                  )}
                </td>
                <td className="actions">
                  {stockCredit && d.verification === 'pending' && canVerify(me) && (
                    <button className="small primary" onClick={() => verify(d)}>
                      <BadgeCheck />
                      Verify
                    </button>
                  )}
                  {stockCredit &&
                    d.verification === 'verified' &&
                    isAdmin(me) &&
                    d.verified_by !== 'before verification' && (
                      <button
                        className="small ghost"
                        title="Undo verification"
                        onClick={() => unverify(d)}
                      >
                        <Undo2 />
                      </button>
                    )}
                  <button className="small" onClick={() => setPayingId(d.id)}>
                    <Receipt />
                    Payments
                  </button>
                  {edit && (
                    <>
                      <button className="small" onClick={() => openEdit(d)} title="Edit">
                        <Pencil />
                      </button>
                      {!d.sale_id && canDelete(me) && (
                        <button className="small danger" onClick={() => remove(d)} title="Delete">
                          <Trash2 />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={stockCredit ? 3 : isLoan ? 2 : 1}>Total ({shown.length})</td>
                <td className="num">{money(totals.amount)}</td>
                <td className="num">{money(totals.paid)}</td>
                <td className="num">{money(totals.balance)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {stockCredit && (
        <p className="hint" style={{ marginTop: 10 }}>
          In sales, what the customer paid upfront counts on the day of the sale, and each later
          payment counts on the day it is paid. Once fully paid, an admin or an accountant verifies
          the money. To cancel one, void its sale: the products go back to stock.
        </p>
      )}
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {giving && <GiveCredit onClose={() => setGiving(false)} onSaved={load} />}
      {paying && (
        <Payments
          mod={mod}
          kind={kind}
          debt={paying}
          edit={edit}
          onChanged={load}
          onClose={() => setPayingId(null)}
        />
      )}
    </section>
  );
}

function Payments({ mod, kind, debt, edit, onChanged, onClose }) {
  const { me, money, toast, shop } = useApp();
  // the shop's payment methods (Cash, MOMO CODE, BK Transfer, BPR Transfer): each one is an
  // account in the dashboard's "Balances by payment method"
  const methods = (shop?.payment_methods || 'Cash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const blank = () => ({ amount: '', paid_on: todayStr(), note: '', method: methods[0] || 'Cash' });
  const [list, setList] = useState([]);
  const [form, setForm] = useState(blank);
  const [error, setError] = useState('');

  const load = useCallback(() => api(`/${mod}/${debt.id}/payments`).then(setList), [mod, debt.id]);
  useEffect(() => {
    load();
  }, [load]);

  async function add(e) {
    e.preventDefault();
    setError('');
    try {
      await api(`/${mod}/${debt.id}/payments`, { method: 'POST', body: form });
      setForm(blank());
      toast('Payment recorded');
      load();
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }
  async function remove(p) {
    if (!await askConfirm('Remove this payment?')) return;
    await api('/payments/' + p.id, { method: 'DELETE' });
    load();
    onChanged();
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Modal
      wide
      title={(kind === 'loan' ? 'Paying back ' : 'Payments from ') + debt.person}
      onClose={onClose}
    >
      <p className="hint">
        Total {money(debt.amount)} · Paid {money(debt.paid)} · <b>Balance {money(debt.balance)}</b>{' '}
        · <Badge status={debt.status} /> <VerifyBadge d={debt} />
        {debt.given_by && (
          <>
            {' '}
            · Given by <b>{debt.given_by}</b> on {debt.given_at || debt.start_date}
          </>
        )}
        {kind === 'credit' && (
          <>
            {' '}
            · Date of payment <b>{debt.due_date}</b>
          </>
        )}
        {debt.verification === 'verified' && debt.verified_by && (
          <>
            {' '}
            · Verified by <b>{debt.verified_by}</b> {debt.verified_at}
          </>
        )}
      </p>
      {debt.items?.length > 0 && (
        <div className="table-wrap" style={{ marginBottom: 12 }}>
          <table>
            <thead>
              <tr>
                <th>Product given{debt.receipt_no ? ` (${debt.receipt_no})` : ''}</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {debt.items.map((i, n) => (
                <tr key={n}>
                  <td>
                    {i.name}
                    {i.serial && <span className="sub">Serial {i.serial}</span>}
                  </td>
                  <td className="num">{i.qty}</td>
                  <td className="num">{money(i.unit_price)}</td>
                  <td className="num">
                    <b>{money(i.qty * i.unit_price)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && debt.balance > 0 && (
        <form className="row" onSubmit={add}>
          <input
            type="number"
            step="0.01"
            min="0.01"
            placeholder="Amount"
            required
            value={form.amount}
            onChange={set('amount')}
          />
          <select
            required
            style={{ width: 'auto', minWidth: 150 }}
            value={form.method}
            onChange={set('method')}
            aria-label="Payment method"
            title={kind === 'loan' ? 'How you paid it back' : 'How the money was received'}
          >
            {methods.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input type="date" required value={form.paid_on} onChange={set('paid_on')} />
          <input
            type="text"
            placeholder="Note (optional)"
            value={form.note}
            onChange={set('note')}
          />
          <button className="primary">Record payment</button>
        </form>
      )}
      <p className="error">{error}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th className="num">Amount</th>
              <th>Method</th>
              <th>Note</th>
              <th>Recorded by</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <Empty cols={6}>No payments recorded yet.</Empty>}
            {list.map((p) => (
              <tr key={p.id}>
                <td>{p.paid_on}</td>
                <td className="num">{money(p.amount)}</td>
                <td>{p.method || 'Cash'}</td>
                <td>{p.note}</td>
                <td>{p.user_name || '—'}</td>
                <td className="actions">
                  {edit && canDelete(me) && (
                    <button className="small danger" onClick={() => remove(p)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row end">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
