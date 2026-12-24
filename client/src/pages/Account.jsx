import { LOGO } from '../brand.js';
import { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Package,
  Truck,
  Wallet,
  Bell,
  UserRound,
  LifeBuoy,
  LogOut,
  ShieldCheck,
  Check,
  X,
  ChevronRight,
  RotateCcw,
  Undo2,
  Ban,
  ShoppingBag,
  Store,
  Clock,
  Mail,
  Lock,
  Phone,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  MessageCircle,
  Heart,
  Briefcase,
} from 'lucide-react';
import { Link, navigate, replaceUrl, getJSON, sendJSON, rememberedOrders } from '../storeLib.jsx';

/* =====================================================================
   Store customer accounts: register / sign in with email + password, and the customer dashboard.
   Customers are separate from staff: they only ever use /api/shop/* and
   their own orders, and can't open anything in the /admin dashboard.
   ===================================================================== */

export const accountApi = {
  me: () => getJSON('/shop/me'),
  // body.orders: orders placed in this browser as a guest join the account
  register: (body) => sendJSON('/shop/auth/register', body),
  login: (body) => sendJSON('/shop/auth/login', body),
  // the one sign-in for customers, staff and admins (staff / admin answers carry `role`)
  signin: (body) => sendJSON('/auth/signin', body),
  // staff / admin 2-step: the code emailed after the password (answers the staff member)
  staffOtp: (body) => sendJSON('/auth/otp', body),
  staffResend: (body) => sendJSON('/auth/otp/resend', body),
  // 2-step: the 6-digit WhatsApp code
  verifyOtp: (body) => sendJSON('/shop/auth/otp', body),
  resendOtp: (body) => sendJSON('/shop/auth/otp/resend', body),
  otpStatus: (ticket) => getJSON('/shop/auth/otp/status?ticket=' + encodeURIComponent(ticket)),
  changePassword: (body) => sendJSON('/shop/me/password', body, 'PUT'),
  logout: () => sendJSON('/shop/auth/logout'),
  saveProfile: (body) => sendJSON('/shop/me', body, 'PUT'),
  orders: () => getJSON('/shop/orders'),
  payments: () => getJSON('/shop/payments'),
  notifications: () => getJSON('/shop/notifications'),
  markRead: () => sendJSON('/shop/notifications/read'),
};

