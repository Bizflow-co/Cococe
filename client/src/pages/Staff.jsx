import { useCallback, useEffect, useState } from 'react';
import { Calculator, ShoppingCart, Wrench, ShieldCheck, Terminal, Lock } from 'lucide-react';
import { api, useApp } from '../lib.js';
import { Badge, Empty, FormModal, Modal } from '../components/ui.jsx';
import { askConfirm, showAlert } from '../dialog.jsx';

const LEVELS = [
  ['none', 'No access'],
  ['view', 'View'],
  ['edit', 'Edit'],
];

// Every admin-panel section that can be given to staff. `feature` = needs that shop feature switched on in Settings.
export const MODULES = [
  { key: 'sales', label: 'Sales', feature: 'sales' },
  {
    key: 'installments',
    label: 'Installment sales (agreements, buyer ID, payments)',
    only: 'accountant',
  },
  { key: 'proformas', label: 'Proforma invoices' },
  { key: 'deliveries', label: 'Delivery notes' },
  { key: 'stock', label: 'Stock' },
  { key: 'orders', label: 'Online orders' },
  { key: 'deposits', label: 'Orders with deposit (deposit slips)' },
  { key: 'storefront', label: 'Storefront' },
  { key: 'customers', label: 'Customers', feature: 'customers' },
  { key: 'suppliers', label: 'Suppliers & purchases', feature: 'suppliers' },
  { key: 'warranty', label: 'Warranty', feature: 'warranty' },
  { key: 'tradeins', label: 'Trade-ins', feature: 'tradeins' },
  { key: 'expenses', label: 'Expenses', feature: 'expenses' },
  { key: 'loans', label: 'Loans (I owe)' },
  { key: 'credits', label: 'Credits (owed to me)' },
  // One row that sets both the repairs and installations sections (technicians only).
  {
    key: 'repairs',
    label: 'Workshop (repairs, installations & workshop stock)',
    only: 'technician',
    with: 'installations',
  },
  { key: 'reports', label: 'Reports' },
  { key: 'activity', label: 'Activity log' },
];

// Staff types: a label plus a starting set of access. The admin can still change any section.
const TYPES = {
  accountant: {
    label: 'Accountant',
    icon: Calculator,
    text: 'Money: sales records, invoices, expenses, loans, credits and reports.',
    perms: {
      sales: 'view',
      installments: 'edit',
      deposits: 'edit',
      proformas: 'edit',
      deliveries: 'view',
      stock: 'view',
      deposits: 'edit',
      customers: 'view',
      suppliers: 'edit',
      expenses: 'edit',
      loans: 'edit',
      credits: 'edit',
      reports: 'view',
    },
  },
  seller: {
    label: 'Seller',
    icon: ShoppingCart,
    text: 'Selling: sales, proformas, delivery notes, customers and online orders.',
    perms: {
      sales: 'edit',
      proformas: 'edit',
      deliveries: 'edit',
      stock: 'view',
      orders: 'edit',
      deposits: 'edit',
      customers: 'edit',
      warranty: 'view',
      tradeins: 'edit',
      credits: 'view',
    },
  },
  technician: {
    label: 'Technician',
    icon: Wrench,
    text: 'Workshop: repairs, installations, spare parts (from stock), warranty checks.',
    perms: {
      repairs: 'edit',
      installations: 'edit',
      stock: 'view',
      warranty: 'view',
      deliveries: 'view',
      orders: 'view',
    },
  },
};
const PERM_KEYS = MODULES.flatMap((m) => [m.key, m.with].filter(Boolean));
const presetFor = (type) =>
  Object.fromEntries(PERM_KEYS.map((k) => [k, TYPES[type]?.perms[k] || 'none']));

