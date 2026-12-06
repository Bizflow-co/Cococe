// Fills the online store with sample products, category pictures and brand logos, so the
// COCOCE storefront can be seen with real content. Safe to run again: a product whose SKU is
// already in stock is skipped, and existing category pictures / brand logos are kept.
// Usage:  node scripts/seed-sample-store.mjs
// Photos: Unsplash (free to use under the Unsplash License), in scripts/sample-store/.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { db } = await import('../db.js');
const DIR = fileURLToPath(new URL('./sample-store/', import.meta.url));
const photo = (name) =>
  `data:image/jpeg;base64,${readFileSync(DIR + name + '.jpg').toString('base64')}`;

// [sku, name, category, brand, price, price before discount, cost, qty, condition, warranty months,
//  featured, device fields, short specs, description, photo]
const PRODUCTS = [
  ['CC-MBP14-M3', 'Apple MacBook Pro 14" M3 Pro', 'Laptops', 'Apple', 2950000, 3250000, 2600000, 6, 'new', 12, 1,
    { device_type: 'computer', cpu: 'Apple M3 Pro 11-core', ram: '18GB', storage: '512GB SSD', screen: '14.2" Liquid Retina XDR', color: 'Space Black' },
    'Up to 18h battery, 3x Thunderbolt 4, HDMI, MagSafe 3',
    'The 14-inch MacBook Pro with the M3 Pro chip handles video editing, design and development with ease. Its Liquid Retina XDR screen is bright enough for outdoor work, and the battery lasts a full working day and more.',
    'macbook-pro-14'],
  ['CC-MBA13-M2', 'Apple MacBook Air 13" M2', 'Laptops', 'Apple', 1450000, 1590000, 1250000, 9, 'new', 12, 1,
    { device_type: 'computer', cpu: 'Apple M2 8-core', ram: '8GB', storage: '256GB SSD', screen: '13.6" Liquid Retina', color: 'Midnight' },
    'Fanless, 1.24 kg, up to 18h battery',
    'Thin, silent and light: the MacBook Air M2 is the everyday laptop for students and professionals who move around Kigali all day.',
    'macbook-air-13'],
  ['CC-DL7440', 'Dell Latitude 7440 Business Laptop', 'Laptops', 'Dell', 1380000, null, 1150000, 12, 'new', 12, 0,
    { device_type: 'computer', cpu: 'Intel Core i7-1365U', ram: '16GB', storage: '512GB SSD', screen: '14" FHD+', color: 'Titan Grey' },
    'Windows 11 Pro, backlit keyboard, fingerprint reader',
    'A secure business laptop built for offices: Windows 11 Pro, a fingerprint reader, a comfortable backlit keyboard and the ports you need for meetings.',
    'dell-latitude'],
  ['CC-DXPS13P', 'Dell XPS 13 Plus 9320', 'Laptops', 'Dell', 1890000, 2090000, 1650000, 4, 'new', 12, 0,
    { device_type: 'computer', cpu: 'Intel Core i7-1360P', ram: '16GB', storage: '1TB SSD', screen: '13.4" 3.5K OLED touch', color: 'Platinum' },
    'OLED touch screen, Windows 11 Home',
    'The Dell XPS 13 Plus combines a 3.5K OLED touch screen with a seamless glass touchpad in an aluminium body that weighs just 1.26 kg.',
    'dell-xps-13'],
  ['CC-IP15P-256', 'Apple iPhone 15 Pro 256GB', 'Phones', 'Apple', 1590000, null, 1420000, 8, 'new', 12, 1,
    { device_type: 'phone', storage: '256GB', screen: '6.1" Super Retina XDR', color: 'Natural Titanium' },
    'A17 Pro chip, 48MP camera, USB-C, eSIM + nano-SIM',
    'Titanium design, the A17 Pro chip and a 48MP main camera with 3x zoom. Works on MTN and Airtel Rwanda with a nano-SIM or eSIM.',
    'iphone-15-pro'],
  ['CC-SGS21U-R', 'Samsung Galaxy S21 Ultra 5G 256GB', 'Phones', 'Samsung', 690000, 820000, 560000, 5, 'refurbished', 6, 0,
    { device_type: 'phone', ram: '12GB', storage: '256GB', screen: '6.8" Dynamic AMOLED 120Hz', color: 'Phantom Black' },
    '108MP camera, 10x zoom, 5000 mAh',
    'Certified refurbished: tested, cleaned and with a fresh battery check. The 108MP camera with 10x optical zoom is still one of the best on any phone.',
    'galaxy-s21-ultra'],
  ['CC-IPADP11', 'Apple iPad Pro 11" Wi-Fi 128GB', 'Tablets', 'Apple', 1150000, 1290000, 980000, 6, 'new', 12, 0,
    { device_type: 'tablet', storage: '128GB', screen: '11" Liquid Retina 120Hz', color: 'Space Grey' },
    'M2 chip, Face ID, Apple Pencil (2nd gen) support',
    'Laptop power in a tablet: the M2 chip, a 120Hz ProMotion screen and support for Apple Pencil and Magic Keyboard.',
    'ipad-pro-11'],
  ['CC-AW9-45', 'Apple Watch Series 9 GPS 45mm', 'Smartwatches', 'Apple', 590000, 650000, 500000, 10, 'new', 12, 1,
    { device_type: 'watch', screen: '45mm Always-On Retina', color: 'Midnight' },
    'Heart rate, ECG, sleep tracking, water resistant 50m',
    'Track workouts, heart rate and sleep, and answer calls and messages from your wrist. Double tap lets you control it with one hand.',
    'apple-watch-9'],
  ['CC-AWSE-44', 'Apple Watch SE GPS 44mm', 'Smartwatches', 'Apple', 390000, null, 330000, 7, 'new', 12, 0,
    { device_type: 'watch', screen: '44mm Retina', color: 'Starlight' },
    'Crash detection, fitness tracking, swim proof',
    'The essential Apple Watch: notifications, fitness rings, crash and fall detection at an easier price.',
    'apple-watch-se'],
  ['CC-SNYXM5', 'Sony WH-1000XM5 Noise Cancelling Headphones', 'Audio', 'Sony', 490000, 560000, 410000, 9, 'new', 12, 1,
    { color: 'Black' },
    '30h battery, ANC, multipoint Bluetooth',
    'Industry-leading noise cancelling for flights, buses and open offices, with 30 hours of battery and a 3-minute quick charge for 3 hours of play.',
    'sony-wh1000xm5'],
  ['CC-JBLFLIP6', 'JBL Flip 6 Portable Bluetooth Speaker', 'Audio', 'JBL', 165000, 189000, 130000, 15, 'new', 12, 0,
    { color: 'Black' },
    'IP67 waterproof, 12h playtime',
    'Bold JBL sound in a speaker you can take to the pool or the beach in Rubavu: waterproof and dustproof, with 12 hours of playtime.',
    'jbl-flip-6'],
  ['CC-EDR1280', 'Edifier R1280DB Bookshelf Speakers', 'Audio', 'Edifier', 175000, null, 140000, 6, 'new', 12, 0,
    { color: 'Wood' },
    'Bluetooth, optical, 2x RCA, 42W RMS',
    'Warm, room-filling sound for your desk or living room, with Bluetooth, optical and RCA inputs and a remote control.',
    'edifier-speakers'],
  ['CC-HPM182N', 'HP Color LaserJet Pro MFP M182n', 'Printers', 'HP', 520000, null, 440000, 5, 'new', 12, 0,
    {},
    'Print, copy, scan, network, 16 ppm',
    'A compact colour laser printer for small offices: print, copy and scan, with network printing for the whole team.',
    'hp-laserjet-mfp'],
  ['CC-TLAX55', 'TP-Link Archer AX55 Wi-Fi 6 Router', 'Networking', 'TP-Link', 125000, 145000, 98000, 14, 'new', 24, 0,
    {},
    'AX3000 dual band, 4x Gigabit LAN, OneMesh',
    'Fast, stable Wi-Fi 6 for homes and offices with many devices. Works with your fibre or 4G box and sets up from the Tether app.',
    'tplink-router'],
  ['CC-LGGPXSL', 'Logitech G Pro X Superlight Wireless Mouse', 'Accessories', 'Logitech', 185000, null, 150000, 11, 'new', 24, 0,
    { color: 'Black' },
    '63 g, HERO 25K sensor, 70h battery',
    'An ultra-light wireless gaming mouse used by esports pros, with a precise HERO 25K sensor and 70 hours of battery.',
    'logitech-mouse'],
  ['CC-MGKB', 'Apple Magic Keyboard', 'Accessories', 'Apple', 145000, null, 120000, 8, 'new', 12, 0,
    { color: 'White' },
    'Bluetooth, rechargeable, USB-C',
    'A slim, rechargeable wireless keyboard for Mac, iPad and iPhone, with a battery that lasts about a month.',
    'magic-keyboard'],
  ['CC-IMAC24', 'Apple iMac 24" M3', 'Desktops', 'Apple', 2150000, 2350000, 1880000, 3, 'new', 12, 0,
    { device_type: 'computer', cpu: 'Apple M3 8-core', ram: '8GB', storage: '256GB SSD', screen: '24" 4.5K Retina', color: 'Silver' },
    'Magic Keyboard + Magic Mouse included',
    'An all-in-one desktop with a stunning 4.5K screen, 1080p camera and studio-quality microphones, ready for the office reception or home.',
    'imac-24'],
  ['CC-SNYA7IV', 'Sony Alpha 7 IV Mirrorless Camera (Body)', 'Cameras', 'Sony', 3350000, null, 2950000, 2, 'new', 12, 0,
    {},
    '33MP full frame, 4K 60p video, 5-axis stabilisation',
    'A full-frame hybrid camera for photographers and videographers: 33MP stills, 4K 60p video and real-time eye autofocus.',
    'sony-camera'],
  ['CC-PS5-SLIM', 'Sony PlayStation 5 Slim (Disc Edition)', 'Gaming', 'Sony', 890000, 990000, 760000, 4, 'new', 12, 1,
    {},
    '1TB SSD, 4K 120Hz, DualSense controller',
    'The PS5 Slim with a disc drive and 1TB of storage. Includes one DualSense wireless controller.',
    'playstation-5'],
];

