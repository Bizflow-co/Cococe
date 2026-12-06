import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { homeScreenHelp, isInstalled, isMobileDevice, useInstall, useOnline } from '../pwa.js';
import {
  Search,
  ShoppingCart,
  UserRound,
  ShieldCheck,
  MessageCircle,
  Phone,
  MapPin,
  Mail,
  Plus,
  Minus,
  X,
  Trash2,
  ChevronRight,
  ArrowRight,
  SlidersHorizontal,
  LayoutGrid,
  List,
  Check,
  Laptop,
  Smartphone,
  Tablet,
  Headphones,
  CreditCard,
  Watch,
  Camera,
  Gamepad2,
  Monitor,
  Cable,
  HardDrive,
  Printer,
  Keyboard,
  Package,
  Truck,
  Store,
  FileText,
  Send,
  Share,
  SquarePlus,
  EllipsisVertical,
  MonitorDown,
  Heart,
  Zap,
  RotateCcw,
} from 'lucide-react';
import {
  navigate,
  replaceUrl,
  Link,
  netFetch,
  getJSON,
  rememberOrder,
} from '../storeLib.jsx';
import { SignInPage, AccountPage, OrderManage, OrderTracker, accountApi } from './Account.jsx';
import StoreAssistant from './StoreAssistant.jsx';

/* =====================================================================
   Public online store (marketplace layout). It is the site's front page;
   the staff/admin dashboard is at /admin. Products are Stock items that
   the admin/staff mark "Show on online store".
   ===================================================================== */

/* ---------- routing: /  /products?…  /product/:id  (old /shop links still work) ---------- */
function readRoute() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const m = path.match(/^\/(?:product|shop\/p)\/(\d+)$/);
  if (m) return { page: 'product', id: Number(m[1]) };
  if (path === '/products') return { page: 'catalog', qs: new URLSearchParams(location.search) };
  if (path === '/checkout') return { page: 'checkout' };
  if (path === '/cart') return { page: 'cart' };
  if (path === '/wishlist') return { page: 'wishlist' };
  if (path === '/signin') return { page: 'signin', next: new URLSearchParams(location.search).get('next') || '' };
  const ao = path.match(/^\/account\/orders\/(WEB-\d+)$/);
  if (ao) return { page: 'account', section: 'orders', no: ao[1] };
  const acc = path.match(/^\/account(?:\/(orders|tracking|profile|notifications|payments))?$/);
  if (acc) return { page: 'account', section: acc[1] || 'overview' };
  const o = path.match(/^\/order\/(WEB-\d+)$/);
  if (o)
    return { page: 'order', no: o[1], token: new URLSearchParams(location.search).get('t') || '' };
  if (path === '/' || path === '/shop') return { page: 'home' };
  const info = INFO_PAGES.find((p) => p.path === path);
  if (info) return { page: 'info', key: info.key };
  return { page: 'notfound' };
}

/* information pages; their text comes from the server (admin: Storefront › Store pages) */
const INFO_PAGES = [
  { key: 'faq', path: '/faq', title: 'Frequently asked questions', link: 'FAQ' },
  { key: 'about', path: '/about', title: 'About us', link: 'About us' },
  { key: 'contact', path: '/contact', title: 'Contact us', link: 'Contact us' },
  { key: 'delivery', path: '/delivery', title: 'Delivery information', link: 'Delivery information' },
  { key: 'returns', path: '/returns', title: 'Returns and warranty', link: 'Returns and warranty' },
  { key: 'privacy', path: '/privacy', title: 'Privacy policy', link: 'Privacy policy' },
  { key: 'terms', path: '/terms', title: 'Terms and conditions', link: 'Terms and conditions' },
];
const catalogUrl = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  const s = qs.toString();
  return '/products' + (s ? '?' + s : '');
};

/* ---------- helpers ---------- */
const CART_KEY = 'maxcomputer-cart';
const WISH_KEY = 'cococe-wishlist';
const loadWish = () => {
  try {
    return JSON.parse(localStorage.getItem(WISH_KEY) || '[]').filter(Number.isFinite);
  } catch {
    return [];
  }
};
// Prices in Rwandan francs also show a rough US dollar figure ("≈ $640").
const USD_RATE = 1390; // RWF per US dollar, approximate
const isRwf = (cur) => !cur || /^(rwf|frw)$/i.test(String(cur).trim());
const usd = (n) => '$' + Math.round(Number(n || 0) / USD_RATE).toLocaleString('en-US');
/** Percent off when the product has a higher price before discount, else 0. */
const discountOf = (p) =>
  p.compare_price > p.price ? Math.round((1 - p.price / p.compare_price) * 100) : 0;
const loadCart = () => {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || '[]');
  } catch {
    return [];
  }
};
const saveCart = (c) => {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(c));
  } catch {}
};

const ICONS = [
  [/laptop|notebook|macbook|computer|pc\b/i, Laptop],
  [/phone|mobile|simu|iphone/i, Smartphone],
  [/tablet|ipad/i, Tablet],
  [/audio|head|ear|speaker|sound/i, Headphones],
  [/watch|wear/i, Watch],
  [/camera/i, Camera],
  [/gam|console/i, Gamepad2],
  [/monitor|tv|screen|display/i, Monitor],
  [/cable|charger|adapter|power|accessor/i, Cable],
  [/storage|ssd|hdd|flash|memory/i, HardDrive],
  [/print/i, Printer],
  [/keyboard|mouse|mice/i, Keyboard],
];
const iconFor = (cat) => ICONS.find(([re]) => re.test(cat || ''))?.[1] || Package;
/** The category's picture from the Categories page, or a matching icon when it has none. */
function CatIcon({ c, className }) {
  if (c.image)
    return <img src={c.image} alt="" className={`st-catimg ${className || ''}`} loading="lazy" />;
  const Icon = iconFor(c.name);
  return <Icon className={className} aria-hidden="true" />;
}
const specChips = (p) =>
  [
    p.cpu,
    p.ram && `${p.ram} RAM`,
    p.storage,
    p.screen,
    p.color,
    ...(p.specs || '').split(/\n|,|\||·|;/).map((s) => s.trim()),
  ]
    .filter((s) => s && s.length <= 22)
    .slice(0, 3);
const DEVICE_SPECS = [
  ['cpu', 'Processor'],
  ['ram', 'RAM'],
  ['storage', 'Storage'],
  ['screen', 'Screen size'],
  ['color', 'Color'],
];
// "RAM: 16GB" lines become label/value rows; plain lists ("Core i5, 16GB RAM") become bullet points.
const specRows = (p) => {
  const text = p.specs || '';
  const parts = text.includes(':') ? text.split(/\n|;|\|/) : text.split(/\n|;|\||,|·/);
  return parts
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf(':');
      return i > 0 ? [line.slice(0, i).trim(), line.slice(i + 1).trim()] : [null, line];
    });
};
const CONDITION = { new: 'Brand new', refurbished: 'Refurbished', used: 'Used' };
// The shop phone may hold several numbers ("+250 787… / +250 784…"): links use the first one.
const firstPhone = (phone) => String(phone || '').split(/\s*(?:\/|,|;|\bor\b)\s*/i)[0].trim();
const telHref = (phone) => 'tel:' + firstPhone(phone).replace(/[^\d+]/g, '');
// Every WhatsApp link on the store goes to this one number (+250 781 688 651),
// whatever phone numbers are set in Settings.
const SHOP_WHATSAPP = '250781688651';
// eslint-disable-next-line no-unused-vars
const waLink = (shop, text) => `https://wa.me/${SHOP_WHATSAPP}?text=${encodeURIComponent(text)}`;

/* ===================================================================== */

