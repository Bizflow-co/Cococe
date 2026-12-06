// Daily backup: a compressed, consistent copy of the database (copies older than KEEP_DAYS are deleted)
// plus a mirror of the chat files (photos/documents shared in chat).
// Usage: DB_PATH=... BACKUP_DIR=... node scripts/backup.mjs
import { DatabaseSync } from 'node:sqlite';
import {
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
  createReadStream,
  createWriteStream,
  existsSync,
  copyFileSync,
  renameSync,
  utimesSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const DB_PATH = process.env.DB_PATH || 'data/maxcomputer.db';
const BACKUP_DIR = process.env.BACKUP_DIR || 'backups';
const KEEP_DAYS = Number(process.env.KEEP_DAYS || 30);

mkdirSync(BACKUP_DIR, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const raw = join(BACKUP_DIR, `maxcomputer-${stamp}.db`);

// VACUUM INTO makes a clean copy even while the app is running.
const db = new DatabaseSync(DB_PATH);
db.exec(`VACUUM INTO '${raw.replace(/'/g, "''")}'`);
db.close();

await pipeline(createReadStream(raw), createGzip(), createWriteStream(raw + '.gz'));
unlinkSync(raw);

const cutoff = Date.now() - KEEP_DAYS * 86400000;
for (const f of readdirSync(BACKUP_DIR)) {
  const p = join(BACKUP_DIR, f);
  if (f.endsWith('.db.gz') && statSync(p).mtimeMs < cutoff) unlinkSync(p);
}
console.log(`${new Date().toISOString()} backup written: ${raw}.gz`);

// ---- chat files ----
// Chat files never change once sent, so only new ones are copied. A file deleted from chat is moved to
// chat-files/.removed in the backup and kept KEEP_DAYS more, so an accidental delete can still be recovered.
const FILES_SRC = join(dirname(DB_PATH), 'chat-files');
const FILES_DST = join(BACKUP_DIR, 'chat-files');
const REMOVED = join(FILES_DST, '.removed');
if (existsSync(FILES_SRC)) {
  mkdirSync(REMOVED, { recursive: true });
  const src = new Set(readdirSync(FILES_SRC).filter((f) => statSync(join(FILES_SRC, f)).isFile()));
  let copied = 0,
    removed = 0,
    purged = 0;
  for (const f of src) {
    if (!existsSync(join(FILES_DST, f))) {
      copyFileSync(join(FILES_SRC, f), join(FILES_DST, f));
      copied++;
    }
  }
  for (const f of readdirSync(FILES_DST)) {
    const p = join(FILES_DST, f);
    if (f === '.removed' || src.has(f) || !statSync(p).isFile()) continue;
    const to = join(REMOVED, f);
    renameSync(p, to);
    const now = new Date();
    utimesSync(to, now, now); // start the KEEP_DAYS clock from today
    removed++;
  }
  for (const f of readdirSync(REMOVED)) {
    const p = join(REMOVED, f);
    if (statSync(p).mtimeMs < cutoff) {
      unlinkSync(p);
      purged++;
    }
  }
  console.log(
    `${new Date().toISOString()} chat files: ${src.size} backed up (${copied} new), ${removed} moved to .removed, ${purged} purged`,
  );
}
