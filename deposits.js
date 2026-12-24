// Orders with a deposit: a customer orders a product and pays part of the price now.
// The receipt is the DEPOSIT SLIP. Staff take orders in the admin (Orders); customers can also
// order on the storefront and attach a picture (the product they want, or their payment proof).
// Online orders wait as 'pending' until staff check the money and record it as a payment.
// Every payment (and refund) counts in the cash book, in its payment method's account.
// Collecting an order takes the product out of stock and makes a sale (receipt W-…); a balance still
// owed becomes a credit. The cash book skips that sale's money: it was counted when it was paid.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { db, getSetting, setSetting, logActivity, today, transaction } from './db.js';
import { wrap, num, required, opt, round2 } from './util.js';
import { can, perm, requireAdmin } from './auth.js';
import { notifyAdmin } from './notifier.js';
import { notifyDepositCustomer } from './customers.js';
import { storePrice } from './seasonal.js';

export const DEPOSIT_STATUSES = ['pending', 'open', 'ready', 'collected', 'cancelled'];

// Terms printed on the deposit slip: "Label: details", one per line.
// {balance} and {due} are filled in from the order.
export const DEFAULT_DEPOSIT_TERMS = [
  'Agreement: Both parties must follow this agreement.',
  'Specifications: The product must match the agreed specifications.',
  'Release: The product remains with COCOCE until full payment.',
  'Balance: {balance}, payable by {due}.',
  'Inspection: The client should inspect and test the product upon collection.',
  'Warranty & refunds: Terms must be agreed upon in writing.',
  'Validity: Until {due}.',
].join('\n');

const IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
function cleanImage(v) {
  const img = String(v || '');
  if (!img) return null;
  if (img.length > 1_500_000 || !IMAGE_RE.test(img))
    throw new Error('The picture is too large or is not a JPG/PNG image');
  return img;
}
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

const paidOf = (id) =>
  round2(
    db.prepare('SELECT COALESCE(SUM(amount), 0) AS t FROM deposit_payments WHERE order_id = ?').get(id)
      .t,
  );
const paymentsOf = (id) =>
  db.prepare('SELECT * FROM deposit_payments WHERE order_id = ? ORDER BY paid_on, id').all(id);
const getOrder = (id) => db.prepare('SELECT * FROM deposit_orders WHERE id = ?').get(id);

/** An order without its picture and secret, with what is paid and what is left. */
function orderOut(o, { payments = false } = {}) {
  const { image, token, ...rest } = o;
  const sale = o.sale_id
    ? db.prepare('SELECT receipt_no, voided, debt_id, payment_method FROM sales WHERE id = ?').get(o.sale_id)
    : null;
  // after collection the rest is a credit on the sale: what is paid there counts here too
  const onCredit =
    sale && !sale.voided && sale.debt_id
      ? db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM payments WHERE debt_id = ?').get(sale.debt_id).v
      : 0;
  const paid = round2(paidOf(o.id) + onCredit);
  return {
    ...rest,
    has_image: Boolean(image),
    paid,
    balance: o.status === 'cancelled' ? 0 : round2(Math.max(0, (o.total || 0) - paid)),
    receipt_no: sale?.receipt_no ?? null,
    sale_voided: Boolean(sale?.voided),
    sale_credit: Boolean(sale?.debt_id),
    ...(payments ? { payments: paymentsOf(o.id) } : {}),
  };
}

/**
 * Collected: the product leaves stock and the order becomes a sale under the payment method(s) the
 * client paid with. What was paid on the order is the sale's paid part; a balance still owed becomes
 * a credit, due on the order's due date. Typed-in orders name the stock item now.
 */