export default function Staff({ intent }) {
  const { me, toast } = useApp();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // { user?, approving? }
  const [modal, setModal] = useState(null);

  const load = useCallback(
    () =>
      api('/users')
        .then(setRows)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (intent?.action === 'add') setEditing({});
  }, [intent]);

  const shown = rows.filter(
    (u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase()),
  );
  const pendingCount = rows.filter((u) => u.status === 'pending').length;

  const openReset = (u) =>
    setModal({
      title: `Reset password for ${u.name}`,
      intro: 'They will be logged out on all devices and must use the new password.',
      fields: [
        {
          name: 'password',
          label: 'New password (min 8)',
          required: true,
          minLength: 8,
          full: true,
        },
      ],
      onSave: async (d) => {
        await api(`/users/${u.id}/password`, { method: 'POST', body: d });
        toast('Password reset');
      },
    });

  async function remove(u) {
    if (!await askConfirm(`Delete ${u.name}'s account? Their past activity stays in the log.`)) return;
    try {
      await api('/users/' + u.id, { method: 'DELETE' });
      toast('Deleted');
      load();
    } catch (e) {
      showAlert(e.message);
    }
  }

  const labelOf = (k) => MODULES.find((m) => m.key === k)?.label || k;

  return (
    <section>
      <p className="hint">
        Add staff as <b>Accountant</b>, <b>Seller</b> or <b>Technician</b>, then choose exactly
        which sections they can use.
        <b> View</b> = can only look. <b>Edit</b> = can add, change and delete. Admins can do
        everything.
      </p>
      {pendingCount > 0 && (
        <p className="pending-banner">{pendingCount} account(s) waiting for your approval.</p>
      )}
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search staff…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="primary" onClick={() => setEditing({})}>
          + Add staff
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Status</th>
              <th>Access</th>
              <th>Last login</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <Empty cols={6}>No staff found.</Empty>}
            {shown.map((u) => {
              const given = Object.entries(u.permissions).filter(([, v]) => v !== 'none');
              if (u.super_admin) return <DevRow key={u.id} u={u} me={me} onEdit={() => setEditing({ user: u })} onReset={() => openReset(u)} />;
              return (
                <tr key={u.id}>
                  <td>
                    <b>{u.name}</b>
                    {u.id === me.id && <small> (you)</small>}
                    <span className="sub">{u.email}</span>
                  </td>
                  <td>
                    <Badge status={u.role === 'admin' ? 'admin' : u.staff_type || 'staff'} />
                  </td>
                  <td>
                    <Badge status={u.status} />
                  </td>
                  <td style={{ whiteSpace: 'normal', maxWidth: 420 }}>
                    {u.role === 'admin' ? (
                      <span className="perm">
                        <b>Everything</b>
                      </span>
                    ) : given.length === 0 ? (
                      <span className="sub">No access yet</span>
                    ) : (
                      given
                        .filter(([k]) => !MODULES.some((m) => m.with === k))
                        .map(([k, v]) => (
                          <span key={k} className={`perm ${v}`}>
                            {labelOf(k)}: <b>{v}</b>
                          </span>
                        ))
                    )}
                    {u.role !== 'admin' && (
                      <span className="sub">
                        Purchase price: {u.see_cost ? 'shown' : 'hidden'} · Selling price:{' '}
                        {u.see_price ? 'shown' : 'hidden'}
                      </span>
                    )}
                  </td>
                  <td>{u.last_login || <span className="sub">never</span>}</td>
                  <td className="actions">
                    {u.status === 'pending' && (
                      <button
                        className="small primary"
                        onClick={() => setEditing({ user: u, approving: true })}
                      >
                        Approve
                      </button>
                    )}
                    <button className="small" onClick={() => setEditing({ user: u })}>
                      Edit access
                    </button>
                    <button className="small" onClick={() => openReset(u)}>
                      Reset password
                    </button>
                    {u.id !== me.id && (
                      <button className="small danger" onClick={() => remove(u)}>
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && <StaffForm {...editing} onClose={() => setEditing(null)} onSaved={load} />}
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </section>
  );
}

/** The developer's super admin account: shown to every admin, changeable only by the developer. */
function DevRow({ u, me, onEdit, onReset }) {
  const self = u.id === me.id;
  return (
    <tr className="dev-row">
      <td colSpan={6}>
        <div className="dev-card">
          <div className="dev-card-bar" aria-hidden="true">
            <i />
            <i />
            <i />
            <span>~/cococe/staff/{u.email.split('@')[0]}.json</span>
          </div>
          <div className="dev-card-body">
            <span className="dev-avatar" aria-hidden="true">
              {u.profile_image ? <img src={u.profile_image} alt="" /> : <Terminal />}
            </span>
            <pre className="dev-code">
              <span className="k">const</span> <span className="v">developer</span> = {'{'}
              {'\n  '}name: <span className="s">"{u.name}"</span>,{self && <span className="c"> // you</span>}
              {'\n  '}email: <span className="s">"{u.email}"</span>,
              {'\n  '}role: <span className="s">"super_admin"</span>,
              {'\n  '}access: <span className="s">"everything"</span>,
              {'\n  '}status: <span className={u.status === 'active' ? 'ok' : 'bad'}>"{u.status}"</span>,
              {'\n  '}lastLogin: {u.last_login ? <span className="s">"{u.last_login}"</span> : <span className="n">null</span>},
              {'\n'}{'}'};
            </pre>
            <div className="dev-card-side">
              <span className="badge superadmin">
                <Terminal /> Super admin
              </span>
              {me.super_admin ? (
                <div className="actions">
                  <button className="small" onClick={onEdit}>
                    Edit
                  </button>
                  <button className="small" onClick={onReset}>
                    Reset password
                  </button>
                </div>
              ) : (
                <small className="dev-lock">
                  <Lock /> Developer account · only the developer can change it
                </small>
              )}
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}

function StaffForm({ user, approving, onClose, onSaved }) {
  const { me, toast } = useApp();
  const adding = !user;
  const self = user?.id === me.id;
  const [f, setF] = useState(() => ({
    name: user?.name || '',
    email: user?.email || '',
    password: '',
    role: user?.role || 'staff',
    status: approving ? 'active' : user?.status || 'active',
    staff_type: user?.staff_type || (adding ? 'seller' : ''),
    see_cost: user ? Boolean(user.see_cost) : false,
    see_price: user ? user.see_price !== false : true,
  }));
  const [perms, setPerms] = useState(() =>
    user ? { ...presetFor(null), ...user.permissions } : presetFor('seller'),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const pickType = (t) => {
    setF((x) => ({ ...x, staff_type: t, role: 'staff', see_cost: t === 'accountant' }));
    setPerms(presetFor(t));
  };
  const setAll = (level) => setPerms(Object.fromEntries(PERM_KEYS.map((k) => [k, level])));

  async function save(e) {
    e.preventDefault();
    setError('');
    if (f.role === 'staff' && !f.staff_type)
      return setError('Choose Accountant, Seller or Technician');
    setBusy(true);
    try {
      if (adding) {
        await api('/users', { method: 'POST', body: { ...f, permissions: perms } });
        toast('Staff added');
      } else {
        const body = {
          name: f.name,
          ...(!self && { email: f.email }),
          permissions: perms,
          staff_type: f.staff_type,
          see_cost: f.see_cost,
          see_price: f.see_price,
        };
        if (!self) Object.assign(body, { role: f.role, status: f.status });
        await api('/users/' + user.id, { method: 'PUT', body });
        toast(approving ? 'Approved' : 'Saved');
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const isAdminRole = f.role === 'admin';
  return (
    <Modal
      title={
        adding ? 'Add staff member' : approving ? `Approve ${user.name}` : `Access for ${user.name}`
      }
      onClose={onClose}
      wide
    >
      <form onSubmit={save}>
        <div className="grid2">
          <label style={{ gridColumn: '1 / -1' }}>
            Full name *<input required autoFocus value={f.name} onChange={set('name')} />
          </label>
          {!adding && !self && (
            <label style={{ gridColumn: '1 / -1' }}>
              Email (used to log in) *
              <input type="email" required value={f.email} onChange={set('email')} />
            </label>
          )}
          {adding && (
            <>
              <label>
                Email *<input type="email" required value={f.email} onChange={set('email')} />
              </label>
              <label>
                Password (min 8) *
                <input required minLength={8} value={f.password} onChange={set('password')} />
              </label>
            </>
          )}
        </div>

        {!self && (
          <>
            <h3 className="form-section">Staff type</h3>
            <div className="staff-types">
              {Object.entries(TYPES).map(([k, t]) => (
                <button
                  type="button"
                  key={k}
                  className={`staff-type ${!isAdminRole && f.staff_type === k ? 'on' : ''}`}
                  onClick={() => pickType(k)}
                >
                  <t.icon />
                  <b>{t.label}</b>
                  <small>{t.text}</small>
                </button>
              ))}
              <button
                type="button"
                className={`staff-type admin ${isAdminRole ? 'on' : ''}`}
                onClick={() => setF((x) => ({ ...x, role: 'admin' }))}
              >
                <ShieldCheck />
                <b>Admin</b>
                <small>Full access to everything, including Staff and Settings.</small>
              </button>
            </div>
            {!adding && (
              <label style={{ maxWidth: 280 }}>
                Status
                <select value={f.status} onChange={set('status')}>
                  <option value="active">Active (can log in)</option>
                  <option value="disabled">Disabled (blocked)</option>
                  <option value="pending">Waiting approval</option>
                </select>
              </label>
            )}
          </>
        )}

        {!isAdminRole && (
          <>
            <h3 className="form-section">What they can access</h3>
            <p className="hint" style={{ marginTop: 0 }}>
              Choosing a type fills in suggested access. Change any section below. Staff, Settings
              and your Personal workspace are always admin-only.{' '}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setAll('view');
                }}
              >
                All view
              </a>{' '}
              ·{' '}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setAll('edit');
                }}
              >
                All edit
              </a>{' '}
              ·{' '}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setAll('none');
                }}
              >
                None
              </a>
            </p>
            <div className="perm-grid">
              {MODULES.filter((m) => !m.only || f.staff_type === m.only).map((m) => {
                const off = m.feature && !me.features?.[m.feature];
                return (
                  <div key={m.key} className={`perm-row ${off ? 'off' : ''}`}>
                    <span>
                      {m.label}
                      {off && <small>turned off in Settings</small>}
                    </span>
                    <div className="seg" role="radiogroup" aria-label={m.label}>
                      {LEVELS.map(([v, l]) => (
                        <button
                          type="button"
                          key={v}
                          role="radio"
                          aria-checked={perms[m.key] === v}
                          className={`${perms[m.key] === v ? 'on ' + v : ''}`}
                          onClick={() =>
                            setPerms((p) => ({ ...p, [m.key]: v, ...(m.with && { [m.with]: v }) }))
                          }
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <h4 style={{ margin: '16px 0 4px' }}>Stock prices</h4>
            <p className="hint">
              What this person sees on Stock, the dashboard and reports. Sellers still see the
              selling price on the sale screens so they can sell.
            </p>
            <div className="perm-grid">
              <label className="check">
                <input
                  type="checkbox"
                  checked={f.see_cost}
                  onChange={(e) => setF((x) => ({ ...x, see_cost: e.target.checked }))}
                />
                <span>
                  Can see purchase price
                  <small>What you paid per unit, stock purchase value and expected profit</small>
                </span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={f.see_price}
                  onChange={(e) => setF((x) => ({ ...x, see_price: e.target.checked }))}
                />
                <span>
                  Can see selling price
                  <small>Selling price and stock selling value</small>
                </span>
              </label>
            </div>
          </>
        )}

        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : approving ? 'Approve' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
