import { Printer, Ban } from 'lucide-react';
import { Modal } from './ui.jsx';
import { useApp } from '../lib.js';
import {
  InvoiceSheet,
  printInvoice,
  invoiceFileName,
  dayMonthYear,
  lines,
} from './InvoiceSheet.jsx';

/** Printable A4 invoice for a sale, in a modal. */
export default function Receipt({ sale, onClose, onVoid }) {
  const { shop } = useApp();
  const s = sale;
  const grouped = groupLines(s.items);
  const title = shop.receipt_title || 'RECEIPT';
  const tradeIn = (s.tradeins || []).reduce((t, x) => t + Number(x.value || 0), 0);
  const balance = s.total - s.paid;
  const showBreakdown = s.discount > 0 || tradeIn > 0 || balance > 0;

  const rows = grouped.map((l) => ({
    description: l.name,
    sub: [
      l.serials.length > 0 && `S/N: ${l.serials.join(', ')}`,
      l.warranty_until && `Warranty until ${dayMonthYear(l.warranty_until)}`,
    ],
    qty: l.qty,
    unit_price: l.unit_price,
  }));

  const totals = [
    showBreakdown && { label: 'SUBTOTAL', value: s.subtotal },
    s.discount > 0 && { label: 'DISCOUNT', value: -s.discount },
    ...(s.tradeins || []).map((t) => ({
      label: `TRADE-IN: ${t.description}${t.serial ? ` (${t.serial})` : ''}`,
      value: -t.value,
    })),
    { label: 'TOTAL', value: s.total, strong: true },
    balance > 0 && { label: `PAID (${s.payment_method})`, value: s.paid },
    balance > 0 && { label: 'BALANCE DUE', value: balance, strong: true },
  ].filter(Boolean);

  return (
    <Modal title={`Warranty certificate ${s.receipt_no}`} onClose={onClose} wide>
      <InvoiceSheet
        title={title}
        number={{ label: 'No', value: s.receipt_no }}
        client={{ name: s.customer_name, tin: s.customer_phone, date: s.created_at }}
        rows={rows}
        totals={totals}
        voided={s.voided}
        meta={
          <>
            Payment: {s.payment_method}
            {s.payment_ref ? ` · Ref ${s.payment_ref}` : ''} · Served by: {s.user_name}
            {s.note && <div>Note: {s.note}</div>}
          </>
        }
        terms={{ style: 'bullets', items: lines(shop.receipt_terms) }}
      />
      <div className="row end">
        {onVoid && !s.voided && (
          <button className="danger" onClick={onVoid}>
            <Ban />
            Void sale
          </button>
        )}
        <button onClick={onClose}>Close</button>
        <button
          className="primary"
          onClick={() => printInvoice(invoiceFileName(s.customer_name || 'Walk-in', s.receipt_no))}
        >
          <Printer />
          Print A4
        </button>
      </div>
    </Modal>
  );
}

/** Collapses serial-numbered units of the same product into one receipt line. */
function groupLines(items = []) {
  const out = [];
  for (const i of items) {
    const prev = out.find(
      (o) =>
        o.item_id === i.item_id &&
        o.unit_price === i.unit_price &&
        o.warranty_until === i.warranty_until &&
        i.serial,
    );
    if (prev) {
      prev.qty += i.qty;
      prev.serials.push(i.serial);
      continue;
    }
    out.push({ ...i, serials: i.serial ? [i.serial] : [] });
  }
  return out;
}
