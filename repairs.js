/*
 * Workshop: repair & service tickets, spare parts + quotes, installations (linked to online orders),
 * quality-control checklists, customer sign-off (signature or 4-digit OTP) and a warranty lookup.
 * Staff access: 'repairs' and 'installations' sections (set on the Staff page).
 */
import { randomInt, createHash } from 'node:crypto';
import { db, logActivity, recordMovement, transaction, today } from './db.js';
import { can, perm, requireAdmin } from './auth.js';
import { wrap, num, required, opt, round2 } from './util.js';

// Empty tables left by an earlier, removed version used another layout: replace them (only if empty).
{
  const cols = db
    .prepare('PRAGMA table_info(repair_tickets)')
    .all()
    .map((c) => c.name);
  if (
    cols.length &&
    !cols.includes('number') &&
    db.prepare('SELECT COUNT(*) AS n FROM repair_tickets').get().n === 0
  ) {
    db.exec(
      'DROP TABLE IF EXISTS repair_logs; DROP TABLE IF EXISTS repair_parts; DROP TABLE repair_tickets;',
    );
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS repair_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending_diagnostic',
    priority TEXT NOT NULL DEFAULT 'normal',
    device_type TEXT, device TEXT, serial TEXT,
    customer_name TEXT NOT NULL, phone TEXT, address TEXT,
    intake_notes TEXT, diagnosis TEXT,
    labor_hours REAL NOT NULL DEFAULT 0, labor_rate REAL NOT NULL DEFAULT 0,
    photos_before TEXT NOT NULL DEFAULT '[]', photos_after TEXT NOT NULL DEFAULT '[]',
    qc TEXT NOT NULL DEFAULT '{}',
    quote_status TEXT NOT NULL DEFAULT 'draft', quote_sent_at TEXT, quote_decided_at TEXT,
    signoff_method TEXT, signoff_name TEXT, signoff_signature TEXT, signed_at TEXT, otp_hash TEXT, otp_expires INTEGER,
    technician_name TEXT, created_by TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT, completed_at TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_repairs_status ON repair_tickets(status);
  CREATE TABLE IF NOT EXISTS repair_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
    item_id INTEGER, name TEXT NOT NULL, qty REAL NOT NULL, unit_price REAL NOT NULL DEFAULT 0, cost_price REAL NOT NULL DEFAULT 0,
    added_by TEXT, added_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS installations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT UNIQUE,
    title TEXT NOT NULL,
    order_id INTEGER, order_no TEXT,
    customer_name TEXT NOT NULL, phone TEXT, address TEXT,
    location TEXT NOT NULL DEFAULT 'onsite',
    scheduled_at TEXT NOT NULL, duration_min INTEGER NOT NULL DEFAULT 60,
    status TEXT NOT NULL DEFAULT 'scheduled',
    technician_name TEXT, notes TEXT,
    qc TEXT NOT NULL DEFAULT '{}',
    signoff_method TEXT, signoff_name TEXT, signoff_signature TEXT, signed_at TEXT, otp_hash TEXT, otp_expires INTEGER,
    created_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), updated_at TEXT, completed_at TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_installations_at ON installations(scheduled_at);
`);

export const TICKET_STATUSES = [
  'pending_diagnostic',
  'in_progress',
  'waiting_parts',
  'ready_pickup',
  'completed',
];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const INSTALL_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'];
export const QC = {
  repair: [
    'Physical inspection & cleaning',
    'Thermal paste checked / replaced',
    'OS & driver updates',
    'Stress test passed',
    'Ports, buttons & display tested',
    'Customer data intact',
  ],
  install: [
    'Device placed / mounted securely',
    'Power & cables tidy and safe',
    'Network / Wi-Fi connected',
    'Firmware / OS updated',
    'Function test done with customer',
    'Work area cleaned',
  ],
};

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const json = (v, d) => {
  try {
    return JSON.parse(v);
  } catch {
    return d;
  }
};
const nowLocal = () => db.prepare("SELECT datetime('now','localtime') AS t").get().t;
const waLink = (phone, text) => {
  const digits = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
};

/** QC values: 'pass' | 'na' (not applicable). Every item must have one before completion. */
function cleanQc(input, list) {
  const out = {};
  for (const k of list) if (['pass', 'na'].includes(input?.[k])) out[k] = input[k];
  return out;
}
const qcDone = (qc, list) => list.every((k) => qc[k] === 'pass' || qc[k] === 'na');
const signed = (row) => Boolean(row.signed_at);
function checkCanComplete(row, list) {
  if (!qcDone(json(row.qc, {}), list))
    throw new Error('Finish the quality-control checklist first (mark each item Passed or N/A)');
  if (!signed(row))
    throw new Error('The customer must sign off (signature or OTP) before the job is completed');
}

const photosIn = (v) => {
  const list = (Array.isArray(v) ? v : [])
    .filter((p) => typeof p === 'string' && p.startsWith('data:image/'))
    .slice(0, 4);
  if (list.some((p) => p.length > 500000)) throw new Error('A photo is too large');
  return JSON.stringify(list);
};

/* ---------------- tickets ---------------- */

const getTicket = (id) => db.prepare('SELECT * FROM repair_tickets WHERE id = ?').get(id);
function ticketOut(t, user, { full = false } = {}) {
  const parts = db
    .prepare('SELECT * FROM repair_parts WHERE ticket_id = ? ORDER BY id')
    .all(t.id)
    .map((p) => (user?.role === 'admin' ? p : { ...p, cost_price: undefined }));
  const partsTotal = round2(parts.reduce((s, p) => s + p.qty * p.unit_price, 0));
  const labor = round2(t.labor_hours * t.labor_rate);
  const before = json(t.photos_before, []);
  const after = json(t.photos_after, []);
  const { otp_hash, otp_expires, ...rest } = t;
  return {
    ...rest,
    qc: json(t.qc, {}),
    photos_before: full ? before : undefined,
    photos_after: full ? after : undefined,
    photo_count: before.length + after.length,
    signoff_signature: full ? t.signoff_signature : undefined,
    parts,
    parts_total: partsTotal,
    labor_total: labor,
    quote_total: round2(partsTotal + labor),
    otp_pending: Boolean(otp_hash && otp_expires > Date.now()),
  };
}

function ticketFields(b, before = {}) {
  const pick = (k, fn) => (b[k] === undefined ? before[k] : fn(b[k]));
  const text = (n) => (v) => (opt(v) || '').slice(0, n) || null;
  return {
    priority: pick('priority', (v) => (PRIORITIES.includes(v) ? v : 'normal')),
    device_type: pick('device_type', text(60)),
    device: pick('device', text(200)),
    serial: pick('serial', text(100)),
    customer_name: pick('customer_name', (v) => required(v, 'Customer name').slice(0, 200)),
    phone: pick('phone', text(40)),
    address: pick('address', text(300)),
    intake_notes: pick('intake_notes', text(3000)),
    diagnosis: pick('diagnosis', text(3000)),
    labor_hours: pick('labor_hours', (v) => num(v === '' ? 0 : v, 'Labor hours')),
    labor_rate: pick('labor_rate', (v) => num(v === '' ? 0 : v, 'Labor rate')),
    technician_name: pick('technician_name', text(120)),
    photos_before:
      b.photos_before === undefined ? (before.photos_before ?? '[]') : photosIn(b.photos_before),
    photos_after:
      b.photos_after === undefined ? (before.photos_after ?? '[]') : photosIn(b.photos_after),
    qc: b.qc === undefined ? (before.qc ?? '{}') : JSON.stringify(cleanQc(b.qc, QC.repair)),
  };
}

/* ---------------- shared sign-off (tickets + installations) ---------------- */

function signoffRoutes(app, { path, table, module, label, get }) {
  app.post(
    `/api/${path}/:id/otp`,
    perm(module, 'edit'),
    wrap((req, res) => {
      const row = get(req.params.id);
      if (!row) return res.status(404).json({ error: 'Not found' });
      if (!row.phone) throw new Error("Add the customer's phone number first");
      const code = String(randomInt(0, 10000)).padStart(4, '0');
      db.prepare(`UPDATE ${table} SET otp_hash = ?, otp_expires = ? WHERE id = ?`).run(
        sha(row.id + ':' + code),
        Date.now() + 15 * 60000,
        row.id,
      );
      logActivity(req.user, `Sent sign-off code (${label})`, `${row.number} to ${row.phone}`);
      res.json({
        ok: true,
        expires_in_min: 15,
        whatsapp: waLink(
          row.phone,
          `Max Computer Ltd: your job ${row.number} is finished. Your sign-off code is ${code}. Give this code to the technician only if you are happy with the work.`,
        ),
      });
    }),
  );

  app.post(
    `/api/${path}/:id/signoff`,
    perm(module, 'edit'),
    wrap((req, res) => {
      const row = get(req.params.id);
      if (!row) return res.status(404).json({ error: 'Not found' });
      const b = req.body;
      const name = required(b.name, 'Customer name for the sign-off').slice(0, 120);
      if (b.method === 'otp') {
        if (!row.otp_hash || row.otp_expires < Date.now())
          throw new Error('The code has expired. Send a new one.');
        if (sha(row.id + ':' + String(b.otp || '').trim()) !== row.otp_hash)
          throw new Error('Wrong code');
        db.prepare(
          `UPDATE ${table} SET signoff_method = 'otp', signoff_name = ?, signoff_signature = NULL, signed_at = ?, otp_hash = NULL WHERE id = ?`,
        ).run(name, nowLocal(), row.id);
      } else {
        const sig = String(b.signature || '');
        if (!/^data:image\/png;base64,/.test(sig) || sig.length > 300000)
          throw new Error('Please sign in the box first');
        db.prepare(
          `UPDATE ${table} SET signoff_method = 'signature', signoff_name = ?, signoff_signature = ?, signed_at = ? WHERE id = ?`,
        ).run(name, sig, nowLocal(), row.id);
      }
      logActivity(req.user, `Customer signed off (${label})`, `${row.number}: ${name}`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    `/api/${path}/:id/signoff`,
    perm(module, 'edit'),
    wrap((req, res) => {
      const row = get(req.params.id);
      if (!row) return res.status(404).json({ error: 'Not found' });
      if (row.status === 'completed') throw new Error('The job is completed; reopen it first');
      db.prepare(
        `UPDATE ${table} SET signoff_method = NULL, signoff_name = NULL, signoff_signature = NULL, signed_at = NULL WHERE id = ?`,
      ).run(row.id);
      res.json({ ok: true });
    }),
  );
}

/* ---------------- routes ---------------- */

export function registerRepairRoutes(app) {
  const canAnyWorkshop = (req, res, next) =>
    can(req.user, 'repairs') || can(req.user, 'installations')
      ? next()
      : res.status(403).json({ error: "You don't have access to the workshop" });

  app.get('/api/workshop/meta', canAnyWorkshop, (req, res) =>
    res.json({ statuses: TICKET_STATUSES, priorities: PRIORITIES, qc: QC }),
  );

  app.get('/api/workshop/summary', canAnyWorkshop, (req, res) => {
    const t = today();
    const d = new Date(t + 'T12:00:00');
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const weekStart = monday.toLocaleDateString('en-CA');
    const n = (sql, ...a) => db.prepare(sql).get(...a).n;
    res.json({
      activeRepairs: can(req.user, 'repairs')
        ? n("SELECT COUNT(*) AS n FROM repair_tickets WHERE status != 'completed'")
        : null,
      waitingParts: can(req.user, 'repairs')
        ? n("SELECT COUNT(*) AS n FROM repair_tickets WHERE status = 'waiting_parts'")
        : null,
      completedWeek: can(req.user, 'repairs')
        ? n(
            "SELECT COUNT(*) AS n FROM repair_tickets WHERE status = 'completed' AND substr(completed_at, 1, 10) >= ?",
            weekStart,
          )
        : null,
      installsToday: can(req.user, 'installations')
        ? n(
            "SELECT COUNT(*) AS n FROM installations WHERE status != 'cancelled' AND substr(scheduled_at, 1, 10) = ?",
            t,
          )
        : null,
      hasDemo:
        n(
          'SELECT (SELECT COUNT(*) FROM repair_tickets WHERE is_demo = 1) + (SELECT COUNT(*) FROM installations WHERE is_demo = 1) AS n',
        ) > 0,
    });
  });

  /* warranty lookup: was it bought here, and is it still under warranty? */
  app.get('/api/workshop/warranty', canAnyWorkshop, (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const t = today();
    const out = [];
    for (const r of db
      .prepare(
        `
      SELECT si.name, si.serial, si.warranty_until, s.receipt_no, s.created_at, s.customer_name, s.customer_phone
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.voided = 0 AND (si.serial = ? COLLATE NOCASE OR s.receipt_no = ? COLLATE NOCASE) ORDER BY s.id DESC LIMIT 20
    `,
      )
      .all(q, q)) {
      out.push({
        source: 'In-shop sale',
        ref: r.receipt_no,
        date: r.created_at.slice(0, 10),
        customer: r.customer_name,
        phone: r.customer_phone,
        product: r.name,
        serial: r.serial,
        warranty_until: r.warranty_until,
        under_warranty: Boolean(r.warranty_until && r.warranty_until >= t),
      });
    }
    const order = db
      .prepare('SELECT * FROM online_orders WHERE order_no = ? COLLATE NOCASE')
      .get(q);
    if (order) {
      for (const i of json(order.items, [])) {
        const item = i.id
          ? db.prepare('SELECT warranty_months FROM stock WHERE id = ?').get(i.id)
          : null;
        const months = item?.warranty_months || 0;
        let until = null;
        if (months) {
          const d = new Date(order.created_at.slice(0, 10) + 'T12:00:00');
          d.setMonth(d.getMonth() + months);
          until = d.toLocaleDateString('en-CA');
        }
        out.push({
          source: `Online order (${order.status})`,
          ref: order.order_no,
          date: order.created_at.slice(0, 10),
          customer: order.customer_name,
          phone: order.phone,
          product: i.name,
          serial: null,
          warranty_until: until,
          under_warranty: Boolean(until && until >= t && order.status !== 'cancelled'),
        });
      }
    }
    res.json(out);
  });

  /* spare parts lookup (stock, read-only here) */
  app.get('/api/workshop/parts', perm('repairs', 'view'), (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    res.json(
      db
        .prepare(
          `SELECT id, name, category, brand, model, quantity, unit, unit_price, track_serials FROM stock
      WHERE name LIKE ? OR COALESCE(category,'') LIKE ? OR COALESCE(brand,'') LIKE ? OR COALESCE(model,'') LIKE ? OR COALESCE(sku,'') LIKE ?
      ORDER BY quantity > 0 DESC, name COLLATE NOCASE LIMIT 60`,
        )
        .all(q, q, q, q, q),
    );
  });

  /* workshop stock count: customer devices in the workshop now, parts taken out for open jobs, and spare parts on hand */
  app.get('/api/workshop/stock', perm('repairs', 'view'), (req, res) => {
    const t = today();
    const devices = db
      .prepare(
        `SELECT id, number, status, priority, device_type, device, serial, customer_name, phone, technician_name, created_at,
        CAST(julianday(?) - julianday(substr(created_at, 1, 10)) AS INTEGER) AS days_in
      FROM repair_tickets WHERE status != 'completed' ORDER BY created_at`,
      )
      .all(t);
    const onJobs = db
      .prepare(
        `SELECT p.item_id, p.name, SUM(p.qty) AS qty, SUM(p.qty * p.unit_price) AS value, COUNT(DISTINCT p.ticket_id) AS jobs,
        GROUP_CONCAT(DISTINCT t.number) AS tickets
      FROM repair_parts p JOIN repair_tickets t ON t.id = p.ticket_id
      WHERE t.status != 'completed' GROUP BY COALESCE(p.item_id, p.name) ORDER BY p.name COLLATE NOCASE`,
      )
      .all()
      .map((r) => ({
        ...r,
        value: round2(r.value),
        tickets: (r.tickets || '').split(',').filter(Boolean),
      }));
    const spares = db
      .prepare(
        `SELECT s.id, s.name, s.category, s.brand, s.model, s.unit, s.quantity, s.low_threshold, s.unit_price, s.track_serials,
        COALESCE(SUM(CASE WHEN substr(p.added_at, 1, 10) >= date(?, '-30 days') THEN p.qty END), 0) AS used_30d,
        COALESCE(SUM(p.qty), 0) AS used_total, MAX(p.added_at) AS last_used
      FROM stock s LEFT JOIN repair_parts p ON p.item_id = s.id
      WHERE p.id IS NOT NULL OR s.id IN (SELECT item_id FROM stock_movements WHERE reason LIKE '%(workshop)')
      GROUP BY s.id ORDER BY s.quantity <= s.low_threshold DESC, s.name COLLATE NOCASE`,
      )
      .all(t);
    const byStatus = Object.fromEntries(
      TICKET_STATUSES.filter((s) => s !== 'completed').map((s) => [
        s,
        devices.filter((d) => d.status === s).length,
      ]),
    );
    const byType = {};
    for (const d of devices) {
      const k = d.device_type || 'Other';
      byType[k] = (byType[k] || 0) + 1;
    }
    res.json({
      devices,
      byStatus,
      byType,
      onJobs,
      spares,
      totals: {
        devices: devices.length,
        overdue: devices.filter((d) => d.days_in >= 7).length,
        partsOnJobs: round2(onJobs.reduce((s, r) => s + r.qty, 0)),
        partsValue: round2(onJobs.reduce((s, r) => s + r.value, 0)),
        lowSpares: spares.filter((s) => s.quantity <= s.low_threshold).length,
      },
    });
  });

  /* ---- tickets ---- */
  app.get('/api/repairs', perm('repairs', 'view'), (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const rows = db
      .prepare(
        `SELECT * FROM repair_tickets
      WHERE (number LIKE ? OR customer_name LIKE ? OR COALESCE(phone,'') LIKE ? OR COALESCE(serial,'') LIKE ? OR COALESCE(device,'') LIKE ?)
      ORDER BY CASE status WHEN 'completed' THEN 1 ELSE 0 END,
        CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, id DESC LIMIT 500`,
      )
      .all(q, q, q, q, q);
    res.json(rows.map((t) => ticketOut(t, req.user)));
  });

  app.get('/api/repairs/:id', perm('repairs', 'view'), (req, res) => {
    const t = getTicket(req.params.id);
    t
      ? res.json(ticketOut(t, req.user, { full: true }))
      : res.status(404).json({ error: 'Ticket not found' });
  });

  app.post(
    '/api/repairs',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const f = ticketFields(req.body);
      if (!f.technician_name) f.technician_name = req.user.name;
      const cols = Object.keys(f);
      const id = transaction(() => {
        const r = db
          .prepare(
            `INSERT INTO repair_tickets (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
          )
          .run(...Object.values(f), req.user.name);
        const tid = Number(r.lastInsertRowid);
        db.prepare('UPDATE repair_tickets SET number = ? WHERE id = ?').run(
          `RT-${String(tid).padStart(5, '0')}`,
          tid,
        );
        return tid;
      });
      const t = getTicket(id);
      logActivity(
        req.user,
        'Opened repair ticket',
        `${t.number}: ${t.device || t.device_type || 'device'} for ${t.customer_name}`,
      );
      res.status(201).json(ticketOut(t, req.user, { full: true }));
    }),
  );

  app.put(
    '/api/repairs/:id',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const before = getTicket(req.params.id);
      if (!before) return res.status(404).json({ error: 'Ticket not found' });
      const f = ticketFields(req.body, before);
      const status = req.body.status === undefined ? before.status : req.body.status;
      if (!TICKET_STATUSES.includes(status)) throw new Error('Invalid status');
      if (status === 'completed' && before.status !== 'completed')
        checkCanComplete({ ...before, qc: f.qc }, QC.repair);
      const completedAt = status === 'completed' ? before.completed_at || nowLocal() : null;
      db.prepare(
        `UPDATE repair_tickets SET ${Object.keys(f)
          .map((c) => `${c} = ?`)
          .join(', ')}, status = ?, completed_at = ?,
      updated_at = datetime('now','localtime') WHERE id = ?`,
      ).run(...Object.values(f), status, completedAt, before.id);
      if (status !== before.status)
        logActivity(
          req.user,
          'Repair status changed',
          `${before.number}: ${before.status} → ${status}`,
        );
      else logActivity(req.user, 'Updated repair ticket', before.number);
      res.json(ticketOut(getTicket(before.id), req.user, { full: true }));
    }),
  );

  app.delete(
    '/api/repairs/:id',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const t = getTicket(req.params.id);
      if (!t) return res.json({ ok: true });
      transaction(() => {
        if (t.status !== 'completed')
          for (const p of db.prepare('SELECT * FROM repair_parts WHERE ticket_id = ?').all(t.id))
            returnPart(p, t, req.user);
        db.prepare('DELETE FROM repair_parts WHERE ticket_id = ?').run(t.id);
        db.prepare('DELETE FROM repair_tickets WHERE id = ?').run(t.id);
      });
      logActivity(req.user, 'Deleted repair ticket', `${t.number} (${t.customer_name})`);
      res.json({ ok: true });
    }),
  );

  /* ---- parts & quote ---- */
  function returnPart(p, t, user) {
    if (!p.item_id) return;
    const item = db.prepare('SELECT * FROM stock WHERE id = ?').get(p.item_id);
    if (!item) return;
    db.prepare(
      "UPDATE stock SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?",
    ).run(p.qty, item.id);
    recordMovement(
      db.prepare('SELECT * FROM stock WHERE id = ?').get(item.id),
      p.qty,
      `Returned from repair ${t.number}`,
      user,
    );
  }
  const resetQuote = (t) => {
    if (t.quote_status !== 'draft')
      db.prepare(
        "UPDATE repair_tickets SET quote_status = 'draft', quote_sent_at = NULL, quote_decided_at = NULL WHERE id = ?",
      ).run(t.id);
  };

  app.post(
    '/api/repairs/:id/parts',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const t = getTicket(req.params.id);
      if (!t) return res.status(404).json({ error: 'Ticket not found' });
      if (t.status === 'completed') throw new Error('This job is completed');
      const item = db.prepare('SELECT * FROM stock WHERE id = ?').get(req.body.item_id);
      if (!item) throw new Error('Part not found in stock');
      if (item.track_serials)
        throw new Error(`${item.name} is tracked by serial number — sell it from Sales instead`);
      const qty = num(req.body.qty ?? 1, 'Quantity', { min: 0.01 });
      if (qty > item.quantity)
        throw new Error(`Only ${item.quantity} ${item.unit} of ${item.name} in stock`);
      const price =
        req.body.unit_price === undefined || req.body.unit_price === ''
          ? item.unit_price
          : num(req.body.unit_price, 'Price');
      transaction(() => {
        db.prepare(
          "UPDATE stock SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?",
        ).run(qty, item.id);
        recordMovement(
          db.prepare('SELECT * FROM stock WHERE id = ?').get(item.id),
          -qty,
          `Used in repair ${t.number}`,
          req.user,
        );
        db.prepare(
          'INSERT INTO repair_parts (ticket_id, item_id, name, qty, unit_price, cost_price, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(t.id, item.id, item.name, qty, price, item.cost_price || 0, req.user.name);
        resetQuote(t);
      });
      logActivity(req.user, 'Assigned part to repair', `${t.number}: ${item.name} × ${qty}`);
      res.status(201).json(ticketOut(getTicket(t.id), req.user, { full: true }));
    }),
  );

  app.delete(
    '/api/repairs/:id/parts/:pid',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const t = getTicket(req.params.id);
      const p = db
        .prepare('SELECT * FROM repair_parts WHERE id = ? AND ticket_id = ?')
        .get(req.params.pid, req.params.id);
      if (!t || !p) return res.status(404).json({ error: 'Not found' });
      if (t.status === 'completed') throw new Error('This job is completed');
      transaction(() => {
        returnPart(p, t, req.user);
        db.prepare('DELETE FROM repair_parts WHERE id = ?').run(p.id);
        resetQuote(t);
      });
      logActivity(
        req.user,
        'Removed part from repair',
        `${t.number}: ${p.name} × ${p.qty} (back to stock)`,
      );
      res.json(ticketOut(getTicket(t.id), req.user, { full: true }));
    }),
  );

  app.post(
    '/api/repairs/:id/quote/send',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const t = getTicket(req.params.id);
      if (!t) return res.status(404).json({ error: 'Ticket not found' });
      const o = ticketOut(t, req.user);
      if (o.quote_total <= 0) throw new Error('Add parts or labor hours before sending a quote');
      db.prepare(
        "UPDATE repair_tickets SET quote_status = 'sent', quote_sent_at = datetime('now','localtime'), quote_decided_at = NULL WHERE id = ?",
      ).run(t.id);
      logActivity(req.user, 'Sent repair quote for approval', `${t.number}: ${o.quote_total}`);
      const lines = [
        `Max Computer Ltd — repair quote ${t.number}`,
        `Device: ${[t.device_type, t.device].filter(Boolean).join(' ')}${t.serial ? ` (S/N ${t.serial})` : ''}`,
        t.diagnosis ? `Findings: ${t.diagnosis}` : null,
        ...o.parts.map((p) => `• ${p.name} × ${p.qty}: ${round2(p.qty * p.unit_price)}`),
        o.labor_total ? `• Labor ${t.labor_hours} h: ${o.labor_total}` : null,
        `TOTAL: ${o.quote_total}`,
        'Please reply YES to approve the repair.',
      ].filter(Boolean);
      res.json({
        ticket: ticketOut(getTicket(t.id), req.user, { full: true }),
        whatsapp: t.phone ? waLink(t.phone, lines.join('\n')) : null,
      });
    }),
  );

  app.post(
    '/api/repairs/:id/quote/decision',
    perm('repairs', 'edit'),
    wrap((req, res) => {
      const t = getTicket(req.params.id);
      if (!t) return res.status(404).json({ error: 'Ticket not found' });
      if (t.quote_status !== 'sent') throw new Error('Send the quote first');
      const ok = Boolean(req.body.approved);
      db.prepare(
        "UPDATE repair_tickets SET quote_status = ?, quote_decided_at = datetime('now','localtime') WHERE id = ?",
      ).run(ok ? 'approved' : 'rejected', t.id);
      logActivity(
        req.user,
        ok ? 'Customer approved repair quote' : 'Customer rejected repair quote',
        t.number,
      );
      res.json(ticketOut(getTicket(t.id), req.user, { full: true }));
    }),
  );

  signoffRoutes(app, {
    path: 'repairs',
    table: 'repair_tickets',
    module: 'repairs',
    label: 'repair',
    get: getTicket,
  });

  /* ---- installations ---- */
  const getInst = (id) => db.prepare('SELECT * FROM installations WHERE id = ?').get(id);
  const instOut = (i, full = false) => {
    const { otp_hash, otp_expires, ...rest } = i;
    return {
      ...rest,
      qc: json(i.qc, {}),
      signoff_signature: full ? i.signoff_signature : undefined,
      otp_pending: Boolean(otp_hash && otp_expires > Date.now()),
    };
  };
  function instFields(b, before = {}) {
    const pick = (k, fn) => (b[k] === undefined ? before[k] : fn(b[k]));
    const text = (n) => (v) => (opt(v) || '').slice(0, n) || null;
    let order = null;
    if (b.order_id !== undefined && b.order_id !== '' && b.order_id !== null) {
      order = db.prepare('SELECT id, order_no FROM online_orders WHERE id = ?').get(b.order_id);
      if (!order) throw new Error('That online order was not found');
    }
    const at = pick('scheduled_at', (v) => {
      const s = required(v, 'Date & time');
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) throw new Error('Date & time is not valid');
      return s;
    });
    return {
      title: pick('title', (v) => required(v, 'What to install').slice(0, 200)),
      order_id: b.order_id === undefined ? (before.order_id ?? null) : (order?.id ?? null),
      order_no:
        b.order_id === undefined || (!order && !before.order_id)
          ? (before.order_no ?? null)
          : (order?.order_no ?? null),
      customer_name: pick('customer_name', (v) => required(v, 'Customer name').slice(0, 200)),
      phone: pick('phone', text(40)),
      address: pick('address', text(300)),
      location: pick('location', (v) => (v === 'instore' ? 'instore' : 'onsite')),
      scheduled_at: at,
      duration_min: pick('duration_min', (v) => Math.round(num(v || 60, 'Duration', { min: 15 }))),
      technician_name: pick('technician_name', text(120)),
      notes: pick('notes', text(2000)),
      qc: b.qc === undefined ? (before.qc ?? '{}') : JSON.stringify(cleanQc(b.qc, QC.install)),
    };
  }

  app.get('/api/installations', perm('installations', 'view'), (req, res) => {
    const from = req.query.from || '0000-01-01';
    const to = (req.query.to || '9999-12-31') + 'T99';
    res.json(
      db
        .prepare(
          'SELECT * FROM installations WHERE scheduled_at BETWEEN ? AND ? ORDER BY scheduled_at',
        )
        .all(from, to)
        .map((i) => instOut(i)),
    );
  });
  app.get('/api/installations/orders', perm('installations', 'view'), (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT id, order_no, customer_name, phone, address, fulfilment, status, items, created_at
      FROM online_orders WHERE status != 'cancelled' ORDER BY id DESC LIMIT 100`,
        )
        .all()
        .map((o) => ({
          ...o,
          items: json(o.items, []).map((i) => ({ name: i.name, qty: i.qty })),
        })),
    );
  });
  app.get('/api/installations/:id', perm('installations', 'view'), (req, res) => {
    const i = getInst(req.params.id);
    i ? res.json(instOut(i, true)) : res.status(404).json({ error: 'Not found' });
  });
  app.post(
    '/api/installations',
    perm('installations', 'edit'),
    wrap((req, res) => {
      const f = instFields(req.body);
      if (!f.technician_name) f.technician_name = req.user.name;
      const cols = Object.keys(f);
      const id = transaction(() => {
        const r = db
          .prepare(
            `INSERT INTO installations (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
          )
          .run(...Object.values(f), req.user.name);
        const iid = Number(r.lastInsertRowid);
        db.prepare('UPDATE installations SET number = ? WHERE id = ?').run(
          `IN-${String(iid).padStart(5, '0')}`,
          iid,
        );
        return iid;
      });
      const i = getInst(id);
      logActivity(
        req.user,
        'Scheduled installation',
        `${i.number}: ${i.title} for ${i.customer_name}, ${i.scheduled_at.replace('T', ' ')}`,
      );
      res.status(201).json(instOut(i, true));
    }),
  );
  app.put(
    '/api/installations/:id',
    perm('installations', 'edit'),
    wrap((req, res) => {
      const before = getInst(req.params.id);
      if (!before) return res.status(404).json({ error: 'Not found' });
      const f = instFields(req.body, before);
      const status = req.body.status === undefined ? before.status : req.body.status;
      if (!INSTALL_STATUSES.includes(status)) throw new Error('Invalid status');
      if (status === 'completed' && before.status !== 'completed')
        checkCanComplete({ ...before, qc: f.qc }, QC.install);
      db.prepare(
        `UPDATE installations SET ${Object.keys(f)
          .map((c) => `${c} = ?`)
          .join(', ')}, status = ?, completed_at = ?,
      updated_at = datetime('now','localtime') WHERE id = ?`,
      ).run(
        ...Object.values(f),
        status,
        status === 'completed' ? before.completed_at || nowLocal() : null,
        before.id,
      );
      logActivity(
        req.user,
        status !== before.status ? 'Installation status changed' : 'Updated installation',
        status !== before.status ? `${before.number}: ${before.status} → ${status}` : before.number,
      );
      res.json(instOut(getInst(before.id), true));
    }),
  );
  app.delete('/api/installations/:id', perm('installations', 'edit'), (req, res) => {
    const i = getInst(req.params.id);
    if (i) {
      db.prepare('DELETE FROM installations WHERE id = ?').run(i.id);
      logActivity(req.user, 'Deleted installation', `${i.number}: ${i.title}`);
    }
    res.json({ ok: true });
  });
  signoffRoutes(app, {
    path: 'installations',
    table: 'installations',
    module: 'installations',
    label: 'installation',
    get: getInst,
  });

  /* ---- sample data (admin): realistic jobs to try the workshop; removable in one click ---- */
  app.post(
    '/api/workshop/demo',
    requireAdmin,
    wrap((req, res) => {
      seedDemo(req.user);
      logActivity(req.user, 'Added sample workshop jobs');
      res.json({ ok: true });
    }),
  );
  app.delete('/api/workshop/demo', requireAdmin, (req, res) => {
    db.prepare(
      'DELETE FROM repair_parts WHERE ticket_id IN (SELECT id FROM repair_tickets WHERE is_demo = 1)',
    ).run();
    db.prepare('DELETE FROM repair_tickets WHERE is_demo = 1').run();
    db.prepare('DELETE FROM installations WHERE is_demo = 1').run();
    logActivity(req.user, 'Removed sample workshop jobs');
    res.json({ ok: true });
  });
}

