// Vercel entry point: Vercel runs the Express app (server.js) as one serverless function.
// Every request that is not a built file (client/dist) is sent here by vercel.json.
// The database is Turso (TURSO_DATABASE_URL), since a Vercel function has no lasting disk.
import 'libsql'; // load the Turso driver statically so Vercel bundles it
export { default } from '../server.js';