async function collectAsSale(createSale, req, o, { stock_id, serial_ids }) {
  const stockId = stock_id || o.item_id;
  if (!stockId)
    throw new Error(
      'Choose the stock item the client took (add the product to Stock first), or mark it collected without a sale.',
    );
  const item = db.prepare('SELECT * FROM stock WHERE id = ?').get(stockId);
  if (!item) throw new Error('That stock item no longer exists. Choose another one.');
  if (!(o.total > 0)) throw new Error("Set the order's total price before it is collected");
  const pays = paymentsOf(o.id);
  const paid = round2(Math.min(paidOf(o.id), o.total));
  const methods = [...new Set(pays.filter((p) => p.amount > 0).map((p) => p.method).filter(Boolean))];
  const refs = [...new Set(pays.map((p) => p.ref).filter(Boolean))];
  const qty = item.track_serials && serial_ids.length ? serial_ids.length : o.qty;
  await createSale(
    {
      ...req,
      user: req.user,
      body: {
        items: [{ item_id: item.id, qty, unit_price: round2(o.total / qty), serial_ids }],
        discount: 0,
        tradeins: [],
        customer_name: o.client_name,
        customer_phone: o.client_phone,
        // follows how the client paid: e.g. "MOMO CODE" or "MOMO CODE + Cash"
        payment_method: paid > 0 ? methods.join(' + ') || 'Cash' : 'Pending',
        paid,
        payment_ref: refs.join(', ').slice(0, 120) || null,
        due_date: o.due_date && o.due_date > today() ? o.due_date : today(),
        note: `Order with deposit ${o.number}`,
      },
    },
    { status: () => ({ json: () => {} }) },
    (sale) => {
      db.prepare(
        "UPDATE deposit_orders SET status = 'collected', sale_id = ?, item_id = ?, updated_at = datetime('now','localtime') WHERE id = ?",
      ).run(sale.id, item.id, o.id);
      logActivity(req.user, 'Order with deposit collected', `${o.number} → sale ${sale.receipt}`);
    },
  );
}

