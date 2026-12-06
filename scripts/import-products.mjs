// Import products from a JSON catalogue (e.g. data/imports/cococe.json) into stock.
// Same logic as the "Import products" button on the Stock page (see importer.js).
// Usage: node scripts/import-products.mjs <file.json> [--qty 5] [--usd-rate 1450] [--hidden] [--dry-run]
// Backs up the database first (data/backup-before-import-<stamp>.db).
import { readFileSync } from 'node:fs';
import { db } from '../db.js';
import { planImport, runImport } from '../importer.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.match(/^--(qty|usd-rate)$/));
if (!file) {
  console.error(
    'Usage: node scripts/import-products.mjs <file.json> [--qty 5] [--usd-rate 1450] [--hidden] [--dry-run]',
  );
  process.exit(1);
}

const data = JSON.parse(readFileSync(file, 'utf8'));
const opts = {
  qty: Number(opt('qty', 5)),
  usdRate: Number(opt('usd-rate', 1450)),
  onStore: !args.includes('--hidden'),
};

const plan = planImport(data, opts);
for (const r of plan) {
  console.log(
    r.skip
      ? `skip  ${r.name} (${r.skip})`
      : `add   ${r.name}  →  Rwf ${r.price.toLocaleString('en-US')} × ${r.quantity}`,
  );
}
const count = plan.filter((r) => !r.skip).length;
if (args.includes('--dry-run')) {
  console.log(`\nDry run: ${count} product(s) would be added.`);
  process.exit(0);
}
if (!count) {
  console.log('\nNothing to import.');
  process.exit(0);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const backup = `data/backup-before-import-${stamp}.db`;
db.exec(`VACUUM INTO '${backup}'`);
console.log(`\nBackup written: ${backup}`);

const res = await runImport(data, opts);
res.warnings.forEach((w) => console.warn(`  ! ${w}`));
console.log(`Imported ${res.added} product(s).`);
