import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { api, canDelete, canEdit, dueText, isAdmin, paymentMethods, PERSONAL_METHODS, todayStr, useApp, withPending } from '../lib.js';
import { Badge, Empty, FormFields, FormModal, initialValues, Modal } from '../components/ui.jsx';
import GiveCredit from '../components/GiveCredit.jsx';
import { useItemFields } from './Stock.jsx';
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

/** "Paid with" picker; methods = the shop's payment methods, or the admin's own ('' = not set). */
const methodField = (methods, label) =>
  methods?.length
    ? [
        {
          name: 'payment_method',
          label,
          type: 'select',
          options: methods.map((m) => [m, m || 'Not set']),
          default: methods[0],
        },
      ]
    : [];

const fieldsFor = (kind, stock = false, methods = null, products = [], stockExtra = [], moreItems = null) =>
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
        ...methodField(methods, 'Money given with (Cash, MoMo, bank…)'),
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
    : loanFields(stock, methods, products, stockExtra, moreItems);

/** A loan is money borrowed (the default) or a product taken on loan. */
/** The products of the purchase this loan comes from, one per line (`max` lines at most). */
const boughtText = (d, max = Infinity) => {
  const names = d.bought.map((i) => (i.qty === 1 ? i.name : `${i.name} × ${i.qty}`));
  const more = names.length - max;
  return (more > 0 ? [...names.slice(0, max), `+ ${more} more`] : names).join('\n');
};
const isMoney = (v) => v.loan_type !== 'product';
const isProduct = (v) => v.loan_type === 'product';
const only = (test, list) => list.map((f) => ({ ...f, showIf: test }));
const ticked = (v) => Boolean(v) && v !== '0' && v !== 'false';
/** For a product loan: shown only for products, and only when the stock field's own condition holds. */
const forProduct = (list) =>
  list.map((f) => ({ ...f, showIf: (v) => isProduct(v) && (!f.showIf || f.showIf(v)) }));

/**
 * stockExtra = the Stock › Add product fields (brand, category, device specs, warranty, photo, online
 * store…) offered when a business loan of a product is added; it goes into stock with them.
 */
const loanFields = (stock, methods, products, stockExtra = [], moreItems = null) => [
  {
    name: 'loan_type',
    label: 'What did you borrow?',
    type: 'select',
    options: [
      ['money', 'Money'],
      ['product', 'A product'],
    ],
    default: 'money',
    full: true,
    // the choice is only offered when adding; an existing loan keeps its type
    ...(stock === 'add' || stock === 'choose' ? {} : { showIf: () => false }),
  },
  {
    name: 'person',
    label: 'Lender name (who gave the loan)',
    required: true,
    full: true,
  },
  { name: 'phone', label: 'Phone' },
  { name: 'email', label: 'Email', type: 'email' },
  ...only(isProduct, [
    {
      name: 'product',
      label: 'Product he gave (e.g. HP EliteBook 840 G5)',
      full: true,
      required: true,
      // type to search the products already in stock, or write a new one
      suggestions: products,
      placeholder: products.length ? 'Search a product or type a new one…' : undefined,
    },
    {
      name: 'specs',
      label: 'Specs (e.g. Core i5, 8GB RAM, 256GB SSD, 14")',
      type: 'textarea',
      full: true,
    },
  ]),
  {
    name: 'amount',
    label: 'Amount borrowed',
    type: 'number',
    step: '0.01',
    min: 0.01,
    required: true,
    showIf: isMoney,
  },
  ...only(isProduct, [
    {
      name: 'amount',
      label: stock === 'add' || stock === 'edit' ? 'Loan price (total) = purchase price' : 'Loan price (total)',
      type: 'number',
      step: '0.01',
      min: 0.01,
      required: true,
    },
  ]),
  // quantity comes from the serial numbers when the product is tracked by serial
  ...forProduct(
    loanStockFields(stock === 'choose' ? false : stock).map((f) =>
      f.name === 'qty' ? { ...f, showIf: (v) => !ticked(v.track_serials) } : f,
    ),
  ),
  ...(stock === 'add' ? forProduct(stockExtra) : []),
  // more products in the same loan, each with its own details ("+ Add another product")
  ...(stock === 'add' && moreItems
    ? [{ name: 'more_items', type: 'custom', default: [], showIf: isProduct, render: moreItems }]
    : []),
  ...only(isMoney, methodField(methods, 'Money received through (Cash, MoMo, bank…)')),
  // a product loan moves no money now: the method is how it will be paid (no balance changes)
  ...only(isProduct, methodField(methods, 'Payment method (how you will pay for it)')),
  { name: 'start_date', label: 'Date given', type: 'date', default: todayStr() },
  { name: 'due_date', label: 'Due date (pay by)', type: 'date', required: true },
  {
    name: 'notes',
    label: 'Description',
    type: 'textarea',
    full: true,
    showIf: isMoney,
    placeholder: 'What the money is for…',
  },
  {
    name: 'notes',
    label: 'Other description (colour, condition, serial…)',
    type: 'textarea',
    full: true,
    showIf: isProduct,
  },
];

