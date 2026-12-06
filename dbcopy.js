/**
 * Copies data between a SQLite file and the MySQL database (MySQL mode only, see mysql.js).
 *
 *  importSqlite(db, file): replaces ALL data in MySQL with the data in a SQLite file
 *    (moving to MySQL with `npm run db:to-mysql`, and Settings › Restore backup).
 *  exportSqlite(db, file): writes all MySQL data to a new SQLite file
 *    (Settings › Download backup), so backups stay one .db file, as before.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, unlinkSync } from 'node:fs';
import { literal } from './mysql.js';

const BATCH_BYTES = 8 * 1024 * 1024; // keep each INSERT well under max_allowed_packet

const q = (name) => '`' + String(name).replace(/`/g, '``') + '`';
const dq = (name) => '"' + String(name).replace(/"/g, '""') + '"';

function mysqlTables(db) {
  return db
    .raw(
      "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY TABLE_NAME",
    )
    .rows.map((r) => r.name);
}
function mysqlColumns(db, table) {
  return db.raw(
    `SELECT COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_KEY AS ckey, EXTRA AS extra, IS_NULLABLE AS nullable
     FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ${literal(table)}
     ORDER BY ORDINAL_POSITION`,
  ).rows;
}

/** Replaces every table's rows in MySQL with the rows of the same table in the SQLite file. */
export function importSqlite(db, file, { log = () => {} } = {}) {
  const src = new DatabaseSync(file, { readOnly: true });
  const counts = {};
  try {
    const srcTables = new Set(
      src
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((r) => r.name),
    );
    const tables = mysqlTables(db);
    db.raw('SET FOREIGN_KEY_CHECKS = 0');
    db.raw('START TRANSACTION');
    try {
      for (const t of tables) db.raw(`DELETE FROM ${q(t)}`);
      for (const t of tables) {
        if (!srcTables.has(t)) continue;
        const myCols = new Set(mysqlColumns(db, t).map((c) => c.name));
        const cols = src
          .prepare(`PRAGMA table_info(${dq(t)})`)
          .all()
          .map((c) => c.name)
          .filter((c) => myCols.has(c));
        if (!cols.length) continue;
        const head = `INSERT INTO ${q(t)} (${cols.map(q).join(', ')}) VALUES `;
        let values = [];
        let size = 0;
        let n = 0;
        const flush = () => {
          if (!values.length) return;
          db.raw(head + values.join(',\n'));
          values = [];
          size = 0;
        };
        for (const row of src.prepare(`SELECT ${cols.map(dq).join(', ')} FROM ${dq(t)}`).iterate()) {
          const v = '(' + cols.map((c) => literal(row[c])).join(', ') + ')';
          if (size + v.length > BATCH_BYTES) flush();
          values.push(v);
          size += v.length;
          n++;
        }
        flush();
        counts[t] = n;
        log(`${t}: ${n}`);
      }
      db.raw('COMMIT');
    } catch (e) {
      db.raw('ROLLBACK');
      throw e;
    } finally {
      db.raw('SET FOREIGN_KEY_CHECKS = 1');
    }
  } finally {
    src.close();
  }
  return counts;
}

const sqliteType = (t) =>
  /int/.test(t) ? 'INTEGER' : /double|float|decimal|real/.test(t) ? 'REAL' : /blob|binary/.test(t) ? 'BLOB' : 'TEXT';

/** Writes every MySQL table to a new SQLite file (columns, primary keys, unique indexes and rows). */
export function exportSqlite(db, file) {
  if (existsSync(file)) unlinkSync(file);
  const out = new DatabaseSync(file);
  try {
    out.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
    for (const t of mysqlTables(db)) {
      const cols = mysqlColumns(db, t);
      const pk = cols.filter((c) => c.ckey === 'PRI').map((c) => c.name);
      const defs = cols.map((c) =>
        c.extra.includes('auto_increment')
          ? `${dq(c.name)} INTEGER PRIMARY KEY AUTOINCREMENT`
          : `${dq(c.name)} ${sqliteType(c.type)}${c.nullable === 'NO' ? ' NOT NULL' : ''}`,
      );
      if (pk.length && !cols.some((c) => c.extra.includes('auto_increment')))
        defs.push(`PRIMARY KEY (${pk.map(dq).join(', ')})`);
      out.exec(`CREATE TABLE ${dq(t)} (${defs.join(', ')})`);

      const idx = {};
      for (const r of db.raw(
        `SELECT INDEX_NAME AS name, NON_UNIQUE AS nu, COLUMN_NAME AS col FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = ${literal(t)} AND INDEX_NAME <> 'PRIMARY'
         ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
      ).rows)
        (idx[r.name] ||= { unique: !Number(r.nu), cols: [] }).cols.push(r.col);
      for (const [name, x] of Object.entries(idx))
        out.exec(
          `CREATE ${x.unique ? 'UNIQUE ' : ''}INDEX ${dq(`${t}_${name}`)} ON ${dq(t)} (${x.cols.map(dq).join(', ')})`,
        );

      const names = cols.map((c) => c.name);
      const ins = out.prepare(
        `INSERT INTO ${dq(t)} (${names.map(dq).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      );
      const order = pk.length ? ` ORDER BY ${pk.map(q).join(', ')}` : '';
      out.exec('BEGIN');
      for (let offset = 0; ; offset += 500) {
        const rows = db.raw(`SELECT * FROM ${q(t)}${order} LIMIT 500 OFFSET ${offset}`).rows;
        for (const r of rows) ins.run(...names.map((c) => (r[c] === undefined ? null : r[c])));
        if (rows.length < 500) break;
      }
      out.exec('COMMIT');
    }
  } finally {
    out.close();
  }
}
