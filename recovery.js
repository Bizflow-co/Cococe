import { db, PERSONAL_LOG, CLOUD_DB, IS_MYSQL, logActivity } from './db.js';
import { requireAdmin } from './auth.js';

/*
 * Recently deleted: every delete (and every sale void) can be undone by the admin for 72 hours.
 *
 * While such a request runs, TEMP triggers on every table write each row it deletes, changes or
 * adds into temp.undo_log. Those changes are saved as one "trash" entry. Restoring plays them
 * back in reverse: deleted rows are put back with their old ids, changed values are set back,
 * rows the action added (e.g. "returned to stock" movements) are removed.
 *
 * A value someone changed again since the delete is not overwritten: numbers such as a stock
 * quantity are corrected by the difference; anything else stops the restore with a clear message.
 */

export const KEEP_MS = 72 * 60 * 60 * 1000;

// Never recorded: logins, codes, the activity log itself, and chat (deleted chat files are gone).
const SKIP = new Set([
  'sessions',
  'shop_sessions',
  'rate_limits',
  'shop_otps',
  'activity',
  'trash',
  'chat_messages',
  'chat_reads',
  'chat_reactions',
]);

let ready = false;
const tables = new Map(); // name -> { cols, idAlias }

const q = (name) => `"${name.replace(/"/g, '""')}"`;

/** Creates the trash table and the recording triggers. Call once all tables exist. */
export function setupRecovery() {
  // Turso runs writes remotely (temp triggers would never see them) and MySQL has no temp triggers
  if (CLOUD_DB || IS_MYSQL) return;
  db.exec(`CREATE TABLE IF NOT EXISTS trash (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at  INTEGER NOT NULL,
    at          TEXT DEFAULT (datetime('now','localtime')),
    user_id     INTEGER,
    user_name   TEXT,
    action      TEXT,
    details     TEXT,
    changes     TEXT NOT NULL,
    restored_at TEXT,
    restored_by TEXT
  )`);
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS undo_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT, op TEXT, rid INTEGER, old TEXT, new TEXT)`);
  db.exec('CREATE TEMP TABLE IF NOT EXISTS undo_on (x INTEGER)');

  const names = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .filter((t) => !SKIP.has(t.name) && !/WITHOUT\s+ROWID|VIRTUAL/i.test(t.sql || ''));
  for (const { name } of names) {
    const info = db.prepare(`PRAGMA table_info(${q(name)})`).all();
    if (info.some((c) => /BLOB/i.test(c.type || ''))) continue;
    const pks = info.filter((c) => c.pk > 0);
    const idAlias = pks.length === 1 && /^INTEGER$/i.test(pks[0].type) ? pks[0].name : null;
    const cols = info.map((c) => c.name);
    tables.set(name, { cols, idAlias });
    const json = (row) => `json_object(${cols.map((c) => `'${c.replace(/'/g, "''")}', ${row}.${q(c)}`).join(', ')})`;
    const when = 'WHEN EXISTS (SELECT 1 FROM temp.undo_on)';
    const t = q(name);
    const lit = `'${name.replace(/'/g, "''")}'`;
    db.exec(`DROP TRIGGER IF EXISTS temp.${q('undo_d_' + name)}`);
    db.exec(`DROP TRIGGER IF EXISTS temp.${q('undo_u_' + name)}`);
    db.exec(`DROP TRIGGER IF EXISTS temp.${q('undo_i_' + name)}`);
    db.exec(`CREATE TEMP TRIGGER ${q('undo_d_' + name)} AFTER DELETE ON main.${t} ${when}
      BEGIN INSERT INTO undo_log (tbl, op, rid, old) VALUES (${lit}, 'D', OLD.rowid, ${json('OLD')}); END`);
    db.exec(`CREATE TEMP TRIGGER ${q('undo_u_' + name)} AFTER UPDATE ON main.${t} ${when}
      BEGIN INSERT INTO undo_log (tbl, op, rid, old, new) VALUES (${lit}, 'U', OLD.rowid, ${json('OLD')}, ${json('NEW')}); END`);
    db.exec(`CREATE TEMP TRIGGER ${q('undo_i_' + name)} AFTER INSERT ON main.${t} ${when}
      BEGIN INSERT INTO undo_log (tbl, op, rid) VALUES (${lit}, 'I', NEW.rowid); END`);
  }
  purge();
  ready = true;
}

function purge() {
  db.prepare('DELETE FROM trash WHERE created_at < ?').run(Date.now() - KEEP_MS);
}

/**
 * Express middleware for /api: records what DELETE requests and sale voids change.
 * Recording stays on only while the handler runs synchronously (where its database work is),
 * so other requests are never mixed in.
 */
export function recordDeletes(req, res, next) {
  const isVoid = req.method === 'POST' && /^\/api\/sales\/\d+\/void$/.test(req.originalUrl.split('?')[0]);
  if (!ready || !req.user || !(req.method === 'DELETE' || isVoid)) return next();
  const lastActivity = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM activity').get().n;
  db.exec('DELETE FROM temp.undo_log');
  db.exec('INSERT INTO temp.undo_on VALUES (1)');
  try {
    next();
  } finally {
    db.exec('DELETE FROM temp.undo_on');
    try {
      save(req, lastActivity);
    } catch (e) {
      console.error('Recently deleted: could not save', e.message);
    }
  }
}