/** What is sent for a loan: a money loan carries no product details. */
function loanBody({ loan_type, ...v }) {
  if (loan_type === 'product') return v;
  return { ...v, product: null, specs: null, qty: null, selling_price: undefined, more_items: undefined };
}

/** The fields of one more product in a loan: name, specs, loan price, quantity, selling price, stock details. */
const moreItemFields = (products, stockExtra) => [
  {
    name: 'product',
    label: 'Product',
    full: true,
    required: true,
    suggestions: products,
    placeholder: products.length ? 'Search a product or type a new one…' : undefined,
  },
  { name: 'specs', label: 'Specs', type: 'textarea', full: true },
  { name: 'amount', label: 'Loan price (total) = purchase price', type: 'number', step: '0.01', min: 0.01, required: true },
  { name: 'qty', label: 'Quantity', type: 'number', min: 1, step: '1', default: 1, showIf: (v) => !ticked(v.track_serials) },
  { name: 'selling_price', label: 'Selling price (each)', type: 'number', step: '0.01', min: 0 },
  ...stockExtra,
];

/** "+ Add another product": the 2nd, 3rd… products of a loan, each as its own card. */
function MoreProducts({ list, onChange, fields, first }) {
  const { money } = useApp();
  const items = list || [];
  const setItem = (i, k, v) => onChange(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  const total =
    Number(first || 0) + items.reduce((t, it) => t + (Number(it.amount) || 0), 0);
  return (
    <div className="loan-more">
      {items.map((it, i) => (
        <div key={i} className="buy-stock-details">
          <h4>
            Product {i + 2}
            <button
              type="button"
              className="small danger"
              style={{ marginLeft: 'auto' }}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              <Trash2 /> Remove
            </button>
          </h4>
          <FormFields fields={fields} values={it} set={(k, v) => setItem(i, k, v)} autoFocus={false} />
        </div>
      ))}
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: '6px 0' }}>
        <button type="button" onClick={() => onChange([...items, initialValues(fields)])}>
          <Plus /> Add another product
        </button>
        {items.length > 0 && (
          <span>
            Total loan ({items.length + 1} products): <b>{money(total)}</b>
          </span>
        )}
      </div>
    </div>
  );
}