function seedDemo(user) {
  const day = (n, time) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.toLocaleDateString('en-CA')}T${time}`;
  };
  const ago = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return `${d.toLocaleDateString('en-CA')} 10:15:00`;
  };
  const allPass = (list) =>
    JSON.stringify(Object.fromEntries(list.map((k, i) => [k, i === 1 ? 'na' : 'pass'])));
  const tickets = [
    {
      status: 'in_progress',
      priority: 'high',
      device_type: 'Laptop',
      device: 'HP EliteBook 840 G5',
      serial: '5CG8273KXP',
      customer_name: 'Jean Claude Habimana',
      phone: '+250788412233',
      address: 'KG 9 Ave, Kacyiru, Kigali',
      intake_notes:
        'Shuts down after ~10 min under load. Scratches on lid, charger included, no bag.',
      diagnosis: 'CPU fan clogged with dust; thermal paste dried out. Temps reach 98°C.',
      labor_hours: 1.5,
      labor_rate: 10000,
      created_at: ago(2),
    },
    {
      status: 'waiting_parts',
      priority: 'normal',
      device_type: 'Smart TV',
      device: 'Samsung 55" UA55AU7000',
      serial: '0BRX3CPR600412',
      customer_name: 'Aline Uwase',
      phone: '+250722550184',
      address: 'Kimironko, Gasabo',
      intake_notes:
        'Sound works, no picture (black screen). Remote included. Small crack on bottom bezel.',
      diagnosis: 'Two LED backlight strips burnt. Replacement strips ordered from supplier.',
      labor_hours: 2,
      labor_rate: 10000,
      created_at: ago(4),
      parts: [{ name: 'LED backlight strip set 55" (supplier order)', qty: 1, unit_price: 65000 }],
      quote_status: 'approved',
    },
    {
      status: 'pending_diagnostic',
      priority: 'low',
      device_type: 'Router',
      device: 'TP-Link Archer C6 AC1200',
      serial: '22144C7000318',
      customer_name: 'Eric Mugisha',
      phone: '+250783009871',
      address: 'Remera, Kigali',
      intake_notes: 'Wi-Fi drops every few hours. Power adapter included.',
      created_at: ago(0),
    },
    {
      status: 'ready_pickup',
      priority: 'normal',
      device_type: 'Printer',
      device: 'Canon PIXMA G2010',
      serial: 'KMGH09231',
      customer_name: 'Sonia Ingabire',
      phone: '+250788990045',
      address: 'Nyamirambo, Nyarugenge',
      intake_notes: 'Paper jams and grey streaks on prints.',
      diagnosis: 'Torn paper pieces in feed rollers; print head cleaned and aligned.',
      labor_hours: 1,
      labor_rate: 8000,
      created_at: ago(3),
      quote_status: 'approved',
    },
    {
      status: 'waiting_parts',
      priority: 'urgent',
      device_type: 'Laptop',
      device: 'Dell Inspiron 15 3511',
      serial: '7HXK2J3',
      customer_name: 'Patrick Niyonzima',
      phone: '+250738221166',
      address: 'Kicukiro Centre',
      intake_notes:
        'Screen cracked after a fall, lines across the display. Works on external monitor. Needed for exams.',
      diagnosis: '15.6" FHD 30-pin panel needs replacement; hinge OK.',
      labor_hours: 1,
      labor_rate: 10000,
      created_at: ago(1),
      parts: [{ name: '15.6" FHD IPS panel 30-pin (supplier order)', qty: 1, unit_price: 85000 }],
      quote_status: 'sent',
    },
    {
      status: 'completed',
      priority: 'normal',
      device_type: 'Laptop',
      device: 'Lenovo IdeaPad 3 15ITL6',
      serial: 'PF3K8ZQ1',
      customer_name: 'Grace Mukamana',
      phone: '+250789334512',
      address: 'Gisozi, Gasabo',
      intake_notes: 'Very slow, wants SSD upgrade and fresh Windows.',
      diagnosis:
        'HDD failing (reallocated sectors). Fitted 512GB SSD, Windows 11 + drivers installed, data copied.',
      labor_hours: 2,
      labor_rate: 10000,
      created_at: ago(5),
      qc: allPass(QC.repair),
      signoff_method: 'otp',
      signoff_name: 'Grace Mukamana',
      signed_at: ago(1),
      completed_at: ago(1),
      parts: [{ name: 'SSD 512GB SATA (supplier order)', qty: 1, unit_price: 45000 }],
      quote_status: 'approved',
    },
    {
      status: 'pending_diagnostic',
      priority: 'high',
      device_type: 'Laptop',
      device: 'MacBook Air M1 2020',
      serial: 'FVFDK2Q1Q6L4',
      customer_name: 'Kevin Ishimwe',
      phone: '+250784561290',
      address: 'Kibagabaga',
      intake_notes:
        'Battery drains in 1 hour, "Service recommended" shown. Liquid spill denied by customer.',
      created_at: ago(0),
    },
  ];
  const ins =
    db.prepare(`INSERT INTO repair_tickets (status, priority, device_type, device, serial, customer_name, phone, address, intake_notes,
    diagnosis, labor_hours, labor_rate, qc, quote_status, signoff_method, signoff_name, signed_at, completed_at, technician_name, created_by, created_at, is_demo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
  transaction(() => {
    for (const t of tickets) {
      const r = ins.run(
        t.status,
        t.priority,
        t.device_type,
        t.device,
        t.serial,
        t.customer_name,
        t.phone,
        t.address,
        t.intake_notes,
        t.diagnosis || null,
        t.labor_hours || 0,
        t.labor_rate || 0,
        t.qc || '{}',
        t.quote_status || 'draft',
        t.signoff_method || null,
        t.signoff_name || null,
        t.signed_at || null,
        t.completed_at || null,
        'Workshop team',
        user.name,
        t.created_at,
      );
      const id = Number(r.lastInsertRowid);
      db.prepare('UPDATE repair_tickets SET number = ? WHERE id = ?').run(
        `RT-${String(id).padStart(5, '0')}`,
        id,
      );
      for (const p of t.parts || []) {
        db.prepare(
          'INSERT INTO repair_parts (ticket_id, item_id, name, qty, unit_price, added_by) VALUES (?, NULL, ?, ?, ?, ?)',
        ).run(id, p.name, p.qty, p.unit_price, 'Workshop team');
      }
    }
    const installs = [
      {
        title: 'Wall-mount Samsung 65" Crystal UHD TV + soundbar',
        customer_name: 'Diane Umutoni',
        phone: '+250788123456',
        address: 'Plot 12, KG 278 St, Kibagabaga',
        location: 'onsite',
        scheduled_at: day(0, '14:00'),
        duration_min: 90,
        order_no: 'Demo order',
      },
      {
        title: 'Network setup: HP LaserJet Pro M404dn on office LAN',
        customer_name: 'Bright Future Ltd',
        phone: '+250722334455',
        address: 'In store (customer brings printer)',
        location: 'instore',
        scheduled_at: day(0, '09:30'),
        duration_min: 45,
      },
      {
        title: 'Hikvision 4-camera CCTV kit + NVR install',
        customer_name: 'Kigali Pharmacy Plus',
        phone: '+250783445566',
        address: 'KN 4 Ave, Nyarugenge',
        location: 'onsite',
        scheduled_at: day(1, '10:00'),
        duration_min: 240,
        order_no: 'Demo order',
      },
      {
        title: 'TP-Link Deco M5 mesh Wi-Fi (3 units) for 2-floor house',
        customer_name: 'Olivier Nshimiyimana',
        phone: '+250789112233',
        address: 'Rebero, Kicukiro',
        location: 'onsite',
        scheduled_at: day(2, '15:30'),
        duration_min: 120,
      },
      {
        title: 'Smart TV setup & channel tuning (LG 50")',
        customer_name: 'Claudine Mukeshimana',
        phone: '+250738667788',
        address: 'Gacuriro Estate',
        location: 'onsite',
        scheduled_at: day(4, '11:00'),
        duration_min: 60,
      },
    ];
    const ii =
      db.prepare(`INSERT INTO installations (title, customer_name, phone, address, location, scheduled_at, duration_min, order_no,
      technician_name, created_by, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
    for (const i of installs) {
      const r = ii.run(
        i.title,
        i.customer_name,
        i.phone,
        i.address,
        i.location,
        i.scheduled_at,
        i.duration_min,
        i.order_no || null,
        'Workshop team',
        user.name,
      );
      const id = Number(r.lastInsertRowid);
      db.prepare('UPDATE installations SET number = ? WHERE id = ?').run(
        `IN-${String(id).padStart(5, '0')}`,
        id,
      );
    }
  });
}