function save(req, lastActivity) {
  const changes = db.prepare('SELECT tbl, op, rid, old, new FROM temp.undo_log ORDER BY seq').all();
  db.exec('DELETE FROM temp.undo_log');
  if (!changes.some((c) => c.op !== 'I')) return; // nothing was removed or changed
  const acts = db
    .prepare('SELECT action, details FROM activity WHERE id > ? ORDER BY id')
    .all(lastActivity);
  const main = acts[0];
  db.prepare(
    'INSERT INTO trash (created_at, user_id, user_name, action, details, changes) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    Date.now(),
    req.user.id,
    req.user.name,
    main?.action || `Deleted (${req.originalUrl.replace(/^\/api\//, '').split('?')[0]})`,
    acts.length ? acts.map((a) => a.details).filter(Boolean).join(' · ') : null,
    JSON.stringify(changes),
  );
}

const same = (a, b) => (a ?? null) === (b ?? null) || (a != null && b != null && String(a) === String(b));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Puts back what one trash entry removed or changed. Throws with a readable reason. */
export function restore(entry) {
  const changes = JSON.parse(entry.changes);
  db.exec('BEGIN');
  try {
    db.exec('PRAGMA defer_foreign_keys = ON'); // parents and children come back in any order
    const touchedStock = new Set();
    for (const c of [...changes].reverse()) {
      const t = tables.get(c.tbl);
      if (!t) throw new Error(`Can't restore: the ${c.tbl} table has changed.`);
      const exists = db.prepare(`SELECT * FROM ${q(c.tbl)} WHERE rowid = ?`).get(c.rid);
      if (c.op === 'I') {
        if (exists) db.prepare(`DELETE FROM ${q(c.tbl)} WHERE rowid = ?`).run(c.rid);
      } else if (c.op === 'D') {
        if (exists) throw new Error(`Can't restore: a ${c.tbl} record with the same number exists again.`);
        const row = JSON.parse(c.old);
        const cols = t.cols.filter((k) => k in row);
        const withRowid = !t.idAlias;
        db.prepare(
          `INSERT INTO ${q(c.tbl)} (${withRowid ? 'rowid, ' : ''}${cols.map(q).join(', ')})
           VALUES (${withRowid ? '?, ' : ''}${cols.map(() => '?').join(', ')})`,
        ).run(...(withRowid ? [c.rid] : []), ...cols.map((k) => row[k]));
      } else {
        if (!exists) throw new Error(`Can't restore: a ${c.tbl} record it changed was deleted since.`);
        const before = JSON.parse(c.old);
        const after = JSON.parse(c.new);
        const set = {};
        for (const k of Object.keys(before)) {
          if (same(before[k], after[k])) continue;
          if (same(exists[k], after[k])) set[k] = before[k];
          else if (isNum(before[k]) && isNum(after[k]) && isNum(exists[k]))
            set[k] = Math.round((exists[k] + before[k] - after[k]) * 100) / 100; // e.g. stock sold since
          else if (/(_at|_on|^at)$/.test(k)) continue; // a newer time stamp: keep it
          else
            throw new Error(
              `Can't restore: "${k}" of a ${c.tbl} record was changed after this (now ${exists[k]}).`,
            );
        }
        const keys = Object.keys(set);
        if (keys.length)
          db.prepare(`UPDATE ${q(c.tbl)} SET ${keys.map((k) => `${q(k)} = ?`).join(', ')} WHERE rowid = ?`).run(
            ...keys.map((k) => set[k]),
            c.rid,
          );
        if (c.tbl === 'stock') touchedStock.add(c.rid);
      }
    }
    for (const id of touchedStock) {
      const s = db.prepare('SELECT name, quantity FROM stock WHERE rowid = ?').get(id);
      if (s && s.quantity < 0)
        throw new Error(`Can't restore: not enough "${s.name}" in stock any more (it would be ${s.quantity}).`);
    }
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    if (/constraint/i.test(e.message)) throw new Error(`Can't restore: ${e.message}`);
    throw e;
  }
}

const summary = (changes) => {
  const n = {};
  for (const c of changes) if (c.op === 'D') n[c.tbl] = (n[c.tbl] || 0) + 1;
  return n;
};

export function registerRecoveryRoutes(app) {
  app.get('/api/trash', requireAdmin, (req, res) => {
    if (!ready) return res.json(null); // not available on this database: the page hides the list
    purge();
    res.json(
      db
        .prepare(
          `SELECT * FROM trash WHERE ${req.query.scope === 'personal' ? '' : 'NOT '}${PERSONAL_LOG} ORDER BY id DESC`,
        )
        .all()
        .map(({ changes, ...t }) => ({
          ...t,
          expires_at: t.created_at + KEEP_MS,
          removed: summary(JSON.parse(changes)),
        })),
    );
  });

  app.post('/api/trash/:id/restore', requireAdmin, (req, res) => {
    const entry = ready && db.prepare('SELECT * FROM trash WHERE id = ?').get(req.params.id);
    if (!entry) return res.status(404).json({ error: 'Not found, or older than 72 hours' });
    if (entry.restored_at) return res.status(400).json({ error: 'Already restored' });
    if (Date.now() - entry.created_at > KEEP_MS)
      return res.status(400).json({ error: 'More than 72 hours ago: it can no longer be restored' });
    try {
      restore(entry);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    db.prepare("UPDATE trash SET restored_at = datetime('now','localtime'), restored_by = ? WHERE id = ?").run(
      req.user.name,
      entry.id,
    );
    logActivity(req.user, 'Restored', `${entry.action}${entry.details ? ': ' + entry.details : ''}`);
    res.json({ ok: true });
  });
}