export default function Storefront() {
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState(loadCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [quote, setQuote] = useState(null); // { product?, qty? } when the quote form is open
  const [toast, setToast] = useState(null);
  const toastTimer = useRef();
  // The signed-in store customer, separate from any staff login. undefined = still checking.
  const [me, setMe] = useState(undefined);
  const [codeChannel, setCodeChannel] = useState(null); // where sign-in codes go: email | whatsapp | null
  const loadMe = useCallback(
    () =>
      accountApi
        .me()
        .then((d) => {
          setMe(d.account);
          setCodeChannel(d.code_channel || null);
        })
        .catch(() => setMe(null)),
    [],
  );
  useEffect(() => {
    loadMe();
  }, [loadMe]);

  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const loadStore = useCallback(
    () =>
      getJSON('/store')
        .then((d) => {
          setData(d);
          setError('');
        })
        .catch((e) => setError(e.message)),
    [],
  );
  useEffect(() => {
    loadStore();
  }, [loadStore]);
  // Checkout uses fresh stock and prices, not what was loaded when the visitor arrived.
  useEffect(() => {
    if (route.page === 'checkout') loadStore();
  }, [route.page, loadStore]);
  useEffect(() => {
    saveCart(cart);
  }, [cart]);
  const [cartNote, setCartNote] = useState('');
  const online = useOnline();
  // back online: refresh stock and prices
  useEffect(() => {
    if (online && data) loadStore();
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep products that are still listed even when out of stock; remove only hidden or deleted items.
  useEffect(() => {
    if (!data) return;
    const live = new Map(data.products.map((p) => [p.id, p]));
    setCart((c) => {
      let removed = 0;
      const next = [];
      for (const l of c) {
        const p = live.get(l.id);
        if (!p) {
          removed += 1;
          continue;
        }
        next.push(l);
      }
      if (removed) setCartNote(`${removed} product(s) were removed because they are no longer listed.`);
      return removed ? next : c;
    });
  }, [data]);

  const shop = data?.shop || {};
  // The four best sellers of the last 90 days get a "Best seller" tag.
  const products = useMemo(() => {
    const list = data?.products || [];
    const best = new Set(
      [...list]
        .filter((p) => p.sold > 0)
        .sort((a, b) => b.sold - a.sold)
        .slice(0, 4)
        .map((p) => p.id),
    );
    return best.size ? list.map((p) => (best.has(p.id) ? { ...p, best: true } : p)) : list;
  }, [data]);
  const byId = useMemo(() => Object.fromEntries(products.map((p) => [p.id, p])), [products]);
  const money = useCallback(
    (n) => {
      const v = Number(n || 0);
      const s = v.toLocaleString(undefined, {
        minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
        maximumFractionDigits: 2,
      });
      return shop.currency ? `${s} ${shop.currency}` : s;
    },
    [shop.currency],
  );

  // Categories from the admin's Categories page (with their pictures), plus any used by products; busiest first.
  const categories = useMemo(() => {
    const m = new Map();
    for (const c of data?.categories || [])
      m.set(c.name.toLowerCase(), { name: c.name, image: c.image, count: 0 });
    for (const p of products) {
      const k = p.category.toLowerCase();
      const c = m.get(k) || { name: p.category, image: null, count: 0 };
      c.count += 1;
      m.set(k, c);
    }
    // Empty categories are listed only when they have a picture, so new ones show up straight away.
    return [...m.values()]
      .filter((c) => c.count > 0 || c.image)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [products, data]);

  // Brands from the admin's Brands page (with logos) that have products on the store; busiest first.
  const brands = useMemo(() => {
    const logos = new Map((data?.brands || []).map((b) => [b.name.toLowerCase(), b.logo]));
    const m = new Map();
    for (const p of products) {
      if (!p.brand) continue;
      const k = p.brand.toLowerCase();
      const b = m.get(k) || { name: p.brand, logo: logos.get(k) || null, count: 0 };
      b.count += 1;
      m.set(k, b);
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [products, data]);

  useEffect(() => {
    const name = shop.name || 'Max Computer';
    const p = route.page === 'product' ? byId[route.id] : null;
    const info = route.page === 'info' && INFO_PAGES.find((x) => x.key === route.key);
    document.title = p
      ? `${p.name} · ${name}`
      : info
        ? `${info.title} · ${name}`
        : route.page === 'catalog'
          ? `Shop · ${name}`
          : `${name} · Laptops, phones & gadgets`;
  }, [route, byId, shop.name]);

  const lines = cart
    .map((l) => ({ ...l, p: byId[l.id] }))
    .filter((l) => l.p);
  const count = lines.reduce((t, l) => t + l.qty, 0);

  const addToCart = (p, qty = 1) => {
    const max = Number.MAX_SAFE_INTEGER;
    setCart((c) => {
      const has = c.find((l) => l.id === p.id);
      return has
        ? c.map((l) => (l.id === p.id ? { ...l, qty: Math.min(max, l.qty + qty) } : l))
        : [...c, { id: p.id, qty: Math.min(max, qty) }];
    });
    setToast({ p, n: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  };
  const setQty = (id, qty) => {
    const nextQty = Math.floor(Number(qty));
    if (!Number.isSafeInteger(nextQty)) return;
    setCart((c) =>
      nextQty <= 0
        ? c.filter((l) => l.id !== id)
        : c.map((l) => (l.id === id ? { ...l, qty: nextQty } : l)),
    );
  };
  const openQuote = (opts = {}) => setQuote(opts);

  const payments = data?.payments || [];
  const ctx = { shop, products, categories, brands, money, addToCart, openQuote, payments, me };

  return (
    <div className="st">
      <a className="st-skip" href="#main">
        Skip to content
      </a>
      <Header
        categories={categories}
        count={count}
        route={route}
        me={me}
        onCart={() => setCartOpen(true)}
        onQuote={() => openQuote()}
      />

      <main id="main" className="st-main">
        {!online && (
          <div className="st-wrap">
            <div className="st-notice" role="status">
              <span>
                You're offline. You can look at products you have already seen; prices and stock may
                have changed, and ordering needs an internet connection.
              </span>
            </div>
          </div>
        )}
        {cartNote && (
          <div className="st-wrap">
            <div className="st-notice" role="status">
              <span>{cartNote}</span>
              <button className="st-icon sm" onClick={() => setCartNote('')} aria-label="Dismiss">
                <X />
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="st-wrap">
            <div className="st-state">{error}</div>
          </div>
        )}
        {!data && !error && (
          <div className="st-wrap">
            <div className="st-state">Loading the store…</div>
          </div>
        )}
        {data && route.page === 'home' && <Home {...ctx} />}
        {data && route.page === 'catalog' && <Catalog {...ctx} qs={route.qs} />}
        {data && route.page === 'product' && <ProductPage {...ctx} id={route.id} />}
        {data && route.page === 'checkout' && (
          <Checkout {...ctx} lines={lines} setQty={setQty} onPlaced={() => setCart([])} />
        )}
        {data && route.page === 'order' && <OrderPage {...ctx} no={route.no} token={route.token} />}
        {data && route.page === 'signin' && (
          <SignInPage me={me} next={route.next} onSignedIn={setMe} codeChannel={codeChannel} />
        )}
        {data && route.page === 'account' && (
          <AccountPage
            {...ctx}
            section={route.section}
            no={route.no}
            setMe={setMe}
            reloadMe={loadMe}
          />
        )}
        {data && route.page === 'info' && <InfoPage {...ctx} pages={data.pages} page={route.key} />}
        {data && route.page === 'notfound' && (
          <div className="st-wrap">
            <div className="st-state">
              <h1>Page not found</h1>
              <p>The page you are looking for doesn't exist.</p>
              <Link to="/" className="st-btn primary">
                Go to the store
              </Link>
            </div>
          </div>
        )}
      </main>

      <Footer shop={shop} categories={categories} onQuote={() => openQuote()} />
      <AddToHomeBar />
      {data && shop?.assistant && route.page !== 'checkout' && (
        <StoreAssistant
          shop={shop}
          products={products}
          money={money}
          addToCart={addToCart}
          route={route}
        />
      )}

      {toast && (
        <div className="st-toast" role="status" key={toast.n}>
          <span className="st-toast-ico">
            <Check />
          </span>
          <span className="st-toast-text">
            <b>Added to cart</b>
            <small>{toast.p.name}</small>
          </span>
          <button
            className="st-toast-btn"
            onClick={() => {
              setToast(null);
              setCartOpen(true);
            }}
          >
            View cart
          </button>
        </div>
      )}
      {cartOpen && (
        <CartDrawer
          lines={lines}
          money={money}
          setQty={setQty}
          payments={payments}
          note={cartNote}
          onClear={() => setCart([])}
          onClose={() => setCartOpen(false)}
        />
      )}
      {quote && (
        <QuoteModal
          shop={shop}
          categories={categories}
          money={money}
          initial={quote}
          onClose={() => setQuote(null)}
        />
      )}
    </div>
  );
}

/* ---------------------------- header & footer ---------------------------- */

/** The Max Computer Ltd logo; `light` is the version for dark backgrounds (white instead of black). */
function Logo({ light }) {
  return (
    <Link to="/" className={`mx-logo ${light ? 'light' : ''}`} aria-label="Max Computer home">
      <img src={light ? '/logo-light.png' : '/logo.png'} alt="Max Computer Ltd" />
    </Link>
  );
}

function Header({ categories, count, route, me, onCart, onQuote }) {
  const qs = route.page === 'catalog' ? route.qs : null;
  const [q, setQ] = useState(qs?.get('q') || '');
  useEffect(() => {
    setQ(qs?.get('q') || '');
  }, [qs]);
  const submit = (e) => {
    e.preventDefault();
    navigate(catalogUrl({ q: q.trim(), cat: qs?.get('cat') || '' }));
  };
  const activeCat = qs?.get('cat') || '';
  const offers = qs?.get('sort') === 'offers';
  const allOn = route.page === 'catalog' && !activeCat && !offers;

  return (
    <header className="st-header mx-header">
      <div className="mx-announce">
        1-day delivery · 1-year warranty · Pay by Mobile Money, bank transfer or cash
      </div>

      <div className="mx-bar">
        <div className="st-wrap mx-bar-in">
          <Logo />
          <form className="mx-search" role="search" onSubmit={submit}>
            <label className="st-sr" htmlFor="st-q">
              Search products
            </label>
            <input
              id="st-q"
              type="search"
              placeholder="Search laptops, phones, accessories"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button type="submit">
              <Search className="mx-search-ico" />
              <span>Search</span>
            </button>
          </form>
          <div className="mx-actions">
            <Link
              to={me ? '/account' : '/signin'}
              className="mx-signin"
              aria-label={me ? `My account${me.unread ? `, ${me.unread} new notifications` : ''}` : 'Sign in'}
            >
              {me?.picture ? (
                <img className="st-avatar" src={me.picture} alt="" referrerPolicy="no-referrer" />
              ) : (
                <UserRound className="mx-signin-ico" />
              )}
              <span>{me ? `Hi, ${me.name.split(' ')[0]}` : 'Sign in'}</span>
              {me?.unread > 0 && <i>{me.unread}</i>}
            </Link>
            <button
              className="mx-cart"
              onClick={onCart}
              aria-label={`Cart, ${count} item${count === 1 ? '' : 's'}`}
            >
              <ShoppingCart />
              <span>Cart ({count})</span>
            </button>
          </div>
        </div>
      </div>

      <nav className="mx-nav" aria-label="Store">
        <div className="st-wrap mx-nav-in">
          <div className="mx-nav-links">
            <Link to="/products" className={allOn ? 'on' : ''}>
              All products
            </Link>
            {categories.slice(0, 5).map((c) => (
              <Link
                key={c.name}
                to={catalogUrl({ cat: c.name })}
                className={activeCat === c.name ? 'on' : ''}
              >
                {c.name}
              </Link>
            ))}
            <Link to={catalogUrl({ sort: 'offers' })} className={`offers${offers ? ' on' : ''}`}>
              Offers
            </Link>
          </div>
          <button className="mx-nav-quote" onClick={onQuote}>
            Request proforma
          </button>
        </div>
      </nav>
    </header>
  );
}

/* ------------------------------ add to home screen ------------------------------ */

/**
 * Adds the store to the phone's home screen: the browser's own install dialog when it is ready
 * (Android / Chrome / Edge), otherwise step-by-step help for that phone (iPhone has no dialog).
 * Returns [add(), helpWindow].
 */
function useAddToHome() {
  const { prompt, install } = useInstall();
  const [help, setHelp] = useState(false);
  const add = async () => {
    if (prompt) await install();
    else setHelp(true);
  };
  return [add, help && <HomeScreenHelp onClose={() => setHelp(false)} />];
}

function HomeScreenHelp({ onClose }) {
  const kind = homeScreenHelp();
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const desktop = kind === 'other';
  const steps = desktop
    ? [
        <>
          <b>Chrome or Edge:</b> click the install icon{' '}
          <MonitorDown aria-hidden="true" className="st-inline-ico" /> at the right end of the
          address bar, then <b>Install</b>. Or open the browser menu (⋮ or …) and choose{' '}
          <b>Install Max Computer</b> (in Edge: <b>Apps → Install this site as an app</b>; in Chrome:{' '}
          <b>Cast, save and share → Install page as app</b>).
        </>,
        <>
          <b>Safari on Mac:</b> menu <b>File → Add to Dock</b>.
        </>,
        <>
          <b>Firefox:</b> it can't install websites; press <b>Ctrl + D</b> (⌘ + D on Mac) to
          bookmark Max Computer instead, or open it in Chrome or Edge.
        </>,
        <>
          On your <b>phone</b>, open this site and tap <b>Get app</b> at the top.
        </>,
      ]
    : kind === 'ios'
      ? [
          <>
            Open this page in <b>Safari</b>.
          </>,
          <>
            Tap the <b>Share</b> button <Share aria-label="Share" className="st-inline-ico" /> at
            the bottom (or top) of the screen.
          </>,
          <>
            Scroll down and tap <b>Add to Home Screen</b>{' '}
            <SquarePlus aria-hidden="true" className="st-inline-ico" />.
          </>,
          <>
            Tap <b>Add</b>. Max Computer now opens from your home screen like an app.
          </>,
        ]
      : [
          <>
            Tap the browser menu <EllipsisVertical aria-label="menu" className="st-inline-ico" />{' '}
            (top right in Chrome).
          </>,
          <>
            Tap <b>Add to Home screen</b> or <b>Install app</b>.
          </>,
          <>
            Tap <b>Add</b> / <b>Install</b>. Max Computer now opens from your home screen like an app.
          </>,
        ];
  return (
    <div
      className="st-overlay center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="st-modal st-a2hs-modal"
        role="dialog"
        aria-modal="true"
        aria-label={desktop ? 'Install the app' : 'Add to Home Screen'}
      >
        <div className="st-sheet-head">
          <div>
            <h2>{desktop ? 'Install Max Computer on this computer' : 'Add Max Computer to your home screen'}</h2>
            <small>
              {desktop
                ? 'It opens in its own window, like an app.'
                : 'Open the store in one tap, like an app.'}
            </small>
          </div>
          <button className="st-icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="st-modal-body">
          <ol className="st-a2hs-steps">
            {steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <button className="st-btn primary wide" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

const A2HS_KEY = 'maxcomputer-a2hs-hidden-until';
/** Bar at the bottom of the screen on phones; closing it hides it for 14 days. */
function AddToHomeBar() {
  const [hidden, setHidden] = useState(() => {
    try {
      return Number(localStorage.getItem(A2HS_KEY) || 0) > Date.now();
    } catch {
      return false;
    }
  });
  const [add, help] = useAddToHome();
  if (hidden || isInstalled() || !isMobileDevice()) return help || null;
  const close = () => {
    setHidden(true);
    try {
      localStorage.setItem(A2HS_KEY, String(Date.now() + 14 * 86400000));
    } catch {}
  };
  return (
    <>
      <div className="st-a2hs" role="region" aria-label="Add to Home Screen">
        <img src="/icons/icon-192.png" alt="" width="40" height="40" />
        <span className="st-a2hs-text">
          <b>Add Max Computer to your home screen</b>
          <small>Shop in one tap, like an app</small>
        </span>
        <button className="st-btn primary sm" onClick={add}>
          <SquarePlus />
          Add
        </button>
        <button className="st-a2hs-close" onClick={close} aria-label="Hide for now">
          <X />
        </button>
      </div>
      {help}
    </>
  );
}

/** Footer button: "Add to Home Screen" on phones, "Install the app" when the browser offers it. */
function InstallApp() {
  const [add, help] = useAddToHome();
  if (isInstalled()) return null;
  return (
    <>
      <button onClick={add}>
        <Smartphone />
        {isMobileDevice() ? 'Add to Home Screen' : 'Install the app'}
      </button>
      {help}
    </>
  );
}

function Footer({ shop, categories, onQuote }) {
  const year = new Date().getFullYear();
  const wa = waLink(shop, `Hello ${shop.name || 'Max Computer'}, I have a question.`);
  const company = (shop.name || 'Max Computer Ltd').toUpperCase();
  const phones = String(shop.phone || '')
    .split(/\s*(?:\/|,|;)\s*/)
    .filter(Boolean);
  return (
    <footer className="mx-footer">
      <div className="st-wrap mx-footer-grid">
        <div className="mx-footer-about">
          <Logo light />
          <p>{company}</p>
          {shop.tin && <p>TIN {shop.tin}</p>}
          {shop.address && <p>{shop.address}</p>}
        </div>
        <div>
          <h3>Shop</h3>
          <Link to="/products">All products</Link>
          {categories.slice(0, 4).map((c) => (
            <Link key={c.name} to={catalogUrl({ cat: c.name })}>
              {c.name}
            </Link>
          ))}
        </div>
        <div>
          <h3>Help</h3>
          <Link to="/delivery">Delivery</Link>
          <Link to="/returns">Warranty</Link>
          <Link to="/faq">Payment methods</Link>
          <button onClick={onQuote}>Request proforma</button>
          <InstallApp />
        </div>
        <div>
          <h3>Contact</h3>
          {phones.map((ph) => (
            <a key={ph} href={telHref(ph)}>
              {ph}
            </a>
          ))}
          {shop.email && <a href={`mailto:${shop.email}`}>{shop.email}</a>}
          {wa && (
            <a href={wa} target="_blank" rel="noreferrer">
              WhatsApp us
            </a>
          )}
        </div>
      </div>
      <div className="mx-footer-base">
        <div className="st-wrap mx-footer-base-in">
          <span>
            © {year} {company} · Mobile Money · Bank transfer · Cash
          </span>
          <span className="mx-footer-legal">
            <span className="mx-powered">Powered by BizFlow</span>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}

/* --------------------------------- home --------------------------------- */

function Home({ shop, products, categories, brands = [], money, addToCart, openQuote }) {
  const [shown, setShown] = useState(12);
  if (products.length === 0) {
    return (
      <div className="st-wrap">
        <div className="st-state">
          <h1>Our online store is opening soon</h1>
          <p>Products will appear here as soon as we list them.</p>
          <button className="st-btn primary" onClick={() => openQuote()}>
            Ask for a product
          </button>
        </div>
      </div>
    );
  }
  const ready = products.filter((p) => p.status !== 'out');
  // featured products (chosen in Storefront admin) first, then best sellers
  const featured = [...(ready.length ? ready : products)].sort(
    (a, b) => b.featured - a.featured || b.sold - a.sold || b.price - a.price,
  );
  const hero = featured[0];
  const picks = featured.slice(0, 4);
  const pickIds = new Set(picks.map((p) => p.id));
  const more = products.filter((p) => !pickIds.has(p.id));
  const company = shop.name || 'Max Computer Ltd';

  return (
    <>
      <section className="mx-hero">
        <div className="st-wrap mx-hero-in">
          <div className="mx-hero-text">
            <span className="mx-tag">New arrivals</span>
            <h1>Computers, phones and accessories you can trust</h1>
            <p>Genuine products, 1-day delivery and a 1-year warranty from {company}.</p>
            <div className="mx-hero-cta">
              <Link to="/products" className="st-btn primary lg">
                Shop now
              </Link>
              <button className="st-btn ghost lg" onClick={() => openQuote()}>
                Request a proforma
              </button>
            </div>
          </div>
          {hero && (
            <div className="mx-hero-card">
              <Link to={`/product/${hero.id}`} className="mx-hero-img" tabIndex={-1} aria-hidden="true">
                <ProductImage p={hero} size={110} />
              </Link>
              <Link to={`/product/${hero.id}`} className="mx-hero-name">
                {hero.name}
              </Link>
              <StockLine p={hero} />
              <div className="mx-hero-buy">
                <b>{money(hero.price)}</b>
                <button className="st-btn primary" onClick={() => addToCart(hero)}>
                  Add to cart
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="st-wrap mx-trust" aria-label="Why shop with us">
        <div>
          <Truck />
          <span>
            <b>1-day delivery</b>
            <small>Fast, reliable delivery</small>
          </span>
        </div>
        <div>
          <ShieldCheck />
          <span>
            <b>1-year warranty</b>
            <small>Peace of mind</small>
          </span>
        </div>
        <div>
          <CreditCard />
          <span>
            <b>Easy payment</b>
            <small>Mobile Money, bank, cash</small>
          </span>
        </div>
        <div>
          <Headphones />
          <span>
            <b>Friendly support</b>
            <small>Call or WhatsApp us</small>
          </span>
        </div>
      </section>

      {categories.length > 0 && (
        <section className="st-wrap st-section">
          <SectionHead title="Shop by category" link={{ to: '/products', label: 'View all' }} />
          <div className="mx-cats">
            {categories.slice(0, 10).map((c) => (
              <Link key={c.name} to={catalogUrl({ cat: c.name })} className="mx-cat">
                <span className="mx-cat-img">
                  {c.image ? <img src={c.image} alt="" loading="lazy" /> : <CatIcon c={c} />}
                </span>
                <b>{c.name}</b>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="st-wrap st-section">
        <SectionHead
          title="Featured products"
          link={{ to: catalogUrl({ sort: 'offers' }), label: 'View all' }}
        />
        <div className="st-grid four">
          {picks.map((p) => (
            <ProductCard key={p.id} p={p} money={money} onAdd={addToCart} />
          ))}
        </div>
      </section>

      {brands.length > 0 && (
        <section className="st-wrap st-section">
          <SectionHead
            title="Shop by brand"
            sub="Genuine products from the brands you trust"
            link={{ to: '/products', label: 'All products' }}
          />
          <div className="st-brands">
            {brands.slice(0, 12).map((b) => (
              <Link
                key={b.name}
                to={catalogUrl({ brand: b.name })}
                className="st-brand"
                title={`${b.name} products`}
              >
                <span className="st-brand-logo">
                  {b.logo ? <img src={b.logo} alt={b.name} loading="lazy" /> : <b>{b.name}</b>}
                </span>
                <small>
                  {b.count} item{b.count === 1 ? '' : 's'}
                </small>
              </Link>
            ))}
          </div>
        </section>
      )}

      {more.length > 0 && (
        <section className="st-wrap st-section">
          <SectionHead title="More products" link={{ to: '/products', label: 'View all' }} />
          <div className="st-grid four">
            {more.slice(0, shown).map((p) => (
              <ProductCard key={p.id} p={p} money={money} onAdd={addToCart} />
            ))}
          </div>
          {shown < more.length && (
            <div className="st-loadmore">
              <button className="st-btn outline lg" onClick={() => setShown((n) => n + 12)}>
                Show more products
              </button>
            </div>
          )}
        </section>
      )}

      <section className="st-wrap st-section">
        <div className="mx-proforma">
          <div>
            <h2>Buying for your office or business?</h2>
            <p>Get a proforma invoice for any order, ready the same day.</p>
          </div>
          <button className="st-btn dark lg" onClick={() => openQuote()}>
            Request a proforma
          </button>
        </div>
      </section>
    </>
  );
}

function SectionHead({ title, sub, link }) {
  return (
    <div className="st-sec-head">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {link && (
        <Link to={link.to} className="st-more">
          {link.label}
          <ArrowRight />
        </Link>
      )}
    </div>
  );
}

/* ---------------------------- product card ---------------------------- */

function ProductImage({ p, size = 64 }) {
  if (p.image) return <img src={p.image} alt={p.name} loading="lazy" />;
  const Icon = iconFor(p.category);
  return (
    <Icon
      className="st-ph"
      size={size}
      strokeWidth={1.2}
      role="img"
      aria-label={`${p.name}, no photo yet`}
    />
  );
}

function StockLine({ p }) {
  if (p.status === 'out')
    return <span className="st-stock out">Out of stock · can still be ordered</span>;
  if (p.status === 'low') return <span className="st-stock low">Only a few left</span>;
  return <span className="st-stock ok">In stock</span>;
}

/** Small yellow tags: Best seller, New, Refurbished / Used. */
function Tags({ p }) {
  const tags = [
    p.best && 'Best seller',
    p.is_new && 'New',
    p.condition !== 'new' && CONDITION[p.condition],
  ].filter(Boolean);
  if (!tags.length) return null;
  return (
    <span className="mx-tags">
      {tags.map((t) => (
        <span key={t} className="mx-tag">
          {t}
        </span>
      ))}
    </span>
  );
}

function ProductCard({ p, money, onAdd, list }) {
  const href = `/product/${p.id}`;
  return (
    <article className={`st-card mx-card ${list ? 'list' : ''}`}>
      <Link to={href} className="st-card-img" tabIndex={-1} aria-hidden="true">
        <ProductImage p={p} />
      </Link>
      <div className="st-card-body">
        <Tags p={p} />
        <Link to={href} className="st-card-name">
          {p.name}
        </Link>
        <StockLine p={p} />
        <b className="st-price">{money(p.price)}</b>
        <button className="st-btn primary wide mx-add" onClick={() => onAdd(p)}>
          Add to cart
          <span className="st-sr"> — {p.name}</span>
        </button>
      </div>
    </article>
  );
}

/* -------------------------------- catalog -------------------------------- */

const SORTS = [
  ['new', 'Newest'],
  ['top', 'Best selling'],
  ['low', 'Price: low to high'],
  ['high', 'Price: high to low'],
  ['name', 'Name A–Z'],
  ['offers', 'Offers'],
];

function Catalog({
  products,
  categories,
  brands: brandInfo = [],
  money,
  addToCart,
  openQuote,
  qs,
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('st-view') || 'grid';
    } catch {
      return 'grid';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('st-view', view);
    } catch {}
  }, [view]);

  const f = {
    q: qs.get('q') || '',
    cat: qs.get('cat') || '',
    brand: (qs.get('brand') || '').split(',').filter(Boolean),
    cond: qs.get('cond') || '',
    stock: qs.get('stock') === '1',
    min: qs.get('min') || '',
    max: qs.get('max') || '',
    sort: qs.get('sort') || 'new',
  };
  const update = (patch) => {
    const next = { ...f, ...patch };
    replaceUrl(
      catalogUrl({
        q: next.q,
        cat: next.cat,
        brand: next.brand.join(','),
        cond: next.cond,
        stock: next.stock ? '1' : '',
        min: next.min,
        max: next.max,
        sort: next.sort === 'new' ? '' : next.sort,
      }),
    );
  };

  const base = products.filter((p) => !f.cat || p.category === f.cat);
  const brands = [...new Set(base.map((p) => p.brand).filter(Boolean))].sort();
  const logoOf = (b) => brandInfo.find((x) => x.name === b)?.logo;
  const conds = [...new Set(products.map((p) => p.condition))];
  const ql = f.q.toLowerCase();
  let shown = base.filter(
    (p) =>
      (!ql ||
        [
          p.name,
          p.brand,
          p.model,
          p.category,
          p.specs,
          p.ram,
          p.storage,
          p.color,
          p.cpu,
          p.screen,
          p.description,
        ].some((x) => (x || '').toLowerCase().includes(ql))) &&
      (!f.brand.length || f.brand.includes(p.brand)) &&
      (!f.cond || p.condition === f.cond) &&
      (!f.stock || p.status !== 'out') &&
      (!f.min || p.price >= Number(f.min)) &&
      (!f.max || p.price <= Number(f.max)),
  );
  if (f.sort === 'low') shown = [...shown].sort((a, b) => a.price - b.price);
  if (f.sort === 'high') shown = [...shown].sort((a, b) => b.price - a.price);
  if (f.sort === 'name') shown = [...shown].sort((a, b) => a.name.localeCompare(b.name));
  if (f.sort === 'top') shown = [...shown].sort((a, b) => b.sold - a.sold);
  if (f.sort === 'offers')
    shown = [...shown].sort((a, b) => b.featured - a.featured || b.sold - a.sold);
  const active =
    [f.cat, f.q, f.cond, f.stock, f.min, f.max].filter(Boolean).length + f.brand.length;
  const clear = () => replaceUrl('/products');
  const title = f.q
    ? `Results for “${f.q}”`
    : f.cat || (f.stock ? 'Ready to ship' : f.sort === 'top' ? 'Top ranking' : f.sort === 'offers' ? 'Offers' : 'All products');

  const filters = (
    <div className="st-filters-in">
      <fieldset>
        <legend>Category</legend>
        <label className="st-opt">
          <input
            type="radio"
            name="cat"
            checked={!f.cat}
            onChange={() => update({ cat: '', brand: [] })}
          />
          All<small>{products.length}</small>
        </label>
        {categories.map((c) => (
          <label key={c.name} className="st-opt">
            <input
              type="radio"
              name="cat"
              checked={f.cat === c.name}
              onChange={() => update({ cat: c.name, brand: [] })}
            />
            {c.name}
            <small>{c.count}</small>
          </label>
        ))}
      </fieldset>
      {brands.length > 0 && (
        <fieldset>
          <legend>Brand</legend>
          {brands.map((b) => (
            <label key={b} className="st-opt">
              <input
                type="checkbox"
                checked={f.brand.includes(b)}
                onChange={() =>
                  update({
                    brand: f.brand.includes(b) ? f.brand.filter((x) => x !== b) : [...f.brand, b],
                  })
                }
              />
              {logoOf(b) && <img className="st-opt-logo" src={logoOf(b)} alt="" />}
              {b}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Price</legend>
        <div className="st-price-range">
          <label>
            <span className="st-sr">Minimum price</span>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              placeholder="Min"
              value={f.min}
              onChange={(e) => update({ min: e.target.value })}
            />
          </label>
          <span aria-hidden="true">–</span>
          <label>
            <span className="st-sr">Maximum price</span>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              placeholder="Max"
              value={f.max}
              onChange={(e) => update({ max: e.target.value })}
            />
          </label>
        </div>
      </fieldset>
      {conds.length > 1 && (
        <fieldset>
          <legend>Condition</legend>
          <label className="st-opt">
            <input
              type="radio"
              name="cond"
              checked={!f.cond}
              onChange={() => update({ cond: '' })}
            />
            Any
          </label>
          {conds.map((c) => (
            <label key={c} className="st-opt">
              <input
                type="radio"
                name="cond"
                checked={f.cond === c}
                onChange={() => update({ cond: c })}
              />
              {CONDITION[c] || c}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Availability</legend>
        <label className="st-opt">
          <input type="checkbox" checked={f.stock} onChange={() => update({ stock: !f.stock })} />
          Ready to ship only
        </label>
      </fieldset>
      {active > 0 && (
        <button className="st-btn outline wide" onClick={clear}>
          Clear all filters
        </button>
      )}
      <div className="st-filter-quote">
        <b>Can't find it?</b>
        <small>Tell us what you need and we'll source it for you.</small>
        <button className="st-btn primary wide" onClick={() => openQuote({ text: f.q })}>
          <FileText />
          Request a proforma
        </button>
      </div>
    </div>
  );

  return (
    <div className="st-wrap st-catalog">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <ChevronRight aria-hidden="true" />
        {f.cat ? (
          <>
            <Link to="/products">Products</Link>
            <ChevronRight aria-hidden="true" />
            <span>{f.cat}</span>
          </>
        ) : (
          <span>Products</span>
        )}
      </nav>
      <div className="st-cat-head">
        <h1>{title}</h1>
        <p>
          {shown.length} product{shown.length === 1 ? '' : 's'}
        </p>
      </div>

      <div className="st-catalog-body">
        <aside className="st-filters" aria-label="Filters">
          {filters}
        </aside>

        <div className="st-results">
          <div className="st-toolbar">
            <button className="st-btn outline st-filter-btn" onClick={() => setFiltersOpen(true)}>
              <SlidersHorizontal />
              Filters{active > 0 && <i>{active}</i>}
            </button>
            {active > 0 && (
              <div className="st-active">
                {f.q && (
                  <button onClick={() => update({ q: '' })}>
                    “{f.q}”<X />
                  </button>
                )}
                {f.brand.map((b) => (
                  <button key={b} onClick={() => update({ brand: f.brand.filter((x) => x !== b) })}>
                    {b}
                    <X />
                  </button>
                ))}
                {f.cond && (
                  <button onClick={() => update({ cond: '' })}>
                    {CONDITION[f.cond]}
                    <X />
                  </button>
                )}
                {f.stock && (
                  <button onClick={() => update({ stock: false })}>
                    Ready to ship
                    <X />
                  </button>
                )}
                {(f.min || f.max) && (
                  <button onClick={() => update({ min: '', max: '' })}>
                    {f.min || 0} – {f.max || 'any'}
                    <X />
                  </button>
                )}
              </div>
            )}
            <span className="st-toolbar-end">
              <label className="st-sort">
                <span>Sort by</span>
                <select value={f.sort} onChange={(e) => update({ sort: e.target.value })}>
                  {SORTS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <span className="st-view" role="group" aria-label="Layout">
                <button
                  aria-pressed={view === 'grid'}
                  className={view === 'grid' ? 'on' : ''}
                  onClick={() => setView('grid')}
                  aria-label="Grid view"
                >
                  <LayoutGrid />
                </button>
                <button
                  aria-pressed={view === 'list'}
                  className={view === 'list' ? 'on' : ''}
                  onClick={() => setView('list')}
                  aria-label="List view"
                >
                  <List />
                </button>
              </span>
            </span>
          </div>

          {shown.length === 0 ? (
            <div className="st-state">
              <h2>No products match</h2>
              <p>Try removing a filter, or ask us and we'll find it for you.</p>
              <div className="st-state-actions">
                {active > 0 && (
                  <button className="st-btn outline" onClick={clear}>
                    Clear filters
                  </button>
                )}
                <button className="st-btn primary" onClick={() => openQuote({ text: f.q })}>
                  <FileText />
                  Request a proforma
                </button>
              </div>
            </div>
          ) : (
            <div className={view === 'list' ? 'st-listing' : 'st-grid four'}>
              {shown.map((p) => (
                <ProductCard
                  key={p.id}
                  p={p}
                  money={money}
                  onAdd={addToCart}
                  list={view === 'list'}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {filtersOpen && (
        <div
          className="st-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && setFiltersOpen(false)}
        >
          <div className="st-sheet left" role="dialog" aria-modal="true" aria-label="Filters">
            <div className="st-sheet-head">
              <h2>Filters</h2>
              <button
                className="st-icon"
                onClick={() => setFiltersOpen(false)}
                aria-label="Close filters"
              >
                <X />
              </button>
            </div>
            <div className="st-sheet-body">{filters}</div>
            <div className="st-sheet-foot">
              <button className="st-btn primary wide" onClick={() => setFiltersOpen(false)}>
                Show {shown.length} product{shown.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ product page ------------------------------ */

function ProductPage({ id, shop, products, money, addToCart, openQuote }) {
  const p = products.find((x) => x.id === id);
  const [qty, setQty] = useState(1);
  const [tab, setTab] = useState('desc');
  useEffect(() => {
    setQty(1);
    setTab('desc');
  }, [id]);

  if (!p) {
    return (
      <div className="st-wrap">
        <div className="st-state">
          <h1>This product is no longer available</h1>
          <p>It may have sold out or been removed from the store.</p>
          <Link to="/products" className="st-btn primary">
            Browse products
          </Link>
        </div>
      </div>
    );
  }
  const max = Number.MAX_SAFE_INTEGER;
  const rows = [
    ...DEVICE_SPECS.filter(([k]) => p[k]).map(([k, label]) => [label, p[k]]),
    ...specRows(p),
  ];
  const related = products.filter((x) => x.id !== p.id && x.category === p.category).slice(0, 5);
  const buy = waLink(
    shop,
    `Hello ${shop.name || ''}, I would like to buy:\n• ${qty} × ${p.name} — ${money(p.price * qty)}\nIs it available?`,
  );
  const hasDesc = Boolean(p.description);
  const curTab = hasDesc ? tab : 'specs';

  return (
    <div className="st-wrap st-pdp">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <ChevronRight aria-hidden="true" />
        <Link to={catalogUrl({ cat: p.category })}>{p.category}</Link>
        <ChevronRight aria-hidden="true" />
        <span>{p.name}</span>
      </nav>

      <div className="st-pdp-top">
        <div className="st-gallery mx-gallery">
          <ProductImage p={p} size={180} />
        </div>

        <div className="st-buybox mx-buybox">
          <Tags p={p} />
          <h1>{p.name}</h1>
          <p className="st-model">
            {[
              p.brand,
              p.model && `Model ${p.model}`,
              p.sku && `SKU ${p.sku}`,
              p.sold > 0 && `${p.sold} sold recently`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="mx-buy-price">
            <b>{money(p.price)}</b>
            <StockLine p={p} />
          </div>
          {specChips(p).length > 0 && (
            <ul className="mx-features">
              {specChips(p).map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}

          <div className="mx-buy-row">
            <div className="st-qty mx-qty" aria-label="Quantity">
              <button
                onClick={() => setQty((n) => Math.max(1, n - 1))}
                aria-label="Decrease quantity"
                disabled={qty <= 1}
              >
                <Minus />
              </button>
              <input
                type="number"
                min="1"
                max={max}
                step="1"
                value={qty}
                aria-label="Order quantity"
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (Number.isSafeInteger(next) && next > 0) setQty(next);
                }}
              />
              <button
                onClick={() => setQty((n) => Math.min(max, n + 1))}
                aria-label="Increase quantity"
                disabled={qty >= max}
              >
                <Plus />
              </button>
            </div>
            <button className="st-btn primary lg grow" onClick={() => addToCart(p, qty)}>
              Add to cart
            </button>
          </div>
          <button
            className="st-btn dark lg wide"
            onClick={() => {
              addToCart(p, qty);
              navigate('/checkout');
            }}
          >
            Buy now
          </button>
          <button
            className="st-btn outline lg wide mx-outline"
            onClick={() => openQuote({ product: p, qty })}
          >
            Request a proforma
          </button>

          <div className="mx-assure">
            <p>
              <b>1-day delivery</b> to your door
            </p>
            <p>
              <b>
                {p.warranty_months > 0
                  ? p.warranty_months % 12 === 0
                    ? `${p.warranty_months / 12}-year warranty`
                    : `${p.warranty_months}-month warranty`
                  : '1-year warranty'}
              </b>{' '}
              (does not cover damage)
            </p>
            <p>
              <b>Pay by</b> Mobile Money, bank transfer or cash
            </p>
            {shop.tradeins && (
              <p>
                <b>Trade-in accepted:</b> bring your old device to lower the price
              </p>
            )}
            {buy && (
              <p>
                <b>Questions?</b>{' '}
                <a href={buy} target="_blank" rel="noreferrer">
                  Ask us on WhatsApp
                </a>
              </p>
            )}
          </div>
        </div>
      </div>

      {(hasDesc || rows.length > 0) && (
        <section className="st-details">
          <div className="st-tabs" role="tablist">
            {hasDesc && (
              <button
                role="tab"
                aria-selected={curTab === 'desc'}
                className={curTab === 'desc' ? 'on' : ''}
                onClick={() => setTab('desc')}
              >
                Description
              </button>
            )}
            {rows.length > 0 && (
              <button
                role="tab"
                aria-selected={curTab === 'specs'}
                className={curTab === 'specs' ? 'on' : ''}
                onClick={() => setTab('specs')}
              >
                Specifications
              </button>
            )}
          </div>
          <div className="st-tab-body" role="tabpanel">
            {curTab === 'desc' && <p className="st-desc">{p.description}</p>}
            {curTab === 'specs' && (
              <>
                {rows.some(([k]) => !k) && (
                  <ul className="st-speclist">
                    {rows
                      .filter(([k]) => !k)
                      .map(([, v], i) => (
                        <li key={i}>
                          <Check />
                          {v}
                        </li>
                      ))}
                  </ul>
                )}
                <dl className="st-specs">
                  {rows
                    .filter(([k]) => k)
                    .map(([k, v], i) => (
                      <div key={i}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  {p.brand && (
                    <div>
                      <dt>Brand</dt>
                      <dd>
                        <Link to={catalogUrl({ brand: p.brand })}>{p.brand}</Link>
                      </dd>
                    </div>
                  )}
                  {p.model && (
                    <div>
                      <dt>Model</dt>
                      <dd>{p.model}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Condition</dt>
                    <dd>{CONDITION[p.condition]}</dd>
                  </div>
                  {p.warranty_months > 0 && (
                    <div>
                      <dt>Warranty</dt>
                      <dd>{p.warranty_months} months</dd>
                    </div>
                  )}
                </dl>
              </>
            )}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section className="st-section">
          <SectionHead
            title="Similar products"
            link={{
              to: catalogUrl({ cat: p.category }),
              label: `More ${p.category.toLowerCase()}`,
            }}
          />
          <div className="st-grid four">
            {related.slice(0, 4).map((x) => (
              <ProductCard key={x.id} p={x} money={money} onAdd={addToCart} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ----------------------------- request a quote ----------------------------- */

function QuoteForm({ shop, categories, initial = {}, compact, onSent }) {
  const [f, setF] = useState({
    product: initial.product ? initial.product.name : initial.text || '',
    category: initial.product?.category || '',
    qty: initial.qty || 1,
    budget: '',
    name: '',
    contact: '',
    details: '',
  });
  const [sent, setSent] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const digits = SHOP_WHATSAPP;
  const message = [
    `Hello ${shop.name || 'Max Computer'}, I would like a proforma invoice:`,
    `• Product: ${f.product.trim() || '(see details)'}`,
    f.category && `• Category: ${f.category}`,
    `• Quantity: ${f.qty}`,
    f.budget && `• Target price per unit: ${f.budget}`,
    f.details.trim() && `• Details: ${f.details.trim()}`,
    '',
    f.name.trim() && `Name / company: ${f.name.trim()}`,
    f.contact.trim() && `Contact: ${f.contact.trim()}`,
  ]
    .filter((x) => typeof x === 'string')
    .join('\n');

  const submit = (e) => {
    e.preventDefault();
    if (!digits) return;
    window.open(
      `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
      '_blank',
      'noopener',
    );
    setSent(true);
    onSent?.();
  };

  if (!digits) {
    return (
      <div className="st-quote-off">
        <b>Call us for a proforma</b>
        {shop.phone ? (
          <a className="st-btn primary wide" href={telHref(shop.phone)}>
            <Phone />
            {shop.phone}
          </a>
        ) : (
          <p>Visit our shop and our team will prepare a proforma for you.</p>
        )}
      </div>
    );
  }

  return (
    <form className={`st-quote ${compact ? 'compact' : ''}`} onSubmit={submit}>
      <label className="st-field">
        What do you need?
        <input
          required
          value={f.product}
          onChange={set('product')}
          placeholder="e.g. HP laptop, Core i5, 8GB RAM"
        />
      </label>
      <div className="st-field-row">
        {!compact && (
          <label className="st-field">
            Category
            <select value={f.category} onChange={set('category')}>
              <option value="">Any</option>
              {categories.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="st-field">
          Quantity
          <input type="number" min="1" required value={f.qty} onChange={set('qty')} />
        </label>
        <label className="st-field">
          Target price per unit
          <input
            inputMode="numeric"
            value={f.budget}
            onChange={set('budget')}
            placeholder="Optional"
          />
        </label>
      </div>
      {!compact && (
        <label className="st-field">
          More details
          <textarea
            rows={3}
            value={f.details}
            onChange={set('details')}
            placeholder="Specs, colours, delivery date…"
          />
        </label>
      )}
      <div className="st-field-row">
        <label className="st-field">
          Your name or company
          <input value={f.name} onChange={set('name')} autoComplete="organization" />
        </label>
        <label className="st-field">
          Phone or email
          <input value={f.contact} onChange={set('contact')} autoComplete="tel" />
        </label>
      </div>
      <button className="st-btn primary lg wide">
        <Send />
        Send request on WhatsApp
      </button>
      {sent && (
        <p className="st-note ok">
          <Check />
          WhatsApp opened with your request. Press send there and we'll reply with a proforma.
        </p>
      )}
    </form>
  );
}

function QuoteModal({ shop, categories, initial, onClose }) {
  const ref = useRef();
  useEffect(() => {
    ref.current?.querySelector('input')?.focus();
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div
      className="st-overlay center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="st-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Request a proforma"
        ref={ref}
      >
        <div className="st-sheet-head">
          <div>
            <h2>Request a proforma</h2>
            <small>We reply with prices and availability on WhatsApp.</small>
          </div>
          <button className="st-icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="st-modal-body">
          <QuoteForm shop={shop} categories={categories} initial={initial} />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ payment badges ------------------------------ */

function PayBadges({ payments, size }) {
  return (
    <span className={`st-paybadges ${size || ''}`}>
      {payments.map((p) =>
        p.id === 'card' ? (
          <span key="card" className="st-cardbrands">
            <span className="pb visa">VISA</span>
            <span className="pb mc">
              <i />
              <i />
              Mastercard
            </span>
          </span>
        ) : (
          <span key={p.id} className={`pb ${p.id}`}>
            {p.id === 'mtn' ? 'MTN MoMo' : 'Airtel Money'}
          </span>
        ),
      )}
    </span>
  );
}

/* --------------------------------- cart --------------------------------- */

function CartDrawer({ lines, money, setQty, payments, note, onClear, onClose }) {
  const closeRef = useRef();
  useEffect(() => {
    closeRef.current?.focus();
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  const total = lines.reduce((t, l) => t + l.qty * l.p.price, 0);

  return (
    <div className="st-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="st-sheet" role="dialog" aria-modal="true" aria-label="Your cart">
        <div className="st-sheet-head">
          <h2>
            Your cart <span>{lines.reduce((t, l) => t + l.qty, 0)}</span>
          </h2>
          <button ref={closeRef} className="st-icon" onClick={onClose} aria-label="Close cart">
            <X />
          </button>
        </div>
        {lines.length === 0 ? (
          <div className="st-sheet-body st-cart-empty">
            <ShoppingCart />
            <b>Your cart is empty</b>
            <p>Browse the store and add the products you like.</p>
            <Link to="/products" className="st-btn primary" onNavigate={onClose}>
              Start shopping
            </Link>
          </div>
        ) : (
          <>
            <div className="st-sheet-body">
              {note && (
                <div className="st-notice" role="status">
                  <span>{note}</span>
                </div>
              )}
              <CartLines lines={lines} money={money} setQty={setQty} onNavigate={onClose} />
            </div>
            <div className="st-sheet-foot">
              <div className="st-total">
                <span>Subtotal</span>
                <b>{money(total)}</b>
              </div>
              <Link to="/checkout" className="st-btn primary lg wide" onNavigate={onClose}>
                Proceed to checkout
                <ArrowRight />
              </Link>
              {payments.length > 0 && (
                <div className="st-sheet-pay">
                  <small>Pay with</small>
                  <PayBadges payments={payments} />
                </div>
              )}
              <button className="st-textbtn" onClick={onClear}>
                Empty cart
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function CartLines({ lines, money, setQty, onNavigate, readOnly }) {
  return (
    <ul className="st-lines">
      {lines.map((l) => (
        <li key={l.id}>
          <Link
            to={`/product/${l.id}`}
            className="st-line-img"
            onNavigate={onNavigate}
            tabIndex={-1}
          >
            <ProductImage p={l.p} size={28} />
          </Link>
          <div className="st-line-info">
            <Link to={`/product/${l.id}`} onNavigate={onNavigate}>
              {l.p.name}
            </Link>
            <small>
              {money(l.p.price)} each{readOnly ? ` · Qty ${l.qty}` : ''}
            </small>
            {!readOnly && (
              <div className="st-qty sm">
                <button onClick={() => setQty(l.id, l.qty - 1)} aria-label={`Decrease ${l.p.name}`}>
                  <Minus />
                </button>
                <input
                  type="number"
                  min="1"
                  max={Number.MAX_SAFE_INTEGER}
                  step="1"
                  value={l.qty}
                  aria-label={`Quantity of ${l.p.name}`}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isSafeInteger(next) && next > 0) setQty(l.id, next);
                  }}
                />
                <button
                  onClick={() => setQty(l.id, Math.min(Number.MAX_SAFE_INTEGER, l.qty + 1))}
                  aria-label={`Increase ${l.p.name}`}
                  disabled={l.qty >= Number.MAX_SAFE_INTEGER}
                >
                  <Plus />
                </button>
              </div>
            )}
          </div>
          <div className="st-line-end">
            <b>{money(l.qty * l.p.price)}</b>
            {!readOnly && (
              <button
                className="st-icon sm"
                onClick={() => setQty(l.id, 0)}
                aria-label={`Remove ${l.p.name}`}
              >
                <Trash2 />
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------- checkout -------------------------------- */

const PAY_HELP = {
  mtn: 'Pay with your MTN Mobile Money wallet',
  airtel: 'Pay with your Airtel Money wallet',
  card: 'Visa or Mastercard debit / credit card',
};

function Checkout({ shop, payments, lines, setQty, money, onPlaced, me }) {
  const [f, setF] = useState(() => {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('maxcomputer-customer') || '{}');
    } catch {}
    return {
      name: saved.name || '',
      phone: saved.phone || '',
      email: saved.email || '',
      fulfilment: 'pickup',
      address: saved.address || '',
      note: '',
      payment_method: payments[0]?.id || '',
    };
  });
  // Signed in: fill in what we know (the customer can still change it for this order).
  useEffect(() => {
    if (!me) return;
    setF((s) => ({
      ...s,
      name: s.name || me.name || '',
      phone: s.phone || me.phone || '',
      email: me.email,
    }));
  }, [me]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const total = lines.reduce((t, l) => t + l.qty * l.p.price, 0);

  if (lines.length === 0) {
    return (
      <div className="st-wrap">
        <div className="st-state">
          <h1>Your cart is empty</h1>
          <p>Add some products before checking out.</p>
          <Link to="/products" className="st-btn primary">
            Browse products
          </Link>
        </div>
      </div>
    );
  }

  async function place(e) {
    e.preventDefault();
    setError('');
    if (!f.payment_method) return setError('Choose how you want to pay');
    setBusy(true);
    try {
      const r = await netFetch('/api/store/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, items: lines.map((l) => ({ id: l.id, qty: l.qty })) }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Could not place your order');
      try {
        localStorage.setItem(
          'maxcomputer-customer',
          JSON.stringify({ name: f.name, phone: f.phone, email: f.email, address: f.address }),
        );
      } catch {}
      rememberOrder({ no: data.order_no, t: data.token, total: data.total, at: data.created_at });
      onPlaced();
      navigate(`/order/${data.order_no}?t=${data.token}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="st-wrap st-checkout-page">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <ChevronRight aria-hidden="true" />
        <span>Checkout</span>
      </nav>
      <ol className="st-steps" aria-label="Checkout steps">
        <li className="done">
          <span>
            <Check />
          </span>
          Cart
        </li>
        <li className="on">
          <span>2</span>Details &amp; payment
        </li>
        <li>
          <span>3</span>Pay &amp; confirm
        </li>
      </ol>

      <form className="st-co" onSubmit={place}>
        <div className="st-co-main">
          {me ? (
            <div className="st-acct-strip">
              {me.picture ? (
                <img src={me.picture} alt="" referrerPolicy="no-referrer" />
              ) : (
                <UserRound />
              )}
              <span>
                Signed in as <b>{me.name}</b> ({me.email}). This order will be saved in your
                account.
              </span>
            </div>
          ) : (
            <div className="st-acct-strip guest">
              <UserRound />
              <span>
                <b>Checking out as a guest.</b> You'll get a private link to track and manage this
                order. Want all your orders in one place?
              </span>
              <Link to="/signin?next=/checkout" className="st-btn outline">
                Sign in or register
              </Link>
            </div>
          )}
          <section className="st-co-card">
            <h2>
              <span>1</span>Your details
            </h2>
            <div className="st-field-row">
              <label className="st-field">
                Full name *
                <input required value={f.name} onChange={set('name')} autoComplete="name" />
              </label>
              <label className="st-field">
                Phone number *
                <input
                  required
                  type="tel"
                  value={f.phone}
                  onChange={set('phone')}
                  autoComplete="tel"
                  placeholder="e.g. 0700 000 000"
                />
              </label>
            </div>
            <label className="st-field">
              {me ? 'Email (from your account)' : 'Email (optional, for order updates)'}
              <input
                type="email"
                value={f.email}
                onChange={set('email')}
                autoComplete="email"
                readOnly={Boolean(me)}
              />
            </label>
          </section>

          <section className="st-co-card">
            <h2>
              <span>2</span>How do you want to get it?
            </h2>
            <div className="st-method" role="radiogroup" aria-label="Delivery or pick up">
              <label className={f.fulfilment === 'pickup' ? 'on' : ''}>
                <input
                  type="radio"
                  name="fulfilment"
                  value="pickup"
                  checked={f.fulfilment === 'pickup'}
                  onChange={set('fulfilment')}
                />
                <Store />
                <span>
                  <b>Pick up in store</b>
                  <small>{shop.address || 'Collect from our shop'}</small>
                </span>
              </label>
              <label className={f.fulfilment === 'delivery' ? 'on' : ''}>
                <input
                  type="radio"
                  name="fulfilment"
                  value="delivery"
                  checked={f.fulfilment === 'delivery'}
                  onChange={set('fulfilment')}
                />
                <Truck />
                <span>
                  <b>Delivery</b>
                  <small>We'll confirm the delivery cost</small>
                </span>
              </label>
            </div>
            {f.fulfilment === 'delivery' && (
              <label className="st-field">
                Delivery address *
                <textarea
                  required
                  rows={2}
                  value={f.address}
                  onChange={set('address')}
                  autoComplete="street-address"
                />
              </label>
            )}
            <label className="st-field">
              Note for us (optional)
              <input
                value={f.note}
                onChange={set('note')}
                placeholder="Preferred colour, time to call…"
              />
            </label>
          </section>

          <section className="st-co-card">
            <h2>
              <span>3</span>Payment method
            </h2>
            <div className="st-paylist" role="radiogroup" aria-label="Payment method">
              {payments.map((p) => (
                <label key={p.id} className={`st-payopt ${f.payment_method === p.id ? 'on' : ''}`}>
                  <input
                    type="radio"
                    name="payment_method"
                    value={p.id}
                    checked={f.payment_method === p.id}
                    onChange={set('payment_method')}
                  />
                  <span className="st-radio" aria-hidden="true" />
                  <span className="st-payopt-text">
                    <b>{p.label}</b>
                    <small>{PAY_HELP[p.id]}</small>
                  </span>
                  <PayBadges payments={[p]} />
                </label>
              ))}
            </div>
            <p className="st-co-hint">
              <ShieldCheck />
              You'll see exactly how to pay on the next page. We confirm every payment before
              handing over your order.
            </p>
          </section>
        </div>

        <aside className="st-co-side">
          <div className="st-co-card sticky">
            <h2>Order summary</h2>
            <CartLines lines={lines} money={money} setQty={setQty} />
            <div className="st-sum">
              <span>Subtotal</span>
              <b>{money(total)}</b>
            </div>
            <div className="st-sum">
              <span>{f.fulfilment === 'delivery' ? 'Delivery' : 'Pick up'}</span>
              <span>{f.fulfilment === 'delivery' ? 'Confirmed by phone' : 'Free'}</span>
            </div>
            <div className="st-sum total">
              <span>Total</span>
              <b>{money(total)}</b>
            </div>
            {error && (
              <p className="st-error" role="alert">
                {error}
              </p>
            )}
            <button className="st-btn primary lg wide" disabled={busy}>
              {busy ? 'Placing order…' : <>Place order · {money(total)}</>}
            </button>
            <p className="st-note">
              By placing the order you agree that we contact you by phone or WhatsApp about it.
            </p>
          </div>
        </aside>
      </form>
    </div>
  );
}

/* ------------------------------ information pages ------------------------------ */

/** Plain text → blocks: "## " heading, "- " bullet list, blank line = new paragraph. */
function RichText({ text }) {
  const blocks = [];
  let list = null;
  let para = [];
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', v: para.join(' ') });
    para = [];
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('- ')) {
      flushPara();
      if (!list) blocks.push((list = { t: 'ul', v: [] }));
      list.v.push(line.slice(2));
      continue;
    }
    list = null;
    if (!line) flushPara();
    else if (line.startsWith('## ')) {
      flushPara();
      blocks.push({ t: 'h2', v: line.slice(3) });
    } else para.push(line);
  }
  flushPara();
  return blocks.map((b, i) =>
    b.t === 'h2' ? (
      <h2 key={i}>{b.v}</h2>
    ) : b.t === 'ul' ? (
      <ul key={i}>
        {b.v.map((x, j) => (
          <li key={j}>{x}</li>
        ))}
      </ul>
    ) : (
      <p key={i}>{b.v}</p>
    ),
  );
}

/** FAQ text: each "Q: …" line starts a question; the lines after it are the answer. */
const parseFaq = (text) => {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^Q:\s*(.+)$/i.exec(line.trim());
    if (m) out.push({ q: m[1], a: [] });
    else if (out.length) out[out.length - 1].a.push(line);
  }
  return out.map((x) => ({ q: x.q, a: x.a.join('\n').trim() }));
};

function InfoPage({ shop, pages, page, openQuote }) {
  const info = INFO_PAGES.find((p) => p.key === page);
  const text = pages?.[page] || '';
  const wa = waLink(shop, `Hello ${shop.name || ''}, I have a question.`);
  return (
    <div className="st-wrap">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <ChevronRight />
        <span>{info.title}</span>
      </nav>
      <div className="st-info">
        <article className="st-info-main">
          <h1>{info.title}</h1>
          {page === 'faq' ? (
            <div className="st-faq">
              {parseFaq(text).map((f, i) => (
                <details key={i} open={i === 0}>
                  <summary>{f.q}</summary>
                  <RichText text={f.a} />
                </details>
              ))}
            </div>
          ) : (
            <RichText text={text} />
          )}
          {page === 'contact' && (
            <ul className="st-contact">
              {String(shop.phone || '')
                .split(/\s*(?:\/|,|;|\bor\b)\s*/i)
                .filter(Boolean)
                .map((n) => (
                  <li key={n}>
                    <Phone />
                    <a href={telHref(n)}>{n}</a>
                  </li>
                ))}
              {wa && (
                <li>
                  <MessageCircle />
                  <a href={wa} target="_blank" rel="noreferrer">
                    WhatsApp us
                  </a>
                </li>
              )}
              {shop.email && (
                <li>
                  <Mail />
                  <a href={`mailto:${shop.email}`}>{shop.email}</a>
                </li>
              )}
              {shop.address && (
                <li>
                  <MapPin />
                  <span>{shop.address}</span>
                </li>
              )}
            </ul>
          )}
        </article>
        <aside className="st-info-side">
          <b>More help</b>
          {INFO_PAGES.filter((p) => p.key !== page).map((p) => (
            <Link key={p.key} to={p.path}>
              {p.link}
            </Link>
          ))}
          <button className="st-btn primary wide" onClick={() => openQuote()}>
            Request a proforma
          </button>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------ order confirmation ------------------------------ */

function OrderPage({ shop, money, no, token }) {
  const [o, setO] = useState(null);
  const [error, setError] = useState('');
  const [ref, setRef] = useState('');
  const [payer, setPayer] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    getJSON(`/store/orders/${no}?t=${encodeURIComponent(token)}`)
      .then(setO)
      .catch((e) => setError(e.message));
  }, [no, token]);

  if (error)
    return (
      <div className="st-wrap">
        <div className="st-state">
          <h1>Order not found</h1>
          <p>{error}</p>
          <Link to="/" className="st-btn primary">
            Back to the store
          </Link>
        </div>
      </div>
    );
  if (!o)
    return (
      <div className="st-wrap">
        <div className="st-state">Loading your order…</div>
      </div>
    );

  const momo = o.payment.id === 'mtn' || o.payment.id === 'airtel';
  const wa = waLink(
    shop,
    `Hello ${shop.name || ''}, I placed order ${o.order_no} (${money(o.total)}) and paid with ${o.payment.label}.${o.payment_ref ? ` Transaction ID: ${o.payment_ref}` : ''}`,
  );
  const statusText = {
    new: o.payment_ref ? 'Payment sent — waiting for confirmation' : 'Waiting for payment',
    paid: 'Payment confirmed',
    ready: o.fulfilment === 'delivery' ? 'On the way to you' : 'Ready for pickup',
    completed: 'Completed',
    cancelled: 'Cancelled',
  }[o.status];

  async function sendRef(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const r = await netFetch(`/api/store/orders/${no}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, ref, payer_phone: payer }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Could not send');
      setO(data);
      setMsg('Thank you! We will confirm your payment shortly.');
    } catch (err) {
      setMsg(err.message);
    }
    setBusy(false);
  }

  return (
    <div className="st-wrap st-order">
      <div className="st-order-hero">
        <span className="st-order-ico">
          <Check />
        </span>
        <div>
          <h1>
            {o.status === 'new'
              ? `Thank you, ${o.customer_name.split(' ')[0]}! Your order is placed.`
              : `Order ${o.order_no}`}
          </h1>
          <p>
            Order <b>{o.order_no}</b> · {statusText}
          </p>
        </div>
      </div>

      <div className="st-co">
        <div className="st-co-main">
          {o.status === 'new' && (
          <section className="st-co-card">
            <h2>{momo ? `Pay with ${o.payment.label}` : 'Pay by Visa or Mastercard'}</h2>
            {momo ? (
              <>
                <ol className="st-paysteps">
                  <li>
                    Open your {o.payment.label} menu on your phone and choose{' '}
                    <b>Send money / Pay</b>.
                  </li>
                  {o.payment.number ? (
                    <li>
                      Send <b>{money(o.total)}</b> to <b className="st-copy">{o.payment.number}</b>
                      {o.payment.name ? <> ({o.payment.name})</> : null}.
                    </li>
                  ) : (
                    <li>
                      Our team will call you with the number to pay <b>{money(o.total)}</b> to.
                    </li>
                  )}
                  <li>
                    Use <b>{o.order_no}</b> as the reference if your wallet asks for one.
                  </li>
                  <li>Enter the transaction ID from the confirmation SMS below.</li>
                </ol>
                {o.status === 'new' && (
                  <form className="st-refform" onSubmit={sendRef}>
                    <label className="st-field">
                      Transaction ID *
                      <input
                        required
                        value={ref}
                        onChange={(e) => setRef(e.target.value)}
                        placeholder={o.payment_ref || 'From your confirmation SMS'}
                      />
                    </label>
                    <label className="st-field">
                      Phone number you paid from
                      <input type="tel" value={payer} onChange={(e) => setPayer(e.target.value)} />
                    </label>
                    <button className="st-btn primary lg" disabled={busy}>
                      {busy ? 'Sending…' : o.payment_ref ? 'Update transaction ID' : 'I have paid'}
                    </button>
                  </form>
                )}
                {o.payment_ref && (
                  <p className="st-note ok">
                    <Check />
                    Transaction ID received: {o.payment_ref}
                  </p>
                )}
              </>
            ) : (
              <div className="st-cardpay">
                <PayBadges payments={[{ id: 'card' }]} size="lg" />
                <p>
                  Pay <b>{money(o.total)}</b> by card on our card machine when you{' '}
                  {o.fulfilment === 'delivery'
                    ? 'receive your delivery'
                    : 'collect your order in store'}
                  . Our team will call you to confirm the order first.
                </p>
              </div>
            )}
            {msg && <p className="st-note ok">{msg}</p>}
            {wa && (
              <a className="st-btn outline wide" href={wa} target="_blank" rel="noreferrer">
                <MessageCircle />
                Message us on WhatsApp about this order
              </a>
            )}
          </section>
          )}
          <section className="st-co-card">
            <h2>Order progress</h2>
            <OrderTracker o={o} />
          </section>
          <OrderManage o={o} money={money} token={token} onChange={setO} />
        </div>

        <aside className="st-co-side">
          <div className="st-co-card">
            <h2>Order {o.order_no}</h2>
            <ul className="st-order-items">
              {o.items.map((i) => (
                <li key={i.id}>
                  <span>
                    {i.qty} × {i.name}
                  </span>
                  <b>{money(i.qty * i.price)}</b>
                </li>
              ))}
            </ul>
            <div className="st-sum total">
              <span>Total</span>
              <b>{money(o.total)}</b>
            </div>
            <div className="st-sum">
              <span>Getting it</span>
              <span>{o.fulfilment === 'delivery' ? 'Delivery' : 'Pick up in store'}</span>
            </div>
            <div className="st-sum">
              <span>Payment</span>
              <span>{o.payment.label}</span>
            </div>
            <p className="st-note">
              {token
                ? "Keep this page's link: it is your private link to track and manage this order."
                : 'This order is saved in your account.'}
            </p>
            <Link to="/products" className="st-btn outline wide">
              Continue shopping
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
