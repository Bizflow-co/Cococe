import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Minus,
  Pencil,
  Trash2,
  History,
  ScanLine,
  Upload,
  Printer,
  Download,
  FileSpreadsheet,
  FileDown,
  Share2,
  Copy,
  MessageCircle,
} from 'lucide-react';
import {
  api,
  canDelete,
  canEdit,
  canExportStock,
  canSeeCost,
  canSeePrice,
  useApp,
  CONDITION_LABEL,
  formatMoney,
} from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { printList, esc } from '../printList.js';
import { readXlsx, writeXlsx, downloadBlob } from '../xlsx.js';
import { askConfirm } from '../dialog.jsx';

export const IN_REASONS = [
  ['Received', 'Received from supplier'],
  ['Returned', 'Returned by customer'],
  ['Correction', 'Count correction'],
  ['Other', 'Other'],
];
const truthy = (v) => Boolean(v) && v !== '0' && v !== 0;
const OUT_REASONS = [
  ['Sold', 'Sold'],
  ['Used', 'Used internally'],
  ['Damaged', 'Damaged / expired'],
  ['Returned to supplier', 'Returned to supplier'],
  ['Correction', 'Count correction'],
  ['Other', 'Other'],
];

// Device type is picked from a dropdown; it decides which spec fields the form asks for.
export const DEVICE_OPTIONS = [
  ['', 'Not an electronic device'],
  ['computer', 'Laptop / computer'],
  ['phone', 'Phone'],
  ['tablet', 'Tablet'],
  ['watch', 'Smart watch'],
  ['screen', 'TV / monitor'],
  ['other', 'Other electronics'],
];
// Used only to pre-fill the dropdown for products saved before device types existed.
const GUESS = [
  ['computer', /laptop|notebook|macbook|computer|desktop|\bpc\b|all.in.one|ultrabook|chromebook/i],
  ['phone', /phone|iphone|smartphone|mobile|android|galaxy|tecno|infinix|itel/i],
  ['tablet', /tablet|ipad|\btab\b/i],
  ['watch', /watch|wearable|smartband|fitness band/i],
  ['screen', /\btv\b|television|monitor|display/i],
  [
    'other',
    /electronic|console|playstation|xbox|camera|speaker|headphone|earbud|airpod|router|drone|gadget/i,
  ],
];
export const guessDeviceType = (v) =>
  GUESS.find(([, re]) => re.test(`${v.category || ''} ${v.name || ''}`))?.[0] || '';
const isDevice =
  (...types) =>
  (v) =>
    types.includes(v.device_type);
/** Spec fields for electronic devices. Each only appears for the device types it applies to. */
export const SPEC_FIELDS = [
  {
    name: 'cpu',
    label: 'Processor (CPU)',
    placeholder: 'Core i5 8th gen, M2, Ryzen 5…',
    suggestions: [
      'Intel Core i3',
      'Intel Core i5',
      'Intel Core i7',
      'Intel Core i9',
      'AMD Ryzen 5',
      'AMD Ryzen 7',
      'Apple M1',
      'Apple M2',
      'Apple M3',
      'Intel Celeron',
    ],
    showIf: isDevice('computer'),
  },
  {
    name: 'ram',
    label: 'RAM',
    placeholder: '8GB',
    suggestions: ['2GB', '3GB', '4GB', '6GB', '8GB', '12GB', '16GB', '32GB', '64GB'],
    showIf: isDevice('computer', 'phone', 'tablet'),
  },
  {
    name: 'storage',
    label: 'Storage',
    placeholder: '256GB SSD',
    suggestions: [
      '32GB',
      '64GB',
      '128GB',
      '256GB',
      '512GB',
      '1TB',
      '128GB SSD',
      '256GB SSD',
      '512GB SSD',
      '1TB SSD',
      '500GB HDD',
      '1TB HDD',
    ],
    showIf: isDevice('computer', 'phone', 'tablet', 'watch', 'other'),
  },
  {
    name: 'screen',
    label: 'Screen size',
    placeholder: '14", 6.7", 44mm…',
    suggestions: [
      '13.3"',
      '14"',
      '15.6"',
      '17.3"',
      '6.1"',
      '6.5"',
      '6.7"',
      '10.1"',
      '11"',
      '41mm',
      '44mm',
      '45mm',
      '32"',
      '43"',
      '55"',
    ],
    showIf: isDevice('computer', 'phone', 'tablet', 'watch', 'screen'),
  },
  {
    name: 'color',
    label: 'Color',
    placeholder: 'Black, Silver…',
    suggestions: [
      'Black',
      'White',
      'Silver',
      'Space Gray',
      'Gold',
      'Rose Gold',
      'Blue',
      'Green',
      'Red',
      'Purple',
      'Midnight',
      'Starlight',
    ],
    showIf: (v) => Boolean(v.device_type),
  },
];
/** Short spec summary such as "Core i5 · 8GB RAM · 256GB SSD · Silver". */
export const specLine = (s) =>
  [s.cpu, s.ram && `${s.ram} RAM`, s.storage, s.screen, s.color].filter(Boolean).join(' · ');

/** The shop's product categories (from the Categories page). */
export function useCategories() {
  const [cats, setCats] = useState([]);
  useEffect(() => {
    api('/categories')
      .then(setCats)
      .catch(() => {});
  }, []);
  return cats;
}

/** The managed brands (name, logo, product count). */
export function useBrands() {
  const [brands, setBrands] = useState([]);
  useEffect(() => {
    api('/brands')
      .then(setBrands)
      .catch(() => {});
  }, []);
  return brands;
}
/** Just the brand names, for pickers outside Stock (trade-ins…); anyone logged in may read them. */
export function useBrandNames() {
  const [names, setNames] = useState([]);
  useEffect(() => {
    api('/brands/names')
      .then(setNames)
      .catch(() => {});
  }, []);
  return names;
}

