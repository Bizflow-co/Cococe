import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, ImagePlus, Printer, X, UserRound } from 'lucide-react';
import { Link, navigate, getJSON, sendJSON } from '../storeLib.jsx';
import { resizeImage } from '../lib.js';
import { CococeDeposit } from '../components/CococeDocs.jsx';
import { track } from '../analytics.js';
import { printInvoice, invoiceFileName } from '../components/InvoiceSheet.jsx';

/*
 * Storefront: order a product and pay a deposit (the rest later). The customer can attach a
 * picture (the product they want, its model label, or their payment proof). COCOCE checks the
 * money, then the order shows "Deposit paid" and its DEPOSIT SLIP can be printed.
 */

const SAVED = 'cococe-deposits';
const remembered = () => {
  try {
    return JSON.parse(localStorage.getItem(SAVED) || '[]');
  } catch {
    return [];
  }
};
const remember = (o) => {
  try {
    const list = remembered().filter((x) => x.no !== o.no);
    localStorage.setItem(SAVED, JSON.stringify([o, ...list].slice(0, 20)));
  } catch {}
};
const slipUrl = (no, token) => `/deposit/${no}${token ? `?t=${encodeURIComponent(token)}` : ''}`;

const STATUS = {
  pending: 'Waiting for COCOCE to confirm your deposit',
  open: 'Deposit received',
  ready: 'Ready to collect',
  collected: 'Collected',
  cancelled: 'Cancelled',
};

/* ---------------- the order form ---------------- */

