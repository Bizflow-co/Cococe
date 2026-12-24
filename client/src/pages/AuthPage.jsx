import { LOGO } from '../brand.js';
import { POWERED_BY } from '../poweredBy.js';
import { useEffect, useState } from 'react';
import {
  ShieldCheck,
  UserRound,
  Package,
  HandCoins,
  BarChart3,
  Users,
  BellRing,
  Lock,
} from 'lucide-react';
import { api } from '../lib.js';

const ART = {
  staff: {
    title: 'Run your shop floor with confidence.',
    text: 'Record stock coming in and going out, track who owes what, and keep everything up to date as you work.',
    points: [
      [Package, 'Update stock in seconds'],
      [HandCoins, 'Record loan and credit payments'],
      [BellRing, 'See what needs attention'],
    ],
  },
  admin: {
    title: 'Full control of your business.',
    text: 'Manage stock, loans and credits, approve staff, control what each person can see, and get reports.',
    points: [
      [Users, 'Approve staff and set access'],
      [BarChart3, 'Weekly, monthly and annual reports'],
      [Lock, 'Activity log of every change'],
    ],
  },
};

export default function AuthPage({ onLoggedIn, notice, initialMode = 'login' }) {
  const [portal, setPortal] = useState('staff'); // staff | admin
  const [mode, setMode] = useState(initialMode); // login | signup | pending | setup
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/auth/status')
      .then((s) => {
        if (s.firstUser) {
          setPortal('admin');
          setMode('setup');
        }
      })
      .catch(() => {});
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const choosePortal = (p) => {
    setPortal(p);
    setMode('login');
    setError('');
  };
  const switchTo = (m) => {
    setMode(m);
    setError('');
  };

  async function submit(e) {
    e.preventDefault();
    setError('');
    const creating = mode === 'signup' || mode === 'setup';
    if (creating && form.password !== form.confirm) return setError('Passwords do not match');
    setBusy(true);
    try {
      if (mode === 'login') {
        const login = (p) =>
          api('/auth/login', {
            method: 'POST',
            body: { email: form.email, password: form.password, portal: p },
          });
        try {
          await login(portal);
        } catch (err) {
          // Right password, wrong tab (e.g. admin on "Staff login"): switch tab and sign in instead of blocking.
          if (!/use the (Admin|Staff) login/i.test(err.message)) throw err;
          const other = portal === 'admin' ? 'staff' : 'admin';
          setPortal(other);
          await login(other);
        }
        return onLoggedIn();
      }
      const r = await api('/auth/signup', { method: 'POST', body: form });
      if (r.status === 'active') return onLoggedIn();
      setMessage(r.message);
      setForm({ name: '', email: form.email, password: '', confirm: '' });
      setMode('pending');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const art = ART[portal];
  const isAdmin = portal === 'admin';
  const PortalIcon = isAdmin ? ShieldCheck : UserRound;
  const heading = {
    setup: [
      'Set up the owner account',
      'This first account becomes the Admin. You can add staff after signing in.',
    ],
    login: isAdmin
      ? ['Admin sign in', 'For owners and managers with full access.']
      : ['Staff sign in', 'Sign in with the account your admin approved.'],
    signup: [
      'Request staff access',
      'Create your account. An admin will approve it and choose what you can access.',
    ],
    pending: ['Request sent', ''],
  }[mode];

  return (
    <div className="auth">
      <section className={`auth-art ${isAdmin ? 'admin' : ''}`}>
        <div className="brand mx-brand">
          <img src={LOGO} alt="COCOCE LTD" />
        </div>
        <div>
          <h2>{art.title}</h2>
          <p>{art.text}</p>
          <ul>
            {art.points.map(([Icon, t]) => (
              <li key={t}>
                <span>
                  <Icon />
                </span>
                {t}
              </li>
            ))}
          </ul>
        </div>
        <small style={{ opacity: 0.6 }}>Stock · Loans · Credits · Reports</small>
        <div className="glass" />
      </section>

      <section className="auth-side">
        <div className={`auth-card ${isAdmin ? 'admin' : ''}`}>
          {mode !== 'setup' && (
            <div className="portal-switch" role="tablist">
              <button
                className={`staff ${!isAdmin ? 'on' : ''}`}
                onClick={() => choosePortal('staff')}
                role="tab"
                aria-selected={!isAdmin}
              >
                Staff login
              </button>
              <button
                className={`admin ${isAdmin ? 'on' : ''}`}
                onClick={() => choosePortal('admin')}
                role="tab"
                aria-selected={isAdmin}
              >
                Admin login
              </button>
            </div>
          )}

          <div className={`portal-badge ${portal}`}>
            <PortalIcon />
          </div>
          <h1>{heading[0]}</h1>
          {heading[1] && <p className="hint">{heading[1]}</p>}
          {notice && mode === 'login' && <div className="notice">{notice}</div>}

          {mode === 'pending' ? (
            <div className="notice">
              {message}
              <br />
              <br />
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  switchTo('login');
                }}
              >
                Back to sign in
              </a>
            </div>
          ) : (
            <form onSubmit={submit}>
              {mode === 'setup' && (
                <div className="setup-note">
                  No accounts exist yet. You are creating the <b>owner (admin)</b> account.
                </div>
              )}
              {(mode === 'signup' || mode === 'setup') && (
                <label>
                  Full name{' '}
                  <input value={form.name} onChange={set('name')} required autoComplete="name" />
                </label>
              )}
              <label>
                Email{' '}
                <input
                  type="email"
                  value={form.email}
                  onChange={set('email')}
                  required
                  autoComplete="username"
                />
              </label>
              <label>
                Password {mode !== 'login' && <small>(at least 8 characters)</small>}
                <input
                  type="password"
                  value={form.password}
                  onChange={set('password')}
                  required
                  minLength={mode === 'login' ? undefined : 8}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
              </label>
              {mode !== 'login' && (
                <label>
                  Confirm password
                  <input
                    type="password"
                    value={form.confirm}
                    onChange={set('confirm')}
                    required
                    minLength={8}
                    autoComplete="new-password"
                  />
                </label>
              )}
              <p className="error">{error}</p>
              <button className="primary wide" disabled={busy}>
                {busy
                  ? 'Please wait…'
                  : mode === 'login'
                    ? isAdmin
                      ? 'Sign in as admin'
                      : 'Sign in'
                    : mode === 'setup'
                      ? 'Create owner account'
                      : 'Request access'}
              </button>

              {isAdmin && mode === 'login' && (
                <p className="switch">Admin accounts are created by the owner on the Staff page.</p>
              )}
            </form>
          )}
          <p className="switch">
            <a href="/">← Back to the online store</a>
          </p>
          <p className="powered-by">{POWERED_BY}</p>
        </div>
      </section>
    </div>
  );
}
