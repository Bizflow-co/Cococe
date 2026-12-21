import { useApp } from '../lib.js';
import { SheetPreview, PoweredBy, dayMonthYear } from './InvoiceSheet.jsx';

const PRIORITY = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' };
const line = (v) => v || '';

/** Workshop job card (A4): company, customer, device and the problem, signed at drop-off. */
export default function JobCard({ t }) {
  const { shop } = useApp();
  const received = t.created_at || '';
  const time = received.slice(11, 16);

  return (
    <SheetPreview>
      <div className="receipt agreement job-card" style={{ '--inv': shop.receipt_color || '#1d4ed8' }}>
        <section className="ag-page">
          <header className="ag-head">
            <div>
              {shop.shop_logo && <img className="ag-logo" src={shop.shop_logo} alt="" />}
              <h1>{shop.shop_name}</h1>
            </div>
            <div className="ag-contact">
              {shop.shop_tin && (
                <div>
                  <b>TIN:</b> {shop.shop_tin}
                </div>
              )}
              {shop.shop_phone && (
                <div>
                  <b>Tel:</b> {shop.shop_phone}
                </div>
              )}
              {shop.shop_email && (
                <div>
                  <b>Email:</b> {shop.shop_email}
                </div>
              )}
              {shop.shop_address && (
                <div>
                  <b>Location:</b> {shop.shop_address}
                </div>
              )}
            </div>
          </header>

          <div className="ag-title">
            <h2>REPAIR JOB CARD</h2>
            <i>
              Job No: <b>{t.number}</b> · Received {dayMonthYear(received)}
              {time && ` at ${time}`}
              {t.created_by && ` by ${t.created_by}`}
            </i>
          </div>

          <div className="ag-parties">
            <div className="ag-box">
              <h3>CUSTOMER</h3>
              <div>
                <b>Name:</b> {t.customer_name}
              </div>
              <div>
                <b>Phone:</b> {line(t.phone)}
              </div>
              <div>
                <b>Address:</b> {line(t.address)}
              </div>
            </div>
            <div className="ag-box">
              <h3>DEVICE</h3>
              <div>
                <b>Type:</b> {line(t.device_type)}
              </div>
              <div>
                <b>Make / model:</b> {line(t.device)}
              </div>
              <div>
                <b>Serial number:</b> {line(t.serial)}
              </div>
            </div>
          </div>

          <div className="jc-block">
            <h3>PROBLEM REPORTED BY THE CUSTOMER</h3>
            <p>{t.intake_notes || ' '}</p>
          </div>
          {t.diagnosis && (
            <div className="jc-block">
              <h3>FIRST DIAGNOSIS</h3>
              <p>{t.diagnosis}</p>
            </div>
          )}

          <table className="jc-facts">
            <tbody>
              <tr>
                <th>Priority</th>
                <td>{PRIORITY[t.priority] || t.priority}</td>
                <th>Technician</th>
                <td>{line(t.technician_name)}</td>
              </tr>
              <tr>
                <th>Accessories left (charger, bag…)</th>
                <td colSpan={3} className="jc-fill" />
              </tr>
              <tr>
                <th>Condition (scratches, cracks…)</th>
                <td colSpan={3} className="jc-fill" />
              </tr>
              <tr>
                <th>Estimated cost</th>
                <td className="jc-fill" />
                <th>Expected ready</th>
                <td className="jc-fill" />
              </tr>
            </tbody>
          </table>

          <p className="jc-note">
            Please keep this job card and bring it when you collect your device. Job No{' '}
            <b>{t.number}</b>.
          </p>

          <div className="jc-signs">
            <div>
              <span />
              Customer signature
            </div>
            <div className="jc-staff">
              <span>
                {shop.shop_stamp && <img className="jc-stamp" src={shop.shop_stamp} alt="" />}
              </span>
              Received by (staff){t.created_by ? `: ${t.created_by}` : ''}
            </div>
          </div>

          <PoweredBy />
        </section>
      </div>
    </SheetPreview>
  );
}
