import { useCallback, useEffect, useState } from 'react';
import { Search, Pencil, Camera, Trash2 } from 'lucide-react';
import { api, canEdit, useApp, canDelete } from '../lib.js';
import { Empty, FormModal, Modal } from '../components/ui.jsx';
import { DEVICE_OPTIONS, SPEC_FIELDS, specLine, useBrandNames } from './Stock.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

/** Photo + spec fields of a trade-in (the same spec fields as stock products). Used on the Sales screen and here. */
export const tradeinDetailFields = (brands = []) => [
  {
    name: 'brand',
    label: 'Brand',
    placeholder: 'HP, Dell, Apple, Samsung…',
    suggestions: brands,
    help: brands.length ? 'Pick from your Brands list or type another one.' : undefined,
  },
  { name: 'model', label: 'Model' },
  {
    name: 'device_type',
    label: 'Device type',
    type: 'select',
    options: DEVICE_OPTIONS,
    full: true,
    help: 'Choose the type to fill in RAM, storage, color…',
  },
  ...SPEC_FIELDS,
  {
    name: 'specs',
    label: 'Other specifications / condition notes',
    type: 'textarea',
    rows: 3,
    full: true,
    placeholder: 'Battery health, scratches, charger included…',
  },
  { name: 'image', label: 'Photo of the device', type: 'image', full: true, imageMax: 900 },
];

export default function TradeIns({ intent }) {
  const { me, money, toast } = useApp();
  const edit = canEdit(me, 'tradeins');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState(intent?.q || '');
  const [editing, setEditing] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [v, setV] = useState(0); // bumps image URLs after a photo changes
  const brandNames = useBrandNames();
  const load = useCallback(
    () =>
      api('/tradeins')
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const shown = rows.filter(
    (r) =>
      !q ||
      [
        r.description,
        r.serial,
        r.customer_name,
        r.receipt_no,
        r.brand,
        r.model,
        r.ram,
        r.storage,
        r.cpu,
        r.color,
      ].some((x) => (x || '').toLowerCase().includes(q.toLowerCase())),
  );
  const total = shown.reduce((t, r) => t + r.value, 0);
  const img = (r) => `/api/tradeins/${r.id}/image?v=${v}`;

  async function remove(r) {
    if (
      !await askConfirm(
        `Delete the trade-in record for ${r.description}? The device stays in Stock as a Used item. Delete it there too if you need to.`,
      )
    )
      return;
    try {
      await api('/tradeins/' + r.id, { method: 'DELETE' });
      toast('Deleted');
      load();
    } catch (e) {
      showAlert(e.message);
    }
  }

  async function openEdit(r) {
    try {
      setEditing(await api('/tradeins/' + r.id));
    } catch (e) {
      toast(e.message);
    }
  }

  return (
    <section>
      <p className="hint">
        Trade-ins are added on the <b>Sales</b> screen. Each device goes into Stock as a <b>Used</b>{' '}
        item with its photo and specs. Set its selling price there before you sell it.
      </p>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Device, specs, serial, customer or receipt…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Device</th>
              <th>Serial</th>
              <th>From customer</th>
              <th>Receipt</th>
              <th className="num">Value given</th>
              <th>By</th>
              {edit && <th />}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <Empty cols={edit ? 8 : 7}>No trade-ins yet.</Empty>}
            {shown.map((r) => {
              const spec = specLine(r);
              return (
                <tr key={r.id}>
                  <td>{r.created_at.slice(0, 10)}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center' }}>
                      {r.has_image ? (
                        <img
                          className="item-thumb"
                          src={img(r)}
                          alt=""
                          style={{ cursor: 'zoom-in' }}
                          onClick={() => setPhoto(r)}
                        />
                      ) : (
                        <span
                          className="item-thumb"
                          style={{ display: 'inline-grid', placeItems: 'center' }}
                        >
                          <Camera size={16} color="#9aa1b2" />
                        </span>
                      )}
                      <div>
                        <b>{r.description}</b>
                        {(r.brand || r.model) && (
                          <span className="sub">
                            {[r.brand, r.model].filter(Boolean).join(' ')}
                          </span>
                        )}
                        {spec && <span className="sub">{spec}</span>}
                      </div>
                    </div>
                  </td>
                  <td>{r.serial || '—'}</td>
                  <td>
                    {r.customer_name || '—'}
                    <span className="sub">{r.customer_phone}</span>
                  </td>
                  <td>{r.receipt_no}</td>
                  <td className="num">{money(r.value)}</td>
                  <td>{r.user_name}</td>
                  {edit && (
                    <td className="actions">
                      <button className="small" onClick={() => openEdit(r)} title="Edit">
                        <Pencil />
                        Edit
                      </button>
                      {canDelete(me) && (
                        <button className="small danger" onClick={() => remove(r)} title="Delete">
                          <Trash2 />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={5}>Total ({shown.length})</td>
                <td className="num">{money(total)}</td>
                <td colSpan={edit ? 2 : 1}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {editing && (
        <FormModal
          title={`Photo & specs: ${editing.description}`}
          intro="Details missing on its Used stock item are filled in too."
          fields={tradeinDetailFields(brandNames)}
          initial={editing}
          onSave={async (d) => {
            await api('/tradeins/' + editing.id, { method: 'PUT', body: d });
            toast('Trade-in updated');
            setV((x) => x + 1);
            load();
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {photo && (
        <Modal title={photo.description} onClose={() => setPhoto(null)}>
          <img
            src={img(photo)}
            alt={photo.description}
            style={{ width: '100%', borderRadius: 10 }}
          />
        </Modal>
      )}
    </section>
  );
}
