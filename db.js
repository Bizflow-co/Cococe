import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import { openMySQL } from './mysql.js';

import { dirname } from 'node:path';

// Hosts that don't let you set TZ (Vercel) use APP_TZ, e.g. "Africa/Kigali", so dates and
// SQLite's 'localtime' follow the shop's clock instead of UTC.
if (process.env.APP_TZ) process.env.TZ = process.env.APP_TZ;

/**
 * Cloud mode (Vercel): the database lives in Turso (hosted SQLite). The app keeps a local copy
 * ("embedded replica") in the writable temp folder; reads are local, writes go to Turso, and
 * cloudSync() pulls other servers' changes. Without TURSO_DATABASE_URL the app uses a local file.
 */
/**
 * MySQL: set MYSQL_URL (e.g. mysql://user:password@127.0.0.1:3306/maxcomputer) and the app keeps all
 * its data in MySQL instead of the SQLite file (see mysql.js). Move existing data with
 * `npm run db:to-mysql`.
 */
export const IS_MYSQL = Boolean(process.env.MYSQL_URL);

export const CLOUD_DB = !IS_MYSQL && Boolean(process.env.TURSO_DATABASE_URL);

export const DB_PATH =
  process.env.DB_PATH || (CLOUD_DB ? '/tmp/maxcomputer-replica.db' : 'data/maxcomputer.db');
mkdirSync(dirname(DB_PATH), { recursive: true });

// The database used to be called khalinetwork.db. If only the old file is there, rename it
// (with its -wal/-shm files) so an existing shop keeps all its data under the new name.
if (/maxcomputer(-replica)?\.db$/.test(DB_PATH) && !existsSync(DB_PATH)) {
  const old = DB_PATH.replace(/maxcomputer(-replica)?\.db$/, (_, r) => `khalinetwork${r || ''}.db`);
  if (existsSync(old)) {
    renameSync(old, DB_PATH);
    for (const ext of ['-wal', '-shm']) if (existsSync(old + ext)) renameSync(old + ext, DB_PATH + ext);
    console.log(`Renamed the database ${old} to ${DB_PATH}`);
  }
}

// Settings › Restore backup saves the uploaded file as "<db>.restore" and restarts the app.
// Swap it in now, before the database is opened. The replaced database (and its -wal/-shm files)
// is kept as "<db>-before-restore-<time>.db".
if (!IS_MYSQL && existsSync(DB_PATH + '.restore')) {
  const kept = DB_PATH.replace(/\.db$/, '') + `-before-restore-${Date.now()}.db`;
  if (existsSync(DB_PATH)) renameSync(DB_PATH, kept);
  for (const ext of ['-wal', '-shm'])
    if (existsSync(DB_PATH + ext)) renameSync(DB_PATH + ext, kept + ext);
  renameSync(DB_PATH + '.restore', DB_PATH);
  console.log(`Restored the database from a backup. The previous one is kept as ${kept}`);
}

/**
 * libsql (Turso's driver) behaves like node:sqlite with a few differences, smoothed over here so the
 * rest of the app doesn't change: rows carry an extra `_metadata` field, a single null argument is
 * rejected, and booleans crash it (node:sqlite stores them as 1/0).
 *
 * Time: with Turso, writes are run on Turso's servers, whose clock is UTC, so SQLite's 'localtime'
 * would store times hours behind the shop's clock. Every 'localtime' is therefore replaced by the
 * shop's own UTC offset (APP_TZ, e.g. '+120 minutes' for Kigali), the same on reads and writes.
 */
const shopOffset = () => `'${-new Date().getTimezoneOffset()} minutes'`;
const withShopTime = (sql) => sql.replace(/'localtime'/gi, shopOffset);

function libsqlAdapter(raw, { local = false } = {}) {
  const args = (a) =>
    a.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
  const strip = (row) => {
    if (row && typeof row === 'object') delete row._metadata;
    return row;
  };
  return {
    prepare(sql) {
      const s = raw.prepare(withShopTime(sql));
      return {
        get: (...a) => strip(s.get(args(a))),
        all: (...a) => s.all(args(a)).map(strip),
        run: (...a) => {
          const r = s.run(args(a));
          return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
        },
      };
    },
    exec: (sql) => raw.exec(withShopTime(sql)),
    close: () => raw.close(),
    sync: () => (local ? undefined : raw.sync()),
  };
}

