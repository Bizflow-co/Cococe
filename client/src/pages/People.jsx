import { useCallback, useEffect, useState } from 'react';
import { Search, Plus, Pencil, Trash2, Phone, Mail, MessageCircle } from 'lucide-react';
import { api, canEdit, useApp } from '../lib.js';
import { Empty, FormModal } from '../components/ui.jsx';
import { askConfirm } from '../dialog.jsx';

const FIELDS = [
  { name: 'name', label: 'Full name', required: true, full: true },
  { name: 'phone', label: 'Phone number' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];

/** Where a contact was found: the records with their name. */
const SOURCES = [
  ['loans', 'Loans'],
  ['credits', 'Credits'],
  ['customers', 'Customers'],
  ['suppliers', 'Suppliers'],
];

/** wa.me wants the number with its country code and no "+", spaces or leading 0 (Rwanda: 250). */
const waNumber = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('250')) return d;
  if (d.startsWith('0')) return '250' + d.slice(1);
  return d.length === 9 ? '250' + d : d;
};

/**
 * People: everyone saved in the system (lenders, debtors, customers, suppliers) with their phone and
 * email. These fill in the loan and credit forms. Editing here changes the contact; ticking "also
 * update" puts the change on their loans and credits too.
 */
export default function People() {
  const { me, toast } = useApp();
  const edit = canEdit(me, 'loans') || canEdit(me, 'credits');
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('');
  const [modal, setModal] = useState(null);

  const load = useCallback(
    () =>
      api('/people')
        .then(setRows)
        .catch((e) => {
          setRows([]);
          toast(e.message);
        }),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  const list = rows || [];
  const needle = q.trim().toLowerCase();
  const shown = list.filter(
    (p) =>
      (!only || (only === 'missing' ? !p.phone || !p.email : p[only] > 0)) &&
      (!needle || [p.name, p.phone, p.email, p.notes].some((x) => (x || '').toLowerCase().includes(needle))),
  );

  const openAdd = () =>
    setModal({
      title: 'Add person',
      fields: FIELDS,
      onSave: async (d) => {
        await api('/people', { method: 'POST', body: d });
        toast('Saved');
        load();
      },
    });

  const openEdit = (p) => {
    const used = (p.loans || 0) + (p.credits || 0);
    setModal({
      title: 'Edit ' + p.name,
      fields: [
        ...FIELDS,
        ...(used
          ? [
              {
                name: 'update_records',
                label: `Also update their ${used} loan(s) / credit(s) with this name, phone and email`,
                type: 'checkbox',
                full: true,
                help: 'Leave it unticked to change only the saved contact (used when filling in new forms).',
              },
            ]
          : []),
      ],
      initial: p,
      onSave: async (d) => {
        const r = await api('/people', { method: 'PUT', body: { ...d, original: p.name } });
        toast(r.records ? `Saved · ${r.records} record(s) updated` : 'Saved');
        load();
      },
    });
  };

  async function remove(p) {
    if (
      !(await askConfirm(
        `Remove ${p.name} from People? Their loans, credits and other records stay as they are. They come back if you record a new loan or credit with this name.`,
      ))
    )
      return;
    await api('/people?name=' + encodeURIComponent(p.name), { method: 'DELETE' }).catch((e) => toast(e.message));
    toast('Removed');
    load();
  }

  return (
    <section>
      <div className="toolbar">
        <div className="search-inline">
          <Search />
          <input
            type="search"
            placeholder="Search name, phone, email…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Show">
          <option value="">Everyone ({list.length})</option>
          {SOURCES.filter(([k]) => list.some((p) => p[k] > 0)).map(([k, l]) => (
            <option key={k} value={k}>
              In {l}
            </option>
          ))}
          <option value="missing">Missing phone or email</option>
        </select>
        {edit && (
          <button className="primary" onClick={openAdd}>
            <Plus />
            Add person
          </button>
        )}
      </div>
      <p className="hint">
        Everyone you have recorded in loans, credits, customers and suppliers, with their phone and email. Typing
        a saved name in a loan or credit form fills these in.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Full name</th>
              <th>Phone</th>
              <th>Email</th>
              <th>Found in</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows === null && <Empty cols={5}>Loading…</Empty>}
            {rows && shown.length === 0 && (
              <Empty cols={5}>
                {list.length ? 'No one matches.' : 'No one saved yet. People are added when you record loans and credits.'}
              </Empty>
            )}
            {shown.map((p) => (
              <tr key={p.key}>
                <td>
                  <b>{p.name}</b>
                  {p.notes && <span className="sub">{p.notes}</span>}
                </td>
                <td>
                  {p.phone ? (
                    <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <a href={'tel:' + p.phone} title="Call">
                        <Phone size={14} /> {p.phone}
                      </a>
                      {waNumber(p.phone) && (
                        <a
                          href={'https://wa.me/' + waNumber(p.phone)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="WhatsApp"
                        >
                          <MessageCircle size={14} />
                        </a>
                      )}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  {p.email ? (
                    <a href={'mailto:' + p.email} title="Send an email">
                      <Mail size={14} /> {p.email}
                    </a>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <span className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    {SOURCES.filter(([k]) => p[k] > 0).map(([k, l]) => (
                      <span key={k} className="badge ok">
                        {l} · {p[k]}
                      </span>
                    ))}
                    {p.saved && !SOURCES.some(([k]) => p[k] > 0) && <span className="badge">Added here</span>}
                  </span>
                </td>
                <td className="actions">
                  {edit && (
                    <>
                      <button className="small" title="Edit" onClick={() => openEdit(p)}>
                        <Pencil />
                      </button>
                      <button className="small danger" title="Remove from People" onClick={() => remove(p)}>
                        <Trash2 />
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </section>
  );
}
