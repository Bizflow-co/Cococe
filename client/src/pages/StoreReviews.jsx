import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { getJSON, sendJSON } from '../storeLib.jsx';

/** Five stars, filled up to `value` (read only). */
export function Stars({ value, size = 16, label }) {
  const rounded = Math.round(value * 2) / 2;
  return (
    <span className="st-stars" role="img" aria-label={label || `${value} out of 5 stars`} style={{ '--s': `${size}px` }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} aria-hidden="true" className={n <= rounded ? 'on' : n - 0.5 === rounded ? 'half' : ''} />
      ))}
    </span>
  );
}

function StarPicker({ value, onChange }) {
  const [hover, setHover] = useState(0);
  const labels = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
  const shown = hover || value;
  return (
    <div className="st-starpick" role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}: ${labels[n]}`}
          className={n <= shown ? 'on' : ''}
          onMouseEnter={() => setHover(n)}
          onClick={() => onChange(n)}
        >
          <Star aria-hidden="true" />
        </button>
      ))}
      <span className="st-starpick-label" aria-live="polite">
        {labels[shown] || 'Tap a star'}
      </span>
    </div>
  );
}

/** The Reviews tab of a product page: average, approved reviews, and the form to leave one. */
export default function StoreReviews({ productId, onSummary }) {
  const [d, setD] = useState(null);
  const [form, setForm] = useState({ name: '', rating: 0, comment: '' });
  const [state, setState] = useState({ busy: false, error: '', done: '' });

  useEffect(() => {
    let live = true;
    getJSON(`/store/products/${productId}/reviews`)
      .then((r) => {
        if (!live) return;
        setD(r);
        onSummary?.(r);
      })
      .catch(() => live && setD({ count: 0, avg: 0, reviews: [] }));
    return () => {
      live = false;
    };
  }, [productId, onSummary]);

  async function submit(e) {
    e.preventDefault();
    if (!form.rating) return setState({ busy: false, error: 'Choose 1 to 5 stars', done: '' });
    setState({ busy: true, error: '', done: '' });
    try {
      const r = await sendJSON(`/store/products/${productId}/reviews`, form);
      setState({ busy: false, error: '', done: r.message });
      setForm({ name: '', rating: 0, comment: '' });
    } catch (err) {
      setState({ busy: false, error: err.message, done: '' });
    }
  }

  if (!d) return <p className="st-muted">Loading reviews…</p>;
  const counts = [5, 4, 3, 2, 1].map((n) => d.reviews.filter((r) => r.rating === n).length);

  return (
    <div className="st-reviews">
      <div className="st-rev-summary">
        <div className="st-rev-avg">
          <b>{d.count ? d.avg.toFixed(1) : '–'}</b>
          <Stars value={d.avg} size={18} />
          <small>
            {d.count} review{d.count === 1 ? '' : 's'}
          </small>
        </div>
        {d.count > 0 && (
          <ul className="st-rev-bars" aria-label="Ratings breakdown">
            {[5, 4, 3, 2, 1].map((n, i) => (
              <li key={n}>
                <span>{n}★</span>
                <i>
                  <em style={{ width: `${d.reviews.length ? (counts[i] / d.reviews.length) * 100 : 0}%` }} />
                </i>
                <small>{counts[i]}</small>
              </li>
            ))}
          </ul>
        )}
      </div>

      {d.reviews.length > 0 ? (
        <ul className="st-rev-list">
          {d.reviews.map((r) => (
            <li key={r.id}>
              <div className="st-rev-head">
                <span className="st-rev-avatar" aria-hidden="true">
                  {r.name.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <b>{r.name}</b>
                  <small>{r.created_at.slice(0, 10)}</small>
                </div>
                <Stars value={r.rating} size={14} />
              </div>
              {r.comment && <p>{r.comment}</p>}
              {r.reply && (
                <p className="st-rev-reply">
                  <b>Reply from the shop:</b> {r.reply}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="st-muted">No reviews yet. Bought this product? Be the first to review it.</p>
      )}

      <form className="st-rev-form" onSubmit={submit}>
        <h3>Write a review</h3>
        <StarPicker value={form.rating} onChange={(rating) => setForm((f) => ({ ...f, rating }))} />
        <label>
          <span>Your name</span>
          <input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            maxLength={60}
            required
            autoComplete="name"
          />
        </label>
        <label>
          <span>Your review (optional)</span>
          <textarea
            value={form.comment}
            onChange={(e) => setForm((f) => ({ ...f, comment: e.target.value }))}
            maxLength={1000}
            rows={4}
            placeholder="What did you like? How is it working?"
          />
        </label>
        {state.error && (
          <p className="st-form-error" role="alert">
            {state.error}
          </p>
        )}
        {state.done && (
          <p className="st-form-ok" role="status">
            {state.done}
          </p>
        )}
        <button className="st-btn primary" disabled={state.busy}>
          {state.busy ? 'Sending…' : 'Send review'}
        </button>
      </form>
    </div>
  );
}
