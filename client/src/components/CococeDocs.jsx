import { POWERED_BY } from '../poweredBy.js';
import { Phone, Mail, Globe, MapPin } from 'lucide-react';
import { useApp } from '../lib.js';
import { lines, dayMonthYear, SheetPreview } from './InvoiceSheet.jsx';
import '../cococe-docs.css';

/*
 * COCOCE LTD's own A4 documents, laid out like the owner's templates (PDF):
 *  - Proforma           (the 1st proforma book)
 *  - Delivery note
 *  - Warranty certificate (printed from a sale)
 * Same frame for all three: charcoal/red curved header with the logo, big title, ▷ arrows and a
 * date pill, client block, dark column bar, peach-ruled table, terms table, director's name with the
 * stamp, red footer with the bank account and contacts. Sizes are in mm, taken from the templates.
 * Company details come from the COCOCE company profile on the Proforma page (shop.pf_companies.modern),
 * falling back to the shop settings.
 */

export const DEFAULT_WARRANTY_TERMS = [
  'Goods sold are tested before delivery, 6 month for warranty',
  'Warranty covers manufacturing defects only',
  'Physical or liquid damage is not covered under warranty',
  'No refund after delivery and acceptance , above 2hours for battery',
  'Client must verify item condition upon delivery',
  'Payment due upon invoice issuance unless otherwise agreed',
  'Warranty does not cover software issues caused by user installation',
  'COCOCE LTD is not responsible for damages after delivery',
  'Warranty service requires original invoice or proof of purchase',
  'Thank you for choosing COCOCE LTD – Your Trusted Partner in IT',
].join('\n');

/** The COCOCE company profile, with the shop settings filling any gaps. */
export function useCococe(override) {
  // the storefront has no admin context: it passes the company details it got from the server
  const shop = useApp()?.shop || {};
  const c = override || shop.pf_companies?.modern || {};
  return {
    ...c,
    name: c.name || shop.shop_name || 'COCOCE LTD',
    phone: c.phone || shop.shop_phone,
    email: c.email || shop.shop_email,
    address: c.address || shop.shop_address,
    currency: c.currency || shop.currency || 'RWF',
    director_name: c.director_name || 'NIYOMUGABE JEAN DE LA PAIX',
    director_title: c.director_title || 'Director',
  };
}

/** Whole numbers with thousands separators, like the templates (700,000). */
const fmt = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const out = Math.abs(v) >= 100 ? Math.round(v) : v;
  return out.toLocaleString('en-US', Number.isInteger(out) ? {} : { maximumFractionDigits: 2 });
};

/** "Product — specs": the product name prints in bold, like the templates. */
function Desc({ text }) {
  const m = /^(.+?)(\s+[—–-]\s+[\s\S]*)$/.exec(String(text || ''));
  if (!m) return <b>{text}</b>;
  return (
    <>
      <b>{m[1]}</b>
      {m[2]}
    </>
  );
}

