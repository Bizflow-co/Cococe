import { useLayoutEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useApp } from '../lib.js';
import { POWERED_BY } from '../poweredBy.js';

/**
 * Suggested PDF file name: "<Client>-<number as printed>-COCOCE",
 * e.g. "Chatcash-W-00042-COCOCE" or "Chatcash-PF-00001-COCOCE".
 */
export function invoiceFileName(client, number) {
  const who =
    String(client || '')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, '-') || 'Client';
  const no = String(number || '')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-');
  return `${who}-${no}-COCOCE`;
}

/** The credit line at the foot of a printed document. */
export function PoweredBy({ className = '' }) {
  return <p className={`powered-by ${className}`.trim()}>{POWERED_BY}</p>;
}

/** Phones and tablets: their browsers don't print hidden frames reliably, so they get a print page. */
const isTouchDevice = () =>
  window.matchMedia?.('(pointer: coarse)').matches ||
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

/** Shrinks the document in `doc` so each page fits one A4 sheet `ph` mm high. */
function fitToPages(doc, ph) {
  const pageH = (ph * 96) / 25.4;
  // Shrink a long invoice (many products) so it still fits on one A4 page.
  const sheet = doc.querySelector('.invoice');
  const h = sheet?.getBoundingClientRect().height || 0;
  if (h > pageH) sheet.style.zoom = String(Math.max(0.5, (pageH / h) * 0.98));
  // Multi-page documents (installment agreement): shrink each page so it fills exactly one A4 sheet.
  const usable = pageH * 0.985;
  for (const pg of doc.querySelectorAll('.ag-page')) {
    pg.style.minHeight = '0';
    pg.style.height = 'auto';
    const natural = pg.getBoundingClientRect().height;
    const z = natural > usable ? Math.max(0.5, usable / natural) : 1;
    pg.style.zoom = String(z);
    pg.style.height = `${usable / z}px`;
    pg.style.overflow = 'hidden';
  }
}

const whenStyled = (doc) =>
  Promise.all(
    [...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) =>
      l.sheet
        ? null
        : new Promise((r) => {
            l.onload = r;
            l.onerror = r;
          }),
    ),
  )
    .then(() => new Promise((r) => setTimeout(r, 150)))
    .then(() => doc.fonts?.ready); // fonts of the document itself

/**
 * Prints only the document (receipt, proforma, delivery note, agreement) on A4.
 * - Computers: from a hidden frame, so the rest of the app can't add blank pages.
 * - Phones / tablets: from a separate print page (with Print and Close buttons), which their
 *   browsers print reliably and can save as PDF.
 * `name` becomes the suggested PDF file name.
 */
