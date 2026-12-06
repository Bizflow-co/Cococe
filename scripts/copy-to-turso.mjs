// Copies the local database (tables, indexes and every row) into an EMPTY Turso database,
// so the Vercel version of the app starts with the shop's existing data.
//
// Usage (PowerShell, in the project folder):
//   $env:TURSO_DATABASE_URL = "libsql://maxcomputer-<you>.turso.io"
//   $env:TURSO_AUTH_TOKEN  = "<token>"
//   node scripts/copy-to-turso.mjs                       # copies data/maxcomputer.db
//   node scripts/copy-to-turso.mjs path/to/backup.db     # or a backup file
//
// It refuses to run if the Turso database already has tables, so it can't overwrite live data.
// Login sessions are not copied (everyone signs in again online).
import { DatabaseSync } from 'node:sqlite';
// The shop's clock (APP_TZ, e.g. Africa/Kigali), else this computer's.
if (process.env.APP_TZ) process.env.TZ = process.env.APP_TZ;
import { createRequire } from 'node:module';

const source = process.argv[2] || process.env.DB_PATH || 'data/maxcomputer.db';
// TURSO_DATABASE_URL, or a local file path as the target (used to test this script).
const target = process.env.TURSO_DATABASE_URL || process.argv[3];
if (!target) {
  console.error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN first (see RENDER.md).');
  process.exit(1);
}

const Database = createRequire(import.meta.url)('libsql');
const local = new DatabaseSync(source, { readOnly: true });
const remote = new Database(
  target,
  process.env.TURSO_AUTH_TOKEN ? { authToken: process.env.TURSO_AUTH_TOKEN } : {},
);

const existing = remote
  .prepare(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  )
  .get().n;
if (existing) {
  console.error(
    `The Turso database already has ${existing} table(s). Use a new, empty database so nothing is overwritten.`,
  );
  process.exit(1);
}

const SKIP = new Set(['sessions']); // signed-in sessions stay behind

/** A value written as SQL text: NULL, a number, X'…' for binary data, or a quoted string. */
function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'bigint') return String(v);
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
}
const tables = local
  .prepare(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
  )
  .all();
const indexes = local
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY rowid")
  .all();

remote.exec('PRAGMA foreign_keys = OFF');
// Turso runs on UTC: default times written as 'localtime' become the shop's fixed offset (see db.js).
const shopOffset = `'${-new Date().getTimezoneOffset()} minutes'`;
for (const t of tables) remote.exec(t.sql.replace(/'localtime'/gi, shopOffset));
console.log(`Times use the shop's clock: UTC ${shopOffset.replace(/'/g, '')}.`);
console.log(`Created ${tables.length} tables.`);

let total = 0;
for (const t of tables) {
  if (SKIP.has(t.name)) continue;
  const cols = local
    .prepare(`PRAGMA table_info("${t.name}")`)
    .all()
    .map((c) => c.name);
  const rows = local.prepare(`SELECT * FROM "${t.name}"`).all();
  if (!rows.length) continue;
  // Each chunk goes as ONE request ("BEGIN; INSERT…; INSERT…; COMMIT;"): all-or-nothing, and fast
  // even from far away. (One request per row keeps a transaction open so long that Turso ends it.)
  const head = `INSERT INTO "${t.name}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES `;
  let chunk = [];
  let size = 0;
  const flush = () => {
    if (!chunk.length) return;
    try {
      remote.exec(`BEGIN;\n${chunk.join('\n')}\nCOMMIT;`);
    } catch (e) {
      throw new Error(`Copying ${t.name} failed: ${e.message}`);
    }
    chunk = [];
    size = 0;
  };
  for (const r of rows) {
    const stmt = `${head}(${cols.map((c) => sqlLiteral(r[c])).join(', ')});`;
    chunk.push(stmt);
    size += stmt.length;
    if (size > 400_000) flush();
  }
  flush();
  total += rows.length;
  console.log(`  ${t.name.padEnd(22)} ${rows.length}`);
}
for (const ix of indexes) remote.exec(ix.sql);
remote.exec('PRAGMA foreign_keys = ON');

// Check: every copied table has the same number of rows on both sides.
let ok = true;
for (const t of tables) {
  if (SKIP.has(t.name)) continue;
  const a = local.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get().n;
  const b = remote.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get().n;
  if (a !== b) {
    ok = false;
    console.error(`  MISMATCH ${t.name}: local ${a}, Turso ${b}`);
  }
}
console.log(
  ok ? `Done: ${total} rows copied and checked.` : 'Finished WITH MISMATCHES, see above.',
);
process.exit(ok ? 0 : 1);