/** Terms text: "Label: rest" and **bold** print in bold. */
function Rich({ text }) {
  let t = text;
  let label = null;
  const m = /^([A-Z][\w &/'-]{1,30}):\s(.*)$/.exec(t);
  if (m && !t.includes('**')) {
    label = m[1];
    t = m[2];
  }
  const parts = t.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {label && <b>{label}: </b>}
      {parts.map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}
    </>
  );
}

const Arrows = () => (
  <svg className="cd-arrows" viewBox="0 0 92 6" aria-hidden="true">
    {Array.from({ length: 10 }, (_, i) => (
      <path
        key={i}
        d={`M${1 + i * 9.4} 0.8 L${5.4 + i * 9.4} 3 L${1 + i * 9.4} 5.2 Z`}
        fill="none"
        stroke="#c72a35"
        strokeWidth="0.45"
        strokeLinejoin="round"
      />
    ))}
  </svg>
);

/** The page frame shared by the three documents. */
function Frame({ kind, title, pill, client, bar, children, bottom, company }) {
  const c = useCococe(company);
  const banks = lines(c.bank_accounts);
  return (
    <SheetPreview>
      <div className={`receipt invoice full cd-doc cd-${kind}`}>
        <svg className="cd-top" viewBox="0 0 210 40" aria-hidden="true">
          <path
            d="M210 0 L24.6 0 L24.6 39.6 L70.2 39.6 C78.1 39.6 85.6 37.1 91.1 32.7 L113.4 15.1 C118.9 10.7 126.4 8.2 134.3 8.2 L210 8.2 Z"
            fill="#c72a35"
          />
          <path
            d="M210 0 L0 0 L0 39.6 L45.6 39.6 C53.4 39.6 60.9 37.1 66.5 32.7 L88.7 15.1 C94.3 10.7 101.8 8.2 109.6 8.2 L210 8.2 Z"
            fill="#272424"
          />
        </svg>
        <img
          className="cd-logo"
          src={c.logo_dark || '/cococe-logo-white.png'}
          alt={c.name}
        />
        {title}

        <div className="cd-row">
          <Arrows />
          <div className="cd-pill">{pill}</div>
        </div>

        <div className="cd-ring cd-ring-left" aria-hidden="true" />
        <div className="cd-client">{client}</div>

        <div className="cd-bar">{bar}</div>
        {children}

        <div className="cd-bottom">
          {bottom}
          <div className="cd-sign">
            <div className="cd-sign-line" />
            <b>{c.director_name}</b>
            <span>{c.director_title}</span>
            {/* the director's signature on the company stamp, from the owner's templates */}
            <img className="cd-stamp" src="/cococe-stamp.jpg" alt="" />
          </div>
        </div>

        <div className="cd-ring cd-ring-right" aria-hidden="true" />
        <footer className="cd-foot">
          <svg viewBox="0 255 210 42" preserveAspectRatio="none" aria-hidden="true">
            <path
              d="M0 297 L185.4 297 L185.4 255.1 L139.8 255.1 C131.9 255.1 124.4 257.5 118.9 261.9 L96.6 279.6 C91.1 284 83.6 286.4 75.7 286.4 L0 286.4 Z"
              fill="#272424"
            />
            <path
              d="M0 297 L210 297 L210 255.1 L164.4 255.1 C156.6 255.1 149.1 257.5 143.5 261.9 L121.3 279.6 C115.7 284 108.2 286.4 100.4 286.4 L0 286.4 Z"
              fill="#c72a35"
            />
          </svg>
          <div className="cd-contacts">
            {banks.map((b, i) => (
              <div key={i} className="cd-bank">
                {b}
              </div>
            ))}
            {c.phone && (
              <div>
                <Phone />
                {c.phone}
              </div>
            )}
            {c.email && (
              <div>
                <Mail />
                {c.email}
              </div>
            )}
            {c.website && (
              <div>
                <Globe />
                {c.website}
              </div>
            )}
            {c.address && (
              <div>
                <MapPin />
                {c.address}
              </div>
            )}
          </div>
          <div className="cd-powered">{POWERED_BY}</div>
        </footer>
      </div>
    </SheetPreview>
  );
}

function Terms({ items, head = 'Terms & Conditions', className = '', rich = false }) {
  if (!items.length) return <span />;
  return (
    <table className={'cd-terms ' + className}>
      <thead>
        <tr>
          <th>No{className.includes('orange') ? '' : '.'}</th>
          <th>{head}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((t, i) => (
          <tr key={i}>
            <td>{i + 1}</td>
            <td>{rich ? <Rich text={t} /> : t.replace(/\*\*/g, '')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const fourCols = (
  <>
    <span>Qty.</span>
    <span>Item Description</span>
    <span>Price</span>
    <span>Total</span>
  </>
);

/* ---------------- Proforma ---------------- */

export function CococeProforma({ p }) {
  const c = useCococe();
  const cur = c.currency;
  const rate = (Number(p.tax_rate) || 0) / 100;
  const mode = p.tax_mode || 'none';
  const withVat = mode !== 'none';
  const rows = p.items.map((i) => {
    const price = Number(i.unit_price) || 0;
    const excl = mode === 'included' ? price / (1 + rate) : price;
    const incl = mode === 'added' ? price * (1 + rate) : price;
    return { ...i, excl, vat: (incl - excl) * i.qty, total: incl * i.qty };
  });
  const qty = rows.reduce((t, r) => t + (Number(r.qty) || 0), 0);
  const vat = rows.reduce((t, r) => t + r.vat, 0);
  return (
    <Frame
      kind="proforma"
      title={<h1 className="cd-title">PROFORMA</h1>}
      pill={
        <>
          <span>Invoice: No {p.number || ''}</span>
          <b>
            Date&nbsp; {dayMonthYear(p.issued_on)}
          </b>
        </>
      }
      client={
        <>
          <div>
            <b>Invoice To:</b> {p.client_name}
          </div>
          <div>
            <b>TIN:</b> {p.client_tin || ''}
          </div>
          {p.client_phone && (
            <div>
              <b>Tel:</b> {p.client_phone}
            </div>
          )}
          <div>
            <b>Location:</b> {p.client_location || 'Kigali'}
          </div>
          {p.rfq_ref && (
            <div>
              <b>RFQ Reference:</b> {p.rfq_ref}
            </div>
          )}
        </>
      }
      bar={fourCols}
      bottom={<Terms items={lines(p.conditions)} className="orange" rich />}
    >
      <table className="cd-table">
        <thead>
          <tr>
            <th className="c">No.</th>
            <th className="c">Description / Technical Specifications</th>
            <th className="c">Qty</th>
            {withVat ? (
              <>
                <th className="r">Unit Price Excl. VAT ({cur})</th>
                <th className="r">
                  VAT {p.tax_rate}% ({cur})
                </th>
                <th className="r">Total Incl. VAT ({cur})</th>
              </>
            ) : (
              <>
                <th className="r">Unit Price ({cur})</th>
                <th className="r">Total ({cur})</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="cd-line">
              <td className="b">{i + 1}</td>
              <td>{r.description}</td>
              <td className="c">{r.qty}</td>
              <td className="r">{fmt(r.excl)}</td>
              {withVat && <td className="r">{fmt(r.vat)}</td>}
              <td className="r">{fmt(r.total)}</td>
            </tr>
          ))}
          <tr className="cd-total">
            <td />
            <td>GRAND TOTAL</td>
            <td className="c">{qty}</td>
            <td />
            {withVat && <td className="r">{fmt(vat)}</td>}
            <td className="r">{fmt(p.total)}</td>
          </tr>
        </tbody>
      </table>
      {p.note && <div className="cd-note">Note: {p.note}</div>}
    </Frame>
  );
}

/* ---------------- Delivery note ---------------- */

const units = (n) => `${n} unit${Number(n) === 1 ? '' : 's'}`;

export function CococeDelivery({ p }) {
  const qty = p.items.reduce((t, i) => t + (Number(i.qty) || 0), 0);
  return (
    <Frame
      kind="delivery"
      title={<h1 className="cd-title">DELIVERY NOTE</h1>}
      pill={
        <b>
          Date&nbsp;&nbsp; {dayMonthYear(p.issued_on)}
        </b>
      }
      client={
        <>
          <div>Invoice to: {p.client_name}</div>
          <div>Tel: {p.client_phone || ''}</div>
          <div>TIN: {p.client_tin || ''}</div>
          <div>Location: {p.client_location || 'Kigali'}</div>
          {p.proforma_no && <div>Ref. proforma: {p.proforma_no}</div>}
        </>
      }
      bar={
        <>
          <span>Item Description</span>
          <span>Qty.</span>
        </>
      }
      bottom={
        <>
          <Terms items={lines(p.conditions)} head="Terms" />
          <div className="cd-received">
            <b>Received by</b>
            <div>Name:</div>
            <div>Date:</div>
            <div>Signature:</div>
          </div>
        </>
      }
    >
      <table className="cd-table">
        <thead>
          <tr>
            <th className="c">No.</th>
            <th className="c">Item description / Specifications</th>
            <th className="c">Qty</th>
          </tr>
        </thead>
        <tbody>
          {p.items.map((r, i) => (
            <tr key={i}>
              <td className="r b">{i + 1}</td>
              <td>
                <Desc text={r.description} />
              </td>
              <td className="r">{units(r.qty)}</td>
            </tr>
          ))}
          <tr className="cd-total">
            <td />
            <td>Total quantity</td>
            <td className="r">{units(qty)}</td>
          </tr>
        </tbody>
      </table>
      {p.note && <div className="cd-note">Note: {p.note}</div>}
    </Frame>
  );
}

/* ---------------- Warranty certificate ---------------- */

/** Serial-numbered units of the same product at the same price print as one line. */
function groupItems(items = []) {
  const out = [];
  for (const i of items) {
    const prev = out.find(
      (o) =>
        i.serial &&
        o.name === i.name &&
        o.unit_price === i.unit_price &&
        o.warranty_until === i.warranty_until,
    );
    if (prev) {
      prev.qty += Number(i.qty) || 0;
      prev.serials.push(i.serial);
    } else out.push({ ...i, qty: Number(i.qty) || 0, serials: i.serial ? [i.serial] : [] });
  }
  return out;
}

/**
 * Warranty certificate = the sale's receipt. `sale`: a sale with its items
 * (GET /api/sales/:id or /api/warranty/certificate/:id).
 */
export function CococeWarranty({ sale, terms, tin, location }) {
  const items = groupItems(sale.items);
  const sum = items.reduce((t, i) => t + (Number(i.unit_price) || 0) * i.qty, 0);
  const tradeins = sale.tradeins || [];
  const total = sale.total ?? sum;
  const paid = sale.paid ?? total;
  const balance = Math.round((total - paid) * 100) / 100;
  const extra = [
    sale.discount > 0 && ['Discount', -sale.discount],
    ...tradeins.map((t) => [`Trade-in: ${t.description}${t.serial ? ` (${t.serial})` : ''}`, -t.value]),
  ].filter(Boolean);
  return (
    <Frame
      kind="warranty"
      title={
        <div className="cd-title">
          <h1>WARRANTY</h1>
          <span>CERTIFICATE</span>
        </div>
      }
      pill={
        <>
          <span>DATE</span>
          <b className="big">{dayMonthYear(String(sale.created_at || '').slice(0, 10))}</b>
        </>
      }
      client={
        <>
          <div>Invoice to: {sale.customer_name || ''}</div>
          <div className="cd-tin">TIN: {tin || ''}</div>
          <div>Tel: {sale.customer_phone || ''}</div>
          <div>Location: {location || 'KIGALI'}</div>
        </>
      }
      bar={fourCols}
      bottom={<Terms items={lines(terms || DEFAULT_WARRANTY_TERMS)} />}
    >
      {sale.voided ? <div className="cd-void">VOIDED</div> : null}
      <table className="cd-table">
        <thead>
          <tr>
            <th className="c">No.</th>
            <th className="c">Item Description</th>
            <th className="c">Serial Number</th>
            <th className="c">Qty</th>
            <th className="c">Unit Price (RWF)</th>
            <th className="c">Total (RWF)</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r, i) => (
            <tr key={i} className="cd-line">
              <td className="b">{i + 1}</td>
              <td>
                <Desc text={r.name} />
                {r.warranty_until && (
                  <div className="cd-until">Warranty until {dayMonthYear(r.warranty_until)}</div>
                )}
              </td>
              <td>{r.serials.length ? `S/N: ${r.serials.join(', ')}` : ''}</td>
              <td>{r.qty}</td>
              <td>{fmt(r.unit_price)}</td>
              <td className="b">{fmt(r.unit_price * r.qty)}</td>
            </tr>
          ))}
          {extra.length > 0 && (
            <tr className="cd-total cd-sub">
              <td />
              <td>Subtotal</td>
              <td colSpan={3} />
              <td>{fmt(sum)}</td>
            </tr>
          )}
          {extra.map(([label, v], i) => (
            <tr key={'x' + i} className="cd-sub">
              <td />
              <td>{label}</td>
              <td colSpan={3} />
              <td>{fmt(v)}</td>
            </tr>
          ))}
          <tr className="cd-total">
            <td />
            <td>GRAND TOTAL</td>
            <td colSpan={3} />
            <td>{fmt(total)}</td>
          </tr>
          {balance > 0 && (
            <>
              <tr className="cd-sub">
                <td />
                <td>Paid{sale.payment_method ? ` (${sale.payment_method})` : ''}</td>
                <td colSpan={3} />
                <td>{fmt(paid)}</td>
              </tr>
              <tr className="cd-total">
                <td />
                <td>BALANCE DUE</td>
                <td colSpan={3} />
                <td>{fmt(balance)}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>
      <div className="cd-note">
        Receipt {sale.receipt_no}
        {sale.payment_method ? ` · Payment: ${sale.payment_method}` : ''}
        {sale.payment_ref ? ` · Ref ${sale.payment_ref}` : ''}
        {sale.user_name ? ` · Served by: ${sale.user_name}` : ''}
        {sale.note ? ` · Note: ${sale.note}` : ''}
      </div>
    </Frame>
  );
}

/* ---------------- Deposit slip ---------------- */

/** Fills {balance} and {due} in the deposit terms. */
const fillTerms = (text, vars) =>
  String(text || '').replace(/\{(balance|due|total|paid)\}/g, (_, k) => vars[k] ?? '');

/**
 * `order`: a deposit order with `paid`, `balance` and `payments`.
 * `company`/`terms`: from the server (the storefront has no admin context).
 * `imageUrl`: where the attached picture can be loaded from.
 */
export function CococeDeposit({ order: o, company, terms, imageUrl }) {
  const c = useCococe(company);
  const cur = 'FRW';
  const money = (n) => `${fmt(n)} ${cur}`;
  const due = o.due_date ? dayMonthYear(o.due_date) : 'the agreed date';
  const vars = { balance: money(o.balance), due, total: money(o.total), paid: money(o.paid) };
  const rows = lines(fillTerms(terms, vars)).map((t) => {
    const m = /^([^:]{1,40}):\s*(.*)$/.exec(t);
    return m ? [m[1], m[2]] : ['', t];
  });
  return (
    <Frame
      kind="deposit"
      company={company}
      title={<h1 className="cd-title">DEPOSIT SLIP</h1>}
      pill={
        <>
          <span>Invoice: No {o.number || ''}</span>
          <b>
            Date&nbsp; {dayMonthYear(String(o.created_at || '').slice(0, 10))}
          </b>
        </>
      }
      client={
        <table className="cd-clienttable">
          <thead>
            <tr>
              <th>Client details</th>
              <th>Information</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Client name</td>
              <td>{o.client_name}</td>
            </tr>
            <tr>
              <td>Telephone</td>
              <td>{o.client_phone || ''}</td>
            </tr>
          </tbody>
        </table>
      }
      bar={
        <>
          <span>Qty.</span>
          <span>Item Description</span>
          <span>Price</span>
          <span>Deposit Price</span>
        </>
      }
      bottom={
        <>
          {rows.length > 0 && (
            <table className="cd-terms">
              <thead>
                <tr>
                  <th>Terms &amp; Conditions</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([k, v], i) => (
                  <tr key={i}>
                    <td>{k}</td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <table className="cd-summary">
            <thead>
              <tr>
                <th>Financial Summary</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Total price</td>
                <td>{money(o.total)}</td>
              </tr>
              <tr>
                <td>Deposit paid</td>
                <td>{money(o.paid)}</td>
              </tr>
              <tr>
                <td>Balance due</td>
                <td>{money(o.balance)}</td>
              </tr>
            </tbody>
          </table>
        </>
      }
    >
      {o.status === 'cancelled' ? <div className="cd-void">CANCELLED</div> : null}
      <table className="cd-table">
        <thead>
          <tr>
            <th className="c">Product description</th>
            <th className="c">Quantity</th>
            <th className="c">Total price</th>
          </tr>
        </thead>
        <tbody>
          <tr className="cd-line">
            <td>
              {o.product_name ? (
                <>
                  <b>{o.product_name}</b>
                  {o.description ? ` — ${o.description}` : ''}
                </>
              ) : (
                <Desc text={o.description} />
              )}
            </td>
            <td>{o.qty}</td>
            <td>{money(o.total)}</td>
          </tr>
        </tbody>
      </table>
      {o.total > 0 && (
        <div className="cd-nb">
          N.B: Paid {money(o.paid)} out of {money(o.total)}
          {o.balance > 0 ? `, the rest (${money(o.balance)}) will be paid by ${due}.` : ' — fully paid.'}
        </div>
      )}
      {(o.payments || []).length > 0 && (
        <div className="cd-note">
          Payments:{' '}
          {o.payments
            .map(
              (p) =>
                `${dayMonthYear(p.paid_on)} ${p.amount < 0 ? 'refund ' : ''}${money(Math.abs(p.amount))} (${p.method || 'Cash'})`,
            )
            .join(' · ')}
        </div>
      )}
      {o.has_image && imageUrl && (
        <div className="cd-photo">
          <img src={imageUrl} alt="Picture attached to the order" />
        </div>
      )}
      <span hidden>{c.name}</span>
    </Frame>
  );
}
