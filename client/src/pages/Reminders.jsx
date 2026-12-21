import { useCallback, useEffect, useState } from 'react';
import { Check, Mail, MessageCircle, Phone, Wallet, ClipboardCheck, HeartHandshake } from 'lucide-react';
import { api, useApp } from '../lib.js';

/*
 * The people to contact today, each with the message already written:
 * credits due or overdue, orders with a deposit whose balance is due, and after-sale follow-ups.
 * WhatsApp opens with the text ready (the staff member presses send); email goes from the app.
 */

const TABS = [
  { id: 'credits', label: 'Money owed', icon: Wallet },
  { id: 'deposits', label: 'Deposit orders', icon: ClipboardCheck },
  { id: 'followups', label: 'Follow-ups', icon: HeartHandshake },
];

function when(r) {
  if (r.kind === 'followup') return { text: `Bought ${r.bought_on}`, tone: 'info' };
  if (r.days_left < 0) return { text: `${-r.days_left} day(s) overdue`, tone: 'bad' };
  if (r.days_left === 0) return { text: 'Due today', tone: 'warn' };
  return { text: `Due in ${r.days_left} day(s)`, tone: 'ok' };
}

function lastText(l) {
  if (!l) return 'Not reminded yet';
  const how = { whatsapp: 'WhatsApp', email: 'email', 'auto-email': 'automatic email', done: 'marked done' }[l.channel] || l.channel;
  return `Last: ${how}, ${l.sent_at.slice(0, 16).replace('T', ' ')}${l.user_name ? ` by ${l.user_name}` : ''}`;
}

function ReminderCard({ r, money, onSent }) {
  const { toast } = useApp();
  const [msg, setMsg] = useState(r.message);
  const [busy, setBusy] = useState('');
  const w = when(r);

  async function log(channel) {
    const res = await api('/reminders/log', { method: 'POST', body: { kind: r.kind, ref: r.ref, channel } });
    onSent(r, res.last);
  }

  function whatsapp() {
    window.open(`https://wa.me/${r.whatsapp}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    log('whatsapp').catch((e) => toast(e.message));
  }

  async function email() {
    setBusy('email');
    try {
      const res = await api('/reminders/email', {
        method: 'POST',
        body: { kind: r.kind, ref: r.ref, message: msg },
      });
      toast(`Email sent to ${r.name}`);
      onSent(r, res.last);
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <article className={`card rem-card tone-${w.tone}`}>
      <header>
        <div>
          <h3>{r.name}</h3>
          <p className="rem-what">{r.what}</p>
        </div>
        <div className="rem-amount">
          {r.balance != null && <b>{money(r.balance)}</b>}
          <span className={`rem-pill ${w.tone}`}>{w.text}</span>
        </div>
      </header>
      <label className="rem-msg">
        <span>Message</span>
        <textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={4} />
      </label>
      <footer>
        <small className="rem-last">{lastText(r.last)}</small>
        <div className="rem-actions">
          {r.phone && (
            <a className="button ghost" href={`tel:${r.phone}`} aria-label={`Call ${r.name}`}>
              <Phone />
            </a>
          )}
          {r.email && (
            <button type="button" onClick={email} disabled={busy === 'email'}>
              <Mail />
              {busy === 'email' ? 'Sending…' : 'Email'}
            </button>
          )}
          {r.kind === 'followup' && (
            <button type="button" onClick={() => log('done').catch((e) => toast(e.message))}>
              <Check />
              Done
            </button>
          )}
          {r.whatsapp ? (
            <button type="button" className="primary rem-wa" onClick={whatsapp}>
              <MessageCircle />
              WhatsApp
            </button>
          ) : (
            <span className="hint">No valid phone number</span>
          )}
        </div>
      </footer>
    </article>
  );
}

export default function Reminders() {
  const { money, toast, me } = useApp();
  const [d, setD] = useState(null);
  const [tab, setTab] = useState(null);

  const load = useCallback(
    () =>
      api('/reminders')
        .then((r) => {
          setD(r);
          setTab((t) => t || TABS.find((x) => r[x.id])?.id);
        })
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!d) return <p className="hint">Loading…</p>;
  const tabs = TABS.filter((t) => d[t.id]);
  const list = d[tab] || [];
  // reminded today: move down the list, so the ones still to do stay on top
  const todayKey = new Date().toLocaleDateString('en-CA');
  const doneToday = (r) => r.last && r.last.sent_at.slice(0, 10) === todayKey;
  const sorted = [...list].sort((a, b) => doneToday(a) - doneToday(b));
  const onSent = (r, last) =>
    setD((x) => ({
      ...x,
      [tab]:
        r.kind === 'followup' && last?.channel === 'done'
          ? x[tab].filter((y) => y.ref !== r.ref)
          : x[tab].map((y) => (y.ref === r.ref ? { ...y, last } : y)),
    }));

  return (
    <div className="reminders">
      <div className="rem-head">
        <div className="segmented" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'on' : ''}
              onClick={() => setTab(t.id)}
            >
              <t.icon />
              {t.label}
              <span className="count">{d[t.id].length}</span>
            </button>
          ))}
        </div>
        <p className="hint">
          {tab === 'followups'
            ? 'Customers who bought about 6 months ago. A short message brings them back for servicing, accessories and their next device.'
            : `Due within ${d.reminderDays} day(s), or overdue. ${
                d.auto
                  ? 'Customers with an email are also reminded automatically each morning.'
                  : me?.role === 'admin'
                    ? 'Tip: Settings › Email alerts can email these customers automatically each morning.'
                    : ''
              }`}
        </p>
      </div>
      {sorted.length === 0 ? (
        <div className="card rem-empty">
          <Check />
          <p>{tab === 'followups' ? 'No follow-ups to do today.' : 'Nobody to remind today.'}</p>
        </div>
      ) : (
        <div className="rem-grid">
          {sorted.map((r) => (
            <ReminderCard key={r.kind + r.ref} r={r} money={money} onSent={onSent} />
          ))}
        </div>
      )}
    </div>
  );
}
