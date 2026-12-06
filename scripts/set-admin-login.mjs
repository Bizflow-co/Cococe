// Changes the sign-in email and password of the main admin account (the first admin).
// Makes a backup of the database first.
// Usage:  node scripts/set-admin-login.mjs <email> <password>
import { copyFileSync } from 'node:fs';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: node scripts/set-admin-login.mjs <email> <password>');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('That is not a valid email address');
  process.exit(1);
}
if (password.length < 8) {
  console.error('Password must be at least 8 characters');
  process.exit(1);
}

const DB_PATH = process.env.DB_PATH || 'data/maxcomputer.db';
const backup = DB_PATH.replace(/\.db$/, '') + `-backup-before-login-change-${Date.now()}.db`;
copyFileSync(DB_PATH, backup);

const { db } = await import('../db.js');
const { hashPassword } = await import('../auth.js');

const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
if (!admin) {
  console.error('No admin account found');
  process.exit(1);
}
const clash = db
  .prepare('SELECT id FROM users WHERE email = ? AND id != ?')
  .get(email.toLowerCase(), admin.id);
if (clash) {
  console.error(`${email} is already used by another account (id ${clash.id})`);
  process.exit(1);
}

db.prepare("UPDATE users SET email = ?, password_hash = ?, status = 'active' WHERE id = ?").run(
  email.toLowerCase(),
  hashPassword(password),
  admin.id,
);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin.id);

console.log(`Done. ${admin.name} (admin) now signs in with ${email.toLowerCase()}`);
console.log(`Backup saved as ${backup}`);