export function printInvoice(name = 'Invoice') {
  const el = document.querySelector('.receipt');
  const safeName = name.replace(/[<>&"]/g, '');
  if (!el) {
    const oldTitle = document.title;
    document.title = name;
    window.print();
    document.title = oldTitle;
    return;
  }
  // Sized like an A4 page so the sheet can be measured. Pages have no margins (see @page in style.css).
  const [pw, ph] = [210, 297];
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')]
    .map((n) => n.outerHTML)
    .join('');

  if (isTouchDevice()) {
    const w = window.open('', '_blank');
    if (w) {
      const pagePx = Math.ceil((pw * 96) / 25.4);
      w.document.open();
      w.document.write(
        `<!doctype html><html><head><meta charset="utf-8">` +
          `<meta name="viewport" content="width=${pagePx + 32}">` +
          `<title>${safeName}</title>${styles}</head>` +
          `<body class="print-frame print-page">` +
          `<div class="print-page-bar no-print">` +
          `<button type="button" onclick="window.print()">Print / Save as PDF</button>` +
          `<button type="button" class="ghost" onclick="window.close()">Close</button></div>` +
          `<div class="print-page-sheet" style="width:${pw}mm">${el.outerHTML}</div>` +
          `</body></html>`,
      );
      w.document.close();
      whenStyled(w.document).then(() => {
        fitToPages(w.document, ph);
        w.focus();
        w.print();
      });
      return;
    }
    // pop-up blocked: fall through to the frame
  }

  const oldTitle = document.title;
  document.title = name; // browsers name the saved PDF after the page title
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'fixed',
    left: '-10000px',
    top: 0,
    width: pw + 'mm',
    height: ph + 'mm',
    border: 0,
  });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${safeName}</title>${styles}</head>` +
      `<body class="print-frame">${el.outerHTML}</body></html>`,
  );
  doc.close();
  whenStyled(doc).then(() => {
    const w = frame.contentWindow;
    fitToPages(doc, ph);
    const done = () => {
      frame.remove();
      document.title = oldTitle;
    };
    w.addEventListener('afterprint', done);
    w.focus();
    w.print();
    setTimeout(done, 60000);
  });
}

/**
 * On-screen preview of an A4 document. The page keeps its real A4 layout and is scaled down to
 * fit narrow screens (phones), so it looks exactly like the printout. "Actual size" shows it at
 * 100% (scroll sideways to read small print).
 */
export function SheetPreview({ children }) {
  const box = useRef();
  const inner = useRef();
  const [fit, setFit] = useState(true);
  const [scale, setScale] = useState(1);
  const [tooWide, setTooWide] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const sheet = inner.current?.firstElementChild;
      if (!box.current || !sheet) return;
      const cs = getComputedStyle(box.current);
      const avail =
        box.current.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const natural = parseFloat(getComputedStyle(sheet).width) || sheet.offsetWidth;
      const s = Math.min(1, avail / natural);
      setTooWide(s < 0.999);
      setScale(fit ? Math.max(0.2, s) : 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [fit]);
  return (
    <div className={`invoice-scroll ${fit ? 'fit' : 'actual'}`} ref={box}>
      {tooWide && (
        <button
          type="button"
          className="sheet-zoom small"
          onClick={() => setFit((f) => !f)}
          aria-pressed={!fit}
        >
          {fit ? <ZoomIn /> : <ZoomOut />}
          {fit ? 'Actual size' : 'Fit to screen'}
        </button>
      )}
      <div className="invoice-fit" ref={inner} style={{ zoom: scale }}>
        {children}
      </div>
    </div>
  );
}

/** Whole numbers without decimals (265,000), otherwise 2 decimals. */
export const amount = (n) => {
  const v = Number(n || 0);
  return v.toLocaleString(
    'en-US',
    Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  );
};

/** "2026-11-12 10:30:00" → "12/11/2026" */
export const dayMonthYear = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d;
};

export const lines = (text) =>
  String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** "EQUITY BANK ACCOUNT: RWF 4004…" → { label: 'EQUITY BANK ACCOUNT', value: 'RWF 4004…' } */
const bankBox = (line) => {
  const i = line.indexOf(':');
  return i > 0
    ? { label: line.slice(0, i).trim(), value: line.slice(i + 1).trim() }
    : { label: '', value: line };
};

/** The bottom line of every printed document: company contacts, then "Powered by BizFlow". */
export function DocFooter({ parts }) {
  return (
    <footer className="mxd-foot">
      {parts.filter(Boolean).length > 0 && <div>{parts.filter(Boolean).join('  |  ')}</div>}
      <div className="mxd-powered">{POWERED_BY}</div>
    </footer>
  );
}

/**
 * The A4 document shared by proformas, sales receipts, delivery notes and installment receipts,
 * laid out like the Max Computer Ltd proforma: logo and title, FROM / BILL TO, black table header,
 * red total bar, payment details, conditions, director's signature and stamp, contact footer.
 * rows: [{ description, sub?: [text], qty, unit_price }]
 * totals: [{ label, value, strong? }]
 * terms: { style: 'table' | 'bullets', items: [text] }
 */
export function InvoiceSheet({
  title,
  number,
  client,
  rows,
  totals,
  meta,
  terms,
  voided,
  validity,
  receivedBy = false,
  company,
}) {
  const { shop } = useApp();
  const cur = company?.currency || shop.currency || '';
  const inCur = cur ? ` (${cur})` : '';
  const banks = lines(company?.bank_accounts || shop.bank_accounts).map(bankBox);
  const name = company?.name || shop.shop_name || 'MAX COMPUTER LTD';
  const tin = company?.tin || shop.shop_tin;
  const phone = company?.phone || shop.shop_phone;
  const email = company?.email || shop.shop_email;
  const address = company?.address || shop.shop_address;
  const logo = company?.logo || shop.shop_logo;
  const directorTitle = company ? company.director_title : shop.director_title;
  const directorName = company ? company.director_name : shop.director_name;
  const signature = company ? company.signature : shop.shop_signature;
  const stamp = company ? company.stamp : shop.shop_stamp;
  // "Thank you for your business. Warranty does not cover damage." → bold first sentence, grey rest
  const footerText = String(shop.receipt_footer || '').trim();
  const cut = footerText.search(/[.!]\s/);
  const thanks = cut > 0 ? footerText.slice(0, cut + 1) : footerText;
  const thanksMore = cut > 0 ? footerText.slice(cut + 2) : '';
  const termsTitle = terms?.style === 'bullets' ? 'CONDITIONS' : 'TERMS & CONDITIONS';

  return (
    <SheetPreview>
      <div className="receipt invoice mxdoc" style={{ '--inv': shop.receipt_color || '#e10600' }}>
        <header className="mxd-head">
          <div className="mxd-logo">{logo ? <img src={logo} alt="" /> : <b>{name}</b>}</div>
          <div className="mxd-title">
            <h1>{title}</h1>
            {number && (
              <div>
                {number.label}: <b>{number.value}</b>
              </div>
            )}
            <div>
              Date: <b>{dayMonthYear(client.date).replace(/\//g, '.')}</b>
            </div>
            {validity && (
              <div>
                Validity: <b>{validity}</b>
              </div>
            )}
          </div>
        </header>

        <div className="mxd-parties">
          <div className="mxd-from">
            <h4>FROM</h4>
            <div className="mxd-name">{name}</div>
            {tin && (
              <div>
                <span>TIN:</span> {tin}
              </div>
            )}
            {address && (
              <div>
                <span>Location:</span> {address}
              </div>
            )}
            {phone && (
              <div>
                <span>Tel:</span> {phone}
              </div>
            )}
            {email && (
              <div>
                <span>Email:</span> {email}
              </div>
            )}
          </div>
          <div className="mxd-to">
            <h4>BILL TO</h4>
            <div>
              <span>Client name:</span>{' '}
              {client.name ? <b>{client.name}</b> : <i className="mxd-blank" />}
            </div>
            <div>
              <span>TIN / Phone:</span> {client.tin || <i className="mxd-blank" />}
            </div>
          </div>
        </div>

        {voided ? <div className="void-stamp">VOIDED</div> : null}

        <table className="mxd-table">
          <thead>
            <tr>
              <th className="n">No</th>
              <th>ITEM DESCRIPTION</th>
              <th className="q">QTY</th>
              <th className="m">UNIT PRICE{inCur}</th>
              <th className="m">TOTAL{inCur}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={i}>
                <td className="n">{i + 1}</td>
                <td>
                  {l.description}
                  {(l.sub || []).filter(Boolean).map((t, j) => (
                    <div key={j} className="mxd-sub">
                      {t}
                    </div>
                  ))}
                </td>
                <td className="q">{l.qty}</td>
                <td className="m">{l.free ? '' : amount(l.unit_price)}</td>
                <td className="m">{l.free ? 'Included' : amount(l.qty * l.unit_price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mxd-totals">
          {totals.map((t, i) => (
            <div key={i} className={t.strong ? 'strong' : ''}>
              <span>
                {t.label}
                {t.strong && /^TOTAL$/i.test(t.label) ? inCur : ''}
              </span>
              <b>{t.value < 0 ? `−${amount(-t.value)}` : amount(t.value)}</b>
            </div>
          ))}
        </div>

        {meta && <div className="mxd-meta">{meta}</div>}

        {banks.length > 0 && (
          <section className="mxd-section">
            <h4>PAYMENT DETAILS</h4>
            <div className="mxd-banks">
              {banks.map((b, i) => (
                <div key={i}>
                  {b.label && <small>{b.label}</small>}
                  <b>{b.value}</b>
                </div>
              ))}
            </div>
          </section>
        )}

        {terms?.items.length > 0 && (
          <section className="mxd-section">
            <h4>{termsTitle}</h4>
            <ul className="mxd-terms">
              {terms.items.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </section>
        )}

        {receivedBy && (
          <div className="mxd-received">
            <div>
              <b>Delivered by</b>
              <span>Name &amp; signature</span>
            </div>
            <div>
              <b>Received by (client)</b>
              <span>Name, signature &amp; date</span>
            </div>
          </div>
        )}

        <div className="mxd-end">
          <div className="mxd-thanks">
            {thanks && <b>{thanks}</b>}
            {thanksMore && <div>{thanksMore}</div>}
          </div>
          <div className="mxd-sign">
            {directorTitle && <div className="mxd-sign-title">{directorTitle}</div>}
            <div className="mxd-sign-art">
              {stamp && <img className="mxd-stamp" src={stamp} alt="" />}
              {signature && <img className="mxd-signature" src={signature} alt="Signature" />}
            </div>
            <div className="mxd-sign-line" />
            {directorName && <div className="mxd-sign-name">{directorName}</div>}
          </div>
        </div>

        <DocFooter parts={[name, tin && `TIN ${tin}`, phone, email]} />
      </div>
    </SheetPreview>
  );
}
