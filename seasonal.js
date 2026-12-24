import { existsSync } from 'node:fs';
import { getSetting, setSetting, today, logActivity, getFeatures } from './db.js';
import { wrap, round2 } from './util.js';
import { requireAdmin, can } from './auth.js';
import { canSeeDashboard } from './cashbook.js';
import { salesData, debtReport } from './reports.js';

/*
 * Holiday season (Christmas & New Year), set by the admin on Storefront › Holiday season:
 *   - a banner on the store between two dates (text chosen by date unless the admin types their own),
 *     with an optional New Year countdown and light snow
 *   - holiday sale prices: products get a sale price on Storefront, but customers only see and pay them
 *     while the admin has switched "Holiday sale" on and today is inside the season's dates
 *   - on the dashboard: a greeting, a holiday sales tracker and the year-end summary
 */

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** This season's default dates: 15 December to 6 January. */
function defaultDates(day = today()) {
  const y = Number(day.slice(0, 4));
  const startYear = day.slice(5) <= '01-31' ? y - 1 : y;
  return { start: `${startYear}-12-15`, end: `${startYear + 1}-01-06` };
}

export function seasonSettings() {
  let saved = {};
  try {
    saved = JSON.parse(getSetting('season') || '{}');
  } catch {}
  const d = defaultDates();
  return {
    banner: saved.banner !== false, // the banner is on unless the admin switched it off
    sale: saved.sale === true, // the sale is off until the admin switches it on
    snow: saved.snow !== false,
    countdown: saved.countdown !== false,
    hat: saved.hat !== false, // Santa hat on the logo and the installed app's icon
    title: saved.title || '',
    message: saved.message || '',
    start: isDay(saved.start) ? saved.start : d.start,
    end: isDay(saved.end) ? saved.end : d.end,
  };
}

const inSeason = (s, day = today()) => day >= s.start && day <= s.end;
export const saleActive = () => {
  const s = seasonSettings();
  return s.sale && inSeason(s);
};

/**
 * The Santa hat logos and icons are in the build (client/public/holiday/: cococe-mark.png,
 * cococe-logo.png, apple-touch-icon.png, icon-192.png, icon-512.png, icon-maskable-512.png).
 * Without them the hat stays off and its switch is not shown.
 */
const hatReady = () => existsSync('client/dist/holiday/cococe-mark.png');

/** Santa hat on the logo, the favicon and the installed app's icon (client/public/holiday/). */
export const hatActive = () => {
  const s = seasonSettings();
  return s.hat && hatReady() && inSeason(s);
};

/**
 * The page with the holiday logo while the hat is on: the favicon and iPhone icon point to the
 * holiday pictures, and <html data-holiday> tells the app to show the logo with the hat.
 * They live at other addresses than the normal ones, so caches never mix them up.
 */
export function holidayHtml(html) {
  if (!hatActive()) return html;
  return html
    .replace('<html lang="en">', '<html lang="en" data-holiday="1">')
    .replace('href="/cococe-mark.png"', 'href="/holiday/cococe-mark.png"')
    .replace('href="/icons/apple-touch-icon.png"', 'href="/holiday/apple-touch-icon.png"');
}

/**
 * The installed apps' manifests (store and /admin): the same file, with the holiday icons while the hat
 * is on. Installed apps check their manifest now and then and take the new icon (and the normal one
 * back after the season).
 */
export function registerManifestRoutes(app, readFile) {
  for (const name of ['manifest.webmanifest', 'admin.webmanifest']) {
    app.get('/' + name, (req, res, next) => {
      let m;
      try {
        m = JSON.parse(readFile('client/dist/' + name));
      } catch {
        return next();
      }
      if (hatActive()) {
        const swap = (src) => src.replace(/^\/icons\//, '/holiday/');
        m.icons = m.icons.map((i) => ({ ...i, src: swap(i.src) }));
        for (const s of m.shortcuts || []) if (s.icons) s.icons = s.icons.map((i) => ({ ...i, src: swap(i.src) }));
      }
      res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify(m));
    });
  }
}

