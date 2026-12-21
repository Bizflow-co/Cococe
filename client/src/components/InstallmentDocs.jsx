import { POWERED_BY } from '../poweredBy.js';
import { useApp } from '../lib.js';
import { InvoiceSheet, SheetPreview, amount, dayMonthYear, lines } from './InvoiceSheet.jsx';
import { ID_TYPE_LABEL } from './InstallmentForm.jsx';

/** "2026-12-27" → "December 27, 2026 (27/12/2026)" like the paper contract. */
const longDate = (d) => {
  if (!d) return '';
  const t = new Date(d.slice(0, 10) + 'T12:00:00');
  return `${t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} (${dayMonthYear(d)})`;
};
const blank = (v) => v || '______________________';

/** The installment sale agreement: A4, page 1 = parties, equipment, schedule, terms; page 2 = ID document & signatures. */
export function InstallmentAgreement({ p }) {
  const { shop } = useApp();
  const cur = shop.currency || '';
  const money = (n) => `${amount(n)}${cur ? ` ${cur}` : ''}`;
  const idLabel = ID_TYPE_LABEL[p.id_type] || 'ID';
  const what = p.equipment[0] ? `${p.equipment[0].make_model}` : 'Equipment';
  const footer = `${shop.shop_name || ''} — Installment Sale Contract: ${what} (Buyer: ${p.buyer_name})`;
  const banks = lines(shop.bank_accounts);
  const terms = lines(p.terms);

  return (
    <SheetPreview>
      <div className="receipt agreement" style={{ '--inv': shop.receipt_color || '#1d4ed8' }}>
        <section className="ag-page">
          <header className="ag-head">
            <div>
              {shop.shop_logo && <img className="ag-logo" src={shop.shop_logo} alt="" />}
              <h1>{shop.shop_name}</h1>
              <div className="ag-tag">IT EQUIPMENT &amp; ELECTRONICS SOLUTIONS</div>
            </div>
            <div className="ag-contact">
              {shop.shop_tin && (
                <div>
                  <b>TIN:</b> {shop.shop_tin}
                </div>
              )}
              {shop.shop_email && (
                <div>
                  <b>Email:</b> {shop.shop_email}
                </div>
              )}
              {shop.shop_phone && (
                <div>
                  <b>Tel:</b> {shop.shop_phone}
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
            <h2>INSTALLMENT SALE AGREEMENT</h2>
            <i>
              Contract Ref No: {p.contract_no} · Receipt {p.receipt_no} / Buyer: {p.buyer_name}
            </i>
            {p.voided && <div className="void-stamp">VOIDED</div>}
          </div>

          <div className="ag-parties">
            <div className="ag-box">
              <h3>1. THE SELLER</h3>
              <div>
                <b>Company:</b> {shop.shop_name}
              </div>
              {shop.shop_tin && (
                <div>
                  <b>TIN:</b> {shop.shop_tin}
                </div>
              )}
              <div>
                <b>Representative:</b> {blank(p.seller_rep)}
              </div>
              <div>
                <b>Title:</b> {blank(p.seller_title)}
              </div>
              {shop.shop_phone && (
                <div>
                  <b>Phone:</b> {shop.shop_phone}
                </div>
              )}
            </div>
            <div className="ag-box">
              <h3>2. THE BUYER</h3>
              <div>
                <b>Full Names:</b> {p.buyer_name}
              </div>
              <div>
                <b>{idLabel} No:</b> {p.id_number}
              </div>
              <div>
                <b>Date of Birth:</b> {p.date_of_birth ? dayMonthYear(p.date_of_birth) : blank()}
              </div>
              {p.nationality && (
                <div>
                  <b>Nationality:</b> {p.nationality}
                </div>
              )}
              <div>
                <b>Place of Issue:</b> {blank(p.place_of_issue)}
              </div>
              <div>
                <b>Phone Number:</b> {blank(p.buyer_phone)}
              </div>
              {p.buyer_address && (
                <div>
                  <b>Address:</b> {p.buyer_address}
                </div>
              )}
            </div>
          </div>

          <h3 className="ag-h">EQUIPMENT SPECIFICATION</h3>
          <table className="ag-table">
            <thead>
              <tr>
                <th>ITEM DESCRIPTION</th>
                <th>MODEL &amp; MAKE</th>
                <th>GENERATION</th>
                <th>SERIAL NUMBER (S/N)</th>
                <th>CONDITION</th>
              </tr>
            </thead>
            <tbody>
              {p.equipment.map((e, i) => (
                <tr key={i}>
                  <td>
                    <b>{e.description}</b>
                  </td>
                  <td>{e.make_model}</td>
                  <td>{e.generation}</td>
                  <td>{e.serial || <span className="ag-line" />}</td>
                  <td>{e.condition}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="ag-h">PRICE &amp; PAYMENT SCHEDULE</h3>
          <table className="ag-table">
            <thead>
              <tr>
                <th>PAYMENT STAGE</th>
                <th>DUE DATE</th>
                <th className="m">AMOUNT{cur ? ` (${cur})` : ''}</th>
                <th>STATUS / REMARKS</th>
              </tr>
            </thead>
            <tbody>
              {p.schedule.map((r) => (
                <tr key={r.id}>
                  <td>
                    <b>{r.label}</b>
                  </td>
                  <td className={r.seq > 0 ? 'b' : ''}>
                    {r.seq === 0
                      ? `${longDate(r.due_date).replace(/ \(.*/, '')} (At Signing)`
                      : longDate(r.due_date)}
                  </td>
                  <td className={`m b${r.seq === 0 && !r.amount ? ' red' : ''}`}>
                    {money(r.amount)}
                  </td>
                  <td>{r.remark}</td>
                </tr>
              ))}
              <tr className="ag-total">
                <td colSpan={2}>
                  <b>TOTAL AGREED SALE PRICE</b>
                </td>
                <td className="m">
                  <b>{money(p.total)}</b>
                </td>
                <td>
                  <b>Total Amount Due</b>
                </td>
              </tr>
            </tbody>
          </table>

          {(banks.length > 0 || shop.shop_phone) && (
            <div className="ag-banks">
              {banks.map((b, i) => (
                <span key={i}>{b}</span>
              ))}
            </div>
          )}

          <h3 className="ag-h">TERMS &amp; CONDITIONS</h3>
          <ol className="ag-terms">
            {p.warranty && (
              <li>
                <b>Warranty:</b> {p.warranty}.
              </li>
            )}
            {terms.map((t, i) => {
              const m = /^([^:]{3,40}):\s*(.*)$/.exec(t);
              return (
                <li key={i}>
                  {m ? (
                    <>
                      <b>{m[1]}:</b> {m[2]}
                    </>
                  ) : (
                    t
                  )}
                </li>
              );
            })}
          </ol>
          <div className="ag-foot">
            <span>{footer}</span>
            <span className="ag-powered">{POWERED_BY}</span>
            <span>Page 1 of 2</span>
          </div>
        </section>

        <section className="ag-page ag-page2">
          <h3 className="ag-h">
            ATTACHED IDENTIFICATION DOCUMENT (BUYER&apos;S {idLabel.toUpperCase()})
          </h3>
          <div className="ag-id">
            <div className="ag-id-imgs">
              {p.id_image ? (
                <img src={p.id_image} alt={`Buyer's ${idLabel}`} />
              ) : (
                <div className="ag-id-missing">No picture attached</div>
              )}
              {p.id_image_back && <img src={p.id_image_back} alt="" />}
            </div>
            <div className="ag-id-info">
              <div>
                <b>Document Type:</b>{' '}
                {p.id_type === 'passport' ? 'Passport' : 'National Identity Card'}
              </div>
              <div>
                <b>Full Name:</b> {p.buyer_name}
              </div>
              <div>
                <b>{idLabel} No:</b> {p.id_number}
              </div>
              {p.date_of_birth && (
                <div>
                  <b>Date of Birth:</b> {dayMonthYear(p.date_of_birth)}
                </div>
              )}
              {p.sex && (
                <div>
                  <b>Sex:</b> {p.sex === 'F' ? 'Female (F)' : 'Male (M)'}
                </div>
              )}
              {p.nationality && (
                <div>
                  <b>Nationality:</b> {p.nationality}
                </div>
              )}
              {p.place_of_issue && (
                <div>
                  <b>Place of Issue:</b> {p.place_of_issue}
                </div>
              )}
            </div>
          </div>

          <div className="ag-signs">
            <div className="ag-sign">
              <h4>FOR THE SELLER</h4>
              <b>{shop.shop_name}</b>
              <small>
                {p.seller_rep}
                {p.seller_title ? ` (${p.seller_title})` : ''}
              </small>
              <div className="ag-sign-space">
                {shop.shop_signature && <img src={shop.shop_signature} alt="" />}
                {shop.shop_stamp && <img src={shop.shop_stamp} alt="" />}
              </div>
              <span>Signature &amp; Stamp</span>
            </div>
            <div className="ag-sign">
              <h4>THE BUYER</h4>
              <b>{p.buyer_name}</b>
              <small>
                {idLabel}: {p.id_number}
              </small>
              <div className="ag-sign-space" />
              <span>Buyer&apos;s Signature</span>
            </div>
            <div className="ag-sign">
              <h4>WITNESS</h4>
              <b>Name: {p.witness_name || '________________'}</b>
              <small>Tel/ID: {p.witness_contact || '________________'}</small>
              <div className="ag-sign-space" />
              <span>Witness Signature</span>
            </div>
          </div>
          <div className="ag-foot">
            <span>{footer}</span>
            <span className="ag-powered">{POWERED_BY}</span>
            <span>Page 2 of 2</span>
          </div>
        </section>
      </div>
    </SheetPreview>
  );
}

/** Installment receipt: what was sold, what has been paid so far (deposit + each installment) and what is left. */
export function InstallmentReceipt({ p }) {
  const { shop } = useApp();
  const rows = p.items.map((i) => ({
    description: i.name,
    sub: [
      i.serial && `S/N: ${i.serial}`,
      i.warranty_until && `Warranty until ${dayMonthYear(i.warranty_until)}`,
    ],
    qty: i.qty,
    unit_price: i.unit_price,
    free: i.unit_price === 0, // included in the package
  }));
  const totals = [
    p.sale?.discount > 0 && { label: 'DISCOUNT', value: -p.sale.discount },
    { label: 'TOTAL AGREED SALE PRICE', value: p.total, strong: true },
    p.deposit > 0 && {
      label: `DEPOSIT AT SIGNING (${dayMonthYear(p.sale?.created_at)}, ${p.deposit_method || p.sale?.payment_method})`,
      value: p.deposit,
    },
    ...p.payments.map((x) => ({
      label: `PAYMENT ${dayMonthYear(x.paid_on)}${x.note ? ` · ${x.note}` : ''}`,
      value: x.amount,
    })),
    { label: 'TOTAL PAID', value: p.paid, strong: true },
    {
      label: p.balance > 0 ? 'BALANCE REMAINING' : 'BALANCE (FULLY PAID)',
      value: p.balance,
      strong: true,
    },
  ].filter(Boolean);
  const next = p.schedule.filter(
    (r) => r.seq > 0 && r.status !== 'paid' && r.status !== 'cancelled',
  );

  return (
    <InvoiceSheet
      title="INSTALLMENT SALE RECEIPT"
      number={{ label: 'No', value: `${p.receipt_no} · ${p.contract_no}` }}
      client={{
        name: p.buyer_name,
        tin: [p.buyer_phone, `${ID_TYPE_LABEL[p.id_type]} ${p.id_number}`]
          .filter(Boolean)
          .join(' · '),
        date: new Date().toLocaleDateString('en-CA'),
      }}
      rows={rows}
      totals={totals}
      voided={p.voided}
      meta={
        <>
          {next.length > 0 ? (
            <>
              Remaining schedule:{' '}
              {next
                .map((r) => `${dayMonthYear(r.due_date)} — ${amount(r.amount - r.paid)}`)
                .join(' · ')}
            </>
          ) : (
            !p.voided && <>All installments paid. Thank you!</>
          )}
          <div>
            Agreement {p.contract_no} · Sale served by {p.sale?.user_name}
          </div>
        </>
      }
      terms={{ style: 'bullets', items: lines(shop.receipt_terms) }}
    />
  );
}