/** Form values for editing a product: category matched to the list, device type guessed for older products. */
export const editInitial = (item, cats, brands = []) => ({
  ...item,
  category:
    cats.find((c) => c.name.toLowerCase() === (item.category || '').trim().toLowerCase())?.name ??
    item.category ??
    '',
  brand:
    brands.find((b) => b.name.toLowerCase() === (item.brand || '').trim().toLowerCase())?.name ??
    item.brand ??
    '',
  device_type: item.device_type ?? guessDeviceType(item),
});

/** Builds the product form based on which features are switched on. */
export function useItemFields(editing) {
  const { me, feature, shop } = useApp();
  const storeAuto = shop?.store_auto !== false;
  const cats = useCategories();
  const brands = useBrands();
  return useMemo(() => {
    const serials = feature('serials');
    const f = [
      {
        name: 'name',
        label: 'Product name',
        required: true,
        full: true,
        placeholder: 'e.g. HP EliteBook 840 G5 i5 8GB 256GB',
      },
    ];
    if (feature('product_details')) {
      f.push(
        brands.length
          ? {
              name: 'brand',
              label: 'Brand',
              type: 'select',
              options: [['', '— Choose a brand —'], ...brands.map((b) => [b.name, b.name])],
              help: 'Add new brands on the Brands page.',
            }
          : { name: 'brand', label: 'Brand', placeholder: 'HP, Dell, Lenovo…' },
        { name: 'model', label: 'Model' },
        {
          name: 'item_condition',
          label: 'Condition',
          type: 'select',
          options: [
            ['new', 'New'],
            ['refurbished', 'Refurbished'],
            ['used', 'Used'],
          ],
        },
      );
    }
    f.push(
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: [
          ['', cats.length ? '— Choose a category —' : '— No categories yet —'],
          ...cats.map((c) => [c.name, c.name]),
        ],
        help: 'Add new categories on the Categories page.',
      },
      { name: 'sku', label: 'SKU / code' },
      {
        name: 'device_type',
        label: 'Device type',
        type: 'select',
        options: DEVICE_OPTIONS,
        full: true,
        help: 'For electronic devices, fields for RAM, storage, color… appear below.',
      },
      ...SPEC_FIELDS,
    );
    if (serials) {
      f.push({
        name: 'track_serials',
        label: 'Track serial numbers / IMEI',
        type: 'checkbox',
        full: true,
        help: 'For laptops and phones. Each unit is added and sold by its serial number.',
      });
    }
    // Quantity: typed for normal items; for serial items it comes from the serial list (new) or stock in/out (existing)
    f.push({
      name: 'quantity',
      label: 'Quantity',
      type: 'number',
      step: 'any',
      min: 0,
      required: true,
      default: 0,
      showIf: (v) => !(serials && v.track_serials && v.track_serials !== '0'),
    });
    if (serials && !editing) {
      f.push({
        name: 'serials',
        label: 'Serial numbers in stock now (one per line)',
        type: 'textarea',
        rows: 4,
        full: true,
        showIf: (v) => v.track_serials && v.track_serials !== '0',
      });
    }
    f.push({ name: 'unit', label: 'Unit', default: 'pcs' });
    if (canSeePrice(me)) {
      f.push({
        name: 'unit_price',
        label: 'Selling price',
        type: 'number',
        step: 'any',
        min: 0,
        default: 0,
      });
    }
    if (canSeeCost(me)) {
      f.push({
        name: 'cost_price',
        label: 'Purchase price',
        help: 'What you paid per unit. Only people allowed on the Staff page see it.',
        type: 'number',
        step: 'any',
        min: 0,
        default: 0,
      });
    }
    f.push({
      name: 'low_threshold',
      label: 'Alert when qty is at or below',
      type: 'number',
      step: 'any',
      min: 0,
      required: true,
      default: 5,
    });
    if (feature('warranty')) {
      f.push({
        name: 'warranty_months',
        label: 'Warranty (months)',
        type: 'number',
        min: 0,
        step: 1,
        default: 0,
        help: '0 = no warranty',
      });
    }
    if (feature('product_details')) {
      f.push(
        {
          name: 'specs',
          label: 'Other specifications',
          type: 'textarea',
          full: true,
          rows: 3,
          placeholder: 'Battery, graphics, camera, ports… one per line, e.g. "Battery: 5000mAh"',
        },
        { name: 'image', label: 'Photo', type: 'image', full: true, imageMax: 720 },
      );
    } else {
      // The storefront needs a photo even when "product details" is off.
      f.push({
        name: 'image',
        label: 'Photo (shown on the online store)',
        type: 'image',
        full: true,
        imageMax: 720,
        showIf: (v) => truthy(v.on_store),
      });
    }
    f.push(
      {
        name: 'on_store',
        label: 'Show on online store',
        type: 'checkbox',
        full: true,
        default: !editing && storeAuto,
        help: 'Customers will see this product, its price and stock status on the online store (the home page). Products with no selling price or no photo stay hidden.',
      },
      {
        name: 'store_description',
        label: 'Description for customers',
        type: 'textarea',
        rows: 3,
        full: true,
        placeholder: 'What makes this product good, what is in the box…',
        showIf: (v) => truthy(v.on_store),
      },
    );
    return f;
  }, [me, feature, editing, storeAuto, cats, brands]);
}

