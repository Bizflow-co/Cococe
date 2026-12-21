import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Wrench,
  CalendarClock,
  PackageSearch,
  CheckCircle2,
  Plus,
  Search,
  LayoutGrid,
  List,
  X,
  Trash2,
  Send,
  ThumbsUp,
  ThumbsDown,
  Phone,
  MapPin,
  Cpu,
  Sparkles,
  MessageCircle,
  Printer,
} from 'lucide-react';
import { api, canDelete, canEdit, canView, isAdmin, useApp } from '../lib.js';
import { WarrantyBar, QcChecklist, SignOff, PhotoSlots } from '../components/workshopKit.jsx';
import { askConfirm } from '../dialog.jsx';
import { Modal } from '../components/ui.jsx';
import JobCard from '../components/JobCard.jsx';
import { printInvoice } from '../components/InvoiceSheet.jsx';

export const STATUS = {
  pending_diagnostic: 'Pending diagnostic',
  in_progress: 'In progress',
  waiting_parts: 'Waiting for parts',
  ready_pickup: 'Ready for pickup',
  completed: 'Completed',
};
const PRIORITY = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' };
const DEVICE_TYPES = [
  'Laptop',
  'Desktop',
  'Smart TV',
  'Router',
  'Printer',
  'Phone',
  'Tablet',
  'Monitor',
  'CCTV',
  'Other',
];
const QUOTE = {
  draft: 'Draft',
  sent: 'Sent — waiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

/** Workshop › Repairs: KPI cards, warranty lookup, ticket queue (board or table) and the ticket drawer. */
export default function Workshop({ intent, onSub }) {
  const { me, toast, money } = useApp();
  const edit = canEdit(me, 'repairs');
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [q, setQ] = useState(intent?.q || '');
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('ws-view') || 'board';
    } catch {
      return 'board';
    }
  });
  const [open, setOpen] = useState(null); // ticket id, or 'new'

  const load = useCallback(() => {
    api('/workshop/summary')
      .then(setSummary)
      .catch(() => {});
    return api('/repairs?q=' + encodeURIComponent(q))
      .then(setRows)
      .catch((e) => toast(e.message));
  }, [q, toast]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    api('/workshop/meta')
      .then(setMeta)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (intent?.action === 'add' && edit) setOpen('new');
  }, [intent, edit]);
  useEffect(() => {
    try {
      localStorage.setItem('ws-view', view);
    } catch {}
  }, [view]);

  const shown = rows.filter(
    (t) => (!status || t.status === status) && (!priority || t.priority === priority),
  );
  const count = (s) => rows.filter((t) => t.status === s).length;

  async function demo(add) {
    if (!add && !(await askConfirm('Remove all sample jobs and installations?'))) return;
    try {
      await api('/workshop/demo', { method: add ? 'POST' : 'DELETE' });
      toast(add ? 'Sample jobs added' : 'Sample jobs removed');
      load();
    } catch (e) {
      toast(e.message);
    }
  }

  return (
    <div className="ws">
      <div className="ws-kpis">
        <Kpi
          icon={Wrench}
          tone="blue"
          label="Active repairs"
          value={summary?.activeRepairs}
          onClick={() => setStatus('')}
        />
        <Kpi
          icon={CalendarClock}
          tone="violet"
          label="Installations today"
          value={summary?.installsToday}
          onClick={canView(me, 'installations') && onSub ? () => onSub('installations') : undefined}
        />
        <Kpi
          icon={PackageSearch}
          tone="amber"
          label="Waiting for parts"
          value={summary?.waitingParts}
          onClick={() => setStatus('waiting_parts')}
        />
        <Kpi
          icon={CheckCircle2}
          tone="green"
          label="Completed this week"
          value={summary?.completedWeek}
          onClick={() => setStatus('completed')}
        />
      </div>

      <WarrantyBar />

      <div className="ws-toolbar">
        <div className="ws-chips">
          <button className={!status ? 'on' : ''} onClick={() => setStatus('')}>
            All <b>{rows.length}</b>
          </button>
          {Object.entries(STATUS).map(([k, l]) => (
            <button
              key={k}
              className={`${status === k ? 'on' : ''} st-${k}`}
              onClick={() => setStatus(status === k ? '' : k)}
            >
              {l} <b>{count(k)}</b>
            </button>
          ))}
        </div>
        <div className="ws-tools">
          <div className="search-inline">
            <Search />
            <input
              type="search"
              placeholder="Ticket, customer, phone, serial/IMEI…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            aria-label="Priority"
          >
            <option value="">Any priority</option>
            {Object.entries(PRIORITY).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          <div className="seg">
            <button
              className={view === 'board' ? 'on view' : ''}
              onClick={() => setView('board')}
              aria-label="Board view"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              className={view === 'table' ? 'on view' : ''}
              onClick={() => setView('table')}
              aria-label="Table view"
            >
              <List size={15} />
            </button>
          </div>
          {edit && (
            <button className="primary" onClick={() => setOpen('new')}>
              <Plus />
              New ticket
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 && !q && (
        <div className="ws-empty">
          <Wrench />
          <b>No repair tickets yet.</b>
          <span>Create a ticket when a customer brings a device in.</span>
          {isAdmin(me) && (
            <button onClick={() => demo(true)}>
              <Sparkles />
              Add sample jobs to try it
            </button>
          )}
        </div>
      )}

      {view === 'board' ? (
        <div className="ws-board">
          {Object.entries(STATUS)
            .filter(([k]) => !status || status === k)
            .map(([k, l]) => (
              <div key={k} className={`ws-col st-${k}`}>
                <div className="ws-col-head">
                  {l}
                  <b>{shown.filter((t) => t.status === k).length}</b>
                </div>
                {shown
                  .filter((t) => t.status === k)
                  .map((t) => (
                    <TicketCard key={t.id} t={t} money={money} onOpen={() => setOpen(t.id)} />
                  ))}
              </div>
            ))}
        </div>
      ) : (
        <div className="table-wrap ws-table">
          <table>
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Device</th>
                <th>Serial / IMEI</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Priority</th>
                <th className="num">Quote</th>
                <th>Opened</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={8} className="empty">
                    No tickets match.
                  </td>
                </tr>
              )}
              {shown.map((t) => (
                <tr key={t.id} onClick={() => setOpen(t.id)} style={{ cursor: 'pointer' }}>
                  <td>
                    <b>{t.number}</b>
                  </td>
                  <td>
                    {t.device_type} · {t.device}
                  </td>
                  <td className="mono">{t.serial || '—'}</td>
                  <td>
                    {t.customer_name}
                    <span className="sub">{t.phone}</span>
                  </td>
                  <td>
                    <span className={`ws-st st-${t.status}`}>{STATUS[t.status]}</span>
                  </td>
                  <td>
                    <span className={`ws-pr pr-${t.priority}`}>{PRIORITY[t.priority]}</span>
                  </td>
                  <td className="num">{t.quote_total ? money(t.quote_total) : '—'}</td>
                  <td>{t.created_at?.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {summary?.hasDemo && isAdmin(me) && (
        <p className="hint">
          Sample jobs are showing (marked “Sample”).{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              demo(false);
            }}
          >
            Remove sample jobs
          </a>
        </p>
      )}

      {open && meta && (
        <TicketDrawer
          id={open === 'new' ? null : open}
          meta={meta}
          edit={edit}
          onClose={() => setOpen(null)}
          onChanged={load}
          onCreated={(t) => {
            setOpen(t.id);
            load();
          }}
        />
      )}
    </div>
  );
}

function Kpi({ icon: Icon, tone, label, value, onClick }) {
  return (
    <button type="button" className={`ws-kpi ${tone}`} onClick={onClick} disabled={!onClick}>
      <span className="ico">
        <Icon />
      </span>
      <span>
        <small>{label}</small>
        <b>{value ?? '—'}</b>
      </span>
    </button>
  );
}

function TicketCard({ t, money, onOpen }) {
  return (
    <button type="button" className={`ws-card pr-${t.priority}`} onClick={onOpen}>
      <div className="ws-card-top">
        <b>{t.number}</b>
        <span className={`ws-pr pr-${t.priority}`}>{PRIORITY[t.priority]}</span>
      </div>
      <div className="ws-card-dev">
        {t.device_type && <span className="ws-type">{t.device_type}</span>}
        {t.device}
      </div>
      {t.serial && <div className="mono sub">S/N {t.serial}</div>}
      <div className="ws-card-foot">
        <span>{t.customer_name}</span>
        {t.quote_total > 0 && (
          <span className={`ws-q q-${t.quote_status}`}>{money(t.quote_total)}</span>
        )}
      </div>
      {t.is_demo ? <span className="ws-demo">Sample</span> : null}
    </button>
  );
}

/* ---------------- ticket drawer ---------------- */

const blank = {
  device_type: 'Laptop',
  device: '',
  serial: '',
  customer_name: '',
  phone: '',
  address: '',
  priority: 'normal',
  intake_notes: '',
  diagnosis: '',
  labor_hours: 0,
  labor_rate: 0,
  photos_before: [],
  photos_after: [],
  qc: {},
  status: 'pending_diagnostic',
  parts: [],
};

function TicketDrawer({ id, meta, edit, onClose, onChanged, onCreated }) {
  const { toast, money, me } = useApp();
  const [t, setT] = useState(id ? null : blank);
  const [tab, setTab] = useState('details');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobCard, setJobCard] = useState(false);

  const reload = useCallback(
    () =>
      id &&
      api('/repairs/' + id)
        .then((x) => {
          setT(x);
          setDirty(false);
        })
        .catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && !jobCard && onClose(); // Escape closes the job card first
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, jobCard]);

  if (!t)
    return (
      <div className="ws-drawer-wrap">
        <aside className="ws-drawer">
          <p className="sub">Loading…</p>
        </aside>
      </div>
    );
  const set = (k) => (e) => {
    setT((x) => ({ ...x, [k]: e.target ? e.target.value : e }));
    setDirty(true);
  };
  const done = t.status === 'completed';
  const ro = !edit || done;

  async function save(extra = {}) {
    setError('');
    setBusy(true);
    try {
      const body = { ...t, ...extra };
      delete body.parts;
      if (!id) {
        const created = await api('/repairs', { method: 'POST', body });
        toast(`Ticket ${created.number} opened`);
        onCreated(created);
      } else {
        const x = await api('/repairs/' + id, { method: 'PUT', body });
        setT(x);
        setDirty(false);
        onChanged();
        toast(extra.status ? `Status: ${STATUS[extra.status]}` : 'Saved');
      }
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  async function act(fn) {
    setError('');
    try {
      const r = await fn();
      if (r) setT(r.ticket || r);
      onChanged();
      return r;
    } catch (e) {
      setError(e.message);
    }
  }

  const tabs = [
    ['details', 'Device & customer'],
    ['diagnosis', 'Diagnosis & photos'],
    ['parts', 'Parts & quote'],
    ['qc', 'QC & sign-off'],
  ];
  return (
    <div className="ws-drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside
        className="ws-drawer"
        role="dialog"
        aria-label={id ? `Ticket ${t.number}` : 'New ticket'}
      >
        <header className="ws-drawer-head">
          <div>
            <h2>
              {id ? t.number : 'New repair ticket'}{' '}
              {t.is_demo ? <span className="ws-demo">Sample</span> : null}
            </h2>
            {id && (
              <span className="sub">
                Opened {t.created_at} by {t.created_by}
                {t.technician_name ? ` · Technician: ${t.technician_name}` : ''}
              </span>
            )}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            {id && (
              <button className="primary small" onClick={() => setJobCard(true)}>
                <Printer size={15} /> Print job card
              </button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X />
            </button>
          </div>
        </header>
        {jobCard &&
          createPortal(
            <Modal wide front
              title={`Job card ${t.number}`} onClose={() => setJobCard(false)}>
              <JobCard t={t} />
              <div className="row end">
                <button onClick={() => setJobCard(false)}>Close</button>
                <button
                  className="primary"
                  onClick={() => printInvoice(`Job card ${t.number} ${t.customer_name}`)}
                >
                  <Printer size={15} /> Print
                </button>
              </div>
            </Modal>,
            document.body,
          )}

        {id && (
          <div className="ws-status-bar">
            {Object.entries(STATUS).map(([k, l]) => (
              <button
                key={k}
                disabled={!edit || busy || k === t.status}
                className={`st-${k} ${k === t.status ? 'on' : ''}`}
                onClick={() => save({ status: k })}
              >
                {l}
              </button>
            ))}
          </div>
        )}

        <nav className="ws-tabs">
          {tabs.map(([k, l]) => (
            <button
              key={k}
              className={tab === k ? 'on' : ''}
              disabled={!id && k !== 'details' && k !== 'diagnosis'}
              onClick={() => setTab(k)}
            >
              {l}
            </button>
          ))}
        </nav>

        <div className="ws-drawer-body">
          {tab === 'details' && (
            <div className="grid2">
              <label>
                Device type
                <select value={t.device_type || ''} onChange={set('device_type')} disabled={ro}>
                  {DEVICE_TYPES.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select value={t.priority} onChange={set('priority')} disabled={ro}>
                  {meta.priorities.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Brand & model *
                <input
                  required
                  value={t.device || ''}
                  onChange={set('device')}
                  disabled={ro}
                  placeholder="e.g. HP EliteBook 840 G5"
                />
              </label>
              <label>
                Serial number / IMEI
                <input
                  className="mono"
                  value={t.serial || ''}
                  onChange={set('serial')}
                  disabled={ro}
                />
              </label>
              <label>
                Customer name *
                <input value={t.customer_name} onChange={set('customer_name')} disabled={ro} />
              </label>
              <label>
                Phone
                <input
                  value={t.phone || ''}
                  onChange={set('phone')}
                  disabled={ro}
                  placeholder="+250…"
                />
              </label>
              <label style={{ gridColumn: '1 / -1' }}>
                Address
                <input value={t.address || ''} onChange={set('address')} disabled={ro} />
              </label>
              <label style={{ gridColumn: '1 / -1' }}>
                Physical condition at intake (scratches, cracks, accessories left)
                <textarea
                  rows={4}
                  value={t.intake_notes || ''}
                  onChange={set('intake_notes')}
                  disabled={ro}
                />
              </label>
              {id && t.phone && (
                <div className="row" style={{ gridColumn: '1 / -1' }}>
                  <a className="btn-link" href={`tel:${t.phone}`}>
                    <Phone />
                    Call
                  </a>
                  <a
                    className="btn-link"
                    href={`https://wa.me/${t.phone.replace(/\D/g, '')}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <MessageCircle />
                    WhatsApp
                  </a>
                  {t.address && (
                    <a
                      className="btn-link"
                      href={`https://maps.google.com/?q=${encodeURIComponent(t.address)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <MapPin />
                      Map
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'diagnosis' && (
            <>
              <label>
                Diagnostic findings
                <textarea
                  rows={5}
                  value={t.diagnosis || ''}
                  onChange={set('diagnosis')}
                  disabled={ro}
                  placeholder="What is wrong, what you tested, what needs replacing"
                />
              </label>
              <PhotoSlots
                label="Before photos"
                value={t.photos_before || []}
                onChange={set('photos_before')}
                disabled={ro}
              />
              <PhotoSlots
                label="After photos"
                value={t.photos_after || []}
                onChange={set('photos_after')}
                disabled={ro}
              />
            </>
          )}

          {tab === 'parts' && id && (
            <PartsQuote
              t={t}
              edit={edit && !done}
              money={money}
              me={me}
              set={set}
              act={act}
              dirty={dirty}
              save={save}
            />
          )}

          {tab === 'qc' && id && (
            <>
              <QcChecklist
                items={meta.qc.repair}
                value={t.qc || {}}
                disabled={ro}
                onChange={(qc) => {
                  setT((x) => ({ ...x, qc }));
                  setDirty(true);
                }}
              />
              <SignOff
                path="repairs"
                row={t}
                defaultName={t.customer_name}
                disabled={!edit}
                onSigned={reload}
              />
              {edit && !done && (
                <button
                  className="primary wide"
                  disabled={busy}
                  onClick={() => save({ status: 'completed' })}
                >
                  <CheckCircle2 />
                  Mark job completed
                </button>
              )}
              {done && (
                <div className="ws-signed">
                  <CheckCircle2 />
                  <b>Completed {t.completed_at}</b>
                </div>
              )}
            </>
          )}
        </div>

        <footer className="ws-drawer-foot">
          <p className="error">{error}</p>
          {id && edit && canDelete(me) && !done && (
            <button
              className="danger ghost"
              onClick={async () => {
                if (
                  !(await askConfirm(
                    `Delete ticket ${t.number}? Parts assigned to it go back to stock.`,
                  ))
                )
                  return;
                await act(() => api('/repairs/' + id, { method: 'DELETE' }));
                onClose();
              }}
            >
              <Trash2 />
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Close</button>
          {edit && (!done || !id) && (
            <button className="primary" disabled={busy || (id && !dirty)} onClick={() => save()}>
              {busy ? 'Saving…' : id ? 'Save changes' : 'Open ticket'}
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}

function PartsQuote({ t, edit, money, me, set, act, dirty, save }) {
  const [q, setQ] = useState('');
  const [parts, setParts] = useState([]);
  const [qty, setQty] = useState({});
  const CATS = ['RAM', 'SSD', 'Screen', 'Battery', 'Cable', 'Charger', 'Keyboard', 'Fan'];
  useEffect(() => {
    const h = setTimeout(
      () =>
        api('/workshop/parts?q=' + encodeURIComponent(q))
          .then(setParts)
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(h);
  }, [q]);

  const assign = (p) =>
    act(() =>
      api(`/repairs/${t.id}/parts`, {
        method: 'POST',
        body: { item_id: p.id, qty: Number(qty[p.id] || 1) },
      }),
    ).then(() => api('/workshop/parts?q=' + encodeURIComponent(q)).then(setParts));
  const remove = async (p) => {
    if (
      !(await askConfirm(`Remove ${p.name || 'this part'} from the ticket? It goes back to stock.`))
    )
      return;
    return act(() => api(`/repairs/${t.id}/parts/${p.id}`, { method: 'DELETE' }));
  };
  async function send() {
    if (dirty) await save();
    const r = await act(() => api(`/repairs/${t.id}/quote/send`, { method: 'POST' }));
    if (r?.whatsapp) window.open(r.whatsapp, '_blank');
  }
  const decide = (approved) =>
    act(() => api(`/repairs/${t.id}/quote/decision`, { method: 'POST', body: { approved } }));
  const labor = (Number(t.labor_hours) || 0) * (Number(t.labor_rate) || 0);
  const total = t.parts_total + labor;

  return (
    <div className="ws-parts">
      {edit && (
        <div className="ws-lookup">
          <div className="search-inline">
            <Search />
            <input
              type="search"
              placeholder="Search spare parts: RAM, SSD, screen, battery…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="ws-chips small">
            {CATS.map((c) => (
              <button
                key={c}
                className={q === c ? 'on' : ''}
                onClick={() => setQ(q === c ? '' : c)}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="ws-part-list">
            {parts.length === 0 && <span className="sub">No matching items in stock.</span>}
            {parts.map((p) => (
              <div key={p.id} className={`ws-part ${p.quantity <= 0 ? 'out' : ''}`}>
                <span>
                  <b>{p.name}</b>
                  <small>
                    {[p.category, p.brand].filter(Boolean).join(' · ')} · {money(p.unit_price)}
                  </small>
                </span>
                <span
                  className={`ws-stock ${p.quantity <= 0 ? 'out' : p.quantity <= 2 ? 'low' : ''}`}
                >
                  {p.quantity} {p.unit}
                </span>
                <input
                  type="number"
                  min="1"
                  max={p.quantity}
                  value={qty[p.id] || 1}
                  aria-label={`Quantity of ${p.name}`}
                  onChange={(e) => setQty((m) => ({ ...m, [p.id]: e.target.value }))}
                  disabled={p.quantity <= 0}
                />
                <button
                  className="small primary"
                  disabled={p.quantity <= 0 || p.track_serials}
                  title={p.track_serials ? 'Serial-tracked: sell from Sales' : ''}
                  onClick={() => assign(p)}
                >
                  <Plus />
                  Assign part to ticket
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="ws-quote">
        <div className="ws-qc-head">
          <b>Repair quote</b>
          <span className={`ws-q q-${t.quote_status}`}>{QUOTE[t.quote_status]}</span>
        </div>
        <table>
          <tbody>
            {t.parts.length === 0 && (
              <tr>
                <td colSpan={4} className="sub">
                  No parts yet.
                </td>
              </tr>
            )}
            {t.parts.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.name}
                  {me.role === 'admin' && p.cost_price > 0 && (
                    <span className="sub">cost {money(p.cost_price)}</span>
                  )}
                </td>
                <td className="num">× {p.qty}</td>
                <td className="num">{money(p.qty * p.unit_price)}</td>
                <td>
                  {edit && canDelete(me) && (
                    <button
                      className="small ghost danger"
                      title="Remove (returns to stock)"
                      onClick={() => remove(p)}
                    >
                      <X />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            <tr className="ws-labor">
              <td>
                Labor
                <span className="ws-labor-in">
                  <input
                    type="number"
                    min="0"
                    step="0.25"
                    value={t.labor_hours}
                    onChange={set('labor_hours')}
                    disabled={!edit}
                    aria-label="Labor hours"
                  />{' '}
                  h ×
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={t.labor_rate}
                    onChange={set('labor_rate')}
                    disabled={!edit}
                    aria-label="Rate per hour"
                  />{' '}
                  /h
                </span>
              </td>
              <td />
              <td className="num">{money(labor)}</td>
              <td />
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td />
              <td className="num">
                <b>{money(total)}</b>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
        {t.quote_sent_at && (
          <small className="sub">
            Sent {t.quote_sent_at}
            {t.quote_decided_at ? ` · decided ${t.quote_decided_at}` : ''}
          </small>
        )}
        {edit && (
          <div className="row end">
            {t.quote_status === 'sent' && (
              <>
                <button onClick={() => decide(false)}>
                  <ThumbsDown />
                  Rejected
                </button>
                <button onClick={() => decide(true)}>
                  <ThumbsUp />
                  Approved
                </button>
              </>
            )}
            <button className="primary" disabled={total <= 0} onClick={send}>
              <Send />
              {t.quote_status === 'draft' ? 'Send quote for approval' : 'Send again'}
            </button>
          </div>
        )}
        <small className="sub">
          <Cpu size={12} /> Assigning a part takes it out of stock now. Removing it puts it back.
          Changing parts sets the quote back to Draft.
        </small>
      </div>
    </div>
  );
}
