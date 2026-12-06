// Imports products into stock. Used by POST /api/stock/import (the Stock page reads an Excel file in the
// browser and sends its rows) and scripts/import-products.mjs (JSON catalogue).
//
// Accepted shapes: { merchant?: { name }, products: [...] } or a plain array of products.
// Each product: title|name, brand, model, category, description, condition, image_url|image,
//               price (number) or price.amount, quantity (optional, overrides the default), sku (optional),
//               unit, cost_price (kept only when an admin imports), low_threshold, warranty_months,
//               device_type (computer|phone|tablet|watch|screen|other) with cpu, ram, storage, screen, color, specs.
//
// - Prices below 10,000 are treated as USD mislabelled as RWF and converted with usdRate
//   (rounded to the nearest 1,000 RWF). Pass usdRate = 0 to keep every price as-is.
// - Images are downloaded and embedded (the app only stores data:image URLs, max 400 KB).
// - Products whose SKU or name already exists are skipped, so importing twice is safe.
import { db, CLOUD_DB, cloudSync, transaction, recordMovement, logActivity, getSetting } from './db.js';

const MAX_PRODUCTS = 500;
// Use the Brands list spelling when the brand is already there ('hp' → 'HP').
const brandName = (b) => {
  const t = String(b).trim().replace(/\s+/g, ' ').slice(0, 60);
  return db.prepare('SELECT name FROM brands WHERE name = ?').get(t)?.name || t;
};
const CONDITIONS = ['new', 'refurbished', 'used'];
const DEVICE_TYPES = ['computer', 'phone', 'tablet', 'watch', 'screen', 'other'];
const SPEC_COLS = ['cpu', 'ram', 'storage', 'screen', 'color'];
const text = (v, n) =>
  v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim().slice(0, n);
const numOr = (v, d) =>
  v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0
    ? Number(v)
    : d;

function toRwf(amount, usdRate) {
  const n = Number(amount) || 0;
  if (n < 0) return 0;
  return usdRate > 0 && n > 0 && n < 10000
    ? Math.round((n * usdRate) / 1000) * 1000
    : Math.round(n);
}

// Image links come from uploaded files, so never let them reach the server's own network.
function isPrivateHost(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    (!h.includes('.') && !h.includes(':'))
  )
    return true;
  if (h.includes(':')) return true; // IPv6 literals: not needed for product images
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

