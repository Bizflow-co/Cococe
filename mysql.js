/**
 * MySQL database for Max Computer, used when MYSQL_URL is set (see .env.example).
 *
 * The app was written for SQLite: it calls db.prepare(sql).get / all / run and db.exec(sql),
 * synchronously, with SQLite SQL. This file gives MySQL that same shape, so none of the ~500
 * queries in the app had to change:
 *
 *  - Queries run on a worker thread (mysql-worker.js); the caller waits for the answer.
 *  - Each statement is translated once from SQLite SQL to MySQL SQL (then cached):
 *      datetime('now','localtime') → DATE_FORMAT(NOW(), …)      INSERT OR IGNORE → INSERT IGNORE
 *      ON CONFLICT(…) DO UPDATE    → ON DUPLICATE KEY UPDATE    MAX(a, b) → GREATEST(a, b)
 *      INTEGER PRIMARY KEY AUTOINCREMENT → BIGINT AUTO_INCREMENT, TEXT → LONGTEXT / VARCHAR(255)
 *      PRAGMA table_info(t) → information_schema, CREATE INDEX IF NOT EXISTS → skipped if present …
 *  - Values are written into the SQL as safe literals ('' quoting, NO_BACKSLASH_ESCAPES mode).
 *
 * Times: the MySQL session uses this server's UTC offset, so NOW() matches SQLite's 'localtime'.
 */
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

/* ============================== connection ============================== */

export function openMySQL(url) {
  const sab = new SharedArrayBuffer(4);
  const flag = new Int32Array(sab);
  const { port1, port2 } = new MessageChannel();
  const off = -new Date().getTimezoneOffset();
  const tz = `${off < 0 ? '-' : '+'}${String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')}:${String(Math.abs(off) % 60).padStart(2, '0')}`;
  const worker = new Worker(new URL('./mysql-worker.js', import.meta.url), {
    workerData: { url, sab, port: port2, tz },
    transferList: [port2],
  });
  worker.unref();

  function send(msg) {
    Atomics.store(flag, 0, 0);
    worker.postMessage(msg);
    if (Atomics.wait(flag, 0, 0, 120_000) === 'timed-out') throw new Error('MySQL did not answer in 2 minutes');
    const m = receiveMessageOnPort(port1)?.message;
    if (!m) throw new Error('MySQL: no answer from the database thread');
    if (m.error) {
      const e = new Error(`${m.error.message}`);
      e.code = m.error.code;
      e.errno = m.error.errno;
      throw e;
    }
    return m;
  }
  /** Runs one MySQL statement as is: { rows } for SELECT, { changes, id } otherwise. */
  const raw = (sql) => send({ sql });

  // Check the connection now, so a wrong MYSQL_URL fails at start-up with a clear message.
  try {
    raw('SELECT 1');
  } catch (e) {
    throw new Error(`Cannot connect to MySQL (MYSQL_URL): ${e.message}`);
  }
  // MariaDB (common on cPanel hosting) has no "AS excluded" row alias: it uses VALUES(column).
  const mariadb = /mariadb/i.test(raw('SELECT VERSION() AS v').rows[0].v);

  const cache = new Map();
  function compiled(sql) {
    let c = cache.get(sql);
    if (!c) {
      const parts = splitStatements(sql);
      if (parts.length > 1) throw new Error('prepare() takes one statement');
      c = compileStatement(parts[0] || '');
      if (mariadb && c.kind === 'sql') c = { ...c, text: forMariaDB(c.text) };
      if (sql.length < 4000) {
        if (cache.size > 3000) cache.clear();
        cache.set(sql, c);
      }
    }
    return c;
  }

  function execute(c, args) {
    if (c.kind === 'noop') return { rows: [], changes: 0, id: 0 };
    if (c.kind === 'fn') return c.fn(api);
    return raw(bind(c.text, args));
  }

  const api = {
    isMySQL: true,
    raw,
    /** Translates and runs one statement with values (used by runtime DDL helpers). */
    query: (sql, ...args) => execute(compiled(sql), args),
    prepare(sql) {
      const c = compiled(sql);
      return {
        get: (...a) => execute(c, a).rows?.[0],
        all: (...a) => execute(c, a).rows || [],
        run: (...a) => {
          const r = execute(c, a);
          return { changes: r.changes ?? 0, lastInsertRowid: r.id ?? 0 };
        },
      };
    },
    exec(sql) {
      for (const s of splitStatements(sql)) execute(compileStatement(s), []);
    },
    close() {
      try {
        send({ close: true });
      } catch {}
      worker.terminate();
    },
  };
  return api;
}