export default function Stock({ intent }) {
  const { me, money, currency, toast, refresh, feature, shop } = useApp();
  // Like Smarthub: plain amounts in the table, the currency once in the note under it.
  const amount = (n) => formatMoney(n);
  const edit = canEdit(me, 'stock');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [cat, setCat] = useState('');
  const [brand, setBrand] = useState('');
  const [modal, setModal] = useState(null);
  const [historyOf, setHistoryOf] = useState(null);
  const [serialsOf, setSerialsOf] = useState(null);
  const [outOf, setOutOf] = useState(null);
  const [importing, setImporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const addFields = useItemFields(false);
  const editFields = useItemFields(true);
  const cats = useCategories();
  const brandList = useBrands();
  const details = feature('product_details');
  const showCost = canSeeCost(me);
  const showPrice = canSeePrice(me);
  const showValue = showCost || showPrice;
  const serialsOn = feature('serials');

  const load = useCallback(() => {
    refresh();
    return api('/stock')
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [toast, refresh]);
  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title: 'Add product',
        fields: addFields,
        onSave: async (d) => {
          await api('/stock', { method: 'POST', body: d });
          toast('Product added');
          load();
        },
      }),
    [toast, load, addFields],
  );

  useEffect(() => {
    if (!intent) return;
    if (intent.q) setQ(intent.q);
    if (intent.action === 'add' && edit) openAdd();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  const brandsInStock = [...new Set(rows.map((r) => r.brand).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const shown = rows.filter(
    (s) =>
      (!filter || s.status === filter || filter === s.item_condition) &&
      (!cat || s.category === cat) &&
      (!brand || s.brand === brand) &&
      (!q ||
        [
          s.name,
          s.sku,
          s.category,
          s.brand,
          s.model,
          s.specs,
          s.ram,
          s.storage,
          s.color,
          s.cpu,
          s.screen,
        ].some((x) => (x || '').toLowerCase().includes(q.toLowerCase()))),
  );
  const tracks = (s) => serialsOn && s.track_serials;
  const filterLabel = [
    cat,
    brand,
    {
      ok: 'In stock',
      low: 'Low',
      out: 'Out of stock',
      new: 'New',
      refurbished: 'Refurbished',
      used: 'Used',
    }[filter],
    q && `“${q}”`,
  ]
    .filter(Boolean)
    .join(' · ');

  const openEdit = (item) =>
    setModal({
      title: 'Update ' + item.name,
      fields: editFields,
      initial: editInitial(item, cats, brandList),
      intro: tracks(item)
        ? 'Quantity of serial-tracked items changes through Stock in / Stock out, sales and purchases.'
        : undefined,
      onSave: async (d) => {
        // quantity_was: what the form showed, so a sale made meanwhile isn't undone
        await api('/stock/' + item.id, {
          method: 'PUT',
          body: { ...d, quantity_was: item.quantity },
        });
        toast('Product updated');
        load();
      },
    });
  const openIn = (item) =>
    setModal({
      title: `Stock in: ${item.name}`,
      intro: `Currently ${item.quantity} ${item.unit} in stock.`,
      fields: tracks(item)
        ? [
            {
              name: 'serials',
              label: 'Serial numbers of new units (one per line)',
              type: 'textarea',
              rows: 5,
              required: true,
              full: true,
            },
            { name: 'reason', label: 'Reason', type: 'select', options: IN_REASONS },
          ]
        : [
            { name: 'qty', label: 'Quantity', type: 'number', step: 'any', min: 0, required: true },
            { name: 'reason', label: 'Reason', type: 'select', options: IN_REASONS },
          ],
      onSave: async ({ qty, reason, serials }) => {
        await api(`/stock/${item.id}/adjust`, {
          method: 'POST',
          body: { change: tracks(item) ? 1 : +qty, reason, serials },
        });
        toast('Stock updated');
        load();
      },
    });
  const openOut = (item) => {
    if (tracks(item)) return setOutOf(item);
    setModal({
      title: `Stock out: ${item.name}`,
      intro: `Currently ${item.quantity} ${item.unit} in stock.${feature('sales') ? ' Use the Sales screen for sales so they appear on receipts and reports.' : ''}`,
      fields: [
        { name: 'qty', label: 'Quantity', type: 'number', step: 'any', min: 0, required: true },
        { name: 'reason', label: 'Reason', type: 'select', options: OUT_REASONS },
      ],
      initial: { reason: feature('sales') ? 'Damaged' : 'Sold' },
      onSave: async ({ qty, reason }) => {
        await api(`/stock/${item.id}/adjust`, { method: 'POST', body: { change: -qty, reason } });
        toast('Stock updated');
        load();
      },
    });
  };
  async function remove(item) {
    if (!await askConfirm(`Delete "${item.name}"? This cannot be undone.`)) return;
    try {
      await api('/stock/' + item.id, { method: 'DELETE' });
      toast('Product deleted');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const cols = 5 + (details ? 1 : 0) + (showCost ? 1 : 0) + (showPrice ? 1 : 0) + (showValue ? 1 : 0);

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search name, brand, model, specs…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {categories.length > 0 && (
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        {brandsInStock.length > 0 && (
          <select value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Brand">
            <option value="">All brands</option>
            {brandsInStock.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        )}
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All items</option>
          <option value="ok">In stock</option>
          <option value="low">Low</option>
          <option value="out">Out of stock</option>
          {details && (
            <>
              <option value="new">New</option>
              <option value="refurbished">Refurbished</option>
              <option value="used">Used</option>
            </>
          )}
        </select>
        {canExportStock(me) && (
          <>
            <button
              onClick={() => printStockList(shown, { shop, money, showCost, showPrice, filterLabel })}
              title="Print the products shown"
            >
              <Printer />
              Print
            </button>
            <button
              onClick={() => {
                exportStockXlsx(shown, { showCost, showPrice, filterLabel });
                toast(`${shown.length} product(s) exported to Excel`);
              }}
              title="Download the products shown as an Excel file"
              disabled={!shown.length}
            >
              <FileDown />
              Export to Excel
            </button>
          </>
        )}
        <button
          onClick={() => setSharing(true)}
          title="Send the products shown to WhatsApp as a chat message (no purchase prices)"
          disabled={!shown.length}
        >
          <Share2 />
          Share
        </button>
        {edit && (
          <button onClick={() => setImporting(true)}>
            <Upload />
            Import products
          </button>
        )}
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add product
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              {details && <th>Condition</th>}
              <th className="num">Qty</th>
              {showCost && <th className="num">Purchase price</th>}
              {showPrice && <th className="num">Selling price</th>}
              {showValue && <th className="num">Stock value</th>}
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <Empty cols={cols}>No products{edit ? '. Click “Add product”.' : '.'}</Empty>
            )}
            {shown.map((s) => (
              <tr key={s.id}>
                <td>
                  <span style={{ display: 'flex', alignItems: 'center' }}>
                    {details && s.image && <img className="item-thumb" src={s.image} alt="" />}
                    <span>
                      <b>{s.name}</b>
                      <span className="sub">
                        {[s.brand, s.model, s.sku].filter(Boolean).join(' · ')}
                        {tracks(s) && (
                          <>
                            {' '}
                            · <ScanLine size={12} /> serials
                          </>
                        )}
                        {feature('warranty') && s.warranty_months > 0 && (
                          <> · {s.warranty_months}m warranty</>
                        )}
                      </span>
                      {specLine(s) && <span className="sub">{specLine(s)}</span>}
                    </span>
                  </span>
                </td>
                <td>{s.category}</td>
                {details && <td>{CONDITION_LABEL[s.item_condition] || 'New'}</td>}
                <td className="num">
                  {s.quantity} {s.unit}
                </td>
                {showCost && <td className="num">{amount(s.cost_price)}</td>}
                {showPrice && <td className="num">{amount(s.unit_price)}</td>}
                {showValue && (
                  <td className="num">
                    {amount(s.quantity * ((showCost ? s.cost_price : s.unit_price) || 0))}
                  </td>
                )}
                <td>
                  <Badge status={s.status} />
                </td>
                <td className="actions">
                  {edit && (
                    <>
                      <button className="small" onClick={() => openIn(s)} title="Stock in">
                        <Plus />
                        In
                      </button>
                      <button className="small" onClick={() => openOut(s)} title="Stock out">
                        <Minus />
                        Out
                      </button>
                    </>
                  )}
                  {tracks(s) && (
                    <button
                      className="small"
                      onClick={() => setSerialsOf(s)}
                      title="Serial numbers"
                    >
                      <ScanLine />
                    </button>
                  )}
                  <button className="small" onClick={() => setHistoryOf(s)} title="History">
                    <History />
                  </button>
                  {edit && (
                    <>
                      <button className="small" onClick={() => openEdit(s)} title="Edit">
                        <Pencil />
                      </button>
                      {canDelete(me) && (
                        <button className="small danger" onClick={() => remove(s)} title="Delete">
                          <Trash2 />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(showCost || currency) && (
        <p className="hint" style={{ marginTop: 8 }}>
          {currency && `Amounts in ${currency}. `}
          {showCost && 'Stock value uses purchase price.'}
        </p>
      )}
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {historyOf && <MovementHistory item={historyOf} onClose={() => setHistoryOf(null)} />}
      {importing && <ImportProducts onClose={() => setImporting(false)} onDone={load} />}
      {serialsOf && (
        <SerialList
          item={serialsOf}
          edit={edit}
          onClose={() => {
            setSerialsOf(null);
            load();
          }}
        />
      )}
      {sharing && (
        <ShareStock
          rows={shown}
          shop={shop}
          money={money}
          showPrice={showPrice}
          onClose={() => setSharing(false)}
          toast={toast}
        />
      )}
      {outOf && (
        <SerialStockOut
          item={outOf}
          onClose={() => setOutOf(null)}
          onDone={() => {
            setOutOf(null);
            toast('Stock updated');
            load();
          }}
        />
      )}
    </section>
  );
}

/**
 * Stock as a plain chat message for WhatsApp: name, details, selling price and quantity.
 * Purchase (cost) prices are never put in it.
 */
export function stockMessage(rows, { shop, money, prices, qty, inStockOnly }) {
  const list = rows.filter((s) => !inStockOnly || Number(s.quantity) > 0);
  const groups = new Map();
  for (const s of list) {
    const c = s.category || 'Other';
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(s);
  }
  const line = (s) => {
    const name = [s.brand && !s.name.toLowerCase().includes(s.brand.toLowerCase()) ? s.brand : '', s.name, s.model]
      .filter(Boolean)
      .join(' ');
    const specs = [s.cpu, s.ram, s.storage, s.screen, s.color].filter(Boolean).join(', ');
    const cond = s.item_condition && s.item_condition !== 'new' ? CONDITION_LABEL[s.item_condition] || s.item_condition : '';
    let t = '• ' + name;
    if (specs) t += ' (' + specs + ')';
    if (cond) t += ' · ' + cond;
    if (prices && Number(s.unit_price) > 0) t += ' — *' + money(s.unit_price) + '*';
    if (qty) t += ' · ' + Number(s.quantity || 0) + ' ' + (s.unit || 'pcs') + (Number(s.quantity) > 0 ? '' : ' (out of stock)');
    else if (Number(s.quantity) <= 0) t += ' (out of stock)';
    return t;
  };
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const out = [`*${shop?.shop_name || 'Our'} stock* · ${date}`, ''];
  for (const [c, items] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (groups.size > 1) out.push('*' + c + '*');
    out.push(...items.map(line), '');
  }
  if (shop?.shop_phone) out.push('Call / WhatsApp: ' + shop.shop_phone);
  return { text: out.join('\n').trim(), count: list.length };
}

function ShareStock({ rows, shop, money, showPrice, onClose, toast }) {
  const [opts, setOpts] = useState({ prices: showPrice, qty: true, inStockOnly: true });
  const built = useMemo(() => stockMessage(rows, { shop, money, ...opts }), [rows, shop, money, opts]);
  const [text, setText] = useState(null); // null = follow the options; a string once the user edits it
  const msg = text ?? built.text;
  const tick = (k) => (e) => {
    setOpts((o) => ({ ...o, [k]: e.target.checked }));
    setText(null);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg);
      toast('Copied · paste it in WhatsApp');
    } catch {
      toast('Could not copy: select the text and copy it');
    }
  };
  const whatsapp = () => window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  const share = () => navigator.share({ text: msg }).catch(() => {});
  return (
    <Modal wide title="Share stock on WhatsApp" onClose={onClose}>
      <p className="hint">
        {built.count} product(s) from the list shown (use the search and filters to choose). Purchase prices are
        never included. You can change the message before sending.
      </p>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap', margin: '8px 0' }}>
        {showPrice && (
          <label className="check">
            <input type="checkbox" checked={opts.prices} onChange={tick('prices')} /> Selling prices
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={opts.qty} onChange={tick('qty')} /> Quantities
        </label>
        <label className="check">
          <input type="checkbox" checked={opts.inStockOnly} onChange={tick('inStockOnly')} /> Only products in stock
        </label>
      </div>
      <textarea
        value={msg}
        onChange={(e) => setText(e.target.value)}
        rows={14}
        style={{ width: '100%', fontFamily: 'inherit' }}
        aria-label="Message"
      />
      {msg.length > 3500 && (
        <p className="hint">
          This message is long: if WhatsApp opens empty, use Copy and paste it into the chat.
        </p>
      )}
      <div className="row end" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button onClick={onClose}>Close</button>
        <button onClick={copy} disabled={!msg.trim()}>
          <Copy /> Copy
        </button>
        {typeof navigator !== 'undefined' && navigator.share && (
          <button onClick={share} disabled={!msg.trim()}>
            <Share2 /> Share…
          </button>
        )}
        <button className="primary" onClick={whatsapp} disabled={!msg.trim()}>
          <MessageCircle /> Send on WhatsApp
        </button>
      </div>
    </Modal>
  );
}

function SerialStockOut({ item, onClose, onDone }) {
  const [list, setList] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [reason, setReason] = useState('Damaged');
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/catalog/${item.id}/serials`)
      .then(setList)
      .catch(() => {});
  }, [item.id]);
  async function save() {
    try {
      await api(`/stock/${item.id}/adjust`, {
        method: 'POST',
        body: { change: -1, serial_ids: chosen, reason },
      });
      onDone();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <Modal title={`Stock out: ${item.name}`} onClose={onClose}>
      <p className="hint">
        Choose the unit(s) leaving stock. For sales, use the Sales screen instead.
      </p>
      <div className="serial-pick">
        {list.length === 0 && <p className="hint">No serial numbers in stock.</p>}
        {list.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              checked={chosen.includes(s.id)}
              onChange={() =>
                setChosen((c) => (c.includes(s.id) ? c.filter((x) => x !== s.id) : [...c, s.id]))
              }
            />
            <b>{s.serial}</b>
          </label>
        ))}
      </div>
      <label>
        Reason
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          {OUT_REASONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <p className="error">{error}</p>
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!chosen.length} onClick={save}>
          Remove {chosen.length || ''} unit(s)
        </button>
      </div>
    </Modal>
  );
}

function SerialList({ item, edit, onClose }) {
  const { toast } = useApp();
  const [rows, setRows] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      api(`/stock/${item.id}/serials`)
        .then(setRows)
        .catch(() => setRows([])),
    [item.id],
  );
  useEffect(() => {
    load();
  }, [load]);
  const inStock = (rows || []).filter((r) => r.status === 'in_stock').length;
  const missing = Math.max(0, Math.floor(item.quantity) - inStock);

  async function register() {
    setError('');
    try {
      const r = await api(`/stock/${item.id}/serials`, { method: 'POST', body: { serials: text } });
      toast(`${r.added} serial(s) registered`);
      setText('');
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <Modal wide title={`Serial numbers · ${item.name}`} onClose={onClose}>
      <p className="hint">
        {inStock} in stock with serial numbers
        {missing > 0 ? ` · ${missing} unit(s) have no serial yet` : ''}.
      </p>
      {edit && missing > 0 && (
        <div
          className="card"
          style={{ marginBottom: 12, boxShadow: 'none', border: '1px solid var(--border)' }}
        >
          <label style={{ marginTop: 0 }}>
            Register serials for units already in stock (one per line, up to {missing})
            <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="error">{error}</p>
          <button className="primary small" onClick={register} disabled={!text.trim()}>
            Register
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Serial</th>
              <th>Status</th>
              <th>Added</th>
              <th>Source</th>
              <th>Sold</th>
            </tr>
          </thead>
          <tbody>
            {rows?.length === 0 && <Empty cols={5}>No serial numbers yet.</Empty>}
            {rows?.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{r.serial}</b>
                </td>
                <td>
                  <Badge status={r.status} />
                  {r.notes && <span className="sub">{r.notes}</span>}
                </td>
                <td>{r.added_at?.slice(0, 10)}</td>
                <td>{r.source}</td>
                <td>
                  {r.receipt_no ? `${r.receipt_no} · ${r.customer_name || ''}` : '—'}
                  <span className="sub">{r.sold_at?.slice(0, 10)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row end">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function MovementHistory({ item, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api(`/stock/${item.id}/movements`)
      .then(setRows)
      .catch(() => setRows([]));
  }, [item.id]);
  return (
    <Modal wide title={`History: ${item.name}`} onClose={onClose}>
      <p className="hint">
        Now {item.quantity} {item.unit}. Showing the latest 200 changes.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th className="num">Change</th>
              <th className="num">Qty after</th>
              <th>Reason</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {rows?.length === 0 && <Empty cols={5}>No changes recorded yet.</Empty>}
            {rows?.map((m) => (
              <tr key={m.id}>
                <td>{m.at}</td>
                <td className={`num ${m.change > 0 ? 'pos' : 'neg'}`}>
                  {m.change > 0 ? '+' : ''}
                  {m.change}
                </td>
                <td className="num">{m.qty_after}</td>
                <td>{m.reason}</td>
                <td>{m.user_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row end">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

/** Bulk import from a JSON product file: choose file → preview → import. */
/* ---------- Excel import ---------- */
// Template columns: [header, product field, width, example]
const IMPORT_COLUMNS = [
  ['Product name', 'name', 34, 'HP EliteBook 840 G5'],
  ['SKU / code', 'sku', 14, 'HP-840G5-01'],
  ['Category', 'category', 16, 'Laptops'],
  ['Brand', 'brand', 12, 'HP'],
  ['Model', 'model', 16, 'EliteBook 840 G5'],
  ['Condition', 'condition', 12, 'refurbished'],
  ['Quantity', 'quantity', 10, 3],
  ['Unit', 'unit', 8, 'pcs'],
  ['Selling price', 'price', 14, 450000],
  ['Purchase price', 'cost_price', 14, 380000],
  ['Low stock alert', 'low_threshold', 14, 1],
  ['Warranty (months)', 'warranty_months', 16, 3],
  ['Device type', 'device_type', 14, 'Laptop'],
  ['Processor (CPU)', 'cpu', 18, 'Intel Core i5 8th gen'],
  ['RAM', 'ram', 8, '8GB'],
  ['Storage', 'storage', 12, '256GB SSD'],
  ['Screen size', 'screen', 12, '14"'],
  ['Color', 'color', 10, 'Silver'],
  ['Other specifications', 'specs', 28, 'Backlit keyboard, fingerprint'],
  ['Description', 'description', 34, 'Clean business laptop, charger included'],
  ['Image URL', 'image_url', 30, ''],
];
// Other header spellings people use (compared without spaces/punctuation, lower case)
const HEADER_ALIASES = {
  name: ['name', 'product', 'productname', 'title', 'item', 'itemname', 'productitem'],
  sku: ['sku', 'skucode', 'code', 'productcode', 'itemcode', 'barcode', 'ref', 'reference'],
  category: ['category', 'categories', 'group'],
  brand: ['brand', 'make', 'manufacturer'],
  model: ['model'],
  condition: ['condition', 'state'],
  quantity: ['quantity', 'qty', 'stock', 'instock', 'quantityinstock', 'count'],
  unit: ['unit', 'units', 'uom'],
  price: ['price', 'sellingprice', 'saleprice', 'unitprice', 'retailprice', 'priceperunit'],
  cost_price: ['purchaseprice', 'cost', 'costprice', 'buyingprice', 'buyprice'],
  low_threshold: [
    'lowstockalert',
    'lowstock',
    'alertat',
    'lowlevel',
    'reorderlevel',
    'minqty',
    'minimumqty',
    'minstock',
  ],
  warranty_months: ['warrantymonths', 'warranty'],
  device_type: ['devicetype', 'type'],
  cpu: ['processorcpu', 'processor', 'cpu'],
  ram: ['ram', 'memory'],
  storage: ['storage', 'rom', 'disk', 'harddisk', 'ssd', 'hdd'],
  screen: ['screensize', 'screen', 'display', 'size'],
  color: ['color', 'colour'],
  specs: ['otherspecifications', 'specifications', 'specs', 'otherspecs', 'features'],
  description: ['description', 'details', 'notes'],
  image_url: ['imageurl', 'image', 'photo', 'picture', 'imagelink', 'photourl'],
};
const normHeader = (h) =>
  String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const DEVICE_WORDS = [
  ['computer', /laptop|computer|desktop|notebook|\bpc\b|macbook/i],
  ['phone', /phone|mobile|smartphone/i],
  ['tablet', /tablet|ipad/i],
  ['watch', /watch/i],
  ['screen', /\btv\b|monitor|screen|television|display/i],
  ['other', /other|electronic/i],
];
const deviceOf = (v) => (v ? DEVICE_WORDS.find(([, re]) => re.test(v))?.[0] || 'other' : '');

/** Excel rows → { products: [...] } for the importer. The header row can be anywhere in the first 10 rows. */
function rowsToProducts(rows) {
  const lookup = {};
  for (const [field, names] of Object.entries(HEADER_ALIASES))
    for (const n of names) lookup[n] = field;
  let headerAt = -1;
  let map = [];
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const m = rows[i].map((h) => lookup[normHeader(h)] || null);
    if (m.includes('name')) {
      headerAt = i;
      map = m;
      break;
    }
  }
  if (headerAt < 0)
    throw new Error('No "Product name" column found. Download the template to see the columns.');
  const used = new Set();
  map = map.map((f) => (f && !used.has(f) ? (used.add(f), f) : null)); // first column wins if a header repeats
  const num = (v) => {
    const n = Number(
      String(v)
        .replace(/[, ]/g, '')
        .replace(/[^0-9.-]/g, ''),
    );
    return Number.isFinite(n) ? n : undefined;
  };
  const products = rows
    .slice(headerAt + 1)
    .map((r) => {
      const p = {};
      map.forEach((f, i) => {
        if (f && r[i] !== undefined && r[i] !== '') p[f] = r[i];
      });
      for (const k of ['quantity', 'price', 'cost_price', 'low_threshold', 'warranty_months'])
        if (p[k] !== undefined) p[k] = num(p[k]);
      if (p.device_type) p.device_type = deviceOf(p.device_type);
      if (p.condition)
        p.condition = String(p.condition)
          .toLowerCase()
          .replace(/^refurb.*/, 'refurbished');
      return p;
    })
    .filter((p) => Object.keys(p).length > 0);
  if (!products.length) throw new Error('The sheet has a header row but no products under it.');
  return { products, columns: map.filter(Boolean) };
}

/**
 * The products shown, as an Excel file. Same columns as the import template (so it can be edited and imported
 * into another shop), plus serial count, status and stock value. Purchase price only for admins.
 */
function exportStockXlsx(rows, { showCost, showPrice = true, filterLabel }) {
  const cols = IMPORT_COLUMNS.filter(
    ([, f]) =>
      f !== 'image_url' && (showCost || f !== 'cost_price') && (showPrice || f !== 'price'),
  );
  const device = Object.fromEntries(DEVICE_OPTIONS);
  const cell = (s, f) => {
    switch (f) {
      case 'price':
        return Number(s.unit_price || 0);
      case 'cost_price':
        return Number(s.cost_price || 0);
      case 'condition':
        return s.item_condition || 'new';
      case 'description':
        return s.store_description || '';
      case 'device_type':
        return s.device_type ? device[s.device_type] || s.device_type : '';
      case 'quantity':
      case 'low_threshold':
      case 'warranty_months':
        return Number(s[f] || 0);
      default:
        return s[f] ?? '';
    }
  };
  const value = (s) =>
    showCost || showPrice
      ? Number(s.quantity || 0) * Number((showCost ? s.cost_price : s.unit_price) || 0)
      : '';
  const head = [
    ...cols.map((c) => c[0]),
    'Status',
    showCost ? 'Stock value (purchase)' : showPrice ? 'Stock value (selling)' : 'Stock value',
  ];
  const body = rows.map((s) => [
    ...cols.map(([, f]) => cell(s, f)),
    { ok: 'In stock', low: 'Low', out: 'Out of stock' }[s.status] || s.status || '',
    value(s),
  ]);
  const total = head.map(() => '');
  total[0] = `TOTAL (${rows.length} products)`;
  total[cols.findIndex(([, f]) => f === 'quantity')] = rows.reduce(
    (t, s) => t + Number(s.quantity || 0),
    0,
  );
  if (showCost || showPrice) total[head.length - 1] = rows.reduce((t, s) => t + value(s), 0);
  const date = new Date().toLocaleDateString('en-CA');
  downloadBlob(
    writeXlsx([head, ...body, [], total], {
      sheetName: 'Stock',
      widths: [...cols.map((c) => c[2]), 12, 20],
    }),
    `Stock list ${date}${filterLabel ? ' - ' + filterLabel.replace(/[\\/:*?"<>|“”]+/g, '') : ''}.xlsx`,
  );
}

function downloadTemplate() {
  const rows = [IMPORT_COLUMNS.map((c) => c[0]), IMPORT_COLUMNS.map((c) => c[3])];
  downloadBlob(
    writeXlsx(rows, { sheetName: 'Products', widths: IMPORT_COLUMNS.map((c) => c[2]) }),
    'products-import-template.xlsx',
  );
}

function ImportProducts({ onClose, onDone }) {
  const { money, toast, shop } = useApp();
  const [data, setData] = useState(null);
  const [fileName, setFileName] = useState('');
  const [opts, setOpts] = useState({
    quantity: 0,
    convert_usd: false,
    usd_rate: 1450,
    on_store: shop?.store_auto !== false,
  });
  const [columns, setColumns] = useState([]);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const set = (k, v) => {
    setOpts((o) => ({ ...o, [k]: v }));
    setPlan(null);
  };

  async function preview(d = data, o = opts) {
    if (!d) return;
    setError('');
    setBusy(true);
    try {
      setPlan(
        await api('/stock/import', { method: 'POST', body: { ...o, data: d, preview: true } }),
      );
    } catch (e) {
      setError(e.message);
      setPlan(null);
    } finally {
      setBusy(false);
    }
  }

  async function pickFile(file) {
    setError('');
    setPlan(null);
    setResult(null);
    if (!file) return;
    setFileName(file.name);
    setData(null);
    setColumns([]);
    if (!/\.xlsx$/i.test(file.name)) {
      return setError(
        /\.xls$/i.test(file.name)
          ? 'This is an old Excel file (.xls). Open it in Excel and use File → Save As → Excel Workbook (.xlsx), then choose it again.'
          : 'Only Excel files (.xlsx) can be imported.',
      );
    }
    try {
      const { products, columns: cols } = rowsToProducts(await readXlsx(file));
      setData({ products });
      setColumns(cols);
      preview({ products });
    } catch (e) {
      setError(e.message || 'Could not read this Excel file.');
    }
  }

  async function runImport() {
    setError('');
    setBusy(true);
    try {
      const r = await api('/stock/import', { method: 'POST', body: { ...opts, data } });
      setResult(r);
      toast(`${r.added} product(s) imported`);
      onDone();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const toAdd = plan?.filter((r) => !r.skip) ?? [];

  if (result) {
    return (
      <Modal title="Import finished" onClose={onClose}>
        <p>
          <b>{result.added}</b> product(s) added to stock.
        </p>
        {result.skipped.length > 0 && (
          <p className="hint">
            {result.skipped.length} skipped:{' '}
            {result.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}
          </p>
        )}
        {result.warnings.length > 0 && (
          <ul className="hint">
            {result.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        <div className="row end">
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal wide title="Import products" onClose={onClose}>
      <p className="hint">
        Choose an <b>Excel file (.xlsx)</b> with one product per row. The first row holds the column
        names: Product name, Category, Brand, Quantity, Selling price, RAM, Storage… Only “Product
        name” is required. Products already in stock (same name or SKU) are skipped, so importing
        the same file twice is safe.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" onClick={downloadTemplate}>
          <Download />
          Download Excel template
        </button>
      </div>
      <label>
        Excel file
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => pickFile(e.target.files[0])}
        />
      </label>
      {columns.length > 0 && (
        <p className="hint">
          <FileSpreadsheet size={14} /> {fileName}: {data?.products.length} row(s). Columns used:{' '}
          {columns.map((c) => IMPORT_COLUMNS.find((x) => x[1] === c)?.[0] || c).join(', ')}
        </p>
      )}
      {fileName && !error && !plan && busy && <p className="hint">Reading {fileName}…</p>}
      <div className="grid2">
        <label>
          Quantity when the column is empty
          <input
            type="number"
            min="0"
            step="any"
            value={opts.quantity}
            onChange={(e) => set('quantity', e.target.value)}
          />
        </label>
        <label>
          USD → RWF rate
          <input
            type="number"
            min="0"
            step="any"
            value={opts.usd_rate}
            disabled={!opts.convert_usd}
            onChange={(e) => set('usd_rate', e.target.value)}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={opts.convert_usd}
            onChange={(e) => set('convert_usd', e.target.checked)}
          />
          Prices under 10,000 are in USD, convert them
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={opts.on_store}
            onChange={(e) => set('on_store', e.target.checked)}
          />
          List priced products on the online store
        </label>
      </div>
      {data && !plan && !busy && (
        <div className="row">
          <button onClick={() => preview()}>Refresh preview</button>
        </div>
      )}

      {plan && (
        <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto', margin: '12px 0' }}>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th className="num">Price</th>
                <th className="num">Qty</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {plan.map((r) => (
                <tr key={r.sku + r.name} style={r.skip ? { opacity: 0.55 } : undefined}>
                  <td>
                    {r.name}
                    {!r.has_image && !r.skip && <span className="tag">No photo</span>}
                  </td>
                  <td>{r.category || '—'}</td>
                  <td className="num">
                    {money(r.price)}
                    {r.original && r.original !== r.price ? (
                      <div className="hint" style={{ margin: 0 }}>
                        was {r.original}
                      </div>
                    ) : null}
                  </td>
                  <td className="num">{r.quantity}</td>
                  <td>
                    {r.skip ? (
                      <span className="badge disabled">{r.skip}</span>
                    ) : (
                      <span className="badge ok">{r.on_store ? 'New · on store' : 'New'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="error">{error}</p>
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !toAdd.length} onClick={runImport}>
          {busy && plan
            ? 'Importing… (downloading images)'
            : `Import ${toAdd.length || ''} product(s)`}
        </button>
      </div>
    </Modal>
  );
}

/** Prints the products currently shown on the Stock page as an A4 list. */
export function printStockList(rows, { shop, money, showCost, showPrice = true, filterLabel }) {
  const showValue = showCost || showPrice;
  const value = (s) => s.quantity * (showCost ? s.cost_price || 0 : s.unit_price || 0);
  const columns = [
    { label: '#', value: (s, i) => i + 1 },
    {
      label: 'Product',
      value: (s) => {
        const sub = [s.brand, s.model, s.sku].filter(Boolean).join(' · ');
        const spec = specLine(s);
        return `<b>${esc(s.name)}</b>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}${spec ? `<div class="sub">${esc(spec)}</div>` : ''}`;
      },
    },
    { label: 'Category', value: (s) => esc(s.category || '') },
    { label: 'Qty', num: true, value: (s) => `${esc(s.quantity)} ${esc(s.unit || '')}` },
    ...(showCost
      ? [{ label: 'Purchase price', num: true, value: (s) => esc(money(s.cost_price || 0)) }]
      : []),
    ...(showPrice
      ? [{ label: 'Selling price', num: true, value: (s) => esc(money(s.unit_price || 0)) }]
      : []),
    ...(showValue
      ? [{ label: 'Stock value', num: true, value: (s) => esc(money(value(s))) }]
      : []),
    {
      label: 'Status',
      value: (s) => esc({ ok: 'In stock', low: 'Low', out: 'Out' }[s.status] || s.status),
    },
  ];
  const footer = columns.map(() => '');
  footer[1] = `${rows.length} product(s)`;
  footer[3] = esc(rows.reduce((t, s) => t + Number(s.quantity || 0), 0));
  if (showValue) footer[columns.length - 2] = esc(money(rows.reduce((t, s) => t + value(s), 0)));
  printList({
    shop,
    title: 'STOCK LIST',
    subtitle: filterLabel,
    fileName: `Stock list ${new Date().toLocaleDateString('en-CA')}`,
    columns,
    rows,
    footer,
    note: `Stock value uses ${showCost ? 'purchase' : 'selling'} price.`,
  });
}
