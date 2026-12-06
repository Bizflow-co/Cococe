import { useEffect, useRef, useState } from 'react';

// WhatsApp-style emoji panel. Plain Unicode emoji (no image files), grouped like on a phone keyboard.
const GROUPS = [
  {
    id: 'smileys',
    icon: '😀',
    label: 'Smileys',
    list: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾',
  },
  {
    id: 'people',
    icon: '👋',
    label: 'People',
    list: '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🧠 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 👮 🕵️ 💂 👷 🤴 👸 👳 🧕 🤵 👰 🤰 🤱 👼 🎅 🦸 🧙 💆 💇 🚶 🧍 🏃 💃 🕺 👯 🧘 👨‍💻 👩‍💻 👨‍🔧 👩‍🔧 👨‍💼 👩‍💼 👨‍👩‍👧 👪',
  },
  {
    id: 'hearts',
    icon: '❤️',
    label: 'Hearts',
    list: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💋 💌 💯 💢 💥 💫 💦 💨 🕳️ 💬 🗨️ 💭 💤 ✨ 🌟 ⭐ 🔥 🎉 🎊',
  },
  {
    id: 'nature',
    icon: '🐶',
    label: 'Animals & nature',
    list: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐢 🐍 🦎 🐙 🦑 🦀 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🐘 🦒 🐪 🐫 🦘 🐃 🐂 🐄 🐎 🐖 🐑 🐐 🦌 🐕 🐈 🐓 🦜 🌵 🎄 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🍁 🍂 🍃 🌺 🌻 🌹 🌷 🌼 🌸 💐 🌞 🌝 🌛 🌙 🌍 🌈 ☀️ ⛅ ☁️ 🌧️ ⛈️ 🌩️ ❄️ ☃️ 🌊 💧',
  },
  {
    id: 'food',
    icon: '🍔',
    label: 'Food & drink',
    list: '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🍞 🥖 🧀 🥚 🍳 🥞 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍱 🍚 🍙 🍘 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🥜 🍯 🥛 ☕ 🍵 🧃 🥤 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🍾 🧊',
  },
  {
    id: 'activity',
    icon: '⚽',
    label: 'Activities & travel',
    list: '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥅 🏒 🏏 ⛳ 🏹 🎣 🥊 🥋 🎽 ⛸️ 🎿 🏆 🥇 🥈 🥉 🏅 🎖️ 🎗️ 🎫 🎟️ 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 🎯 🎳 🎮 🎰 🧩 🚗 🚕 🚙 🚌 🏎️ 🚓 🚑 🚒 🚚 🚛 🚜 🏍️ 🛵 🚲 🛴 🚨 🚦 ⛽ 🚧 ⚓ ⛵ 🚤 🛳️ 🚢 ✈️ 🛫 🛬 🚁 🚀 🛸 🏠 🏡 🏢 🏬 🏦 🏥 🏫 🏨 🏪 ⛪ 🕌 🗼 🗽 🏰 🌋 🗻 🏕️ 🏖️ 🌅 🌄 🌇 🌃',
  },
  {
    id: 'objects',
    icon: '💡',
    label: 'Objects',
    list: '⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💽 💾 💿 📀 📷 📸 📹 🎥 📞 ☎️ 📟 📠 📺 📻 🎙️ ⏰ ⏳ ⌛ 📡 🔋 🔌 💡 🔦 🕯️ 🧯 💸 💵 💴 💶 💷 💰 💳 🧾 💎 ⚖️ 🔧 🔨 ⚒️ 🛠️ ⛏️ 🔩 ⚙️ 🧱 🔫 💣 🔪 🛡️ 🔑 🗝️ 🔒 🔓 🚪 🪑 🛏️ 🧸 🎁 🎈 🎀 🪄 📦 📫 📬 📮 📝 📄 📃 📑 📊 📈 📉 🗒️ 📆 📅 🗓️ 📇 🗃️ 🗄️ 📋 📁 📂 📌 📍 📎 🖇️ 📏 📐 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ ✏️ 🔍 🔎 🔐 🛒 🧴 🧹 🧺 🧻 🧼',
  },
  {
    id: 'symbols',
    icon: '✅',
    label: 'Symbols',
    list: '✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ➗ ✖️ ❓ ❔ ❗ ❕ ‼️ ⁉️ 💲 ♻️ ⚠️ 🚫 ⛔ 📛 🔞 📵 🚭 ⭕ 🛑 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 🔶 🔷 ▶️ ⏸️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ 🔀 🔁 🔂 ⬆️ ⬇️ ⬅️ ➡️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ 🔄 🆗 🆕 🆙 🆒 🆓 🆘 🔝 🔜 ℹ️ #️⃣ 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🕐 🕑 🕒 🕓 🕔 🕕 🕖 🕗 🕘 🕙 🕚 🕛 ©️ ®️ ™️',
  },
  {
    id: 'flags',
    icon: '🏳️',
    label: 'Flags',
    list: '🇷🇼 🇺🇬 🇰🇪 🇹🇿 🇧🇮 🇨🇩 🇿🇦 🇳🇬 🇬🇭 🇪🇹 🇸🇸 🇿🇲 🇲🇼 🇲🇿 🇦🇴 🇨🇲 🇪🇬 🇲🇦 🇸🇳 🇨🇮 🇺🇸 🇬🇧 🇫🇷 🇩🇪 🇧🇪 🇳🇱 🇨🇦 🇨🇳 🇯🇵 🇮🇳 🇦🇪 🇸🇦 🇹🇷 🇧🇷 🇪🇸 🇮🇹 🇵🇹 🇸🇪 🇨🇭 🇦🇺 🏁 🚩 🏳️ 🏴 🏳️‍🌈 🇪🇺 🇺🇳',
  },
].map((g) => ({ ...g, list: g.list.split(' ') }));

