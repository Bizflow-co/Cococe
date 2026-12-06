// cPanel (Passenger) starts this file: it loads the settings in .env, then starts the shop.
// Startup errors go to startup-error.log next to this file, since Passenger hides them.
// No top-level await here: Passenger loads the startup file with require().
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (f) => fileURLToPath(new URL(f, import.meta.url));
try {
  if (existsSync(here('./.env'))) process.loadEnvFile(here('./.env'));
} catch (e) {
  writeFileSync(here('./startup-error.log'), 'env: ' + (e.stack || e));
}
import('./server.js').catch((e) => {
  writeFileSync(here('./startup-error.log'), process.version + '\n' + (e.stack || e));
  process.exit(1);
});