function openDatabase() {
  if (IS_MYSQL) {
    const u = new URL(process.env.MYSQL_URL);
    console.log(`Database: MySQL ${u.hostname}:${u.port || 3306}${u.pathname}`);
    return openMySQL(process.env.MYSQL_URL);
  }
  // DB_DRIVER=libsql runs a local file through the Turso driver: a way to test cloud mode without Turso.
  if (!CLOUD_DB && process.env.DB_DRIVER === 'libsql') {
    const Database = createRequire(import.meta.url)('libsql');
    return libsqlAdapter(new Database(DB_PATH), { local: true });
  }
  if (!CLOUD_DB) return new DatabaseSync(DB_PATH);
  const Database = createRequire(import.meta.url)('libsql');
  const raw = new Database(DB_PATH, {
    syncUrl: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  raw.sync(); // get the latest data before anything runs
  return libsqlAdapter(raw);
}

export const db = openDatabase();

/** Cloud mode: pull changes other servers made since the last sync (cheap when nothing changed). */
let lastSync = Date.now();
export function cloudSync({ maxAgeMs = 0 } = {}) {
  if (!CLOUD_DB || Date.now() - lastSync < maxAgeMs) return;
  try {
    db.sync();
    lastSync = Date.now();
  } catch (e) {
    console.error('Turso sync failed:', e.message);
  }
}

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS stock (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    sku           TEXT,
    category      TEXT,
    quantity      REAL NOT NULL DEFAULT 0,
    unit          TEXT DEFAULT 'pcs',
    unit_price    REAL DEFAULT 0,
    low_threshold REAL NOT NULL DEFAULT 5,
    created_at    TEXT DEFAULT (datetime('now')),
    updated_at    TEXT DEFAULT (datetime('now'))
  );

  -- loans  = money I OWE to other people
  -- credits = money other people OWE ME
  -- Both share the same shape, so one table with a "kind" column.
  CREATE TABLE IF NOT EXISTS debts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL CHECK (kind IN ('loan','credit')),
    person     TEXT NOT NULL,
    phone      TEXT,
    email      TEXT,
    amount     REAL NOT NULL,
    start_date TEXT,
    due_date   TEXT NOT NULL,
    notes      TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    debt_id INTEGER NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
    amount  REAL NOT NULL,
    paid_on TEXT NOT NULL,
    note    TEXT
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  -- role: admin (full access) | staff (access set by permissions)
  -- status: pending (signed up, waiting for approval) | active | disabled
  -- permissions: JSON like {"stock":"edit","loans":"view","credits":"none"}
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff')),
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','disabled')),
    permissions   TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT DEFAULT (datetime('now')),
    last_login    TEXT
  );

  -- Failed logins / signups, shared by every server instance (Vercel runs several).
  CREATE TABLE IF NOT EXISTS rate_limits (
    key   TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    since INTEGER NOT NULL,
    until INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  -- Every change in stock quantity, used for stock reports.
  -- Not linked by foreign key so history survives if the item is deleted.
  CREATE TABLE IF NOT EXISTS stock_movements (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id    INTEGER,
    item_name  TEXT,
    unit       TEXT,
    change     REAL NOT NULL,
    qty_after  REAL,
    unit_price REAL DEFAULT 0,
    reason     TEXT,
    user_id    INTEGER,
    user_name  TEXT,
    at         TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_moves_at ON stock_movements(at);

  CREATE TABLE IF NOT EXISTS activity (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   INTEGER,
    user_name TEXT,
    action    TEXT NOT NULL,
    details   TEXT,
    at        TEXT DEFAULT (datetime('now','localtime'))
  );
`);

/* ================= shop features (sales, serials, warranty …) ================= */

function addColumn(table, col, def) {
  const cols = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

// Product details & pricing on stock items
addColumn('stock', 'brand', 'TEXT');
addColumn('stock', 'model', 'TEXT');
addColumn('stock', 'specs', 'TEXT');
addColumn('stock', 'item_condition', "TEXT DEFAULT 'new'");
addColumn('stock', 'cost_price', 'REAL DEFAULT 0');
addColumn('stock', 'image', 'TEXT');
addColumn('stock', 'warranty_months', 'INTEGER DEFAULT 0');
addColumn('stock', 'track_serials', 'INTEGER DEFAULT 0');
// Device specs for laptops, phones, watches and other electronics
for (const col of ['ram', 'storage', 'color', 'cpu', 'screen']) addColumn('stock', col, 'TEXT');
// computer | phone | tablet | watch | screen | other (empty = not an electronic device)
addColumn('stock', 'device_type', 'TEXT');
// Product categories managed by the shop, each with a picture shown on the online store.
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    image      TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
// Product brands managed by the shop (name + optional logo), used on products and the online store.
db.exec(`
  CREATE TABLE IF NOT EXISTS brands (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    logo       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
addColumn('users', 'profile_image', 'TEXT');

// One-time migration: allow the 'technician' role. SQLite can't alter a CHECK constraint, so the
// table is rebuilt (foreign keys off so sessions etc. are not cascade-deleted by the DROP).
{
  const sql =
    (!IS_MYSQL &&
      db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()?.sql) ||
    '';
  const OLD = /CHECK\s*\(\s*role\s+IN\s*\(\s*'admin'\s*,\s*'staff'\s*\)\s*\)/i;
  if (!IS_MYSQL && OLD.test(sql)) {
    const createNew = sql
      .replace(OLD, "CHECK (role IN ('admin','staff','technician'))")
      .replace(/^CREATE TABLE\s+("?users"?|users)/i, 'CREATE TABLE users_new');
    const colList = db
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((c) => `"${c.name}"`)
      .join(', ');
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      db.exec(createNew);
      db.exec(`INSERT INTO users_new (${colList}) SELECT ${colList} FROM users`);
      db.exec('DROP TABLE users');
      db.exec('ALTER TABLE users_new RENAME TO users');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

db.exec(`
  -- One row per physical unit (laptop/phone) when serial tracking is on for an item.
  -- status: in_stock | sold | removed
  CREATE TABLE IF NOT EXISTS serials (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id    INTEGER NOT NULL,
    serial     TEXT NOT NULL UNIQUE COLLATE NOCASE,
    status     TEXT NOT NULL DEFAULT 'in_stock',
    cost_price REAL DEFAULT 0,
    source     TEXT,
    sale_id    INTEGER,
    sold_at    TEXT,
    notes      TEXT,
    added_at   TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_serials_item ON serials(item_id, status);

  CREATE TABLE IF NOT EXISTS customers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    phone      TEXT,
    email      TEXT,
    address    TEXT,
    notes      TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS sales (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_no     TEXT UNIQUE,
    customer_id    INTEGER,
    customer_name  TEXT,
    customer_phone TEXT,
    subtotal       REAL NOT NULL DEFAULT 0,
    discount       REAL NOT NULL DEFAULT 0,
    tradein_value  REAL NOT NULL DEFAULT 0,
    total          REAL NOT NULL DEFAULT 0,
    paid           REAL NOT NULL DEFAULT 0,
    payment_method TEXT,
    payment_ref    TEXT,
    debt_id        INTEGER,
    user_id        INTEGER,
    user_name      TEXT,
    note           TEXT,
    voided         INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);

  CREATE TABLE IF NOT EXISTS sale_items (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id         INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    item_id         INTEGER,
    name            TEXT,
    serial_id       INTEGER,
    serial          TEXT,
    qty             REAL NOT NULL,
    unit_price      REAL NOT NULL,
    cost_price      REAL NOT NULL DEFAULT 0,
    warranty_months INTEGER DEFAULT 0,
    warranty_until  TEXT
  );

  CREATE TABLE IF NOT EXISTS tradeins (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id        INTEGER,
    customer_name  TEXT,
    customer_phone TEXT,
    description    TEXT NOT NULL,
    serial         TEXT,
    item_condition TEXT,
    value          REAL NOT NULL,
    item_id        INTEGER,
    user_name      TEXT,
    created_at     TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS warranty_claims (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_item_id INTEGER NOT NULL,
    issue        TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'open',
    resolution   TEXT,
    user_name    TEXT,
    created_at   TEXT DEFAULT (datetime('now','localtime')),
    updated_at   TEXT
  );

  CREATE TABLE IF NOT EXISTS suppliers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    phone      TEXT,
    email      TEXT,
    address    TEXT,
    notes      TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS purchases (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ref_no        TEXT,
    supplier_id   INTEGER,
    supplier_name TEXT,
    purchase_date TEXT,
    total         REAL NOT NULL DEFAULT 0,
    paid          REAL NOT NULL DEFAULT 0,
    debt_id       INTEGER,
    note          TEXT,
    user_name     TEXT,
    created_at    TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS purchase_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    item_id     INTEGER,
    name        TEXT,
    qty         REAL NOT NULL,
    unit_cost   REAL NOT NULL,
    serials     TEXT
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    spent_on       TEXT NOT NULL,
    category       TEXT,
    amount         REAL NOT NULL,
    description    TEXT,
    payment_method TEXT,
    user_name      TEXT,
    created_at     TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS payroll (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_name   TEXT NOT NULL,
    phone           TEXT,
    position        TEXT,
    period          TEXT NOT NULL,
    payment_timing  TEXT,
    amount          REAL NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid')),
    paid_on         TEXT,
    payment_method  TEXT,
    reference       TEXT,
    expense_id      INTEGER UNIQUE REFERENCES expenses(id) ON DELETE RESTRICT,
    user_name       TEXT,
    created_at      TEXT DEFAULT (datetime('now','localtime')),
    updated_at      TEXT DEFAULT (datetime('now','localtime')),
    CHECK (
      (status = 'paid' AND paid_on IS NOT NULL AND payment_method IS NOT NULL AND expense_id IS NOT NULL)
      OR (status = 'pending' AND paid_on IS NULL AND expense_id IS NULL)
    )
  );
  CREATE INDEX IF NOT EXISTS idx_payroll_period ON payroll(period);

  CREATE TABLE IF NOT EXISTS payroll_expenses (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    period         TEXT NOT NULL,
    spent_on       TEXT NOT NULL,
    date_timing    TEXT NOT NULL,
    description    TEXT NOT NULL,
    payee          TEXT,
    contact        TEXT,
    amount         REAL NOT NULL,
    reference      TEXT,
    template_key   TEXT,
    status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid')),
    paid_on        TEXT,
    payment_method TEXT,
    expense_id     INTEGER UNIQUE REFERENCES expenses(id) ON DELETE RESTRICT,
    is_deleted     INTEGER NOT NULL DEFAULT 0,
    user_name      TEXT,
    created_at     TEXT DEFAULT (datetime('now','localtime')),
    updated_at     TEXT DEFAULT (datetime('now','localtime')),
    CHECK (
      (status = 'paid' AND paid_on IS NOT NULL AND payment_method IS NOT NULL AND expense_id IS NOT NULL)
      OR (status = 'pending' AND paid_on IS NULL AND expense_id IS NULL)
    )
  );
  CREATE INDEX IF NOT EXISTS idx_payroll_expenses_spent_on ON payroll_expenses(spent_on);

  -- Proforma invoices (quotations). Nothing leaves stock; items are free text.
  CREATE TABLE IF NOT EXISTS proformas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    number      TEXT UNIQUE,
    client_name TEXT NOT NULL,
    client_tin  TEXT,
    issued_on   TEXT NOT NULL,
    items       TEXT NOT NULL,            -- JSON: [{ description, qty, unit_price }]
    conditions  TEXT,                     -- one condition per line
    total       REAL NOT NULL DEFAULT 0,
    note        TEXT,
    user_name   TEXT,
    created_at  TEXT DEFAULT (datetime('now','localtime')),
    updated_at  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_proformas_issued ON proformas(issued_on);
`);
// set when a proforma is turned into a sale
addColumn('proformas', 'sale_id', 'INTEGER');
addColumn('proformas', 'receipt_no', 'TEXT');
// Tax lives on proformas only (not on sales). tax_mode: none | added (on top of prices) | included (inside prices)
addColumn('proformas', 'tax_mode', "TEXT NOT NULL DEFAULT 'none'");
addColumn('proformas', 'tax_rate', 'REAL NOT NULL DEFAULT 0');
addColumn('proformas', 'tax_amount', 'REAL NOT NULL DEFAULT 0');
addColumn('proformas', 'subtotal', 'REAL');
// Proforma design (classic | modern | corporate) and the extra header fields the Modern / Corporate designs print
addColumn('proformas', 'template', "TEXT NOT NULL DEFAULT 'classic'");
addColumn('proformas', 'client_phone', 'TEXT');
addColumn('proformas', 'client_location', 'TEXT');
addColumn('proformas', 'rfq_ref', 'TEXT');
addColumn('proformas', 'validity', 'TEXT');

db.exec(`
  -- Delivery notes: same fields as proformas. Nothing leaves stock; items are free text.
  CREATE TABLE IF NOT EXISTS deliveries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    number      TEXT UNIQUE,
    client_name TEXT NOT NULL,
    client_tin  TEXT,
    issued_on   TEXT NOT NULL,
    items       TEXT NOT NULL,            -- JSON: [{ description, qty, unit_price }]
    conditions  TEXT,
    total       REAL NOT NULL DEFAULT 0,
    note        TEXT,
    proforma_no TEXT,                     -- set when made from a proforma
    user_name   TEXT,
    created_at  TEXT DEFAULT (datetime('now','localtime')),
    updated_at  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_deliveries_issued ON deliveries(issued_on);
`);

addColumn('deliveries', 'subtotal', 'REAL');
addColumn('deliveries', 'client_phone', 'TEXT');
addColumn('deliveries', 'client_location', 'TEXT');

// Orders with a deposit (customer orders a product and pays part now; the receipt is the deposit slip).
// Placed by staff, or by the customer on the storefront (status 'pending' until staff check the money).
db.exec(`
  CREATE TABLE IF NOT EXISTS deposit_orders (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    number         TEXT UNIQUE,
    token          TEXT,                     -- secret for the customer's slip link
    account_id     INTEGER,                  -- storefront account that placed it
    client_name    TEXT NOT NULL,
    client_phone   TEXT,
    client_email   TEXT,
    description    TEXT NOT NULL,
    qty            REAL NOT NULL DEFAULT 1,
    total          REAL NOT NULL DEFAULT 0,  -- agreed price for the order
    due_date       TEXT,                     -- when the balance must be paid
    image          TEXT,                     -- attached picture (data URL)
    note           TEXT,
    claimed_amount REAL NOT NULL DEFAULT 0,  -- what the customer says they paid (online)
    claimed_method TEXT,
    claimed_ref    TEXT,
    status         TEXT NOT NULL DEFAULT 'open', -- pending | open | ready | collected | cancelled
    source         TEXT NOT NULL DEFAULT 'admin',
    user_name      TEXT,
    created_at     TEXT DEFAULT (datetime('now','localtime')),
    updated_at     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_deposit_orders_status ON deposit_orders(status);
  CREATE TABLE IF NOT EXISTS deposit_payments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id   INTEGER NOT NULL REFERENCES deposit_orders(id) ON DELETE CASCADE,
    amount     REAL NOT NULL,                -- negative = money given back
    method     TEXT,
    ref        TEXT,
    paid_on    TEXT NOT NULL,
    note       TEXT,
    user_name  TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_deposit_payments_order ON deposit_payments(order_id);
  CREATE INDEX IF NOT EXISTS idx_deposit_payments_day ON deposit_payments(paid_on);
`);
// Devices that get push notifications (Firebase Cloud Messaging), one row per browser/phone.
db.exec(`
  CREATE TABLE IF NOT EXISTS push_tokens (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);
`);
// the kinds of notification this person switched off (JSON list of PUSH_KINDS keys, push.js)
addColumn('users', 'push_muted', 'TEXT');
// the product: one from stock (item_id), or a name typed in for something not in stock
addColumn('deposit_orders', 'item_id', 'INTEGER');
addColumn('deposit_orders', 'product_name', 'TEXT');
// Collected orders become a sale (stock out, receipt); the cash book skips that sale's money,
// because the deposit and balance payments are already counted when they were paid.
addColumn('deposit_orders', 'sale_id', 'INTEGER');

// Credits given from stock: who gave it, and verification of the payment by an admin or accountant.
// A credit sale only counts as a sale once its credit is fully paid AND verified (counted on the verification date).
{
  const had = db
    .prepare('PRAGMA table_info(debts)')
    .all()
    .some((c) => c.name === 'verified_at');
  addColumn('debts', 'user_id', 'INTEGER');
  addColumn('debts', 'user_name', 'TEXT');
  addColumn('debts', 'verified_at', 'TEXT');
  addColumn('debts', 'verified_by', 'TEXT');
  addColumn('payments', 'user_name', 'TEXT');
  addColumn('debts', 'given_at', 'TEXT'); // exact local date & time a credit was given (set by the server, not editable)
  if (!had) {
    // credit sales made before this rule existed keep counting where they always did
    db.exec(`UPDATE debts SET
        verified_at = (SELECT created_at FROM sales WHERE sales.debt_id = debts.id LIMIT 1),
        verified_by = 'before verification',
        user_name = (SELECT user_name FROM sales WHERE sales.debt_id = debts.id LIMIT 1),
        user_id = (SELECT user_id FROM sales WHERE sales.debt_id = debts.id LIMIT 1)
      WHERE kind = 'credit' AND id IN (SELECT debt_id FROM sales WHERE debt_id IS NOT NULL)`);
  }
}

// Store customers can also register with email + password. Those accounts get google_sub = 'email:<email>'
// until they sign in with Google with the same email.
// Pending WhatsApp sign-in / sign-up codes (only hashes are kept).
db.exec(`CREATE TABLE IF NOT EXISTS shop_otps (
  ticket_hash TEXT PRIMARY KEY,
  purpose     TEXT NOT NULL,      -- register | login
  account_id  INTEGER,
  data        TEXT,               -- register: the account to create (password already hashed)
  phone       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  sends       INTEGER NOT NULL DEFAULT 1,
  last_sent   INTEGER NOT NULL
)`);
addColumn('shop_otps', 'wamid', 'TEXT'); // WhatsApp message id of the last code
addColumn('shop_otps', 'failed', 'TEXT');
addColumn('shop_otps', 'channel', "TEXT NOT NULL DEFAULT 'whatsapp'"); // email | whatsapp
// Staff / admin 2-step sign-in (staff-codes.js): the 6-digit codes emailed after the password,
// and the browsers a person chose to trust for 30 days (only hashes are kept).
db.exec(`CREATE TABLE IF NOT EXISTS staff_otps (
  ticket_hash TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  sends       INTEGER NOT NULL DEFAULT 1,
  last_sent   INTEGER NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS staff_devices (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
)`);
// Cash book (cashbook.js): which account money went through, owner money / transfers, daily counts
addColumn('payments', 'method', 'TEXT'); // payment method of a credit / loan payment
addColumn('payments', 'created_at', 'TEXT'); // when the payment was recorded (local time)
addColumn('purchases', 'payment_method', 'TEXT'); // how the supplier was paid
db.exec(`CREATE TABLE IF NOT EXISTS cash_moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  day        TEXT NOT NULL,
  kind       TEXT NOT NULL,            -- owner_in | owner_out | transfer
  account    TEXT NOT NULL,            -- cash | momo | bank (for a transfer: from)
  to_account TEXT,                     -- transfer: to
  amount     REAL NOT NULL,
  note       TEXT,
  user_name  TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
)`);
db.exec(`CREATE TABLE IF NOT EXISTS cash_counts (
  day        TEXT NOT NULL,
  account    TEXT NOT NULL,
  counted    REAL NOT NULL,
  note       TEXT,
  user_name  TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (day, account)
)`); // delivery report: no_whatsapp | failed | delivered
// Expenses: 'business' (shop running costs) or 'personal' (admin's own, Personal workspace)
addColumn('expenses', 'scope', "TEXT NOT NULL DEFAULT 'business'");
addColumn('payroll_expenses', 'period', "TEXT NOT NULL DEFAULT ''");
addColumn('payroll_expenses', 'date_timing', "TEXT NOT NULL DEFAULT ''");
addColumn('payroll_expenses', 'template_key', 'TEXT');
addColumn('payroll_expenses', 'is_deleted', 'INTEGER NOT NULL DEFAULT 0');
addColumn('payroll_expenses', 'deleted_at', 'TEXT');
// Deleted salary entries are hidden, not removed, so they can be restored from Payroll.
addColumn('payroll', 'is_deleted', 'INTEGER NOT NULL DEFAULT 0');
addColumn('payroll', 'deleted_at', 'TEXT');
addColumn('payroll', 'deleted_by', 'TEXT');
addColumn('payroll_expenses', 'deleted_by', 'TEXT');
db.exec(`
  UPDATE payroll_expenses
  SET period = substr(spent_on, 1, 7)
  WHERE period = '' AND length(spent_on) >= 7;
  UPDATE payroll_expenses
  SET date_timing = spent_on
  WHERE date_timing = '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_expenses_template
    ON payroll_expenses(period, template_key) WHERE template_key IS NOT NULL;
`);

// A sign-in opens on Sales; the dashboard and analytics open only after the password is typed again
// (each time one is opened; the app locks it again on leaving). 1 = open right now in this session.
addColumn('sessions', 'unlocked', 'INTEGER NOT NULL DEFAULT 0');

db.exec(`
  -- Reminders sent to customers (debts, orders with a deposit, after-sale follow-ups): who, how, when.
  -- kind: credit | deposit | followup; ref: the debt id, the order id, or the phone number (follow-ups)
  CREATE TABLE IF NOT EXISTS reminder_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    kind      TEXT NOT NULL,
    ref       TEXT NOT NULL,
    channel   TEXT NOT NULL, -- whatsapp | email | auto-email | done
    user_name TEXT,
    sent_at   TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_reminder_log_ref ON reminder_log(kind, ref);

  -- Product reviews left on the online store; shown only once the shop approves them.
  CREATE TABLE IF NOT EXISTS product_reviews (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    stock_id   INTEGER NOT NULL,
    name       TEXT NOT NULL,
    rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment    TEXT,
    status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden')),
    reply      TEXT,
    account_id INTEGER,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_product_reviews_stock ON product_reviews(stock_id, status);
`);

// Staff type (accountant | seller | technician) — a label + permission preset; role stays admin/staff.
addColumn('users', 'staff_type', 'TEXT');
// Which stock prices a staff member may see (admins always see both). Before this, only admins saw
// the purchase price and everyone with stock access saw the selling price.
addColumn('users', 'see_cost', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'see_price', 'INTEGER NOT NULL DEFAULT 1');
// Super admin (the developer): an admin account with full access that other admins can see in
// Staff but cannot change, disable, reset or delete. Made from SUPERADMIN_* settings (server.js).
addColumn('users', 'super_admin', 'INTEGER NOT NULL DEFAULT 0');
// Last staff-activity entry the admin has seen (for the notification bell).
{
  const had = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .some((c) => c.name === 'activity_seen_id');
  addColumn('users', 'activity_seen_id', 'INTEGER NOT NULL DEFAULT 0');
  // don't flood admins with all old history on first run
  if (!had)
    db.prepare(
      'UPDATE users SET activity_seen_id = (SELECT COALESCE(MAX(id), 0) FROM activity)',
    ).run();
}

/* ================= online storefront ================= */
// on_store = 1 → the product is listed on the public storefront (the online store)
addColumn('stock', 'on_store', 'INTEGER NOT NULL DEFAULT 0');
addColumn('stock', 'store_description', 'TEXT');
addColumn('stock', 'featured', 'INTEGER NOT NULL DEFAULT 0'); // shown first in the store's Hot picks
addColumn('stock', 'sale_price', 'REAL NOT NULL DEFAULT 0'); // holiday sale price (only used while the sale is on)
// The price before a discount, shown crossed out on the store; a product with one is in the Flash sale.
addColumn('stock', 'compare_price', 'REAL');
// Tax on in-shop sales: tax_amount = tax_rate % of (subtotal − discount), taken out of the price (total is unchanged).
addColumn('sales', 'tax_rate', 'REAL NOT NULL DEFAULT 0');
addColumn('sales', 'tax_amount', 'REAL NOT NULL DEFAULT 0');
// Trade-ins: a photo of the device and its specs (copied onto the Used stock item).
for (const col of [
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
])
  addColumn('tradeins', col, 'TEXT');

db.exec(`
  -- Orders placed by customers on the online store (checkout).
  -- status: new → paid (payment confirmed) → completed (handed over) | cancelled
  CREATE TABLE IF NOT EXISTS online_orders (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no       TEXT UNIQUE,
    token          TEXT NOT NULL,          -- secret the customer's browser uses to add a payment reference
    customer_name  TEXT NOT NULL,
    phone          TEXT NOT NULL,
    email          TEXT,
    fulfilment     TEXT NOT NULL DEFAULT 'pickup',  -- pickup | delivery
    address        TEXT,
    note           TEXT,
    items          TEXT NOT NULL,          -- JSON: [{ id, name, qty, price }]
    total          REAL NOT NULL,
    payment_method TEXT NOT NULL,          -- mtn | airtel | card
    payment_ref    TEXT,                   -- transaction ID the customer typed in
    payer_phone    TEXT,
    status         TEXT NOT NULL DEFAULT 'new',
    staff_note     TEXT,
    created_at     TEXT DEFAULT (datetime('now','localtime')),
    updated_at     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_online_orders_status ON online_orders(status, id);
`);
// Online orders take their stock when marked paid (stock_taken = 1) and become a sale when completed.
addColumn('online_orders', 'stock_taken', 'INTEGER NOT NULL DEFAULT 0');
addColumn('online_orders', 'sale_id', 'INTEGER');
// Orders already marked paid before this existed: staff record their sale by hand in Sales, as before,
// so they never take stock or make a sale automatically (no double counting).
{
  const has = db
    .prepare('PRAGMA table_info(online_orders)')
    .all()
    .some((c) => c.name === 'manual_sale');
  addColumn('online_orders', 'manual_sale', 'INTEGER NOT NULL DEFAULT 0');
  if (!has) db.exec("UPDATE online_orders SET manual_sale = 1 WHERE status = 'paid'");
}

/* ================= store customer accounts (Google sign-in) ================= */
// Completely separate from staff/admin `users`: own table, own sessions, own cookie ("csid").
// No passwords: a customer proves who they are with a Google ID token each time they sign in.
db.exec(`
  CREATE TABLE IF NOT EXISTS shop_accounts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    google_sub  TEXT NOT NULL UNIQUE,     -- Google's permanent account id
    email       TEXT NOT NULL,            -- always Google-verified
    name        TEXT NOT NULL,
    picture     TEXT,
    phone       TEXT,
    created_at  TEXT DEFAULT (datetime('now','localtime')),
    last_login  TEXT
  );
  CREATE TABLE IF NOT EXISTS shop_sessions (
    token_hash  TEXT PRIMARY KEY,
    account_id  INTEGER NOT NULL REFERENCES shop_accounts(id) ON DELETE CASCADE,
    expires_at  INTEGER NOT NULL
  );
  -- Every status an online order goes through, for order tracking.
  CREATE TABLE IF NOT EXISTS order_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id    INTEGER NOT NULL,
    status      TEXT NOT NULL,
    created_at  TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_order_events ON order_events(order_id, id);
  -- Customer cancellation / return / refund requests, decided by staff with Online orders access.
  -- status: pending → approved | rejected; approved → completed (returned / refunded)
  CREATE TABLE IF NOT EXISTS order_requests (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id    INTEGER NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('cancel','return','refund')),
    reason      TEXT NOT NULL,
    items       TEXT,                     -- JSON [{ id, name, qty }] for returns
    amount      REAL,                     -- refund asked for
    status      TEXT NOT NULL DEFAULT 'pending',
    admin_note  TEXT,
    decided_by  TEXT,
    created_at  TEXT DEFAULT (datetime('now','localtime')),
    updated_at  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_order_requests ON order_requests(order_id);
  CREATE TABLE IF NOT EXISTS shop_notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id  INTEGER NOT NULL,
    order_no    TEXT,
    title       TEXT NOT NULL,
    body        TEXT,
    read_at     TEXT,
    created_at  TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_shop_notifications ON shop_notifications(account_id, id);
`);
// Added here, after the table exists, so a brand-new database starts cleanly.
addColumn('shop_accounts', 'password_hash', 'TEXT');
addColumn('shop_accounts', 'phone_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('shop_accounts', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('online_orders', 'account_id', 'INTEGER'); // the signed-in customer's account (null = guest)

/* ================= admin personal workspace ================= */
// scope: 'business' (shared with staff by permission) | 'personal' (admin only)
addColumn('debts', 'scope', "TEXT NOT NULL DEFAULT 'business'");
// Loans: the product the lender gave and its specs (other description goes in notes).
addColumn('debts', 'product', 'TEXT');
addColumn('debts', 'specs', 'TEXT');
addColumn('debts', 'qty', 'REAL'); // how many units of the product
addColumn('debts', 'stock_id', 'INTEGER'); // the stock item the loaned product went into
// Money lent (credit) / borrowed (loan): which account the money left or arrived in (cash book).
addColumn('debts', 'payment_method', 'TEXT');
// this used to be kept in debts.method: move it over, so older loans and credits keep their account
addColumn('debts', 'method', 'TEXT');
db.exec(
  'UPDATE debts SET payment_method = COALESCE(payment_method, method), method = NULL WHERE method IS NOT NULL',
);
// receipt of the sale a credit came from, kept when that sale record is gone
addColumn('debts', 'sale_receipt', 'TEXT');
// A business loan of several products: one row per product (each went into stock as its own item).
// A loan of a single product keeps it on debts.stock_id instead and has no rows here.
db.exec(`
  CREATE TABLE IF NOT EXISTS loan_items (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    debt_id  INTEGER NOT NULL,
    stock_id INTEGER,
    name     TEXT NOT NULL,
    qty      REAL NOT NULL DEFAULT 1,
    amount   REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_loan_items_debt ON loan_items (debt_id);
`);
// People › contacts edited or added by hand. The list also takes everyone named in loans, credits,
// customers and suppliers; a row here wins over those (same name_key), and hidden = 1 leaves the
// person out of the list and the form suggestions.
db.exec(`
  CREATE TABLE IF NOT EXISTS people (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name_key   TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    phone      TEXT,
    email      TEXT,
    notes      TEXT,
    hidden     INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );
`);

db.exec(`
  -- Daily plan / calendar entries for the admin's personal workspace.
  CREATE TABLE IF NOT EXISTS plans (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    day        TEXT NOT NULL,             -- YYYY-MM-DD
    time       TEXT,                      -- HH:MM (optional)
    title      TEXT NOT NULL,
    note       TEXT,
    tag        TEXT NOT NULL DEFAULT 'personal',
    done       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_plans_day ON plans(user_id, day);
`);
// Collected orders become a sale (stock out, receipt); the cash book skips that sale's money,
// because the deposit and balance payments are already counted when they were paid.

/**
 * Optional features the admin switches on in Settings. All start OFF.
 * `needs` lists features that must also be on for this one to work.
 */
export const FEATURES = {
  sales: { needs: [] },
  serials: { needs: [] },
  product_details: { needs: [] },
  customers: { needs: [] },
  suppliers: { needs: [] },
  expenses: { needs: [] },
  profit: { needs: ['sales'] },
  warranty: { needs: ['sales'] },
  tradeins: { needs: ['sales'] },
  staff_sales: { needs: ['sales'] },
};

/** Effective on/off state of every feature (a feature is off if something it needs is off). */
export function getFeatures() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('features') || '{}');
  } catch {}
  const out = {};
  for (const [k, f] of Object.entries(FEATURES))
    out[k] = Boolean(saved[k]) && f.needs.every((n) => saved[n]);
  return out;
}

export function setFeatures(input) {
  const clean = {};
  for (const k of Object.keys(FEATURES)) clean[k] = Boolean(input[k]);
  // switching on a feature switches on what it needs
  for (const [k, f] of Object.entries(FEATURES))
    if (clean[k]) for (const n of f.needs) clean[n] = true;
  setSetting('features', JSON.stringify(clean));
  return getFeatures();
}

export const hasFeature = (name) => getFeatures()[name] === true;

/** Runs fn inside a transaction; rolls back if it throws. */
export function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    // Turso may already have ended the transaction (e.g. its ~5 s limit); don't hide the real error.
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  }
}

export function addMonths(dateStr, months) {
  const d = new Date(dateStr.slice(0, 10) + 'T12:00:00');
  d.setMonth(d.getMonth() + Number(months || 0));
  return d.toLocaleDateString('en-CA');
}

export function recordMovement(item, change, reason, user) {
  if (!change) return;
  db.prepare(
    `
    INSERT INTO stock_movements (item_id, item_name, unit, change, qty_after, unit_price, reason, user_id, user_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    item.id,
    item.name,
    item.unit,
    change,
    item.quantity,
    item.unit_price || 0,
    reason || null,
    user?.id ?? null,
    user?.name ?? null,
  );
}

// Code that wants to hear about every new activity (push notifications, see push.js).
const activityListeners = [];
export const onActivity = (fn) => activityListeners.push(fn);

export function logActivity(user, action, details = '') {
  db.prepare('INSERT INTO activity (user_id, user_name, action, details) VALUES (?, ?, ?, ?)').run(
    user?.id ?? null,
    user?.name ?? 'system',
    action,
    details,
  );
  for (const fn of activityListeners) {
    try {
      fn({ user_id: user?.id ?? null, user_name: user?.name ?? 'system', action, details });
    } catch (e) {
      console.error('[activity listener]', e.message);
    }
  }
}

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value == null ? null : String(value));
}

export const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export function stockStatus(item) {
  if (item.quantity <= 0) return 'out';
  if (item.quantity <= item.low_threshold) return 'low';
  return 'ok';
}

/**
 * Returns debts of a kind with paid total, balance and computed status.
 * scope 'business' (default) is what staff, reports and alerts use; 'personal' is the admin's own.
 */
export function listDebts(kind, scope = 'business') {
  const rows = db
    .prepare(
      `
    SELECT d.*, COALESCE(SUM(p.amount), 0) AS paid
    FROM debts d LEFT JOIN payments p ON p.debt_id = d.id
    WHERE d.kind = ? AND COALESCE(d.scope, 'business') = ?
    GROUP BY d.id
    ORDER BY d.start_date DESC, d.id DESC -- newest first
  `,
    )
    .all(kind, scope);
  // Fully paid credits and loans go to the bottom; the open ones keep the order above.
  return rows
    .map(decorateDebt)
    .sort((a, b) => (a.status === 'paid' ? 1 : 0) - (b.status === 'paid' ? 1 : 0));
}

/**
 * Personal records never show in business screens: this splits the activity log and the recently
 * deleted list ("Added personal expense", "Restored" of a personal record...) between the two.
 */
export const PERSONAL_LOG = `(action LIKE '%personal%' OR (action = 'Restored' AND details LIKE '%personal %'))`;

export function getDebt(id) {
  const row = db
    .prepare(
      `
    SELECT d.*, COALESCE(SUM(p.amount), 0) AS paid
    FROM debts d LEFT JOIN payments p ON p.debt_id = d.id
    WHERE d.id = ? GROUP BY d.id
  `,
    )
    .get(id);
  return row ? decorateDebt(row) : null;
}

function decorateDebt(d) {
  const balance = Math.max(0, +(d.amount - d.paid).toFixed(2));
  // credits: once fully paid, an admin or accountant must verify the money before it counts as a sale
  const verification =
    d.kind === 'credit' && balance <= 0 ? (d.verified_at ? 'verified' : 'pending') : null;
  const daysLeft = Math.round((new Date(d.due_date) - new Date(today())) / 86400000);
  let status;
  if (balance <= 0) status = 'paid';
  else if (daysLeft < 0) status = 'overdue';
  else if (d.paid > 0) status = 'partial';
  else status = 'unpaid';
  return { ...d, balance, days_left: daysLeft, status, verification };
}

/* ================= installment sales ================= */
// A sale paid over time under a signed agreement. The sale (W-…) takes the products out of stock,
// the unpaid balance is a credit (money owed to me), and this table holds the contract details.
db.exec(`
  CREATE TABLE IF NOT EXISTS installments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_no     TEXT UNIQUE,
    sale_id         INTEGER NOT NULL,
    debt_id         INTEGER,
    buyer_name      TEXT NOT NULL,
    buyer_phone     TEXT,
    buyer_email     TEXT,
    buyer_address   TEXT,
    id_type         TEXT NOT NULL DEFAULT 'national_id',   -- national_id | passport
    id_number       TEXT NOT NULL,
    date_of_birth   TEXT,
    sex             TEXT,
    nationality     TEXT,
    place_of_issue  TEXT,
    id_image        TEXT,                                  -- photo/scan of the ID or passport (front)
    id_image_back   TEXT,
    seller_rep      TEXT,
    seller_title    TEXT,
    equipment       TEXT NOT NULL DEFAULT '[]',            -- JSON rows: description, make_model, generation, serial, condition
    deposit_method  TEXT,
    warranty        TEXT,
    terms           TEXT,
    witness_name    TEXT,
    witness_contact TEXT,
    notes           TEXT,
    user_id         INTEGER,
    user_name       TEXT,
    created_at      TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS installment_schedule (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id    INTEGER NOT NULL REFERENCES installments(id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL,
    label      TEXT,
    due_date   TEXT NOT NULL,
    amount     REAL NOT NULL,
    remark     TEXT
  );
`);

// First run: start the Brands list with the shop's main brands (only once, so deleted ones stay deleted).
if (getSetting('brands_seeded') !== '1') {
  const add = db.prepare('INSERT OR IGNORE INTO brands (name) VALUES (?)');
  for (const b of [
    'HP',
    'Dell',
    'Lenovo',
    'Samsung',
    'Asus',
    'Apple',
    'Kaspersky',
    'D-Link',
    'TP-Link',
  ])
    add.run(b);
  setSetting('brands_seeded', '1');
}

// Installment payments used to keep their payment method only in the note ("MOMO CODE · ...").
// Copy it into payments.method once, so the cash book and dashboard put them in the right account.
if (!getSetting('installment_methods_backfilled')) {
  const known = (getSetting('payment_methods') || 'Cash, MOMO CODE, BK Transfer, BPR Transfer')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const fix = db.prepare('UPDATE payments SET method = ? WHERE id = ?');
  for (const p of db.prepare("SELECT id, note FROM payments WHERE method IS NULL AND note IS NOT NULL").all()) {
    const head = p.note.split(' · ')[0].trim().toLowerCase();
    const m = known.find((k) => k.toLowerCase() === head);
    if (m) fix.run(m, p.id);
  }
  setSetting('installment_methods_backfilled', '1');
}

// Credit / loan payments did not keep the time they were recorded, but the activity log did.
// Copy it once, only where exactly one payment and one log line match (person, amount, who, day).
if (!getSetting('payment_times_backfilled')) {
  const logs = new Map();
  for (const a of db
    .prepare(
      `SELECT user_name, action, details, at FROM activity
       WHERE action IN ('Recorded credit payment', 'Recorded loan payment', 'Installment payment')`,
    )
    .all()) {
    const key = [
      a.user_name,
      a.at.slice(0, 10),
      a.action === 'Recorded loan payment' ? 'loan' : 'credit',
      (a.details || '').replace(/ \(fully paid.*\)$/, '').replace(/^INS-\d+ /, ''),
    ].join('|');
    logs.set(key, [...(logs.get(key) || []), a.at]);
  }
  const groups = new Map();
  for (const p of db
    .prepare(
      `SELECT p.id, p.amount, p.paid_on, p.user_name, d.kind, d.person FROM payments p
       JOIN debts d ON d.id = p.debt_id WHERE p.created_at IS NULL`,
    )
    .all()) {
    const key = [p.user_name, p.paid_on, p.kind, `${p.person}: ${p.amount}`].join('|');
    groups.set(key, [...(groups.get(key) || []), p.id]);
  }
  const fix = db.prepare('UPDATE payments SET created_at = ? WHERE id = ?');
  for (const [key, ids] of groups) {
    const at = logs.get(key);
    if (ids.length === 1 && at?.length === 1) fix.run(at[0], ids[0]);
  }
  setSetting('payment_times_backfilled', '1');
}
