/**
 * Automatic daily backups, made by the app itself (the cPanel hosting has no backup job of its own).
 *
 * Once a day the whole database is copied (VACUUM INTO: a clean copy while the app keeps running),
 * compressed, kept on the server for KEEP_DAYS in BACKUP_DIR, and emailed to the backup address so a
 * copy also lives OFF the server. The admin sees the last result on Settings → Backup and can make
 * and email one at any time. Settings → Restore backup takes the emailed .db.gz file as it is.
 */
import { mkdirSync, readdirSync, statSync, unlinkSync, createReadStream, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { db, DB_PATH, CLOUD_DB, getSetting, setSetting, today } from './db.js';
import { emailFile, smtpReady, adminEmail } from './notifier.js';

// On Vercel only the temp folder can be written, so the emailed copy is the one that lasts.
const BACKUP_DIR = resolve(
  process.env.BACKUP_DIR || (CLOUD_DB ? join(tmpdir(), 'cococe-backups') : join(dirname(DB_PATH), '..', 'backups')),
);
const KEEP_DAYS = Number(process.env.KEEP_DAYS || 14);
// Gmail / Google Workspace take attachments up to 25 MB (the file grows about a third when sent).
const EMAIL_MAX = 18 * 1024 * 1024;

const mb = (n) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;

/** Where the daily backup is emailed: its own setting, else the alerts address. */
export const backupEmail = () => getSetting('backup_email') || adminEmail();

let running = null;

/**
 * Makes a backup now: a compressed copy on the server, then emailed (unless `email` is false).
 * Returns what happened; the result is also kept for Settings → Backup.
 */
export function runBackup({ email = true, by = 'automatic' } = {}) {
  if (running) return running; // one at a time
  running = (async () => {
    const result = { at: new Date().toISOString(), day: today(), by };
    try {
      mkdirSync(BACKUP_DIR, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const raw = join(BACKUP_DIR, `cococe-${stamp}.db`);
      db.exec(`VACUUM INTO '${raw.replace(/'/g, "''")}'`);
      await pipeline(createReadStream(raw), createGzip({ level: 9 }), createWriteStream(raw + '.gz'));
      unlinkSync(raw);
      result.file = raw + '.gz';
      result.size = statSync(result.file).size;
      prune();

      const to = backupEmail();
      if (!email) result.emailed = false;
      else if (!smtpReady() || !to) result.email_error = 'Email is not set up, so it stayed on the server only.';
      else if (result.size > EMAIL_MAX)
        result.email_error = `Too big to email (${mb(result.size)}). Use "Download backup" and keep it safe.`;
      else {
        try {
          await emailFile(to, `Backup ${today()} (${mb(result.size)})`, backupMailHtml(result), {
            filename: `cococe-backup-${today()}.db.gz`,
            path: result.file,
          });
          result.emailed = to;
        } catch (e) {
          result.email_error = "Couldn't email it: " + String(e.message).slice(0, 160);
        }
      }
    } catch (e) {
      result.error = String(e.message).slice(0, 300);
      console.error('Backup failed:', e);
    }
    setSetting('last_backup', JSON.stringify(result));
    if (!result.error) setSetting('last_backup_day', result.day);
    console.log('[backup]', JSON.stringify(result));
    return result;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Backups older than KEEP_DAYS are removed from the server (the emailed ones stay in the inbox). */
function prune() {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  for (const f of readdirSync(BACKUP_DIR)) {
    const p = join(BACKUP_DIR, f);
    if (/^cococe-.*\.db(\.gz)?$/.test(f) && statSync(p).mtimeMs < cutoff) unlinkSync(p);
  }
}

/** For Settings → Backup. */
export function backupStatus() {
  let last = null;
  try {
    last = JSON.parse(getSetting('last_backup') || 'null');
  } catch {}
  let kept = 0;
  try {
    kept = readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db.gz')).length;
  } catch {}
  return {
    last: last && { ...last, file: undefined, size_text: last.size ? mb(last.size) : '' },
    backup_email: getSetting('backup_email') || '',
    sends_to: backupEmail(),
    email_ready: smtpReady() && Boolean(backupEmail()),
    kept_on_server: kept,
    keep_days: KEEP_DAYS,
  };
}

function backupMailHtml(r) {
  return `<div style="font-family:Arial,sans-serif;max-width:520px;color:#13201a">
    <h2 style="color:#ed1c24;margin:0 0 8px">Daily backup</h2>
    <p>Attached is a full copy of the business data (stock, sales, money, customers, staff) from <b>${r.day}</b>, ${mb(r.size)}.</p>
    <p><b>Keep this email.</b> If the server ever loses its data, sign in as admin and use
    <b>Settings → Backup → Restore backup</b> with the attached file (no need to unzip it).</p>
    <p style="color:#6b7770;font-size:13px">The file holds private business and customer data. Don't forward it. Older backups can be deleted from your inbox after a few weeks.</p>
  </div>`;
}

/** Checks every 30 minutes and makes the day's backup once, early in the day (shop time zone). */
export function startBackups() {
  const tick = () => {
    if (getSetting('last_backup_day') === today()) return;
    runBackup().catch(() => {});
  };
  setTimeout(tick, 60 * 1000); // a minute after start, so a restart doesn't slow the first pages
  setInterval(tick, 30 * 60 * 1000);
}
