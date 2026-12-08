/*
 * Max Computer service worker (installable app + offline store browsing).
 *
 * What is cached, and how:
 *  - Pages (navigations): network first; offline → the saved app shell, so the app still opens.
 *  - /assets/* (built JS/CSS, names change on every build): cache first.
 *  - Product / category / brand pictures (/api/store/img/…, address changes with the picture): cache first.
 *  - The public product list (/api/store, /api/store/products/:id): network first; offline → last copy,
 *    so customers can still browse. Ordering always needs the network (the server checks stock).
 *  - Everything else under /api (login, admin data, orders, checkout): never cached.
 */
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const IMAGES = `images-${VERSION}`;
const DATA = `data-${VERSION}`;
const FONTS = `fonts-${VERSION}`;
const KEEP = [SHELL, ASSETS, IMAGES, DATA, FONTS];

const PRECACHE = [
  '/',
  '/logo-mark.png',
  '/logo.png',
  '/icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Keeps a cache from growing forever (oldest entries go first). */
async function trim(name, max) {
  const c = await caches.open(name);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await c.delete(k);
}

async function cacheFirst(req, name, max) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    c.put(req, res.clone()).then(() => trim(name, max));
  }
  return res;
}

async function networkFirst(req, name, fallbackUrl) {
  const c = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(fallbackUrl || req, res.clone());
    return res;
  } catch (e) {
    const hit = (await c.match(fallbackUrl || req)) || (fallbackUrl && (await c.match('/')));
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // orders, payments, logins: straight to the server
  const url = new URL(req.url);

  // Google Fonts: cache first (they never change at a given address)
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(req, FONTS, 30));
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // every page of the store and of /admin is the same app shell
    event.respondWith(networkFirst(req, SHELL, '/index.html'));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(req, ASSETS, 80));
    return;
  }
  if (url.pathname.startsWith('/api/store/img/')) {
    event.respondWith(cacheFirst(req, IMAGES, 400));
    return;
  }
  if (url.pathname === '/api/store' || /^\/api\/store\/products\/\d+$/.test(url.pathname)) {
    event.respondWith(networkFirst(req, DATA));
    return;
  }
  if (url.pathname.startsWith('/api/')) return; // private or live data: never cached
  if (/\.(png|jpe?g|svg|webp|ico)$/.test(url.pathname)) {
    event.respondWith(cacheFirst(req, SHELL, 40));
  }
});

/*
 * Push notifications (Firebase Cloud Messaging, see push.js on the server and src/push.js).
 * The server sends data only ({ title, body, url, tag }); this worker shows the notification,
 * and tapping it opens (or focuses) the dashboard.
 */
self.addEventListener('push', (event) => {
  let msg = {};
  try {
    msg = event.data?.json() || {};
  } catch {
    msg = { data: { body: event.data?.text() } };
  }
  const d = msg.data || msg.notification || {};
  event.waitUntil(
    self.registration.showNotification(d.title || 'COCOCE', {
      body: d.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: d.tag || undefined,
      data: { url: d.url || '/admin' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/admin', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      // a dashboard already open: take it to the notification's page; else open a new window
      const open = list.find((c) => c.url.startsWith(self.location.origin + '/admin'));
      if (open) return open.navigate(url).then((c) => (c || open).focus()).catch(() => open.focus());
      return self.clients.openWindow(url);
    }),
  );
});
