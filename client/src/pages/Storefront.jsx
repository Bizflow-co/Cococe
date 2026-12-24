import { LOGO } from '../brand.js';
import { POWERED_BY } from '../poweredBy.js';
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
  ClipboardList,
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
import { DepositOrderPage, DepositSlipPage } from './StoreDeposit.jsx';
import { track, gaItem } from '../analytics.js';
import StoreReviews, { Stars } from './StoreReviews.jsx';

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
  if (path === '/order-deposit') return { page: 'deposit' };
  const ds = path.match(/^\/deposit\/(DS-\d+)$/);
  if (ds) return { page: 'depositslip', no: ds[1], token: new URLSearchParams(location.search).get('t') || '' };
  if (path === '/signin' || path === '/login') return { page: 'signin', next: new URLSearchParams(location.search).get('next') || '' };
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
// Every WhatsApp link on the store goes to this one number (+250 787 195 425, COCOCE),
// whatever phone numbers are set in Settings.
const SHOP_WHATSAPP = '250787195425';
// eslint-disable-next-line no-unused-vars
const waLink = (shop, text) => `https://wa.me/${SHOP_WHATSAPP}?text=${encodeURIComponent(text)}`;

/* ===================================================================== */

export default function Storefront() {
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState(loadCart);
  const [wish, setWish] = useState(loadWish);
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
  useEffect(() => {
    try {
      localStorage.setItem(WISH_KEY, JSON.stringify(wish));
    } catch {}
  }, [wish]);
  const toggleWish = useCallback(
    (id) => setWish((w) => (w.includes(id) ? w.filter((x) => x !== id) : [id, ...w])),
    [],
  );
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
      const s = v.toLocaleString('en-US', {
        minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
        maximumFractionDigits: 2,
      });
      return `${shop.currency || 'RWF'} ${s}`;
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
    const name = 'COCOCE';
    const p = route.page === 'product' ? byId[route.id] : null;
    if (p) track('view_item', { currency: shop.currency || 'RWF', value: Number(p.price) || 0, items: [gaItem(p)] });
    const info = route.page === 'info' && INFO_PAGES.find((x) => x.key === route.key);
    document.title = p
      ? `${p.name} · ${name}`
      : info
        ? `${info.title} · ${name}`
        : route.page === 'catalog'
          ? `Shop · ${name}`
          : route.page === 'cart'
            ? `Your cart · ${name}`
            : `${name} · Your wish is our Priority`;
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
    track('add_to_cart', { currency: shop.currency || 'RWF', value: (Number(p.price) || 0) * qty, items: [gaItem(p, qty)] });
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
  const showUsd = isRwf(shop.currency);
  const season = data?.season || null; // Christmas & New Year banner and holiday sale (seasonal.js)
  const ctx = {
    shop,
    products,
    categories,
    brands,
    money,
    addToCart,
    openQuote,
    payments,
    me,
    wish,
    toggleWish,
    showUsd,
    season,
  };

  return (
    <div className="st">
      <a className="st-skip" href="#main">
        Skip to content
      </a>
      <Header
        categories={categories}
        count={count}
        wishCount={wish.length}
        route={route}
        me={me}
        showUsd={showUsd}
      />
      {season?.banner && <SeasonBanner season={season} />}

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
        {data && route.page === 'cart' && (
          <CartPage {...ctx} lines={lines} setQty={setQty} note={cartNote} />
        )}
        {data && route.page === 'wishlist' && <WishlistPage {...ctx} />}
        {data && route.page === 'deposit' && <DepositOrderPage {...ctx} />}
        {data && route.page === 'depositslip' && <DepositSlipPage no={route.no} token={route.token} />}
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

      <Footer shop={shop} categories={categories} payments={payments} />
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
              navigate('/cart');
            }}
          >
            View cart
          </button>
        </div>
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

/* ---------------------- holiday season (seasonal.js) ---------------------- */

/** Days, hours, minutes and seconds left until `to`; null once it has passed. */
function useCountdown(to) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!to) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [to]);
  if (!to) return null;
  const ms = new Date(to).getTime() - now;
  if (!(ms > 0)) return null;
  const s = Math.floor(ms / 1000);
  return { d: Math.floor(s / 86400), h: Math.floor(s / 3600) % 24, m: Math.floor(s / 60) % 60, s: s % 60 };
}

/**
 * The Christmas & New Year banner under the header. While the holiday sale is on, the sale prices
 * come from the server as the price with the normal price crossed out, so they show in the Flash sale.
 */
function SeasonBanner({ season }) {
  const left = useCountdown(season.countdown);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    <div className={`st-season ${season.kind}`} role="region" aria-label="Holiday greetings">
      <div className="st-wrap st-season-in">
        <span className="st-season-ico" aria-hidden="true">
          {season.kind === 'christmas' ? '🎄' : '🎆'}
        </span>
        <span className="st-season-text">
          <b>{season.title}</b>
          <span>{season.message}</span>
        </span>
        {left && (
          <span className="st-season-count" aria-label={`${left.d} days, ${left.h} hours and ${left.m} minutes to the New Year`}>
            <small>New Year in</small>
            {left.d > 0 && (
              <i>
                {left.d}
                <em>d</em>
              </i>
            )}
            <i>
              {pad(left.h)}
              <em>h</em>
            </i>
            <i>
              {pad(left.m)}
              <em>m</em>
            </i>
            <i aria-hidden="true">
              {pad(left.s)}
              <em>s</em>
            </i>
          </span>
        )}
        {season.sale && (
          <Link to={catalogUrl({ sort: 'offers' })} className="st-season-cta">
            Holiday deals
            <ArrowRight />
          </Link>
        )}
      </div>
    </div>
  );
}

