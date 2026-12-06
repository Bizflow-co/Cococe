import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle,
  Send,
  X,
  ShoppingCart,
  RotateCcw,
  ChevronLeft,
  ExternalLink,
  Sparkles,
  ShieldCheck,
  Globe,
  Check,
} from 'lucide-react';
import { Link, sendJSON } from '../storeLib.jsx';
import '../assistant.css';

/*
 * Storefront chat: a sales assistant answered by Google Gemini on the server (/api/store/assistant).
 * Hidden when the server has no GEMINI_API_KEY (shop.assistant is null).
 * The conversation stays in this browser tab (sessionStorage) while the customer browses.
 * The assistant answers in whatever language the customer writes; the chat's own buttons and
 * labels come in the languages below (picked from the browser, or the globe menu).
 */

const KEY = 'maxcomputer-assistant';
const HINT_KEY = 'maxcomputer-assistant-hint';
const LANG_KEY = 'maxcomputer-assistant-lang';
const load = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
};
const save = (m) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(m.slice(-40)));
  } catch {}
};

const T = {
  en: {
    label: 'English',
    greeting: (n, s) =>
      `Hi there 👋 I'm ${n} from ${s}. Looking for something in particular, or would you like help choosing?`,
    suggestions: [
      'Help me choose a laptop',
      'What do you have under 300,000?',
      'Do you accept trade-ins?',
      'How do delivery and payment work?',
    ],
    hint: (n) => `Hi 👋 Need help choosing? Chat with ${n}.`,
    launch: 'Chat with us',
    role: 'Sales advisor · usually replies instantly',
    placeholder: (n) => `Message ${n}…`,
    foot: (n) => `${n} is our virtual assistant.`,
    human: 'Talk to a person on WhatsApp',
    busy: (p) =>
      `Sorry, I can't reply right now. You can reach the team directly on WhatsApp${p ? ` or call ${p}` : ''} 🙏`,
    inStock: 'In stock',
    out: 'Out of stock',
    low: () => 'Only a few left',
    back: 'Back to chat',
    add: 'Add to cart',
    added: 'Added ✓',
    ask: 'Ask about this',
    askText: (p) => `Tell me more about the ${p}. Is it a good choice for me?`,
    page: 'Full product page',
    details: 'Details',
    warranty: 'Warranty',
    months: (n) => `${n} month${n === 1 ? '' : 's'}`,
    cond: { new: 'Brand new', refurbished: 'Refurbished', used: 'Used' },
    spec: {
      brand: 'Brand',
      model: 'Model',
      cpu: 'Processor',
      ram: 'RAM',
      storage: 'Storage',
      screen: 'Screen',
      color: 'Colour',
      category: 'Category',
    },
    newChat: 'New conversation',
    close: 'Close chat',
    typing: (n) => `${n} is typing`,
  },
  fr: {
    label: 'Français',
    greeting: (n, s) =>
      `Bonjour 👋 Je suis ${n}, de ${s}. Vous cherchez quelque chose en particulier, ou voulez-vous que je vous aide à choisir ?`,
    suggestions: [
      'Aidez-moi à choisir un ordinateur portable',
      'Qu’avez-vous à moins de 300 000 ?',
      'Acceptez-vous les reprises ?',
      'Comment se passent la livraison et le paiement ?',
    ],
    hint: (n) => `Bonjour 👋 Besoin d’aide pour choisir ? Discutez avec ${n}.`,
    launch: 'Discuter avec nous',
    role: 'Conseiller de vente · répond en général tout de suite',
    placeholder: (n) => `Écrire à ${n}…`,
    foot: (n) => `${n} est notre assistant virtuel.`,
    human: 'Parler à une personne sur WhatsApp',
    busy: (p) =>
      `Désolé, je ne peux pas répondre pour le moment. Contactez l’équipe sur WhatsApp${p ? ` ou au ${p}` : ''} 🙏`,
    inStock: 'En stock',
    out: 'Rupture de stock',
    low: () => 'Plus que quelques-uns',
    back: 'Retour à la discussion',
    add: 'Ajouter au panier',
    added: 'Ajouté ✓',
    ask: 'Poser une question',
    askText: (p) => `Parlez-moi du ${p}. Est-ce un bon choix pour moi ?`,
    page: 'Page complète du produit',
    details: 'Caractéristiques',
    warranty: 'Garantie',
    months: (n) => `${n} mois`,
    cond: { new: 'Neuf', refurbished: 'Reconditionné', used: 'Occasion' },
    spec: {
      brand: 'Marque',
      model: 'Modèle',
      cpu: 'Processeur',
      ram: 'RAM',
      storage: 'Stockage',
      screen: 'Écran',
      color: 'Couleur',
      category: 'Catégorie',
    },
    newChat: 'Nouvelle discussion',
    close: 'Fermer',
    typing: (n) => `${n} écrit…`,
  },
  rw: {
    label: 'Kinyarwanda',
    greeting: (n, s) =>
      `Muraho 👋 Nitwa ${n}, nkaba nkorera ${s}. Hari icyo mushaka by’umwihariko, cyangwa mwifuza ko mbafasha guhitamo?`,
    suggestions: [
      'Mfasha guhitamo mudasobwa',
      'Ni ibihe bicuruzwa biri munsi ya 300,000?',
      'Mwakira igikoresho gishaje nk’igice cy’ubwishyu?',
      'Kohereza no kwishyura bikorwa gute?',
    ],
    hint: (n) => `Muraho 👋 Mukeneye ubufasha bwo guhitamo? Muvugane na ${n}.`,
    launch: 'Tuvugane',
    role: 'Umujyanama mu bucuruzi · asubiza ako kanya',
    placeholder: (n) => `Andikira ${n}…`,
    foot: (n) => `${n} ni umufasha wacu ukoresha ikoranabuhanga.`,
    human: 'Vugana n’umukozi kuri WhatsApp',
    busy: (p) =>
      `Mutwihanganire, ntabwo nshoboye gusubiza ubu. Mwavugana n’abakozi bacu kuri WhatsApp${p ? ` cyangwa muhamagare ${p}` : ''} 🙏`,
    inStock: 'Birahari',
    out: 'Byashize',
    low: () => 'Hasigaye bike',
    back: 'Subira ku kiganiro',
    add: 'Shyira mu gitebo',
    added: 'Byongewemo ✓',
    ask: 'Baza kuri iki',
    askText: (p) => `Mbwira byinshi kuri ${p}. Ese ni amahitamo meza kuri njye?`,
    page: 'Urupapuro rw’igicuruzwa',
    details: 'Ibiranga igicuruzwa',
    warranty: 'Garanti',
    months: (n) => `Amezi ${n}`,
    cond: { new: 'Gishya', refurbished: 'Cyavuguruwe', used: 'Cyakoreshejwe' },
    spec: {
      brand: 'Ikirango',
      model: 'Modeli',
      cpu: 'Porosesori',
      ram: 'RAM',
      storage: 'Ububiko',
      screen: 'Ecran',
      color: 'Ibara',
      category: 'Icyiciro',
    },
    newChat: 'Ikiganiro gishya',
    close: 'Funga',
    typing: (n) => `${n} arimo kwandika`,
  },
  sw: {
    label: 'Kiswahili',
    greeting: (n, s) =>
      `Habari 👋 Mimi ni ${n} kutoka ${s}. Unatafuta kitu fulani, au ungependa nikusaidie kuchagua?`,
    suggestions: [
      'Nisaidie kuchagua laptop',
      'Mna nini chini ya 300,000?',
      'Mnapokea kifaa cha zamani kama sehemu ya malipo?',
      'Usafirishaji na malipo yanafanyaje kazi?',
    ],
    hint: (n) => `Habari 👋 Unahitaji msaada kuchagua? Ongea na ${n}.`,
    launch: 'Ongea nasi',
    role: 'Mshauri wa mauzo · hujibu papo hapo',
    placeholder: (n) => `Mwandikie ${n}…`,
    foot: (n) => `${n} ni msaidizi wetu wa kidijitali.`,
    human: 'Ongea na mtu kwenye WhatsApp',
    busy: (p) =>
      `Samahani, siwezi kujibu kwa sasa. Wasiliana na timu yetu kwenye WhatsApp${p ? ` au piga ${p}` : ''} 🙏`,
    inStock: 'Inapatikana',
    out: 'Imeisha',
    low: () => 'Zimebaki chache tu',
    back: 'Rudi kwenye mazungumzo',
    add: 'Weka kwenye kikapu',
    added: 'Imeongezwa ✓',
    ask: 'Uliza kuhusu hii',
    askText: (p) => `Niambie zaidi kuhusu ${p}. Je, ni chaguo zuri kwangu?`,
    page: 'Ukurasa kamili wa bidhaa',
    details: 'Maelezo',
    warranty: 'Dhamana',
    months: (n) => `Miezi ${n}`,
    cond: { new: 'Mpya', refurbished: 'Imekarabatiwa', used: 'Imetumika' },
    spec: {
      brand: 'Chapa',
      model: 'Modeli',
      cpu: 'Prosesa',
      ram: 'RAM',
      storage: 'Hifadhi',
      screen: 'Skrini',
      color: 'Rangi',
      category: 'Aina',
    },
    newChat: 'Mazungumzo mapya',
    close: 'Funga',
    typing: (n) => `${n} anaandika`,
  },
};

function startLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (T[saved]) return saved;
  } catch {}
  const nav = (navigator.languages || [navigator.language || 'en']).map((l) =>
    String(l).slice(0, 2).toLowerCase(),
  );
  return nav.find((l) => T[l]) || 'en';
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Text with **bold**, line breaks and [[product:ID]] tags (the tags become cards below the text). */
function Bubble({ text }) {
  const clean = text
    .replace(/\[\[product:\d+\]\]/g, '')
    .replace(/[ \t]+([.,!?])/g, '$1')
    .trim();
  return clean.split('\n').map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <b key={j}>{part.slice(2, -2)}</b>
        ) : (
          <Fragment key={j}>{part}</Fragment>
        ),
      )}
    </Fragment>
  ));
}

const stockText = (p, t) =>
  p.status === 'out' ? t.out : p.status === 'low' ? t.low(p.left) : t.inStock;

function ProductChip({ p, money, addToCart, onShow, t }) {
  return (
    <div className="st-ai-product">
      <button className="st-ai-product-img" onClick={onShow} aria-label={`${t.details}: ${p.name}`}>
        {p.image ? <img src={p.image} alt="" loading="lazy" /> : <ShoppingCart size={22} />}
      </button>
      <button className="st-ai-product-info" onClick={onShow}>
        <span className="st-ai-product-name">{p.name}</span>
        <b>{money(p.price)}</b>
        <small className={p.status}>{stockText(p, t)}</small>
      </button>
      {p.status !== 'out' && (
        <button className="st-ai-add" onClick={() => addToCart(p)} aria-label={`${t.add}: ${p.name}`} title={t.add}>
          <ShoppingCart size={16} />
        </button>
      )}
    </div>
  );
}

