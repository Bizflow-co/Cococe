/**
 * Moves the shop's data from the SQLite file into MySQL (one time).
 *
 *   1. Put MYSQL_URL in .env, e.g. MYSQL_URL=mysql://maxcomputer:PASSWORD@127.0.0.1:3306/maxcomputer
 *   2. Stop the app.
 *   3. npm run db:to-mysql                 (copies data/maxcomputer.db)
 *      npm run db:to-mysql -- other.db     (copies another SQLite file, e.g. a backup)
 *   4. Start the app: it now uses MySQL. The SQLite file is left as it is.
 *
 * It creates the tables in MySQL (as the app would), then replaces all rows with the SQLite ones.
 * If MySQL already holds data, add --force to replace it.
 */
import { existsSync } from 'node:fs';

if (!process.env.MYSQL_URL) {
  console.error('Set MYSQL_URL in .env first (see .env.example).');
  process.exit(1);
}
const args = process.argv.slice(2);
const force = args.includes('--force');
const file = args.find((a) => !a.startsWith('--')) || process.env.DB_PATH || 'data/maxcomputer.db';
if (!existsSync(file)) {
  console.error(`SQLite file not found: ${file}`);
  process.exit(1);
}

const { db } = await import('../db.js');
// These create their own tables when loaded.
await import('../chat.js');
await import('../repairs.js');
const { importSqlite } = await import('../dbcopy.js');

const users = db.raw('SELECT COUNT(*) AS n FROM users').rows[0].n;
const stock = db.raw('SELECT COUNT(*) AS n FROM stock').rows[0].n;
if ((users || stock) && !force) {
  console.error(
    `MySQL already has data (${users} accounts, ${stock} products). Run again with --force to replace it with ${file}.`,
  );
  process.exit(1);
}

console.log(`Copying ${file} into MySQL…`);
const counts = importSqlite(db, file, { log: (line) => console.log('  ' + line) });
const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`Done: ${total} rows in ${Object.keys(counts).length} tables. Start the app with npm start.`);
db.close();
process.exit(0);
