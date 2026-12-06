import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Search, ImageOff } from 'lucide-react';
import { api, canEdit, useApp, canDelete } from '../lib.js';
import { FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const FIELDS = [
  {
    name: 'name',
    label: 'Name',
    required: true,
    full: true,
    placeholder: 'e.g. Laptops, Phones, Smart watches',
  },
  {
    name: 'image',
    label: 'Image *',
    type: 'image',
    full: true,
    imageMax: 600,
    help: 'Shown on the online store next to the category name. A clear photo of a typical product works best.',
  },
];

/** Product categories: a name and a picture each, shown on the online store. */
export default function Categories({ intent }) {
  const { me, toast } = useApp();
  const edit = canEdit(me, 'stock');
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);

  const load = useCallback(
    () =>
      api('/categories')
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
        title: 'Add category',
        fields: FIELDS,
        submitLabel: 'Add category',
        onSave: async (d) => {
          await api('/categories', { method: 'POST', body: d });
          toast('Category added');
          load();
        },
      }),
    [toast, load],
  );
  useEffect(() => {
    if (intent?.action === 'add' && edit) openAdd();
  }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

  const openEdit = (c) =>
    setModal({
      title: 'Update ' + c.name,
      fields: FIELDS,
      initial: c,
      intro: c.products
        ? `Renaming moves all ${c.products} product(s) in this category to the new name.`
        : undefined,
      onSave: async (d) => {
        try {
          await api('/categories/' + c.id, { method: 'PUT', body: d });
          toast('Category updated');
        } catch (e) {
          // Renamed to a name that already exists: offer to merge the two (e.g. "Laptop" into "Laptops").
          if (!e.message.startsWith('There is already a category')) throw e;
          if (
            !await askConfirm(
              `${e.message}. Merge "${c.name}" into it? Its ${c.products} product(s) move there and "${c.name}" is removed.`,
            )
          )
            throw e;
          await api('/categories/' + c.id, { method: 'PUT', body: { ...d, merge: true } });
          toast('Categories merged');
        }
        load();
      },
    });

  async function remove(c) {
    const msg = c.products
      ? `Delete "${c.name}"? Its ${c.products} product(s) are kept but will have no category.`
      : `Delete "${c.name}"?`;
    if (!await askConfirm(msg)) return;
    try {
      await api('/categories/' + c.id, { method: 'DELETE' });
      toast('Category deleted');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  const shown = (rows || []).filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));
  const noImage = (rows || []).filter((c) => !c.image).length;

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search categories…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add category
          </button>
        )}
      </div>
      {noImage > 0 && (
        <p className="hint" style={{ marginBottom: 12 }}>
          {noImage} categor{noImage === 1 ? 'y has' : 'ies have'} no image yet. These came from
          existing products. Click edit to add one.
        </p>
      )}
      {rows && shown.length === 0 && (
        <div className="card">
          <p className="hint" style={{ margin: 0 }}>
            {q
              ? 'No category matches your search.'
              : `No categories yet${edit ? '. Click “Add category”.' : '.'}`}
          </p>
        </div>
      )}
      <div className="cat-grid">
        {shown.map((c) => (
          <article key={c.id} className="cat-card">
            <div className="cat-card-img">
              {c.image ? (
                <img src={c.image} alt="" />
              ) : (
                <span>
                  <ImageOff />
                  No image
                </span>
              )}
            </div>
            <div className="cat-card-body">
              <b>{c.name}</b>
              <small>
                {c.products} product{c.products === 1 ? '' : 's'} · {c.on_store} on the store
              </small>
            </div>
            {edit && (
              <div className="cat-card-actions">
                <button className="small" onClick={() => openEdit(c)} title="Edit">
                  <Pencil />
                  Edit
                </button>
                {canDelete(me) && (
                  <button className="small danger" onClick={() => remove(c)} title="Delete">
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
