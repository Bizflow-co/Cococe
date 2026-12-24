import { useEffect, useRef, useState } from 'react';
import {
  ShoppingCart,
  Receipt,
  Users,
  Repeat,
  ShieldCheck,
} from 'lucide-react';
import { api, todayStr, useApp } from '../lib.js';
import { ImageField } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';
import SeasonSettings from '../components/SeasonSettings.jsx';

const FEATURES = [
  {
    key: 'sales',
    icon: ShoppingCart,
    title: 'Sales & receipts',
    text: 'Sell from a till screen, take Cash / mobile money / card, print receipts. Unpaid balances go to Credits automatically.',
  },
  {
    key: 'expenses',
    icon: Receipt,
    title: 'Expenses',
    text: 'Rent, salaries, electricity and other costs, so the profit report shows your real (net) profit.',
  },
  {
    key: 'staff_sales',
    icon: Users,
    title: 'Staff sales report',
    needs: 'sales',
    text: 'See how much each staff member sold in any week, month or year (admin only).',
  },
  {
    key: 'tradeins',
    icon: Repeat,
    title: 'Trade-ins',
    needs: 'sales',
    text: 'Accept an old device as part payment. It is added to stock as a Used item.',
  },
];

/**
 * Replace all data with a backup file, e.g. when moving the shop to a new server.
 * The server checks the file, keeps the current data, swaps the backup in and restarts.
 */
