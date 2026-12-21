import { POWERED_BY } from './poweredBy.js';

// Printable A4 lists (stock list, sales list): shop header + table + totals, printed through a hidden iframe.

export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/**
 * Prints a table as an A4 sheet.
 * columns: [{ label, num?, value: (row, index) => html string }]  (values are inserted as HTML, escape them)
 * footer:  array of cell html strings, same length as columns (or null)
 */
export function printList({
  shop,
  title,
  subtitle,
  fileName,
  columns,
  rows,
  footer,
  note,
  landscape = false,
  summary = [], // [{ label, value, note? }] boxes above the table
  breakdowns = [], // [{ title, rows: [[label, value], ...] }] small tables under the boxes
}) {
  const now = new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const head = columns
    .map((c) => `<th${c.num ? ' class="num"' : ''}>${esc(c.label)}</th>`)
    .join('');
  const body = rows.length
    ? rows
        .map(
          (r, i) =>
            `<tr${r.__muted ? ' class="muted-row"' : ''}>${columns.map((c) => `<td${c.num ? ' class="num"' : ''}>${c.value(r, i) ?? ''}</td>`).join('')}</tr>`,
        )
        .join('')
    : `<tr><td colspan="${columns.length}">Nothing to show</td></tr>`;
  const foot = footer
    ? `<tfoot><tr>${footer.map((h, i) => `<td${columns[i]?.num ? ' class="num"' : ''}>${h ?? ''}</td>`).join('')}</tr></tfoot>`
    : '';

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileName || title)}</title><style>
    @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 0; } /* no margins: the browser can't add its date, link and page number */
    body { padding: 12mm; -webkit-box-decoration-break: clone; box-decoration-break: clone; font: 11px/1.4 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #111; margin: 0; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid ${esc(shop?.receipt_color || '#e10600')}; padding-bottom: 8px; margin-bottom: 10px; }
    header img { max-height: 48px; margin-right: 10px; }
    h1 { font-size: 18px; margin: 0; } .muted, .sub { color: #555; } .sub { font-size: 10px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border-bottom: 1px solid #ddd; padding: 4px 6px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; letter-spacing: .03em; }
    thead { display: table-header-group; } tr { page-break-inside: avoid; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .muted-row td { color: #999; text-decoration: line-through; }
    tfoot td { font-weight: 700; border-top: 2px solid #111; border-bottom: 0; }
    .powered { margin-top: 14px; text-align: center; color: #8a8a8a; font-size: 9.5px; }
    .sum { display: flex; gap: 8px; margin: 0 0 10px; }
    .sum div { flex: 1; border: 1px solid #ddd; border-radius: 6px; padding: 6px 8px; }
    .sum small { display: block; color: #555; font-size: 9.5px; text-transform: uppercase; letter-spacing: .03em; }
    .sum b { display: block; font-size: 13px; margin-top: 2px; white-space: nowrap; }
    .sum span { color: #555; font-size: 9.5px; }
    .brk { display: flex; gap: 12px; margin: 0 0 10px; }
    .brk table { width: auto; min-width: 220px; }
    .brk caption { text-align: left; font-weight: 700; padding-bottom: 3px; }
  </style></head><body>
    <header>
      <div style="display:flex;align-items:center">${shop?.shop_logo ? `<img src="${esc(shop.shop_logo)}" alt="">` : ''}
        <div><h1>${esc(shop?.shop_name || '')}</h1>
        <div class="muted">${esc([shop?.shop_address, shop?.shop_phone, shop?.shop_tin && `TIN ${shop.shop_tin}`].filter(Boolean).join(' · '))}</div></div></div>
      <div style="text-align:right"><b style="font-size:14px">${esc(title)}</b><div class="muted">Printed ${esc(now)}</div>
        ${subtitle ? `<div class="muted">${esc(subtitle)}</div>` : ''}</div>
    </header>
    ${
      summary.length
        ? `<div class="sum">${summary
            .map((s) => `<div><small>${esc(s.label)}</small><b>${esc(s.value)}</b>${s.note ? `<span>${esc(s.note)}</span>` : ''}</div>`)
            .join('')}</div>`
        : ''
    }
    ${
      breakdowns.length
        ? `<div class="brk">${breakdowns
            .map(
              (b) =>
                `<table><caption>${esc(b.title)}</caption><tbody>${b.rows
                  .map((r) => `<tr><td>${esc(r[0])}</td><td class="num">${esc(r[1])}</td></tr>`)
                  .join('')}</tbody></table>`,
            )
            .join('')}</div>`
        : ''
    }
    <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>
    ${note ? `<p class="muted" style="margin-top:8px">${esc(note)}</p>` : ''}
    <p class="powered">${esc(POWERED_BY)}</p>
  </body></html>`;

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'fixed',
    left: '-10000px',
    top: 0,
    width: '210mm',
    height: '297mm',
    border: 0,
  });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  const oldTitle = document.title;
  document.title = fileName || title; // names the saved PDF
  const done = () => {
    document.title = oldTitle;
    setTimeout(() => frame.remove(), 1000);
  };
  const go = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    done();
  };
  const imgs = [...doc.images].filter((im) => !im.complete);
  if (!imgs.length) setTimeout(go, 50);
  else
    Promise.all(
      imgs.map(
        (im) =>
          new Promise((r) => {
            im.onload = r;
            im.onerror = r;
          }),
      ),
    ).then(go);
}