export function DepositOrderPage({ shop, products, payments, money, me }) {
  const qs = new URLSearchParams(location.search);
  const [f, setF] = useState(() => ({
    product_id: qs.get('product') || '',
    custom: !qs.get('product'), // ordering something that is not in our store
    product_name: '',
    description: '',
    qty: Number(qs.get('qty')) || 1,
    client_name: '',
    client_phone: '',
    client_email: '',
    deposit: '',
    method: '',
    ref: '',
    note: '',
    image: '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    if (!me) return;
    setF((s) => ({
      ...s,
      client_name: s.client_name || me.name || '',
      client_phone: s.client_phone || me.phone || '',
      client_email: me.email || s.client_email,
    }));
    getJSON('/shop/deposits')
      .then(setMine)
      .catch(() => setMine([]));
  }, [me]);

  // how the deposit can be sent: COCOCE's accounts (they match the cash book), with the MoMo number
  const methods = useMemo(() => {
    const momo = (payments || []).find((p) => /momo|mtn|mobile/i.test(`${p.id} ${p.label}`) && p.number);
    return [
      { id: 'MOMO CODE', label: 'MOMO CODE', hint: momo ? `${momo.number}${momo.name ? ` · ${momo.name}` : ''}` : '' },
      { id: 'BK Transfer', label: 'BK Transfer', hint: 'Bank of Kigali' },
      { id: 'BPR Transfer', label: 'BPR Transfer', hint: 'BPR Bank' },
      { id: 'Cash', label: 'Cash at the shop', hint: shop.address || '' },
    ];
  }, [payments, shop.address]);
  useEffect(() => {
    if (!f.method && methods[0]) setF((s) => ({ ...s, method: methods[0].id }));
  }, [methods]); // eslint-disable-line react-hooks/exhaustive-deps

  const product = f.custom ? null : products.find((p) => String(p.id) === String(f.product_id));
  const total = product ? (product.price ?? product.unit_price ?? 0) * (Number(f.qty) || 1) : 0;

  async function pickImage(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setF((s) => ({ ...s, image: '' }));
      const img = await resizeImage(file, 1280);
      setF((s) => ({ ...s, image: img }));
    } catch {
      setError('That picture could not be read. Try a JPG or PNG photo.');
    }
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (f.custom && !f.product_name.trim()) return setError('Type the name of the product you want.');
    if (!f.custom && !product) return setError('Choose a product, or pick "Not in our store" and type its name.');
    setBusy(true);
    try {
      const { custom, ...body } = f;
      if (custom) body.product_id = '';
      else body.product_name = '';
      const r = await sendJSON('/store/deposits', body);
      remember({ no: r.number, token: r.token, at: Date.now() });
      track('deposit_order', {
        currency: 'RWF',
        value: Number(body.deposit) || 0,
        item_name: custom ? body.product_name : product?.name,
        payment_type: body.method,
      });
      navigate(slipUrl(r.number, r.token));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const saved = remembered();

  return (
    <div className="st-wrap cc-checkout dep-store">
      <div className="cc-co-head">
        <h1 className="cc-h1">
          <ClipboardList aria-hidden="true" /> Order &amp; pay a deposit
        </h1>
        <p className="dep-lead">
          Order a product now and pay part of the price. We confirm your deposit, keep the product
          for you, and you pay the rest when you collect it. Your receipt is a <b>deposit slip</b>.
        </p>
      </div>

      <form className="cc-co" onSubmit={submit}>
        <div className="cc-co-main">
          {me ? (
            <div className="st-acct-strip">
              <UserRound />
              <span>
                Signed in as <b>{me.name}</b>. This order is saved in your account.
              </span>
            </div>
          ) : (
            <div className="st-acct-strip guest">
              <UserRound />
              <span>
                <b>Ordering as a guest.</b> You'll get a private link to your deposit slip.
              </span>
              <Link to="/signin?next=/order-deposit" className="cc-btn outline sm">
                Log in
              </Link>
            </div>
          )}

          <h2 className="cc-h2">What do you want to order?</h2>
          <div className="cc-options three dep-kind" role="radiogroup" aria-label="Where the product comes from">
            {[
              [false, 'From our store', 'Pick a product we sell'],
              [true, 'Not in our store', 'Type the product name yourself'],
            ].map(([v, t, sub]) => (
              <label key={t} className={f.custom === v ? 'on' : ''}>
                <input
                  type="radio"
                  name="dep-kind"
                  checked={f.custom === v}
                  onChange={() => setF((s) => ({ ...s, custom: v }))}
                />
                <span className="cc-radio" aria-hidden="true" />
                <span>
                  <b>{t}</b>
                  <small>{sub}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="cc-fields">
            {f.custom ? (
              <label className="st-field span2">
                Product name
                <input
                  required
                  value={f.product_name}
                  onChange={set('product_name')}
                  placeholder="e.g. Dell UltraSharp U3417W 34-inch monitor"
                  maxLength={200}
                />
              </label>
            ) : (
              <label className="st-field span2">
                Product
                <select value={f.product_id} onChange={set('product_id')} required>
                  <option value="">— Choose a product —</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {money(p.price ?? p.unit_price ?? 0)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="st-field span2">
              Details: colour, specifications, model or reference (optional)
              <textarea
                rows={3}
                value={f.description}
                onChange={set('description')}
                placeholder="e.g. Model / Reference: 5 527sf, black"
              />
            </label>
            <label className="st-field">
              Quantity
              <input type="number" min="1" step="1" value={f.qty} onChange={set('qty')} required />
            </label>
            <div className="st-field">
              Picture (optional)
              <div className="dep-pick">
                {f.image ? (
                  <span className="dep-thumb">
                    <img src={f.image} alt="Attached" />
                    <button type="button" aria-label="Remove picture" onClick={() => setF((s) => ({ ...s, image: '' }))}>
                      <X />
                    </button>
                  </span>
                ) : null}
                <label className="cc-btn outline sm dep-upload">
                  <ImagePlus aria-hidden="true" /> {f.image ? 'Change' : 'Attach a picture'}
                  <input type="file" accept="image/*" onChange={pickImage} hidden />
                </label>
              </div>
              <small>The product you want, its label, or your payment screenshot.</small>
            </div>
          </div>

          <h2 className="cc-h2">Your details</h2>
          <div className="cc-fields">
            <label className="st-field">
              Full name
              <input required value={f.client_name} onChange={set('client_name')} autoComplete="name" />
            </label>
            <label className="st-field">
              Phone
              <input
                required
                type="tel"
                value={f.client_phone}
                onChange={set('client_phone')}
                autoComplete="tel"
                placeholder="+250 7xx xxx xxx"
              />
            </label>
            <label className="st-field span2">
              Email (optional)
              <input type="email" value={f.client_email} onChange={set('client_email')} autoComplete="email" />
            </label>
          </div>

          <h2 className="cc-h2">Your deposit</h2>
          <div className="cc-options list" role="radiogroup" aria-label="How you pay the deposit">
            {methods.map((m) => (
              <label key={m.id} className={f.method === m.id ? 'on' : ''}>
                <input
                  type="radio"
                  name="dep-method"
                  value={m.id}
                  checked={f.method === m.id}
                  onChange={set('method')}
                />
                <span className="cc-radio" aria-hidden="true" />
                <span>
                  <b>{m.label}</b>
                  {m.hint && <small> · {m.hint}</small>}
                </span>
              </label>
            ))}
          </div>
          <div className="cc-fields">
            <label className="st-field">
              Deposit amount (RWF)
              <input type="number" min="0" step="any" value={f.deposit} onChange={set('deposit')} placeholder="e.g. 100000" />
            </label>
            <label className="st-field">
              Transaction ID / reference (optional)
              <input value={f.ref} onChange={set('ref')} />
            </label>
            <label className="st-field span2">
              Note (optional)
              <textarea rows={2} value={f.note} onChange={set('note')} />
            </label>
          </div>
        </div>

        <aside className="cc-co-side">
          <div className="cc-darksum">
            <h2>Order summary</h2>
            <ul>
              <li>
                <span>{product ? product.name : f.product_name.trim() || 'Your product'}</span>
                <b>× {f.qty || 1}</b>
              </li>
              <li>
                <span>Price</span>
                <b>{total ? money(total) : 'We confirm it by phone'}</b>
              </li>
              <li className="sep">
                <span>Deposit you pay now</span>
                <b>{money(Number(f.deposit) || 0)}</b>
              </li>
            </ul>
            {total > 0 && (
              <div className="cc-darksum-total">
                <span>Balance later</span>
                <b>{money(Math.max(0, total - (Number(f.deposit) || 0)))}</b>
              </div>
            )}
            {error && (
              <p className="st-error" role="alert">
                {error}
              </p>
            )}
            <button className="cc-btn red wide" disabled={busy}>
              {busy ? 'Sending…' : 'Place order'}
            </button>
            <p className="cc-darksum-note">
              We call you to confirm the price and your deposit. {shop.phone ? `Questions? ${shop.phone}` : ''}
            </p>
          </div>

          {(mine?.length > 0 || (!me && saved.length > 0)) && (
            <div className="dep-mine">
              <h3>Your orders</h3>
              <ul>
                {(mine || saved).map((o) => (
                  <li key={o.number || o.no}>
                    <Link to={slipUrl(o.number || o.no, o.token)}>
                      <b>{o.number || o.no}</b>
                      {(o.product_name || o.description) && (
                        <span>{[o.product_name, o.description].filter(Boolean).join(' — ').slice(0, 40)}</span>
                      )}
                      {o.status && <em>{STATUS[o.status]}</em>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </form>
    </div>
  );
}

/* ---------------- the customer's deposit slip ---------------- */

export function DepositSlipPage({ no, token }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getJSON(`/store/deposits/${no}${token ? `?t=${encodeURIComponent(token)}` : ''}`)
      .then((r) => {
        setD(r);
        remember({ no, token: r.token || token, at: Date.now() });
      })
      .catch((e) => setError(e.message));
  }, [no, token]);

  if (error)
    return (
      <div className="st-wrap">
        <div className="st-state">{error}</div>
      </div>
    );
  if (!d)
    return (
      <div className="st-wrap">
        <div className="st-state">Loading your deposit slip…</div>
      </div>
    );
  const o = d.order;
  const t = d.token || token;
  return (
    <div className="st-wrap dep-slip-page">
      <div className={`dep-status s-${o.status}`} role="status">
        <b>{o.number}</b> · {STATUS[o.status] || o.status}
        {o.status === 'pending' && o.claimed_amount > 0 && (
          <span> (you said you paid {Number(o.claimed_amount).toLocaleString('en-US')} RWF)</span>
        )}
      </div>
      <CococeDeposit
        order={o}
        company={d.company}
        terms={d.terms}
        imageUrl={o.has_image ? `/api/store/deposits/${o.number}/image?t=${encodeURIComponent(t || '')}` : null}
      />
      <div className="dep-slip-actions">
        <Link to="/order-deposit" className="cc-btn outline">
          Order something else
        </Link>
        <button className="cc-btn red" onClick={() => printInvoice(invoiceFileName(o.client_name, o.number))}>
          <Printer aria-hidden="true" /> Print / save PDF
        </button>
      </div>
      <p className="dep-keep">Keep this page's link: it is your private deposit slip.</p>
    </div>
  );
}
