import {
  db,
  getFeatures,
  hasFeature,
  transaction,
  addMonths,
  recordMovement,
  logActivity,
  stockStatus,
  getDebt,
  today,
  getSetting,
  setSetting,
} from './db.js';
import { can, perm, requireAdmin, canDelete, canSeeCost, canSeePrice } from './auth.js';
import { stockChanged } from './notifier.js';
import { registerInstallmentRoutes } from './installments.js';
import { wrap, num, required, opt, round2, feature } from './util.js';

/* ================= helpers ================= */

export const getItem = (id) => db.prepare('SELECT * FROM stock WHERE id = ?').get(id);

/**
 * Stock item as a given user may see it: the purchase and selling prices only for those allowed
 * (Staff › "can see purchase / selling price"). `forSelling` keeps the selling price for the sale
 * screens, which can't work without it.
 */
export function publicItem(user, item, { forSelling = false } = {}) {
  const out = { ...item, status: stockStatus(item) };
  if (!canSeeCost(user)) delete out.cost_price;
  if (!forSelling && !canSeePrice(user)) delete out.unit_price;
  return out;
}

/* trade-in photo + specs (the same spec fields as stock products) */
const TRADEIN_COLS = [
  'image',
  'device_type',
  'brand',
  'model',
  'ram',
  'storage',
  'color',
  'cpu',
  'screen',
  'specs',
];
const TRADEIN_DEVICES = ['computer', 'phone', 'tablet', 'watch', 'screen', 'other'];
function tradeinInfo(t) {
  const image = t.image ? String(t.image) : null;
  if (image && (!image.startsWith('data:image/') || image.length > 600000))
    throw new Error('The trade-in photo is too large or not an image');
  const device = TRADEIN_DEVICES.includes(t.device_type) ? t.device_type : null;
  const text = (v, n = 80) => opt(v)?.slice(0, n) ?? null;
  return {
    image,
    device_type: device,
    brand: t.brand
      ? db.prepare('SELECT name FROM brands WHERE name = ?').get(text(t.brand))?.name ||
        text(t.brand)
      : null,
    model: text(t.model),
    specs: text(t.specs, 2000),
    ...Object.fromEntries(
      ['ram', 'storage', 'color', 'cpu', 'screen'].map((c) => [c, device ? text(t[c]) : null]),
    ),
  };
}
/** Copies trade-in details onto its stock item, only where the item has nothing yet. */
function fillStockDetails(item, info) {
  const fill = TRADEIN_COLS.filter((c) => info[c] && !item[c]);
  if (fill.length)
    db.prepare(`UPDATE stock SET ${fill.map((c) => c + ' = ?').join(', ')} WHERE id = ?`).run(
      ...fill.map((c) => info[c]),
      item.id,
    );
}

const stripCost = (user, row) => {
  if (user?.role === 'admin') return row;
  const { cost_price, cost, profit, ...rest } = row;
  return rest;
};

/** Normalises a list of serial numbers (array or newline/comma text). */
export function parseSerials(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(/[\n,]+/);
  const out = [...new Set(list.map((s) => String(s).trim()).filter(Boolean))];
  return out;
}

/** Inserts serials for an item; throws if any already exists. */
export function addSerials(item, serials, { cost = 0, source = null } = {}) {
  const exists = db.prepare(
    'SELECT s.serial, st.name FROM serials s LEFT JOIN stock st ON st.id = s.item_id WHERE s.serial = ?',
  );
  for (const s of serials) {
    const e = exists.get(s);
    if (e) throw new Error(`Serial "${s}" is already registered${e.name ? ` (${e.name})` : ''}`);
  }
  const ins = db.prepare(
    'INSERT INTO serials (item_id, serial, cost_price, source) VALUES (?, ?, ?, ?)',
  );
  for (const s of serials) ins.run(item.id, s, cost || 0, source);
  return serials.length;
}

const canAny = (user, mods) => mods.some((m) => can(user, m, 'view'));
const anyOf = (mods) => (req, res, next) =>
  canAny(req.user, mods)
    ? next()
    : res.status(403).json({ error: 'You do not have access to this' });

function getSaleFull(id, user) {
  const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  if (!sale) return null;
  const items = db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id')
    .all(id)
    .map((i) => stripCost(user, i));
  const tradeins = db.prepare('SELECT * FROM tradeins WHERE sale_id = ?').all(id);
  const debt = sale.debt_id ? getDebt(sale.debt_id) : null;
  return {
    ...sale,
    items,
    tradeins,
    balance: debt ? debt.balance : round2(sale.total - sale.paid),
    debt_status: debt?.status || null,
  };
}

/* ================= routes ================= */

