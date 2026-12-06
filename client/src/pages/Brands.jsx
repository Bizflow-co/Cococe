import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Search } from 'lucide-react';
import { api, canEdit, useApp, canDelete } from '../lib.js';
import { FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const FIELDS = [
  {
    name: 'name',
    label: 'Brand name',
    required: true,
    full: true,
    placeholder: 'e.g. HP, Dell, TP-Link',
  },
  {
    name: 'logo',
    label: 'Logo (optional)',
    type: 'image',
    full: true,
    imageMax: 400,
    help: 'Shown on the online store in “Shop by brand”. A logo on a white or clear background works best.',
  },
];

/** Product brands: a name and an optional logo, used on products, trade-ins and the online store. */
export default function Brands({ intent }) {
  const { me, toast } = useApp();
  const edit = canEdit(me, 'stock');
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);

  const load = useCallback(
    () =>
      api('/brands')
        .then(setRows)
        .catch((e) => {
          toast(e.message);
          setRows([]);
        }),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const openAdd = useCallback(
    () =>
      setModal({
        title: 'Add brand',
        fields: FIELDS,
        submitLabel: 'Add brand',
        onSave: async (d) => {
          await api('/brands', { method: 'POST', body: d });
          toast('Brand added');
          load();
        },
      }),
    [toast, load],
  );
  useEffect(() => {
    if (intent?.action === 'add' && edit) openAdd();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = (b) =>
    setModal({
      title: 'Update ' + b.name,
      fields: FIELDS,
      initial: b,
      intro: b.products ? `Renaming changes the brand on all ${b.products} product(s).` : undefined,
      onSave: async (d) => {
        try {
          await api('/brands/' + b.id, { method: 'PUT', body: d });
          toast('Brand updated');
        } catch (e) {
          // Renamed to a brand that already exists (e.g. "Hp" → "HP"): offer to merge the two.
          if (!e.message.startsWith('There is already a brand')) throw e;
          if (
            !await askConfirm(
              `${e.message}. Merge "${b.name}" into it? Its ${b.products} product(s) move there and "${b.name}" is removed.`,
            )
          )
            throw e;
          await api('/brands/' + b.id, { method: 'PUT', body: { ...d, merge: true } });
          toast('Brands merged');
        }
        load();
      },
    });

  async function remove(b) {
    const msg = b.products
      ? `Delete "${b.name}"? Its ${b.products} product(s) are kept but will have no brand.`
      : `Delete "${b.name}"?`;
    if (!await askConfirm(msg)) return;
    try {
      await api('/brands/' + b.id, { method: 'DELETE' });
      toast('Brand deleted');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const shown = (rows || []).filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search brands…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add brand
          </button>
        )}
      </div>
      <p className="hint" style={{ marginBottom: 12 }}>
        Choose a brand when you add a product. Brands typed on older products are added here
        automatically.
      </p>
      {rows && shown.length === 0 && (
        <div className="card">
          <p className="hint" style={{ margin: 0 }}>
            {q
              ? 'No brand matches your search.'
              : `No brands yet${edit ? '. Click “Add brand”.' : '.'}`}
          </p>
        </div>
      )}
      <div className="cat-grid brand-grid">
        {shown.map((b) => (
          <article key={b.id} className="cat-card">
            <div className="cat-card-img brand-logo">
              {b.logo ? <img src={b.logo} alt="" /> : <span className="brand-word">{b.name}</span>}
            </div>
            <div className="cat-card-body">
              <b>{b.name}</b>
              <small>
                {b.products} product{b.products === 1 ? '' : 's'} · {b.on_store} on the store
              </small>
            </div>
            {edit && (
              <div className="cat-card-actions">
                <button className="small" onClick={() => openEdit(b)} title="Edit">
                  <Pencil />
                  Edit
                </button>
                {canDelete(me) && (
                  <button className="small danger" onClick={() => remove(b)} title="Delete">
                    <Trash2 />
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </section>
  );
}