const CATEGORIES = {
  Laptops: 'cat-laptops',
  Phones: 'cat-phones',
  Tablets: 'cat-tablets',
  Smartwatches: 'cat-smartwatches',
  Audio: 'cat-audio',
  Accessories: 'cat-accessories',
  Desktops: 'cat-desktops',
  Printers: 'hp-laserjet-mfp',
  Networking: 'tplink-router',
  Cameras: 'sony-camera',
  Gaming: 'playstation-5',
};

// Brand tiles: a clean wordmark in the brand's colour (text, not the brand's own artwork).
const BRANDS = {
  Apple: ['#111111', 600, 0],
  Dell: ['#007db8', 800, 2],
  Samsung: ['#1428a0', 800, 3],
  Sony: ['#000000', 700, 6],
  JBL: ['#ff3300', 900, 2],
  Edifier: ['#1a1a1a', 700, 1],
  HP: ['#0096d6', 800, 1],
  'TP-Link': ['#4acbd6', 800, 0],
  Logitech: ['#00b8fc', 700, 0],
  Lenovo: ['#e2231a', 700, 0],
  Asus: ['#00539b', 800, 4],
  Kaspersky: ['#006d5c', 700, 0],
  'D-Link': ['#00788a', 800, 0],
};
const wordmark = (name, [color, weight, spacing]) => {
  const size = name.length > 7 ? 30 : 36;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 64" width="220" height="64">` +
    `<text x="110" y="44" text-anchor="middle" font-family="Poppins, Segoe UI, Arial, sans-serif" ` +
    `font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" fill="${color}">${name}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
};

const hasSku = db.prepare('SELECT 1 FROM stock WHERE sku = ?');
const addItem = db.prepare(`
  INSERT INTO stock (name, sku, category, quantity, unit, unit_price, low_threshold, brand, model, specs,
    item_condition, cost_price, image, warranty_months, on_store, store_description, featured, compare_price,
    device_type, cpu, ram, storage, screen, color)
  VALUES (?, ?, ?, ?, 'pcs', ?, 2, ?, NULL, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

let added = 0;
db.exec('BEGIN');
try {
  for (const [sku, name, cat, brand, price, was, cost, qty, cond, warranty, featured, d, specs, desc, img] of PRODUCTS) {
    if (hasSku.get(sku)) continue;
    addItem.run(name, sku, cat, qty, price, brand, specs, cond, cost, photo(img), warranty, desc, featured, was,
      d.device_type || null, d.cpu || null, d.ram || null, d.storage || null, d.screen || null, d.color || null);
    added++;
  }
  const addCat = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
  const setCat = db.prepare("UPDATE categories SET image = ? WHERE name = ? AND (image IS NULL OR image = '')");
  for (const [name, img] of Object.entries(CATEGORIES)) {
    addCat.run(name);
    setCat.run(photo(img), name);
  }
  const addBrand = db.prepare('INSERT OR IGNORE INTO brands (name) VALUES (?)');
  const setLogo = db.prepare("UPDATE brands SET logo = ? WHERE name = ? AND (logo IS NULL OR logo = '')");
  for (const [name, style] of Object.entries(BRANDS)) {
    addBrand.run(name);
    setLogo.run(wordmark(name, style), name);
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}
console.log(`Added ${added} sample product(s), ${Object.keys(CATEGORIES).length} category pictures and ${Object.keys(BRANDS).length} brand logos.`);