/** Orders whose balance is due today or tomorrow, or overdue (Reminders page, morning email). */
export function depositsDue() {
  const t = today();
  const d = new Date(t + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return db
    .prepare(
      "SELECT * FROM deposit_orders WHERE status IN ('open','ready') AND due_date IS NOT NULL AND due_date <> '' AND due_date <= ? ORDER BY due_date",
    )
    .all(d.toLocaleDateString('en-CA'))
    .map((o) => orderOut(o))
    .filter((o) => o.balance > 0)
    .map((o) => ({
      ...o,
      order_no: o.number,
      customer_name: o.client_name,
      phone: o.client_phone,
      email: o.client_email,
      product: productLabel(o),
      when: o.due_date < t ? 'overdue' : o.due_date === t ? 'today' : 'tomorrow',
    }));
}

/** Orders with a deposit placed today (daily summary email). */
export const depositsToday = () =>
  db
    .prepare('SELECT COUNT(*) AS n FROM deposit_orders WHERE substr(created_at, 1, 10) = ?')
    .get(today()).n;

/** COCOCE's details printed on the slip (public parts of the company profile). */
function company() {
  let c = {};
  try {
    c = JSON.parse(getSetting('pf_company_modern') || '{}');
  } catch {}
  const pick = ['name', 'phone', 'email', 'website', 'address', 'bank_accounts', 'currency'];
  const out = Object.fromEntries(pick.map((k) => [k, c[k] || '']));
  out.name ||= getSetting('shop_name') || 'COCOCE LTD';
  out.phone ||= getSetting('shop_phone') || '';
  out.email ||= getSetting('shop_email') || '';
  out.director_name = c.director_name || getSetting('director_name') || 'NIYOMUGABE JEAN DE LA PAIX';
  out.director_title = c.director_title || 'Director';
  return out;
}
const depositTerms = () => getSetting('deposit_terms') ?? DEFAULT_DEPOSIT_TERMS;

function nextNumber(id) {
  return `DS-${String(id).padStart(5, '0')}`;
}

/** "Product name — details", as printed on the slip and in the activity log. */
export const productLabel = (o) =>
  [o.product_name, o.description].map((x) => String(x || '').trim()).filter(Boolean).join(' — ');

/**
 * The product: a stock item (its name, and its price when no price is given), or a name typed in
 * for something that is not in stock. `details` are the specifications, model or reference.
 */
function productFields(b, before, qty, { storeOnly = false } = {}) {
  const itemId = Number(b.item_id ?? b.product_id) || null;
  const item = itemId
    ? db
        .prepare(`SELECT id, name, unit_price, sale_price FROM stock WHERE id = ?${storeOnly ? " AND on_store = 1 AND length(image) > 0" : ''}`)
        .get(itemId)
    : null;
  const name = item ? item.name : (opt(b.product_name) || '').slice(0, 200) || null;
  const details = (opt(b.description) || '').slice(0, 2000);
  if (!name && !details) throw new Error('Enter the product name');
  const priceGiven = b.total !== undefined && b.total !== null && String(b.total).trim() !== '';
  return {
    item_id: item?.id ?? null,
    product_name: name,
    description: details,
    // on the store, the holiday sale price while the sale is on
    itemTotal:
      item && !priceGiven
        ? round2((storeOnly ? storePrice(item).price : item.unit_price || 0) * qty)
        : null,
  };
}

/** Validated order fields (staff form). */
function orderFields(b, before) {
  const qty = num(b.qty ?? before?.qty ?? 1, 'Quantity', { min: 0.01 });
  const product = productFields(b, before, qty);
  const total = product.itemTotal ?? num(b.total ?? before?.total ?? 0, 'Total price');
  const due = opt(b.due_date);
  if (due && !isDay(due)) throw new Error('Balance due date is not valid');
  return {
    client_name: required(b.client_name, 'Client name').slice(0, 200),
    client_phone: (opt(b.client_phone) || '').slice(0, 60) || null,
    client_email: (opt(b.client_email) || '').slice(0, 200) || null,
    item_id: product.item_id,
    product_name: product.product_name,
    description: product.description,
    qty,
    total,
    due_date: due,
    note: (opt(b.note) || '').slice(0, 1000) || null,
  };
}

function addPayment(order, b, user) {
  const refund = b.kind === 'refund';
  const amount = num(b.amount, 'Amount', { min: 0.01 });
  const day = isDay(b.paid_on) ? b.paid_on : today();
  db.prepare(
    `INSERT INTO deposit_payments (order_id, amount, method, ref, paid_on, note, user_name)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    order.id,
    refund ? -amount : amount,
    (opt(b.method) || 'Cash').slice(0, 60),
    (opt(b.ref) || '').slice(0, 100) || null,
    day,
    (opt(b.note) || '').slice(0, 300) || null,
    user?.name || null,
  );
  return { amount, refund };
}

const sendImage = (res, img) => {
  const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(img || '');
  if (!m) return res.status(404).end();
  res.set('Content-Type', m[1]);
  res.set('Cache-Control', 'private, max-age=300');
  res.send(Buffer.from(m[2], 'base64'));
};

/* ---------------- dashboard ---------------- */

/** Orders summary for the dashboard, or null without access. */
export function depositSummary(user) {
  if (!can(user, 'deposits')) return null;
  const live = db
    .prepare("SELECT * FROM deposit_orders WHERE status IN ('pending', 'open', 'ready') ORDER BY id DESC")
    .all()
    .map((o) => orderOut(o));
  const sum = (list, f) => round2(list.reduce((t, o) => t + (o[f] || 0), 0));
  const active = live.filter((o) => o.status !== 'pending');
  return {
    pending: live.filter((o) => o.status === 'pending').length,
    open: active.length,
    ready: live.filter((o) => o.status === 'ready').length,
    held: sum(active, 'paid'),
    balance: sum(active, 'balance'),
    overdue: active.filter((o) => o.due_date && o.due_date < today() && o.balance > 0).length,
    recent: live.slice(0, 5),
  };
}

/* ---------------- routes ---------------- */

/** Public routes (storefront): registered before the staff login wall. */
export function registerDepositStoreRoutes(app) {
  const hits = new Map();
  const limited = (key, max, ms) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < ms);
    list.push(now);
    hits.set(key, list);
    return list.length > max;
  };
  const safeEqual = (a, b) => {
    const x = Buffer.from(String(a || ''));
    const y = Buffer.from(String(b || ''));
    return x.length === y.length && timingSafeEqual(x, y);
  };
  /** The order if this visitor may see it: its secret link token, or the signed-in owner. */
  const visible = (req) => {
    const o = db.prepare('SELECT * FROM deposit_orders WHERE number = ?').get(req.params.no);
    if (!o) return null;
    if (req.customer && o.account_id === req.customer.id) return o;
    return o.token && safeEqual(o.token, req.query.t) ? o : null;
  };
  const publicSlip = (o) => {
    const out = orderOut(o, { payments: true });
    delete out.user_name;
    out.payments = out.payments.map((p) => ({
      amount: p.amount,
      method: p.method,
      paid_on: p.paid_on,
    }));
    return { order: out, company: company(), terms: depositTerms(), token: o.token };
  };

  app.post(
    '/api/store/deposits',
    wrap((req, res) => {
      if (limited(`dep:${req.ip}`, 6, 3600000))
        return res.status(429).json({ error: 'Too many orders from this connection. Try again later.' });
      const b = req.body || {};
      const name = required(b.client_name, 'Your name').slice(0, 200);
      const phone = required(b.client_phone, 'Phone number').slice(0, 60);
      const qty = num(b.qty ?? 1, 'Quantity', { min: 1 });
      // a listed product: its storefront price; a product typed in: staff set the price
      const product = productFields({ ...b, total: undefined }, null, qty, { storeOnly: true });
      const total = product.itemTotal ?? 0;
      const claimed = b.deposit === '' || b.deposit == null ? 0 : num(b.deposit, 'Deposit');
      const token = randomBytes(18).toString('base64url');
      const id = transaction(() => {
        const r = db
          .prepare(
            `INSERT INTO deposit_orders (token, account_id, client_name, client_phone, client_email,
               item_id, product_name, description,
               qty, total, image, note, claimed_amount, claimed_method, claimed_ref, status, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'store')`,
          )
          .run(
            token,
            req.customer?.id ?? null,
            name,
            phone,
            (opt(b.client_email) || req.customer?.email || '').slice(0, 200) || null,
            product.item_id,
            product.product_name,
            product.description,
            qty,
            total,
            cleanImage(b.image),
            (opt(b.note) || '').slice(0, 1000) || null,
            claimed,
            (opt(b.method) || '').slice(0, 60) || null,
            (opt(b.ref) || '').slice(0, 100) || null,
          );
        const oid = Number(r.lastInsertRowid);
        db.prepare('UPDATE deposit_orders SET number = ? WHERE id = ?').run(nextNumber(oid), oid);
        return oid;
      });
      const o = getOrder(id);
      logActivity({ name: `${name} (storefront)` }, 'New order from the store', `${o.number}: ${productLabel(o).slice(0, 80)}`);
      notifyAdmin(`New order with deposit ${o.number} from the store`, [
        `${name} (${phone}) ordered ${o.qty} × ${productLabel(o)} on the store.`,
        claimed
          ? `They say they sent a deposit of ${claimed}${o.claimed_method ? ` by ${o.claimed_method}` : ''}${o.claimed_ref ? ` (ref ${o.claimed_ref})` : ''}.`
          : 'They did not send a deposit yet.',
        'Check that the money came in, then record it as a payment in the dashboard → Orders with deposit.',
      ]);
      res.status(201).json({ number: o.number, token });
    }),
  );

  app.get('/api/store/deposits/:no', (req, res) => {
    const o = visible(req);
    o ? res.json(publicSlip(o)) : res.status(404).json({ error: 'Order not found' });
  });
  app.get('/api/store/deposits/:no/image', (req, res) => {
    const o = visible(req);
    o ? sendImage(res, o.image) : res.status(404).end();
  });
  // the signed-in customer's own orders
  app.get('/api/shop/deposits', (req, res) => {
    if (!req.customer) return res.status(401).json({ error: 'Please sign in to your account' });
    res.json(
      db
        .prepare('SELECT * FROM deposit_orders WHERE account_id = ? ORDER BY id DESC LIMIT 100')
        .all(req.customer.id)
        .map((o) => ({ ...orderOut(o), token: o.token, user_name: undefined })),
    );
  });
}

/** Staff routes (after the login wall). */
export function registerDepositRoutes(app, createSale) {
  app.get('/api/deposits/summary', perm('deposits', 'view'), (req, res) => res.json(depositSummary(req.user)));
  app.get('/api/deposits/terms', perm('deposits', 'view'), (req, res) =>
    res.json({ terms: depositTerms(), default: DEFAULT_DEPOSIT_TERMS }),
  );
  app.put(
    '/api/deposits/terms',
    requireAdmin,
    wrap((req, res) => {
      setSetting('deposit_terms', String(req.body?.terms ?? '').trim().slice(0, 4000) || DEFAULT_DEPOSIT_TERMS);
      logActivity(req.user, 'Updated deposit slip terms');
      res.json({ terms: depositTerms(), default: DEFAULT_DEPOSIT_TERMS });
    }),
  );

  app.get('/api/deposits', perm('deposits', 'view'), (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const status = DEPOSIT_STATUSES.includes(req.query.status) ? req.query.status : null;
    res.json(
      db
        .prepare(
          `SELECT * FROM deposit_orders
           WHERE (number LIKE ? OR client_name LIKE ? OR COALESCE(client_phone,'') LIKE ?
                  OR COALESCE(product_name,'') LIKE ? OR description LIKE ?)
           ${status ? 'AND status = ?' : ''}
           ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 500`,
        )
        .all(q, q, q, q, q, ...(status ? [status] : []))
        .map((o) => orderOut(o)),
    );
  });

  app.get('/api/deposits/:id', perm('deposits', 'view'), (req, res) => {
    const o = getOrder(req.params.id);
    if (!o) return res.status(404).json({ error: 'Order not found' });
    res.json({ ...orderOut(o, { payments: true }), company: company(), terms: depositTerms() });
  });
  app.get('/api/deposits/:id/image', perm('deposits', 'view'), (req, res) => {
    const o = getOrder(req.params.id);
    o ? sendImage(res, o.image) : res.status(404).end();
  });

  app.post(
    '/api/deposits',
    perm('deposits', 'edit'),
    wrap((req, res) => {
      const b = req.body || {};
      const f = orderFields(b);
      const image = cleanImage(b.image);
      const deposit = Number(b.deposit) || 0;
      if (f.total > 0 && deposit > f.total) throw new Error(`The deposit is more than the total (${f.total})`);
      const id = transaction(() => {
        const r = db
          .prepare(
            `INSERT INTO deposit_orders (token, client_name, client_phone, client_email, item_id, product_name,
               description, qty, total, due_date, note, image, status, source, user_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'admin', ?)`,
          )
          .run(
            randomBytes(18).toString('base64url'),
            f.client_name,
            f.client_phone,
            f.client_email,
            f.item_id,
            f.product_name,
            f.description,
            f.qty,
            f.total,
            f.due_date,
            f.note,
            image,
            req.user.name,
          );
        const oid = Number(r.lastInsertRowid);
        db.prepare('UPDATE deposit_orders SET number = ? WHERE id = ?').run(nextNumber(oid), oid);
        if (deposit > 0)
          addPayment({ id: oid }, { amount: deposit, method: b.method, ref: b.ref, paid_on: b.paid_on }, req.user);
        return oid;
      });
      const o = getOrder(id);
      logActivity(req.user, 'New order with deposit', `${o.number} for ${o.client_name}: ${o.total}`);
      res.status(201).json(orderOut(o, { payments: true }));
    }),
  );

  app.put(
    '/api/deposits/:id',
    perm('deposits', 'edit'),
    wrap(async (req, res) => {
      const before = getOrder(req.params.id);
      if (!before) return res.status(404).json({ error: 'Order not found' });
      const b = req.body || {};
      const f = orderFields({ ...before, ...b }, before);
      const status = DEPOSIT_STATUSES.includes(b.status) ? b.status : before.status;
      // Leaving Collected: its sale must be voided first (that puts the product back in stock).
      if (before.status === 'collected' && status !== 'collected' && before.sale_id) {
        const sale = db.prepare('SELECT receipt_no, voided FROM sales WHERE id = ?').get(before.sale_id);
        if (sale && !sale.voided)
          throw new Error(
            `This order became sale ${sale.receipt_no}. Void that sale in Sales first: the product goes back to stock.`,
          );
        db.prepare('UPDATE deposit_orders SET sale_id = NULL WHERE id = ?').run(before.id);
      }
      const collecting = status === 'collected' && before.status !== 'collected' && !b.no_sale;
      // a new picture replaces the old one; an empty string removes it; undefined keeps it
      const image = b.image === undefined ? before.image : cleanImage(b.image);
      db.prepare(
        `UPDATE deposit_orders SET client_name=?, client_phone=?, client_email=?, item_id=?, product_name=?,
           description=?, qty=?, total=?,
           due_date=?, note=?, image=?, status=?, updated_at=datetime('now','localtime') WHERE id=?`,
      ).run(
        f.client_name,
        f.client_phone,
        f.client_email,
        f.item_id,
        f.product_name,
        f.description,
        f.qty,
        f.total,
        f.due_date,
        f.note,
        image,
        collecting ? before.status : status, // collecting: the status changes together with the sale
        before.id,
      );
      if (collecting)
        await collectAsSale(createSale, req, getOrder(before.id), {
          stock_id: b.collect_stock_id ? Number(b.collect_stock_id) : null,
          serial_ids: Array.isArray(b.serial_ids) ? b.serial_ids : [],
        });
      logActivity(
        req.user,
        'Updated order',
        `${before.number}${status !== before.status ? `: ${before.status} → ${status}` : ''}`,
      );
      const after = getOrder(before.id);
      if (status === 'ready' && before.status !== 'ready') {
        const paid = Number(orderOut(after).paid) || 0;
        const balance = Math.max(0, Number(after.total) - paid);
        notifyDepositCustomer(
          after,
          'Your order is ready',
          `Good news! Your order ${after.number} (${productLabel(after)}) is ready at our shop.` +
            (balance > 0.5 ? ` Balance to pay when you collect: ${Math.round(balance).toLocaleString('en-US')}.` : ''),
        );
      }
      res.json(orderOut(after, { payments: true }));
    }),
  );

  // record a payment (or money given back) on an order
  app.post(
    '/api/deposits/:id/payments',
    perm('deposits', 'edit'),
    wrap((req, res) => {
      const o = getOrder(req.params.id);
      if (!o) return res.status(404).json({ error: 'Order not found' });
      const asked = num(req.body?.amount, 'Amount', { min: 0.01 });
      const now = orderOut(o);
      if (o.status === 'collected' && o.sale_id && !now.sale_voided)
        throw new Error(
          req.body?.kind === 'refund'
            ? `This order became sale ${now.receipt_no}. To give money back, void or change that sale in Sales.`
            : `This order became sale ${now.receipt_no}${now.sale_credit ? '; its unpaid balance is a credit. Record the payment in Credits.' : ' and is fully paid.'}`,
        );
      if (req.body?.kind === 'refund') {
        if (asked > now.paid + 0.001) throw new Error(`You can give back at most what was paid (${now.paid})`);
      } else {
        if (o.status === 'cancelled')
          throw new Error('This order is cancelled. Reopen it before recording a payment.');
        if (o.total > 0 && asked > now.balance + 0.001)
          throw new Error(`The payment is more than the balance (${now.balance})`);
      }
      const { amount, refund } = transaction(() => {
        const r = addPayment(o, req.body || {}, req.user);
        // the first money on an online order confirms it
        if (o.status === 'pending')
          db.prepare("UPDATE deposit_orders SET status = 'open', updated_at = datetime('now','localtime') WHERE id = ?").run(o.id);
        return r;
      });
      logActivity(req.user, refund ? 'Order refund' : 'Order payment', `${o.number}: ${amount}`);
      res.status(201).json(orderOut(getOrder(o.id), { payments: true }));
    }),
  );

  app.delete('/api/deposits/:id/payments/:pid', perm('deposits', 'edit'), (req, res) => {
    const o = getOrder(req.params.id);
    const p = db
      .prepare('SELECT * FROM deposit_payments WHERE id = ? AND order_id = ?')
      .get(req.params.pid, req.params.id);
    if (!o || !p) return res.status(404).json({ error: 'Payment not found' });
    db.prepare('DELETE FROM deposit_payments WHERE id = ?').run(p.id);
    logActivity(req.user, 'Deleted order payment', `${o.number}: ${p.amount}`);
    res.json(orderOut(getOrder(o.id), { payments: true }));
  });

  app.delete('/api/deposits/:id', perm('deposits', 'edit'), (req, res) => {
    const o = getOrder(req.params.id);
    if (!o) return res.status(404).json({ error: 'Order not found' });
    db.prepare('DELETE FROM deposit_orders WHERE id = ?').run(o.id);
    db.prepare('DELETE FROM deposit_payments WHERE order_id = ?').run(o.id);
    logActivity(req.user, 'Deleted order', `${o.number} for ${o.client_name}`);
    res.json({ ok: true });
  });
}
