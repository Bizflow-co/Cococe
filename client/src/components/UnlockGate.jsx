import { useState } from 'react';
import { CalendarDays, Eye, EyeOff, Lock, ShoppingCart } from 'lucide-react';
import { api } from '../lib.js';

/**
 * The dashboard and analytics show the company's money, so after signing in they open only when
 * the person types their sign-in password again, every time one of them is opened.
 */
export default function UnlockGate({ page, onUnlocked, onLeave, leaveLabel }) {
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!pw) return setError('Type your password');
    setBusy(true);
    setError('');
    try {
      await api('/auth/unlock', { method: 'POST', body: { password: pw } });
      onUnlocked();
    } catch (err) {
      setError(err.message);
      setPw('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="unlock-gate">
      <form className="card" onSubmit={submit}>
        <span className="unlock-ico">
          <Lock />
        </span>
        <h2>{page} is locked</h2>
        <p className="hint">
          Type the password you use to sign in to see {/personal/i.test(page) ? 'your personal money' : 'the business figures'}.
        </p>
        <label htmlFor="unlock-pw" className="unlock-label">
          Password
        </label>
        <div className="unlock-field">
          <input
            id="unlock-pw"
            type={show ? 'text' : 'password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="Your password"
            autoComplete="current-password"
            autoFocus
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'unlock-err' : undefined}
          />
          <button
            type="button"
            className="ghost"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Hide password' : 'Show password'}
          >
            {show ? <EyeOff /> : <Eye />}
          </button>
        </div>
        {error && (
          <p className="error" id="unlock-err" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Checking…' : `Open ${page}`}
        </button>
        {onLeave && (
          <button type="button" className="ghost" onClick={onLeave}>
            {/calendar/i.test(leaveLabel) ? <CalendarDays /> : <ShoppingCart />}
            {leaveLabel}
          </button>
        )}
      </form>
    </div>
  );
}
