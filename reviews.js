import { db, logActivity } from './db.js';
import { wrap } from './util.js';
import { perm, hitLimit, limitWait } from './auth.js';
import { notifyAdmin } from './notifier.js';

/*
 * Product reviews on the online store. Anyone can leave stars and a comment on a product; it shows
 * only after the shop approves it (Storefront › Reviews), so spam and abuse never appear.
 */

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

function summary(stockId) {
  const r = db
    .prepare(
      "SELECT COUNT(*) AS count, AVG(rating) AS avg FROM product_reviews WHERE stock_id = ? AND status = 'approved'",
    )
    .get(stockId);
  return { count: r.count, avg: r.count ? Math.round(r.avg * 10) / 10 : 0 };
}

/** Average stars of every product with approved reviews: { stock_id: { avg, count } }. */
export function ratingMap() {
  return Object.fromEntries(
    db
      .prepare(
        "SELECT stock_id, COUNT(*) AS count, AVG(rating) AS avg FROM product_reviews WHERE status = 'approved' GROUP BY stock_id",
      )
      .all()
      .map((r) => [r.stock_id, { count: r.count, avg: Math.round(r.avg * 10) / 10 }]),
  );
}

/** Public (online store): read and leave reviews. Register before the staff login wall. */
export function registerReviewStoreRoutes(app) {
  app.get('/api/store/products/:id/reviews', (req, res) => {
    const id = Number(req.params.id);
    res.json({
      ...summary(id),
      reviews: db
        .prepare(
          "SELECT id, name, rating, comment, reply, created_at FROM product_reviews WHERE stock_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 50",
        )
        .all(id),
    });
  });

  app.post(
    '/api/store/products/:id/reviews',
    wrap((req, res) => {
      const id = Number(req.params.id);
      const item = db.prepare('SELECT id, name FROM stock WHERE id = ? AND on_store = 1 AND length(image) > 0').get(id);
      if (!item) return res.status(404).json({ error: 'This product is no longer available' });
      const key = `review:${req.ip}`;
      if (limitWait(key))
        return res.status(429).json({ error: 'Thank you! You have sent several reviews already. Try again later.' });
      const name = clean(req.body?.name || req.customer?.name, 60);
      const rating = Number(req.body?.rating);
      const comment = clean(req.body?.comment, 1000);
      if (!name) throw new Error('Please enter your name');
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Choose 1 to 5 stars');
      hitLimit(key, 5, 3600000, 3600000); // 5 reviews an hour per connection
      db.prepare(
        'INSERT INTO product_reviews (stock_id, name, rating, comment, account_id) VALUES (?, ?, ?, ?, ?)',
      ).run(id, name, rating, comment || null, req.customer?.id || null);
      notifyAdmin(`New ${rating}-star review on ${item.name}`, [
        `${name} left ${rating} star(s) on ${item.name}.`,
        comment ? `"${comment}"` : '(no comment)',
        'Approve it in the admin: Storefront › Reviews.',
      ]);
      res.status(201).json({ ok: true, message: 'Thank you! Your review will show once the shop checks it.' });
    }),
  );
}

/** Staff: read, approve, hide, reply to and delete reviews. */
export function registerReviewAdminRoutes(app) {
  app.get('/api/reviews', perm('storefront', 'view'), (req, res) => {
    const status = ['pending', 'approved', 'hidden'].includes(req.query.status) ? req.query.status : null;
    res.json({
      counts: Object.fromEntries(
        db
          .prepare('SELECT status, COUNT(*) AS n FROM product_reviews GROUP BY status')
          .all()
          .map((r) => [r.status, r.n]),
      ),
      reviews: db
        .prepare(
          `SELECT r.*, s.name AS product FROM product_reviews r LEFT JOIN stock s ON s.id = r.stock_id
           ${status ? 'WHERE r.status = ?' : ''} ORDER BY r.id DESC LIMIT 300`,
        )
        .all(...(status ? [status] : [])),
    });
  });

  app.put(
    '/api/reviews/:id',
    perm('storefront', 'edit'),
    wrap((req, res) => {
      const r = db.prepare('SELECT * FROM product_reviews WHERE id = ?').get(req.params.id);
      if (!r) return res.status(404).json({ error: 'Review not found' });
      const status = req.body?.status ?? r.status;
      if (!['pending', 'approved', 'hidden'].includes(status)) throw new Error('Unknown status');
      const reply = req.body?.reply === undefined ? r.reply : clean(req.body.reply, 600) || null;
      db.prepare('UPDATE product_reviews SET status = ?, reply = ? WHERE id = ?').run(status, reply, r.id);
      logActivity(req.user, `Review ${status}`, `${r.name}: ${r.rating}★`);
      res.json({ ok: true });
    }),
  );

  app.delete('/api/reviews/:id', perm('storefront', 'edit'), (req, res) => {
    db.prepare('DELETE FROM product_reviews WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });
}
