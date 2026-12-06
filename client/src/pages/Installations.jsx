import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  MapPin,
  Store,
  Phone,
  CheckCircle2,
  Trash2,
  ShoppingBag,
  Clock,
  Sparkles,
} from 'lucide-react';
import { api, canEdit, isAdmin, todayStr, useApp, canDelete } from '../lib.js';
import { Modal } from '../components/ui.jsx';
import { QcChecklist, SignOff } from '../components/workshopKit.jsx';
import { askConfirm } from '../dialog.jsx';

const ST = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
const ymd = (d) => d.toLocaleDateString('en-CA');
const addDays = (s, n) => {
  const d = new Date(s + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return ymd(d);
};
const mondayOf = (s) => {
  const d = new Date(s + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return ymd(d);
};

/** Workshop › Installations: week agenda of on-site / in-store installations, linked to online orders. */
export default function Installations({ intent }) {
  const { me, toast } = useApp();
  const edit = canEdit(me, 'installations');
  const [week, setWeek] = useState(mondayOf(todayStr()));
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [open, setOpen] = useState(null); // id | { new: true, date }
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);

  const load = useCallback(
    () =>
      api(`/installations?from=${days[0]}&to=${days[6]}`)
        .then(setRows)
        .catch((e) => toast(e.message)),
    [days, toast],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    api('/workshop/meta')
      .then(setMeta)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (intent?.action === 'add' && edit) setOpen({ new: true, date: todayStr() });
  }, [intent, edit]);

  const t = todayStr();
  const label = `${new Date(days[0] + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${new Date(days[6] + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <div className="ws">
      <div className="ws-toolbar">
        <div className="period-nav">
          <button
            className="ghost"
            onClick={() => setWeek(addDays(week, -7))}
            aria-label="Previous week"
          >
            <ChevronLeft />
          </button>
          <b>{label}</b>
          <button
            className="ghost"
            onClick={() => setWeek(addDays(week, 7))}
            aria-label="Next week"
          >
            <ChevronRight />
          </button>
          <button className="small" onClick={() => setWeek(mondayOf(t))}>
            This week
          </button>
        </div>
        <div className="ws-tools">
          {edit && (
            <button className="primary" onClick={() => setOpen({ new: true, date: t })}>
              <Plus />
              Schedule installation
            </button>
          )}
        </div>
      </div>

      <div className="ws-agenda">
        {days.map((d) => {
          const list = rows.filter((r) => r.scheduled_at.slice(0, 10) === d);
          return (
            <div key={d} className={`ws-day ${d === t ? 'today' : ''} ${d < t ? 'past' : ''}`}>
              <div className="ws-day-head">
                <b>{new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' })}</b>
                <span>{new Date(d + 'T12:00:00').getDate()}</span>
                {edit && (
                  <button
                    className="small ghost"
                    aria-label={`Schedule on ${d}`}
                    onClick={() => setOpen({ new: true, date: d })}
                  >
                    <Plus />
                  </button>
                )}
              </div>
              {list.length === 0 && <span className="sub ws-none">—</span>}
              {list.map((r) => (
                <button key={r.id} className={`ws-job s-${r.status}`} onClick={() => setOpen(r.id)}>
                  <span className="ws-job-time">
                    <Clock size={12} />
                    {r.scheduled_at.slice(11, 16)} · {r.duration_min} min
                  </span>
                  <b>{r.title}</b>
                  <span>
                    {r.location === 'instore' ? <Store size={12} /> : <MapPin size={12} />}
                    {r.customer_name}
                  </span>
                  {r.order_no && (
                    <span className="ws-order">
                      <ShoppingBag size={11} />
                      {r.order_no}
                    </span>
                  )}
                  <span className={`ws-st s-${r.status}`}>{ST[r.status]}</span>
                  {r.is_demo ? <span className="ws-demo">Sample</span> : null}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      {rows.length === 0 && isAdmin(me) && (
        <p className="hint">
          <Sparkles size={13} /> Nothing this week. Use “Add sample jobs” on the Repairs page to see
          an example schedule.
        </p>
      )}

      {open && meta && (
        <InstallModal
          key={typeof open === 'object' ? 'new' : open}
          id={typeof open === 'object' ? null : open}
          date={open.date}
          meta={meta}
          edit={edit}
          onClose={() => setOpen(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function InstallModal({ id, date, meta, edit, onClose, onChanged }) {
  const { me, toast } = useApp();
  const [r, setR] = useState(
    id
      ? null
      : {
          title: '',
          customer_name: '',
          phone: '',
          address: '',
          location: 'onsite',
          scheduled_at: `${date}T10:00`,
          duration_min: 60,
          notes: '',
          order_id: '',
          status: 'scheduled',
          qc: {},
        },
  );
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(
    () =>
      id &&
      api('/installations/' + id)
        .then(setR)
        .catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => {
    api('/installations/orders')
      .then(setOrders)
      .catch(() => {});
  }, []);

  if (!r) return null;
  const done = r.status === 'completed';
  const ro = !edit || done;
  const set = (k) => (e) => setR((x) => ({ ...x, [k]: e.target.value }));

  function pickOrder(e) {
    const o = orders.find((x) => String(x.id) === e.target.value);
    setR((x) => ({
      ...x,
      order_id: e.target.value,
      ...(o
        ? {
            customer_name: x.customer_name || o.customer_name,
            phone: x.phone || o.phone,
            address: x.address || o.address || '',
            title:
              x.title ||
              o.items
                .map((i) => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ''}`)
                .join(', ')
                .slice(0, 200),
            location: o.fulfilment === 'delivery' ? 'onsite' : x.location,
          }
        : {}),
    }));
  }

  async function save(extra = {}) {
    setError('');
    setBusy(true);
    try {
      const body = { ...r, ...extra };
      if (body.order_id === undefined || body.order_id === null) body.order_id = '';
      const x = id
        ? await api('/installations/' + id, { method: 'PUT', body })
        : await api('/installations', { method: 'POST', body });
      toast(
        id
          ? extra.status
            ? `Status: ${ST[extra.status]}`
            : 'Saved'
          : `Installation ${x.number} scheduled`,
      );
      onChanged();
      if (!id) onClose();
      else setR(x);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <Modal title={id ? `${r.number} · ${r.title}` : 'Schedule installation'} onClose={onClose} wide>
      {id && (
        <div className="ws-status-bar">
          {Object.entries(ST).map(([k, l]) => (
            <button
              key={k}
              disabled={!edit || busy || k === r.status}
              className={`s-${k} ${k === r.status ? 'on' : ''}`}
              onClick={() => save({ status: k })}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      <div className="grid2">
        <label style={{ gridColumn: '1 / -1' }}>
          Linked online order
          <select value={r.order_id ?? ''} onChange={pickOrder} disabled={ro}>
            <option value="">— Not linked to an order —</option>
            {r.order_id && !orders.some((o) => o.id === r.order_id) && (
              <option value={r.order_id}>{r.order_no}</option>
            )}
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.order_no} · {o.customer_name} ·{' '}
                {o.items
                  .map((i) => i.name)
                  .join(', ')
                  .slice(0, 60)}
              </option>
            ))}
          </select>
          {!r.order_id && r.order_no && <small className="help">{r.order_no}</small>}
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          What to install *
          <input
            value={r.title}
            onChange={set('title')}
            disabled={ro}
            placeholder='e.g. Wall-mount 65" TV + soundbar'
          />
        </label>
        <label>
          Date & time *
          <input
            type="datetime-local"
            value={r.scheduled_at}
            onChange={set('scheduled_at')}
            disabled={ro}
          />
        </label>
        <label>
          Duration (minutes)
          <input
            type="number"
            min="15"
            step="15"
            value={r.duration_min}
            onChange={set('duration_min')}
            disabled={ro}
          />
        </label>
        <label>
          Where
          <select value={r.location} onChange={set('location')} disabled={ro}>
            <option value="onsite">On-site (at the customer)</option>
            <option value="instore">In store</option>
          </select>
        </label>
        <label>
          Technician
          <input
            value={r.technician_name || ''}
            onChange={set('technician_name')}
            disabled={ro}
            placeholder="Defaults to you"
          />
        </label>
        <label>
          Customer name *
          <input value={r.customer_name} onChange={set('customer_name')} disabled={ro} />
        </label>
        <label>
          Phone
          <input value={r.phone || ''} onChange={set('phone')} disabled={ro} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          Address
          <input value={r.address || ''} onChange={set('address')} disabled={ro} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          Notes
          <textarea rows={2} value={r.notes || ''} onChange={set('notes')} disabled={ro} />
        </label>
      </div>
      {id && r.phone && (
        <div className="row">
          <a className="btn-link" href={`tel:${r.phone}`}>
            <Phone />
            Call
          </a>
          {r.address && r.location === 'onsite' && (
            <a
              className="btn-link"
              href={`https://maps.google.com/?q=${encodeURIComponent(r.address)}`}
              target="_blank"
              rel="noreferrer"
            >
              <MapPin />
              Map
            </a>
          )}
        </div>
      )}

      {id && (
        <>
          <QcChecklist
            items={meta.qc.install}
            value={r.qc || {}}
            disabled={ro}
            onChange={(qc) => setR((x) => ({ ...x, qc }))}
          />
          <SignOff
            path="installations"
            row={r}
            defaultName={r.customer_name}
            disabled={!edit}
            onSigned={reload}
          />
        </>
      )}

      <p className="error">{error}</p>
      <div className="row end">
        {id && edit && canDelete(me) && !done && (
          <button
            className="danger ghost"
            onClick={async () => {
              if (!await askConfirm('Delete this installation?')) return;
              await api('/installations/' + id, { method: 'DELETE' });
              onChanged();
              onClose();
            }}
          >
            <Trash2 />
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button onClick={onClose}>Close</button>
        {edit && !done && (
          <button disabled={busy} onClick={() => save()}>
            {id ? 'Save' : 'Schedule'}
          </button>
        )}
        {id && edit && !done && (
          <button className="primary" disabled={busy} onClick={() => save({ status: 'completed' })}>
            <CheckCircle2 />
            Mark completed
          </button>
        )}
      </div>
    </Modal>
  );
}