const STATUS = {
  new: 'Waiting for payment',
  paid: 'Payment confirmed',
  ready: 'Ready / on the way',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
const statusText = (o) =>
  o.status === 'new' && o.payment_ref
    ? 'Payment sent, being checked'
    : o.status === 'ready'
      ? o.fulfilment === 'delivery'
        ? 'On the way to you'
        : 'Ready for pickup'
      : STATUS[o.status] || o.status;
const tone = (s) =>
  ({ new: 'warn', paid: 'ok', ready: 'ok', completed: 'done', cancelled: 'off' })[s] || '';
const dateOf = (t) => (t ? String(t).slice(0, 16) : '');

/* ------------------------------ sign-in / register page ------------------------------ */

const EMPTY = { name: '', email: '', phone: '', password: '', confirm: '' };

export function SignInPage({ me, next, onSignedIn, codeChannel }) {
  const twoStep = codeChannel === 'whatsapp'; // the phone number receives the codes
  const [mode, setMode] = useState(() =>
    new URLSearchParams(location.search).get('mode') === 'register' ? 'register' : 'login',
  );
  const [f, setF] = useState(EMPTY);
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [otp, setOtp] = useState(null); // { ticket, phone, resend_after } while a WhatsApp code is due
  const [badPhone, setBadPhone] = useState(false);
  const [asStaff, setAsStaff] = useState(false); // Sign up as COCOCE staff (needs the admin's approval)
  const [doneSub, setDoneSub] = useState('Signing you in…');
  const target =
    next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/admin')
      ? next
      : '/account';
  const idle = new URLSearchParams(location.search).get('idle') === '1';
  useEffect(() => {
    if (me && !done) replaceUrl(target);
  }, [me, target, done]);
  // the code screen and the success screen are shorter than the form: bring the card into view
  useEffect(() => {
    if (otp || done) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [otp, done]);

  const isReg = mode === 'register';
  const set = (k) => (e) => {
    setF({ ...f, [k]: e.target.value });
    if (k === 'phone') setBadPhone(false);
  };
  const switchTo = (m) => {
    setMode(m);
    setError('');
    setShow(false);
    setBadPhone(false);
  };
  const orders = () => rememberedOrders().map((o) => ({ no: o.no, t: o.t }));

  function signedIn(account, wasReg) {
    const first = account.name.split(' ')[0];
    setOtp(null);
    setDone(wasReg ? `Welcome, ${first}!` : `Welcome back, ${first}!`);
    onSignedIn(account);
    // a short moment for the success animation, then on to the account (or checkout)
    setTimeout(() => navigate(target), 900);
  }

  /** A staff member or admin is signed in: on to the dashboard. */
  function staffIn(u) {
    setOtp(null);
    setDoneSub('Opening the dashboard…');
    setDone(`Welcome back, ${String(u.name || '').split(' ')[0]}!`);
    location.assign(next && next.startsWith('/admin') ? next : '/admin');
  }

  // back from the code screen to the form, with the reason (e.g. the number has no WhatsApp)
  function backToForm(msg, phoneProblem) {
    setOtp(null);
    setError(msg || '');
    setBadPhone(Boolean(phoneProblem));
    if (phoneProblem) setMode('register');
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBadPhone(false);
    if (isReg && f.password !== f.confirm) return setError('The two passwords are not the same');
    setBusy(true);
    try {
      if (isReg && asStaff) {
        const r = await sendJSON('/auth/signup', {
          name: f.name,
          email: f.email,
          password: f.password,
        });
        if (r.status === 'active') {
          // the very first account on a new install becomes the owner/admin
          setDone(`Welcome, ${f.name.split(' ')[0]}!`);
          setTimeout(() => location.assign('/admin'), 700);
        } else {
          setDoneSub('An admin must approve your staff account. Then log in here with the same email and password.');
          setDone('Request sent');
        }
        return setBusy(false);
      }
      const r = isReg
        ? await accountApi.register({
            name: f.name,
            email: f.email,
            phone: f.phone,
            password: f.password,
            orders: orders(),
          })
        : await accountApi.signin({ email: f.email, password: f.password, orders: orders() });
      if (r.role) return staffIn(r);
      if (r.otp) setOtp({ ...r.otp, reg: isReg });
      else signedIn(r.account, isReg);
    } catch (err) {
      setError(err.message);
      setBadPhone(err.data?.field === 'phone');
    }
    setBusy(false);
  }

  return (
    <div className="st-auth">
      <div className="st-auth-card">
        {/* brand side */}
        <aside className="st-auth-brand" aria-hidden="true">
          <span className="st-auth-blob b1" />
          <span className="st-auth-blob b2" />
          <span className="st-auth-blob b3" />
          <div className="st-auth-word cc-auth-logo">
            <img src={LOGO} alt="COCOCE" />
          </div>
          <h2 className="cc-auth-title">Your wish is our Priority.</h2>
          <p className="st-auth-tag">
            Sign in to track orders, save your wishlist and check out faster with MoMo.
          </p>
          <ul className="st-auth-perks">
            <li style={{ '--i': 0 }}>
              <Package /> All your orders in one place
            </li>
            <li style={{ '--i': 1 }}>
              <Truck /> Track payment, pickup and delivery
            </li>
            <li style={{ '--i': 2 }}>
              <RotateCcw /> Cancel, return or ask for a refund
            </li>
          </ul>
        </aside>

        {/* form side */}
        <div className="st-auth-main">
          {done ? (
            <div className="st-auth-done" role="status">
              <span className="st-auth-check">
                <Check />
              </span>
              <h1>{done}</h1>
              <p className="st-auth-sub">{doneSub}</p>
            </div>
          ) : otp ? (
            <OtpStep
              otp={otp}
              orders={orders}
              onDone={(who) => (otp.staff ? staffIn(who) : signedIn(who, otp.reg))}
              onBack={backToForm}
            />
          ) : (
            <>
              <div className="st-auth-mlogo mx-brand">
                <img src={LOGO} alt="COCOCE" />
              </div>
              <div className={`st-auth-tabs ${isReg ? 'reg' : ''}`} role="tablist">
                <span className="st-auth-pill" />
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isReg}
                  className={!isReg ? 'on' : ''}
                  onClick={() => switchTo('login')}
                >
                  Log in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isReg}
                  className={isReg ? 'on' : ''}
                  onClick={() => switchTo('register')}
                >
                  Sign up
                </button>
              </div>

              <div key={mode} className="st-auth-pane">
                <h1>{isReg ? 'Create your account' : 'Welcome back'}</h1>
                <p className="st-auth-sub">
                  {isReg
                    ? asStaff
                      ? 'Ask for a staff account. You can log in once an admin approves it.'
                      : 'Register once, then sign in any time to follow your orders.'
                    : 'One login for customers, staff and admin. Staff and admin go straight to the dashboard.'}
                </p>

                <form className="st-auth-form" onSubmit={submit}>
                  {isReg && (
                    <label className="st-auth-staff">
                      <input
                        type="checkbox"
                        checked={asStaff}
                        onChange={(e) => {
                          setAsStaff(e.target.checked);
                          setError('');
                        }}
                      />
                      <Briefcase />
                      <span>
                        <b>I work at COCOCE</b>
                        <small>Request a staff account instead of a customer account</small>
                      </span>
                    </label>
                  )}
                  {isReg && (
                    <AuthField icon={UserRound} label="Full name" i={0}>
                      <input
                        required
                        maxLength={120}
                        value={f.name}
                        onChange={set('name')}
                        autoComplete="name"
                        placeholder="Your name"
                      />
                    </AuthField>
                  )}
                  <AuthField icon={Mail} label="Email" i={1}>
                    <input
                      required
                      type="email"
                      value={f.email}
                      onChange={set('email')}
                      autoComplete="email"
                      placeholder="you@example.com"
                    />
                  </AuthField>
                  {isReg && !asStaff && (
                    <AuthField
                      icon={Phone}
                      label={twoStep ? 'WhatsApp phone number' : 'Phone number'}
                      i={2}
                      bad={badPhone}
                      hint={
                        twoStep
                          ? "We send a 6-digit code to this WhatsApp number to confirm it's you."
                          : undefined
                      }
                    >
                      <input
                        required
                        type="tel"
                        value={f.phone}
                        onChange={set('phone')}
                        autoComplete="tel"
                        placeholder="e.g. 0788 000 000"
                        aria-invalid={badPhone || undefined}
                        autoFocus={badPhone}
                      />
                    </AuthField>
                  )}
                  <AuthField icon={Lock} label="Password" i={3}>
                    <input
                      required
                      type={show ? 'text' : 'password'}
                      minLength={isReg ? 8 : undefined}
                      value={f.password}
                      onChange={set('password')}
                      autoComplete={isReg ? 'new-password' : 'current-password'}
                      placeholder={isReg ? 'At least 8 characters' : 'Your password'}
                    />
                    <button
                      type="button"
                      className="st-auth-eye"
                      onClick={() => setShow(!show)}
                      aria-label={show ? 'Hide password' : 'Show password'}
                    >
                      {show ? <EyeOff /> : <Eye />}
                    </button>
                  </AuthField>
                  {isReg && (
                    <AuthField icon={Lock} label="Confirm password" i={4}>
                      <input
                        required
                        type={show ? 'text' : 'password'}
                        value={f.confirm}
                        onChange={set('confirm')}
                        autoComplete="new-password"
                        placeholder="Type it again"
                      />
                    </AuthField>
                  )}
                  {error && (
                    <p className="st-error st-auth-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button className="st-btn primary wide st-auth-submit" disabled={busy}>
                    {busy ? (
                      <span className="st-auth-spin" aria-label="Please wait" />
                    ) : (
                      <>
                        {isReg ? (asStaff ? 'Request staff access' : 'Create account') : 'Log in'}{' '}
                        <ArrowRight />
                      </>
                    )}
                  </button>
                </form>

                <p className="st-auth-switch">
                  {isReg ? 'Already have an account? ' : 'New here? '}
                  <button type="button" onClick={() => switchTo(isReg ? 'login' : 'register')}>
                    {isReg ? 'Sign in' : 'Create an account'}
                  </button>
                </p>
              </div>

              {idle && !isReg && (
                <p className="st-auth-sub" role="status">
                  You were signed out of the dashboard after 10 minutes without using it.
                </p>
              )}
              <div className="st-signin-or">
                <span>or</span>
              </div>
              <Link to="/checkout" className="st-btn outline wide">
                <ShoppingBag />
                Continue as a guest
              </Link>
              <p className="st-note st-signin-fine">
                <ShieldCheck /> Your password is stored encrypted. We never share your details.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function AuthField({ icon: Icon, label, i, bad, hint, children }) {
  return (
    <label className={`st-auth-field ${bad ? 'bad' : ''}`} style={{ '--i': i }}>
      <span className="st-auth-label">{label}</span>
      <span className="st-auth-input">
        <Icon className="st-auth-ico" />
        {children}
      </span>
      {hint && <span className="st-auth-hint">{hint}</span>}
    </label>
  );
}

/** Step 2: the 6-digit code sent on WhatsApp. */
function OtpStep({ otp, orders, onDone, onBack }) {
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(otp.resend_after || 45);
  const [sent, setSent] = useState('');
  // staff / admin: skip the code on this browser for 30 days
  const [remember, setRemember] = useState(false);
  const boxes = useRef([]);
  const busyRef = useRef(false);

  useEffect(() => boxes.current[0]?.focus(), []);
  // resend countdown
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const byEmail = otp.channel === 'email';
  // WhatsApp reports a number without WhatsApp a few seconds after sending: watch for it
  useEffect(() => {
    if (byEmail) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const s = await accountApi.otpStatus(otp.ticket);
        if (stop) return;
        if (s.failed) return onBack(s.error, s.field === 'phone');
        if (s.expired) return onBack('This code has expired. Please try again.');
        if (s.delivered) return; // arrived: no need to keep asking
      } catch {
        /* offline for a moment: keep trying */
      }
      setTimeout(tick, 3000);
    };
    const first = setTimeout(tick, 2500);
    return () => {
      stop = true;
      clearTimeout(first);
    };
  }, [otp.ticket]); // eslint-disable-line react-hooks/exhaustive-deps

  async function check(code) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      if (otp.staff) onDone(await accountApi.staffOtp({ ticket: otp.ticket, code, remember }));
      else {
        const { account } = await accountApi.verifyOtp({ ticket: otp.ticket, code, orders: orders() });
        onDone(account);
      }
    } catch (err) {
      if (err.data?.expired) return onBack(err.message);
      setError(err.message);
      setDigits(['', '', '', '', '', '']);
      boxes.current[0]?.focus();
    }
    busyRef.current = false;
    setBusy(false);
  }

  function put(i, v) {
    const clean = v.replace(/\D/g, '');
    if (!clean && v) return;
    const d = [...digits];
    if (clean.length > 1) {
      // pasted or auto-filled: spread over the boxes
      clean
        .slice(0, 6 - i)
        .split('')
        .forEach((c, k) => (d[i + k] = c));
    } else d[i] = clean;
    setDigits(d);
    const nextEmpty = d.findIndex((c) => !c);
    if (nextEmpty === -1) {
      boxes.current[5]?.blur();
      check(d.join(''));
    } else if (clean) boxes.current[Math.min(i + clean.length, 5)]?.focus();
  }
  function key(i, e) {
    if (e.key === 'Backspace' && !digits[i] && i > 0) boxes.current[i - 1]?.focus();
    if (e.key === 'ArrowLeft' && i > 0) boxes.current[i - 1]?.focus();
    if (e.key === 'ArrowRight' && i < 5) boxes.current[i + 1]?.focus();
  }

  async function resend() {
    setError('');
    setSent('');
    try {
      const r = await (otp.staff ? accountApi.staffResend : accountApi.resendOtp)({
        ticket: otp.ticket,
      });
      setWait(r.resend_after || 45);
      setSent(byEmail ? 'New code sent to your email' : 'New code sent on WhatsApp');
    } catch (err) {
      if (err.data?.expired || err.data?.not_on_whatsapp)
        return onBack(err.message, err.data?.field === 'phone');
      setError(err.message);
    }
  }

  return (
    <div className="st-auth-pane st-otp">
      <span className={`st-otp-ico ${byEmail ? 'mail' : ''}`}>
        {byEmail ? <Mail /> : <MessageCircle />}
      </span>
      <h1>{byEmail ? 'Check your email' : 'Check your WhatsApp'}</h1>
      <p className="st-auth-sub">
        We sent a 6-digit code to <b>{otp.to || otp.phone}</b>. It works for {otp.minutes || 10}{' '}
        minutes.
        {byEmail && ' Not in your inbox? Look in Spam or Promotions.'}
      </p>
      {otp.staff && (
        <label className="st-otp-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Remember this browser for 30 days (only on your own device)
        </label>
      )}
      <div className={`st-otp-boxes ${error ? 'bad' : ''}`} role="group" aria-label="6-digit code">
        {digits.map((c, i) => (
          <input
            key={i}
            ref={(el) => (boxes.current[i] = el)}
            value={c}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={i === 0 ? 6 : 1}
            aria-label={`Digit ${i + 1}`}
            disabled={busy}
            onChange={(e) => put(i, e.target.value)}
            onKeyDown={(e) => key(i, e)}
            onFocus={(e) => e.target.select()}
            style={{ '--i': i }}
          />
        ))}
      </div>
      {busy && (
        <p className="st-note st-otp-wait">
          <span className="st-auth-spin dark" /> Checking…
        </p>
      )}
      {error && (
        <p className="st-error st-auth-error" role="alert">
          {error}
        </p>
      )}
      {sent && !error && (
        <p className="st-note ok">
          <Check /> {sent}
        </p>
      )}
      <p className="st-auth-switch">
        Didn't get it?{' '}
        {wait > 0 ? (
          <span className="st-otp-count">Send again in {wait}s</span>
        ) : (
          <button type="button" onClick={resend}>
            Send a new code
          </button>
        )}
      </p>
      <button type="button" className="st-btn outline wide" onClick={() => onBack('')}>
        <ArrowLeft /> Back
      </button>
    </div>
  );
}

/* ------------------------------ order tracking ------------------------------ */

export function OrderTracker({ o, compact }) {
  const at = (s) => o.events?.find((e) => e.status === s)?.created_at;
  const delivery = o.fulfilment === 'delivery';
  const order = ['new', 'paid', 'ready', 'completed'];
  const reached = o.status === 'cancelled' ? -1 : order.indexOf(o.status);
  const steps =
    o.status === 'cancelled'
      ? [
          { k: 'new', label: 'Order placed', done: true, time: at('new') || o.created_at },
          { k: 'cancelled', label: 'Cancelled', done: true, time: at('cancelled'), bad: true },
        ]
      : [
          { k: 'new', label: 'Order placed', time: at('new') || o.created_at },
          { k: 'paid', label: 'Payment confirmed', time: at('paid') },
          {
            k: 'ready',
            label: delivery ? 'On the way to you' : 'Ready for pickup',
            time: at('ready'),
          },
          { k: 'completed', label: delivery ? 'Delivered' : 'Collected', time: at('completed') },
        ].map((s, i) => ({ ...s, done: i <= reached, now: i === reached + 1 }));
  return (
    <ol className={`st-track ${compact ? 'compact' : ''}`}>
      {steps.map((s) => (
        <li key={s.k} className={`${s.done ? 'done' : ''} ${s.now ? 'now' : ''} ${s.bad ? 'bad' : ''}`}>
          <span className="st-track-dot">{s.bad ? <X /> : s.done ? <Check /> : null}</span>
          <span className="st-track-text">
            <b>{s.label}</b>
            {s.time ? <small>{dateOf(s.time)}</small> : s.now ? <small>Next step</small> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------- cancel / return / refund ------------------------- */

const KIND = {
  cancel: { label: 'Cancellation', icon: Ban },
  return: { label: 'Return', icon: Undo2 },
  refund: { label: 'Refund', icon: Wallet },
};
const REQ_STATUS = {
  pending: ['Waiting for our answer', 'warn'],
  approved: ['Approved', 'ok'],
  rejected: ['Declined', 'off'],
  completed: ['Done', 'done'],
};
const reqStatusLabel = (r) =>
  r.status === 'approved' && r.kind !== 'return'
    ? 'Approved, refund on its way'
    : r.status === 'approved'
      ? 'Approved, bring or send the product(s) back'
      : r.status === 'completed' && r.kind === 'cancel'
        ? 'Cancelled'
        : r.status === 'completed' && r.kind === 'return'
          ? 'Return received'
          : r.status === 'completed'
            ? 'Refund sent'
            : REQ_STATUS[r.status]?.[0] || r.status;

/** Requests history and the actions the order allows (the server applies the same rules). */
export function OrderManage({ o, money, token, onChange }) {
  const [form, setForm] = useState(null); // 'cancel' | 'return' | 'refund'
  const [reason, setReason] = useState('');
  const [qty, setQty] = useState({});
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const a = o.actions || {};

  const open = (k) => {
    setForm(k);
    setReason('');
    setQty({});
    setAmount(k === 'refund' ? String(a.refundable || '') : '');
    setError('');
    setDone('');
  };

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = { token, kind: form, reason };
      if (form === 'return')
        body.items = Object.entries(qty)
          .filter(([, n]) => n > 0)
          .map(([id, n]) => ({ id: Number(id), qty: n }));
      if (form === 'refund') body.amount = Number(amount);
      const after = await sendJSON(`/store/orders/${o.order_no}/requests`, body);
      onChange(after);
      setDone(
        form === 'cancel' && after.status === 'cancelled'
          ? 'Your order has been cancelled.'
          : 'Request sent. We will let you know our answer.',
      );
      setForm(null);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  const any = a.cancel || a.return || a.refund;
  return (
    <section className="st-co-card">
      <h2>Need help with this order?</h2>
      {o.requests?.length > 0 && (
        <ul className="st-reqs">
          {o.requests.map((r) => {
            const K = KIND[r.kind];
            return (
              <li key={r.id}>
                <span className={`st-reqs-ico ${REQ_STATUS[r.status]?.[1] || ''}`}>
                  <K.icon />
                </span>
                <div>
                  <b>
                    {K.label} request
                    {r.amount ? ` · ${money(r.amount)}` : ''}
                  </b>
                  <span className={`st-pill ${REQ_STATUS[r.status]?.[1] || ''}`}>
                    {reqStatusLabel(r)}
                  </span>
                  {r.items?.length > 0 && (
                    <small>{r.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}</small>
                  )}
                  <small>
                    Your reason: {r.reason} · {dateOf(r.created_at)}
                  </small>
                  {r.admin_note && (
                    <p className="st-reqs-note">
                      <b>From COCOCE:</b> {r.admin_note}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {done && (
        <p className="st-note ok" role="status">
          <Check />
          {done}
        </p>
      )}

      {!form && any && (
        <div className="st-req-actions">
          {a.cancel && (
            <button className="st-btn outline" onClick={() => open('cancel')}>
              <Ban />
              {a.cancel_now ? 'Cancel order' : 'Ask to cancel'}
            </button>
          )}
          {a.return && (
            <button className="st-btn outline" onClick={() => open('return')}>
              <Undo2 />
              Return products
            </button>
          )}
          {a.refund && (
            <button className="st-btn outline" onClick={() => open('refund')}>
              <Wallet />
              Request a refund
            </button>
          )}
        </div>
      )}
      {!form && !any && (
        <p className="st-co-hint">
          {o.status === 'cancelled'
            ? 'This order is cancelled.'
            : a.window_closed
              ? `Returns and refunds can be asked for within ${a.return_days} days of receiving an order. Contact us if you need help.`
              : 'Your request is being handled. We will update you here.'}
        </p>
      )}
      {!form && (o.status === 'new' || o.status === 'paid' || o.status === 'ready') && (
        <p className="st-co-hint">
          {a.cancel_now
            ? 'You can cancel straight away while the order is not paid.'
            : 'Once paid, a cancellation is checked by our team; if approved, we refund you.'}{' '}
          After delivery you can ask for a return or refund within {a.return_days || 14} days.
        </p>
      )}

      {form && (
        <form className="st-req-form" onSubmit={submit}>
          <h3>
            {form === 'cancel'
              ? a.cancel_now
                ? 'Cancel this order'
                : 'Ask to cancel this order'
              : form === 'return'
                ? 'Which products do you want to return?'
                : 'Request a refund'}
          </h3>
          {form === 'return' && (
            <ul className="st-req-items">
              {o.items.map((i) => (
                <li key={i.id}>
                  <span>{i.name}</span>
                  <select
                    aria-label={`How many ${i.name} to return`}
                    value={qty[i.id] || 0}
                    onChange={(e) => setQty((q) => ({ ...q, [i.id]: Number(e.target.value) }))}
                  >
                    {Array.from({ length: i.qty + 1 }, (_, n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Keep' : `Return ${n}`}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
          {form === 'refund' && (
            <label className="st-field">
              Amount (up to {money(a.refundable)})
              <span className="st-req-amount">
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  max={a.refundable}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                />
                <button type="button" className="st-btn outline" onClick={() => setAmount(String(a.refundable))}>
                  Full amount
                </button>
              </span>
            </label>
          )}
          <label className="st-field">
            Reason *
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                form === 'cancel'
                  ? 'e.g. I ordered the wrong model'
                  : form === 'return'
                    ? 'e.g. The screen arrived cracked'
                    : 'e.g. One item was missing'
              }
            />
          </label>
          {error && (
            <p className="st-error" role="alert">
              {error}
            </p>
          )}
          <div className="st-req-actions">
            <button className="st-btn primary" disabled={busy}>
              {busy
                ? 'Sending…'
                : form === 'cancel' && a.cancel_now
                  ? 'Cancel order'
                  : 'Send request'}
            </button>
            <button type="button" className="st-btn outline" onClick={() => setForm(null)}>
              Back
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ------------------------------ dashboard ------------------------------ */

const SECTIONS = [
  ['overview', 'Overview', LayoutDashboard, '/account'],
  ['orders', 'My orders', Package, '/account/orders'],
  ['wishlist', 'Wishlist', Heart, '/wishlist'],
  ['tracking', 'Order tracking', Truck, '/account/tracking'],
  ['payments', 'Payment history', Wallet, '/account/payments'],
  ['notifications', 'Notifications', Bell, '/account/notifications'],
  ['profile', 'My profile', UserRound, '/account/profile'],
];

export function AccountPage({ me, setMe, reloadMe, section, no, money, shop }) {
  useEffect(() => {
    if (me === null) replaceUrl(`/login?next=${encodeURIComponent(location.pathname)}`);
  }, [me]);
  useEffect(() => {
    // an order opened from an old /account/orders/WEB-… link: the order page has everything
    if (me && no) replaceUrl(`/order/${no}`);
  }, [me, no]);
  if (!me)
    return (
      <div className="st-wrap">
        <div className="st-state">Loading your account…</div>
      </div>
    );

  async function signOut() {
    await accountApi.logout().catch(() => {});
    setMe(null);
    navigate('/');
  }

  return (
    <div className="st-wrap st-acct">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <ChevronRight aria-hidden="true" />
        <span>My account</span>
      </nav>
      <div className="st-acct-grid">
        <aside className="st-acct-side">
          <div className="st-acct-me">
            {me.picture ? (
              <img src={me.picture} alt="" referrerPolicy="no-referrer" />
            ) : (
              <span className="st-acct-initial">{me.name[0]}</span>
            )}
            <span>
              <b>{me.name}</b>
              <small>{me.email}</small>
            </span>
          </div>
          <nav className="st-acct-nav" aria-label="My account">
            {SECTIONS.map(([k, label, Icon, to]) => (
              <Link key={k} to={to} className={section === k ? 'on' : ''} aria-current={section === k ? 'page' : undefined}>
                <Icon />
                <span>{label}</span>
                {k === 'notifications' && me.unread > 0 && <i>{me.unread}</i>}
              </Link>
            ))}
            <Link to="/contact">
              <LifeBuoy />
              <span>Customer support</span>
            </Link>
            <button onClick={signOut}>
              <LogOut />
              <span>Sign out</span>
            </button>
          </nav>
        </aside>
        <div className="st-acct-main">
          {section === 'overview' && <Overview me={me} money={money} />}
          {section === 'orders' && <Orders money={money} />}
          {section === 'tracking' && <Tracking />}
          {section === 'payments' && <Payments money={money} />}
          {section === 'notifications' && <Notifications reloadMe={reloadMe} />}
          {section === 'profile' && <Profile me={me} setMe={setMe} shop={shop} />}
        </div>
      </div>
    </div>
  );
}

function useLoad(fn) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    fn()
      .then((data) => setState({ data, error: '' }))
      .catch((e) => setState({ data: null, error: e.message }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
function Loading({ error }) {
  return <div className="st-acct-empty">{error || 'Loading…'}</div>;
}

// Saved products live on this device (Storefront.jsx keeps them under this key).
const wishCount = () => {
  try {
    return JSON.parse(localStorage.getItem('cococe-wishlist') || '[]').length;
  } catch {
    return 0;
  }
};

function Overview({ me, money }) {
  const { data, error } = useLoad(accountApi.orders);
  if (!data) return <Loading error={error} />;
  const active = data.filter((o) => ['new', 'paid', 'ready'].includes(o.status));
  return (
    <>
      <div className="st-acct-head">
        <h1>Muraho, {me.name.split(' ')[0]}</h1>
        <p>Here's what's happening with your orders.</p>
      </div>
      <div className="st-acct-kpis">
        <Link to="/account/orders">
          <Package />
          <b>{data.length}</b>
          <span>Orders</span>
        </Link>
        <Link to="/account/tracking">
          <Truck />
          <b>{active.length}</b>
          <span>In transit</span>
        </Link>
        <Link to="/wishlist">
          <Heart />
          <b>{wishCount()}</b>
          <span>Wishlist</span>
        </Link>
        <Link to="/account/notifications">
          <Bell />
          <b>{me.unread}</b>
          <span>New updates</span>
        </Link>
      </div>
      <h2 className="st-acct-h2">Recent orders</h2>
      <OrderList rows={data.slice(0, 4)} money={money} />
    </>
  );
}

function OrderList({ rows, money }) {
  if (!rows.length)
    return (
      <div className="st-acct-empty">
        <ShoppingBag />
        <p>No orders yet.</p>
        <Link to="/products" className="st-btn primary">
          Start shopping
        </Link>
      </div>
    );
  return (
    <ul className="st-acct-orders">
      {rows.map((o) => (
        <li key={o.order_no}>
          <Link to={`/order/${o.order_no}`}>
            <span className="st-acct-ord-main">
              <b>{o.order_no}</b>
              <small>
                {dateOf(o.created_at)} · {o.items.reduce((t, i) => t + i.qty, 0)} item(s) ·{' '}
                {o.fulfilment === 'delivery' ? 'Delivery' : 'Pick up'}
              </small>
              <small className="st-acct-ord-items">{o.items.map((i) => i.name).join(', ')}</small>
            </span>
            <span className="st-acct-ord-side">
              <b>{money(o.total)}</b>
              <span className={`st-pill ${tone(o.status)}`}>{statusText(o)}</span>
              {o.open_requests > 0 && <small>Request open</small>}
            </span>
            <ChevronRight className="st-acct-chev" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Orders({ money }) {
  const { data, error } = useLoad(accountApi.orders);
  const [filter, setFilter] = useState('');
  if (!data) return <Loading error={error} />;
  const shown = data.filter(
    (o) =>
      !filter ||
      (filter === 'active' ? ['new', 'paid', 'ready'].includes(o.status) : o.status === filter),
  );
  return (
    <>
      <div className="st-acct-head row">
        <h1>My orders</h1>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show">
          <option value="">All orders</option>
          <option value="active">In progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>
      <p className="st-acct-hint">Open an order to pay, track it, or ask to cancel, return or get a refund.</p>
      <OrderList rows={shown} money={money} />
      <MyDeposits money={money} />
    </>
  );
}

function Tracking() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    accountApi
      .orders()
      .then((list) =>
        Promise.all(
          list
            .filter((o) => ['new', 'paid', 'ready'].includes(o.status))
            .map((o) => getJSON(`/store/orders/${o.order_no}`)),
        ),
      )
      .then(setRows)
      .catch((e) => setError(e.message));
  }, []);
  if (!rows) return <Loading error={error} />;
  return (
    <>
      <div className="st-acct-head">
        <h1>Order tracking</h1>
        <p>Orders on their way to you.</p>
      </div>
      {rows.length === 0 && (
        <div className="st-acct-empty">
          <Truck />
          <p>No orders in progress right now.</p>
        </div>
      )}
      {rows.map((o) => (
        <div key={o.order_no} className="st-acct-card">
          <div className="st-acct-card-head">
            <span>
              <b>{o.order_no}</b>
              <small>
                {o.fulfilment === 'delivery' ? (
                  <>
                    <Truck /> Delivery to {o.address}
                  </>
                ) : (
                  <>
                    <Store /> Pick up in store
                  </>
                )}
              </small>
            </span>
            <Link to={`/order/${o.order_no}`} className="st-btn outline">
              Details
            </Link>
          </div>
          <OrderTracker o={o} compact />
        </div>
      ))}
    </>
  );
}

const PAY_STATUS = {
  waiting: ['Waiting for payment', 'warn'],
  checking: ['Being checked', 'warn'],
  confirmed: ['Confirmed', 'ok'],
  cancelled: ['Not paid (cancelled)', 'off'],
};
function Payments({ money }) {
  const { data, error } = useLoad(accountApi.payments);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="st-acct-head">
        <h1>Payment history</h1>
        <p>Every payment for your orders, and any refunds.</p>
      </div>
      {data.length === 0 && (
        <div className="st-acct-empty">
          <Wallet />
          <p>No payments yet.</p>
        </div>
      )}
      <ul className="st-acct-pays">
        {data.map((p) => (
          <li key={p.order_no}>
            <div>
              <Link to={`/order/${p.order_no}`}>
                <b>{p.order_no}</b>
              </Link>
              <small>
                {p.method}
                {p.ref ? ` · Ref ${p.ref}` : ''} · {dateOf(p.confirmed_at || p.created_at)}
              </small>
              {p.refunds.map((r, i) => (
                <small key={i} className="st-acct-refund">
                  <RotateCcw /> Refund {money(r.amount)}: {reqStatusLabel({ ...r, kind: r.kind })}
                  {r.note ? ` (${r.note})` : ''}
                </small>
              ))}
            </div>
            <div className="st-acct-pay-side">
              <b>{money(p.amount)}</b>
              <span className={`st-pill ${PAY_STATUS[p.status][1]}`}>{PAY_STATUS[p.status][0]}</span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const DS_TEXT = {
  pending: 'Payment being checked',
  open: 'Deposit received',
  ready: 'Ready for collection',
  collected: 'Collected',
  cancelled: 'Cancelled',
};
/** Orders with a deposit (DS-…) of the signed-in customer; each opens its deposit slip. */
function MyDeposits({ money }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    getJSON('/shop/deposits')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  if (!rows?.length) return null;
  return (
    <>
      <h2 className="st-acct-h2">Orders with a deposit</h2>
      <ul className="st-acct-orders">
        {rows.map((o) => (
          <li key={o.number}>
            <Link to={`/deposit/${o.number}?t=${o.token}`}>
              <span className="st-acct-ord-main">
                <b>{o.number}</b>
                <small>
                  {o.qty} × {o.product_name || o.description}
                </small>
              </span>
              <span className="st-acct-ord-side">
                <b>{money(o.balance)} to pay</b>
                <span className="st-pill">{DS_TEXT[o.status] || o.status}</span>
              </span>
              <ChevronRight className="st-acct-chev" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function Notifications({ reloadMe }) {
  const { data, error } = useLoad(accountApi.notifications);
  useEffect(() => {
    if (data?.some((n) => !n.read_at)) accountApi.markRead().then(reloadMe).catch(() => {});
  }, [data, reloadMe]);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="st-acct-head">
        <h1>Notifications</h1>
        <p>Updates about your orders and requests.</p>
      </div>
      {data.length === 0 && (
        <div className="st-acct-empty">
          <Bell />
          <p>No notifications yet.</p>
        </div>
      )}
      <ul className="st-acct-notes">
        {data.map((n) => (
          <li key={n.id} className={n.read_at ? '' : 'unread'}>
            <span className="st-acct-note-ico">
              <Bell />
            </span>
            <div>
              <b>{n.title}</b>
              {n.body && <p>{n.body}</p>}
              <small>
                <Clock /> {dateOf(n.created_at)}
                {n.order_no && (
                  <>
                    {' · '}
                    <Link to={`/${/^DS-/.test(n.order_no) ? 'deposit' : 'order'}/${n.order_no}`}>{n.order_no}</Link>
                  </>
                )}
              </small>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Profile({ me, setMe }) {
  const [f, setF] = useState({ name: me.name, phone: me.phone || '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setError('');
    try {
      const { account } = await accountApi.saveProfile(f);
      setMe(account);
      setMsg('Saved');
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return (
    <>
      <div className="st-acct-head">
        <h1>My profile</h1>
        <p>Used to fill in checkout and to contact you about your orders.</p>
      </div>
      <form className="st-acct-card st-acct-form" onSubmit={save}>
        <label className="st-field">
          Full name *
          <input
            required
            maxLength={120}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            autoComplete="name"
          />
        </label>
        <label className="st-field">
          Phone number
          <input
            type="tel"
            value={me.phone ? '+' + me.phone : f.phone}
            readOnly={Boolean(me.phone)}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
            autoComplete="tel"
            placeholder="e.g. 0788 000 000"
          />
        </label>
        {me.phone && (
          <p className="st-acct-hint">
            Your phone number is linked to your account. To change it, please contact us.
          </p>
        )}
        <label className="st-field">
          Email
          <input value={me.email} readOnly />
        </label>
        <p className="st-acct-hint">Your email is how you sign in, so it can't be changed here.</p>
        {error && (
          <p className="st-error" role="alert">
            {error}
          </p>
        )}
        <div className="st-req-actions">
          <button className="st-btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
          {msg && (
            <span className="st-note ok">
              <Check /> {msg}
            </span>
          )}
        </div>
      </form>
      <PasswordCard me={me} setMe={setMe} />
    </>
  );
}

function PasswordCard({ me, setMe }) {
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    setMsg('');
    setError('');
    if (f.password !== f.confirm) return setError('The two new passwords are not the same');
    setBusy(true);
    try {
      const { account } = await accountApi.changePassword({
        current: f.current,
        password: f.password,
      });
      setMe(account);
      setF({ current: '', password: '', confirm: '' });
      setMsg('Password changed. Other devices were signed out.');
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return (
    <form className="st-acct-card st-acct-form" onSubmit={save} style={{ marginTop: 16 }}>
      <h2 style={{ margin: 0, fontSize: 18 }}>Change password</h2>
      {me.has_password && (
        <label className="st-field">
          Current password
          <input
            required
            type="password"
            value={f.current}
            onChange={set('current')}
            autoComplete="current-password"
          />
        </label>
      )}
      <label className="st-field">
        New password
        <input
          required
          type="password"
          minLength={8}
          value={f.password}
          onChange={set('password')}
          autoComplete="new-password"
          placeholder="At least 8 characters"
        />
      </label>
      <label className="st-field">
        Confirm new password
        <input
          required
          type="password"
          value={f.confirm}
          onChange={set('confirm')}
          autoComplete="new-password"
        />
      </label>
      {error && (
        <p className="st-error" role="alert">
          {error}
        </p>
      )}
      <div className="st-req-actions">
        <button className="st-btn primary" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
        {msg && (
          <span className="st-note ok">
            <Check /> {msg}
          </span>
        )}
      </div>
    </form>
  );
}