/* ---------------------------- header & footer ---------------------------- */

/** The COCOCE logo; `boxed` puts it on a white rounded tile (for dark backgrounds). */
function Logo({ boxed }) {
  return (
    <Link to="/" className={`cc-logo ${boxed ? 'boxed' : ''}`} aria-label="COCOCE home">
      <img src={LOGO} alt="COCOCE · Your wish is our Priority" />
    </Link>
  );
}

function Header({ categories, count, wishCount, route, me, showUsd }) {
  const qs = route.page === 'catalog' ? route.qs : null;
  const [q, setQ] = useState(qs?.get('q') || '');
  useEffect(() => {
    setQ(qs?.get('q') || '');
  }, [qs]);
  const submit = (e) => {
    e.preventDefault();
    if (q.trim()) track('search', { search_term: q.trim() });
    navigate(catalogUrl({ q: q.trim(), cat: qs?.get('cat') || '' }));
  };
  const activeCat = qs?.get('cat') || '';
  const flash = qs?.get('sort') === 'offers';
  const allOn = route.page === 'catalog' && !activeCat && !flash;

  return (
    <header className="cc-header">
      <div className="cc-topbar">
        <div className="st-wrap cc-topbar-in">
          <span>Same-day delivery in Kigali on orders before 2 PM</span>
          <nav className="cc-topbar-links" aria-label="Help">
            <Link to={me ? '/account/tracking' : '/signin?next=/account/tracking'}>Track order</Link>
            <Link to="/faq">Help</Link>
            {showUsd && <span title="Prices in Rwandan francs, with an approximate US dollar figure">RWF · USD</span>}
          </nav>
        </div>
      </div>

      <div className="st-wrap cc-bar">
        <Logo />
        <form className="cc-search" role="search" onSubmit={submit}>
          <label className="st-sr" htmlFor="st-q">
            Search products
          </label>
          <Search className="cc-search-ico" aria-hidden="true" />
          <input
            id="st-q"
            type="search"
            placeholder="Search laptops, phones, accessories…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button type="submit">Search</button>
        </form>
        <div className="cc-actions">
          <Link
            to={me ? '/account' : '/signin'}
            className="cc-act"
            aria-label={me ? `My account${me.unread ? `, ${me.unread} new notifications` : ''}` : 'Account, sign in'}
          >
            {me?.picture ? (
              <img className="st-avatar" src={me.picture} alt="" referrerPolicy="no-referrer" />
            ) : (
              <UserRound />
            )}
            <span>{me ? me.name.split(' ')[0] : 'Account'}</span>
            {me?.unread > 0 && <i className="cc-dot">{me.unread}</i>}
          </Link>
          <Link
            to="/order-deposit"
            className={`cc-act ${route.page === 'deposit' ? 'on' : ''}`}
            aria-label="Order a product and pay a deposit"
          >
            <ClipboardList />
            <span>Order</span>
          </Link>
          <Link
            to="/wishlist"
            className="cc-act"
            aria-label={`Wishlist, ${wishCount} item${wishCount === 1 ? '' : 's'}`}
          >
            <Heart />
            <span>Wishlist</span>
          </Link>
          <Link
            to="/cart"
            className="cc-cart"
            aria-label={`Cart, ${count} item${count === 1 ? '' : 's'}`}
          >
            <ShoppingCart />
            <span>Cart</span>
            <i>{count}</i>
          </Link>
        </div>
      </div>

      <nav className="cc-nav" aria-label="Categories">
        <div className="st-wrap cc-nav-in">
          <Link to="/products" className={`hot ${allOn ? 'on' : ''}`}>
            All categories
          </Link>
          {categories.slice(0, 7).map((c) => (
            <Link
              key={c.name}
              to={catalogUrl({ cat: c.name })}
              className={activeCat === c.name ? 'on' : ''}
            >
              {c.name}
            </Link>
          ))}
          <Link to={catalogUrl({ sort: 'offers' })} className={`hot ${flash ? 'on' : ''}`}>
            Flash sale
          </Link>
          <Link to="/order-deposit" className={`hot ${route.page === 'deposit' ? 'on' : ''}`}>
            Order &amp; deposit
          </Link>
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
          <b>Install COCOCE</b> (in Edge: <b>Apps → Install this site as an app</b>; in Chrome:{' '}
          <b>Cast, save and share → Install page as app</b>).
        </>,
        <>
          <b>Safari on Mac:</b> menu <b>File → Add to Dock</b>.
        </>,
        <>
          <b>Firefox:</b> it can't install websites; press <b>Ctrl + D</b> (⌘ + D on Mac) to
          bookmark COCOCE instead, or open it in Chrome or Edge.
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
            Tap <b>Add</b>. COCOCE now opens from your home screen like an app.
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
            Tap <b>Add</b> / <b>Install</b>. COCOCE now opens from your home screen like an app.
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
            <h2>{desktop ? 'Install COCOCE on this computer' : 'Add COCOCE to your home screen'}</h2>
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
          <b>Add COCOCE to your home screen</b>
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

function Footer({ shop, categories, payments }) {
  const year = new Date().getFullYear();
  const ids = new Set(payments.map((p) => p.id));
  return (
    <footer className="cc-footer">
      <div className="st-wrap cc-footer-grid">
        <div className="cc-footer-about">
          <Logo boxed />
          <p>Genuine electronics, delivered across Rwanda.</p>
          <h3>We accept</h3>
          <div className="cc-paybadges">
            {(ids.has('mtn') || !ids.size) && <span className="pb mtn">MTN MoMo</span>}
            {(ids.has('airtel') || !ids.size) && <span className="pb airtel">Airtel Money</span>}
            <span className="pb visa">VISA</span>
            <span className="pb mc">Mastercard</span>
            <span className="pb cash">Cash on delivery</span>
          </div>
        </div>
        <div>
          <h3>Shop</h3>
          {categories.slice(0, 4).map((c) => (
            <Link key={c.name} to={catalogUrl({ cat: c.name })}>
              {c.name}
            </Link>
          ))}
          <Link to={catalogUrl({ sort: 'offers' })}>Flash sale</Link>
        </div>
        <div>
          <h3>Help</h3>
          <Link to="/account/tracking">Track an order</Link>
          <Link to="/returns">Returns &amp; warranty</Link>
          <Link to="/delivery">Store pickup</Link>
          <Link to="/contact">Contact us</Link>
          <InstallApp />
        </div>
        <div>
          <h3>Contact</h3>
          {String(shop.phone || '')
            .split(/\s*(?:\/|,|;)\s*/)
            .filter(Boolean)
            .map((ph) => (
              <a key={ph} href={telHref(ph)}>
                {ph}
              </a>
            ))}
          {shop.email && <a href={`mailto:${shop.email}`}>{shop.email}</a>}
          <a href={waLink(shop, 'Hello COCOCE, I have a question.')} target="_blank" rel="noreferrer">
            WhatsApp us
          </a>
          {shop.address && <span className="cc-footer-addr">{shop.address}</span>}
        </div>
      </div>
      <div className="cc-footer-base">
        <div className="st-wrap cc-footer-base-in">
          <span>© {year} COCOCE · Kigali, Rwanda</span>
          <span className="cc-footer-legal">
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <span>Your wish is our Priority</span>
            <span>{POWERED_BY}</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

/* --------------------------------- home --------------------------------- */

/** Seconds left until local midnight, ticking: the Flash sale runs day by day. */
function useUntilMidnight() {
  const left = () => {
    const now = new Date();
    const end = new Date(now);
    end.setHours(24, 0, 0, 0);
    return Math.max(0, Math.floor((end - now) / 1000));
  };
  const [s, setS] = useState(left);
  useEffect(() => {
    const t = setInterval(() => setS(left()), 1000);
    return () => clearInterval(t);
  }, []);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) =>
    String(n).padStart(2, '0'),
  );
}

/** "RWF 1.52M" style price for small tiles. */
const shortMoney = (n, cur) => {
  const v = Number(n || 0);
  const s =
    v >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `${Math.round(v / 1000)}K` : v.toLocaleString('en-US');
  return `${cur || 'RWF'} ${s}`;
};

function HeroTile({ p, className, label, children }) {
  if (!p) return <div className={`cc-tile ${className || ''} empty`} aria-hidden="true" />;
  return (
    <Link to={`/product/${p.id}`} className={`cc-tile ${className || ''}`}>
      <ProductImage p={p} size={96} />
      {label && <small className="cc-tile-label">{label}</small>}
      {children}
    </Link>
  );
}

function Home(props) {
  const { shop, products, categories, brands = [], openQuote } = props;
  const [shown, setShown] = useState(10);
  const [hh, mm, ss] = useUntilMidnight();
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
  const withImg = featured.filter((p) => p.image);
  const pics = [...withImg, ...featured.filter((p) => !p.image)];
  const [big, dark, side] = pics;
  const flash = products
    .filter((p) => discountOf(p) > 0)
    .sort((a, b) => discountOf(b) - discountOf(a))
    .slice(0, 8);
  const laptops = categories.find((c) => /laptop|notebook|computer/i.test(c.name));

  return (
    <>
      <section className="st-wrap cc-hero">
        <div className="cc-hero-main">
          <span className="cc-eyebrow">New this week</span>
          <h1>
            The latest {laptops ? laptops.name.toLowerCase() : 'electronics'}, delivered today in
            Kigali.
          </h1>
          <p>
            {brands.length
              ? `Genuine ${brands
                  .slice(0, 5)
                  .map((b) => b.name)
                  .join(', ')
                  .replace(/, ([^,]*)$/, ' and $1')} with official warranty.`
              : 'Genuine electronics with official warranty.'}{' '}
            Pay with MoMo, Airtel Money or card.
          </p>
          <div className="cc-hero-cta">
            <Link
              to={laptops ? catalogUrl({ cat: laptops.name }) : '/products'}
              className="cc-btn dark"
            >
              Shop {laptops ? laptops.name.toLowerCase() : 'now'}
            </Link>
            <Link to={catalogUrl({ sort: 'offers' })} className="cc-btn white">
              See flash deals
            </Link>
          </div>
          <span className="cc-ring" aria-hidden="true" />
        </div>
        <HeroTile p={big} className="big" />
        <HeroTile p={dark} className="dark" label={dark?.category}>
          {dark && (
            <b className="cc-tile-cap">
              {dark.name.split(',')[0]} from {shortMoney(dark.price, shop.currency)}
            </b>
          )}
        </HeroTile>
        <HeroTile p={side} className="side" />
      </section>

      <section className="st-wrap cc-perks" aria-label="Why shop with us">
        <div>
          <Truck />
          <span>
            <b>Same-day Kigali</b>
            <small>Order before 2 PM</small>
          </span>
        </div>
        <div>
          <ShieldCheck />
          <span>
            <b>Official warranty</b>
            <small>Genuine products only</small>
          </span>
        </div>
        <div>
          <CreditCard />
          <span>
            <b>Pay your way</b>
            <small>MoMo, Airtel Money, card or cash</small>
          </span>
        </div>
        <div>
          <Store />
          <span>
            <b>Store pickup</b>
            <small>Free, ready in about an hour</small>
          </span>
        </div>
      </section>

      {flash.length > 0 && (
        <section className="st-wrap cc-section">
          <div className="cc-flash">
            <div className="cc-flash-head">
              <h2>
                Flash Sale<span>.</span>
              </h2>
              <span className="cc-countdown" aria-label={`Ends in ${hh} hours ${mm} minutes`}>
                Ends in <i>{hh}</i>:<i>{mm}</i>:<i>{ss}</i>
              </span>
              <Link to={catalogUrl({ sort: 'offers' })} className="cc-flash-all">
                View all deals →
              </Link>
            </div>
            <div className="cc-grid cc-flash-grid">
              {flash.map((p) => (
                <ProductCard key={p.id} p={p} {...props} />
              ))}
            </div>
          </div>
        </section>
      )}

      {categories.length > 0 && (
        <section className="st-wrap cc-section">
          <SectionHead title="Shop by category" />
          <div className="cc-cats">
            {categories.slice(0, 16).map((c) => (
              <Link key={c.name} to={catalogUrl({ cat: c.name })} className="cc-cat">
                <span className="cc-cat-img">
                  <CatIcon c={c} />
                </span>
                <b>{c.name}</b>
              </Link>
            ))}
          </div>
        </section>
      )}

      {brands.length > 0 && (
        <section className="st-wrap cc-section">
          <SectionHead title="Top brands" />
          <div className="cc-brands">
            {brands.slice(0, 14).map((b) => (
              <Link
                key={b.name}
                to={catalogUrl({ brand: b.name })}
                className="cc-brand"
                title={`${b.name} products`}
              >
                {b.logo ? <img src={b.logo} alt={b.name} loading="lazy" /> : <b>{b.name}</b>}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="st-wrap cc-section">
        <SectionHead title="Recommended for you" link={{ to: '/products', label: 'See all' }} />
        <div className="cc-grid five">
          {featured.concat(products.filter((p) => p.status === 'out')).slice(0, shown).map((p) => (
            <ProductCard key={p.id} p={p} {...props} />
          ))}
        </div>
        {shown < products.length && (
          <div className="st-loadmore">
            <button className="cc-btn outline" onClick={() => setShown((n) => n + 10)}>
              Show more products
            </button>
          </div>
        )}
      </section>
    </>
  );
}

function SectionHead({ title, sub, link }) {
  return (
    <div className="cc-sec-head">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {link && (
        <Link to={link.to} className="cc-more">
          {link.label}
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

/** Red price, then "≈ $640 · RWF 1,050,000" (approximate dollars, crossed-out earlier price). */
function Price({ p, money, showUsd, qty = 1, big }) {
  const was = discountOf(p) > 0 ? p.compare_price * qty : 0;
  return (
    <span className={`cc-price ${big ? 'big' : ''}`}>
      <b>{money(p.price * qty)}</b>
      {(showUsd || was > 0) && (
        <small>
          {showUsd && `≈ ${usd(p.price * qty)}`}
          {showUsd && was > 0 && ' · '}
          {was > 0 && (
            <s>
              <span className="st-sr">was </span>
              {money(was)}
            </s>
          )}
        </small>
      )}
    </span>
  );
}

function WishButton({ p, wish = [], toggleWish }) {
  if (!toggleWish) return null;
  const on = wish.includes(p.id);
  return (
    <button
      className={`cc-heart ${on ? 'on' : ''}`}
      onClick={() => toggleWish(p.id)}
      aria-pressed={on}
      aria-label={on ? `Remove ${p.name} from wishlist` : `Save ${p.name} to wishlist`}
    >
      <Heart />
    </button>
  );
}

function ProductCard({ p, money, addToCart, onAdd, wish, toggleWish, showUsd }) {
  const href = `/product/${p.id}`;
  const off = discountOf(p);
  const add = onAdd || addToCart;
  return (
    <article className={`cc-card ${p.status === 'out' ? 'is-out' : ''}`}>
      <div className="cc-card-img">
        <Link to={href} tabIndex={-1} aria-hidden="true">
          <ProductImage p={p} />
        </Link>
        {off > 0 ? (
          <span className="cc-off">-{off}%</span>
        ) : p.condition !== 'new' ? (
          <span className="cc-off soft">{CONDITION[p.condition]}</span>
        ) : p.is_new ? (
          <span className="cc-off dark">New</span>
        ) : null}
        <WishButton p={p} wish={wish} toggleWish={toggleWish} />
      </div>
      {p.brand && <span className="cc-brandname">{p.brand}</span>}
      <Link to={href} className="cc-card-name">
        {p.name}
      </Link>
      {p.status !== 'ok' && <StockLine p={p} />}
      <div className="cc-card-foot">
        <Price p={p} money={money} showUsd={showUsd} />
        <button className="cc-add" onClick={() => add(p)} aria-label={`Add ${p.name} to cart`}>
          <Plus />
        </button>
      </div>
    </article>
  );
}

/* -------------------------------- catalog -------------------------------- */

const shopCur = (props) => ` (${props.shop?.currency || 'RWF'})`;

const SORTS = [
  ['top', 'Most popular'],
  ['new', 'Newest'],
  ['low', 'Price: low to high'],
  ['high', 'Price: high to low'],
  ['name', 'Name A–Z'],
  ['offers', 'Flash sale'],
];

function Catalog(props) {
  const { products, categories, brands: brandInfo = [], openQuote, qs } = props;
  const [filtersOpen, setFiltersOpen] = useState(false);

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
  const brandCount = (b) => base.filter((p) => p.brand === b).length;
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
  // Flash sale: discounted products only, biggest discount first
  if (f.sort === 'offers')
    shown = shown
      .filter((p) => discountOf(p) > 0)
      .sort((a, b) => discountOf(b) - discountOf(a) || b.featured - a.featured);
  const active =
    [f.cat, f.q, f.cond, f.stock, f.min, f.max].filter(Boolean).length + f.brand.length;
  const clear = () => replaceUrl('/products');
  const title = f.q
    ? `Results for “${f.q}”`
    : f.cat || (f.stock ? 'Ready to ship' : f.sort === 'top' ? 'Top ranking' : f.sort === 'offers' ? 'Flash sale' : 'All products');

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
              <small>{brandCount(b)}</small>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Price{shopCur(props)}</legend>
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
        <span aria-hidden="true">/</span>
        {f.cat ? (
          <>
            <Link to="/products">Products</Link>
            <span aria-hidden="true">/</span>
            <span>{f.cat}</span>
          </>
        ) : (
          <span>Products</span>
        )}
      </nav>
      <div className="st-cat-head cc-cat-head">
        <div>
          <h1>{title}</h1>
          <p>
            {shown.length} product{shown.length === 1 ? '' : 's'}
          </p>
        </div>
        <label className="cc-sort">
          <span>Sort by</span>
          <select value={f.sort} onChange={(e) => update({ sort: e.target.value })}>
            {SORTS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      {active > 0 && (
        <div className="cc-chips">
          {f.cat && (
            <button onClick={() => update({ cat: '', brand: [] })}>
              {f.cat} <X />
            </button>
          )}
          {f.q && (
            <button onClick={() => update({ q: '' })}>
              “{f.q}” <X />
            </button>
          )}
          {f.brand.map((b) => (
            <button key={b} onClick={() => update({ brand: f.brand.filter((x) => x !== b) })}>
              {b} <X />
            </button>
          ))}
          {f.cond && (
            <button onClick={() => update({ cond: '' })}>
              {CONDITION[f.cond]} <X />
            </button>
          )}
          {f.stock && (
            <button onClick={() => update({ stock: false })}>
              Ready to ship <X />
            </button>
          )}
          {(f.min || f.max) && (
            <button onClick={() => update({ min: '', max: '' })}>
              {f.min || 0} – {f.max || 'any'} <X />
            </button>
          )}
          <button className="clear" onClick={clear}>
            Clear all
          </button>
        </div>
      )}

      <div className="st-catalog-body cc-catalog-body">
        <aside className="st-filters cc-filters" aria-label="Filters">
          {filters}
        </aside>

        <div className="st-results">
          <div className="st-toolbar cc-toolbar">
            <button className="st-btn outline st-filter-btn" onClick={() => setFiltersOpen(true)}>
              <SlidersHorizontal />
              Filters{active > 0 && <i>{active}</i>}
            </button>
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
            <div className="cc-grid four">
              {shown.map((p) => (
                <ProductCard key={p.id} p={p} {...props} />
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

/** "Order within 2 h 14 min" until today's 2 PM same-day cut-off, or null after it. */
function sameDayLeft() {
  const now = new Date();
  const cut = new Date(now);
  cut.setHours(14, 0, 0, 0);
  const m = Math.floor((cut - now) / 60000);
  if (m <= 0) return null;
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

const warrantyText = (p) =>
  p.warranty_months > 0
    ? p.warranty_months % 12 === 0
      ? `${p.warranty_months / 12 === 1 ? '12 months' : `${p.warranty_months / 12} years`} official`
      : `${p.warranty_months} months official`
    : '12 months official';

function ProductPage(props) {
  const { id, shop, products, money, addToCart, openQuote, showUsd } = props;
  const p = products.find((x) => x.id === id);
  const [qty, setQty] = useState(1);
  const [tab, setTab] = useState('specs');
  useEffect(() => {
    setQty(1);
    setTab('specs');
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
  const named = rows.filter(([k]) => k);
  const bullets = rows.filter(([k]) => !k);
  if (p.brand) named.push(['Brand', p.brand]);
  if (p.model) named.push(['Model', p.model]);
  named.push(['Condition', CONDITION[p.condition]]);
  named.push(['Warranty', warrantyText(p)]);
  const related = products.filter((x) => x.id !== p.id && x.category === p.category).slice(0, 5);
  const ask = waLink(
    shop,
    `Hello COCOCE, I would like to buy:\n• ${qty} × ${p.name} — ${money(p.price * qty)}\nIs it available?`,
  );
  const off = discountOf(p);
  const left = sameDayLeft();
  const tabs = [
    ['specs', 'Specifications'],
    p.description && ['desc', 'Description'],
    ['warranty', 'Warranty'],
    ['reviews', `Reviews${p.rating ? ` (${p.rating.count})` : ''}`],
  ].filter(Boolean);
  const showReviews = () => {
    setTab('reviews');
    document.getElementById('st-details')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="st-wrap cc-pdp">
      <nav className="st-crumbs" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to={catalogUrl({ cat: p.category })}>{p.category}</Link>
        {p.brand && (
          <>
            <span aria-hidden="true">/</span>
            <Link to={catalogUrl({ cat: p.category, brand: p.brand })}>{p.brand}</Link>
          </>
        )}
      </nav>

      <div className="cc-pdp-top">
        <div className="cc-gallery">
          <ProductImage p={p} size={180} />
          <WishButton p={p} wish={props.wish} toggleWish={props.toggleWish} />
        </div>

        <div className="cc-buybox">
          <p className="cc-pdp-meta">
            {off > 0 && <span className="cc-off">-{off}% Flash</span>}
            {p.condition !== 'new' && <span className="cc-off soft">{CONDITION[p.condition]}</span>}
            {p.is_new && <span className="cc-off dark">New</span>}
            <span>{[p.brand, p.sku && `SKU ${p.sku}`].filter(Boolean).join(' · ')}</span>
          </p>
          <h1>{p.name}</h1>
          <p className="cc-pdp-sub">
            <StockLine p={p} />
            {p.sold > 0 && <span>{p.sold} sold recently</span>}
            {p.rating && (
              <a href="#st-details" onClick={(e) => { e.preventDefault(); showReviews(); }}>
                <Stars value={p.rating.avg} size={13} /> {p.rating.avg.toFixed(1)} ({p.rating.count})
              </a>
            )}
          </p>
          <Price p={p} money={money} showUsd={showUsd} big />

          {specChips(p).length > 0 && (
            <ul className="cc-chiplist">
              {specChips(p).map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}

          <div className="cc-buyrow">
            <div className="cc-qty" aria-label="Quantity">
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
            <button className="cc-btn red grow" onClick={() => addToCart(p, qty)}>
              Add to cart
            </button>
            <button
              className="cc-btn dark grow"
              onClick={() => {
                addToCart(p, qty);
                navigate('/cart');
              }}
            >
              Buy now
            </button>
          </div>
          <Link
            to={`/order-deposit?product=${p.id}&qty=${qty}`}
            className="cc-btn outline wide dep-cta"
          >
            <ClipboardList aria-hidden="true" /> Order now, pay a deposit
          </Link>

          <dl className="cc-ship">
            <div>
              <dt>Same-day Kigali</dt>
              <dd>{left ? `Order within ${left}` : 'Order before 2 PM for same-day'}</dd>
            </div>
            <div>
              <dt>Store pickup</dt>
              <dd>Free{shop.address ? ` · ${shop.address}` : ''}</dd>
            </div>
            <div>
              <dt>Nationwide shipping</dt>
              <dd>2–4 days · cost confirmed by phone</dd>
            </div>
          </dl>

          <p className="cc-pdp-help">
            <button className="cc-link" onClick={() => openQuote({ product: p, qty })}>
              <FileText /> Request a proforma
            </button>
            <a className="cc-link" href={ask} target="_blank" rel="noreferrer">
              <MessageCircle /> Ask us on WhatsApp
            </a>
            {shop.tradeins && (
              <span className="cc-link">
                <RotateCcw /> Trade-in accepted
              </span>
            )}
          </p>
        </div>
      </div>

      <section className="cc-details" id="st-details">
        <div className="cc-tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              className={tab === k ? 'on' : ''}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="cc-tab-body" role="tabpanel">
          {tab === 'desc' && <p className="st-desc">{p.description}</p>}
          {tab === 'reviews' && <StoreReviews productId={p.id} />}
          {tab === 'specs' && (
            <>
              {bullets.length > 0 && (
                <ul className="st-speclist">
                  {bullets.map(([, v], i) => (
                    <li key={i}>
                      <Check />
                      {v}
                    </li>
                  ))}
                </ul>
              )}
              <dl className="cc-specs">
                {named.map(([k, v], i) => (
                  <div key={i}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {tab === 'warranty' && (
            <div className="st-desc">
              <p>
                <b>{warrantyText(p)} warranty.</b> Every product we sell is genuine. The warranty
                covers manufacturing faults; it does not cover accidental damage.
              </p>
              <p>
                <Link to="/returns" className="cc-link">
                  Read our returns and warranty policy
                </Link>
              </p>
            </div>
          )}
        </div>
      </section>

      {related.length > 0 && (
        <section className="cc-section">
          <SectionHead
            title="Similar products"
            link={{ to: catalogUrl({ cat: p.category }), label: `More ${p.category.toLowerCase()}` }}
          />
          <div className="cc-grid five">
            {related.map((x) => (
              <ProductCard key={x.id} p={x} {...props} />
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
    `Hello ${shop.name || 'COCOCE'}, I would like a proforma invoice:`,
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

const PAY_TAG = { mtn: 'MoMo', airtel: 'Airtel', card: 'CARD' };

function QtyPill({ value, onChange, label }) {
  const max = Number.MAX_SAFE_INTEGER;
  return (
    <div className="cc-qty sm" aria-label={`Quantity of ${label}`}>
      <button onClick={() => onChange(value - 1)} aria-label={`Decrease ${label}`}>
        <Minus />
      </button>
      <input
        type="number"
        min="1"
        max={max}
        step="1"
        value={value}
        aria-label={`Quantity of ${label}`}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isSafeInteger(next) && next > 0) onChange(next);
        }}
      />
      <button
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`Increase ${label}`}
        disabled={value >= max}
      >
        <Plus />
      </button>
    </div>
  );
}

/** Totals for a cart: subtotal before discounts, flash savings and what is paid. */
const cartTotals = (lines) => {
  const total = lines.reduce((t, l) => t + l.qty * l.p.price, 0);
  const before = lines.reduce(
    (t, l) => t + l.qty * (discountOf(l.p) > 0 ? l.p.compare_price : l.p.price),
    0,
  );
  return { total, before, saved: before - total };
};

function CartPage({ lines, money, setQty, note, showUsd }) {
  const n = lines.reduce((t, l) => t + l.qty, 0);
  const { total, before, saved } = cartTotals(lines);
  if (lines.length === 0)
    return (
      <div className="st-wrap">
        <div className="st-state cc-empty">
          <ShoppingCart />
          <h1>Your cart is empty</h1>
          <p>Browse the store and add the products you like.</p>
          <Link to="/products" className="cc-btn red">
            Start shopping
          </Link>
        </div>
      </div>
    );
  return (
    <div className="st-wrap cc-cartpage">
      <h1 className="cc-h1">
        Your cart <small>({n} item{n === 1 ? '' : 's'})</small>
      </h1>
      {note && <div className="cc-banner">{note}</div>}
      {saved > 0 && (
        <div className="cc-banner">You save {money(saved)} with today's flash prices</div>
      )}
      <div className="cc-cart-grid">
        <ul className="cc-lines">
          {lines.map((l) => (
            <li key={l.id}>
              <Link to={`/product/${l.id}`} className="cc-line-img" tabIndex={-1}>
                <ProductImage p={l.p} size={32} />
              </Link>
              <div className="cc-line-info">
                {l.p.brand && <span className="cc-brandname">{l.p.brand}</span>}
                <Link to={`/product/${l.id}`}>{l.p.name}</Link>
                <small>{[l.p.color, l.p.storage].filter(Boolean).join(' · ')}</small>
              </div>
              <QtyPill value={l.qty} label={l.p.name} onChange={(q) => setQty(l.id, q)} />
              <div className="cc-line-end">
                <Price p={l.p} money={money} showUsd={showUsd} qty={l.qty} />
                <button className="cc-remove" onClick={() => setQty(l.id, 0)}>
                  Remove<span className="st-sr"> {l.p.name}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
        <aside className="cc-summary">
          <h2>Order summary</h2>
          <div className="cc-sum">
            <span>Subtotal</span>
            <span>{money(before)}</span>
          </div>
          {saved > 0 && (
            <div className="cc-sum red">
              <span>Flash discount</span>
              <span>− {money(saved)}</span>
            </div>
          )}
          <div className="cc-sum">
            <span>Delivery</span>
            <span>Chosen at checkout</span>
          </div>
          <div className="cc-sum total">
            <span>Total</span>
            <span>
              <b>{money(total)}</b>
              {showUsd && <small>≈ {usd(total)}</small>}
            </span>
          </div>
          <Link to="/checkout" className="cc-btn red wide">
            Proceed to checkout
          </Link>
          <Link to="/products" className="cc-under">
            Continue shopping
          </Link>
        </aside>
      </div>
    </div>
  );
}

function WishlistPage(props) {
  const { products, wish, addToCart, money } = props;
  const items = wish.map((id) => products.find((p) => p.id === id)).filter(Boolean);
  return (
    <div className="st-wrap cc-section cc-wishpage">
      <div className="cc-sec-head">
        <div>
          <h1 className="cc-h1">Wishlist</h1>
          <p>
            {items.length} saved item{items.length === 1 ? '' : 's'} · saved on this device
          </p>
        </div>
        {items.length > 0 && (
          <button
            className="cc-btn dark sm"
            onClick={() => items.forEach((p) => addToCart(p))}
          >
            Add all to cart
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <div className="st-state cc-empty">
          <Heart />
          <h2>No saved items yet</h2>
          <p>Tap the heart on any product to save it here.</p>
          <Link to="/products" className="cc-btn red">
            Browse products
          </Link>
        </div>
      ) : (
        <div className="cc-grid five">
          {items.map((p) => (
            <ProductCard key={p.id} p={p} {...props} money={money} />
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- checkout -------------------------------- */

const PAY_HELP = {
  mtn: 'Pay from your MTN Mobile Money wallet',
  airtel: 'Pay from your Airtel Money wallet',
  card: 'Visa or Mastercard, on our card machine',
};

function Checkout({ shop, payments, lines, money, onPlaced, me, showUsd }) {
  useEffect(() => {
    track('begin_checkout', {
      currency: shop.currency || 'RWF',
      value: lines.reduce((t, l) => t + (Number(l.p.price) || 0) * l.qty, 0),
      items: lines.map((l) => gaItem(l.p, l.qty)),
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState(() => {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('maxcomputer-customer') || '{}');
    } catch {}
    return {
      name: saved.name || '',
      phone: saved.phone || '',
      email: saved.email || '',
      fulfilment: 'delivery',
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
  const { total } = cartTotals(lines);
  const n = lines.reduce((t, l) => t + l.qty, 0);
  const pay = payments.find((p) => p.id === f.payment_method);

  if (lines.length === 0) {
    return (
      <div className="st-wrap">
        <div className="st-state cc-empty">
          <h1>Your cart is empty</h1>
          <p>Add some products before checking out.</p>
          <Link to="/products" className="cc-btn red">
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
      track('purchase', {
        transaction_id: data.order_no,
        currency: shop.currency || 'RWF',
        value: Number(data.total) || 0,
        payment_type: f.payment_method,
        items: lines.map((l) => gaItem(l.p, l.qty)),
      });
      onPlaced();
      navigate(`/order/${data.order_no}?t=${data.token}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const methods = [
    [
      'delivery',
      'Delivery',
      'Same-day in Kigali before 2 PM · 2–4 days to all provinces',
      'Cost confirmed by phone',
    ],
    ['pickup', 'Store pickup', shop.address || 'Collect from our shop', 'Free'],
  ];

  return (
    <div className="st-wrap cc-checkout">
      <div className="cc-co-head">
        <h1 className="cc-h1">Checkout</h1>
        <ol className="cc-steps" aria-label="Checkout steps">
          <li className="done">1 Delivery</li>
          <li className="on" aria-current="step">
            2 Payment
          </li>
          <li>3 Confirm</li>
        </ol>
      </div>

      <form className="cc-co" onSubmit={place}>
        <div className="cc-co-main">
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
                <b>Checking out as a guest.</b> You'll get a private link to track this order.
              </span>
              <Link to="/signin?next=/checkout" className="cc-btn outline sm">
                Log in
              </Link>
            </div>
          )}

          <h2 className="cc-h2">Delivery method</h2>
          <div className="cc-options three" role="radiogroup" aria-label="Delivery method">
            {methods.map(([v, title, sub, price]) => (
              <label key={v} className={f.fulfilment === v ? 'on' : ''}>
                <input
                  type="radio"
                  name="fulfilment"
                  value={v}
                  checked={f.fulfilment === v}
                  onChange={set('fulfilment')}
                />
                <span className="cc-radio" aria-hidden="true" />
                <b>{title}</b>
                <small>{sub}</small>
                <em>{price}</em>
              </label>
            ))}
          </div>

          <h2 className="cc-h2">{f.fulfilment === 'delivery' ? 'Delivery address' : 'Your details'}</h2>
          <div className="cc-fields">
            <label className="st-field">
              Full name
              <input required value={f.name} onChange={set('name')} autoComplete="name" />
            </label>
            <label className="st-field">
              Phone
              <input
                required
                type="tel"
                value={f.phone}
                onChange={set('phone')}
                autoComplete="tel"
                placeholder="+250 7xx xxx xxx"
              />
            </label>
            <label className="st-field">
              {me ? 'Email (from your account)' : 'Email (optional)'}
              <input
                type="email"
                value={f.email}
                onChange={set('email')}
                autoComplete="email"
                readOnly={Boolean(me)}
              />
            </label>
            {f.fulfilment === 'delivery' && (
              <label className="st-field span2">
                District, street / landmark
                <input
                  required
                  value={f.address}
                  onChange={set('address')}
                  autoComplete="street-address"
                  placeholder="e.g. Gasabo, KG 11 Ave, near Kimironko Market"
                />
              </label>
            )}
            <label className="st-field">
              Note (optional)
              <input value={f.note} onChange={set('note')} placeholder="Colour, time to call…" />
            </label>
          </div>

          <h2 className="cc-h2">Payment method</h2>
          <div className="cc-options list" role="radiogroup" aria-label="Payment method">
            {payments.map((p) => (
              <label key={p.id} className={f.payment_method === p.id ? 'on' : ''}>
                <input
                  type="radio"
                  name="payment_method"
                  value={p.id}
                  checked={f.payment_method === p.id}
                  onChange={set('payment_method')}
                />
                <span className="cc-radio" aria-hidden="true" />
                <span className={`cc-paytag ${p.id}`}>{PAY_TAG[p.id] || 'PAY'}</span>
                <span>
                  <b>{p.label}</b>
                  <small>{PAY_HELP[p.id] || ''}</small>
                </span>
              </label>
            ))}
          </div>
        </div>

        <aside className="cc-co-side">
          <div className="cc-darksum">
            <h2>
              {n} item{n === 1 ? '' : 's'}
            </h2>
            <ul>
              {lines.map((l) => (
                <li key={l.id}>
                  <span>
                    {l.qty}× {l.p.name}
                  </span>
                  <span>{(l.qty * l.p.price).toLocaleString('en-US')}</span>
                </li>
              ))}
              <li className="sep">
                <span>{f.fulfilment === 'delivery' ? 'Delivery' : 'Store pickup'}</span>
                <span>{f.fulfilment === 'delivery' ? 'Confirmed by phone' : 'Free'}</span>
              </li>
            </ul>
            <div className="cc-darksum-total">
              <span>Total</span>
              <span>
                <b>{money(total)}</b>
                {showUsd && <small>≈ {usd(total)}</small>}
              </span>
            </div>
            {error && (
              <p className="st-error" role="alert">
                {error}
              </p>
            )}
            <button className="cc-btn red wide" disabled={busy}>
              {busy ? 'Placing order…' : `Pay ${money(total)}${pay ? ` with ${PAY_TAG[pay.id] === 'CARD' ? 'card' : PAY_TAG[pay.id] || pay.label}` : ''}`}
            </button>
            <p className="cc-darksum-note">
              <ShieldCheck /> You'll see exactly how to pay on the next page. We confirm every
              payment before handing over your order.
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
        <span aria-hidden="true">/</span>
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
      <div className="cc-order-head">
        <div>
          <small>
            Order #{o.order_no}
            {o.created_at &&
              ` · placed ${new Date(String(o.created_at).replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}
          </small>
          <h1 className="cc-h1">
            {o.status === 'new'
              ? `Thank you, ${o.customer_name.split(' ')[0]}! Your order is placed.`
              : statusText}
          </h1>
        </div>
        <button className="cc-btn outline sm" onClick={() => window.print()}>
          Print receipt
        </button>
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
          <p className="powered-by print-only">{POWERED_BY}</p>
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
