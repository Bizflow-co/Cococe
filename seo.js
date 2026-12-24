/**
 * Search engines and link previews.
 *
 * The store is a React app, so before this every address answered the same empty page titled
 * "COCOCE Ltd". Now the server writes into the page, for each store address:
 *  - its own <title>, description and canonical address,
 *  - Open Graph / Twitter tags (the picture and text WhatsApp, Facebook and X show for a link),
 *  - structured data for Google (the shop, the website search box, products with price and
 *    stock, breadcrumbs),
 *  - "noindex" on private pages (dashboard, sign-in, account, checkout, order links).
 * Plus /robots.txt, /sitemap.xml (products with photos) and www → non-www redirects.
 */
import { readFileSync, statSync } from 'node:fs';
import { db, getSetting } from './db.js';

const INDEX = 'client/dist/index.html';

/* information pages: same addresses and titles as the store (Storefront.jsx INFO_PAGES) */
const INFO = {
  '/faq': ['faq', 'Frequently asked questions'],
  '/about': ['about', 'About us'],
  '/contact': ['contact', 'Contact us'],
  '/delivery': ['delivery', 'Delivery information'],
  '/returns': ['returns', 'Returns and warranty'],
  '/privacy': ['privacy', 'Privacy policy'],
  '/terms': ['terms', 'Terms and conditions'],
};