async function fetchImage(url) {
  if (!url) return { image: null };
  if (String(url).startsWith('data:image/')) {
    return String(url).length > 400000
      ? { image: null, warning: 'image larger than 400 KB' }
      : { image: String(url) };
  }
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('not an http(s) link');
    if (isPrivateHost(u.hostname)) throw new Error('not a public web address');
    if (u.hostname === 'images.unsplash.com') {
      u.searchParams.set('fm', 'jpg');
      u.searchParams.set('q', '80');
    }
    const res = await fetch(u, { signal: AbortSignal.timeout(20000), redirect: 'error' });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !type.startsWith('image/'))
      throw new Error(`could not download (HTTP ${res.status})`);
    if (Number(res.headers.get('content-length')) > 300000)
      throw new Error('image larger than 400 KB');
    const image = `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
    if (image.length > 400000) throw new Error('image larger than 400 KB');
    return { image };
  } catch (e) {
    return { image: null, warning: `image skipped: ${e.message}` };
  }
}

/** Normalises the catalogue and decides what would be added. Does not download images or write anything. */
export function planImport(data, { qty = 5, usdRate = 1450, onStore = true } = {}) {
  const list = Array.isArray(data) ? data : data?.products;
  if (!Array.isArray(list) || !list.length)
    throw new Error('No products found. Expected a "products" list.');
  if (list.length > MAX_PRODUCTS)
    throw new Error(`Too many products (max ${MAX_PRODUCTS} per import)`);
  const defQty = Number(qty);
  if (!Number.isFinite(defQty) || defQty < 0) throw new Error('Quantity must be 0 or more');
  const rate = Number(usdRate) || 0;
  const prefix =
    String((!Array.isArray(data) && data?.merchant?.name) || 'import')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '') || 'import';
  const storeAuto = getSetting('store_auto', '1') !== '0';
  const exists = db.prepare(
    'SELECT id FROM stock WHERE sku = ? OR lower(trim(name)) = lower(trim(?))',
  );
  const seen = new Set();

  return list.map((p, i) => {
    const name = String(p?.title ?? p?.name ?? '')
      .trim()
      .slice(0, 200);
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || String(i + 1);
    const sku = String(p?.sku || `${prefix}-${p?.id ?? slug}`).slice(0, 100);
    const amount = typeof p?.price === 'object' ? p.price?.amount : p?.price;
    const price = toRwf(amount, rate);
    const quantity =
      Number.isFinite(Number(p?.quantity)) && Number(p.quantity) >= 0 ? Number(p.quantity) : defQty;
    const descr = String(p?.description || '').trim();
    const condition = String(p?.condition || 'new').toLowerCase();
    let skip = null;
    if (!name) skip = 'No product name';
    else if (seen.has(name.toLowerCase()) || seen.has(sku)) skip = 'Listed twice in this file';
    else if (exists.get(sku, name)) skip = 'Already in stock';
    seen.add(name.toLowerCase());
    seen.add(sku);
    const device = DEVICE_TYPES.includes(p?.device_type) ? p.device_type : null;
    return {
      name: name || `(row ${i + 1})`,
      sku,
      price,
      original: Number(amount) || 0,
      quantity,
      model: text(p?.model, 100),
      unit: text(p?.unit, 20) || 'pcs',
      specs: text(p?.specs, 3000),
      cost: numOr(p?.cost_price, 0),
      low: numOr(p?.low_threshold, Math.min(2, quantity)),
      warranty: Math.round(numOr(p?.warranty_months, 0)),
      device,
      ...Object.fromEntries(SPEC_COLS.map((c) => [c, device ? text(p?.[c], 80) : null])),
      category: p?.category ? String(p.category).slice(0, 100) : null,
      brand: p?.brand ? brandName(p.brand) : null,
      condition: CONDITIONS.includes(condition) ? condition : 'new',
      description: descr && descr !== name ? descr.slice(0, 3000) : null,
      imageUrl: p?.image_url || p?.image || null,
      onStore: onStore && storeAuto && price > 0,
      skip,
    };
  });
}

/** Downloads images and inserts the new products. Returns { added, skipped, warnings }. */
export async function runImport(data, opts = {}, user = null) {
  const plan = planImport(data, opts);
  const todo = plan.filter((r) => !r.skip);
  const warnings = [];
  for (const r of todo) {
    const { image, warning } = await fetchImage(r.imageUrl);
    r.image = image;
    if (warning) warnings.push(`${r.name}: ${warning}`);
  }
  const insert = db.prepare(`
    INSERT INTO stock (name, sku, category, unit, unit_price, low_threshold, brand, item_condition, cost_price,
      image, on_store, store_description, quantity, model, specs, warranty_months, device_type, ${SPEC_COLS.join(', ')})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${SPEC_COLS.map(() => '?').join(', ')})`);
  const isAdmin = user?.role === 'admin' || !user; // the command-line script runs as the owner
  const who = user || { id: null, name: 'Product import' };
  const result = {
    added: todo.length,
    skipped: plan.filter((r) => r.skip).map((r) => ({ name: r.name, reason: r.skip })),
    warnings,
  };
  if (CLOUD_DB) {
    cloudImport(todo, isAdmin, who);
    return result;
  }
  transaction(() => {
    for (const r of todo) {
      const res = insert.run(
        r.name,
        r.sku,
        r.category,
        r.unit,
        r.price,
        r.low,
        r.brand,
        r.condition,
        isAdmin ? r.cost : 0,
        r.image,
        r.onStore ? 1 : 0,
        r.description,
        r.quantity,
        r.model,
        r.specs,
        r.warranty,
        r.device,
        ...SPEC_COLS.map((c) => r[c]),
      );
      const item = {
        id: Number(res.lastInsertRowid),
        name: r.name,
        unit: r.unit,
        quantity: r.quantity,
        unit_price: r.price,
      };
      recordMovement(item, r.quantity, 'Opening stock', who);
    }
    if (todo.length) logActivity(who, 'Imported products', `${todo.length} product(s)`);
  });
  return result;
}

/** A value written as SQL text: NULL, a number or a quoted string. */
function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * Turso (Vercel): a transaction spread over several requests gets lost ("cannot commit - no
 * transaction is active"), so each group of products goes as ONE request: "BEGIN; INSERT…; COMMIT;".
 * Groups are all-or-nothing; if a later group fails, re-importing skips the products already saved.
 */
export function cloudImport(todo, isAdmin, who) {
  const L = sqlLiteral;
  const stockCols = `name, sku, category, unit, unit_price, low_threshold, brand, item_condition, cost_price,
      image, on_store, store_description, quantity, model, specs, warranty_months, device_type, ${SPEC_COLS.join(', ')}`;
  let chunk = [];
  let size = 0;
  const flush = (extra = []) => {
    const stmts = [...chunk, ...extra];
    if (!stmts.length) return;
    db.exec(`BEGIN;\n${stmts.join('\n')}\nCOMMIT;`);
    chunk = [];
    size = 0;
  };
  for (const r of todo) {
    const values = [
      r.name, r.sku, r.category, r.unit, r.price, r.low, r.brand, r.condition, isAdmin ? r.cost : 0,
      r.image, r.onStore ? 1 : 0, r.description, r.quantity, r.model, r.specs, r.warranty, r.device,
      ...SPEC_COLS.map((c) => r[c]),
    ];
    let sql = `INSERT INTO stock (${stockCols}) VALUES (${values.map(L).join(', ')});`;
    if (r.quantity)
      sql += `\nINSERT INTO stock_movements (item_id, item_name, unit, change, qty_after, unit_price, reason, user_id, user_name)
        VALUES ((SELECT id FROM stock WHERE sku = ${L(r.sku)} ORDER BY id DESC LIMIT 1), ${L(r.name)}, ${L(r.unit)},
        ${L(r.quantity)}, ${L(r.quantity)}, ${L(r.price || 0)}, 'Opening stock', ${L(who?.id ?? null)}, ${L(who?.name ?? null)});`;
    chunk.push(sql);
    size += sql.length;
    if (size > 400_000) flush();
  }
  flush(
    todo.length
      ? [
          `INSERT INTO activity (user_id, user_name, action, details) VALUES (${L(who?.id ?? null)}, ${L(
            who?.name ?? 'system',
          )}, 'Imported products', ${L(`${todo.length} product(s)`)});`,
        ]
      : [],
  );
  cloudSync(); // pull the new rows into this server's local copy
}