/* ============================== values ============================== */

/** A JavaScript value as a MySQL literal. `numeric`: the value sits after LIMIT / OFFSET. */
export function literal(v, numeric = false) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? (v < 0 ? `(${v})` : String(v)) : 'NULL';
  if (typeof v === 'bigint') return v < 0n ? `(${v})` : v.toString();
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`;
  if (v instanceof Date) v = v.toISOString();
  const s = String(v);
  if (numeric && /^\s*\d+\s*$/.test(s)) return s.trim();
  return "'" + s.replace(/'/g, "''") + "'";
}

const MARK = '\u0001';
/** Puts the values into the translated SQL (positional ?, ?NNN or named :x / @x / $x). */
function bind(text, args) {
  if (!text.includes(MARK)) return text;
  const first = args[0];
  const named =
    args.length === 1 &&
    first &&
    typeof first === 'object' &&
    !(first instanceof Uint8Array) &&
    !(first instanceof Date) &&
    !Array.isArray(first)
      ? first
      : null;
  const pieces = text.split(MARK);
  let out = '';
  for (let i = 0; i < pieces.length; i++) {
    if (i % 2 === 0) {
      out += pieces[i];
      continue;
    }
    const ref = pieces[i];
    const v = /^\d+$/.test(ref)
      ? args[Number(ref)]
      : named
        ? (named[ref] ?? named[':' + ref] ?? named['@' + ref] ?? named['$' + ref])
        : undefined;
    const numeric = /\b(LIMIT|OFFSET)\s*$/i.test(out) || /\bLIMIT\s+\S+\s*,\s*$/i.test(out);
    out += literal(v, numeric);
  }
  return out;
}
/* ============================== tokens ============================== */

export function tokenize(sql) {
  const out = [];
  let i = 0;
  let pos = 0; // next positional parameter
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const d = sql[i + 1];
    if (/\s/.test(c)) {
      let j = i;
      while (j < n && /\s/.test(sql[j])) j++;
      out.push({ t: 'ws', v: sql.slice(i, j) });
      i = j;
    } else if (c === '-' && d === '-') {
      let j = sql.indexOf('\n', i);
      if (j < 0) j = n;
      out.push({ t: 'ws', v: ' ' });
      i = j;
    } else if (c === '/' && d === '*') {
      const j = sql.indexOf('*/', i + 2);
      out.push({ t: 'ws', v: ' ' });
      i = j < 0 ? n : j + 2;
    } else if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out.push({ t: 'str', v: sql.slice(i, j + 1) });
      i = j + 1;
    } else if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < n && sql[j] !== close) j++;
      out.push({ t: 'id', v: sql.slice(i + 1, j) });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      out.push({ t: 'word', v: sql.slice(i, j) });
      i = j;
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d || ''))) {
      let j = i;
      while (j < n && /[0-9.]/.test(sql[j])) j++;
      if (/[eE]/.test(sql[j] || '') && /[-+0-9]/.test(sql[j + 1] || '')) {
        j += 2;
        while (j < n && /[0-9]/.test(sql[j])) j++;
      }
      out.push({ t: 'num', v: sql.slice(i, j) });
      i = j;
    } else if (c === '?') {
      let j = i + 1;
      while (j < n && /[0-9]/.test(sql[j])) j++;
      const explicit = sql.slice(i + 1, j);
      const idx = explicit ? Number(explicit) - 1 : pos;
      pos = idx + 1;
      out.push({ t: 'param', v: String(idx) });
      i = j;
    } else if ((c === ':' || c === '@' || c === '$') && /[A-Za-z_]/.test(d || '')) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
      out.push({ t: 'param', v: sql.slice(i + 1, j) });
      i = j;
    } else {
      const two = sql.slice(i, i + 2);
      if (['||', '<=', '>=', '<>', '!=', '=='].includes(two)) {
        out.push({ t: 'op', v: two === '==' ? '=' : two });
        i += 2;
      } else {
        out.push({ t: 'op', v: c });
        i++;
      }
    }
  }
  return out;
}

/** Splits a script into statements on top-level semicolons. */
export function splitStatements(sql) {
  const parts = [];
  let cur = [];
  for (const tok of tokenize(sql)) {
    if (tok.t === 'op' && tok.v === ';') {
      parts.push(cur);
      cur = [];
    } else cur.push(tok);
  }
  parts.push(cur);
  return parts.map(untokenize).filter((s) => s.trim());
}

/** Back to SQLite text (used for splitting); parameters return as ? / :name. */
function untokenize(tokens) {
  return tokens
    .map((t) =>
      t.t === 'id'
        ? `"${t.v}"`
        : t.t === 'param'
          ? /^\d+$/.test(t.v)
            ? `?${Number(t.v) + 1}`
            : `:${t.v}`
          : t.v,
    )
    .join('');
}

const up = (t) => (t && t.t === 'word' ? t.v.toUpperCase() : '');
const isOp = (t, v) => t && t.t === 'op' && t.v === v;
const sig = (tokens) => tokens.filter((t) => t.t !== 'ws');
/** Significant tokens with spaces put back between them (none around brackets, commas and dots). */
const spaced = (tokens) =>
  tokens.flatMap((x, i) => {
    const prev = tokens[i - 1];
    const tight = !i || isOp(x, '(') || isOp(x, ')') || isOp(x, ',') || isOp(x, '.') || isOp(prev, '(') || isOp(prev, '.');
    return tight ? [x] : [{ t: 'ws', v: ' ' }, x];
  });

/** Index of the ')' matching the '(' at `open`. */
function closeParen(tokens, open) {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (isOp(tokens[i], '(')) depth++;
    else if (isOp(tokens[i], ')') && --depth === 0) return i;
  }
  throw new Error('Unbalanced parentheses in SQL');
}

/** Splits tokens on top-level commas. */
function splitArgs(tokens) {
  const out = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (isOp(t, '(')) depth++;
    if (isOp(t, ')')) depth--;
    if (depth === 0 && isOp(t, ',')) out.push([]);
    else out[out.length - 1].push(t);
  }
  return out;
}

const nextSig = (tokens, i) => {
  let j = i + 1;
  while (j < tokens.length && tokens[j].t === 'ws') j++;
  return j;
};
const prevSigTok = (out) => {
  for (let k = out.length - 1; k >= 0; k--) if (!/^\s*$/.test(out[k])) return out[k].trim();
  return '';
};

/* ============================== expressions ============================== */

// Column names that are reserved words in MySQL.
const QUOTE_WORDS = new Set(['key', 'change']);
const KEY_CONTEXT = new Set(['PRIMARY', 'FOREIGN', 'UNIQUE', 'DUPLICATE']);
const UPSERT_KEYWORDS = new Set(
  'AND OR NOT NULL IS IN LIKE CASE WHEN THEN ELSE END TRUE FALSE BETWEEN AS DIV MOD EXCLUDED WHERE DISTINCT'.split(' '),
);

function dateFn(name, args) {
  const a = args.map((x) => x.trim());
  const isNow = /^'now'$/i.test(a[0]);
  let local = false;
  const mods = [];
  for (const m of a.slice(1)) {
    if (/^'localtime'$/i.test(m)) local = true;
    else if (!/^'utc'$/i.test(m)) mods.push(m);
  }
  let expr = isNow ? (local ? 'NOW()' : 'UTC_TIMESTAMP()') : `CAST(${a[0]} AS DATETIME)`;
  for (const m of mods) {
    const mm = /^'\s*([+-]?\d+)\s+(day|hour|minute|second|month|year)s?\s*'$/i.exec(m);
    if (mm) expr = `(${expr} + INTERVAL ${Number(mm[1])} ${mm[2].toUpperCase()})`;
    else if (/^'start of month'$/i.test(m)) expr = `CAST(DATE_FORMAT(${expr}, '%Y-%m-01') AS DATETIME)`;
    else if (/^'start of day'$/i.test(m)) expr = `CAST(DATE(${expr}) AS DATETIME)`;
    else throw new Error(`MySQL: date modifier ${m} is not supported`);
  }
  if (name === 'DATETIME') return `DATE_FORMAT(${expr}, '%Y-%m-%d %H:%i:%s')`;
  if (name === 'DATE') return `DATE_FORMAT(${expr}, '%Y-%m-%d')`;
  if (name === 'TIME') return `DATE_FORMAT(${expr}, '%H:%i:%s')`;
  return `(UNIX_TIMESTAMP(${expr}) / 86400.0)`; // JULIANDAY: only differences are used
}

/**
 * SQLite expression / statement tokens → MySQL text. Parameters become MARK<index>MARK.
 * state.insertIgnore is set when an ON CONFLICT … DO NOTHING is dropped.
 */
function rewrite(tokens, state = {}) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t === 'ws') {
      // MySQL wants built-in function names right before their "(": COUNT(*), not COUNT (*)
      if (!(isOp(tokens[i + 1], '(') && tokens[i - 1]?.t === 'word')) out.push(t.v);
      continue;
    }
    if (t.t === 'str' || t.t === 'num') {
      out.push(t.v);
      continue;
    }
    if (t.t === 'id') {
      out.push('`' + t.v.replace(/`/g, '``') + '`');
      continue;
    }
    if (t.t === 'param') {
      out.push(MARK + t.v + MARK);
      continue;
    }
    if (t.t === 'op') {
      out.push(t.v);
      continue;
    }
    // words
    const W = t.v.toUpperCase();
    const j = nextSig(tokens, i);
    const next = tokens[j];
    if (W === 'COLLATE' && next?.t === 'word') {
      i = j; // drop COLLATE NOCASE / BINARY / RTRIM (MySQL's default collation ignores case)
      continue;
    }
    if (W === 'INSERT' && up(next) === 'OR') {
      const k = nextSig(tokens, j);
      const how = up(tokens[k]);
      out.push(how === 'REPLACE' ? 'REPLACE' : 'INSERT IGNORE');
      i = k;
      continue;
    }
    if (W === 'ON' && up(next) === 'CONFLICT') {
      let k = nextSig(tokens, j);
      if (isOp(tokens[k], '(')) k = nextSig(tokens, closeParen(tokens, k));
      // k is at DO
      const what = nextSig(tokens, k);
      if (up(tokens[what]) === 'NOTHING') {
        state.insertIgnore = true;
        i = what;
        continue;
      }
      // DO UPDATE SET …  Plain column names after this point are the stored row's: write them as
      // table.column, because with the "AS excluded" row alias MySQL finds a bare name ambiguous.
      const set = nextSig(tokens, what);
      out.push('AS excluded ON DUPLICATE KEY UPDATE');
      state.qualify = state.table;
      i = set; // skip "SET"
      continue;
    }
    if (W === 'AS' && ['INTEGER', 'INT', 'REAL', 'TEXT', 'NUMERIC'].includes(up(next))) {
      const k = nextSig(tokens, j);
      if (isOp(tokens[k], ')')) {
        const m = { INTEGER: 'SIGNED', INT: 'SIGNED', REAL: 'DOUBLE', NUMERIC: 'DOUBLE', TEXT: 'CHAR' };
        out.push('AS ' + m[up(next)]);
        i = j;
        continue;
      }
    }
    if (isOp(next, '(')) {
      const close = closeParen(tokens, j);
      const inner = tokens.slice(j + 1, close);
      const args = () => splitArgs(inner).map((a) => rewrite(a, state));
      if (['DATETIME', 'DATE', 'TIME', 'JULIANDAY'].includes(W)) {
        out.push(dateFn(W, args()));
        i = close;
        continue;
      }
      if ((W === 'MAX' || W === 'MIN') && splitArgs(inner).length > 1) {
        out.push(`${W === 'MAX' ? 'GREATEST' : 'LEAST'}(${args().join(',')})`);
        i = close;
        continue;
      }
      if (W === 'LENGTH') {
        out.push(`CHAR_LENGTH(${rewrite(inner, state)})`);
        i = close;
        continue;
      }
      if (W === 'GROUP_CONCAT' && splitArgs(inner).length === 2) {
        const [x, sep] = args();
        out.push(`GROUP_CONCAT(${x} SEPARATOR ${sep})`);
        i = close;
        continue;
      }
      if (W === 'PRAGMA_TABLE_INFO') {
        out.push(`(${tableInfoSql(rewrite(inner, state))}) AS _pti`);
        i = close;
        continue;
      }
    }
    if (
      state.qualify &&
      !UPSERT_KEYWORDS.has(W) &&
      !isOp(next, '(') &&
      !isOp(next, '.') &&
      !isOp(tokens[i - 1], '.')
    ) {
      out.push(`\`${state.qualify}\`.\`${t.v}\``);
      continue;
    }
    if (QUOTE_WORDS.has(t.v.toLowerCase()) && !KEY_CONTEXT.has(prevSigTok(out).toUpperCase())) {
      out.push('`' + t.v + '`');
      continue;
    }
    out.push(t.v);
  }
  return out.join('');
}