/* addresses that must never show up in search results */
const PRIVATE =
  /^\/(admin|login|signin|account|cart|wishlist|checkout|order|order-deposit|deposit|shop\/order)(\/|$)/;

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const xml = esc;
/** One line of plain text, cut at a word near `n` characters. */
const clip = (s, n = 158) => {
  const t = String(s || '')
    .replace(/[#*_>`]|^Q:|^A:/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 20)).replace(/[,.;:\s]+$/, '') + '…';
};
const money = (n, cur) =>
  `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}${cur ? ' ' + cur : ''}`;

let cached = { mtime: 0, html: '' };
function indexHtml() {
  const mtime = statSync(INDEX).mtimeMs;
  if (mtime !== cached.mtime) cached = { mtime, html: readFileSync(INDEX, 'utf8') };
  return cached.html;
}

/** https://example.com — from SITE_URL, else the address the visitor used. */
const baseUrl = (req) =>
  (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

/** schema.org condition for New / Refurbished / Used */
const CONDITION = {
  new: 'https://schema.org/NewCondition',
  refurbished: 'https://schema.org/RefurbishedCondition',
  used: 'https://schema.org/UsedCondition',
};

function productText(p) {
  const specs = [p.cpu, p.ram && `${p.ram} RAM`, p.storage, p.screen, p.color]
    .filter(Boolean)
    .join(', ');
  return p.description || [specs, p.specs].filter(Boolean).join('. ');
}

/**
 * What the page for this address says about itself. `store` = storeData() (shop, products,
 * categories, pages). Returns { title, description, image, canonical, noindex, status, ld }.
 */
function describe(req, store) {
  const base = baseUrl(req);
  const path = req.path.replace(/\/+$/, '') || '/';
  const { shop, products } = store;
  const name = shop.name || 'COCOCE Ltd';
  const cur = shop.currency || '';
  // the town people search with ("laptops in Kigali"); the street address is in the shop details
  const where = getSetting('seo_city') || process.env.SEO_CITY || 'Kigali';
  const org = {
    '@type': ['Organization', 'Store'],
    '@id': `${base}/#shop`,
    name,
    url: `${base}/`,
    logo: `${base}/logo-mark.png`,
    image: `${base}/logo.png`,
    ...(shop.phone && { telephone: shop.phone }),
    ...(shop.email && { email: shop.email }),
    address: {
      '@type': 'PostalAddress',
      ...(shop.address && { streetAddress: shop.address.replace(/\s+/g, ' ').trim() }),
      addressLocality: where,
      addressCountry: 'RW',
    },
    areaServed: { '@type': 'Country', name: 'Rwanda' },
    ...(cur && { currenciesAccepted: cur }),
  };
  const page = {
    title: `${name} · Laptops, computers & tech accessories in ${where}`,
    description: clip(
      // fixed wording: the category names typed in the dashboard don't always read well
      `Laptops, computers, monitors, gaming gear, storage, networking and accessories at ${name}${
        where ? ', ' + where : ''
      }. Live stock and prices, order online, pick up or get it delivered.`,
    ),
    image: `${base}/logo.png`,
    canonical: `${base}${path}`,
    ld: [org],
    status: 200,
  };

  if (PRIVATE.test(path)) return { ...page, noindex: true, title: name, ld: [] };

  if (path === '/' || path === '/shop') {
    page.canonical = `${base}/`;
    page.ld.push({
      '@type': 'WebSite',
      '@id': `${base}/#site`,
      url: `${base}/`,
      name,
      publisher: { '@id': `${base}/#shop` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${base}/products?q={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    });
    return page;
  }

  const m = path.match(/^\/(?:product|shop\/p)\/(\d+)$/);
  if (m) {
    const p = products.find((x) => x.id === Number(m[1]));
    if (!p) return { ...page, status: 404, noindex: true, title: `Product not found · ${name}` };
    const url = `${base}/product/${p.id}`;
    const inStock = p.status !== 'out';
    const cond = p.condition && p.condition !== 'new' ? ` (${p.condition})` : '';
    const text = productText(p);
    page.title = `${p.name}${cond}${p.price ? ' – ' + money(p.price, cur) : ''} · ${name}`;
    page.description = clip(
      `${p.name}${cond}${p.price ? ' for ' + money(p.price, cur) : ''} at ${name}${
        where ? ', ' + where : ''
      }. ${text ? text.replace(/[.\s]+$/, '') + '. ' : ''}${inStock ? 'In stock' : 'Out of stock'}${
        p.warranty_months ? `, ${p.warranty_months}-month warranty` : ''
      }. Order online, pickup or delivery.`,
    );
    page.canonical = url;
    page.type = 'product';
    if (p.image) page.image = base + p.image;
    page.product = { price: p.price, currency: cur, inStock };
    page.ld.push(
      {
        '@type': 'Product',
        '@id': `${url}#product`,
        name: p.name,
        url,
        ...(p.image && { image: [base + p.image] }),
        ...(text && { description: clip(text, 500) }),
        ...(p.sku && { sku: p.sku }),
        ...(p.model && { mpn: p.model }),
        ...(p.brand && { brand: { '@type': 'Brand', name: p.brand } }),
        ...(p.category && { category: p.category }),
        ...(p.color && { color: p.color }),
        itemCondition: CONDITION[p.condition] || CONDITION.new,
        ...(p.price > 0 &&
          cur && {
            offers: {
              '@type': 'Offer',
              url,
              price: p.price,
              priceCurrency: cur,
              availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
              itemCondition: CONDITION[p.condition] || CONDITION.new,
              seller: { '@id': `${base}/#shop` },
            },
          }),
      },
      breadcrumbs(base, [
        ['Home', '/'],
        ...(p.category ? [[p.category, `/products?cat=${encodeURIComponent(p.category)}`]] : []),
        [p.name, `/product/${p.id}`],
      ]),
    );
    return page;
  }

  if (path === '/products') {
    // only the category (and brand) shape the page; search, sort and filters are the same page
    const cat = String(req.query.cat || '').trim();
    const brand = String(req.query.brand || '').split(',')[0].trim();
    const q = String(req.query.q || '').trim();
    const list = products.filter(
      (p) =>
        (!cat || (p.category || '').toLowerCase() === cat.toLowerCase()) &&
        (!brand || (p.brand || '').toLowerCase() === brand.toLowerCase()),
    );
    const label = [brand, cat].filter(Boolean).join(' ') || 'All products';
    const qs = new URLSearchParams();
    if (cat) qs.set('cat', cat);
    if (brand) qs.set('brand', brand);
    page.canonical = `${base}/products${qs.size ? '?' + qs : ''}`;
    page.title = `${label}${where ? ' in ' + where : ''} · ${name}`;
    const prices = list.map((p) => p.price).filter((n) => n > 0);
    page.description = clip(
      `${list.length} ${label.toLowerCase()} at ${name}${
        prices.length
          ? `, from ${money(Math.min(...prices), cur)}`
          : ''
      }. ${list
        .slice(0, 4)
        .map((p) => p.name)
        .join(', ')}. Live stock, order online, pickup or delivery.`,
    );
    // a search results page is useful to people, not to the index
    if (q || req.query.sort || req.query.min || req.query.max || req.query.cond) page.noindex = true;
    page.ld.push(
      breadcrumbs(base, [
        ['Home', '/'],
        [label, page.canonical.slice(base.length)],
      ]),
      {
        '@type': 'ItemList',
        itemListElement: list.slice(0, 30).map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${base}/product/${p.id}`,
          name: p.name,
        })),
      },
    );
    return page;
  }

  const info = INFO[path];
  if (info) {
    const [key, title] = info;
    page.title = `${title} · ${name}`;
    page.description = clip(store.pages?.[key] || `${title} for ${name}.`);
    page.ld.push(breadcrumbs(base, [['Home', '/'], [title, path]]));
    return page;
  }

  return { ...page, status: 404, noindex: true, title: `Page not found · ${name}`, ld: [] };
}

function breadcrumbs(base, items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, path], i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: base + path,
    })),
  };
}

/** The page's <head> tags. */
function headTags(page, siteName) {
  const t = [];
  if (page.noindex) t.push('<meta name="robots" content="noindex, nofollow" />');
  else {
    t.push(`<link rel="canonical" href="${esc(page.canonical)}" />`);
    t.push('<meta name="robots" content="index, follow, max-image-preview:large" />');
    t.push(`<meta property="og:type" content="${page.type || 'website'}" />`);
    t.push(`<meta property="og:site_name" content="${esc(siteName)}" />`);
    t.push(`<meta property="og:title" content="${esc(page.title)}" />`);
    t.push(`<meta property="og:description" content="${esc(page.description)}" />`);
    t.push(`<meta property="og:url" content="${esc(page.canonical)}" />`);
    t.push(`<meta property="og:image" content="${esc(page.image)}" />`);
    t.push(`<meta property="og:locale" content="en_RW" />`);
    t.push('<meta name="twitter:card" content="summary_large_image" />');
    t.push(`<meta name="twitter:title" content="${esc(page.title)}" />`);
    t.push(`<meta name="twitter:description" content="${esc(page.description)}" />`);
    t.push(`<meta name="twitter:image" content="${esc(page.image)}" />`);
    if (page.product) {
      t.push(`<meta property="product:price:amount" content="${esc(page.product.price)}" />`);
      if (page.product.currency)
        t.push(`<meta property="product:price:currency" content="${esc(page.product.currency)}" />`);
      t.push(
        `<meta property="product:availability" content="${page.product.inStock ? 'in stock' : 'out of stock'}" />`,
      );
    }
    if (page.ld.length) {
      const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': page.ld });
      // "</script>" inside a product name must not end the script early
      t.push(`<script type="application/ld+json">${json.replace(/</g, '\\u003c')}</script>`);
    }
  }
  return t.join('\n    ');
}

/**
 * index.html with this page's title, description and tags.
 * getStore() = storeData(); only read for public pages (the dashboard doesn't need the products).
 */
export function renderPage(req, getStore) {
  const path = req.path.replace(/\/+$/, '') || '/';
  const store = PRIVATE.test(path)
    ? { shop: { name: getSetting('shop_name') || 'COCOCE Ltd' }, products: [] }
    : getStore();
  const page = describe(req, store);
  const html = indexHtml()
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.title)}</title>`)
    .replace(
      /<meta name="description"[^>]*>/,
      `<meta name="description" content="${esc(page.description)}" />`,
    )
    .replace('</head>', `    ${headTags(page, store.shop.name || 'COCOCE Ltd')}\n  </head>`);
  return { status: page.status, html };
}

/**
 * /robots.txt, /sitemap.xml and the www → non-www redirect.
 * `getStore()` = storeData() from server.js.
 */
export function registerSeoRoutes(app, { getStore, getPages }) {
  app.get('/robots.txt', (req, res) => {
    const base = baseUrl(req);
    res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(
      [
        'User-agent: *',
        'Allow: /',
        // private pages (they are also marked noindex)
        'Disallow: /admin',
        'Disallow: /login',
        'Disallow: /signin',
        'Disallow: /account',
        'Disallow: /checkout',
        'Disallow: /order/',
        'Disallow: /order-deposit',
        'Disallow: /deposit/',
        // the app's data, except the product / category / brand photos
        'Disallow: /api/',
        'Allow: /api/store/img/',
        '',
        `Sitemap: ${base}/sitemap.xml`,
        '',
      ].join('\n'),
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const base = baseUrl(req);
    const store = getStore();
    const pages = getPages();
    const changed = new Map(
      db
        .prepare('SELECT id, updated_at, created_at FROM stock WHERE on_store = 1 AND length(image) > 0')
        .all()
        .map((r) => [r.id, String(r.updated_at || r.created_at || '').slice(0, 10)]),
    );
    const newest = [...changed.values()].filter(Boolean).sort().pop();
    const url = (loc, { lastmod, freq, priority, image, title } = {}) =>
      [
        '  <url>',
        `    <loc>${xml(base + loc)}</loc>`,
        lastmod && /^\d{4}-\d\d-\d\d$/.test(lastmod) && `    <lastmod>${lastmod}</lastmod>`,
        freq && `    <changefreq>${freq}</changefreq>`,
        priority && `    <priority>${priority}</priority>`,
        image &&
          `    <image:image><image:loc>${xml(base + image)}</image:loc>${
            title ? `<image:title>${xml(title)}</image:title>` : ''
          }</image:image>`,
        '  </url>',
      ]
        .filter(Boolean)
        .join('\n');
    const cats = [...new Set(store.products.map((p) => p.category).filter(Boolean))].sort();
    const body = [
      url('/', { lastmod: newest, freq: 'daily', priority: '1.0' }),
      url('/products', { lastmod: newest, freq: 'daily', priority: '0.9' }),
      ...cats.map((c) =>
        url(`/products?cat=${encodeURIComponent(c)}`, { freq: 'daily', priority: '0.8' }),
      ),
      ...store.products.map((p) =>
        url(`/product/${p.id}`, {
          lastmod: changed.get(p.id),
          freq: 'weekly',
          priority: '0.7',
          image: p.image,
          title: p.name,
        }),
      ),
      ...Object.entries(INFO)
        .filter(([, [key]]) => String(pages[key] || '').trim())
        .map(([path]) => url(path, { freq: 'monthly', priority: '0.4' })),
    ];
    res
      .type('application/xml')
      .set('Cache-Control', 'public, max-age=3600')
      .send(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
          body.join('\n') +
          '\n</urlset>\n',
      );
  });
}
