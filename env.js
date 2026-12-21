// Loads settings from .env when the app is started without `--env-file`
// (for example by cPanel's "Setup Node.js App", which runs `node server.js`).
// Variables that are already set are never overwritten.
// Must be the first import in server.js so other modules see these settings.
import { existsSync } from 'node:fs';

if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    console.error('Could not read .env:', error.message);
  }
}

// The shop's own time zone (e.g. Africa/Kigali) decides what "today" is for dashboards,
// cash book days and reminders. It wins over the hosting server's TZ, which cPanel
// sets to the server's location.
if (process.env.SHOP_TIMEZONE) process.env.TZ = process.env.SHOP_TIMEZONE;