const tableInfoSql = (tableLiteral) =>
  `SELECT ORDINAL_POSITION - 1 AS cid, COLUMN_NAME AS name, DATA_TYPE AS type,
     IF(IS_NULLABLE = 'NO', 1, 0) AS \`notnull\`, COLUMN_DEFAULT AS dflt_value, IF(COLUMN_KEY = 'PRI', 1, 0) AS pk
   FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ${tableLiteral}
   ORDER BY ORDINAL_POSITION`;

/** Rewrites MySQL 8's upsert row alias into the VALUES(column) form MariaDB understands. */
export const forMariaDB = (text) =>
  text.includes('AS excluded ON DUPLICATE KEY UPDATE')
    ? text
        .replace(' AS excluded ON DUPLICATE KEY UPDATE', ' ON DUPLICATE KEY UPDATE')
        .replace(/\bexcluded\.`?(\w+)`?/g, 'VALUES(`$1`)')
    : text;

/* ============================== statements ============================== */

const NOOP = { kind: 'noop' };
const sqlOf = (text) => ({ kind: 'sql', text });

export function compileStatement(sql) {
  const tokens = tokenize(sql.trim().replace(/;\s*$/, ''));
  const s = sig(tokens);
  if (!s.length) return NOOP;
  const W0 = up(s[0]);

  if (W0 === 'PRAGMA') {
    const name = s[1]?.v?.toLowerCase();
    if (name === 'table_info') {
      const arg = s[3];
      const table = arg.t === 'str' ? arg.v : `'${arg.v}'`;
      return sqlOf(tableInfoSql(table));
    }
    if (name === 'foreign_keys') {
      const val = up(s[s.length - 1]) || s[s.length - 1].v;
      return sqlOf(`SET FOREIGN_KEY_CHECKS = ${/^(ON|1|TRUE|YES)$/i.test(val) ? 1 : 0}`);
    }
    return NOOP; // journal_mode, busy_timeout … mean nothing to MySQL
  }
  if (W0 === 'BEGIN') return sqlOf('START TRANSACTION');
  if (W0 === 'END') return sqlOf('COMMIT');
  if (W0 === 'VACUUM' || W0 === 'ANALYZE') return NOOP;
  if (W0 === 'CREATE') {
    const kinds = s.slice(1, 3).map(up);
    if (kinds[0] === 'TABLE' || (kinds[0] === 'TEMP' && kinds[1] === 'TABLE')) return createTable(tokens);
    if (kinds.includes('INDEX')) return createIndex(tokens);
  }
  if (W0 === 'ALTER' && up(s[1]) === 'TABLE' && up(s[3]) === 'ADD') return alterAdd(s);

  const target = /^\s*(?:INSERT|REPLACE)\s+(?:OR\s+\w+\s+)?INTO\s+["`]?(\w+)/i.exec(sql);
  const state = { table: target?.[1] };
  let text = rewrite(tokens, state);
  if (state.insertIgnore) text = text.replace(/^\s*INSERT\b(?!\s+IGNORE)/i, 'INSERT IGNORE');
  return sqlOf(text);
}

/* ---------- CREATE TABLE ---------- */

const COL_STOP = new Set([
  'PRIMARY',
  'NOT',
  'NULL',
  'DEFAULT',
  'UNIQUE',
  'CHECK',
  'REFERENCES',
  'COLLATE',
  'CONSTRAINT',
  'GENERATED',
  'AS',
]);

function parseColumn(items) {
  // items: significant tokens of one column definition
  const name = items[0].v;
  let k = 1;
  const typeParts = [];
  while (k < items.length && !(items[k].t === 'word' && COL_STOP.has(up(items[k])))) {
    if (isOp(items[k], '(')) {
      const close = closeParen(items, k);
      typeParts.push(items.slice(k, close + 1).map((x) => x.v).join(''));
      k = close + 1;
    } else typeParts.push(items[k++].v);
  }
  const col = { name, type: typeParts.join(' ').toUpperCase(), constraints: [] };
  while (k < items.length) {
    const W = up(items[k]);
    if (W === 'CONSTRAINT') {
      k += 2;
    } else if (W === 'PRIMARY') {
      col.pk = true;
      k += 2;
      while (['ASC', 'DESC', 'AUTOINCREMENT'].includes(up(items[k]))) k++;
    } else if (W === 'NOT') {
      col.notNull = true;
      k += 2;
    } else if (W === 'NULL') {
      k++;
    } else if (W === 'UNIQUE') {
      col.unique = true;
      k++;
    } else if (W === 'COLLATE') {
      k += 2;
    } else if (W === 'DEFAULT') {
      k++;
      if (isOp(items[k], '(')) {
        const close = closeParen(items, k);
        col.default = { expr: rewrite(spaced(items.slice(k + 1, close))) };
        k = close + 1;
      } else if (isOp(items[k], '-') || isOp(items[k], '+')) {
        col.default = { lit: items[k].v + items[k + 1].v };
        k += 2;
      } else {
        col.default = { lit: rewrite([items[k]]) };
        k++;
      }
    } else if (W === 'CHECK') {
      const close = closeParen(items, k + 1);
      col.check = rewrite(spaced(items.slice(k + 2, close)));
      k = close + 1;
    } else if (W === 'REFERENCES') {
      // REFERENCES t (c) [ON DELETE x] [ON UPDATE x]
      let e = k + 2;
      if (isOp(items[e], '(')) e = closeParen(items, e) + 1;
      while (up(items[e]) === 'ON' || up(items[e]) === 'MATCH') {
        e += 2;
        if (['SET', 'NO'].includes(up(items[e]))) e += 2;
        else e += 1;
      }
      col.references = rewrite(spaced(items.slice(k, e)));
      k = e;
    } else {
      k++; // anything else SQLite allows here: ignore
    }
  }
  return col;
}

function mysqlType(col, keyed) {
  const t = col.type;
  if (/INT/.test(t)) return 'BIGINT';
  if (/REAL|FLOA|DOUB|NUM|DEC|BOOL/.test(t)) return 'DOUBLE';
  if (/BLOB/.test(t)) return 'LONGBLOB';
  return keyed ? 'VARCHAR(255)' : 'LONGTEXT';
}

function columnSql(col, keyed) {
  if (col.pk && /INT/.test(col.type)) return `\`${col.name}\` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY`;
  const type = mysqlType(col, keyed || col.pk || col.unique || Boolean(col.references));
  let sql = `\`${col.name}\` ${type}`;
  if (col.notNull || col.pk) sql += ' NOT NULL';
  if (col.default) {
    const big = /^LONG/.test(type);
    if (col.default.expr) sql += ` DEFAULT (${col.default.expr})`;
    else if (/^NULL$/i.test(col.default.lit)) sql += '';
    else if (/^CURRENT_TIMESTAMP$/i.test(col.default.lit))
      sql += ` DEFAULT (DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s'))`;
    else if (/^(TRUE|FALSE)$/i.test(col.default.lit))
      sql += ` DEFAULT ${/TRUE/i.test(col.default.lit) ? 1 : 0}`;
    else sql += big ? ` DEFAULT (${col.default.lit})` : ` DEFAULT ${col.default.lit}`;
  }
  if (col.pk) sql += ' PRIMARY KEY';
  if (col.unique) sql += ' UNIQUE';
  if (col.check) sql += ` CHECK (${col.check})`;
  return sql;
}

function identList(tokens) {
  return splitArgs(tokens)
    .map((a) => sig(a)[0]?.v)
    .filter(Boolean);
}

function createTable(tokens) {
  const s = sig(tokens);
  let k = 1;
  while (['TEMP', 'TEMPORARY', 'TABLE'].includes(up(s[k]))) k++;
  let ifNotExists = false;
  if (up(s[k]) === 'IF') {
    ifNotExists = true;
    k += 3;
  }
  const table = s[k].v;
  const open = k + 1;
  if (!isOp(s[open], '(')) {
    // CREATE TABLE x AS SELECT …
    return sqlOf(rewrite(tokens));
  }
  const close = closeParen(s, open);
  const items = splitArgs(s.slice(open + 1, close)).map(sig).filter((x) => x.length);

  const keyed = new Set();
  const cols = [];
  const tableParts = [];
  for (const it of items) {
    const W = up(it[0]);
    let body = it;
    if (W === 'CONSTRAINT') body = it.slice(2);
    const B = up(body[0]);
    if (['PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK'].includes(B)) {
      const p = body.findIndex((x) => isOp(x, '('));
      if (B !== 'CHECK') for (const c of identList(body.slice(p + 1, closeParen(body, p)))) keyed.add(c);
      tableParts.push(body);
    } else cols.push(parseColumn(it));
  }
  const lines = [];
  for (const c of cols) {
    lines.push(columnSql(c, keyed.has(c.name)));
    if (c.references) lines.push(`FOREIGN KEY (\`${c.name}\`) ${c.references}`);
  }
  for (const p of tableParts) {
    const B = up(p[0]);
    if (B === 'CHECK') {
      const pp = p.findIndex((x) => isOp(x, '('));
      lines.push(`CHECK (${rewrite(spaced(p.slice(pp + 1, closeParen(p, pp))))})`);
    } else {
      // PRIMARY KEY (a, b) / UNIQUE (a, b) / FOREIGN KEY (a) REFERENCES t (b) …
      lines.push(rewrite(spaced(p)));
    }
  }
  const ddl = `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}\`${table}\` (\n  ${lines.join(',\n  ')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
  return {
    kind: 'fn',
    fn(db) {
      if (ifNotExists && tableExists(db, table)) return { rows: [], changes: 0, id: 0 };
      // Foreign keys may point at tables created later (SQLite allows that): check them off meanwhile.
      const fk = db.raw('SELECT @@SESSION.foreign_key_checks AS v').rows[0].v;
      db.raw('SET FOREIGN_KEY_CHECKS = 0');
      try {
        return db.raw(ddl);
      } finally {
        db.raw(`SET FOREIGN_KEY_CHECKS = ${fk ? 1 : 0}`);
      }
    },
  };
}

const tableExists = (db, table) =>
  db.raw(
    `SELECT 1 AS x FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ${literal(table)}`,
  ).rows.length > 0;

/* ---------- CREATE INDEX ---------- */

function createIndex(tokens) {
  const s = sig(tokens);
  let k = 1;
  const unique = up(s[k]) === 'UNIQUE';
  if (unique) k++;
  k++; // INDEX
  if (up(s[k]) === 'IF') k += 3;
  const name = s[k].v;
  const table = s[k + 2].v; // ON <table>
  const open = k + 3;
  const close = closeParen(s, open);
  const cols = splitArgs(s.slice(open + 1, close)).map(sig);
  return {
    kind: 'fn',
    fn(db) {
      const exists = db.raw(
        `SELECT 1 AS x FROM information_schema.statistics WHERE table_schema = DATABASE()
         AND table_name = ${literal(table)} AND index_name = ${literal(name)} LIMIT 1`,
      ).rows.length;
      if (exists) return { rows: [], changes: 0, id: 0 };
      const types = Object.fromEntries(
        db
          .raw(
            `SELECT COLUMN_NAME AS c, DATA_TYPE AS t FROM information_schema.columns
             WHERE table_schema = DATABASE() AND table_name = ${literal(table)}`,
          )
          .rows.map((r) => [r.c.toLowerCase(), r.t.toLowerCase()]),
      );
      const list = cols
        .map((c) => {
          const col = c[0].v;
          const dir = c.slice(1).map(up).filter((x) => x === 'ASC' || x === 'DESC').join(' ');
          const prefix = /text|blob/.test(types[col.toLowerCase()] || '') ? '(191)' : '';
          return `\`${col}\`${prefix}${dir ? ' ' + dir : ''}`;
        })
        .join(', ');
      // A partial index (… WHERE x IS NOT NULL) becomes a full one: MySQL unique indexes allow many NULLs.
      return db.raw(`CREATE ${unique ? 'UNIQUE ' : ''}INDEX \`${name}\` ON \`${table}\` (${list})`);
    },
  };
}

/* ---------- ALTER TABLE … ADD COLUMN ---------- */

function alterAdd(s) {
  const table = s[2].v;
  let k = 4;
  if (up(s[k]) === 'COLUMN') k++;
  const col = parseColumn(s.slice(k));
  const text = `ALTER TABLE \`${table}\` ADD COLUMN ${columnSql(col, false)}`;
  return {
    kind: 'fn',
    fn(db) {
      const has = db.raw(
        `SELECT 1 AS x FROM information_schema.columns WHERE table_schema = DATABASE()
         AND table_name = ${literal(table)} AND column_name = ${literal(col.name)}`,
      ).rows.length;
      return has ? { rows: [], changes: 0, id: 0 } : db.raw(text);
    },
  };
}