const RECENT_KEY = 'chat_recent_emoji';
const loadRecent = () => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
  } catch {
    return [];
  }
};
const saveRecent = (list) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
};

/** Emoji panel. onPick(emoji) is called for each click; the panel stays open (like WhatsApp) until onClose. */
export default function EmojiPicker({ onPick, onClose }) {
  const [recent, setRecent] = useState(loadRecent);
  const [tab, setTab] = useState(() => (loadRecent().length ? 'recent' : 'smileys'));
  const ref = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !e.target.closest('.emoji-toggle'))
        onClose();
    };
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const pick = (e) => {
    onPick(e);
    const next = [e, ...recent.filter((x) => x !== e)].slice(0, 32);
    setRecent(next);
    saveRecent(next);
  };

  const groups = recent.length
    ? [{ id: 'recent', icon: '🕘', label: 'Recently used', list: recent }, ...GROUPS]
    : GROUPS;
  const current = groups.find((g) => g.id === tab) || groups[0];

  return (
    <div className="emoji-picker" ref={ref} role="dialog" aria-label="Emoji">
      <div className="emoji-tabs" role="tablist">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === current.id}
            title={g.label}
            className={g.id === current.id ? 'on' : ''}
            onClick={() => setTab(g.id)}
          >
            {g.icon}
          </button>
        ))}
      </div>
      <div className="emoji-label">{current.label}</div>
      <div className="emoji-grid">
        {current.list.map((e) => (
          <button key={e} type="button" onClick={() => pick(e)} aria-label={e}>
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

/** True when a message is only 1–3 emoji (shown big, like WhatsApp). */
export function isEmojiOnly(text) {
  const t = (text || '').trim();
  if (!t || t.length > 40) return false;
  if (
    !/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[‍️⃣#*0-9]|\s)+$/u.test(
      t,
    )
  )
    return false;
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(t)) return false; // digits alone are not emoji
  const count =
    typeof Intl.Segmenter === 'function'
      ? [
          ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
            t.replace(/\s/g, ''),
          ),
        ].length
      : 1;
  return count <= 3;
}