function RestoreBackup() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  async function pick(file) {
    if (!file) return;
    const ok = await askConfirm(
      `Replace ALL current data with "${file.name}"?\n\n` +
        'Everything entered since that backup was made will be replaced. ' +
        'The current data is kept on the server as a copy, but you will no longer see it in the app.\n\n' +
        'After restoring, sign in with an account from the backup.',
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Restore failed (${res.status})`);
      toast(
        `Backup accepted: ${data.products} products, ${data.sales} sales, ${data.accounts} accounts. Restarting…`,
      );
      // The server restarts to swap the file in; reload once it answers again.
      const started = Date.now();
      const wait = async () => {
        await new Promise((r) => setTimeout(r, 3000));
        try {
          const r = await fetch('/api/auth/status');
          if (r.ok && Date.now() - started > 6000) return location.reload();
        } catch {}
        if (Date.now() - started < 180000) return wait();
        showAlert('The server has not come back yet. Refresh the page in a minute.');
      };
      wait();
    } catch (e) {
      showAlert(e.message);
      setBusy(false);
    }
  }
  return (
    <div style={{ marginTop: 18 }}>
      <h3 style={{ margin: '0 0 4px' }}>Restore backup</h3>
      <p className="hint" style={{ marginTop: 0 }}>
        Replaces <b>all</b> data with a backup file: a .db from “Download backup” or the .db.gz from a backup email. Use it after losing data or when moving
        the shop to a new server. The current data is kept on the server as a copy.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept=".db,.gz,application/octet-stream,application/gzip"
        hidden
        onChange={(e) => {
          pick(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? 'Restoring… the app will reload' : 'Choose backup file…'}
      </button>
    </div>
  );
}

/** The last automatic / manual backup: when, how big, and whether the email went out. */
function BackupState({ b }) {
  const last = b?.last;
  if (!last) return <p className="hint">⚠️ No backup made yet. The first one runs shortly.</p>;
  const when = new Date(last.at).toLocaleString('en-GB');
  if (last.error) return <p className="hint">❌ Last backup failed ({when}): {last.error}</p>;
  return (
    <p className="hint">
      {last.emailed ? '✅' : '⚠️'} Last backup: <b>{when}</b>, {last.size_text}
      {last.emailed ? <> · emailed to <b>{last.emailed}</b></> : last.email_error ? <> · {last.email_error}</> : null}
      {b.kept_on_server ? <> · {b.kept_on_server} kept on the server</> : null}
    </p>
  );
}

export default function Settings() {
  const { toast, setCurrency, reloadMe } = useApp();
  const [s, setS] = useState(null);
  const [features, setFeatures] = useState({});
  const [form, setForm] = useState({});

  const load = () =>
    api('/settings')
      .then((r) => {
        setS(r);
        setFeatures(r.features || {});
        setForm({
          notify_email: r.notify_email,
          backup_email: r.backup?.backup_email || '',
          reminder_days: r.reminder_days,
          notify_hour: r.notify_hour,
          auto_reminders: Boolean(r.auto_reminders),
          currency: r.currency,
          shop_name: r.shop_name,
          shop_phone: r.shop_phone,
          shop_address: r.shop_address,
          receipt_footer: r.receipt_footer,
          payment_methods: r.payment_methods,
          expense_categories: r.expense_categories,
          tax_rate: r.tax_rate,
          receipt_title: r.receipt_title,
          receipt_color: r.receipt_color,
          shop_tin: r.shop_tin,
          shop_email: r.shop_email,
          bank_accounts: r.bank_accounts,
          receipt_terms: r.receipt_terms,
          director_title: r.director_title,
          director_name: r.director_name,
          shop_logo: r.shop_logo,
          shop_stamp: r.shop_stamp,
          shop_signature: r.shop_signature,
          proforma_terms: r.proforma_terms,
          delivery_terms: r.delivery_terms,
          warranty_terms: r.warranty_terms,
          deposit_terms: r.deposit_terms,
          starting_cash_date: r.starting_cash_date,
          starting_cash_cash: r.starting_cash_cash,
          starting_cash_momo: r.starting_cash_momo,
          starting_cash_bk_transfer: r.starting_cash_bk_transfer,
          starting_cash_bpr_transfer: r.starting_cash_bpr_transfer,
        });
      })
      .catch((e) => toast(e.message));
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  async function toggle(key) {
    const next = { ...features, [key]: !features[key] };
    // Turning off Sales also turns off what depends on it
    if (key === 'sales' && !next.sales)
      for (const f of FEATURES) if (f.needs === 'sales') next[f.key] = false;
    try {
      const saved = await api('/features', { method: 'PUT', body: next });
      setFeatures(saved);
      await reloadMe();
      toast(
        `${FEATURES.find((f) => f.key === key).title} ${saved[key] ? 'turned on' : 'turned off'}`,
      );
    } catch (e) {
      toast(e.message);
    }
  }

  async function save(e) {
    e.preventDefault();
    try {
      await api('/settings', { method: 'PUT', body: form });
      setCurrency(form.currency);
      await reloadMe();
      toast('Settings saved');
      load();
    } catch (err) {
      showAlert(err.message);
    }
  }

  /** Staff / admin sign-in codes: saved straight away (the server first checks email works). */
  async function setStaffCodes(on) {
    if (
      on &&
      !(await askConfirm(
        'Turn on sign-in codes for staff and admins?\n\n' +
          'After the password, everyone gets a 6-digit code by email and must type it in. ' +
          'Make sure every staff member can open the email of their account first.',
      ))
    )
      return;
    try {
      await api('/settings', { method: 'PUT', body: { staff_codes: on } });
      toast(on ? 'Sign-in codes are on' : 'Sign-in codes are off');
      load();
    } catch (err) {
      showAlert(err.message);
    }
  }

  const [backingUp, setBackingUp] = useState(false);
  async function backupNow() {
    setBackingUp(true);
    try {
      const b = await api('/backup/run', { method: 'POST' });
      setS((x) => ({ ...x, backup: b }));
      toast(b.last?.emailed ? `Backup emailed to ${b.last.emailed}` : b.last?.email_error || 'Backup made');
    } catch (err) {
      showAlert(err.message);
    }
    setBackingUp(false);
  }

  async function sendNow() {
    try {
      const r = await api('/notify/send', { method: 'POST' });
      toast(r.sent ? 'Alert email sent' : r.reason);
    } catch (err) {
      showAlert('Could not send email: ' + err.message);
    }
  }

  if (!s) return <p className="hint">Loading…</p>;
  const onCount = FEATURES.filter((f) => features[f.key]).length;

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">
          <div>
            <h3>Shop features</h3>
            <span className="sub">
              Turn on what your shop needs. Features that are off are hidden from everyone.
            </span>
          </div>
          <span className="badge active">
            {onCount} of {FEATURES.length} on
          </span>
        </div>
        <div className="feature-grid">
          {FEATURES.map((f) => {
            const on = Boolean(features[f.key]);
            return (
              <div key={f.key} className={`feature ${on ? 'on' : ''}`}>
                <span className="ico stock">
                  <f.icon />
                </span>
                <div className="grow">
                  <b>{f.title}</b>
                  <p>{f.text}</p>
                  {f.needs && !features[f.needs] && (
                    <small className="needs">Turning this on also turns on Sales & receipts.</small>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={f.title}
                  className={`switch-btn ${on ? 'on' : ''}`}
                  onClick={() => toggle(f.key)}
                >
                  <span />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }} id="holiday-season">
        <div className="card-title">
          <div>
            <h3>🎄 Holiday season (online store)</h3>
            <span className="sub">
              Christmas &amp; New Year banner, countdown and the holiday sale. The sale stays
              off until you switch it on.
            </span>
          </div>
        </div>
        <SeasonSettings />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-title">
          <div>
            <h3>Sign-in security</h3>
            <p className="hint" style={{ margin: 0 }}>
              With sign-in codes on, staff and admins type a 6-digit code from their email after
              the password. Someone who learns a password still can't get in. A browser can be
              remembered for 30 days so the code isn't asked every time.
            </p>
          </div>
        </div>
        <p className="hint">
          {s.staff_codes ? (
            <>✅ <b>On.</b> Everyone signs in with password + emailed code.</>
          ) : !s.smtp_ready ? (
            <>⚠️ Email isn't set up on the server, so codes can't be sent.</>
          ) : (
            <>⚠️ <b>Off.</b> A password alone opens the dashboard.</>
          )}
        </p>
        <button
          type="button"
          className={s.staff_codes ? '' : 'primary'}
          disabled={!s.staff_codes && !s.smtp_ready}
          onClick={() => setStaffCodes(!s.staff_codes)}
        >
          <ShieldCheck />
          {s.staff_codes ? 'Turn sign-in codes off' : 'Turn sign-in codes on'}
        </button>
      </div>

      <form onSubmit={save} className="grid row-3">
        <div className="panel" style={{ maxWidth: 'none' }}>
          <h2>Shop details</h2>
          <p className="hint">Shown on receipts.</p>
          <label>
            Shop name <input value={form.shop_name || ''} onChange={set('shop_name')} />
          </label>
          <label>
            Phone <input value={form.shop_phone || ''} onChange={set('shop_phone')} />
          </label>
          <label>
            Address <input value={form.shop_address || ''} onChange={set('shop_address')} />
          </label>
          <label>
            Receipt message{' '}
            <input value={form.receipt_footer || ''} onChange={set('receipt_footer')} />
          </label>
          <label>
            Currency symbol
            <input
              maxLength={5}
              value={form.currency || ''}
              onChange={set('currency')}
              placeholder="e.g. TSh, KSh, $"
            />
          </label>
          <label>
            Tax rate on proforma invoices (%)
            <small className="help">
              Used on proformas only. Sales, receipts and online orders have no tax. You choose per
              proforma: added on top, included in prices, or no tax.
            </small>
            <input
              type="number"
              min="0"
              max="100"
              step="any"
              value={form.tax_rate ?? 18}
              onChange={set('tax_rate')}
            />
          </label>
        </div>

        <div className="panel invoice-settings" style={{ maxWidth: 'none', gridColumn: '1 / -1' }}>
          <h2>A4 invoice / receipt</h2>
          <p className="hint">
            These details are printed on every sales invoice. Leave a field empty to hide it.
          </p>
          <div className="grid2">
            <label>
              Shop logo{' '}
              <small className="help">PNG with a transparent background looks best.</small>
              <ImageField value={form.shop_logo} onChange={setVal('shop_logo')} max={400} png />
            </label>
            <label>
              Company stamp{' '}
              <small className="help">
                Printed next to the director's name. Use a PNG with a transparent background.
              </small>
              <ImageField value={form.shop_stamp} onChange={setVal('shop_stamp')} max={400} png />
            </label>
            <label>
              Signature{' '}
              <small className="help">
                Printed above the director's name on receipts, proformas and delivery notes. PNG
                with a transparent background.
              </small>
              <ImageField
                value={form.shop_signature}
                onChange={setVal('shop_signature')}
                max={500}
                png
              />
            </label>
            <label>
              TIN{' '}
              <input
                value={form.shop_tin || ''}
                onChange={set('shop_tin')}
                placeholder="e.g. 156891372"
              />
            </label>
            <label>
              Email{' '}
              <input type="email" value={form.shop_email || ''} onChange={set('shop_email')} />
            </label>
            <label>
              Invoice title <small className="help">Empty = “WARRANTY CERTIFICATE”.</small>
              <input value={form.receipt_title || ''} onChange={set('receipt_title')} />
            </label>
            <label>
              Invoice colour
              <input
                type="color"
                value={form.receipt_color || '#e10600'}
                onChange={set('receipt_color')}
                style={{ height: 42, padding: 4 }}
              />
            </label>
            <label>
              Bank accounts{' '}
              <small className="help">One per line, e.g. BANK ACCOUNT (BK) RWF: 100276634978</small>
              <textarea rows={3} value={form.bank_accounts || ''} onChange={set('bank_accounts')} />
            </label>
            <label>
              Terms &amp; conditions{' '}
              <small className="help">One term per line. They are numbered automatically.</small>
              <textarea rows={6} value={form.receipt_terms || ''} onChange={set('receipt_terms')} />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              Default proforma conditions
              <small className="help">
                Filled in on every new proforma invoice (you can still change them per proforma).
                One per line.
              </small>
              <textarea
                rows={5}
                value={form.proforma_terms || ''}
                onChange={set('proforma_terms')}
              />
            </label>
            <label>
              Delivery note terms
              <small className="help">Printed on every new delivery note. One per line.</small>
              <textarea
                rows={6}
                value={form.delivery_terms || ''}
                onChange={set('delivery_terms')}
              />
            </label>
            <label>
              Warranty certificate terms
              <small className="help">Printed on warranty certificates. One per line.</small>
              <textarea
                rows={6}
                value={form.warranty_terms || ''}
                onChange={set('warranty_terms')}
              />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              Deposit slip terms
              <small className="help">
                One per line as "Label: details". {'{balance}'} and {'{due}'} are filled in from the
                order.
              </small>
              <textarea
                rows={7}
                value={form.deposit_terms || ''}
                onChange={set('deposit_terms')}
              />
            </label>
            <label>
              Signatory title{' '}
              <input
                value={form.director_title || ''}
                onChange={set('director_title')}
                placeholder="MANAGING DIRECTOR"
              />
            </label>
            <label>
              Signatory name{' '}
              <input value={form.director_name || ''} onChange={set('director_name')} />
            </label>
          </div>
        </div>

        <div className="panel" style={{ maxWidth: 'none' }}>
          <h2>Starting cash (cash book)</h2>
          <p className="hint">
            The money the business had on the start date, in each account. The cash book starts from it: opening =
            the day before's closing, closing = opening + money in − money out.
          </p>
          {[
            ['cash', 'Cash'],
            ['momo', 'MOMO CODE'],
            ['bk_transfer', 'BK Transfer'],
            ['bpr_transfer', 'BPR Transfer'],
          ].map(([id, label]) => (
            <label key={id}>
              {label}
              <input
                type="number"
                step="any"
                value={form['starting_cash_' + id] ?? ''}
                onChange={set('starting_cash_' + id)}
                placeholder="0"
              />
            </label>
          ))}
          <label>
            Counting from (date)
            <small className="help">
              The day this cash was in hand. Sales and expenses before it are left out of the
              cash book. Leave empty to count everything from the first record.
            </small>
            <input
              type="date"
              value={form.starting_cash_date || ''}
              onChange={set('starting_cash_date')}
              max={todayStr()}
            />
          </label>
        </div>

        <div className="panel" style={{ maxWidth: 'none' }}>
          <h2>Lists</h2>
          <p className="hint">Separate items with commas.</p>
          <label>
            Payment methods
            <textarea
              rows={3}
              value={form.payment_methods || ''}
              onChange={set('payment_methods')}
            />
          </label>
          <label>
            Expense categories
            <textarea
              rows={3}
              value={form.expense_categories || ''}
              onChange={set('expense_categories')}
            />
          </label>
        </div>

        <div className="panel" style={{ maxWidth: 'none' }}>
          <h2>Email notifications</h2>
          <p className="hint">
            {!s.smtp_ready ? (
              <>
                ⚠️ Email server is not set up. Fill in <code>.env</code> and restart the server.
              </>
            ) : !s.email_ready ? (
              '⚠️ Enter the email address alerts should go to.'
            ) : (
              `✅ Email alerts are on. Last daily summary: ${s.last_digest_date || 'never'}.`
            )}
          </p>
          <label>
            Send alerts to{' '}
            <input type="email" value={form.notify_email || ''} onChange={set('notify_email')} />
          </label>
          <label>
            Remind this many days before a due date
            <input
              type="number"
              min="0"
              max="60"
              value={form.reminder_days ?? ''}
              onChange={set('reminder_days')}
            />
          </label>
          <label>
            Send the daily email after (hour 0–23)
            <input
              type="number"
              min="0"
              max="23"
              value={form.notify_hour ?? ''}
              onChange={set('notify_hour')}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(form.auto_reminders)}
              onChange={(e) => setVal('auto_reminders')(e.target.checked)}
            />
            <span>
              Email reminders to customers automatically
              <small className="help">
                Each morning, customers with an email whose credit or order balance is due get a
                polite reminder (at most once every 3 days). WhatsApp reminders are on the
                Reminders page.
              </small>
            </span>
          </label>
          <p className="hint">
            The daily email also has yesterday's income, profit or loss, the cash count, progress
            towards the monthly targets, and what to restock.
          </p>
          <button type="button" onClick={sendNow}>
            Send the daily email now
          </button>
        </div>

        <div className="panel" style={{ maxWidth: 'none' }}>
          <h2>Backup</h2>
          <p className="hint">
            Every day the app makes a full copy of your data (stock, sales, money, customers,
            staff), keeps it on the server for {s.backup?.keep_days || 14} days and emails it, so a
            copy is also kept off the server. Keep those emails.
          </p>
          <BackupState b={s.backup} />
          <label>
            Email the daily backup to
            <input
              type="email"
              value={form.backup_email || ''}
              onChange={set('backup_email')}
              placeholder={s.notify_email || 'owner@example.com'}
            />
            <small className="help">Empty: the alerts address above. Save settings after changing it.</small>
          </label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button type="button" onClick={backupNow} disabled={backingUp}>
              {backingUp ? 'Backing up…' : 'Back up & email now'}
            </button>
            <a href="/api/backup" download>
              <button type="button">Download backup</button>
            </a>
          </div>
          <RestoreBackup />
        </div>

        <div style={{ gridColumn: '1 / -1' }}>
          <button className="primary">Save settings</button>
        </div>
      </form>
      <DepositTerms />
    </>
  );
}

/** Settings → Deposit slip terms: one per line, "Label: details"; {balance} and {due} are filled in. */
function DepositTerms() {
  const { toast } = useApp();
  const [t, setT] = useState(null);
  const [def, setDef] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/deposits/terms')
      .then((r) => {
        setT(r.terms);
        setDef(r.default);
      })
      .catch(() => setT(false));
  }, []);
  if (t === false || t === null) return null;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api('/deposits/terms', { method: 'PUT', body: { terms: t } });
      setT(r.terms);
      toast('Deposit slip terms saved');
    } catch (err) {
      showAlert(err.message);
    }
    setBusy(false);
  }
  return (
    <form className="panel" style={{ maxWidth: 'none', marginTop: 16 }} onSubmit={save}>
      <h2 id="deposit-terms">Deposit slip terms</h2>
      <p className="hint">
        Printed on every deposit slip (Orders). One term per line, written as
        "Label: details". <code>{'{balance}'}</code> and <code>{'{due}'}</code> are replaced with the
        order's balance and due date.
      </p>
      <textarea rows={8} value={t} onChange={(e) => setT(e.target.value)} style={{ width: '100%' }} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save terms'}
        </button>
        <button type="button" onClick={() => setT(def)}>
          Back to the default terms
        </button>
      </div>
    </form>
  );
}
