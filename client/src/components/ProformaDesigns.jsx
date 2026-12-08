import { POWERED_BY } from '../poweredBy.js';
import { useMemo } from 'react';
import { Phone, Mail, Globe, MapPin } from 'lucide-react';
import { useApp } from '../lib.js';
import { lines, dayMonthYear, SheetPreview } from './InvoiceSheet.jsx';

/*
 * Two extra A4 proforma designs, laid out like the reference documents the owner supplied:
 *  - Modern:    dark/red curved header, big "PROFORMA", invoice-no/date pill, VAT table,
 *               orange terms box + summary box, signature/stamp, red contact footer.
 *  - Corporate: logo + TIN top-left, big red "PROFORMA INVOICE", client/RFQ block, VAT table,
 *               full-width terms with the total in words, signature/stamp, dark contact footer.
 * Both print edge to edge (see .invoice.full in proforma-designs.css). Company details come from the
 * 2nd / 3rd company profiles the admin fills in on the Proforma page (shop.pf_companies).
 */

/** Per-line prices excl./incl. VAT, whatever the proforma's tax mode. */
function vatLines(p) {
  const r = (Number(p.tax_rate) || 0) / 100;
  const mode = p.tax_mode || 'none';
  return p.items.map((i) => {
    const price = Number(i.unit_price) || 0;
    const excl = mode === 'included' ? price / (1 + r) : price;
    const incl = mode === 'added' ? price * (1 + r) : price;
    return { ...i, excl, vat: incl - excl, incl, total: incl * i.qty };
  });
}

function useFmt() {
  return (n) => {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    // like the reference documents: whole numbers for large amounts
    const out = Math.abs(v) >= 100 ? Math.round(v) : v;
    return out.toLocaleString(
      'en-US',
      Number.isInteger(out) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    );
  };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function under1000(n) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (rest)
    parts.push(
      rest < 20
        ? ONES[rest]
        : TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : ''),
    );
  return parts.join(' ');
}
/** 22034000 → "Twenty-Two Million Thirty-Four Thousand" */
export function numberToWords(value) {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  const words = [];
  for (let i = 0; n > 0 && i < scales.length; i++) {
    const chunk = n % 1000;
    if (chunk) words.unshift(under1000(chunk) + (scales[i] ? ` ${scales[i]}` : ''));
    n = Math.floor(n / 1000);
  }
  return words.join(' ');
}

const currencyName = (c) =>
  ({
    RWF: 'Rwandan Francs',
    FRW: 'Rwandan Francs',
    KSH: 'Kenyan Shillings',
    TSH: 'Tanzanian Shillings',
    UGX: 'Ugandan Shillings',
    USD: 'US Dollars',
    $: 'US Dollars',
  })[String(c || '').toUpperCase()] || '';

