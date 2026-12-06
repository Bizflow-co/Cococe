import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Send,
  Users,
  ArrowLeft,
  Trash2,
  MessageCircle,
  Paperclip,
  FileText,
  Download,
  X,
  Volume2,
  VolumeX,
  Smile,
  SmilePlus,
  Plus,
} from 'lucide-react';
import { api, isAdmin, useApp } from '../lib.js';
import { playChime, soundOn, setSoundOn } from '../sound.js';
import EmojiPicker, { isEmojiOnly } from '../components/EmojiPicker.jsx';
import { askConfirm } from '../dialog.jsx';

const POLL_MS = 3000;
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MAX_FILE = 10 * 1024 * 1024;

const fileSize = (n) =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** Big photos are shrunk to 1920px JPEG before sending (phone photos are often 4–8 MB). */
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5 * 1048576) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function uploadFile(channel, file, caption) {
  const qs = new URLSearchParams({
    channel,
    name: file.name || 'file',
    type: file.type || 'application/octet-stream',
    caption,
  });
  const res = await fetch('/api/chat/files?' + qs, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  return data;
}
const initials = (n = '') =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';

function when(ts) {
  if (!ts) return '';
  const d = new Date(ts.replace(' ', 'T'));
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return sameDay
    ? time
    : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
}

/** Team chat: one shared room for everyone + private conversations between two people. */
export default function Chat({ onUnreadChange }) {
  const { me, toast } = useApp();
  const [channels, setChannels] = useState([]);
  const [active, setActive] = useState('team');
  const [showList, setShowList] = useState(true); // phones: list or conversation
  const [sound, setSound] = useState(soundOn);

  const loadChannels = useCallback(
    () =>
      api('/chat/channels')
        .then((c) => {
          setChannels(c);
          onUnreadChange?.(c.reduce((t, x) => t + x.unread, 0));
        })
        .catch(() => {}),
    [onUnreadChange],
  );

  useEffect(() => {
    loadChannels();
    const t = setInterval(loadChannels, POLL_MS * 2);
    return () => clearInterval(t);
  }, [loadChannels]);

  const current = channels.find((c) => c.channel === active) || {
    channel: 'team',
    name: 'Team chat',
    kind: 'team',
  };
  const open = (ch) => {
    setActive(ch);
    setShowList(false);
  };

  return (
    <div className={`chat ${showList ? 'list-open' : 'convo-open'}`}>
      <aside className="chat-list card">
        <div className="chat-list-head">
          <h3>Conversations</h3>
          <button
            className="ghost small"
            onClick={() => {
              setSoundOn(!sound);
              setSound(!sound);
            }}
            title={sound ? 'Sound on: click to mute' : 'Sound off: click to turn on'}
            aria-label={sound ? 'Mute message sound' : 'Turn on message sound'}
          >
            {sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
        </div>
        {channels.map((c) => (
          <button
            key={c.channel}
            className={`chat-item ${c.channel === active ? 'on' : ''}`}
            onClick={() => open(c.channel)}
          >
            {c.kind === 'team' ? (
              <span className="avatar sm team">
                <Users size={15} />
              </span>
            ) : (
              <span className={`avatar sm ${c.role === 'admin' ? '' : 'staff'}`}>
                {c.image ? <img src={c.image} alt="" /> : initials(c.name)}
              </span>
            )}
            <span className="chat-item-text">
              <b>{c.name}</b>
              <small>
                {c.last
                  ? `${c.kind === 'team' ? `${c.last.user_name}: ` : ''}${c.last.body}`
                  : c.kind === 'team'
                    ? `${c.members} members`
                    : c.role === 'admin'
                      ? 'Admin'
                      : 'Staff'}
              </small>
            </span>
            {c.unread > 0 && <span className="count">{c.unread}</span>}
          </button>
        ))}
        {channels.length === 1 && (
          <p className="hint" style={{ marginTop: 10 }}>
            No other active users yet. Approve staff in Staff to chat with them.
          </p>
        )}
      </aside>
      <Conversation
        key={active}
        channel={current}
        me={me}
        toast={toast}
        onBack={() => setShowList(true)}
        onActivity={loadChannels}
      />
    </div>
  );
}

function Conversation({ channel, me, toast, onBack, onActivity }) {
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [more, setMore] = useState(true);
  const [pending, setPending] = useState(null); // file chosen, waiting for Send
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const input = useRef(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reactingTo, setReactingTo] = useState(null); // message id showing the quick-reaction bar
  const [reactPicker, setReactPicker] = useState(null); // message id with the full emoji panel open
  const reactVer = useRef(0);
  const pressTimer = useRef(null);

  async function react(id, emoji) {
    setReactingTo(null);
    setReactPicker(null);
    try {
      const r = await api(`/chat/messages/${id}/react`, { method: 'POST', body: { emoji } });
      setMsgs((list) => list.map((x) => (x.id === r.id ? { ...x, reactions: r.reactions } : x)));
    } catch (err) {
      toast(err.message);
    }
  }
  // Phones: press and hold a message to react (like WhatsApp).
  const holdStart = (id) => {
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => setReactingTo(id), 450);
  };
  const holdEnd = () => clearTimeout(pressTimer.current);

  /** Puts the emoji where the cursor is (or replaces the selection), keeping focus in the box. */
  const insertEmoji = useCallback(
    (emoji) => {
      const el = input.current;
      const start = el ? el.selectionStart : text.length;
      const end = el ? el.selectionEnd : text.length;
      setText((t) => t.slice(0, start) + emoji + t.slice(end));
      requestAnimationFrame(() => {
        if (!el) return;
        el.focus();
        el.selectionStart = el.selectionEnd = start + emoji.length;
      });
    },
    [text],
  );
  const box = useRef(null);
  const stick = useRef(true); // keep scrolled to the bottom unless the user scrolled up
  const lastId = msgs.length ? msgs[msgs.length - 1].id : 0;
  const firstId = msgs.length ? msgs[0].id : 0;

  const markRead = useCallback(
    (id) => {
      if (id)
        api('/chat/read', { method: 'POST', body: { channel: channel.channel, last_id: id } })
          .then(onActivity)
          .catch(() => {});
    },
    [channel.channel, onActivity],
  );

  // first load
  useEffect(() => {
    api(`/chat/messages?channel=${encodeURIComponent(channel.channel)}`)
      .then((r) => {
        setMsgs(r.messages);
        reactVer.current = r.react_ver || 0;
        setMore(r.messages.length >= 60);
        markRead(r.messages.at(-1)?.id);
      })
      .catch((e) => toast(e.message));
  }, [channel.channel]); // eslint-disable-line react-hooks/exhaustive-deps

  // polling for new + deleted messages
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return;
      api(
        `/chat/messages?channel=${encodeURIComponent(channel.channel)}&after=${lastId}&since_deleted=${firstId}&react_ver=${reactVer.current}`,
      )
        .then((r) => {
          reactVer.current = Math.max(reactVer.current, r.react_ver || 0);
          const changed = new Set(r.changed_reactions || []);
          setMsgs((m) => {
            const gone = new Set(
              r.deleted.filter((id) => m.some((x) => x.id === id && !x.deleted)),
            );
            if (!r.messages.length && !gone.size && !changed.size) return m; // nothing new: no re-render
            const known = new Set(m.map((x) => x.id));
            return [
              ...m.map((x) =>
                gone.has(x.id)
                  ? { ...x, deleted: 1, body: '', reactions: [] }
                  : changed.has(x.id)
                    ? { ...x, reactions: r.reactions[x.id] || [] }
                    : x,
              ),
              ...r.messages.filter((x) => !known.has(x.id)),
            ];
          });
          if (r.messages.length) markRead(r.messages.at(-1).id);
          if (r.messages.some((x) => x.user_id !== me.id && !x.deleted)) playChime();
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [channel.channel, lastId, firstId, markRead, me.id]);

  useEffect(() => {
    if (!reactingTo) return;
    const close = (e) => {
      if (!e.target.closest('.react-bar, .msg-react')) setReactingTo(null);
    };
    const esc = (e) => e.key === 'Escape' && setReactingTo(null);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [reactingTo]);

  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [msgs]);

  const onScroll = () => {
    const el = box.current;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  async function loadOlder() {
    const el = box.current;
    const h = el.scrollHeight;
    const r = await api(
      `/chat/messages?channel=${encodeURIComponent(channel.channel)}&before=${firstId}`,
    ).catch((e) => {
      toast(e.message);
      return null;
    });
    if (!r) return;
    setMore(r.messages.length >= 60);
    stick.current = false;
    setMsgs((m) => [...r.messages, ...m]);
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight - h;
    });
  }

  async function pickFile(file) {
    if (!file) return;
    if (file.size > MAX_FILE * 3) return toast('File is too large (max 10 MB)');
    const ready = await shrinkImage(file);
    if (ready.size > MAX_FILE) return toast('File is too large (max 10 MB)');
    setPending((old) => {
      if (old?.url) URL.revokeObjectURL(old.url);
      return {
        file: ready,
        url: ready.type.startsWith('image/') ? URL.createObjectURL(ready) : null,
      };
    });
  }
  const clearPending = () => {
    if (pending?.url) URL.revokeObjectURL(pending.url);
    setPending(null);
  };

  async function send(e) {
    e?.preventDefault();
    const body = text.trim();
    if ((!body && !pending) || sending) return;
    setSending(true);
    try {
      const m = pending
        ? await uploadFile(channel.channel, pending.file, body)
        : await api('/chat/messages', { method: 'POST', body: { channel: channel.channel, body } });
      clearPending();
      stick.current = true;
      setMsgs((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
      setText('');
      onActivity();
    } catch (err) {
      toast(err.message);
    } finally {
      setSending(false);
    }
  }

  async function remove(m) {
    if (!await askConfirm('Delete this message for everyone?')) return;
    try {
      await api('/chat/messages/' + m.id, { method: 'DELETE' });
      setMsgs((list) => list.map((x) => (x.id === m.id ? { ...x, deleted: 1, body: '' } : x)));
    } catch (err) {
      toast(err.message);
    }
  }

  return (
    <section
      className={`chat-convo card ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        pickFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="chat-head">
        <button className="ghost chat-back" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft />
        </button>
        {channel.kind === 'team' ? <Users /> : <MessageCircle />}
        <div>
          <b>{channel.name}</b>
          <small>
            {channel.kind === 'team'
              ? 'Everyone in the system can read this'
              : 'Private: only the two of you'}
          </small>
        </div>
      </header>
      <div className="chat-msgs" ref={box} onScroll={onScroll}>
        {more && msgs.length > 0 && (
          <button className="small chat-older" onClick={loadOlder}>
            Load older messages
          </button>
        )}
        {msgs.length === 0 && <p className="hint chat-empty">No messages yet. Say hello 👋</p>}
        {msgs.map((m, i) => {
          const mine = m.user_id === me.id;
          const prev = msgs[i - 1];
          const grouped =
            prev &&
            prev.user_id === m.user_id &&
            !prev.deleted &&
            new Date(m.created_at.replace(' ', 'T')) - new Date(prev.created_at.replace(' ', 'T')) <
              5 * 60000;
          return (
            <div key={m.id} className={`msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`}>
              {!grouped && !mine && <div className="msg-who">{m.user_name}</div>}
              <div
                className="msg-row"
                onTouchStart={() => !m.deleted && holdStart(m.id)}
                onTouchEnd={holdEnd}
                onTouchMove={holdEnd}
                onContextMenu={(e) => {
                  if (!m.deleted && window.matchMedia('(pointer: coarse)').matches)
                    e.preventDefault();
                }}
              >
                {reactingTo === m.id && (
                  <div className="react-bar" role="menu" aria-label="React">
                    {QUICK_REACTIONS.map((e) => (
                      <button
                        key={e}
                        type="button"
                        role="menuitem"
                        className={m.reactions?.some((r) => r.mine && r.emoji === e) ? 'on' : ''}
                        onClick={() => react(m.id, e)}
                        aria-label={`React ${e}`}
                      >
                        {e}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="react-more"
                      onClick={() => {
                        setReactPicker(m.id);
                        setReactingTo(null);
                      }}
                      aria-label="More emoji"
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                )}
                {reactPicker === m.id && (
                  <div className="react-picker">
                    <EmojiPicker
                      onPick={(e) => react(m.id, e)}
                      onClose={() => setReactPicker(null)}
                    />
                  </div>
                )}
                <div className={`bubble ${m.deleted ? 'deleted' : ''}`}>
                  {m.deleted ? (
                    'Message deleted'
                  ) : (
                    <>
                      {m.is_image && (
                        <a
                          href={`/api/chat/files/${m.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="msg-img"
                        >
                          <img
                            src={`/api/chat/files/${m.id}`}
                            alt={m.file_name}
                            loading="lazy"
                            onLoad={() => {
                              if (stick.current && box.current)
                                box.current.scrollTop = box.current.scrollHeight;
                            }}
                          />
                        </a>
                      )}
                      {m.has_file && !m.is_image && (
                        <a
                          href={`/api/chat/files/${m.id}?download`}
                          className="msg-file"
                          download={m.file_name}
                        >
                          <FileText size={22} />
                          <span>
                            <b>{m.file_name}</b>
                            <small>{fileSize(m.file_size || 0)}</small>
                          </span>
                          <Download size={16} />
                        </a>
                      )}
                      {m.body && (
                        <div
                          className={`msg-text ${!m.has_file && isEmojiOnly(m.body) ? 'big-emoji' : ''}`}
                        >
                          {m.body}
                        </div>
                      )}
                    </>
                  )}
                  <span className="msg-time">{when(m.created_at)}</span>
                </div>
                {!m.deleted && (
                  <button
                    className="msg-del msg-react"
                    onClick={() => setReactingTo(reactingTo === m.id ? null : m.id)}
                    title="React"
                    aria-label="React to message"
                  >
                    <SmilePlus size={15} />
                  </button>
                )}
                {!m.deleted && (mine || isAdmin(me)) && (
                  <button
                    className="msg-del"
                    onClick={() => remove(m)}
                    title="Delete message"
                    aria-label="Delete message"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              {!m.deleted && m.reactions?.length > 0 && (
                <div className="reactions">
                  {m.reactions.map((r) => (
                    <button
                      key={r.emoji}
                      type="button"
                      className={`reaction ${r.mine ? 'mine' : ''}`}
                      onClick={() => react(m.id, r.emoji)}
                      title={`${r.names.join(', ')}${r.mine ? ' · tap to remove yours' : ''}`}
                    >
                      {r.emoji}
                      {r.count > 1 && <span>{r.count}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {pending && (
        <div className="chat-pending">
          {pending.url ? <img src={pending.url} alt="" /> : <FileText size={28} />}
          <span>
            <b>{pending.file.name}</b>
            <small>{fileSize(pending.file.size)} · add a caption below, then Send</small>
          </span>
          <button className="ghost small" onClick={clearPending} aria-label="Remove file">
            <X size={16} />
          </button>
        </div>
      )}
      <form className="chat-input" onSubmit={send}>
        {emojiOpen && <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
        <button
          type="button"
          className={`ghost emoji-toggle ${emojiOpen ? 'on' : ''}`}
          onClick={() => setEmojiOpen((o) => !o)}
          title="Emoji"
          aria-label="Emoji"
          aria-expanded={emojiOpen}
        >
          <Smile />
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          onChange={(e) => {
            pickFile(e.target.files[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="ghost"
          onClick={() => fileInput.current.click()}
          title="Send a photo or file"
          aria-label="Attach file"
        >
          <Paperclip />
        </button>
        <textarea
          ref={input}
          rows={1}
          value={text}
          maxLength={2000}
          placeholder={pending ? 'Add a caption (optional)…' : `Message ${channel.name}…`}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const f = [...e.clipboardData.files][0];
            if (f) {
              e.preventDefault();
              pickFile(f);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              setEmojiOpen(false);
              send();
            }
          }}
        />
        <button
          className="primary"
          disabled={(!text.trim() && !pending) || sending}
          aria-label="Send"
        >
          {sending && pending ? '…' : <Send />}
        </button>
      </form>
    </section>
  );
}
