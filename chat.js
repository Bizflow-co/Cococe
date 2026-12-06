// Team chat inside the system. Every active user (admin and staff) can use it.
// Channels: 'team' (everyone) and 'dm:<lowId>-<highId>' (private between two people).
// The page polls for new messages; no websockets needed.
import express from 'express';
import { mkdirSync, writeFileSync, unlinkSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, extname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { db, DB_PATH } from './db.js';
import { wrap } from './util.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    channel    TEXT NOT NULL,
    user_id    INTEGER NOT NULL,
    user_name  TEXT,
    body       TEXT NOT NULL,
    deleted    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_chat_channel ON chat_messages(channel, id);
  -- last message each user has read in each channel (for unread counts)
  CREATE TABLE IF NOT EXISTS chat_reads (
    user_id      INTEGER NOT NULL,
    channel      TEXT NOT NULL,
    last_read_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, channel)
  );
`);

const MAX_LEN = 2000;
const MAX_FILE = 10 * 1024 * 1024; // 10 MB
// Files live next to the database (data/chat-files), not inside it.
// (On Vercel that is the writable temp folder; files themselves go to Vercel Blob there, see below.)
const FILE_DIR = resolve(dirname(DB_PATH), 'chat-files');
mkdirSync(FILE_DIR, { recursive: true });

/*
 * Where chat files are kept. On Vercel (BLOB_READ_WRITE_TOKEN set) they go to a PRIVATE Vercel Blob
 * store, because the server's disk is wiped: a file can only be read with the store's token, so only
 * the app can open it, and only after the access check in /api/chat/files/:id. file_path then holds
 * the blob's URL (never shown to the browser). Otherwise files are saved in FILE_DIR and file_path is
 * the file name.
 */
const BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const isUrl = (p) => /^https:\/\//.test(p || '');
async function saveFile(stored, data, type) {
  if (!BLOB) {
    writeFileSync(join(FILE_DIR, stored), data);
    return stored;
  }
  const { put } = await import('@vercel/blob');
  const blob = await put(`chat-files/${stored}`, data, {
    access: 'private',
    addRandomSuffix: true,
    contentType: type,
  });
  return blob.url;
}
async function readFile(filePath) {
  if (!isUrl(filePath)) {
    const p = join(FILE_DIR, filePath);
    return existsSync(p) ? readFileSync(p) : null;
  }
  const { get } = await import('@vercel/blob');
  const r = await get(filePath, { access: 'private' });
  if (!r?.stream) return null;
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}
// Only these image types are shown inline; everything else downloads (never rendered by the browser).
const INLINE_IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const BLOCKED_EXT = [
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.ps1',
  '.vbs',
  '.js',
  '.jar',
  '.sh',
  '.html',
  '.htm',
  '.svg',
];

for (const [col, def] of [
  ['file_name', 'TEXT'],
  ['file_type', 'TEXT'],
  ['file_size', 'INTEGER'],
  ['file_path', 'TEXT'],
]) {
  const has = db
    .prepare("SELECT 1 FROM pragma_table_info('chat_messages') WHERE name = ?")
    .get(col);
  if (!has) db.exec(`ALTER TABLE chat_messages ADD COLUMN ${col} ${def}`);
}

// Reactions (WhatsApp style): one emoji per person per message; picking the same emoji again removes it.
// react_ver goes up on every reaction change so polling clients can fetch only messages whose reactions changed.
db.exec(`
  CREATE TABLE IF NOT EXISTS chat_reactions (
    message_id INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    user_name  TEXT,
    emoji      TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
`);
if (
  !db.prepare("SELECT 1 FROM pragma_table_info('chat_messages') WHERE name = 'react_ver'").get()
) {
  db.exec('ALTER TABLE chat_messages ADD COLUMN react_ver INTEGER NOT NULL DEFAULT 0');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_chat_react_ver ON chat_messages(channel, react_ver)');

/** Reaction summaries for a list of message ids: { [id]: [{ emoji, count, names, mine }] } */
function reactionsFor(ids, userId) {
  if (!ids.length) return {};
  const out = {};
  const rows = db
    .prepare(
      `SELECT * FROM chat_reactions WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY message_id, user_id`,
    )
    .all(...ids);
  for (const r of rows) {
    const list = (out[r.message_id] ||= []);
    let e = list.find((x) => x.emoji === r.emoji);
    if (!e) list.push((e = { emoji: r.emoji, count: 0, names: [], mine: false }));
    e.count++;
    e.names.push(r.user_name);
    if (r.user_id === userId) e.mine = true;
  }
  return out;
}
const withReactions = (msgs, userId) => {
  const map = reactionsFor(
    msgs.filter((m) => !m.deleted).map((m) => m.id),
    userId,
  );
  return msgs.map((m) => ({ ...m, reactions: map[m.id] || [] }));
};
// A single emoji (with optional skin tone / joiners); keeps junk text out of reactions.
const isReactionEmoji = (s) =>
  typeof s === 'string' &&
  s.length > 0 &&
  s.length <= 16 &&
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[‍️])+$/u.test(s);
const dmChannel = (a, b) => `dm:${Math.min(a, b)}-${Math.max(a, b)}`;

/** Returns the channel name if this user may use it, otherwise throws. */
function checkChannel(user, channel) {
  const c = String(channel || '');
  if (c === 'team') return c;
  const m = c.match(/^dm:(\d+)-(\d+)$/);
  if (!m) throw new Error('Unknown conversation');
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a >= b || (user.id !== a && user.id !== b))
    throw new Error('You are not part of this conversation');
  const other = user.id === a ? b : a;
  if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(other))
    throw new Error('That person is not an active user');
  return c;
}

function unreadFor(user) {
  // Channels this user can see: team + any DM that includes them ('dm:<me>-x' or 'dm:x-<me>').
  return db
    .prepare(
      `
    SELECT m.channel, COUNT(*) AS unread
    FROM chat_messages m
    LEFT JOIN chat_reads r ON r.user_id = ? AND r.channel = m.channel
    WHERE m.deleted = 0 AND m.user_id != ? AND m.id > COALESCE(r.last_read_id, 0)
      AND (m.channel = 'team' OR m.channel LIKE ? OR m.channel LIKE ?)
    GROUP BY m.channel
  `,
    )
    .all(user.id, user.id, `dm:${user.id}-%`, `dm:%-${user.id}`);
}

// file_path is internal (where it sits on disk); the browser fetches files through /api/chat/files/:id.
const publicMessage = (m) => {
  if (m.deleted)
    return {
      id: m.id,
      channel: m.channel,
      user_id: m.user_id,
      user_name: m.user_name,
      body: '',
      deleted: 1,
      created_at: m.created_at,
    };
  const { file_path, ...rest } = m;
  return {
    ...rest,
    has_file: Boolean(file_path),
    is_image: Boolean(file_path) && INLINE_IMAGES.includes(m.file_type),
  };
};

const preview = (m) =>
  m.body ||
  (m.file_name ? `${INLINE_IMAGES.includes(m.file_type) ? '📷 Photo' : `📎 ${m.file_name}`}` : '');

function removeFile(m) {
  if (!m.file_path) return;
  if (isUrl(m.file_path)) {
    import('@vercel/blob')
      .then(({ del }) => del(m.file_path))
      .catch((e) => console.error('Could not delete chat file:', e.message));
    return;
  }
  const p = join(FILE_DIR, m.file_path);
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch (e) {
    console.error('Could not delete chat file:', e.message);
  }
}

export function registerChatRoutes(app) {
  /** Total unread, for the menu badge. */
  app.get('/api/chat/unread', (req, res) => {
    const rows = unreadFor(req.user);
    res.json({ total: rows.reduce((t, r) => t + r.unread, 0) });
  });

  /** Conversation list: team chat + one entry per active colleague, with last message and unread count. */
  app.get('/api/chat/channels', (req, res) => {
    const me = req.user;
    const unread = Object.fromEntries(unreadFor(me).map((r) => [r.channel, r.unread]));
    const last = db.prepare(`
      SELECT * FROM chat_messages WHERE id = (SELECT MAX(id) FROM chat_messages WHERE channel = ? AND deleted = 0)
    `);
    const people = db
      .prepare(
        `
      SELECT id, name, role, profile_image FROM users WHERE status = 'active' AND id != ? ORDER BY name COLLATE NOCASE
    `,
      )
      .all(me.id);
    const entry = (channel, extra) => {
      const l = last.get(channel);
      return {
        channel,
        unread: unread[channel] || 0,
        last: l
          ? { body: preview(l).slice(0, 80), user_name: l.user_name, created_at: l.created_at }
          : null,
        ...extra,
      };
    };
    res.json([
      entry('team', { name: 'Team chat', kind: 'team', members: people.length + 1 }),
      ...people.map((p) =>
        entry(dmChannel(me.id, p.id), {
          name: p.name,
          kind: 'dm',
          user_id: p.id,
          role: p.role,
          image: p.profile_image,
        }),
      ),
    ]);
  });

  /** Messages in a channel. ?after=<id> returns only newer ones (polling); ?before=<id> loads older ones. */
  app.get(
    '/api/chat/messages',
    wrap((req, res) => {
      const channel = checkChannel(req.user, req.query.channel);
      const after = Number(req.query.after) || 0;
      const before = Number(req.query.before) || 0;
      let rows;
      if (after) {
        rows = db
          .prepare('SELECT * FROM chat_messages WHERE channel = ? AND id > ? ORDER BY id LIMIT 200')
          .all(channel, after);
      } else {
        rows = db
          .prepare(
            `SELECT * FROM chat_messages WHERE channel = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT 60`,
          )
          .all(...(before ? [channel, before] : [channel]))
          .reverse();
      }
      // Messages deleted since the client last looked (so they disappear for everyone)
      const since = Number(req.query.since_deleted) || 0;
      const deleted = since
        ? db
            .prepare('SELECT id FROM chat_messages WHERE channel = ? AND deleted = 1 AND id >= ?')
            .all(channel, since)
            .map((r) => r.id)
        : [];
      // Reactions that changed since ?react_ver=<n> on messages the client has loaded (id >= since_deleted).
      const reactVer = Number(req.query.react_ver) || 0;
      const changed = since
        ? db
            .prepare(
              'SELECT id FROM chat_messages WHERE channel = ? AND id >= ? AND react_ver > ? AND deleted = 0',
            )
            .all(channel, since, reactVer)
            .map((r) => r.id)
        : [];
      const ver = db
        .prepare('SELECT COALESCE(MAX(react_ver), 0) AS v FROM chat_messages WHERE channel = ?')
        .get(channel).v;
      res.json({
        messages: withReactions(rows.map(publicMessage), req.user.id),
        deleted,
        reactions: reactionsFor(changed, req.user.id),
        changed_reactions: changed,
        react_ver: ver,
      });
    }),
  );

  app.post(
    '/api/chat/messages',
    wrap((req, res) => {
      const channel = checkChannel(req.user, req.body.channel);
      const body = String(req.body.body || '')
        .replace(/\r\n/g, '\n')
        .trim();
      if (!body) throw new Error('Type a message');
      if (body.length > MAX_LEN) throw new Error(`Message is too long (max ${MAX_LEN} characters)`);
      const r = db
        .prepare(
          'INSERT INTO chat_messages (channel, user_id, user_name, body) VALUES (?, ?, ?, ?)',
        )
        .run(channel, req.user.id, req.user.name, body);
      const id = Number(r.lastInsertRowid);
      markRead(req.user.id, channel, id);
      res
        .status(201)
        .json(publicMessage(db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id)));
    }),
  );

  /**
   * Send a file or photo. The raw file is the request body (application/octet-stream);
   * ?channel=…&name=<file name>&type=<mime type>&caption=<optional text>.
   */
  app.post(
    '/api/chat/files',
    express.raw({ type: 'application/octet-stream', limit: MAX_FILE }),
    wrap(async (req, res) => {
      const channel = checkChannel(req.user, req.query.channel);
      const data = req.body;
      if (!Buffer.isBuffer(data) || !data.length) throw new Error('The file is empty');
      const name =
        String(req.query.name || 'file')
          .replace(/[\\/\0\r\n"]/g, '_')
          .trim()
          .slice(0, 150) || 'file';
      const ext = extname(name).toLowerCase();
      if (BLOCKED_EXT.includes(ext)) throw new Error(`${ext} files cannot be shared in chat`);
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(String(req.query.type || ''))
        ? String(req.query.type).toLowerCase()
        : 'application/octet-stream';
      const caption = String(req.query.caption || '')
        .replace(/\r\n/g, '\n')
        .trim()
        .slice(0, MAX_LEN);
      const stored = `${Date.now()}-${randomBytes(8).toString('hex')}${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ''}`;
      const where = await saveFile(stored, data, type);
      const r = db
        .prepare(
          `INSERT INTO chat_messages (channel, user_id, user_name, body, file_name, file_type, file_size, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(channel, req.user.id, req.user.name, caption, name, type, data.length, where);
      const id = Number(r.lastInsertRowid);
      markRead(req.user.id, channel, id);
      res
        .status(201)
        .json(publicMessage(db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id)));
    }),
  );

  /** Download / view a shared file. Only people in that conversation can open it. */
  app.get(
    '/api/chat/files/:id',
    wrap(async (req, res) => {
      const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(req.params.id);
      if (!m || m.deleted || !m.file_path) return res.status(404).json({ error: 'File not found' });
      checkChannel(req.user, m.channel);
      const data = await readFile(m.file_path);
      if (!data) return res.status(404).json({ error: 'File not found' });
      const inline = INLINE_IMAGES.includes(m.file_type) && req.query.download === undefined;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      );
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('Content-Type', inline ? m.file_type : 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.file_name || 'file')}`,
      );
      res.send(data);
    }),
  );

  /** React to a message. Same emoji again (or emoji: null) removes your reaction. Returns the message's reactions. */
  app.post(
    '/api/chat/messages/:id/react',
    wrap((req, res) => {
      const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(req.params.id);
      if (!m || m.deleted) return res.status(404).json({ error: 'Message not found' });
      checkChannel(req.user, m.channel);
      const emoji = req.body.emoji == null ? null : String(req.body.emoji);
      if (emoji !== null && !isReactionEmoji(emoji)) throw new Error('Pick an emoji');
      const current = db
        .prepare('SELECT emoji FROM chat_reactions WHERE message_id = ? AND user_id = ?')
        .get(m.id, req.user.id);
      if (emoji === null || current?.emoji === emoji) {
        db.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ?').run(
          m.id,
          req.user.id,
        );
      } else {
        db.prepare(
          `INSERT INTO chat_reactions (message_id, user_id, user_name, emoji) VALUES (?, ?, ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, user_name = excluded.user_name`,
        ).run(m.id, req.user.id, req.user.name, emoji);
      }
      db.prepare(
        'UPDATE chat_messages SET react_ver = (SELECT v FROM (SELECT COALESCE(MAX(react_ver), 0) + 1 AS v FROM chat_messages) AS t) WHERE id = ?',
      ).run(m.id);
      res.json({ id: m.id, reactions: reactionsFor([m.id], req.user.id)[m.id] || [] });
    }),
  );

  app.post(
    '/api/chat/read',
    wrap((req, res) => {
      const channel = checkChannel(req.user, req.body.channel);
      markRead(req.user.id, channel, Number(req.body.last_id) || 0);
      res.json({ ok: true });
    }),
  );

  /** Senders can delete their own messages; the admin can delete any. */
  app.delete(
    '/api/chat/messages/:id',
    wrap((req, res) => {
      const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(req.params.id);
      if (!m) return res.status(404).json({ error: 'Message not found' });
      checkChannel(req.user, m.channel);
      if (m.user_id !== req.user.id && req.user.role !== 'admin')
        return res.status(403).json({ error: 'You can only delete your own messages' });
      db.prepare(
        "UPDATE chat_messages SET deleted = 1, body = '', file_name = NULL, file_type = NULL, file_size = NULL, file_path = NULL WHERE id = ?",
      ).run(m.id);
      db.prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(m.id);
      removeFile(m);
      res.json({ ok: true });
    }),
  );

  // Upload errors (e.g. file over 10 MB) come back as JSON like the rest of the API.
  app.use('/api/chat', (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large')
      return res.status(413).json({ error: 'File is too large (max 10 MB)' });
    res.status(400).json({ error: err.message || 'Upload failed' });
  });
}

function markRead(userId, channel, lastId) {
  db.prepare(
    `
    INSERT INTO chat_reads (user_id, channel, last_read_id) VALUES (?, ?, ?)
    ON CONFLICT(user_id, channel) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)
  `,
  ).run(userId, channel, lastId);
}