function VatTable({ rows, cur, fmt, withVat, rate, className }) {
  return (
    <table className={className}>
      <thead>
        <tr>
          <th className="c">No</th>
          <th>Item Description</th>
          <th className="c">Qty</th>
          {withVat ? (
            <>
              <th className="r">Unit Price Excl. VAT{cur ? ` (${cur})` : ''}</th>
              <th className="r">
                VAT {rate}%{cur ? ` (${cur})` : ''}
              </th>
              <th className="r">Unit Price Incl. VAT{cur ? ` (${cur})` : ''}</th>
              <th className="r">Total Incl. VAT{cur ? ` (${cur})` : ''}</th>
            </>
          ) : (
            <>
              <th className="r">Unit Price{cur ? ` (${cur})` : ''}</th>
              <th className="r">Total{cur ? ` (${cur})` : ''}</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((l, i) => (
          <tr key={i}>
            <td className="c">{i + 1}</td>
            <td>{l.description}</td>
            <td className="c">{l.qty}</td>
            {withVat ? (
              <>
                <td className="r">{fmt(l.excl)}</td>
                <td className="r">{fmt(l.vat)}</td>
                <td className="r">{fmt(l.incl)}</td>
                <td className="r b">{fmt(l.total)}</td>
              </>
            ) : (
              <>
                <td className="r">{fmt(l.incl)}</td>
                <td className="r b">{fmt(l.total)}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Terms text: "**bold**" and a leading "Label:" print in bold, like the reference documents. */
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

function Signature({ c }) {
  // the stamp/signature image already shows the name and title: show it whole, without the text
  const imageOnly = Boolean(c.sign_has_text && (c.stamp || c.signature));
  return (
    <div className={'pd-sign' + (imageOnly ? ' image-only' : '')}>
      {c.stamp && <img className="pd-stamp" src={c.stamp} alt="" />}
      {c.signature && <img className="pd-signature" src={c.signature} alt="" />}
      {imageOnly ? (
        <div className="pd-sign-over">
          <b>{c.director_name || c.name || ''}</b>
          <span>{signTitle(c)}</span>
        </div>
      ) : (
        <SignName c={c} />
      )}
    </div>
  );
}

function SignName({ c }) {
  return (
    <>
      <div className="pd-sign-line" />
      <b>{c.director_name || c.name || ''}</b>
      <span>{signTitle(c)}</span>
    </>
  );
}

const signTitle = (c) =>
  c.director_title
    ? c.director_title.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase())
    : 'Director';

function Contacts({ c }) {
  const banks = lines(c.bank_accounts);
  return (
    <div className="pd-contacts">
      {banks.map((b, i) => (
        <div key={i} className="pd-bank">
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
  );
}

const Arrows = () => (
  <div className="pd-arrows">
    {Array.from({ length: 10 }, (_, i) => (
      <span key={i}>▷</span>
    ))}
  </div>
);

/* ---------------- Modern ---------------- */

export function ModernProforma({ p }) {
  const { shop } = useApp();
  const c = shop.pf_companies?.modern || {};
  const fmt = useFmt();
  const cur = c.currency || shop.currency || '';
  const rows = useMemo(() => vatLines(p), [p]);
  const withVat = p.tax_mode && p.tax_mode !== 'none';
  const tax = Number(p.tax_amount) || 0;
  const terms = lines(p.conditions);
  return (
    <SheetPreview>
      <div className="receipt invoice full pd-modern">
        <svg
          className="pd-m-top"
          viewBox="0 0 210 60"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 0 H135 C115 6 98 22 78 40 C62 54 40 60 0 60 Z" fill="#262626" />
          <path
            d="M120 0 H150 C126 8 104 30 84 46 C70 56 56 60 40 60 C66 52 84 34 100 18 C108 10 114 4 120 0 Z"
            fill="#c8202f"
          />
        </svg>
        <div className="pd-m-brand">
          {c.logo ? <img src={c.logo} alt="" /> : null}
          {!(c.logo && c.logo_has_text) && (
            <span>
              {c.name || 'Company name'}
              {c.slogan && <small>{c.slogan}</small>}
            </span>
          )}
        </div>
        <div className="pd-m-title">
          <h1>PROFORMA</h1>
          {c.tin && (
            <div>
              TIN:<b>{c.tin}</b>
            </div>
          )}
        </div>

        <div className="pd-row">
          <Arrows />
          <div className="pd-pill">
            Invoice: No {p.number || '—'} <b>Date</b> <b>{dayMonthYear(p.issued_on)}</b>
          </div>
        </div>

        <div className="pd-m-half" aria-hidden="true" />
        <div className="pd-m-client">
          <div>
            Invoice to: <b>{p.client_name}</b>
          </div>
          {p.client_tin && <div className="pd-tin">TIN:{p.client_tin}</div>}
          <div>Tel: {p.client_phone || ''}</div>
          <div>Location: {p.client_location || ''}</div>
          {p.rfq_ref && <div>RFQ Reference: {p.rfq_ref}</div>}
          {p.validity && <div>Validity: {p.validity}</div>}
        </div>

        <div className="pd-bar">
          <span>Qty.</span>
          <span>Item Description</span>
          <span>Price</span>
          <span>Total</span>
        </div>
        <VatTable
          rows={rows}
          cur={cur}
          fmt={fmt}
          withVat={withVat}
          rate={p.tax_rate}
          className="pd-table pd-m-table"
        />
        {p.note && <div className="pd-note">Note: {p.note}</div>}

        <div className="pd-m-bottom">
          {terms.length > 0 ? (
            <table className="pd-m-terms">
              <thead>
                <tr>
                  <th>No</th>
                  <th>Terms &amp; Conditions</th>
                </tr>
              </thead>
              <tbody>
                {terms.map((t, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      <Rich text={t} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <span />
          )}
          <table className="pd-m-sum">
            <thead>
              <tr>
                <th>Description</th>
                <th>Amount{cur ? ` (${cur})` : ''}</th>
              </tr>
            </thead>
            <tbody>
              {withVat ? (
                <>
                  <tr>
                    <td>Subtotal (Excl. VAT)</td>
                    <td>
                      {fmt(p.total - tax)} {cur}
                    </td>
                  </tr>
                  <tr>
                    <td>Total VAT {p.tax_rate}%</td>
                    <td>
                      {fmt(tax)} {cur}
                    </td>
                  </tr>
                  <tr className="b">
                    <td>Grand Total (Incl. VAT)</td>
                    <td>
                      {fmt(p.total)} {cur}
                    </td>
                  </tr>
                </>
              ) : (
                <tr className="b">
                  <td>Grand Total</td>
                  <td>
                    {fmt(p.total)} {cur}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <Signature c={c} />

        <div className="pd-m-circle" aria-hidden="true" />
        <footer className="pd-m-foot">
          <svg viewBox="0 0 210 60" preserveAspectRatio="none" aria-hidden="true">
            <path d="M56 60 C74 50 86 16 112 10 C122 8 140 8 210 8 V60 Z" fill="#c8202f" />
            <path d="M0 50 H70 C66 54 63 57 60 60 H0 Z M150 60 V54 H210 V60 Z" fill="#262626" />
          </svg>
          <Contacts c={c} />
          <div className="pd-powered">{POWERED_BY}</div>
        </footer>
      </div>
    </SheetPreview>
  );
}

/* ---------------- Corporate ---------------- */

export function CorporateProforma({ p }) {
  const { shop } = useApp();
  const c = shop.pf_companies?.corporate || {};
  const fmt = useFmt();
  const cur = c.currency || shop.currency || '';
  const rows = useMemo(() => vatLines(p), [p]);
  const withVat = p.tax_mode && p.tax_mode !== 'none';
  const terms = lines(p.conditions);
  const words = (
    <>
      <b>
        {cur ? cur + ' ' : ''}
        {fmt(p.total)}
      </b>{' '}
      ({numberToWords(p.total)}
      {currencyName(cur) ? ' ' + currencyName(cur) : ''} Only)
      {withVat ? (
        <>
          , <b>VAT Inclusive</b>
        </>
      ) : (
        ''
      )}
      .
    </>
  );
  const date = new Date((p.issued_on || '') + 'T12:00:00');
  const longDate = Number.isNaN(date.getTime())
    ? p.issued_on
    : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
  return (
    <SheetPreview>
      <div className="receipt invoice full pd-corp">
        <header className="pd-c-head">
          <div className="pd-c-brand">
            {c.logo && (
              <img src={c.logo} alt={c.name || ''} className={c.logo_has_text ? 'full-logo' : ''} />
            )}
            {!(c.logo && c.logo_has_text) && (
              <>
                <b>{c.name || 'Company name'}</b>
                {c.slogan && <small className="pd-c-slogan">{c.slogan}</small>}
                {c.tin && <div className="pd-c-tin">TIN:{c.tin}</div>}
              </>
            )}
          </div>
          <h1>PROFORMA INVOICE</h1>
        </header>

        <div className="pd-row">
          <Arrows />
          <div className="pd-pill">
            <span>DATE</span> <b className="big">{dayMonthYear(p.issued_on)}</b>
          </div>
        </div>

        <div className="pd-c-client">
          <div>
            <b>Client:</b> {p.client_name}
          </div>
          {p.client_tin && (
            <div>
              <b>TIN / Phone:</b> {p.client_tin}
            </div>
          )}
          {p.client_phone && (
            <div>
              <b>Tel:</b> {p.client_phone}
            </div>
          )}
          {p.client_location && (
            <div>
              <b>Location:</b> {p.client_location}
            </div>
          )}
          {p.rfq_ref && (
            <div>
              <b>RFQ Reference:</b> {p.rfq_ref}
            </div>
          )}
          <div>
            <b>Quotation No:</b> {p.number || '—'}
          </div>
          <div>
            <b>Quotation Date:</b> {longDate}
          </div>
          {p.validity && (
            <div>
              <b>Validity:</b> {p.validity}
            </div>
          )}
          {cur && (
            <div>
              <b>Currency:</b> {cur}
            </div>
          )}
        </div>

        <div className="pd-bar">
          <span>Qty.</span>
          <span>Item Description</span>
          <span>Price</span>
          <span>Total</span>
        </div>
        <VatTable
          rows={rows}
          cur={cur}
          fmt={fmt}
          withVat={withVat}
          rate={p.tax_rate}
          className="pd-table pd-c-table"
        />
        <div className="pd-c-total">
          {withVat && (
            <>
              <span>
                Subtotal (Excl. VAT): <b>{fmt(p.total - (Number(p.tax_amount) || 0))}</b>
              </span>
              <span>
                VAT {p.tax_rate}%: <b>{fmt(p.tax_amount)}</b>
              </span>
            </>
          )}
          <span className="grand">
            Total{withVat ? ' (Incl. VAT)' : ''}:{' '}
            <b>
              {cur} {fmt(p.total)}
            </b>
          </span>
        </div>
        {p.note && <div className="pd-note">Note: {p.note}</div>}

        <table className="pd-c-terms">
          <thead>
            <tr>
              <th>No.</th>
              <th>Terms &amp; Conditions</th>
            </tr>
          </thead>
          <tbody>
            {terms.map((t, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <Rich text={t} />
                </td>
              </tr>
            ))}
            <tr>
              <td>{terms.length + 1}</td>
              <td>
                <b>Total Amount Payable:</b> {words}
              </td>
            </tr>
          </tbody>
        </table>

        <Signature c={c} />

        <footer className="pd-c-foot">
          <svg viewBox="0 0 210 50" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 42 H64 C88 42 96 6 122 5 C130 4 150 4 210 4 V50 H0 Z" fill="#262626" />
          </svg>
          <Contacts c={c} />
          <div className="pd-powered">{POWERED_BY}</div>
        </footer>
      </div>
    </SheetPreview>
  );
}

/* ---------------- Smart Hub (5th book) ---------------- */

/** 3389830.508 → "3,389,830.51"; whole amounts without decimals, like the Smart Hub proforma. */
const shMoney = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString(
    'en-US',
    Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  );
};

/**
 * SMART HUB LTD's own proforma: logo, green centred title, the company's details in green,
 * a dotted rule, client block, bordered item table with the tax rows under it, square-bullet
 * conditions, the managing director's signature with the round stamp, green thank-you line.
 */
export function SmartHubProforma({ p }) {
  const { shop } = useApp();
  const c = shop.pf_companies?.smarthub || {};
  const cur = c.currency || shop.currency || 'RWF';
  const rate = Number(p.tax_rate) || 0;
  const tax = Number(p.tax_amount) || 0;
  const terms = lines(p.conditions);
  const banks = lines(c.bank_accounts);
  const totals =
    p.tax_mode === 'added'
      ? [
          ['TOTAL EXCL. TAX', p.subtotal ?? p.total - tax],
          [`TAX ${rate}%`, tax],
          ['TOTAL INCL. TAX', p.total, true],
        ]
      : p.tax_mode === 'included'
        ? [
            ['TOTAL EXCL. TAX', p.total - tax],
            [`TAX ${rate}% (INCLUDED)`, tax],
            ['TOTAL INCL. TAX', p.total, true],
          ]
        : [['TOTAL', p.total, true]];
  return (
    <SheetPreview>
      <div className="receipt invoice pd-sh">
        <header className="pd-sh-head">
          {c.logo ? (
            <img className="pd-sh-logo" src={c.logo} alt={c.name || ''} />
          ) : (
            <b className="pd-sh-logo-text">{c.name || 'SMART HUB LTD'}</b>
          )}
          <h1>PROFORMA INVOICE</h1>
        </header>

        <div className="pd-sh-co">
          <div>{c.name || 'SMART HUB LTD'}</div>
          {c.tin && <div>TIN: {c.tin}</div>}
          {c.address && <div>Location: {c.address}</div>}
          {banks.map((b, i) => (
            <div key={i}>{b}</div>
          ))}
          {c.phone && <div>TEL: {c.phone}</div>}
          {c.email && <div>Email: {c.email}</div>}
          {c.website && <div>Website: {c.website}</div>}
        </div>
        <div className="pd-sh-rule" />

        <div className="pd-sh-client">
          <div>
            PROFORMA No: <b>{p.number || '—'}</b>
          </div>
          <div>CLIENT NAME: {p.client_name}</div>
          {p.client_tin && <div>TIN/PHONE: {p.client_tin}</div>}
          {p.client_phone && <div>TEL: {p.client_phone}</div>}
          {p.client_location && <div>LOCATION: {p.client_location}</div>}
          {p.rfq_ref && <div>RFQ REF: {p.rfq_ref}</div>}
          <div>DATE: {dayMonthYear(p.issued_on)}</div>
        </div>

        <table className={`pd-sh-table ${p.items.length < 4 ? 'tall' : ''}`}>
          <thead>
            <tr>
              <th className="n">No</th>
              <th>ITEM DESCRIPTION(S)</th>
              <th className="q">QUANTITY</th>
              <th className="m">UNIT PRICE ({cur})</th>
              <th className="m">TOTAL ({cur})</th>
            </tr>
          </thead>
          <tbody>
            {p.items.map((i, k) => (
              <tr key={k}>
                <td className="n">{k + 1}</td>
                <td>{i.description}</td>
                <td className="q">{i.qty}</td>
                <td className="m">{shMoney(i.unit_price)}</td>
                <td className="m">{shMoney(i.qty * i.unit_price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {totals.map(([label, value, strong]) => (
              <tr key={label} className={strong ? 'strong' : ''}>
                <td colSpan={4}>{label}</td>
                <td className="m">{shMoney(value)}</td>
              </tr>
            ))}
          </tfoot>
        </table>
        {p.note && <div className="pd-sh-note">Note: {p.note}</div>}

        {terms.length > 0 && (
          <div className="pd-sh-terms">
            <b>Conditions:</b>
            <ul>
              {terms.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="pd-sh-sign">
          <div className="pd-sh-sign-title">{c.director_title || 'MANAGING DIRECTOR'}</div>
          {c.signature ? (
            <img className="pd-sh-signature" src={c.signature} alt="Signature" />
          ) : (
            <div className="pd-sh-signature" />
          )}
          {c.director_name && <div className="pd-sh-sign-name">{c.director_name}</div>}
          {c.stamp && <img className="pd-sh-stamp" src={c.stamp} alt="" />}
        </div>

        <div className="pd-sh-thanks">Thank you for your business!</div>
        <div className="pd-sh-powered">{POWERED_BY}</div>
      </div>
    </SheetPreview>
  );
}