/** Everything about one product, inside the chat window. */
function ProductDetail({ p, money, addToCart, t, onBack, onAsk, onPage }) {
  const [added, setAdded] = useState(false);
  const rows = ['brand', 'model', 'cpu', 'ram', 'storage', 'screen', 'color', 'category']
    .map((k) => [t.spec[k], p[k]])
    .filter(([, v]) => v && v !== 'Other');
  return (
    <div className="st-ai-detail">
      <button className="st-ai-back" onClick={onBack}>
        <ChevronLeft size={18} />
        {t.back}
      </button>
      <div className="st-ai-detail-img">
        {p.image ? <img src={p.image} alt={p.name} /> : <ShoppingCart size={48} strokeWidth={1.2} />}
      </div>
      <h3>{p.name}</h3>
      <div className="st-ai-detail-price">
        <b>{money(p.price)}</b>
        <span className={`st-ai-tag ${p.status}`}>{stockText(p, t)}</span>
      </div>
      <div className="st-ai-tags">
        <span className="st-ai-tag">{t.cond[p.condition] || p.condition}</span>
        {p.warranty_months > 0 && (
          <span className="st-ai-tag good">
            <ShieldCheck size={13} />
            {t.warranty}: {t.months(p.warranty_months)}
          </span>
        )}
      </div>
      {(rows.length > 0 || p.specs) && (
        <>
          <h4>{t.details}</h4>
          {rows.length > 0 && (
            <dl className="st-ai-specs">
              {rows.map(([k, v]) => (
                <Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          {p.specs && <p className="st-ai-desc">{p.specs}</p>}
        </>
      )}
      {p.description && <p className="st-ai-desc">{p.description}</p>}
      <div className="st-ai-detail-actions">
        {p.status !== 'out' && (
          <button
            className="st-ai-btn primary"
            onClick={() => {
              addToCart(p);
              setAdded(true);
            }}
          >
            <ShoppingCart size={16} />
            {added ? t.added : t.add}
          </button>
        )}
        <button className="st-ai-btn" onClick={onAsk}>
          <Sparkles size={16} />
          {t.ask}
        </button>
        <Link to={`/product/${p.id}`} className="st-ai-btn ghost" onNavigate={onPage}>
          <ExternalLink size={16} />
          {t.page}
        </Link>
      </div>
    </div>
  );
}

export default function StoreAssistant({ shop, products, money, addToCart, route }) {
  const name = shop.assistant?.name || 'Amani';
  const shopName = shop.name || 'the shop';
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(false);
  const [messages, setMessages] = useState(load);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [detail, setDetail] = useState(null); // product id shown in the chat window
  const [lang, setLangState] = useState(startLang);
  const [langOpen, setLangOpen] = useState(false);
  const panelRef = useRef();
  const t = T[lang];
  const listRef = useRef();
  const inputRef = useRef();
  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const viewing = route.page === 'product' ? route.id : null;
  const shown = detail && byId[detail];

  const setLang = (l) => {
    setLangState(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {}
  };

  useEffect(() => save(messages), [messages]);
  useEffect(() => {
    if (!langOpen) return;
    const close = (e) => !e.target.closest?.('.st-ai-langwrap') && setLangOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [langOpen]);
  useEffect(() => {
    if (!open) return;
    const phone = window.matchMedia('(max-width: 640px), (max-height: 560px)');
    const vv = window.visualViewport;
    const fit = () => {
      const el = panelRef.current;
      if (!el) return;
      if (phone.matches && vv) {
        el.style.height = `${vv.height}px`;
        el.style.top = `${vv.offsetTop}px`;
      } else {
        el.style.height = '';
        el.style.top = '';
      }
    };
    const prev = document.body.style.overflow;
    if (phone.matches) document.body.style.overflow = 'hidden';
    fit();
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    return () => {
      document.body.style.overflow = prev;
      vv?.removeEventListener('resize', fit);
      vv?.removeEventListener('scroll', fit);
    };
  }, [open]);
  useEffect(() => {
    if (!shown) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, typing, open, shown]);
  useEffect(() => {
    if (open && !shown) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, shown]);

  // a small "Need help?" bubble once per visit, after the customer has looked around a bit
  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(HINT_KEY);
    } catch {}
    if (seen || messages.length) return;
    const tm = setTimeout(() => setHint(true), 9000);
    return () => clearTimeout(tm);
  }, [messages.length]);
  const hideHint = () => {
    setHint(false);
    try {
      sessionStorage.setItem(HINT_KEY, '1');
    } catch {}
  };

  async function send(content) {
    const msg = content.trim();
    if (!msg || typing) return;
    setDetail(null);
    const next = [...messages, { role: 'user', content: msg }];
    setMessages(next);
    setText('');
    setTyping(true);
    const started = Date.now();
    let reply;
    try {
      const r = await sendJSON('/store/assistant', {
        messages: next.map(({ role, content }) => ({ role, content })),
        product_id: viewing,
        lang: T[lang].label,
      });
      reply = { role: 'assistant', content: r.reply, products: r.products };
    } catch (e) {
      reply = {
        role: 'assistant',
        error: true,
        content: e.message === 'busy' || !e.message ? t.busy(shop.phone) : e.message,
      };
    }
    // a person needs a moment to type: short pause that grows with the length of the answer
    const pause = Math.min(2200, 500 + reply.content.length * 12) - (Date.now() - started);
    if (pause > 0) await wait(pause);
    setTyping(false);
    setMessages((m) => [...m, reply]);
  }

  const restart = () => {
    setMessages([]);
    setText('');
    setDetail(null);
  };

  const waText = encodeURIComponent(
    `Hello ${shop.name || ''}, I was chatting with ${name} on your website and would like to talk to someone.`,
  );
  const wa = shop.phone ? `https://wa.me/${String(shop.phone).replace(/\D/g, '')}?text=${waText}` : null;

  return (
    <>
      {!open && (
        <div className="st-ai-launch-wrap">
          {hint && (
            <div className="st-ai-hint" role="status">
              <button className="st-ai-hint-x" onClick={hideHint} aria-label="Dismiss">
                <X size={14} />
              </button>
              <button
                className="st-ai-hint-text"
                onClick={() => {
                  hideHint();
                  setOpen(true);
                }}
              >
                {t.hint(name)}
              </button>
            </div>
          )}
          <button
            className="st-ai-launch"
            onClick={() => {
              hideHint();
              setOpen(true);
            }}
            aria-label={t.launch}
          >
            <MessageCircle />
            <span>{t.launch}</span>
          </button>
        </div>
      )}

      {open && (
        <section
          className={`st-ai${shown ? ' showing' : ''}`}
          role="dialog"
          aria-label={t.launch}
          ref={panelRef}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            if (langOpen) setLangOpen(false);
            else if (shown) setDetail(null);
            else setOpen(false);
          }}
        >
          <header className="st-ai-head">
            <span className="st-ai-avatar" aria-hidden="true">
              {name.charAt(0).toUpperCase()}
              <i className="st-ai-dot" />
            </span>
            <span className="st-ai-title">
              <b>{name}</b>
              <small>{t.role}</small>
            </span>
            <div className="st-ai-langwrap">
              <button
                className="st-ai-langbtn"
                onClick={() => setLangOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={langOpen}
                aria-label={`Language: ${t.label}`}
                title={t.label}
              >
                <Globe size={16} />
                {lang.toUpperCase()}
              </button>
              {langOpen && (
                <div className="st-ai-langmenu" role="menu">
                  {Object.entries(T).map(([k, v]) => (
                    <button
                      key={k}
                      role="menuitemradio"
                      aria-checked={k === lang}
                      onClick={() => {
                        setLang(k);
                        setLangOpen(false);
                      }}
                    >
                      <span>{v.label}</span>
                      {k === lang && <Check size={16} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {messages.length > 0 && (
              <button className="st-ai-icon" onClick={restart} title={t.newChat} aria-label={t.newChat}>
                <RotateCcw size={18} />
              </button>
            )}
            <button className="st-ai-icon" onClick={() => setOpen(false)} aria-label={t.close}>
              <X size={20} />
            </button>
          </header>

          {shown ? (
            <div className="st-ai-list detail">
              <ProductDetail
                p={shown}
                money={money}
                addToCart={addToCart}
                t={t}
                onBack={() => setDetail(null)}
                onAsk={() => send(t.askText(shown.name))}
                onPage={() => {
                  setDetail(null);
                  if (window.innerWidth < 640) setOpen(false);
                }}
              />
            </div>
          ) : (
            <div className="st-ai-list" ref={listRef} aria-live="polite">
              <div className="st-ai-msg bot">
                <div className="st-ai-bubble">{t.greeting(name, shopName)}</div>
              </div>
              {messages.map((m, i) => (
                <div key={i} className={`st-ai-msg ${m.role === 'user' ? 'me' : 'bot'}`}>
                  <div className={`st-ai-bubble${m.error ? ' err' : ''}`}>
                    <Bubble text={m.content} />
                  </div>
                  {m.products?.length > 0 && (
                    <div className="st-ai-products">
                      {m.products
                        .map((id) => byId[id])
                        .filter(Boolean)
                        .map((p) => (
                          <ProductChip
                            key={p.id}
                            p={p}
                            t={t}
                            money={money}
                            addToCart={addToCart}
                            onShow={() => setDetail(p.id)}
                          />
                        ))}
                    </div>
                  )}
                </div>
              ))}
              {typing && (
                <div className="st-ai-msg bot">
                  <div className="st-ai-bubble st-ai-typing" aria-label={t.typing(name)}>
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              )}
              {messages.length === 0 && !typing && (
                <div className="st-ai-suggest">
                  {t.suggestions.map((s) => (
                    <button key={s} onClick={() => send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {!shown && (
          <form
            className="st-ai-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t.placeholder(name)}
              maxLength={1200}
              aria-label={t.placeholder(name)}
            />
            <button className="st-ai-send" disabled={!text.trim() || typing} aria-label="Send">
              <Send size={18} />
            </button>
          </form>
          )}
          <p className="st-ai-foot">
            {t.foot(name)}{' '}
            {wa && (
              <a href={wa} target="_blank" rel="noreferrer">
                {t.human}
              </a>
            )}
          </p>
        </section>
      )}
    </>
  );
}
