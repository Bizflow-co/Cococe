import { Printer, Ban } from 'lucide-react';
import { Modal } from './ui.jsx';
import { CococeWarranty } from './CococeDocs.jsx';
import { useApp } from '../lib.js';
import { printInvoice, invoiceFileName } from './InvoiceSheet.jsx';

/** A sale's receipt: the COCOCE warranty certificate, printable on A4, in a modal. */
export default function Receipt({ sale, onClose, onVoid }) {
  const { shop } = useApp();
  const s = sale;

  return (
    <Modal title={`Warranty certificate ${s.receipt_no}`} onClose={onClose} wide>
      <CococeWarranty sale={s} terms={shop.warranty_terms} />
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
