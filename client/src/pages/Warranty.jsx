import { useCallback, useEffect, useState } from 'react';
import { Search, ShieldCheck, ShieldX, Pencil, Trash2, Award, Printer } from 'lucide-react';
import { api, canEdit, useApp, canDelete } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { CococeWarranty } from '../components/CococeDocs.jsx';
import { printInvoice, invoiceFileName } from '../components/InvoiceSheet.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

export default function Warranty({ intent }) {
  const { me, toast } = useApp();
  const edit = canEdit(me, 'warranty');
  const [q, setQ] = useState(intent?.q || '');
  const [rows, setRows] = useState([]);
  const [claims, setClaims] = useState([]);
  const [modal, setModal] = useState(null);
  const [cert, setCert] = useState(null);
  const openCert = (r) =>
    api('/warranty/certificate/' + r.sale_id)
      .then(setCert)
      .catch((e) => toast(e.message));

  const load = useCallback(() => {
    api('/warranty?q=' + encodeURIComponent(q))
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [q, toast]);
  const loadClaims = useCallback(
    () =>
      api('/warranty/claims')
        .then(setClaims)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    loadClaims();
  }, [loadClaims]);
  useEffect(() => {
    if (intent?.q) setQ(intent.q);
  }, [intent]);

  const single = q.trim().length >= 3 && rows.length === 1 ? rows[0] : null;

  const openClaim = (r) =>
    setModal({
      title: `Warranty claim · ${r.name}`,
      intro: `${r.serial ? `Serial ${r.serial} · ` : ''}Receipt ${r.receipt_no} · warranty until ${r.warranty_until}`,
      fields: [
        {
          name: 'issue',
          label: 'What is the problem?',
          type: 'textarea',
          required: true,
          full: true,
        },
      ],
      onSave: async (d) => {
        await api('/warranty/claims', {
          method: 'POST',
          body: { sale_item_id: r.id, issue: d.issue },
        });
        toast('Claim recorded');
        load();
        loadClaims();
      },
    });

  const updateClaim = (c) =>
    setModal({
      title: `Update claim · ${c.name}`,
      fields: [
        { name: 'issue', label: 'Problem', type: 'textarea', required: true, full: true },
        {
          name: 'status',
          label: 'Status',
          type: 'select',
          options: [
            ['open', 'Open'],
            ['resolved', 'Resolved'],
            ['rejected', 'Rejected'],
          ],
        },
        { name: 'resolution', label: 'What was done', type: 'textarea', full: true },
      ],
      initial: c,
      onSave: async (d) => {
        await api('/warranty/claims/' + c.id, { method: 'PUT', body: d });
        toast('Claim updated');
        loadClaims();
      },
    });

  async function removeClaim(c) {
    if (!await askConfirm(`Delete this warranty claim for ${c.name}?`)) return;
    try {
      await api('/warranty/claims/' + c.id, { method: 'DELETE' });
      toast('Claim deleted');
      loadClaims();
    } catch (e) {
      showAlert(e.message);
    }
  }

  return (
    <>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            autoFocus
            placeholder="Serial number, receipt, customer name or phone…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {single && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            display: 'flex',
            gap: 16,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <span
            className={`ico ${single.active ? 'stock' : 'bad'}`}
            style={{ width: 52, height: 52, borderRadius: 16 }}
          >
            {single.active ? <ShieldCheck /> : <ShieldX />}
          </span>
          <div style={{ flex: 1 }}>
            <h3 style={{ fontSize: 18 }}>
              {single.active ? 'Under warranty' : 'Warranty expired'}
            </h3>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              {single.name}
              {single.serial ? ` · S/N ${single.serial}` : ''} · sold {single.sold_on.slice(0, 10)}{' '}
              to {single.customer_name || 'walk-in customer'} ·
              {single.active
                ? ` ${single.days_left} day(s) left (until ${single.warranty_until})`
                : ` ended ${single.warranty_until}`}
            </p>
          </div>
          <button onClick={() => openCert(single)}>
            <Award />
            Warranty certificate
          </button>
          {edit && single.active && (
            <button className="primary" onClick={() => openClaim(single)}>
              Record claim
            </button>
          )}
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Serial</th>
              <th>Customer</th>
              <th>Receipt</th>
              <th>Sold</th>
              <th>Warranty until</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <Empty cols={8}>
                {q
                  ? 'Nothing found.'
                  : 'No items sold with warranty yet. Set "Warranty (months)" on products in Stock.'}
              </Empty>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{r.name}</b>
                </td>
                <td>{r.serial || '—'}</td>
                <td>
                  {r.customer_name || '—'}
                  <span className="sub">{r.customer_phone}</span>
                </td>
                <td>{r.receipt_no}</td>
                <td>{r.sold_on.slice(0, 10)}</td>
                <td>
                  {r.warranty_until}
                  <span className="sub">{r.active ? `${r.days_left} day(s) left` : 'expired'}</span>
                </td>
                <td>
                  <Badge status={r.active ? 'active_w' : 'expired'} />
                  {r.claims > 0 && <span className="sub">{r.claims} claim(s)</span>}
                </td>
                <td className="actions">
                  <button className="small" title="Warranty certificate" onClick={() => openCert(r)}>
                    <Award />
                    Certificate
                  </button>
                  {edit && r.active && (
                    <button className="small" onClick={() => openClaim(r)}>
                      Claim
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="section-title">Warranty claims</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Opened</th>
              <th>Product</th>
              <th>Customer</th>
              <th>Problem</th>
              <th>Status</th>
              <th>Resolution</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {claims.length === 0 && <Empty cols={7}>No claims yet.</Empty>}
            {claims.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.created_at.slice(0, 10)}
                  <span className="sub">{c.user_name}</span>
                </td>
                <td>
                  <b>{c.name}</b>
                  <span className="sub">{c.serial || c.receipt_no}</span>
                </td>
                <td>
                  {c.customer_name}
                  <span className="sub">{c.customer_phone}</span>
                </td>
                <td style={{ whiteSpace: 'normal', minWidth: 180 }}>{c.issue}</td>
                <td>
                  <Badge status={c.status} />
                </td>
                <td style={{ whiteSpace: 'normal', minWidth: 160 }}>{c.resolution}</td>
                <td className="actions">
                  {edit && (
                    <>
                      <button className="small" title="Edit" onClick={() => updateClaim(c)}>
                        <Pencil />
                        Update
                      </button>
                      {canDelete(me) && (
                        <button className="small danger" title="Delete" onClick={() => removeClaim(c)}>
                          <Trash2 />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {cert && <CertificateModal sale={cert} onClose={() => setCert(null)} />}
    </>
  );
}

/** COCOCE warranty certificate for one sale, ready to print on A4. */
export function CertificateModal({ sale, onClose }) {
  const { shop } = useApp();
  return (
    <Modal title={`Warranty certificate · ${sale.receipt_no}`} onClose={onClose} wide>
      <CococeWarranty
        sale={sale}
        terms={shop.warranty_terms}
        location={sale.customer_address}
      />
      <div className="row end" style={{ marginTop: 12 }}>
        <button onClick={onClose}>Close</button>
        <button
          className="primary"
          onClick={() =>
            printInvoice(invoiceFileName(sale.customer_name, `WARRANTY-${sale.receipt_no}`))
          }
        >
          <Printer />
          Print A4
        </button>
      </div>
    </Modal>
  );
}
