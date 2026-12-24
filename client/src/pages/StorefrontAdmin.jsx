import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Plus,
  Pencil,
  ExternalLink,
  Image as ImageIcon,
  Store,
  EyeOff,
  AlertTriangle,
  PackageX,
  UploadCloud,
  Zap,
  Star,
  FileText,
  ShieldCheck,
  MessageSquareQuote,
  Check,
  Trash2,
  Reply,
  Gift,
} from 'lucide-react';
import SeasonSettings from '../components/SeasonSettings.jsx';
import { api, canEdit, isAdmin, useApp } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { useItemFields } from './Stock.jsx';
import { askConfirm } from '../dialog.jsx';

/** Business › Storefront: choose which stock items customers see on the online store. */
export default function StorefrontAdmin({ intent }) {
  const { me, money, toast, refresh, shop, reloadMe } = useApp();
  const [auto, setAuto] = useState(shop?.store_auto !== false);
  const [codes, setCodes] = useState(Boolean(shop?.customer_codes));
  useEffect(() => {
    setAuto(shop?.store_auto !== false);
    setCodes(Boolean(shop?.customer_codes));
  }, [shop]);
  const edit = canEdit(me, 'storefront');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(null);
  const addFields = useItemFields(false);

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
        title: 'Add product to the store',
        intro:
          'The product is added to your stock and, with “Show on online store” ticked, appears on the storefront straight away.',
        fields: addFields,
        initial: { on_store: true },
        onSave: async (d) => {
          await api('/stock', { method: 'POST', body: d });
          toast('Product added');
          load();
        },
      }),
    [addFields, toast, load],
  );

  useEffect(() => {
    if (!intent) return;
    if (intent.q) setQ(intent.q);
    if (intent.action === 'add' && edit) openAdd();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggle(item, field = 'on_store') {
    setBusy(item.id);
    try {
      const after = await api(`/stock/${item.id}/store`, {
        method: 'PUT',
        body: { [field]: !item[field] },
      });
      setRows((r) => r.map((x) => (x.id === item.id ? after : x)));
      toast(
        field === 'featured'
          ? after.featured
            ? `${item.name} is featured on the store`
            : `${item.name} is no longer featured`
          : after.on_store
            ? `${item.name} is now on the store`
            : `${item.name} is hidden from the store`,
      );
    } catch (e) {
      toast(e.message);
    }
    setBusy(null);
  }
  // holiday season (seasonal.js): the admin switches the sale on in Settings or here
  const [season, setSeason] = useState(null);
  const [seasonOpen, setSeasonOpen] = useState(false);
  useEffect(() => {
    api('/season')
      .then(setSeason)
      .catch(() => {});
  }, [seasonOpen]);
  const [pagesOpen, setPagesOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [pendingReviews, setPendingReviews] = useState(0);
  useEffect(() => {
    api('/reviews?status=pending')
      .then((r) => setPendingReviews(r.counts.pending || 0))
      .catch(() => {});
  }, [reviewsOpen]);
  // drafted product descriptions waiting for review (Storefront › Descriptions to review)
  const [drafts, setDrafts] = useState([]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  useEffect(() => {
    api('/store/description-drafts')
      .then(setDrafts)
      .catch(() => {});
  }, []);

  const openEdit = (item) =>
    setModal({
      title: 'Store listing · ' + item.name,
      initial: { ...item, sale_price: item.sale_price || '' },
      fields: [
        { name: 'image', label: 'Photo', type: 'image', full: true, imageMax: 720 },
        {
          name: 'store_description',
          label: 'Description for customers',
          type: 'textarea',
          rows: 5,
          full: true,
        },
        {
          name: 'compare_price',
          label: 'Price before discount',
          help: 'Optional. Shown crossed out on the store; the product joins the Flash sale.',
          type: 'number',
          full: true,
        },
        {
          name: 'sale_price',
          label: '🎄 Holiday sale price',
          type: 'number',
          full: true,
          help: `Normal price ${money(item.unit_price)}. Leave empty for no sale price. Customers see and pay it only while the holiday sale is switched on in Settings.`,
        },
      ],
      onSave: async (d) => {
        const body = {
          store_description: d.store_description,
          compare_price: d.compare_price ?? '',
          sale_price: d.sale_price ?? '',
        };
        if ((d.image || '') !== (item.image || '')) body.image = d.image || '';
        await api(`/stock/${item.id}/store`, { method: 'PUT', body });
        toast('Listing updated');
        load();
      },
    });

  async function bulk(on) {
    const hidden = rows.filter((r) => !r.on_store);
    const msg = on
      ? `Show all ${hidden.length} hidden product(s) on the online store? Products without a selling price stay hidden.`
      : 'Hide ALL products from the online store? Customers will see an empty store.';
    if (!await askConfirm(msg)) return;
    setBusy('bulk');
    try {
      const r = await api('/stock/store-bulk', { method: 'PUT', body: { on_store: on } });
      const skip = r.skipped.length
        ? ` · ${r.skipped.length} skipped (no selling price): ${r.skipped.map((x) => x.name).join(', ')}`
        : '';
      toast(
        (on ? `${r.changed} product(s) now on the store` : `${r.changed} product(s) hidden`) + skip,
      );
      load();
    } catch (e) {
      toast(e.message);
    }
    setBusy(null);
  }

  async function toggleAuto() {
    const next = !auto;
    setAuto(next);
    try {
      await api('/settings', { method: 'PUT', body: { store_auto: next } });
      toast(
        next ? 'New products will go on the store automatically' : 'New products will start hidden',
      );
      reloadMe?.();
    } catch (e) {
      setAuto(!next);
      toast(e.message);
    }
  }

  // customers' 6-digit sign-in codes by email (off: email + password only)
  async function toggleCodes() {
    const next = !codes;
    setCodes(next);
    try {
      await api('/settings', { method: 'PUT', body: { customer_codes: next } });
      toast(next ? 'Customers now get a sign-in code by email' : 'Customers sign in with email and password only');
      reloadMe?.();
    } catch (e) {
      setCodes(!next);
      toast(e.message);
    }
  }

  const live = rows.filter((r) => r.on_store);
  const onSale = live.filter((r) => r.sale_price > 0 && r.sale_price < r.unit_price).length;
  const hiddenCount = rows.filter((r) => !r.on_store).length;
  const noPrice = rows.filter((r) => !r.on_store && !(r.unit_price > 0)).length;
  const shown = rows.filter(
    (s) =>
      (!filter ||
        (filter === 'live'
          ? s.on_store
          : filter === 'hidden'
            ? !s.on_store
            : filter === 'featured'
              ? s.featured
              : filter === 'sale'
                ? s.sale_price > 0
                : s.status === filter)) &&
      (!q ||
        [s.name, s.sku, s.category, s.brand, s.model].some((x) =>
          (x || '').toLowerCase().includes(q.toLowerCase()),
        )),
  );

  return (
    <section>
      <div className="grid kpis">
        <Kpi
          icon={Store}
          tone="ok"
          label="Live on store"
          value={live.length}
          note="Customers can see these"
        />
        <Kpi
          icon={EyeOff}
          label="Hidden"
          value={rows.length - live.length}
          note="In your stock, not listed"
        />
        <Kpi
          icon={AlertTriangle}
          tone="warn"
          label="Low stock (listed)"
          value={live.filter((r) => r.status === 'low').length}
          note="Shown as “Only N left”"
        />
        <Kpi
          icon={PackageX}
          tone="bad"
          label="Out of stock (listed)"
          value={live.filter((r) => r.status === 'out').length}
          note="Shown, but can't be ordered"
        />
      </div>

      {edit && (
        <div className="card push-bar">
          <span className="ico tone-ok">
            <UploadCloud />
          </span>
          <div className="grow">
            <b>
              {hiddenCount === 0
                ? 'Everything in your stock is on the store'
                : `${hiddenCount} product(s) are not on the store yet`}
            </b>
            <small>
              {noPrice > 0
                ? `${noPrice} of them have no selling price and will stay hidden until you add one in Stock.`
                : 'Push all of them to the store in one click, or switch products on one by one below.'}
            </small>
          </div>
          <div className="push-actions">
            {hiddenCount > noPrice && (
              <button className="primary" disabled={busy === 'bulk'} onClick={() => bulk(true)}>
                <UploadCloud />
                Show all on store
              </button>
            )}
            {live.length > 0 && (
              <button disabled={busy === 'bulk'} onClick={() => bulk(false)}>
                <EyeOff />
                Hide all
              </button>
            )}
          </div>
          {isAdmin(me) && (
            <label className="push-auto">
              <button
                type="button"
                role="switch"
                aria-checked={auto}
                className={`switch-btn ${auto ? 'on' : ''}`}
                onClick={toggleAuto}
              >
                <span />
              </button>
              <span>
                <Zap />
                List new products automatically
                <small>New items with a selling price go straight onto the store</small>
              </span>
            </label>
          )}
          {isAdmin(me) && (
            <label className="push-auto">
              <button
                type="button"
                role="switch"
                aria-checked={codes}
                className={`switch-btn ${codes ? 'on' : ''}`}
                onClick={toggleCodes}
              >
                <span />
              </button>
              <span>
                <ShieldCheck />
                Sign-in codes for customers
                <small>
                  Customers get a 6-digit code by email to register and sign in. Off: email and
                  password only.
                </small>
              </span>
            </label>
          )}
        </div>
      )}

      {season && (
        <div className="card push-bar season-bar">
          <span className="ico tone-bad">
            <Gift />
          </span>
          <div className="grow">
            <b>
              🎄 Holiday season {season.active ? 'is on' : `${season.start} to ${season.end}`}
              {' · '}
              {season.sale_active ? 'holiday sale is LIVE' : season.sale ? 'sale starts with the season' : 'holiday sale is off'}
            </b>
            <small>
              {onSale} product(s) have a holiday sale price. Set one with <b>Listing</b> below.
              {season.sale_active ? ' Customers pay those prices now.' : ' Customers pay normal prices until the admin switches the sale on.'}
            </small>
          </div>
          {isAdmin(me) && (
            <div className="push-actions">
              <button className={season.sale ? '' : 'primary'} onClick={() => setSeasonOpen(true)}>
                <Gift />
                Holiday season settings
              </button>
            </div>
          )}
        </div>
      )}

      {edit && drafts.length > 0 && (
        <div className="card push-bar">
          <span className="ico tone-ok">
            <FileText />
          </span>
          <div className="grow">
            <b>{drafts.length} product descriptions ready to review</b>
            <small>
              Written from each product's own details, to help customers and Google. Nothing shows
              on the store until you approve it.
            </small>
          </div>
          <div className="push-actions">
            <button className="primary" onClick={() => setDraftsOpen(true)}>
              <FileText />
              Review descriptions
            </button>
          </div>
        </div>
      )}

      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search products…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All products</option>
          <option value="live">On the store</option>
          <option value="hidden">Hidden</option>
          <option value="featured">Featured</option>
          <option value="sale">With a holiday sale price</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
        </select>
        <a className="btn-link" href="/" target="_blank" rel="noreferrer">
          <ExternalLink />
          View store
        </a>
        <button onClick={() => setPagesOpen(true)}>
          <FileText />
          Store pages
        </button>
        <button onClick={() => setReviewsOpen(true)}>
          <MessageSquareQuote />
          Reviews
          {pendingReviews > 0 && <span className="count-pill">{pendingReviews} new</span>}
        </button>
        {canEdit(me, 'stock') && (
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
              <th className="num">Price</th>
              <th>Stock</th>
              <th>Listing</th>
              <th>On store</th>
              <th title="Featured products show first in the store's Hot picks">Featured</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <Empty cols={8}>No products here yet.</Empty>}
            {shown.map((s) => (
              <tr key={s.id}>
                <td>
                  <span style={{ display: 'flex', alignItems: 'center' }}>
                    {s.image ? (
                      <img className="item-thumb" src={s.image} alt="" />
                    ) : (
                      <span className="item-thumb empty-thumb">
                        <ImageIcon />
                      </span>
                    )}
                    <span>
                      <b>{s.name}</b>
                      <span className="sub">
                        {[s.brand, s.model, s.sku].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </span>
                </td>
                <td>{s.category}</td>
                <td className="num">
                  {money(s.unit_price)}
                  {s.sale_price > 0 && s.sale_price < s.unit_price && (
                    <span
                      className={`sub sale-price ${season?.sale_active ? 'live' : ''}`}
                      title={season?.sale_active ? 'Customers pay this now' : 'Used when the holiday sale is on'}
                    >
                      🎄 {money(s.sale_price)} (-{Math.round((1 - s.sale_price / s.unit_price) * 100)}%)
                    </span>
                  )}
                </td>
                <td>
                  <Badge status={s.status} />{' '}
                  <span className="sub">
                    {s.quantity} {s.unit}
                  </span>
                </td>
                <td>
                  {!s.image && <span className="tag warn-tag">No photo</span>}
                  {!s.store_description && <span className="tag">No description</span>}
                  {s.image && s.store_description && <span className="tag ok-tag">Complete</span>}
                </td>
                <td>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(s.on_store)}
                    aria-label={`Show ${s.name} on the store`}
                    className={`switch-btn ${s.on_store ? 'on' : ''}`}
                    disabled={!edit || busy === s.id}
                    onClick={() => toggle(s)}
                  >
                    <span />
                  </button>
                </td>
                <td>
                  <button
                    type="button"
                    className={`small star-btn ${s.featured ? 'on' : ''}`}
                    aria-pressed={Boolean(s.featured)}
                    aria-label={`Feature ${s.name} on the store`}
                    title={s.featured ? 'Featured: shown first in Hot picks' : 'Feature this product'}
                    disabled={!edit || busy === s.id || !s.on_store}
                    onClick={() => toggle(s, 'featured')}
                  >
                    <Star />
                  </button>
                </td>
                <td className="actions">
                  {edit && (
                    <button className="small" onClick={() => openEdit(s)} title="Edit listing">
                      <Pencil />
                      Listing
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Prices and stock come straight from Stock. Cost prices and serial numbers are never shown to
        customers.
      </p>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
      {pagesOpen && <StorePages edit={edit} onClose={() => setPagesOpen(false)} />}
      {seasonOpen && (
        <Modal wide title="🎄 Holiday season" onClose={() => setSeasonOpen(false)}>
          <SeasonSettings onSaved={setSeason} />
          <div className="row end">
            <button onClick={() => setSeasonOpen(false)}>Close</button>
          </div>
        </Modal>
      )}
      {reviewsOpen && <ReviewsManager edit={edit} onClose={() => setReviewsOpen(false)} />}
      {draftsOpen && (
        <DescriptionDrafts
          drafts={drafts}
          setDrafts={setDrafts}
          onClose={() => {
            setDraftsOpen(false);
            load();
          }}
        />
      )}
    </section>
  );
}

const PAGE_TABS = [
  ['faq', 'FAQ', '/faq'],
  ['about', 'About us', '/about'],
  ['contact', 'Contact us', '/contact'],
  ['delivery', 'Delivery', '/delivery'],
  ['returns', 'Returns & warranty', '/returns'],
  ['privacy', 'Privacy', '/privacy'],
  ['terms', 'Terms', '/terms'],
];

/** The text of the store's information pages (links in the store footer). */
/**
 * Review drafted product descriptions: edit any text, then approve (it goes on the store) or skip.
 * "Check" notes point at things to fix in the product itself (typos, duplicates, odd prices).
 */
function DescriptionDrafts({ drafts, setDrafts, onClose }) {
  const { money, toast } = useApp();
  const [text, setText] = useState(() => Object.fromEntries(drafts.map((d) => [d.id, d.draft])));
  const [busy, setBusy] = useState(false);
  const [onlyChecks, setOnlyChecks] = useState(false);
  const shown = drafts.filter((d) => !onlyChecks || d.check);

  async function send(body, msg) {
    setBusy(true);
    try {
      setDrafts(await api('/store/description-drafts', { method: 'POST', body }));
      toast(msg);
    } catch (e) {
      toast(e.message);
    }
    setBusy(false);
  }
  const approve = (list) =>
    send(
      { approve: list.map((d) => ({ id: d.id, description: text[d.id] })) },
      list.length === 1 ? 'Description is on the store' : `${list.length} descriptions are on the store`,
    );
  async function approveAll() {
    if (
      !(await askConfirm(
        `Put all ${shown.length} descriptions shown on the store?\n\nRead them first: each one is written only from what the product record says, and some products have notes about things to fix.`,
      ))
    )
      return;
    approve(shown);
  }

  return (
    <Modal wide title={`Descriptions to review (${drafts.length})`} onClose={onClose}>
      <p className="hint" style={{ marginTop: 0 }}>
        Each description uses only the details already in the product (name, brand, processor, RAM,
        storage, screen, condition). Edit any text before approving. Notes marked ⚠ are things to
        fix in the product itself on the Stock page.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" checked={onlyChecks} onChange={(e) => setOnlyChecks(e.target.checked)} />
          <span>Only products with a note ({drafts.filter((d) => d.check).length})</span>
        </label>
        <span className="grow" />
        {shown.length > 0 && (
          <button className="primary" disabled={busy} onClick={approveAll}>
            Approve all {shown.length} shown
          </button>
        )}
      </div>
      {drafts.length === 0 && <p className="hint">All done. Every description has been reviewed.</p>}
      <div className="desc-drafts">
        {shown.map((d) => (
          <article key={d.id} className="desc-draft">
            <div className="desc-draft-head">
              {d.image ? <img src={d.image} alt="" /> : <span className="desc-draft-noimg">No photo</span>}
              <div className="grow">
                <b>{d.name}</b>
                <small>
                  {[d.category, money(d.price), !d.on_store && 'not on the store'].filter(Boolean).join(' · ')}
                </small>
              </div>
            </div>
            {d.check && <p className="desc-draft-check">⚠ {d.check}</p>}
            {d.renamed && (
              <p className="desc-draft-check">⚠ This product was renamed after the draft was written: read it carefully.</p>
            )}
            {d.current && (
              <p className="hint" style={{ margin: '0 0 6px' }}>
                <b>Current description:</b> {d.current}
              </p>
            )}
            <textarea
              rows={3}
              value={text[d.id] ?? ''}
              onChange={(e) => setText((t) => ({ ...t, [d.id]: e.target.value }))}
            />
            <div className="row end" style={{ gap: 8 }}>
              <button
                className="small"
                disabled={busy}
                onClick={() => send({ skip: [d.id] }, 'Skipped')}
              >
                Skip
              </button>
              <button
                className="small primary"
                disabled={busy || !String(text[d.id] || '').trim()}
                onClick={() => approve([d])}
              >
                Approve
              </button>
            </div>
          </article>
        ))}
      </div>
    </Modal>
  );
}

/** Storefront › Reviews: approve customer reviews before they show on the store, reply, hide or delete. */
function ReviewsManager({ edit, onClose }) {
  const { toast } = useApp();
  const [status, setStatus] = useState('pending');
  const [d, setD] = useState(null);
  const [replying, setReplying] = useState(null);

  const load = useCallback(
    () =>
      api('/reviews?status=' + status)
        .then(setD)
        .catch((e) => toast(e.message)),
    [status, toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function update(r, body, msg) {
    try {
      await api('/reviews/' + r.id, { method: 'PUT', body });
      toast(msg);
      load();
    } catch (e) {
      toast(e.message);
    }
  }
  async function remove(r) {
    if (!(await askConfirm(`Delete the review by ${r.name}?`))) return;
    try {
      await api('/reviews/' + r.id, { method: 'DELETE' });
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const c = d?.counts || {};
  return (
    <Modal title="Customer reviews" wide onClose={onClose}>
      <p className="hint">
        Reviews show on the store only after you approve them. Good reviews build trust with
        customers who have never visited the shop; a polite reply to a bad one does too.
      </p>
      <div className="segmented" style={{ margin: '10px 0 14px' }}>
        {[
          ['pending', 'Waiting'],
          ['approved', 'Approved'],
          ['hidden', 'Hidden'],
        ].map(([id, label]) => (
          <button key={id} className={status === id ? 'on' : ''} onClick={() => setStatus(id)}>
            {label} ({c[id] || 0})
          </button>
        ))}
      </div>
      {!d ? (
        <p className="hint">Loading…</p>
      ) : d.reviews.length === 0 ? (
        <p className="hint">No reviews here.</p>
      ) : (
        <ul className="review-admin">
          {d.reviews.map((r) => (
            <li key={r.id} className="card">
              <div className="review-admin-head">
                <span className="review-stars" aria-label={`${r.rating} out of 5 stars`}>
                  {'★'.repeat(r.rating)}
                  <span>{'★'.repeat(5 - r.rating)}</span>
                </span>
                <b>{r.name}</b>
                <small>
                  on {r.product || 'a removed product'} · {r.created_at.slice(0, 16)}
                </small>
              </div>
              {r.comment ? <p>{r.comment}</p> : <p className="hint">(stars only, no comment)</p>}
              {r.reply && (
                <p className="review-reply">
                  <b>Your reply:</b> {r.reply}
                </p>
              )}
              {edit && (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {r.status !== 'approved' && (
                    <button className="primary small" onClick={() => update(r, { status: 'approved' }, 'Review approved: it shows on the store')}>
                      <Check />
                      Approve
                    </button>
                  )}
                  {r.status !== 'hidden' && (
                    <button className="small" onClick={() => update(r, { status: 'hidden' }, 'Review hidden')}>
                      <EyeOff />
                      Hide
                    </button>
                  )}
                  <button className="small" onClick={() => setReplying(r)}>
                    <Reply />
                    {r.reply ? 'Edit reply' : 'Reply'}
                  </button>
                  <button className="small ghost" onClick={() => remove(r)} aria-label="Delete review">
                    <Trash2 />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {replying && (
        <FormModal
          title={`Reply to ${replying.name}`}
          intro="Your reply shows under the review on the store. Empty = no reply."
          fields={[{ name: 'reply', label: 'Reply', type: 'textarea', full: true }]}
          initial={{ reply: replying.reply || '' }}
          submitLabel="Save reply"
          onClose={() => setReplying(null)}
          onSave={async (v) => {
            await api('/reviews/' + replying.id, { method: 'PUT', body: { reply: v.reply } });
            toast('Reply saved');
            load();
          }}
        />
      )}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function StorePages({ edit, onClose }) {
  const { toast } = useApp();
  const [tab, setTab] = useState('faq');
  const [pages, setPages] = useState(null);
  const [defaults, setDefaults] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/store-pages')
      .then((r) => {
        setPages(r.pages);
        setDefaults(r.defaults);
      })
      .catch((e) => setError(e.message));
  }, []);
  async function save() {
    setBusy(true);
    setError('');
    try {
      const r = await api('/store-pages', { method: 'PUT', body: pages });
      setPages(r.pages);
      toast('Store pages saved');
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  const current = PAGE_TABS.find((t) => t[0] === tab);
  return (
    <Modal wide title="Store pages" onClose={onClose}>
      <p className="hint" style={{ marginTop: 0 }}>
        These pages are linked in the store footer. Start a line with <b>## </b> for a heading and{' '}
        <b>- </b> for a bullet point; leave an empty line between paragraphs.
        {tab === 'faq' && (
          <>
            {' '}
            In the FAQ, start each question with <b>Q: </b> and write its answer on the next lines.
          </>
        )}
        {tab === 'contact' && ' The shop phone, WhatsApp, email and address are added under it.'}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {PAGE_TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`small ${tab === k ? 'primary' : ''}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {!pages ? (
        <p className="hint">Loading…</p>
      ) : (
        <>
          <textarea
            rows={16}
            style={{ width: '100%', fontFamily: 'inherit' }}
            value={pages[tab] || ''}
            readOnly={!edit}
            onChange={(e) => setPages((p) => ({ ...p, [tab]: e.target.value }))}
          />
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <a className="btn-link" href={current[2]} target="_blank" rel="noreferrer">
              <ExternalLink />
              Open {current[2]}
            </a>
            {edit && pages[tab] !== defaults[tab] && (
              <button
                type="button"
                className="small"
                onClick={() => setPages((p) => ({ ...p, [tab]: defaults[tab] }))}
              >
                Back to the original text
              </button>
            )}
          </div>
        </>
      )}
      <p className="error">{error}</p>
      <div className="row end">
        <button onClick={onClose}>{edit ? 'Cancel' : 'Close'}</button>
        {edit && (
          <button className="primary" disabled={!pages || busy} onClick={save}>
            Save
          </button>
        )}
      </div>
    </Modal>
  );
}

function Kpi({ icon: Icon, label, value, note, tone = '' }) {
  return (
    <div className="card kpi-plain">
      <div className="label">
        <span className={`ico tone-${tone}`}>
          <Icon />
        </span>
        {label}
      </div>
      <div className="value">{value}</div>
      <div className="note">{note}</div>
    </div>
  );
}
