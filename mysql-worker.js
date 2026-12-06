/**
 * Runs MySQL queries for mysql.js on a separate thread, so the rest of the app can keep calling
 * the database synchronously (db.prepare(sql).get / all / run), exactly as it does with SQLite.
 *
 * The main thread posts { sql } and sleeps on a shared flag; this thread runs the query with
 * mysql2, posts the result back on `port` and wakes the main thread.
 */
import { workerData, parentPort } from 'node:worker_threads';
import mysql from 'mysql2/promise';

const { url, sab, port, tz } = workerData;
const flag = new Int32Array(sab);
let conn = null;

// A MySQL on this computer: the password check may fetch the server's key directly (nothing in between).
// A MySQL elsewhere: always over TLS; MYSQL_SSL=insecure skips the certificate check (self-signed hosts).
const host = new URL(url).hostname;
const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
const security = local
  ? { allowPublicKeyRetrieval: true }
  : { ssl: { rejectUnauthorized: process.env.MYSQL_SSL !== 'insecure' } };

async function connect() {
  const c = await mysql.createConnection({
    uri: url,
    ...security,
    charset: 'utf8mb4', // server's default utf8mb4 collation (works on any MySQL 8 host)
    dateStrings: true, // DATE / DATETIME values come back as text, like SQLite
    decimalNumbers: true, // SUM() / AVG() come back as numbers, not strings
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false,
    flags: ['+FOUND_ROWS'], // UPDATE reports matched rows (like SQLite), not only changed ones
    enableKeepAlive: true,
  });
  // || joins text (like SQLite); '' is the only quote escape; no strict-mode surprises.
  await c.query("SET SESSION sql_mode = 'PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES,NO_ENGINE_SUBSTITUTION'");
  await c.query(`SET time_zone = '${tz}'`);
  c.on('error', () => {
    if (conn === c) conn = null;
  });
  conn = c;
}

parentPort.on('message', async ({ sql, close }) => {
  let reply;
  try {
    if (close) {
      if (conn) await conn.end();
      conn = null;
      reply = { ok: true };
    } else {
      if (!conn) await connect();
      const [res] = await conn.query(sql);
      reply = Array.isArray(res)
        ? { rows: res.map((r) => ({ ...r })) }
        : { changes: res.affectedRows, id: res.insertId };
    }
  } catch (e) {
    if (e.fatal) conn = null;
    reply = { error: { message: e.message, code: e.code, errno: e.errno } };
  }
  port.postMessage(reply);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