/** The price the store shows and charges: the sale price while the holiday sale runs. */
export function storePrice(item, active = saleActive()) {
  const price = item.unit_price || 0;
  const sale = item.sale_price || 0;
  if (active && sale > 0 && sale < price)
    return { price: sale, old_price: price, off: Math.round((1 - sale / price) * 100) };
  return { price, old_price: null, off: 0 };
}

/** Automatic banner text: Christmas until the 25th, then New Year. */
function autoText(day, shopName) {
  const md = day.slice(5);
  const christmas = md >= '06-01' && md <= '12-25';
  const ny = christmas || md >= '12-26' ? Number(day.slice(0, 4)) + 1 : Number(day.slice(0, 4));
  return christmas
    ? { kind: 'christmas', title: 'Merry Christmas', message: `Season's greetings from ${shopName}` }
    : { kind: 'newyear', title: `Happy New Year ${ny}`, message: `Thank you for shopping with ${shopName}` };
}

/** What the public store needs (null outside the season or with the banner and sale off). */
export function publicSeason(shopName) {
  const s = seasonSettings();
  const day = today();
  if (!inSeason(s, day) || !(s.banner || s.sale || s.snow || s.hat)) return null;
  const auto = autoText(day, shopName || 'us');
  const md = day.slice(5);
  // the countdown runs until midnight on 1 January
  const nyYear = md >= '06-01' ? Number(day.slice(0, 4)) + 1 : null;
  return {
    banner: s.banner,
    kind: auto.kind,
    title: s.title || auto.title,
    message: s.message || auto.message,
    end: s.end,
    sale: s.sale,
    snow: s.snow,
    hat: s.hat && hatReady(),
    countdown: s.banner && s.countdown && nyYear ? `${nyYear}-01-01T00:00:00` : null,
  };
}

/* ---------------- dashboard figures ---------------- */

const shiftYear = (day, n) => `${Number(day.slice(0, 4)) + n}${day.slice(4)}`;
const range = (start, end) => ({ start, end, buckets: [], keyLength: 10 });

/** Revenue, sales count, items, top products and top customers between two dates. */
function salesBetween(start, end) {
  const { sales, items } = salesData(range(start, end));
  let revenue = 0;
  let count = 0;
  const months = {};
  const customers = {};
  for (const s of sales) {
    revenue += s.revenue;
    count += s.first;
    const m = s.created_at.slice(0, 7);
    months[m] = (months[m] || 0) + s.revenue;
    const name = (s.customer_name || '').trim();
    if (name && !/^walk[\s-]?in/i.test(name)) {
      const k = s.customer_id ? 'c' + s.customer_id : name.toLowerCase();
      const c = (customers[k] ||= { name, revenue: 0, count: 0 });
      c.revenue += s.revenue;
      c.count += s.first;
    }
  }
  const products = {};
  let units = 0;
  for (const i of items) {
    units += i.qty;
    const p = (products[i.item_id ?? i.name] ||= { name: i.name, qty: 0, revenue: 0 });
    p.qty += i.qty;
    p.revenue += i.revenue;
  }
  const top = (o, n = 5) =>
    Object.values(o)
      .map((x) => ({ ...x, revenue: round2(x.revenue) }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, n);
  return {
    revenue: round2(revenue),
    count,
    units,
    months: Object.fromEntries(Object.entries(months).map(([k, v]) => [k, round2(v)])),
    products: top(products),
    customers: top(customers),
  };
}

const change = (now, before) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** From the season's first day to today, against the same days a year before. */
function holidayTracker(s, day) {
  const end = day < s.end ? day : s.end;
  if (end < s.start) return null;
  const now = salesBetween(s.start, end);
  const before = salesBetween(shiftYear(s.start, -1), shiftYear(end, -1));
  return {
    start: s.start,
    end,
    seasonEnd: s.end,
    revenue: now.revenue,
    count: now.count,
    units: now.units,
    lastYear: before.revenue,
    change: change(now.revenue, before.revenue),
    products: now.products,
  };
}

/** One calendar year: sales, best month, top products and customers, money collected and repaid. */
function yearSummary(year) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const now = salesBetween(start, end);
  const before = salesBetween(`${year - 1}-01-01`, `${year - 1}-12-31`);
  const best = Object.entries(now.months).sort((a, b) => b[1] - a[1])[0];
  const r = range(start, end);
  return {
    year,
    revenue: now.revenue,
    count: now.count,
    units: now.units,
    lastYear: before.revenue,
    change: change(now.revenue, before.revenue),
    bestMonth: best ? { month: MONTHS[Number(best[0].slice(5)) - 1], revenue: best[1] } : null,
    months: Array.from({ length: 12 }, (_, i) => ({
      month: MONTHS[i].slice(0, 3),
      revenue: now.months[`${year}-${String(i + 1).padStart(2, '0')}`] || 0,
    })),
    products: now.products,
    customers: now.customers,
    creditsCollected: debtReport('credit', r).totals.paidAmount,
    loansRepaid: debtReport('loan', r).totals.paidAmount,
  };
}

