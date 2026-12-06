import { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  ShieldX,
  Search,
  Check,
  Minus,
  PenLine,
  KeyRound,
  Eraser,
  Camera,
  X,
  MessageCircle,
} from 'lucide-react';
import { api, canDelete, resizeImage, useApp } from '../lib.js';
import { askConfirm } from '../dialog.jsx';

/* ---------------- warranty lookup bar ---------------- */

export function WarrantyBar() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  async function check(e) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      setRes(await api('/workshop/warranty?q=' + encodeURIComponent(q.trim())));
    } catch (err) {
      setRes({ error: err.message });
    }
    setBusy(false);
  }
  return (
    <div className="ws-warranty">
      <form onSubmit={check} className="ws-warranty-bar">
        <ShieldCheck />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setRes(null);
          }}
          placeholder="Warranty check: serial number / IMEI, receipt (W-00012) or online order ID"
          aria-label="Warranty lookup"
        />
        <button className="primary" disabled={busy}>
          <Search />
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>
      {res && (
        <div className="ws-warranty-res">
          {res.error ? (
            <span className="error">{res.error}</span>
          ) : res.length === 0 ? (
            <div className="ws-wr bad">
              <ShieldX />
              <span>
                <b>Not found.</b> No sale or online order with “{q}” — this device was not bought at
                Max Computer Ltd (or the serial wasn't recorded).
              </span>
            </div>
          ) : (
            res.map((r, i) => (
              <div key={i} className={`ws-wr ${r.under_warranty ? 'ok' : 'bad'}`}>
                {r.under_warranty ? <ShieldCheck /> : <ShieldX />}
                <span>
                  <b>
                    {r.under_warranty
                      ? 'Under warranty'
                      : r.warranty_until
                        ? 'Warranty expired'
                        : 'Bought here · no warranty recorded'}
                  </b>
                  {r.warranty_until && <> until {r.warranty_until}</>}
                  <br />
                  {r.product}
                  {r.serial ? ` · S/N ${r.serial}` : ''} — {r.source} {r.ref}, {r.date}
                  {r.customer ? ` · ${r.customer}${r.phone ? ' ' + r.phone : ''}` : ''}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- QC checklist ---------------- */

export function QcChecklist({ items, value, onChange, disabled }) {
  const done = items.filter((k) => value[k] === 'pass' || value[k] === 'na').length;
  const set = (k, v) => onChange({ ...value, [k]: value[k] === v ? undefined : v });
  return (
    <div className="ws-qc">
      <div className="ws-qc-head">
        <b>Quality-control checklist</b>
        <span className={done === items.length ? 'ok' : ''}>
          {done}/{items.length} done
        </span>
      </div>
      {items.map((k) => (
        <div key={k} className={`ws-qc-row ${value[k] || ''}`}>
          <span>{k}</span>
          <div className="seg">
            <button
              type="button"
              disabled={disabled}
              className={value[k] === 'pass' ? 'on edit' : ''}
              onClick={() => set(k, 'pass')}
            >
              <Check size={14} />
              Passed
            </button>
            <button
              type="button"
              disabled={disabled}
              className={value[k] === 'na' ? 'on none' : ''}
              onClick={() => set(k, 'na')}
            >
              <Minus size={14} />
              N/A
            </button>
          </div>
        </div>
      ))}
      <small className="sub">
        Every item must be Passed or N/A before the job can be marked Completed.
      </small>
    </div>
  );
}

/* ---------------- customer sign-off ---------------- */

export function SignOff({ path, row, defaultName, onSigned, disabled }) {
  const { me } = useApp();
  const [method, setMethod] = useState('signature');
  const [name, setName] = useState(defaultName || '');
  const [otp, setOtp] = useState('');
  const [sentLink, setSentLink] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canvas = useRef();
  const drawing = useRef(false);
  const inked = useRef(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0b1020';
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return [
        (e.clientX - r.left) * (c.width / r.width),
        (e.clientY - r.top) * (c.height / r.height),
      ];
    };
    const down = (e) => {
      drawing.current = true;
      inked.current = true;
      c.setPointerCapture(e.pointerId);
      ctx.beginPath();
      ctx.moveTo(...pos(e));
    };
    const move = (e) => {
      if (!drawing.current) return;
      ctx.lineTo(...pos(e));
      ctx.stroke();
    };
    const up = () => {
      drawing.current = false;
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    return () => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
    };
  }, [method, row.signed_at]);

  const clear = () => {
    const c = canvas.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    inked.current = false;
  };

  async function sendOtp() {
    setError('');
    setBusy(true);
    try {
      const r = await api(`/${path}/${row.id}/otp`, { method: 'POST' });
      setSentLink(r.whatsapp);
      window.open(r.whatsapp, '_blank');
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  async function submit() {
    setError('');
    if (method === 'signature' && !inked.current)
      return setError('Ask the customer to sign in the box');
    setBusy(true);
    try {
      await api(`/${path}/${row.id}/signoff`, {
        method: 'POST',
        body: {
          method,
          name,
          otp,
          signature: method === 'signature' ? canvas.current.toDataURL('image/png') : undefined,
        },
      });
      onSigned();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  async function undo() {
    if (!(await askConfirm("Remove the customer's sign-off? They will need to sign again.")))
      return;
    try {
      await api(`/${path}/${row.id}/signoff`, { method: 'DELETE' });
      onSigned();
    } catch (e) {
      setError(e.message);
    }
  }

  if (row.signed_at) {
    return (
      <div className="ws-signed">
        <ShieldCheck />
        <div>
          <b>Signed off by {row.signoff_name}</b> · {row.signed_at} ·{' '}
          {row.signoff_method === 'otp' ? 'OTP code verified' : 'signature'}
          {row.signoff_signature && <img src={row.signoff_signature} alt="Customer signature" />}
        </div>
        {!disabled && canDelete(me) && row.status !== 'completed' && (
          <button className="small ghost" onClick={undo}>
            Redo
          </button>
        )}
        <p className="error">{error}</p>
      </div>
    );
  }
  return (
    <div className="ws-signoff">
      <div className="ws-qc-head">
        <b>Customer sign-off</b>
        <div className="seg">
          <button
            type="button"
            className={method === 'signature' ? 'on view' : ''}
            onClick={() => setMethod('signature')}
          >
            <PenLine size={14} />
            Signature
          </button>
          <button
            type="button"
            className={method === 'otp' ? 'on view' : ''}
            onClick={() => setMethod('otp')}
          >
            <KeyRound size={14} />
            4-digit code
          </button>
        </div>
      </div>
      <label>
        Customer name
        <input value={name} onChange={(e) => setName(e.target.value)} disabled={disabled} />
      </label>
      {method === 'signature' ? (
        <div className="ws-pad-wrap">
          <canvas
            ref={canvas}
            width={560}
            height={160}
            className="ws-pad"
            aria-label="Signature pad"
          />
          <button type="button" className="small ghost" onClick={clear}>
            <Eraser />
            Clear
          </button>
        </div>
      ) : (
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <button type="button" onClick={sendOtp} disabled={busy || disabled}>
            <MessageCircle />
            {sentLink ? 'Send a new code' : 'Send code by WhatsApp'}
          </button>
          <label style={{ flex: 1 }}>
            Code the customer received
            <input
              inputMode="numeric"
              maxLength={4}
              pattern="\d{4}"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              className="ws-otp"
              placeholder="0000"
            />
          </label>
        </div>
      )}
      {sentLink && method === 'otp' && (
        <small className="sub">
          Code sent (valid 15 min). WhatsApp didn't open?{' '}
          <a href={sentLink} target="_blank" rel="noreferrer">
            Open it here
          </a>
          .
        </small>
      )}
      <p className="error">{error}</p>
      <button
        type="button"
        className="primary"
        onClick={submit}
        disabled={busy || disabled || !name.trim() || (method === 'otp' && otp.length !== 4)}
      >
        <Check />
        Confirm sign-off
      </button>
    </div>
  );
}

/* ---------------- before / after photos ---------------- */

export function PhotoSlots({ label, value, onChange, disabled, max = 4 }) {
  const [err, setErr] = useState('');
  async function pick(e) {
    const files = [...(e.target.files || [])].slice(0, max - value.length);
    try {
      const imgs = [];
      for (const f of files) imgs.push(await resizeImage(f, 900));
      onChange([...value, ...imgs]);
      setErr('');
    } catch (x) {
      setErr(x.message);
    }
    e.target.value = '';
  }
  return (
    <div className="ws-photos">
      <b>{label}</b>
      <div className="ws-photo-row">
        {value.map((src, i) => (
          <div key={i} className="ws-photo">
            <a href={src} target="_blank" rel="noreferrer">
              <img src={src} alt={`${label} ${i + 1}`} />
            </a>
            {!disabled && (
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <X size={12} />
              </button>
            )}
          </div>
        ))}
        {!disabled && value.length < max && (
          <label className="ws-photo add">
            <Camera />
            <span>Add photo</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              onChange={pick}
              hidden
            />
          </label>
        )}
        {value.length === 0 && disabled && <span className="sub">No photos</span>}
      </div>
      {err && <span className="error">{err}</span>}
    </div>
  );
}
