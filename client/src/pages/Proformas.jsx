import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Printer,
  Pencil,
  Trash2,
  Copy,
  X,
  ShoppingCart,
  CheckCircle2,
  PackageCheck,
  Building2,
} from 'lucide-react';
import { api, canEdit, hasFeature, isAdmin, todayStr, useApp, canDelete } from '../lib.js';
import { Empty, Modal, ImageField } from '../components/ui.jsx';
import {
  InvoiceSheet,
  printInvoice,
  invoiceFileName,
  lines,
  amount,
  dayMonthYear,
} from '../components/InvoiceSheet.jsx';
import { ModernProforma, CorporateProforma, SmartHubProforma } from '../components/ProformaDesigns.jsx';
import { CococeProforma, CococeDelivery } from '../components/CococeDocs.jsx';
import '../proforma-designs.css';
import { askConfirm, showAlert } from '../dialog.jsx';

// Proforma books: Max Computer plus the companies whose details the admin enters.
// The key is stored on each proforma (template column) and picks its printed layout.
// The 2nd (COCOCE LTD), 3rd (Kigali Hub) and 4th (Max Computer) books were removed. COCOCE LTD's
// details stay: the 1st book, delivery notes and warranties print with them (edited from the 1st book).
const COMPANIES = ['classic', 'smarthub'];
const companyInfo = (shop, key) =>
  key === 'classic'
    ? {
        name: shop.shop_name || 'Max Computer Ltd',
        logo: shop.shop_logo || '/cococe-mark.png', // COCOCE's round mark when no shop logo is uploaded
        sub: '1st proforma',
        ready: true,
      }
    : {
        ...(shop.pf_companies?.[key] || {}),
        name:
          shop.pf_companies?.[key]?.name ||
          (key === 'modern'
            ? 'COCOCE LTD'
            : key === 'corporate'
              ? 'KIGALI HUB'
              : key === 'smarthub'
                ? 'SMART HUB LTD'
                : 'MAX COMPUTER LTD'),
        sub:
          key === 'modern'
            ? '2nd proforma'
            : key === 'corporate'
              ? '3rd proforma'
              : key === 'smarthub'
                ? '2nd proforma'
                : '4th proforma',
        ready: Boolean(shop.pf_companies?.[key]?.name),
      };
const lastCompany = () => {
  try {
    const v = localStorage.getItem('pf-company');
    return COMPANIES.includes(v) ? v : 'classic';
  } catch {
    return 'classic';
  }
};

/*
 * Proforma invoices and delivery notes share the same fields (client, TIN/phone, date, item lines,
 * conditions, note). Only proformas carry tax and can be converted to a sale.
 */
const KINDS = {
  proforma: {
    path: 'proformas',
    module: 'proformas',
    name: 'proforma',
    Name: 'Proforma',
    plural: 'proformas',
    title: 'PROFORMA INVOICE',
    numberLabel: 'PROFORMA No',
    withTax: true,
    defaultTerms: (shop) => shop.proforma_terms || '',
  },
  delivery: {
    path: 'deliveries',
    module: 'deliveries',
    name: 'delivery note',
    Name: 'Delivery note',
    plural: 'delivery notes',
    title: 'DELIVERY NOTE',
    numberLabel: 'DELIVERY No',
    withTax: false,
    // same conditions as on sales receipts (Settings → receipt conditions)
    defaultTerms: (shop) => shop.delivery_terms || shop.receipt_terms || '',
  },
};

export default function Proformas(props) {
  return <DocumentsPage kind="proforma" {...props} />;
}
export function Deliveries(props) {
  return <DocumentsPage kind="delivery" {...props} />;
}

const TAX_LABEL = {
  added: 'Tax added on top of prices',
  included: 'Prices already include tax',
  none: 'No tax',
};