/** Loans (money I owe) and Credits (money owed to me) share this page. */
export default function Debts({ kind, intent, personal = false }) {
  const { me, money, toast, refresh, shop } = useApp();
  const methods = useMemo(
    () => (personal ? PERSONAL_METHODS : paymentMethods(shop)),
    [personal, shop?.payment_methods], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // the add / edit form also offers "Pending" (nothing paid or received yet: no money moves)
  const formMethods = useMemo(() => (personal ? methods : withPending(methods)), [personal, methods]);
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

  // Business loans of a product: the same details as Stock › Add product. The loan form already has
  // the name, quantity, prices and specs, so those are left out.
  const itemFields = useItemFields(false);
  const stockExtra = useMemo(
    () =>
      isLoan && !personal
        ? itemFields
            .filter((f) => !['name', 'quantity', 'unit_price', 'cost_price', 'specs'].includes(f.name))
            .map((f) =>
              f.name === 'serials'
                ? { ...f, label: 'Serial numbers / IMEI (one per line)', required: true }
                : f,
            )
        : [],
    [itemFields, isLoan, personal],
  );

  // Business loans: the product names already in stock, to search while typing the product.
  const [productNames, setProductNames] = useState([]);
  useEffect(() => {
    if (!isLoan || personal || !edit) return;
    api('/catalog')
      .then((r) => setProductNames([...new Set(r.map((i) => i.name).filter(Boolean))]))
      .catch(() => {});
  }, [isLoan, personal, edit]);

  // people already saved (name, phone, email): typing a known name fills in the phone and email
  const [people, setPeople] = useState([]);
  useEffect(() => {
    if (!edit) return;
    api('/people' + (personal ? '?scope=personal' : ''))
      .then(setPeople)
      .catch(() => {});
  }, [edit, personal]);
  const withPeople = useCallback(
    (fields) => {
      if (!people.length) return fields;
      const find = (v) => people.find((p) => p.name.toLowerCase() === String(v || '').trim().toLowerCase());
      return fields.map((f) =>
        f.name === 'person'
          ? {
              ...f,
              suggestions: people.map((p) => p.name),
              placeholder: 'Type a name or pick someone saved…',
              fill: (v) => {
                const p = find(v);
                return p && { phone: p.phone, email: p.email };
              },
            }
          : f,
      );
    },
    [people],
  );
  const moreFields = useMemo(() => moreItemFields(productNames, stockExtra), [productNames, stockExtra]);
  const renderMore = useCallback(
    ({ value, set, values }) => <MoreProducts list={value} onChange={set} fields={moreFields} first={values.amount} />,
    [moreFields],
  );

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
        fields: withPeople(
          fieldsFor(kind, isLoan && (personal ? 'choose' : 'add'), formMethods, productNames, stockExtra, renderMore),
        ),
        intro:
          kind === 'credit'
            ? `Date given: ${new Date().toLocaleString('en-GB')} (set automatically, can't be changed).`
            : isLoan && !personal
              ? 'Money borrowed goes into the account it arrived in. A product borrowed goes into stock with the loan price as its purchase price.'
              : undefined,
        onSave: async (v) => {
          const d = isLoan ? loanBody(v) : v;
          await api('/' + mod, { method: 'POST', body: d });
          toast(isLoan && !personal && d.product ? 'Saved · product added to stock' : 'Saved');
          load();
        },
      }),
    [kind, mod, toast, load, formMethods, productNames, stockExtra, withPeople, renderMore],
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
          d.bought && boughtText(d),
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
      fields: fieldsFor(
        kind,
        isLoan && d.stock_id && d.selling_price !== null && 'edit',
        // only money lent / borrowed has a method; an older personal record keeps its own until changed
        d.sale_id || d.stock_id || d.bought
          ? null
          : personal && !methods.includes(d.payment_method)
            ? [d.payment_method || '', ...methods]
            : formMethods,
        isLoan && !personal ? productNames : [],
      )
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
      initial: {
        ...d,
        payment_method: d.payment_method || (personal ? '' : methods?.[0]),
        loan_type: d.stock_id || d.product ? 'product' : 'money',
      },
      onSave: async (v) => {
        await api(`/${mod}/${d.id}`, { method: 'PUT', body: isLoan ? loanBody(v) : v });
        toast('Updated');
        load();
      },
    });
  async function remove(d) {
    if (d.sale_id) {
      if (
        !await askConfirm(
          `This credit comes from sale ${d.receipt_no || ''}. Void that sale? Its products go back into stock and this credit is removed.`,
        )
      )
        return;
      try {
        await api(`/sales/${d.sale_id}/void`, { method: 'POST' });
        toast('Sale voided, credit removed');
        load();
      } catch (e) {
        toast(e.message);
      }
      return;
    }
    if (
      !await askConfirm(
        d.stock_id
          ? `Delete the loan from "${d.person}"? This also removes its payments and "${d.product}" from stock. The admin can restore it from Activity within 72 hours.`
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
              {isLoan && <th>What was borrowed</th>}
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
                    <b title={d.bought ? boughtText(d) : undefined}>
                      {d.bought ? boughtText(d, 5) : d.product || 'Money'}
                    </b>
                    {!d.product && !d.bought && d.payment_method && (
                      <span className="sub">Received through {d.payment_method}</span>
                    )}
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
                              × {i.qty} {i.unit_price === 0 ? '· Included' : `@ ${money(i.unit_price)}`}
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
                      {canDelete(me) && (
                        <button
                          className="small danger"
                          onClick={() => remove(d)}
                          title={d.sale_id ? 'Delete (voids the sale)' : 'Delete'}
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
          methods={methods}
          noMethod={personal ? 'Not set' : 'Cash'}
          debt={paying}
          edit={edit}
          onChanged={load}
          onClose={() => setPayingId(null)}
        />
      )}
    </section>
  );
}

function Payments({ mod, kind, methods, noMethod, debt, edit, onChanged, onClose }) {
  const { me, money, toast } = useApp();
  const [list, setList] = useState([]);
  const blank = () => ({ amount: '', paid_on: todayStr(), method: methods?.[0] || '', note: '' });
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
  async function changeMethod(p, method) {
    try {
      await api(`/payments/${p.id}/method`, { method: 'PATCH', body: { method } });
      toast(`Payment moved to ${method}`);
      load();
      onChanged();
    } catch (err) {
      toast(err.message);
    }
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
      {debt.bought && (
        <p style={{ whiteSpace: 'pre-line' }}>
          <b>Products bought</b>
          {'\n' + boughtText(debt)}
        </p>
      )}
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
                  <td className="num">{i.unit_price === 0 ? '' : money(i.unit_price)}</td>
                  <td className="num">
                    <b>{i.unit_price === 0 ? 'Included' : money(i.qty * i.unit_price)}</b>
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
          {methods?.length > 0 && (
            <select aria-label="Paid with" value={form.method} onChange={set('method')}>
              {methods.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          )}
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
              {methods && <th>Paid with</th>}
              <th>Note</th>
              <th>Recorded by</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && <Empty cols={methods ? 6 : 5}>No payments recorded yet.</Empty>}
            {list.map((p) => (
              <tr key={p.id}>
                <td>{p.paid_on}</td>
                <td className="num">{money(p.amount)}</td>
                {methods && (
                  <td>
                    {edit ? (
                      <select
                        aria-label="Paid with"
                        value={p.method || noMethod}
                        onChange={(e) => changeMethod(p, e.target.value)}
                      >
                        {[...new Set([p.method || noMethod, ...methods])].map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    ) : (
                      p.method || noMethod
                    )}
                  </td>
                )}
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
