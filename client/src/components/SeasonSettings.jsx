import { useEffect, useState } from 'react';
import { Gift, Timer, Tag, PartyPopper, ExternalLink, Smartphone } from 'lucide-react';
import { api, useApp } from '../lib.js';
import '../holiday.css';

/**
 * Admin › Settings (and Storefront): the Christmas & New Year season on the online store.
 * The holiday sale is off until the admin switches it on here; sale prices are set per product on
 * Storefront (Listing › Holiday sale price) and only apply between the start and end dates.
 */
export default function SeasonSettings({ onSaved }) {
  const { toast } = useApp();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/season')
      .then(setS)
      .catch((e) => setError(e.message));
  }, []);

  async function save(patch) {
    const before = s;
    const next = { ...s, ...patch };
    setS(next);
    setBusy(true);
    setError('');
    try {
      const r = await api('/season', { method: 'PUT', body: patch });
      setS(r);
      onSaved?.(r);
      return r;
    } catch (e) {
      setS(before);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function toggle(key, on, msg) {
    const r = await save({ [key]: on });
    if (r) toast(msg);
  }

  if (!s) return <p className="hint">{error || 'Loading…'}</p>;
  const row = (key, Icon, title, text, msgOn, msgOff) => (
    <div className={`feature ${s[key] ? 'on' : ''}`}>
      <span className="ico stock">
        <Icon />
      </span>
      <div className="grow">
        <b>{title}</b>
        <p>{text}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(s[key])}
        aria-label={title}
        className={`switch-btn ${s[key] ? 'on' : ''}`}
        disabled={busy}
        onClick={() => toggle(key, !s[key], s[key] ? msgOff : msgOn)}
      >
        <span />
      </button>
    </div>
  );

  return (
    <div className="season-settings">
      <p className="hint" style={{ marginTop: 0 }}>
        {s.active ? (
          <>🎄 The season is running now ({s.start} to {s.end}).</>
        ) : (
          <>The season runs from {s.start} to {s.end}. Nothing shows on the store outside those dates.</>
        )}{' '}
        {s.sale_active
          ? 'Holiday sale prices are live on the store.'
          : s.sale
            ? 'The holiday sale starts on the first day of the season.'
            : 'The holiday sale is off: customers pay normal prices.'}
      </p>
      <div className="feature-grid">
        {row(
          'sale',
          Tag,
          'Holiday sale',
          'Products with a holiday sale price show it crossed out against the normal price, and customers pay the sale price. Set sale prices on Storefront › Listing.',
          'Holiday sale switched on',
          'Holiday sale switched off: normal prices again',
        )}
        {row(
          'banner',
          Gift,
          'Holiday banner',
          'A Christmas greeting until the 25th, then a New Year greeting, at the top of every store page. It stays on the page: customers can\'t close it.',
          'Holiday banner is on the store',
          'Holiday banner removed',
        )}
        {/* only once the holiday logo and icons are in client/public/holiday/ */}
        {s.hat_ready && row(
          'hat',
          Smartphone,
          'Santa hat on the logo',
          'The logo on the store and the dashboard, the browser tab icon and the installed app on phones and computers get a Santa hat. They go back to normal after the last day.',
          'Santa hat on the logo and the app icon',
          'Normal logo again',
        )}
        {row(
          'countdown',
          Timer,
          'New Year countdown',
          'Days, hours and minutes to the New Year, shown in the banner.',
          'Countdown on',
          'Countdown off',
        )}
      </div>

      <form
        className="season-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const d = Object.fromEntries(new FormData(e.currentTarget));
          if (await save(d)) toast('Holiday season saved');
        }}
      >
        <label>
          First day
          <input type="date" name="start" defaultValue={s.start} required />
        </label>
        <label>
          Last day
          <input type="date" name="end" defaultValue={s.end} required />
        </label>
        <label className="full">
          <span>
            <PartyPopper /> Banner title <small>(empty: “Merry Christmas”, then “Happy New Year”)</small>
          </span>
          <input name="title" defaultValue={s.title} maxLength={60} placeholder="Automatic" />
        </label>
        <label className="full">
          <span>
            Banner message <small>(empty: a greeting from the shop)</small>
          </span>
          <input name="message" defaultValue={s.message} maxLength={160} placeholder="Automatic" />
        </label>
        <div className="row end full">
          <a className="btn-link" href="/" target="_blank" rel="noreferrer">
            <ExternalLink />
            View store
          </a>
          <button className="primary" disabled={busy}>
            Save dates and text
          </button>
        </div>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