/** Totals printed under the item lines. */
function docTotals(p) {
  const rate = Number(p.tax_rate) || 0;
  const tax = Number(p.tax_amount) || 0;
  const sub = p.subtotal ?? p.total;
  if (p.tax_mode === 'added') {
    return [
      { label: 'TOTAL EXCL. TAX', value: sub },
      { label: `TAX ${rate}%`, value: tax },
      { label: 'TOTAL INCL. TAX', value: p.total, strong: true },
    ];
  }
  if (p.tax_mode === 'included') {
    return [
      { label: 'TOTAL EXCL. TAX', value: Math.round((p.total - tax) * 100) / 100 },
      { label: `TAX ${rate}% (INCLUDED)`, value: tax },
      { label: 'TOTAL INCL. TAX', value: p.total, strong: true },
    ];
  }
  return [{ label: 'TOTAL', value: p.total, strong: true }];
}

function DocumentsPage({ kind, intent }) {
  const K = KINDS[kind];
  const { me, money, toast, go, shop } = useApp();
  const edit = canEdit(me, K.module);
  const isPf = kind === 'proforma';
  const [company, setCompany] = useState(isPf ? lastCompany() : null);
  const [editingCompany, setEditingCompany] = useState(false);
  useEffect(() => {
    if (isPf) {
      try {
        localStorage.setItem('pf-company', company);
      } catch {}
    }
  }, [isPf, company]);
  const co = isPf ? companyInfo(shop, company) : null;
  const [q, setQ] = useState(intent?.q || '');
  const [from, setFrom] = useState(intent?.q ? '2000-01-01' : todayStr().slice(0, 8) + '01');
  const [to, setTo] = useState(todayStr());
  const [rows, setRows] = useState([]);
  const [view, setView] = useState(null); // document being previewed
  const [form, setForm] = useState(null); // { initial } when the form is open

  const load = useCallback(
    () =>
      api(
        `/${K.path}?from=${from}&to=${to}&q=${encodeURIComponent(q)}${company ? `&company=${company}` : ''}`,
      )
        .then(setRows)
        .catch((e) => toast(e.message)),
    [K.path, from, to, q, company, toast],
  );
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    if (!edit) return;
    if (intent?.action === 'add') setForm({ initial: null });
    if (intent?.fromProforma) {
      const p = intent.fromProforma;
      setForm({
        initial: {
          client_name: p.client_name,
          client_tin: p.client_tin,
          issued_on: todayStr(),
          items: p.items,
          note: p.note,
          proforma_no: p.number,
        },
      });
    }
  }, [intent, edit]);

  async function remove(p) {
    if (!await askConfirm(`Delete ${K.name} ${p.number} for ${p.client_name}?`)) return;
    try {
      await api(`/${K.path}/${p.id}`, { method: 'DELETE' });
      toast(`${K.Name} deleted`);
      setView(null);
      load();
    } catch (e) {
      showAlert(e.message);
    }
  }

  const total = rows.reduce((t, r) => t + r.total, 0);
  const ownBook = !isPf || company === 'classic';

  return (
    <>
      {isPf && (
        <div className="pf-companies" role="tablist" aria-label="Company">
          {COMPANIES.map((k) => {
            const c = companyInfo(shop, k);
            return (
              <button
                key={k}
                role="tab"
                aria-selected={company === k}
                className={`pf-company co-${k} ${company === k ? 'on' : ''}`}
                onClick={() => {
                  setCompany(k);
                  setView(null);
                }}
              >
                {c.logo ? (
                  <img src={c.logo} alt="" />
                ) : (
                  <span className="pf-co-ini">{c.name.slice(0, 2).toUpperCase()}</span>
                )}
                <span>
                  <b>{c.name}</b>
                  <small>
                    {c.sub}
                    {!c.ready ? ' · not set up' : ''}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {isPf && company === 'classic' && isAdmin(me) && (
        <div className="pf-co-setup">
          <span>
            Proformas, delivery notes and warranties of <b>{companyInfo(shop, 'modern').name}</b>{' '}
            print with these company details.
          </span>
          <button className="small" onClick={() => setEditingCompany(true)}>
            <Building2 />
            Company details
          </button>
        </div>
      )}
      {isPf && !ownBook && (
        <div className="pf-co-setup">
          <span>
            {co.ready ? (
              <>
                Proformas for <b>{co.name}</b>
                {co.tin ? ` · TIN ${co.tin}` : ''}. They print with this company's details.
              </>
            ) : (
              <>
                Proformas saved here belong to this company. Add its details (name, logo, TIN, bank
                account, stamp…) so they print on its proformas.
              </>
            )}
          </span>
          {isAdmin(me) && (
            <button
              className={co.ready ? 'small' : 'small primary'}
              onClick={() => setEditingCompany(true)}
            >
              <Building2 />
              Company details
            </button>
          )}
        </div>
      )}
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder={`${K.Name} number, client, TIN or item…`}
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
        {edit && (
          <button className="primary" onClick={() => setForm({ initial: null })}>
            <Plus />
            New {K.name}
            {isPf && !ownBook ? ` · ${co.name}` : ''}
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{K.Name}</th>
              <th>Date</th>
              <th>Client</th>
              <th>TIN / Phone</th>
              <th className="num">Items</th>
              <th className="num">Total</th>
              <th>By</th>
              <th>{isPf ? 'Status' : 'From proforma'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <Empty cols={8}>No {K.plural} found.</Empty>}
            {rows.map((r) => (
              <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setView(r)}>
                <td>
                  <b>{r.number}</b>
                </td>
                <td>{dayMonthYear(r.issued_on)}</td>
                <td>{r.client_name}</td>
                <td>{r.client_tin || '—'}</td>
                <td className="num">{r.items.length}</td>
                <td className="num">
                  <b>{money(r.total)}</b>
                  {isPf && r.tax_mode && r.tax_mode !== 'none' && (
                    <span className="sub">incl. tax {money(r.tax_amount)}</span>
                  )}
                </td>
                <td>{r.user_name}</td>
                <td>
                  {isPf ? (
                    r.sale_id ? (
                      <span className="badge paid">Sold · {r.receipt_no}</span>
                    ) : (
                      <span className="badge">Open</span>
                    )
                  ) : (
                    r.proforma_no || '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={5}>
                  Total ({rows.length} {K.plural})
                </td>
                <td className="num">{money(total)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {view && (
        <DocView
          K={K}
          p={view}
          onClose={() => setView(null)}
          onEdit={
            edit
              ? () => {
                  setForm({ initial: view });
                  setView(null);
                }
              : undefined
          }
          onCopy={
            edit
              ? () => {
                  setForm({
                    initial: { ...view, id: undefined, number: undefined, issued_on: todayStr() },
                  });
                  setView(null);
                }
              : undefined
          }
          onDelete={edit && canDelete(me) ? () => remove(view) : undefined}
          onConvert={
            ownBook && isPf && hasFeature(me, 'sales') && canEdit(me, 'sales') && !view.sale_id
              ? () => {
                  const p = view;
                  setView(null);
                  go('sales', { proforma: p });
                }
              : undefined
          }
          onDelivery={
            ownBook && isPf && canEdit(me, 'deliveries')
              ? () => {
                  const p = view;
                  setView(null);
                  go('deliveries', { fromProforma: p });
                }
              : undefined
          }
          onOpenSale={view.sale_id ? () => go('sales', { q: view.receipt_no }) : undefined}
        />
      )}
      {form && (
        <DocForm
          K={K}
          company={company}
          initial={form.initial}
          onClose={() => setForm(null)}
          onSaved={(p) => {
            setForm(null);
            setView(p);
            load();
          }}
        />
      )}
      {editingCompany && (
        <CompanyForm
          k={company === 'classic' ? 'modern' : company}
          onClose={() => setEditingCompany(false)}
        />
      )}
    </>
  );
}

/* ---------------- preview / print ---------------- */

function DocView({ K, p, onClose, onEdit, onCopy, onDelete, onConvert, onDelivery, onOpenSale }) {
  return (
    <Modal title={`${K.Name} ${p.number}`} onClose={onClose} wide>
      {p.sale_id && (
        <div className="pf-banner done">
          <CheckCircle2 size={16} /> Converted to sale <b>{p.receipt_no}</b>.
          <button className="small" onClick={onOpenSale}>
            Open sale
          </button>
        </div>
      )}
      <DocSheet K={K} p={p} />
      <div className="row end">
        {onConvert && (
          <button className="primary" onClick={onConvert}>
            <ShoppingCart />
            Convert to sale
          </button>
        )}
        {onDelivery && (
          <button onClick={onDelivery}>
            <PackageCheck />
            Make delivery note
          </button>
        )}
        {onDelete && (
          <button className="danger" onClick={onDelete}>
            <Trash2 />
            Delete
          </button>
        )}
        {onCopy && (
          <button onClick={onCopy}>
            <Copy />
            Copy as new
          </button>
        )}
        {onEdit && (
          <button onClick={onEdit}>
            <Pencil />
            Edit
          </button>
        )}
        <button onClick={onClose}>Close</button>
        <button
          className="primary"
          onClick={() => printInvoice(invoiceFileName(p.client_name, p.number))}
        >
          <Printer />
          Print A4
        </button>
      </div>
    </Modal>
  );
}

function DocSheet({ K, p }) {
  const { shop } = useApp();
  if (K.withTax && p.template === 'modern') return <ModernProforma p={p} />;
  if (K.withTax && p.template === 'corporate') return <CorporateProforma p={p} />;
  if (K.withTax && p.template === 'smarthub') return <SmartHubProforma p={p} />;
  // COCOCE's own designs: the 1st proforma book and every delivery note
  if (K.withTax && (!p.template || p.template === 'classic')) return <CococeProforma p={p} />;
  if (!K.withTax) return <CococeDelivery p={p} />;
  const meta = [
    p.proforma_no && `Ref. proforma: ${p.proforma_no}`,
    p.note && `Note: ${p.note}`,
  ].filter(Boolean);
  return (
    <InvoiceSheet
      title={K.title}
      number={p.number ? { label: K.numberLabel, value: p.number } : null}
      client={{ name: p.client_name, tin: p.client_tin, date: p.issued_on }}
      company={K.withTax && p.template === 'khali' ? shop.pf_companies?.khali : undefined}
      rows={p.items.map((i) => ({
        description: i.description,
        qty: i.qty,
        unit_price: i.unit_price,
      }))}
      totals={K.withTax ? docTotals(p) : [{ label: 'TOTAL', value: p.total, strong: true }]}
      validity={K.withTax ? p.validity || '1 month' : null}
      meta={meta.length ? meta.map((m, i) => <div key={i}>{m}</div>) : null}
      terms={{ style: 'bullets', items: lines(p.conditions) }}
      receivedBy={!K.withTax}
    />
  );
}

/* ---------------- create / edit form ---------------- */

const blankLine = () => ({
  key: Math.random().toString(36).slice(2),
  description: '',
  qty: 1,
  unit_price: '',
});
const round2 = (n) => Math.round(n * 100) / 100;

function DocForm({ K, company, initial, onClose, onSaved }) {
  const { shop, money, toast, feature } = useApp();
  const design = K.withTax ? initial?.template || company || 'classic' : 'classic';
  const other = design !== 'classic'; // 2nd / 3rd company
  const [client, setClient] = useState({
    client_name: initial?.client_name || '',
    client_tin: initial?.client_tin || '',
    issued_on: initial?.issued_on || todayStr(),
  });
  const [items, setItems] = useState(() =>
    initial?.items?.length ? initial.items.map((i) => ({ ...blankLine(), ...i })) : [blankLine()],
  );
  const [conditions, setConditions] = useState(
    initial?.id
      ? initial.conditions || ''
      : (initial?.conditions ??
          (other ? shop.pf_companies?.[design]?.terms || '' : K.defaultTerms(shop))),
  );
  const [note, setNote] = useState(initial?.note || '');
  const [taxMode, setTaxMode] = useState(
    initial?.tax_mode || (design === 'khali' ? 'none' : 'included'),
  );
  const [extra, setExtra] = useState({
    client_phone: initial?.client_phone || '',
    client_location: initial?.client_location || '',
    rfq_ref: initial?.rfq_ref || '',
    validity: initial?.validity || '',
  });
  const setX = (k) => (e) => setExtra((x) => ({ ...x, [k]: e.target.value }));
  const [taxRate, setTaxRate] = useState(
    initial?.tax_mode && initial.tax_mode !== 'none' ? initial.tax_rate : (shop.tax_rate ?? 18),
  );
  const [catalog, setCatalog] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/catalog')
      .then(setCatalog)
      .catch(() => {});
    if (feature('customers'))
      api('/customers')
        .then(setCustomers)
        .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setC = (k) => (e) => {
    const v = e.target.value;
    setClient((c) => {
      const next = { ...c, [k]: v };
      // picking a known customer fills in their phone
      if (k === 'client_name' && !c.client_tin) {
        const known = customers.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
        if (known?.phone) next.client_tin = known.phone;
      }
      return next;
    });
  };

  const updateLine = (key, patch) =>
    setItems((list) =>
      list.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        // typing/choosing a stock product fills in its selling price
        if (
          patch.description !== undefined &&
          (l.unit_price === '' || Number(l.unit_price) === 0)
        ) {
          const p = catalog.find(
            (c) => c.name.toLowerCase() === patch.description.trim().toLowerCase(),
          );
          if (p) next.unit_price = p.unit_price;
        }
        return next;
      }),
    );

  const filled = items.filter((l) => l.description.trim());
  const subtotal = round2(
    filled.reduce((t, l) => t + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0),
  );
  const mode = K.withTax ? taxMode : 'none';
  const rate = Number(taxRate) || 0;
  const tax =
    mode === 'added'
      ? round2((subtotal * rate) / 100)
      : mode === 'included'
        ? round2((subtotal * rate) / (100 + rate))
        : 0;
  const total = mode === 'added' ? round2(subtotal + tax) : subtotal;

  const body = () => ({
    ...client,
    conditions,
    note,
    ...(K.withTax
      ? { tax_mode: mode, tax_rate: rate, template: design, ...extra }
      : {
          proforma_no: initial?.proforma_no || '',
          client_phone: extra.client_phone,
          client_location: extra.client_location,
        }),
    items: filled.map((l) => ({
      description: l.description.trim(),
      qty: Number(l.qty),
      unit_price: Number(l.unit_price) || 0,
    })),
  });

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!filled.length) return setError('Add at least one item');
    setBusy(true);
    try {
      const saved = initial?.id
        ? await api(`/${K.path}/${initial.id}`, { method: 'PUT', body: body() })
        : await api(`/${K.path}`, { method: 'POST', body: body() });
      toast(`${K.Name} ${saved.number} saved`);
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (preview) {
    const b = body();
    return (
      <Modal title={`Preview ${K.name}`} onClose={() => setPreview(false)} wide>
        <DocSheet
          K={K}
          p={{
            ...b,
            number: initial?.number,
            subtotal,
            tax_amount: tax,
            tax_rate: rate,
            tax_mode: mode,
            total,
          }}
        />
        <p className="error">{error}</p>
        <div className="row end">
          <button onClick={() => setPreview(false)}>Back to form</button>
          <button className="primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : `Save ${K.name}`}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={initial?.id ? `Edit ${K.name} ${initial.number}` : `New ${K.name}`}
      onClose={onClose}
      wide
    >
      <form onSubmit={save} className="proforma-form">
        {initial?.proforma_no && !initial?.id && (
          <p className="hint">
            Made from proforma <b>{initial.proforma_no}</b>. Check the items before saving.
          </p>
        )}
        {other && (
          <p className="hint" style={{ marginTop: 0 }}>
            Company: <b>{companyInfo(shop, design).name}</b>
          </p>
        )}
        <h3 className="form-section">Client</h3>
        <div className="grid3">
          <label>
            Client name *
            <input
              required
              autoFocus
              list="pf-customers"
              value={client.client_name}
              onChange={setC('client_name')}
              placeholder="e.g. Q-SOURCING RWANDA"
            />
          </label>
          <label>
            TIN / Phone
            <input
              value={client.client_tin}
              onChange={setC('client_tin')}
              placeholder="e.g. 101823201"
            />
          </label>
          <label>
            Date *
            <input type="date" required value={client.issued_on} onChange={setC('issued_on')} />
          </label>
        </div>
        {
          <div className="grid2" style={{ marginTop: 6 }}>
            <label>
              Client phone (Tel)
              <input
                value={extra.client_phone}
                onChange={setX('client_phone')}
                placeholder="e.g. +250 788 000 000"
              />
            </label>
            <label>
              Client location
              <input
                value={extra.client_location}
                onChange={setX('client_location')}
                placeholder="e.g. KIGALI"
              />
            </label>
            {K.withTax && (
            <>
            <label>
              RFQ reference
              <input
                value={extra.rfq_ref}
                onChange={setX('rfq_ref')}
                placeholder="e.g. 3700/2026"
              />
            </label>
            <label>
              Validity
              <input
                value={extra.validity}
                onChange={setX('validity')}
                placeholder="e.g. 1 month"
              />
            </label>
            </>
            )}
          </div>
        }
        <datalist id="pf-customers">
          {customers.map((c) => (
            <option key={c.id} value={c.name}>
              {c.phone}
            </option>
          ))}
        </datalist>

        <h3 className="form-section">Items</h3>
        <div className="pf-lines">
          <div className="pf-line head">
            <span>No</span>
            <span>Item description</span>
            <span>Quantity</span>
            <span>Unit price</span>
            <span>Total</span>
            <span />
          </div>
          {items.map((l, i) => (
            <div key={l.key} className="pf-line">
              <span className="pf-no">{i + 1}</span>
              <input
                list="pf-catalog"
                placeholder="e.g. MOUSE WIRELESS"
                value={l.description}
                aria-label={`Item ${i + 1} description`}
                onChange={(e) => updateLine(l.key, { description: e.target.value })}
              />
              <input
                type="number"
                min="0.01"
                step="any"
                value={l.qty}
                aria-label={`Item ${i + 1} quantity`}
                onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                required={Boolean(l.description.trim())}
              />
              <input
                type="number"
                min="0"
                step="any"
                value={l.unit_price}
                aria-label={`Item ${i + 1} unit price`}
                placeholder="0"
                onChange={(e) => updateLine(l.key, { unit_price: e.target.value })}
              />
              <span className="pf-total">
                {amount((Number(l.qty) || 0) * (Number(l.unit_price) || 0))}
              </span>
              <button
                type="button"
                className="small ghost danger"
                aria-label="Remove line"
                disabled={items.length === 1}
                onClick={() => setItems((list) => list.filter((x) => x.key !== l.key))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
        <datalist id="pf-catalog">
          {catalog.map((c) => (
            <option key={c.id} value={c.name}>
              {money(c.unit_price)}
            </option>
          ))}
        </datalist>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <button
            type="button"
            className="small"
            onClick={() => setItems((list) => [...list, blankLine()])}
          >
            <Plus />
            Add line
          </button>
          <b style={{ fontSize: 16 }}>Total: {money(total)}</b>
        </div>

        {K.withTax && (
          <>
            <h3 className="form-section">Tax</h3>
            <div className="grid3">
              <label>
                How tax is shown
                <select value={taxMode} onChange={(e) => setTaxMode(e.target.value)}>
                  {Object.entries(TAX_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {taxMode !== 'none' && (
                <label>
                  Tax rate (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                  />
                </label>
              )}
              {taxMode !== 'none' && (
                <div className="pf-tax-sum">
                  <span>
                    Excl. tax <b>{money(total - tax)}</b>
                  </span>
                  <span>
                    Tax <b>{money(tax)}</b>
                  </span>
                  <span>
                    Incl. tax <b>{money(total)}</b>
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        <h3 className="form-section">Conditions</h3>
        <label>
          One condition per line. They print as a bullet list.
          <textarea
            rows={K.withTax ? 6 : 3}
            value={conditions}
            onChange={(e) => setConditions(e.target.value)}
          />
        </label>
        <label>
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => (filled.length ? setPreview(true) : setError('Add at least one item'))}
          >
            Preview
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : `Save ${K.name}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- 2nd / 3rd company details (admin) ---------------- */

const CO_FIELDS = [
  ['name', 'Company name *', 'e.g. COCOCE LTD'],
  ['slogan', 'Slogan (under the name)', 'e.g. Your wish is our priority'],
  ['tin', 'TIN', ''],
  ['phone', 'Phone', '+250 …'],
  ['email', 'Email', ''],
  ['website', 'Website', 'www.…'],
  ['address', 'Address', 'e.g. KN 76 Street, Kigali-Rwanda'],
  ['director_name', 'Signatory name', ''],
  ['director_title', 'Signatory title', 'e.g. Director'],
  ['currency', 'Currency', 'e.g. RWF or FRW'],
  ['prefix', 'Proforma number prefix', 'e.g. CC → CC-0001'],
];

function CompanyForm({ k, onClose }) {
  const { shop, toast, reloadMe } = useApp();
  const [f, setF] = useState(() => ({ ...(shop.pf_companies?.[k] || {}) }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (n) => (e) => setF((x) => ({ ...x, [n]: e?.target ? e.target.value : e }));

  async function save(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api('/proforma-companies/' + k, { method: 'PUT', body: f });
      await reloadMe();
      toast('Company details saved');
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        k === 'modern'
          ? '1st proforma · COCOCE LTD details (also delivery notes & warranties)'
          : k === 'corporate'
            ? '3rd proforma · company details'
            : k === 'smarthub'
              ? '2nd proforma · Smart Hub Ltd details'
              : '4th proforma · Max Computer Ltd details'
      }
      onClose={onClose}
      wide
    >
      <form onSubmit={save}>
        <p className="hint" style={{ marginTop: 0 }}>
          These details print on every proforma of this company.
        </p>
        <div className="grid2">
          {CO_FIELDS.map(([n, l, ph]) => (
            <label key={n}>
              {l}
              <input
                value={f[n] || ''}
                onChange={set(n)}
                placeholder={ph}
                required={n === 'name'}
              />
            </label>
          ))}
          <label>
            Logo
            <ImageField value={f.logo} onChange={set('logo')} max={400} png />
            <span className="check" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={Boolean(f.logo_has_text)}
                onChange={(e) => setF((x) => ({ ...x, logo_has_text: e.target.checked }))}
              />
              <span>
                The logo already shows the company name &amp; TIN
                <small>Don't print them again as text under the logo.</small>
              </span>
            </span>
          </label>
          <label>
            Stamp <small className="help">PNG with a transparent background works best.</small>
            <ImageField value={f.stamp} onChange={set('stamp')} max={400} png />
            <span className="check" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={Boolean(f.sign_has_text)}
                onChange={(e) => setF((x) => ({ ...x, sign_has_text: e.target.checked }))}
              />
              <span>
                The stamp/signature image already shows the name &amp; title
                <small>Don't print the signatory name and title again under it.</small>
              </span>
            </span>
          </label>
          <label>
            Signature{' '}
            <small className="help">
              Scan of the signatory's signature (PNG, transparent background).
            </small>
            <ImageField value={f.signature} onChange={set('signature')} max={400} png />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            Bank account(s) <small className="help">One per line, e.g. ACC/ BK: 100085362741</small>
            <textarea rows={2} value={f.bank_accounts || ''} onChange={set('bank_accounts')} />
          </label>
          <label style={{ gridColumn: '1 / -1' }}>
            Default terms &amp; conditions{' '}
            <small className="help">
              One per line. Filled in on each new proforma. Text before “:” prints bold; wrap other
              words in **double stars** to make them bold.
            </small>
            <textarea rows={6} value={f.terms || ''} onChange={set('terms')} />
          </label>
        </div>
        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save details'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