export function registerSeasonRoutes(app, { requireUnlocked }) {
  app.get('/api/season', (req, res) => {
    const s = seasonSettings();
    res.json({ ...s, active: inSeason(s), sale_active: s.sale && inSeason(s), hat_ready: hatReady() });
  });

  app.put(
    '/api/season',
    requireAdmin,
    wrap((req, res) => {
      const b = req.body || {};
      const cur = seasonSettings();
      const next = { ...cur };
      for (const k of ['banner', 'sale', 'snow', 'countdown', 'hat'])
        if (b[k] !== undefined) next[k] = b[k] === true || b[k] === 'true' || b[k] === 1;
      for (const k of ['title', 'message'])
        if (b[k] !== undefined) next[k] = String(b[k] || '').trim().slice(0, k === 'title' ? 60 : 160);
      for (const k of ['start', 'end'])
        if (b[k] !== undefined) {
          if (!isDay(b[k])) throw new Error('Choose the start and end dates of the season');
          next[k] = b[k];
        }
      if (next.end < next.start) throw new Error('The season must end after it starts');
      setSetting('season', JSON.stringify(next));
      if (next.sale !== cur.sale)
        logActivity(req.user, next.sale ? 'Holiday sale switched on' : 'Holiday sale switched off', `${next.start} to ${next.end}`);
      else logActivity(req.user, 'Updated holiday season', `${next.start} to ${next.end}`);
      res.json({ ...next, active: inSeason(next), sale_active: next.sale && inSeason(next), hat_ready: hatReady() });
    }),
  );

  // Dashboard cards: holiday sales tracker (during the season) and the year-end summary (Dec & Jan)
  app.get(
    '/api/season/insights',
    requireUnlocked,
    wrap((req, res) => {
      const u = req.user;
      if (!canSeeDashboard(u) || !getFeatures().sales || !(can(u, 'sales') || u.staff_type === 'technician'))
        return res.json({ tracker: null, year: null });
      const day = today();
      const s = seasonSettings();
      const md = day.slice(5);
      const y = Number(day.slice(0, 4));
      const asked = Number(req.query.year);
      // a year that was asked for; otherwise this year in December, last year in January
      const year =
        Number.isInteger(asked) && asked > 2000 && asked <= y
          ? asked
          : md >= '12-01'
            ? y
            : md <= '01-31'
              ? y - 1
              : null;
      res.json({
        tracker: inSeason(s, day) ? holidayTracker(s, day) : null,
        year: year ? yearSummary(year) : null,
      });
    }),
  );
}