export function registerShopRoutes(app, { newStockItem }) {
  /* ---------- feature list for the UI ---------- */
  app.get('/api/features', (req, res) => res.json(getFeatures()));

  /* ---------- catalog (used by POS & purchases, even without stock access) ---------- */
  app.get(
    '/api/catalog',
    anyOf(['stock', 'sales', 'suppliers', 'credits', 'installments', 'deposits']),
    (req, res) => {
      const rows = db.prepare('SELECT * FROM stock ORDER BY name COLLATE NOCASE').all();
      // People who sell need the selling price to make the sale.
      const forSelling = ['sales', 'credits', 'installments', 'deposits'].some((m) => can(req.user, m, 'edit'));
      res.json(rows.map((s) => publicItem(req.user, s, { forSelling })));
    },
  );

  app.get(
    '/api/catalog/:id/serials',
    anyOf(['stock', 'sales', 'credits', 'installments', 'deposits']),
    (req, res) => {
      res.json(
        db
          .prepare(
            "SELECT id, serial, status, added_at FROM serials WHERE item_id = ? AND status = 'in_stock' ORDER BY serial",
          )
          .all(req.params.id),
      );
    },
  );

  /* ---------- serial numbers ---------- */
  app.get('/api/stock/:id/serials', feature('serials'), perm('stock', 'view'), (req, res) => {
    const rows = db
      .prepare(
        `
      SELECT se.*, sa.receipt_no, sa.customer_name FROM serials se LEFT JOIN sales sa ON sa.id = se.sale_id
      WHERE se.item_id = ? ORDER BY CASE se.status WHEN 'in_stock' THEN 0 ELSE 1 END, se.id DESC
    `,
      )
      .all(req.params.id);
    res.json(rows.map((r) => stripCost(req.user, r)));
  });

  // Register serials for units already in stock (no quantity change).
  app.post(
    '/api/stock/:id/serials',
    feature('serials'),
    perm('stock', 'edit'),
    wrap((req, res) => {
      const item = getItem(req.params.id);
      if (!item) return res.status(404).json({ error: 'Item not found' });
      const serials = parseSerials(req.body.serials);
      if (!serials.length) throw new Error('Enter at least one serial number');
      const have = db
        .prepare("SELECT COUNT(*) AS n FROM serials WHERE item_id = ? AND status = 'in_stock'")
        .get(item.id).n;
      const room = Math.floor(item.quantity) - have;
      if (serials.length > room) {
        throw new Error(
          `Only ${Math.max(room, 0)} unit(s) are missing serial numbers. Use "Stock in" to add new units.`,
        );
      }
      transaction(() => addSerials(item, serials, { cost: item.cost_price, source: 'Registered' }));
      logActivity(req.user, 'Registered serials', `${item.name}: ${serials.length}`);
      res.json({ ok: true, added: serials.length });
    }),
  );

  app.get('/api/serials/lookup', feature('serials'), anyOf(['stock', 'sales']), (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const rows = db
      .prepare(
        `
      SELECT se.*, st.name AS item_name, sa.receipt_no, sa.customer_name, sa.customer_phone, sa.created_at AS sold_on,
             si.warranty_until, si.id AS sale_item_id
      FROM serials se
      LEFT JOIN stock st ON st.id = se.item_id
      LEFT JOIN sales sa ON sa.id = se.sale_id AND sa.voided = 0
      LEFT JOIN sale_items si ON si.serial_id = se.id AND si.sale_id = se.sale_id
      WHERE se.serial LIKE ? ORDER BY se.serial LIMIT 30
    `,
      )
      .all(`%${q}%`);
    res.json(rows.map((r) => stripCost(req.user, r)));
  });

  /* ---------- customers ---------- */
  const customerAccess = (req, res, next) =>
    can(req.user, 'customers', 'view') || can(req.user, 'sales', 'edit')
      ? next()
      : res.status(403).json({ error: 'No access' });

  app.get('/api/customers', feature('customers'), customerAccess, (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    res.json(
      db
        .prepare(
          `
      SELECT c.*, (SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.voided = 0) AS sales_count,
             (SELECT COALESCE(SUM(s.total), 0) FROM sales s WHERE s.customer_id = c.id AND s.voided = 0) AS total_spent,
             (SELECT MAX(s.created_at) FROM sales s WHERE s.customer_id = c.id AND s.voided = 0) AS last_purchase
      FROM customers c WHERE c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?
      ORDER BY c.name COLLATE NOCASE LIMIT 500
    `,
        )
        .all(q, q, q),
    );
  });

  app.get('/api/customers/:id', feature('customers'), perm('customers', 'view'), (req, res) => {
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (!c) return res.status(404).json({ error: 'Customer not found' });
    const sales = db
      .prepare('SELECT * FROM sales WHERE customer_id = ? ORDER BY id DESC')
      .all(c.id);
    const debts = sales
      .filter((s) => s.debt_id && !s.voided)
      .map((s) => getDebt(s.debt_id))
      .filter(Boolean);
    const warranties = hasFeature('warranty')
      ? db
          .prepare(
            `
      SELECT si.name, si.serial, si.warranty_until, s.receipt_no, s.created_at FROM sale_items si
      JOIN sales s ON s.id = si.sale_id WHERE s.customer_id = ? AND s.voided = 0 AND si.warranty_until IS NOT NULL
      ORDER BY si.warranty_until DESC
    `,
          )
          .all(c.id)
      : [];
    res.json({
      ...c,
      sales,
      owed: round2(debts.reduce((t, d) => t + d.balance, 0)),
      debts,
      warranties,
    });
  });

  const customerFields = (b) => [
    required(b.name, 'Name'),
    opt(b.phone),
    opt(b.email),
    opt(b.address),
    opt(b.notes),
  ];

  app.post(
    '/api/customers',
    feature('customers'),
    perm('customers', 'edit'),
    wrap((req, res) => {
      const r = db
        .prepare(
          'INSERT INTO customers (name, phone, email, address, notes) VALUES (?, ?, ?, ?, ?)',
        )
        .run(...customerFields(req.body));
      logActivity(req.user, 'Added customer', req.body.name);
      res
        .status(201)
        .json(db.prepare('SELECT * FROM customers WHERE id = ?').get(r.lastInsertRowid));
    }),
  );

  app.put(
    '/api/customers/:id',
    feature('customers'),
    perm('customers', 'edit'),
    wrap((req, res) => {
      db.prepare(
        'UPDATE customers SET name=?, phone=?, email=?, address=?, notes=? WHERE id=?',
      ).run(...customerFields(req.body), req.params.id);
      logActivity(req.user, 'Updated customer', req.body.name);
      res.json({ ok: true });
    }),
  );

  app.delete('/api/customers/:id', feature('customers'), perm('customers', 'edit'), (req, res) => {
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
    if (c) {
      db.prepare('UPDATE sales SET customer_id = NULL WHERE customer_id = ?').run(c.id); // keep sales history
      db.prepare('DELETE FROM customers WHERE id = ?').run(c.id);
      logActivity(req.user, 'Deleted customer', c.name);
    }
    res.json({ ok: true });
  });

  /* ---------- sales ---------- */
  app.get('/api/sales', feature('sales'), perm('sales', 'view'), (req, res) => {
    const from = req.query.from || '0000-01-01';
    const to = req.query.to || '9999-12-31';
    const q = `%${String(req.query.q || '').trim()}%`;
    const rows = db
      .prepare(
        `
      SELECT s.*, (SELECT COALESCE(SUM(qty), 0) FROM sale_items WHERE sale_id = s.id) AS items_count
      FROM sales s
      WHERE substr(s.created_at, 1, 10) BETWEEN ? AND ?
        AND (s.receipt_no LIKE ? OR COALESCE(s.customer_name, '') LIKE ? OR COALESCE(s.customer_phone, '') LIKE ?
             OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND (si.name LIKE ? OR COALESCE(si.serial, '') LIKE ?)))
      ORDER BY s.id DESC LIMIT 500
    `,
      )
      .all(from, to, q, q, q, q, q);
    res.json(rows);
  });

  app.get('/api/sales/:id', feature('sales'), perm('sales', 'view'), (req, res) => {
    const s = getSaleFull(req.params.id, req.user);
    s ? res.json(s) : res.status(404).json({ error: 'Sale not found' });
  });

  app.post(
    '/api/sales',
    feature('sales'),
    perm('sales', 'edit'),
    wrap((req, res) => createSale(req, res)),
  );
  registerInstallmentRoutes(app, createSale);

  // Credits tab › "Give products on credit": a sale where the customer pays some (or nothing) now; the rest becomes a credit.
  // It leaves stock right away; in sales, the upfront part counts today and each later payment on the day it is paid.
  app.post(
    '/api/credits/give',
    perm('credits', 'edit'),
    wrap((req, res) =>
      createSale(
        {
          ...req,
          body: {
            ...req.body,
            // paid upfront now (counts in today's income); only the rest becomes the credit
            ...(Number(req.body.paid) > 0
              ? { payment_method: req.body.payment_method || 'Cash', paid: req.body.paid }
              : { payment_method: 'Pending', paid: 0 }),
            tradeins: [],
            discount: req.body.discount || 0,
          },
        },
        res,
      ),
    ),
  );

  // inTx(sale): optional extra work done inside the same transaction (e.g. saving an installment contract).
  // req.stockReserved (Map item id → qty): stock already taken out for this sale (a paid online order),
  // so only the rest is taken now.
  async function createSale(req, res, inTx) {
    const b = req.body;
    const f = getFeatures();
    const user = req.user;
    const reserved = req.stockReserved || new Map();
    if (!Array.isArray(b.items) || b.items.length === 0)
      throw new Error('Add at least one item to the sale');
    const changed = [];

    const saleId = transaction(() => {
      const date = today();

      /* customer */
      let customer = { id: null, name: opt(b.customer_name), phone: opt(b.customer_phone) };
      if (f.customers && b.customer_id) {
        const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(b.customer_id);
        if (!c) throw new Error('Customer not found');
        customer = { id: c.id, name: c.name, phone: c.phone };
      } else if (f.customers && customer.name) {
        const existing = customer.phone
          ? db.prepare('SELECT id FROM customers WHERE phone = ?').get(customer.phone)
          : null;
        customer.id = existing
          ? existing.id
          : Number(
              db
                .prepare('INSERT INTO customers (name, phone) VALUES (?, ?)')
                .run(customer.name, customer.phone).lastInsertRowid,
            );
      }

      /* lines */
      const lines = [];
      const perItem = new Map();
      for (const line of b.items) {
        const item = getItem(line.item_id);
        if (!item) throw new Error('A product in the cart no longer exists');
        const price = num(line.unit_price ?? item.unit_price, `Price of ${item.name}`);
        if (f.serials && item.track_serials) {
          const ids = [...new Set(line.serial_ids || [])];
          if (!ids.length) throw new Error(`Choose the serial number(s) for ${item.name}`);
          for (const sid of ids) {
            const s = db
              .prepare("SELECT * FROM serials WHERE id = ? AND item_id = ? AND status = 'in_stock'")
              .get(sid, item.id);
            if (!s) throw new Error(`A selected serial for ${item.name} is no longer available`);
            lines.push({
              item,
              qty: 1,
              price,
              serial: s,
              cost: s.cost_price || item.cost_price || 0,
            });
          }
          perItem.set(item.id, (perItem.get(item.id) || 0) + ids.length);
        } else {
          const qty = num(line.qty, `Quantity of ${item.name}`, { min: 0.0001 });
          lines.push({ item, qty, price, cost: item.cost_price || 0 });
          perItem.set(item.id, (perItem.get(item.id) || 0) + qty);
        }
      }
      for (const [id, qty] of perItem) {
        const item = getItem(id);
        if (qty > item.quantity + (reserved.get(id) || 0))
          throw new Error(`Only ${item.quantity} ${item.unit} of ${item.name} in stock`);
      }

      /* money */
      const subtotal = round2(lines.reduce((t, l) => t + l.qty * l.price, 0));
      const discount = round2(num(b.discount || 0, 'Discount'));
      if (discount > subtotal) throw new Error('Discount is more than the subtotal');
      const tradeins = f.tradeins && Array.isArray(b.tradeins) ? b.tradeins : [];
      const tradeValue = round2(tradeins.reduce((t, x) => t + num(x.value, 'Trade-in value'), 0));
      const total = round2(subtotal - discount - tradeValue);
      if (total < 0) throw new Error('Trade-in value is more than the amount to pay');
      // "Pending" = customer pays later: nothing is paid now, the whole total goes to Credits.
      const pending =
        String(b.payment_method || '')
          .trim()
          .toLowerCase() === 'pending';
      const paidIn = pending
        ? 0
        : b.paid === '' || b.paid == null
          ? total
          : num(b.paid, 'Amount paid');
      const paid = round2(Math.min(paidIn, total));
      const balance = round2(total - paid);
      if (balance > 0) {
        if (!customer.name)
          throw new Error('Enter the customer name for a sale with an unpaid balance');
        required(b.due_date, 'Due date for the unpaid balance');
      }

      /* no tax on sales — tax is only shown on proforma invoices */
      const taxRate = 0;
      const taxAmount = 0;

      /* save sale */
      const r = db
        .prepare(
          `
        INSERT INTO sales (customer_id, customer_name, customer_phone, subtotal, discount, tradein_value, total, paid,
          payment_method, payment_ref, user_id, user_name, note, tax_rate, tax_amount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          customer.id,
          customer.name,
          customer.phone,
          subtotal,
          discount,
          tradeValue,
          total,
          paid,
          opt(b.payment_method) || 'Cash',
          opt(b.payment_ref),
          user.id,
          user.name,
          opt(b.note),
          taxRate,
          taxAmount,
        );
      const id = Number(r.lastInsertRowid);
      const receipt = `W-${String(id).padStart(5, '0')}`;
      db.prepare('UPDATE sales SET receipt_no = ? WHERE id = ?').run(receipt, id);

      const insItem = db.prepare(`
        INSERT INTO sale_items (sale_id, item_id, name, serial_id, serial, qty, unit_price, cost_price, warranty_months, warranty_until)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of lines) {
        const months = f.warranty ? Number(l.item.warranty_months || 0) : 0;
        insItem.run(
          id,
          l.item.id,
          l.item.name,
          l.serial?.id ?? null,
          l.serial?.serial ?? null,
          l.qty,
          l.price,
          l.cost,
          months,
          months > 0 ? addMonths(date, months) : null,
        );
        if (l.serial) {
          db.prepare(
            "UPDATE serials SET status = 'sold', sale_id = ?, sold_at = datetime('now','localtime') WHERE id = ?",
          ).run(id, l.serial.id);
        }
      }
      for (const [itemId, qty] of perItem) {
        const take = round2(qty - Math.min(qty, reserved.get(itemId) || 0));
        if (take <= 0) continue; // all of it was taken when the online order was paid
        const before = getItem(itemId);
        // Only if enough is still there: two sales at the same moment can't both take the last unit.
        const r = db
          .prepare(
            "UPDATE stock SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ? AND quantity >= ?",
          )
          .run(take, itemId, take);
        if (!r.changes)
          throw new Error(`${before.name} was just sold out. Only ${before.quantity} left.`);
        const after = getItem(itemId);
        recordMovement(after, -take, `Sold (${receipt})`, user);
        changed.push([before, after]);
      }

      /* trade-ins: the customer's device goes into stock as a Used item */
      for (const t of tradeins) {
        const description = required(t.description, 'Trade-in description');
        const value = round2(num(t.value, 'Trade-in value'));
        const serial = opt(t.serial);
        const info = tradeinInfo(t);
        let item = db
          .prepare(
            "SELECT * FROM stock WHERE name = ? COLLATE NOCASE AND COALESCE(item_condition, 'new') = 'used'",
          )
          .get(description);
        if (!item) {
          const ri = db
            .prepare(
              `
            INSERT INTO stock (name, category, quantity, unit, unit_price, low_threshold, item_condition, cost_price, track_serials,
              ${TRADEIN_COLS.join(', ')})
            VALUES (?, 'Trade-in', 0, 'pcs', 0, 0, 'used', ?, ?, ${TRADEIN_COLS.map(() => '?').join(', ')})
          `,
            )
            .run(
              description,
              value,
              f.serials && serial ? 1 : 0,
              ...TRADEIN_COLS.map((c) => info[c]),
            );
          item = getItem(ri.lastInsertRowid);
        } else {
          fillStockDetails(item, info); // same used product already in stock: add a photo / details it doesn't have yet
        }
        if (f.serials && item.track_serials) {
          if (!serial) throw new Error(`Enter the serial number of the trade-in "${description}"`);
          addSerials(item, [serial], { cost: value, source: `Trade-in (${receipt})` });
        }
        db.prepare(
          "UPDATE stock SET quantity = quantity + 1, cost_price = ?, updated_at = datetime('now') WHERE id = ?",
        ).run(value, item.id);
        recordMovement(getItem(item.id), 1, `Trade-in (${receipt})`, user);
        db.prepare(
          `
          INSERT INTO tradeins (sale_id, customer_name, customer_phone, description, serial, item_condition, value, item_id, user_name, ${TRADEIN_COLS.join(', ')})
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${TRADEIN_COLS.map(() => '?').join(', ')})
        `,
        ).run(
          id,
          customer.name,
          customer.phone,
          description,
          serial,
          opt(t.condition) || 'used',
          value,
          item.id,
          user.name,
          ...TRADEIN_COLS.map((c) => info[c]),
        );
      }

      /* unpaid balance becomes a credit (money owed to me) */
      let debtId = null;
      if (balance > 0) {
        const d = db
          .prepare(
            `
          INSERT INTO debts (kind, person, phone, amount, start_date, due_date, notes, user_id, user_name, given_at)
          VALUES ('credit', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
        `,
          )
          .run(
            customer.name,
            customer.phone,
            balance,
            date,
            b.due_date,
            `Sale ${receipt}${opt(b.note) ? ' · ' + opt(b.note) : ''}`,
            user.id,
            user.name,
          );
        debtId = Number(d.lastInsertRowid);
        db.prepare('UPDATE sales SET debt_id = ? WHERE id = ?').run(debtId, id);
      }
      if (inTx) inTx({ id, receipt, debtId, customer, total, paid, balance, date, lines });

      /* sale made from a proforma: link them so it isn't converted twice */
      if (b.proforma_id) {
        const pf = db.prepare('SELECT * FROM proformas WHERE id = ?').get(b.proforma_id);
        if (!pf) throw new Error('The proforma this sale came from no longer exists');
        if (pf.sale_id)
          throw new Error(`Proforma ${pf.number} was already converted to sale ${pf.receipt_no}`);
        db.prepare('UPDATE proformas SET sale_id = ?, receipt_no = ? WHERE id = ?').run(
          id,
          receipt,
          pf.id,
        );
        logActivity(user, 'Converted proforma to sale', `${pf.number} → ${receipt}`);
      }

      logActivity(
        user,
        'Made a sale',
        `${receipt}: ${total}${balance > 0 ? ` (${balance} on credit)` : ''}${customer.name ? ` – ${customer.name}` : ''}`,
      );
      return id;
    });

    for (const [before, after] of changed) await stockChanged(before, after);
    res.status(201).json(getSaleFull(saleId, user));
  }

  /** Puts a sale's products back in stock and removes its credit (inside the caller's transaction). */
  function voidSaleTx(sale, user) {
    const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale.id);
    const perItem = new Map();
    for (const i of items) {
      if (i.serial_id)
        db.prepare(
          "UPDATE serials SET status = 'in_stock', sale_id = NULL, sold_at = NULL WHERE id = ?",
        ).run(i.serial_id);
      if (i.item_id) perItem.set(i.item_id, (perItem.get(i.item_id) || 0) + i.qty);
    }
    for (const [itemId, qty] of perItem) {
      if (!getItem(itemId)) continue;
      db.prepare(
        "UPDATE stock SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?",
      ).run(qty, itemId);
      recordMovement(getItem(itemId), qty, `Sale ${sale.receipt_no} voided`, user);
    }
    if (sale.debt_id) {
      db.prepare('DELETE FROM payments WHERE debt_id = ?').run(sale.debt_id);
      db.prepare('DELETE FROM debts WHERE id = ?').run(sale.debt_id);
    }
    db.prepare('UPDATE sales SET voided = 1 WHERE id = ?').run(sale.id);
    db.prepare('UPDATE proformas SET sale_id = NULL, receipt_no = NULL WHERE sale_id = ?').run(
      sale.id,
    ); // can be converted again
  }

  app.post(
    '/api/sales/:id/void',
    feature('sales'),
    // the admin and accountants can void; only the admin deletes a sale
    (req, res, next) =>
      canDelete(req.user)
        ? next()
        : res.status(403).json({ error: 'Only the admin or an accountant can void a sale' }),
    wrap((req, res) => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(req.params.id);
      if (!sale) return res.status(404).json({ error: 'Sale not found' });
      if (sale.voided) throw new Error('This sale is already voided');
      transaction(() => voidSaleTx(sale, req.user));
      logActivity(req.user, 'Voided sale', `${sale.receipt_no}: ${sale.total}`);
      res.json(getSaleFull(sale.id, req.user));
    }),
  );

  // Edit the details of a sale (customer, payment, note). Products and amounts are changed by
  // voiding the sale and making it again, so stock and credits stay right.
  app.put(
    '/api/sales/:id',
    feature('sales'),
    perm('sales', 'edit'),
    wrap((req, res) => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(req.params.id);
      if (!sale) return res.status(404).json({ error: 'Sale not found' });
      const b = req.body || {};
      const name = opt(b.customer_name);
      const phone = opt(b.customer_phone);
      transaction(() => {
        db.prepare(
          'UPDATE sales SET customer_name = ?, customer_phone = ?, payment_method = ?, payment_ref = ?, note = ? WHERE id = ?',
        ).run(name, phone, opt(b.payment_method), opt(b.payment_ref), opt(b.note), sale.id);
        if (sale.debt_id && name)
          db.prepare('UPDATE debts SET person = ?, phone = ? WHERE id = ?').run(
            name,
            phone,
            sale.debt_id,
          );
      });
      logActivity(req.user, 'Updated sale', sale.receipt_no);
      res.json(getSaleFull(sale.id, req.user));
    }),
  );

  // Delete a sale for good: it is voided first (products back in stock, credit removed).
  app.delete(
    '/api/sales/:id',
    feature('sales'),
    perm('sales', 'edit'),
    wrap((req, res) => {
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(req.params.id);
      if (!sale) return res.json({ ok: true });
      transaction(() => {
        if (!sale.voided) voidSaleTx(sale, req.user);
        db.prepare(
          'DELETE FROM warranty_claims WHERE sale_item_id IN (SELECT id FROM sale_items WHERE sale_id = ?)',
        ).run(sale.id);
        db.prepare('UPDATE tradeins SET sale_id = NULL WHERE sale_id = ?').run(sale.id);
        db.prepare('UPDATE online_orders SET sale_id = NULL WHERE sale_id = ?').run(sale.id);
        db.prepare(
          'DELETE FROM installment_schedule WHERE plan_id IN (SELECT id FROM installments WHERE sale_id = ?)',
        ).run(sale.id);
        db.prepare('DELETE FROM installments WHERE sale_id = ?').run(sale.id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(sale.id);
        db.prepare('DELETE FROM sales WHERE id = ?').run(sale.id);
      });
      logActivity(req.user, 'Deleted sale', `${sale.receipt_no}: ${sale.total}`);
      res.json({ ok: true });
    }),
  );

  /* ---------- trade-ins ---------- */
  app.get('/api/tradeins', feature('tradeins'), perm('tradeins', 'view'), (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT t.*, s.receipt_no, st.quantity AS in_stock_qty FROM tradeins t
      LEFT JOIN sales s ON s.id = t.sale_id LEFT JOIN stock st ON st.id = t.item_id
      ORDER BY t.id DESC LIMIT 500
    `,
        )
        .all()
        .map(({ image, ...r }) => ({ ...r, has_image: Boolean(image) })),
    );
  });
  // The photo as an image file, so the list stays light.
  app.get('/api/tradeins/:id/image', feature('tradeins'), perm('tradeins', 'view'), (req, res) => {
    const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(
      db.prepare('SELECT image FROM tradeins WHERE id = ?').get(req.params.id)?.image || '',
    );
    if (!m) return res.status(404).end();
    res
      .set('Content-Type', m[1])
      .set('Cache-Control', 'private, no-cache')
      .send(Buffer.from(m[2], 'base64'));
  });
  app.get('/api/tradeins/:id', feature('tradeins'), perm('tradeins', 'view'), (req, res) => {
    const t = db.prepare('SELECT * FROM tradeins WHERE id = ?').get(req.params.id);
    t ? res.json(t) : res.status(404).json({ error: 'Trade-in not found' });
  });
  // Add or change the photo and specs later; the Used stock item gets any details it is missing.
  app.put(
    '/api/tradeins/:id',
    feature('tradeins'),
    perm('tradeins', 'edit'),
    wrap((req, res) => {
      const t = db.prepare('SELECT * FROM tradeins WHERE id = ?').get(req.params.id);
      if (!t) return res.status(404).json({ error: 'Trade-in not found' });
      const info = tradeinInfo(req.body);
      transaction(() => {
        db.prepare(
          `UPDATE tradeins SET ${TRADEIN_COLS.map((c) => c + ' = ?').join(', ')} WHERE id = ?`,
        ).run(...TRADEIN_COLS.map((c) => info[c]), t.id);
        const item = t.item_id && getItem(t.item_id);
        if (item) fillStockDetails(item, info);
      });
      logActivity(req.user, 'Updated trade-in details', t.description);
      res.json({ ok: true });
    }),
  );

  // Delete a trade-in record. The device stays in stock as a Used item (delete it in Stock if needed).
  app.delete('/api/tradeins/:id', feature('tradeins'), perm('tradeins', 'edit'), (req, res) => {
    const t = db.prepare('SELECT * FROM tradeins WHERE id = ?').get(req.params.id);
    if (t) {
      db.prepare('DELETE FROM tradeins WHERE id = ?').run(t.id);
      logActivity(req.user, 'Deleted trade-in', t.description);
    }
    res.json({ ok: true });
  });

  /* ---------- warranty ---------- */
  // warranty certificate: the sale's items (no cost prices) and the customer's details
  app.get(
    '/api/warranty/certificate/:saleId',
    feature('warranty'),
    perm('warranty', 'view'),
    (req, res) => {
      const sale = db
        .prepare(
          `SELECT s.id, s.receipt_no, s.customer_name, s.customer_phone, s.created_at, s.voided,
                  c.address AS customer_address
           FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?`,
        )
        .get(req.params.saleId);
      if (!sale) return res.status(404).json({ error: 'Sale not found' });
      const items = db
        .prepare(
          `SELECT id, name, serial, qty, unit_price, warranty_months, warranty_until
           FROM sale_items WHERE sale_id = ? ORDER BY id`,
        )
        .all(sale.id);
      res.json({ ...sale, items });
    },
  );
  app.get('/api/warranty', feature('warranty'), perm('warranty', 'view'), (req, res) => {
    const q = String(req.query.q || '').trim();
    const like = `%${q}%`;
    const rows = db
      .prepare(
        `
      SELECT si.id, si.sale_id, si.name, si.serial, si.warranty_months, si.warranty_until, s.receipt_no, s.customer_name, s.customer_phone,
             s.created_at AS sold_on, (SELECT COUNT(*) FROM warranty_claims c WHERE c.sale_item_id = si.id) AS claims
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.voided = 0 AND si.warranty_until IS NOT NULL
        AND (? = '' OR COALESCE(si.serial,'') LIKE ? OR s.receipt_no LIKE ? OR COALESCE(s.customer_name,'') LIKE ?
             OR COALESCE(s.customer_phone,'') LIKE ? OR si.name LIKE ?)
      ORDER BY si.warranty_until DESC LIMIT 300
    `,
      )
      .all(q, like, like, like, like, like);
    const t = today();
    res.json(
      rows.map((r) => ({
        ...r,
        active: r.warranty_until >= t,
        days_left: Math.round((new Date(r.warranty_until) - new Date(t)) / 86400000),
      })),
    );
  });

  app.get('/api/warranty/claims', feature('warranty'), perm('warranty', 'view'), (req, res) => {
    res.json(
      db
        .prepare(
          `
      SELECT c.*, si.name, si.serial, si.warranty_until, s.receipt_no, s.customer_name, s.customer_phone
      FROM warranty_claims c JOIN sale_items si ON si.id = c.sale_item_id JOIN sales s ON s.id = si.sale_id
      ORDER BY CASE c.status WHEN 'open' THEN 0 ELSE 1 END, c.id DESC LIMIT 300
    `,
        )
        .all(),
    );
  });

  app.post(
    '/api/warranty/claims',
    feature('warranty'),
    perm('warranty', 'edit'),
    wrap((req, res) => {
      const si = db.prepare('SELECT * FROM sale_items WHERE id = ?').get(req.body.sale_item_id);
      if (!si) throw new Error('Sold item not found');
      db.prepare(
        'INSERT INTO warranty_claims (sale_item_id, issue, user_name) VALUES (?, ?, ?)',
      ).run(si.id, required(req.body.issue, 'Problem description'), req.user.name);
      logActivity(
        req.user,
        'Opened warranty claim',
        `${si.name}${si.serial ? ` (${si.serial})` : ''}`,
      );
      res.status(201).json({ ok: true });
    }),
  );

  app.put(
    '/api/warranty/claims/:id',
    feature('warranty'),
    perm('warranty', 'edit'),
    wrap((req, res) => {
      const status = req.body.status;
      if (!['open', 'resolved', 'rejected'].includes(status)) throw new Error('Invalid status');
      db.prepare(
        "UPDATE warranty_claims SET issue = COALESCE(?, issue), status = ?, resolution = ?, updated_at = datetime('now','localtime') WHERE id = ?",
      ).run(opt(req.body.issue), status, opt(req.body.resolution), req.params.id);
      logActivity(req.user, 'Updated warranty claim', `#${req.params.id}: ${status}`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/warranty/claims/:id',
    feature('warranty'),
    perm('warranty', 'edit'),
    (req, res) => {
      const r = db.prepare('DELETE FROM warranty_claims WHERE id = ?').run(req.params.id);
      if (r.changes) logActivity(req.user, 'Deleted warranty claim', `#${req.params.id}`);
      res.json({ ok: true });
    },
  );

  /* ---------- suppliers & purchases ---------- */
  const supplierFields = (b) => [
    required(b.name, 'Name'),
    opt(b.phone),
    opt(b.email),
    opt(b.address),
    opt(b.notes),
  ];

  app.get('/api/suppliers', feature('suppliers'), perm('suppliers', 'view'), (req, res) => {
    const rows = db
      .prepare(
        `
      SELECT su.*, (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = su.id) AS purchases_count,
             (SELECT COALESCE(SUM(p.total), 0) FROM purchases p WHERE p.supplier_id = su.id) AS total_bought
      FROM suppliers su ORDER BY su.name COLLATE NOCASE
    `,
      )
      .all();
    res.json(
      rows.map((s) => {
        const debts = db
          .prepare('SELECT debt_id FROM purchases WHERE supplier_id = ? AND debt_id IS NOT NULL')
          .all(s.id)
          .map((p) => getDebt(p.debt_id))
          .filter(Boolean);
        return { ...s, owed: round2(debts.reduce((t, d) => t + d.balance, 0)) };
      }),
    );
  });

  app.post(
    '/api/suppliers',
    feature('suppliers'),
    perm('suppliers', 'edit'),
    wrap((req, res) => {
      const r = db
        .prepare(
          'INSERT INTO suppliers (name, phone, email, address, notes) VALUES (?, ?, ?, ?, ?)',
        )
        .run(...supplierFields(req.body));
      logActivity(req.user, 'Added supplier', req.body.name);
      res.status(201).json({ id: Number(r.lastInsertRowid) });
    }),
  );

  app.put(
    '/api/suppliers/:id',
    feature('suppliers'),
    perm('suppliers', 'edit'),
    wrap((req, res) => {
      db.prepare(
        'UPDATE suppliers SET name=?, phone=?, email=?, address=?, notes=? WHERE id=?',
      ).run(...supplierFields(req.body), req.params.id);
      res.json({ ok: true });
    }),
  );

  app.delete('/api/suppliers/:id', feature('suppliers'), perm('suppliers', 'edit'), (req, res) => {
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
    if (s) {
      db.prepare('UPDATE purchases SET supplier_id = NULL WHERE supplier_id = ?').run(s.id);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(s.id);
      logActivity(req.user, 'Deleted supplier', s.name);
    }
    res.json({ ok: true });
  });

  app.get('/api/purchases', feature('suppliers'), perm('suppliers', 'view'), (req, res) => {
    const rows = db
      .prepare(
        `
      SELECT p.*, (SELECT COALESCE(SUM(qty), 0) FROM purchase_items WHERE purchase_id = p.id) AS items_count
      FROM purchases p ORDER BY p.id DESC LIMIT 500
    `,
      )
      .all();
    res.json(
      rows.map((p) => {
        const d = p.debt_id ? getDebt(p.debt_id) : null;
        return { ...p, balance: d ? d.balance : round2(p.total - p.paid) };
      }),
    );
  });

  app.get('/api/purchases/:id', feature('suppliers'), perm('suppliers', 'view'), (req, res) => {
    const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    res.json({
      ...p,
      items: db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(p.id),
    });
  });

  app.post(
    '/api/purchases',
    feature('suppliers'),
    perm('suppliers', 'edit'),
    wrap(async (req, res) => {
      const b = req.body;
      const f = getFeatures();
      if (!Array.isArray(b.items) || !b.items.length) throw new Error('Add at least one item');
      let supplier = b.supplier_id
        ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(b.supplier_id)
        : null;
      if (!supplier) {
        const name = required(b.supplier_name, 'Supplier');
        const r = db.prepare('INSERT INTO suppliers (name) VALUES (?)').run(name);
        supplier = { id: Number(r.lastInsertRowid), name };
      }
      const date = opt(b.purchase_date) || today();

      const id = transaction(() => {
        const lines = b.items.map((l) => {
          // a product typed in by hand: on the purchase only, or put in Stock as a new product
          if (!l.item_id) {
            const name = required(l.name, 'Name of the custom product').slice(0, 200);
            const line = {
              item: { id: null, name },
              qty: num(l.qty, `Quantity of ${name}`, { min: 0.0001 }),
              cost: num(l.unit_cost, `Cost of ${name}`),
              serials: null,
            };
            if (!l.to_stock) return line;
            if (!can(req.user, 'stock', 'edit'))
              throw new Error("You don't have edit access to stock, so you can't add a new product to it");
            if (db.prepare('SELECT 1 FROM stock WHERE name = ? COLLATE NOCASE').get(name))
              throw new Error(`"${name}" is already in Stock. Pick it from the search box instead.`);
            // the details typed in for Stock (brand, category, specs, photo…): the same as Stock › Add product
            const details = l.details && typeof l.details === 'object' ? l.details : {};
            const price = canSeePrice(req.user)
              ? num(l.unit_price ?? details.unit_price, `Selling price of ${name}`, { min: 0.01 })
              : 0;
            const tracked = f.serials && details.track_serials && details.track_serials !== '0';
            const serials = tracked ? parseSerials(details.serials) : null;
            if (tracked && !serials.length)
              throw new Error(`Enter the serial numbers for ${name} (one per line)`);
            const item = newStockItem({ ...details, name }, req.user, { cost: line.cost, price });
            return serials ? { ...line, item, qty: serials.length, serials } : { ...line, item };
          }
          const item = getItem(l.item_id);
          if (!item) throw new Error('Choose a product for every line');
          const cost = num(l.unit_cost, `Cost of ${item.name}`);
          if (f.serials && item.track_serials) {
            const serials = parseSerials(l.serials);
            if (!serials.length)
              throw new Error(`Enter the serial numbers for ${item.name} (one per line)`);
            return { item, qty: serials.length, cost, serials };
          }
          return {
            item,
            qty: num(l.qty, `Quantity of ${item.name}`, { min: 0.0001 }),
            cost,
            serials: null,
          };
        });
        const total = round2(lines.reduce((t, l) => t + l.qty * l.cost, 0));
        // "Pending": nothing paid now, the whole purchase is owed to the supplier (Loans)
        const pendingPay = String(b.payment_method || '').trim().toLowerCase() === 'pending';
        const paid = pendingPay
          ? 0
          : round2(Math.min(b.paid === '' || b.paid == null ? total : num(b.paid, 'Amount paid'), total));
        const balance = round2(total - paid);
        if (balance > 0) required(b.due_date, 'Due date for the unpaid balance');

        const r = db
          .prepare(
            `
        INSERT INTO purchases (ref_no, supplier_id, supplier_name, purchase_date, total, paid, note, user_name, payment_method)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            opt(b.ref_no),
            supplier.id,
            supplier.name,
            date,
            total,
            paid,
            opt(b.note),
            req.user.name,
            opt(b.payment_method)?.slice(0, 60) ?? 'Cash', // cash book: where the money came from
          );
        const pid = Number(r.lastInsertRowid);
        const ref = opt(b.ref_no) || `P-${String(pid).padStart(5, '0')}`;
        if (!opt(b.ref_no))
          db.prepare('UPDATE purchases SET ref_no = ? WHERE id = ?').run(ref, pid);

        for (const l of lines) {
          db.prepare(
            'INSERT INTO purchase_items (purchase_id, item_id, name, qty, unit_cost, serials) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            pid,
            l.item.id,
            l.item.name,
            l.qty,
            l.cost,
            l.serials ? l.serials.join('\n') : null,
          );
          if (!l.item.id) continue; // not a stock product: nothing goes into stock
          if (l.serials)
            addSerials(l.item, l.serials, { cost: l.cost, source: `Purchase (${ref})` });
          db.prepare(
            "UPDATE stock SET quantity = quantity + ?, cost_price = ?, updated_at = datetime('now') WHERE id = ?",
          ).run(l.qty, l.cost, l.item.id);
          recordMovement(getItem(l.item.id), l.qty, `Purchase (${ref})`, req.user);
        }
        if (balance > 0) {
          const d = db
            .prepare(
              `
          INSERT INTO debts (kind, person, phone, amount, start_date, due_date, notes) VALUES ('loan', ?, ?, ?, ?, ?, ?)
        `,
            )
            .run(
              supplier.name,
              supplier.phone || null,
              balance,
              date,
              b.due_date,
              `Purchase ${ref}`,
            );
          db.prepare('UPDATE purchases SET debt_id = ? WHERE id = ?').run(
            Number(d.lastInsertRowid),
            pid,
          );
        }
        logActivity(
          req.user,
          'Recorded purchase',
          `${ref} from ${supplier.name}: ${total}${balance > 0 ? ` (${balance} owed)` : ''}`,
        );
        return pid;
      });
      res.status(201).json({ id });
    }),
  );

  // Edit a purchase's details (reference, date, payment method, note). Its products are changed by deleting it and
  // recording it again.
  app.put(
    '/api/purchases/:id',
    feature('suppliers'),
    perm('suppliers', 'edit'),
    wrap((req, res) => {
      const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
      if (!p) return res.status(404).json({ error: 'Purchase not found' });
      const b = req.body || {};
      const date = required(b.purchase_date, 'Date');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date is not valid');
      const was = p.payment_method || 'Cash';
      const method = opt(b.payment_method)?.slice(0, 60) ?? was;
      db.prepare(
        'UPDATE purchases SET ref_no = ?, purchase_date = ?, note = ?, payment_method = ? WHERE id = ?',
      ).run(opt(b.ref_no) || p.ref_no, date, opt(b.note), method, p.id);
      logActivity(
        req.user,
        'Updated purchase',
        p.ref_no + (method !== was ? `: paid with ${was} → ${method}` : ''),
      );
      res.json({ ok: true });
    }),
  );

  // Delete a purchase: its quantities come back out of stock, its serial numbers are removed and the
  // unpaid balance owed to the supplier is deleted.
  app.delete(
    '/api/purchases/:id',
    feature('suppliers'),
    perm('suppliers', 'edit'),
    wrap((req, res) => {
      const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
      if (!p) return res.json({ ok: true });
      const items = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(p.id);
      transaction(() => {
        for (const l of items) {
          const item = l.item_id && getItem(l.item_id);
          if (!item) continue; // the product was deleted from stock
          const serials = l.serials ? parseSerials(l.serials) : [];
          for (const sn of serials) {
            const row = db
              .prepare('SELECT * FROM serials WHERE serial = ? AND item_id = ?')
              .get(sn, item.id);
            if (row && row.status !== 'in_stock')
              throw new Error(`${item.name} ${sn} from this purchase was already sold. Void that sale first.`);
            if (row) db.prepare('DELETE FROM serials WHERE id = ?').run(row.id);
          }
          const qty = l.qty;
          if (qty > item.quantity)
            throw new Error(
              `Only ${item.quantity} ${item.name} left in stock, but this purchase added ${l.qty}. Some were already sold.`,
            );
          db.prepare(
            "UPDATE stock SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?",
          ).run(qty, item.id);
          recordMovement(getItem(item.id), -qty, `Purchase ${p.ref_no} deleted`, req.user);
        }
        if (p.debt_id) {
          db.prepare('DELETE FROM payments WHERE debt_id = ?').run(p.debt_id);
          db.prepare('DELETE FROM debts WHERE id = ?').run(p.debt_id);
        }
        db.prepare('DELETE FROM purchase_items WHERE purchase_id = ?').run(p.id);
        db.prepare('DELETE FROM purchases WHERE id = ?').run(p.id);
      });
      logActivity(req.user, 'Deleted purchase', `${p.ref_no}: ${p.total}`);
      res.json({ ok: true });
    }),
  );

  /* ---------- proforma invoices & delivery notes (same fields) ---------- */
  const docOut = (p) => {
    let items = [];
    try {
      items = JSON.parse(p.items);
    } catch {}
    return { ...p, items, subtotal: p.subtotal ?? p.total };
  };
  const TAX_MODES = ['none', 'added', 'included'];

  /** Validated document fields from a request body. `withTax` = proformas only. */
  function docFields(b, { withTax, what }) {
    const list = Array.isArray(b.items) ? b.items : [];
    const items = list
      .filter((i) => String(i?.description || '').trim())
      .map((i, n) => ({
        description: String(i.description).trim().slice(0, 500),
        qty: num(i.qty, `Quantity on line ${n + 1}`, { min: 0.01 }),
        unit_price: num(i.unit_price ?? 0, `Unit price on line ${n + 1}`, { min: 0 }),
      }));
    if (!items.length) throw new Error('Add at least one item');
    if (items.length > 100) throw new Error(`A ${what} can have at most 100 lines`);
    const issued = required(b.issued_on, 'Date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issued)) throw new Error('Date is not valid');
    const subtotal = round2(items.reduce((t, i) => t + i.qty * i.unit_price, 0));
    // added: tax on top of the prices · included: prices already contain the tax · none: no tax line
    const mode = withTax && TAX_MODES.includes(b.tax_mode) ? b.tax_mode : 'none';
    const rate =
      mode === 'none'
        ? 0
        : num(
            b.tax_rate === '' || b.tax_rate == null ? getSetting('tax_rate', '18') : b.tax_rate,
            'Tax rate',
            { min: 0 },
          );
    if (rate > 100) throw new Error('Tax rate must be between 0 and 100');
    const tax =
      mode === 'added'
        ? round2((subtotal * rate) / 100)
        : mode === 'included'
          ? round2((subtotal * rate) / (100 + rate))
          : 0;
    return {
      client_name: required(b.client_name, 'Client name').slice(0, 200),
      client_tin: (opt(b.client_tin) || '').slice(0, 100) || null,
      issued_on: issued,
      items: JSON.stringify(items),
      conditions:
        String(b.conditions || '')
          .trim()
          .slice(0, 3000) || null,
      note: (opt(b.note) || '').slice(0, 1000) || null,
      subtotal,
      total: mode === 'added' ? round2(subtotal + tax) : subtotal,
      client_phone: (opt(b.client_phone) || '').slice(0, 60) || null,
      client_location: (opt(b.client_location) || '').slice(0, 200) || null,
      ...(withTax
        ? {
            tax_mode: mode,
            tax_rate: rate,
            tax_amount: tax,
            // new proformas: the 1st book or Smart Hub (the 2nd–4th books were removed; old ones keep theirs)
            template: ['classic', 'smarthub'].includes(b.template)
              ? b.template
              : 'classic',
            rfq_ref: (opt(b.rfq_ref) || '').slice(0, 100) || null,
            validity: (opt(b.validity) || '').slice(0, 100) || null,
          }
        : { proforma_no: (opt(b.proforma_no) || '').slice(0, 40) || null }),
    };
  }

  /** Max Computer proformas use PF. Extra company books use their own prefix and running number. */
  function docNumber(table, prefix, company, id) {
    if (!company || company === 'classic') return `${prefix}-${String(id).padStart(5, '0')}`;
    let c = {};
    try {
      c = JSON.parse(getSetting('pf_company_' + company) || '{}');
    } catch {}
    const pre =
      c.prefix ||
      (company === 'modern' ? 'P2' : company === 'corporate' ? 'P3' : company === 'khali' ? 'MC' : company === 'smarthub' ? 'SH' : 'P5');
    let n = Number(getSetting('pf_seq_' + company, '0')) || 0;
    let number;
    do {
      n += 1;
      number = `${pre}-${String(n).padStart(4, '0')}`;
    } while (db.prepare(`SELECT 1 FROM ${table} WHERE number = ?`).get(number));
    setSetting('pf_seq_' + company, String(n));
    return number;
  }

  function docRoutes({ path, table, prefix, module, what, withTax, guard = [] }) {
    const label = what[0].toUpperCase() + what.slice(1);
    const get = (id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);

    app.get(`/api/${path}`, ...guard, perm(module, 'view'), (req, res) => {
      const from = req.query.from || '0000-01-01';
      const to = req.query.to || '9999-12-31';
      const q = `%${String(req.query.q || '').trim()}%`;
      // proformas: filter by the selected company book
      const company = withTax
        ? ['modern', 'corporate', 'khali', 'smarthub'].includes(req.query.company)
          ? req.query.company
          : 'classic'
        : null;
      res.json(
        db
          .prepare(
            `SELECT * FROM ${table} WHERE issued_on BETWEEN ? AND ?
        AND (number LIKE ? OR client_name LIKE ? OR COALESCE(client_tin,'') LIKE ? OR items LIKE ?)
        ${company ? "AND COALESCE(template, 'classic') = ?" : ''}
        ORDER BY issued_on DESC, id DESC`,
          )
          .all(from, to, q, q, q, q, ...(company ? [company] : []))
          .map(docOut),
      );
    });

    app.get(`/api/${path}/:id`, ...guard, perm(module, 'view'), (req, res) => {
      const p = get(req.params.id);
      p ? res.json(docOut(p)) : res.status(404).json({ error: `${label} not found` });
    });

    app.post(
      `/api/${path}`,
      ...guard,
      perm(module, 'edit'),
      wrap((req, res) => {
        const f = docFields(req.body, { withTax, what });
        const cols = Object.keys(f);
        const id = transaction(() => {
          const r = db
            .prepare(
              `INSERT INTO ${table} (${cols.join(', ')}, user_name) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
            )
            .run(...Object.values(f), req.user.name);
          const pid = Number(r.lastInsertRowid);
          db.prepare(`UPDATE ${table} SET number = ? WHERE id = ?`).run(
            docNumber(table, prefix, f.template, pid),
            pid,
          );
          return pid;
        });
        const p = docOut(get(id));
        logActivity(req.user, `Created ${what}`, `${p.number} for ${p.client_name}: ${p.total}`);
        res.status(201).json(p);
      }),
    );

    app.put(
      `/api/${path}/:id`,
      ...guard,
      perm(module, 'edit'),
      wrap((req, res) => {
        const before = get(req.params.id);
        if (!before) return res.status(404).json({ error: `${label} not found` });
        const f = docFields(req.body, { withTax, what });
        if (withTax) f.template = before.template || 'classic'; // a proforma stays with its company
        db.prepare(
          `UPDATE ${table} SET ${Object.keys(f)
            .map((c) => `${c}=?`)
            .join(', ')}, updated_at=datetime('now','localtime') WHERE id=?`,
        ).run(...Object.values(f), before.id);
        logActivity(req.user, `Updated ${what}`, `${before.number} for ${f.client_name}`);
        res.json(docOut(get(before.id)));
      }),
    );

    app.delete(`/api/${path}/:id`, ...guard, perm(module, 'edit'), (req, res) => {
      const p = get(req.params.id);
      if (p) {
        db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(p.id);
        logActivity(req.user, `Deleted ${what}`, `${p.number} for ${p.client_name}`);
      }
      res.json({ ok: true });
    });
  }

  docRoutes({
    path: 'proformas',
    table: 'proformas',
    prefix: 'PF',
    module: 'proformas',
    what: 'proforma',
    withTax: true,
  });
  docRoutes({
    path: 'deliveries',
    table: 'deliveries',
    prefix: 'DN',
    module: 'deliveries',
    what: 'delivery note',
    withTax: false,
  });

  /* ---------- payroll: paid salaries are kept in the business expense ledger ---------- */
  const payrollFields = (b) => {
    const period = required(b.period, 'Pay period');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
      throw new Error('Pay period must be a month in YYYY-MM format');
    return [
      required(b.employee_name, 'Employee name'),
      opt(b.phone),
      opt(b.position),
      period,
      opt(b.payment_timing),
      num(b.amount, 'Salary', { min: 0.01 }),
    ];
  };
  const payrollById = (id) =>
    db.prepare('SELECT * FROM payroll WHERE id = ? AND is_deleted = 0').get(id);
  const samePayrollEmployee = (a, b) => {
    // Compare the last 9 digits so 0788123456 and +250788123456 match.
    const phoneA = String(a.phone || '').replace(/\D/g, '').slice(-9);
    const phoneB = String(b.phone || '').replace(/\D/g, '').slice(-9);
    return phoneA && phoneB
      ? phoneA === phoneB
      : String(a.employee_name || '').trim().toLowerCase() ===
          String(b.employee_name || '').trim().toLowerCase();
  };
  const payrollExpenseDescription = (row) =>
    `Salary: ${row.employee_name}${row.position ? ` (${row.position})` : ''}`;
  const payrollMExpenseById = (id) =>
    db.prepare('SELECT * FROM payroll_expenses WHERE id = ? AND is_deleted = 0').get(id);
  const defaultMExpenses = [
    {
      template_key: 'electricity',
      date_timing: 'Every month',
      description: 'Buy Electric power',
      payee: 'Munyemana placide',
      contact: '07683307916',
      amount: 200000,
    },
    {
      template_key: 'rent',
      date_timing: '01,10,2026; After 5 months',
      description: 'Rent',
      payee: 'YUSSA house',
      contact: '44296341636',
      amount: 1600000,
    },
    {
      template_key: 'transport',
      date_timing: 'PER N',
      description: 'MISERANUS - ANT TRANSPORTY',
      payee: 'Not provided',
      contact: null,
      amount: 70000,
    },
    {
      template_key: 'saving',
      date_timing: '4,5,EVERYMONTH2026',
      description: 'SAVING IKIBINA',
      payee: 'SETH UWITONZE',
      contact: '0788852618',
      amount: 200000,
    },
  ];
  const payrollMExpenseFields = (body) => [
    required(body.period, 'Pay period'),
    required(body.date_timing, 'Date / timing'),
    required(body.description, 'Expense description'),
    opt(body.payee),
    opt(body.contact),
    num(body.amount, 'Amount', { min: 0.01 }),
    opt(body.reference),
    opt(body.payment_method),
  ];
  const payrollMExpenseDescription = (row) =>
    [
      `M-expense: ${row.description} (${row.date_timing})`,
      row.payee && `Payee: ${row.payee}`,
      row.contact && `Contact: ${row.contact}`,
      row.reference && `Reference: ${row.reference}`,
    ]
      .filter(Boolean)
      .join(' · ');
  // How much is paid now: the full amount, or part of it (the rest stays as a new pending entry).
  const payNowAmount = (body, full) => {
    if (body.amount === undefined || body.amount === null || body.amount === '') return full;
    const amount = Math.round(num(body.amount, 'Amount paid now', { min: 0.01 }) * 100) / 100;
    if (amount > full + 0.001) throw new Error('You cannot pay more than the amount due');
    return Math.min(amount, full);
  };
  const isPart = (amount, full) => full - amount > 0.001;
  const restOf = (amount, full) => Math.round((full - amount) * 100) / 100;

  const validExpenseDate = (value, label = 'Date') => {
    const date = required(value, label);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date
    )
      throw new Error('Date must be a valid date');
    return date;
  };

  app.get(
    '/api/payroll/m-expenses',
    feature('expenses'),
    perm('expenses', 'view'),
    (req, res) => {
      const period = req.query.period;
      if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
        return res.status(400).json({ error: 'Pay period must be a month in YYYY-MM format' });
      res.json(
        db
          .prepare(
            `SELECT * FROM payroll_expenses
             WHERE period = ? AND is_deleted = 0 ORDER BY id`,
          )
          .all(period),
      );
    },
  );

  app.post(
    '/api/payroll/m-expenses/defaults',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const period = required(req.body.period, 'Pay period');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
        throw new Error('Pay period must be a month in YYYY-MM format');
      const created = transaction(() => {
        const existing = new Set(
          db
            .prepare('SELECT template_key FROM payroll_expenses WHERE period = ?')
            .all(period)
            .map((row) => row.template_key)
            .filter(Boolean),
        );
        const insert = db.prepare(
          `INSERT INTO payroll_expenses
            (period, spent_on, date_timing, description, payee, contact, amount, template_key, user_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        let count = 0;
        for (const row of defaultMExpenses) {
          if (existing.has(row.template_key)) continue;
          insert.run(
            period,
            `${period}-01`,
            row.date_timing,
            row.description,
            row.payee,
            row.contact,
            row.amount,
            row.template_key,
            req.user.name,
          );
          count++;
        }
        return count;
      });
      if (created)
        logActivity(req.user, 'Created monthly M-expense defaults', `${created} entries (${period})`);
      res.json({ created });
    }),
  );

  app.post(
    '/api/payroll/m-expenses',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const fields = payrollMExpenseFields(req.body);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fields[0]))
        throw new Error('Pay period must be a month in YYYY-MM format');
      const result = db
        .prepare(
          `INSERT INTO payroll_expenses
            (period, spent_on, date_timing, description, payee, contact, amount, reference, payment_method, user_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(fields[0], `${fields[0]}-01`, ...fields.slice(1), req.user.name);
      logActivity(req.user, 'Added monthly payroll expense', `${fields[2]}: ${fields[5]}`);
      res.status(201).json({ id: result.lastInsertRowid });
    }),
  );

  app.put(
    '/api/payroll/m-expenses/:id',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = payrollMExpenseById(req.params.id);
      if (!row) return res.status(404).json({ error: 'M-expense not found' });
      const fields = payrollMExpenseFields(req.body);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fields[0]))
        throw new Error('Pay period must be a month in YYYY-MM format');
      if (row.status === 'paid' && !fields[7])
        throw new Error('Payment method is required for a paid M-expense');
      transaction(() => {
        db.prepare(
          `UPDATE payroll_expenses SET period=?, spent_on=?, date_timing=?, description=?, payee=?,
            contact=?, amount=?, reference=?, payment_method=?, updated_at=datetime('now','localtime')
           WHERE id=?`,
        ).run(fields[0], `${fields[0]}-01`, ...fields.slice(1), row.id);
        if (row.expense_id) {
          const result = db
            .prepare(
              `UPDATE expenses SET amount=?, description=?, payment_method=?
               WHERE id=? AND scope='business'`,
            )
            .run(
              fields[5],
              payrollMExpenseDescription({
                date_timing: fields[1],
                description: fields[2],
                payee: fields[3],
                contact: fields[4],
                reference: fields[6],
              }),
              fields[7],
              row.expense_id,
            );
          if (!result.changes) throw new Error('The linked M-expense could not be updated');
        }
      });
      logActivity(req.user, 'Updated monthly payroll expense', `#${row.id}`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/payroll/m-expenses/:id/pay',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = payrollMExpenseById(req.params.id);
      if (!row) return res.status(404).json({ error: 'M-expense not found' });
      if (row.status === 'paid')
        return res.status(409).json({ error: 'This M-expense is already paid' });
      const paidOn = validExpenseDate(req.body.paid_on, 'Payment date');
      const paymentMethod = required(req.body.payment_method, 'Payment method');
      const amount = payNowAmount(req.body, row.amount);
      const part = isPart(amount, row.amount);
      const rest = restOf(amount, row.amount);
      const expenseId = transaction(() => {
        if (part) {
          // the rest stays to pay later, as its own pending M-expense
          db.prepare(
            `INSERT INTO payroll_expenses
              (period, spent_on, date_timing, description, payee, contact, amount, reference, user_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            row.period,
            row.spent_on,
            `${row.date_timing} · rest (part paid ${paidOn})`,
            row.description,
            row.payee,
            row.contact,
            rest,
            row.reference,
            req.user.name,
          );
        }
        const expense = db
          .prepare(
            `INSERT INTO expenses
              (spent_on, category, amount, description, payment_method, user_name, scope)
             VALUES (?, 'M-expense', ?, ?, ?, ?, 'business')`,
          )
          .run(
            paidOn,
            amount,
            payrollMExpenseDescription(row) + (part ? ' · part payment' : ''),
            paymentMethod,
            req.user.name,
          );
        db.prepare(
          `UPDATE payroll_expenses SET status='paid', paid_on=?, payment_method=?, expense_id=?, amount=?,
            updated_at=datetime('now','localtime') WHERE id=?`,
        ).run(paidOn, paymentMethod, expense.lastInsertRowid, amount, row.id);
        return expense.lastInsertRowid;
      });
      logActivity(
        req.user,
        'Paid monthly payroll expense',
        `${row.description}: ${amount}${part ? ` of ${row.amount} (${rest} left to pay)` : ''}`,
      );
      res.json({ ok: true, expense_id: expenseId, rest: part ? rest : 0 });
    }),
  );

  app.delete(
    '/api/payroll/m-expenses/:id',
    feature('expenses'),
    perm('expenses', 'edit'),
    (req, res) => {
      const row = payrollMExpenseById(req.params.id);
      if (row) {
        transaction(() => {
          db.prepare(
            `UPDATE payroll_expenses SET status='pending', paid_on=NULL, payment_method=NULL,
              expense_id=NULL, is_deleted=1, deleted_at=datetime('now','localtime'), deleted_by=?,
              updated_at=datetime('now','localtime') WHERE id=?`,
          ).run(req.user.name, row.id);
          if (row.expense_id)
            db.prepare("DELETE FROM expenses WHERE id=? AND scope='business'").run(row.expense_id);
        });
        logActivity(req.user, 'Deleted monthly payroll expense', `${row.description}: ${row.amount}`);
      }
      res.json({ ok: true });
    },
  );

  app.get('/api/payroll', feature('expenses'), perm('expenses', 'view'), (req, res) => {
    const period = req.query.period || null;
    if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
      return res.status(400).json({ error: 'Pay period must be a month in YYYY-MM format' });
    res.json(
      db
        .prepare(
          `SELECT p.*, e.spent_on AS expense_date
           FROM payroll p LEFT JOIN expenses e ON e.id = p.expense_id
           WHERE p.is_deleted = 0 AND (? IS NULL OR p.period = ?)
           ORDER BY p.period DESC, p.id DESC`,
        )
        .all(period, period),
    );
  });

  app.post(
    '/api/payroll/defaults',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const period = required(req.body.period, 'Pay period');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
        throw new Error('Pay period must be a month in YYYY-MM format');
      const created = transaction(() => {
        // deleted entries count too: someone deleted from this month is not added back
        const existing = db
          .prepare('SELECT employee_name, phone FROM payroll WHERE period = ?')
          .all(period);
        const source = db
          .prepare(
            `SELECT employee_name, phone, position, amount, payment_method
             FROM payroll WHERE period <> ? AND is_deleted = 0 ORDER BY period DESC, id DESC`,
          )
          .all(period);
        const defaults = [];
        for (const row of source) {
          if (existing.some((entry) => samePayrollEmployee(entry, row))) continue;
          if (defaults.some((entry) => samePayrollEmployee(entry, row))) continue;
          defaults.push(row);
        }
        if (!defaults.length) return 0;

        const insert = db.prepare(
          `INSERT INTO payroll
            (employee_name, phone, position, period, amount, user_name, payment_method)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const row of defaults)
          insert.run(
            row.employee_name,
            row.phone,
            row.position,
            period,
            row.amount,
            req.user.name,
            row.payment_method ?? null,
          );
        return defaults.length;
      });
      if (created)
        logActivity(req.user, 'Created monthly payroll defaults', `${created} entries (${period})`);
      res.json({ created });
    }),
  );

  app.post(
    '/api/payroll/import',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const input = req.body.rows;
      if (!Array.isArray(input) || !input.length)
        throw new Error('Choose a file containing payroll rows to import');
      if (input.length > 500) throw new Error('A single import can contain at most 500 payroll rows');
      const rows = input.map((row, index) => {
        try {
          const fields = payrollFields(row);
          return {
            employee_name: fields[0],
            phone: fields[1],
            position: fields[2],
            period: fields[3],
            payment_timing: fields[4],
            amount: fields[5],
            payment_method: opt(row.payment_method)?.slice(0, 60) ?? null,
          };
        } catch (error) {
          throw new Error(`Row ${index + 1}: ${error.message}`);
        }
      });

      const plan = () => {
        const existingByPeriod = new Map();
        const accepted = [];
        return rows.map((row, index) => {
          if (!existingByPeriod.has(row.period)) {
            existingByPeriod.set(
              row.period,
              db
                .prepare('SELECT employee_name, phone FROM payroll WHERE period = ? AND is_deleted = 0')
                .all(row.period),
            );
          }
          const existing = existingByPeriod.get(row.period);
          const matchesExisting = existing.some((entry) => samePayrollEmployee(entry, row));
          const matchesImport = accepted.some(
            (entry) => entry.period === row.period && samePayrollEmployee(entry, row),
          );
          if (!matchesExisting && !matchesImport) accepted.push(row);
          return {
            row: index + 1,
            employee_name: row.employee_name,
            phone: row.phone,
            position: row.position,
            period: row.period,
            amount: row.amount,
            skip: matchesExisting || matchesImport,
            reason: matchesExisting
              ? 'Already exists in this month'
              : matchesImport
                ? 'Duplicate in this file'
                : '',
          };
        });
      };

      if (req.body.preview) return res.json({ rows: plan() });
      const result = transaction(() => {
        const checked = plan();
        const insert = db.prepare(
          `INSERT INTO payroll
            (employee_name, phone, position, period, payment_timing, amount, user_name, payment_method)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        // no method in the file: use the one the employee had last time
        const earlier = db
          .prepare(
            `SELECT employee_name, phone, payment_method FROM payroll
             WHERE payment_method IS NOT NULL AND is_deleted = 0 ORDER BY period DESC, id DESC`,
          )
          .all();
        let added = 0;
        for (const item of checked) {
          if (item.skip) continue;
          const row = rows[item.row - 1];
          insert.run(
            row.employee_name,
            row.phone,
            row.position,
            row.period,
            row.payment_timing,
            row.amount,
            req.user.name,
            row.payment_method ??
              earlier.find((e) => samePayrollEmployee(e, row))?.payment_method ??
              null,
          );
          added++;
        }
        return {
          added,
          periods: [...new Set(rows.map((row) => row.period))],
          skipped: checked.filter((item) => item.skip),
        };
      });
      if (result.added)
        logActivity(req.user, 'Imported payroll entries', `${result.added} pending entries`);
      res.json(result);
    }),
  );

  app.post(
    '/api/payroll',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const fields = payrollFields(req.body);
      const result = db
        .prepare(
          `INSERT INTO payroll
            (employee_name, phone, position, period, payment_timing, amount, user_name, payment_method)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(...fields, req.user.name, opt(req.body.payment_method)?.slice(0, 60) ?? null);
      logActivity(
        req.user,
        'Added payroll entry',
        `${fields[0]}: ${fields[5]} (${fields[3]})`,
      );
      res.status(201).json({ id: result.lastInsertRowid });
    }),
  );

  app.put(
    '/api/payroll/:id',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = payrollById(req.params.id);
      if (!row) return res.status(404).json({ error: 'Payroll entry not found' });
      const fields = payrollFields(req.body);
      const method = opt(req.body.payment_method)?.slice(0, 60) ?? row.payment_method;
      if (row.status === 'paid' && !method) throw new Error('Payment method is required');
      transaction(() => {
        db.prepare(
          `UPDATE payroll SET employee_name=?, phone=?, position=?, period=?,
            payment_timing=?, amount=?, payment_method=?, updated_at=datetime('now','localtime') WHERE id=?`,
        ).run(...fields, method, row.id);
        if (row.expense_id) {
          const result = db
            .prepare(
              'UPDATE expenses SET amount=?, description=?, payment_method=? WHERE id=? AND scope=?',
            )
            .run(fields[5], payrollExpenseDescription({
              employee_name: fields[0],
              position: fields[2],
            }), method, row.expense_id, 'business');
          if (!result.changes) throw new Error('The linked payroll expense could not be updated');
        }
      });
      logActivity(req.user, 'Updated payroll entry', `${fields[0]} (${fields[3]})`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/payroll/:id/pay',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = payrollById(req.params.id);
      if (!row) return res.status(404).json({ error: 'Payroll entry not found' });
      if (row.status === 'paid')
        return res.status(409).json({ error: 'This payroll entry is already paid' });
      const paidOn = required(req.body.paid_on, 'Payment date');
      const parsedDate = new Date(`${paidOn}T00:00:00Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(paidOn) ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== paidOn
      )
        throw new Error('Payment date must be a valid date');
      const paymentMethod = required(req.body.payment_method, 'Payment method');
      const reference = opt(req.body.reference);
      const amount = payNowAmount(req.body, row.amount);
      const part = isPart(amount, row.amount);
      const rest = restOf(amount, row.amount);
      const expenseId = transaction(() => {
        if (part) {
          // the rest of the salary stays to pay later, as its own pending entry
          db.prepare(
            `INSERT INTO payroll (employee_name, phone, position, period, payment_timing, amount, user_name, payment_method)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            row.employee_name,
            row.phone,
            row.position,
            row.period,
            `Rest of salary (part paid ${paidOn})`,
            rest,
            req.user.name,
            paymentMethod,
          );
        }
        const expense = db
          .prepare(
            `INSERT INTO expenses
              (spent_on, category, amount, description, payment_method, user_name, scope)
             VALUES (?, 'Payroll', ?, ?, ?, ?, 'business')`,
          )
          .run(
            paidOn,
            amount,
            payrollExpenseDescription(row) + (part ? ' · part payment' : ''),
            paymentMethod,
            req.user.name,
          );
        db.prepare(
          `UPDATE payroll SET status='paid', paid_on=?, payment_method=?, reference=?, amount=?,
            expense_id=?, updated_at=datetime('now','localtime') WHERE id=?`,
        ).run(paidOn, paymentMethod, reference, amount, expense.lastInsertRowid, row.id);
        return expense.lastInsertRowid;
      });
      logActivity(
        req.user,
        'Paid payroll entry',
        `${row.employee_name}: ${amount}${part ? ` of ${row.amount} (${rest} left to pay)` : ''}`,
      );
      res.json({ ok: true, expense_id: expenseId, rest: part ? rest : 0 });
    }),
  );

  app.post(
    '/api/payroll/:id/unpay',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = payrollById(req.params.id);
      if (!row) return res.status(404).json({ error: 'Payroll entry not found' });
      if (row.status !== 'paid')
        return res.status(409).json({ error: 'This payroll entry is not marked as paid' });
      transaction(() => {
        db.prepare(
          `UPDATE payroll SET status='pending', paid_on=NULL, reference=NULL,
            expense_id=NULL, updated_at=datetime('now','localtime') WHERE id=?`,
        ).run(row.id);
        db.prepare('DELETE FROM expenses WHERE id=? AND scope=?').run(row.expense_id, 'business');
      });
      logActivity(req.user, 'Reversed payroll payment', `${row.employee_name}: ${row.amount}`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/payroll/:id',
    feature('expenses'),
    perm('expenses', 'edit'),
    (req, res) => {
      const row = payrollById(req.params.id);
      if (!row) return res.json({ ok: true });
      if (row.status === 'paid')
        return res.status(409).json({ error: 'Mark this payroll entry unpaid before deleting it' });
      db.prepare(
        `UPDATE payroll SET is_deleted=1, deleted_at=datetime('now','localtime'), deleted_by=?,
          updated_at=datetime('now','localtime') WHERE id=?`,
      ).run(req.user.name, row.id);
      logActivity(
        req.user,
        'Deleted payroll entry',
        `${row.employee_name}: ${row.amount} (${row.period})`,
      );
      res.json({ ok: true });
    },
  );

  /* ---------- payroll: recently deleted salaries and M-expenses, restorable any time ---------- */
  app.get('/api/payroll/deleted', feature('expenses'), perm('expenses', 'edit'), (req, res) => {
    res.json({
      payroll: db
        .prepare(
          `SELECT * FROM payroll WHERE is_deleted = 1
           ORDER BY COALESCE(deleted_at, updated_at) DESC, id DESC`,
        )
        .all(),
      m_expenses: db
        .prepare(
          `SELECT * FROM payroll_expenses WHERE is_deleted = 1
           ORDER BY COALESCE(deleted_at, updated_at) DESC, id DESC`,
        )
        .all(),
    });
  });

  app.post(
    '/api/payroll/:id/restore',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = db
        .prepare('SELECT * FROM payroll WHERE id = ? AND is_deleted = 1')
        .get(req.params.id);
      if (!row) return res.status(404).json({ error: 'This entry is not in Recently deleted' });
      const twin = db
        .prepare('SELECT * FROM payroll WHERE period = ? AND is_deleted = 0')
        .all(row.period)
        .find((r) => samePayrollEmployee(r, row) && Math.abs(r.amount - row.amount) < 0.01);
      if (twin && !req.body?.force)
        return res.status(409).json({
          error: `${row.employee_name} already has ${row.amount} in payroll for ${row.period}.`,
          duplicate: true,
        });
      db.prepare(
        `UPDATE payroll SET is_deleted=0, deleted_at=NULL, deleted_by=NULL,
          updated_at=datetime('now','localtime') WHERE id=?`,
      ).run(row.id);
      logActivity(req.user, 'Restored payroll entry', `${row.employee_name}: ${row.amount} (${row.period})`);
      res.json({ ok: true, period: row.period });
    }),
  );

  app.post(
    '/api/payroll/m-expenses/:id/restore',
    feature('expenses'),
    perm('expenses', 'edit'),
    wrap((req, res) => {
      const row = db
        .prepare('SELECT * FROM payroll_expenses WHERE id = ? AND is_deleted = 1')
        .get(req.params.id);
      if (!row) return res.status(404).json({ error: 'This M-expense is not in Recently deleted' });
      db.prepare(
        `UPDATE payroll_expenses SET is_deleted=0, deleted_at=NULL, deleted_by=NULL,
          updated_at=datetime('now','localtime') WHERE id=?`,
      ).run(row.id);
      logActivity(req.user, 'Restored monthly payroll expense', `${row.description}: ${row.amount}`);
      res.json({ ok: true, period: row.period });
    }),
  );

  /* ---------- expenses: business (shop costs) and personal (admin only) ---------- */
  const expenseFields = (b) => [
    required(b.spent_on, 'Date'),
    opt(b.category) || 'Other',
    num(b.amount, 'Amount', { min: 0.01 }),
    opt(b.description),
    opt(b.payment_method),
  ];

  function expenseRoutes(path, scope, guard) {
    const tag = scope === 'personal' ? 'personal ' : '';
    app.get(path, ...guard('view'), (req, res) => {
      const from = req.query.from || '0000-01-01';
      const to = req.query.to || '9999-12-31';
      res.json(
        db
          .prepare(
            `SELECT e.*, p.id AS payroll_id FROM expenses e
             LEFT JOIN payroll p ON p.expense_id = e.id
             WHERE e.scope = ? AND e.spent_on BETWEEN ? AND ?
             ORDER BY e.spent_on DESC, e.id DESC`,
          )
          .all(scope, from, to),
      );
    });

    app.post(
      path,
      ...guard('edit'),
      wrap((req, res) => {
        const f = expenseFields(req.body);
        db.prepare(
          'INSERT INTO expenses (spent_on, category, amount, description, payment_method, user_name, scope) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(...f, req.user.name, scope);
        logActivity(req.user, `Added ${tag}expense`, tag ? f[1] : `${f[1]}: ${f[2]}`);
        res.status(201).json({ ok: true });
      }),
    );

    app.put(
      path + '/:id',
      ...guard('edit'),
      wrap((req, res) => {
        if (
          scope === 'business' &&
          db.prepare('SELECT id FROM payroll WHERE expense_id = ?').get(req.params.id)
        )
          return res
            .status(409)
            .json({ error: 'Manage this payroll expense from the Payroll tab.' });
        db.prepare(
          'UPDATE expenses SET spent_on=?, category=?, amount=?, description=?, payment_method=? WHERE id=? AND scope=?',
        ).run(...expenseFields(req.body), req.params.id, scope);
        logActivity(req.user, `Updated ${tag}expense`, `#${req.params.id}`);
        res.json({ ok: true });
      }),
    );

    app.delete(path + '/:id', ...guard('edit'), (req, res) => {
      const e = db
        .prepare('SELECT * FROM expenses WHERE id = ? AND scope = ?')
        .get(req.params.id, scope);
      if (e) {
        if (
          scope === 'business' &&
          db.prepare('SELECT id FROM payroll WHERE expense_id = ?').get(e.id)
        )
          return res
            .status(409)
            .json({ error: 'Manage this payroll expense from the Payroll tab.' });
        db.prepare('DELETE FROM expenses WHERE id = ?').run(e.id);
        logActivity(req.user, `Deleted ${tag}expense`, tag ? e.category : `${e.category}: ${e.amount}`);
      }
      res.json({ ok: true });
    });
  }

  expenseRoutes('/api/expenses', 'business', (level) => [
    feature('expenses'),
    perm('expenses', level),
  ]);
  expenseRoutes('/api/personal/expenses', 'personal', () => [requireAdmin]);

  return { createSale };
}
