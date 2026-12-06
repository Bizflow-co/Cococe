import { useCallback, useEffect, useState } from 'react';
import {
  Wrench,
  CalendarClock,
  Boxes,
  Laptop,
  PackageMinus,
  AlertTriangle,
  Clock,
  Search,
  Plus,
  PackagePlus,
} from 'lucide-react';
import { api, canEdit, canView, useApp } from '../lib.js';
import { FormModal } from '../components/ui.jsx';
import { useItemFields, IN_REASONS } from './Stock.jsx';
import Workshop, { STATUS } from './Workshop.jsx';
import Installations from './Installations.jsx';

const SUBS = [
  { id: 'repairs', label: 'Repairs', icon: Wrench, allowed: (me) => canView(me, 'repairs') },
  {
    id: 'installations',
    label: 'Installations',
    icon: CalendarClock,
    allowed: (me) => canView(me, 'installations'),
  },
  { id: 'stock', label: 'Workshop stock', icon: Boxes, allowed: (me) => canView(me, 'repairs') },
];

/** Repairs & Installations in one place, plus a stock count of what is in the workshop right now. */
export default function WorkshopHub({ intent }) {
  const { me } = useApp();
  const subs = SUBS.filter((s) => s.allowed(me));
  const [sub, setSub] = useState(() => {
    try {
      return localStorage.getItem('ws-sub') || 'repairs';
    } catch {
      return 'repairs';
    }
  });
  useEffect(() => {
    if (intent?.sub) setSub(intent.sub);
  }, [intent]);
  useEffect(() => {
    try {
      localStorage.setItem('ws-sub', sub);
    } catch {}
  }, [sub]);
  const active = subs.some((s) => s.id === sub) ? sub : subs[0]?.id;

  return (
    <>
      <div className="tabs-line">
        <div className="segmented">
          {subs.map((s) => (
            <button key={s.id} className={active === s.id ? 'on' : ''} onClick={() => setSub(s.id)}>
              <s.icon size={15} />
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {active === 'repairs' && <Workshop intent={intent} onSub={setSub} />}
      {active === 'installations' && <Installations intent={intent} />}
      {active === 'stock' && <WorkshopStock />}
    </>
  );
}

function WorkshopStock() {
  const { me, toast, money, go, feature } = useApp();
  const canAdd = canEdit(me, 'repairs') || canEdit(me, 'stock');
  const fullStock = canEdit(me, 'stock');
  const itemFields = useItemFields(false);
  const [modal, setModal] = useState(null);
  const [d, setD] = useState(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);

  const load = useCallback(
    () =>
      api('/workshop/stock')
        .then(setD)
        .catch((e) => toast(e.message)),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (q.trim().length < 2) {
      setFound(null);
      return;
    }
    const t = setTimeout(
      () =>
        api('/workshop/parts?q=' + encodeURIComponent(q))
          .then(setFound)
          .catch(() => {}),
      250,
    );
    return () => clearTimeout(t);
  }, [q]);

  const refreshSearch = () => {
    if (q.trim().length >= 2)
      api('/workshop/parts?q=' + encodeURIComponent(q))
        .then(setFound)
        .catch(() => {});
  };
  const tracks = (s) => feature('serials') && s.track_serials;
  // Workshop staff add spare parts to the shop stock; the online-store fields stay on the Stock page.
  const openNew = () =>
    setModal({
      title: 'Add stock: new spare part',
      intro: 'The part is added to the shop stock so it can be assigned to repair tickets.',
      fields: fullStock
        ? itemFields
        : itemFields.filter((f) => !['on_store', 'store_description'].includes(f.name)),
      initial: { low_threshold: 2 },
      onSave: async (v) => {
        const it = await api('/stock', { method: 'POST', body: { ...v, workshop: true } });
        toast(`${it.name} added to stock (${it.quantity} ${it.unit})`);
        load();
        refreshSearch();
      },
    });
  const openIn = (s) =>
    setModal({
      title: `Stock in: ${s.name}`,
      intro: `Currently ${s.quantity} ${s.unit} in stock.`,
      fields: tracks(s)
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
        const it = await api(`/stock/${s.id}/adjust`, {
          method: 'POST',
          body: { change: tracks(s) ? 1 : +qty, reason, serials, workshop: true },
        });
        toast(`${it.name}: now ${it.quantity} ${it.unit} in stock`);
        load();
        refreshSearch();
      },
    });
  const inBtn = (s) =>
    canAdd && (
      <td className="num">
        <button type="button" className="small" onClick={() => openIn(s)}>
          <PackagePlus size={14} />
          Stock in
        </button>
      </td>
    );

  if (!d) return <div className="card">Loading…</div>;
  const t = d.totals;
  const openTicket = (number) => go('workshop', { sub: 'repairs', q: number });

  return (
    <div className="ws">
      <div className="ws-kpis">
        <Kpi icon={Laptop} tone="blue" label="Customer devices in the workshop" value={t.devices} />
        <Kpi icon={Clock} tone="amber" label="In for 7 days or more" value={t.overdue} />
        <Kpi
          icon={PackageMinus}
          tone="violet"
          label={`Parts out on open jobs (${money(t.partsValue)})`}
          value={t.partsOnJobs}
        />
        <Kpi
          icon={AlertTriangle}
          tone="green"
          label="Spare parts running low"
          value={t.lowSpares}
        />
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Devices in the workshop now</h3>
        <div className="ws-chips" style={{ marginBottom: 10 }}>
          {Object.entries(d.byStatus).map(([k, n]) => (
            <span key={k} className={`ws-st st-${k}`}>
              {STATUS[k]} <b>{n}</b>
            </span>
          ))}
          {Object.entries(d.byType).map(([k, n]) => (
            <span key={k} className="tag">
              {k}: {n}
            </span>
          ))}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Device</th>
                <th>Serial / IMEI</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Technician</th>
                <th className="num">Days in</th>
              </tr>
            </thead>
            <tbody>
              {d.devices.length === 0 && (
                <tr>
                  <td colSpan={7} className="empty">
                    No customer devices in the workshop.
                  </td>
                </tr>
              )}
              {d.devices.map((r) => (
                <tr key={r.id} onClick={() => openTicket(r.number)} style={{ cursor: 'pointer' }}>
                  <td>
                    <b>{r.number}</b>
                  </td>
                  <td>{[r.device_type, r.device].filter(Boolean).join(' · ')}</td>
                  <td className="mono">{r.serial || '—'}</td>
                  <td>
                    {r.customer_name}
                    <span className="sub">{r.phone}</span>
                  </td>
                  <td>
                    <span className={`ws-st st-${r.status}`}>{STATUS[r.status]}</span>
                  </td>
                  <td>{r.technician_name || '—'}</td>
                  <td className={`num${r.days_in >= 7 ? ' neg' : ''}`}>
                    <b>{r.days_in}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Parts taken out of stock for open jobs</h3>
        <p className="hint" style={{ marginTop: 0 }}>
          These left the shop stock and are sitting in the workshop on jobs not completed yet.
          Removing a part from a ticket puts it back in stock.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Part</th>
                <th className="num">Qty</th>
                <th className="num">Value</th>
                <th>On tickets</th>
              </tr>
            </thead>
            <tbody>
              {d.onJobs.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty">
                    No parts out on open jobs.
                  </td>
                </tr>
              )}
              {d.onJobs.map((r) => (
                <tr key={r.item_id ?? r.name}>
                  <td>
                    <b>{r.name}</b>
                  </td>
                  <td className="num">{r.qty}</td>
                  <td className="num">{money(r.value)}</td>
                  <td>
                    {r.tickets.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className="small ghost"
                        onClick={() => openTicket(n)}
                      >
                        {n}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div
          className="row"
          style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}
        >
          <h3 style={{ margin: 0 }}>Spare parts in stock</h3>
          {canAdd && (
            <button type="button" className="primary" onClick={openNew}>
              <Plus />
              Add stock
            </button>
          )}
        </div>
        <div className="search-inline" style={{ maxWidth: 420, marginBottom: 10 }}>
          <Search />
          <input
            type="search"
            placeholder="Check any part in stock: name, brand, model, SKU…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="table-wrap">
          {found ? (
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Category</th>
                  <th className="num">In stock</th>
                  <th className="num">Price</th>
                  {canAdd && <th />}
                </tr>
              </thead>
              <tbody>
                {found.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      Nothing found.
                    </td>
                  </tr>
                )}
                {found.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                      <span className="sub">{[s.brand, s.model].filter(Boolean).join(' ')}</span>
                    </td>
                    <td>{s.category || '—'}</td>
                    <td className={`num${s.quantity <= 0 ? ' neg' : ''}`}>
                      <b>{s.quantity}</b> {s.unit}
                    </td>
                    <td className="num">{money(s.unit_price)}</td>
                    {inBtn(s)}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Workshop spare part</th>
                  <th className="num">In stock</th>
                  <th className="num">Used last 30 days</th>
                  <th className="num">Used in total</th>
                  <th>Last used</th>
                  {canAdd && <th />}
                </tr>
              </thead>
              <tbody>
                {d.spares.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty">
                      No workshop parts yet. Use Add stock, or search above to check any item.
                    </td>
                  </tr>
                )}
                {d.spares.map((s) => {
                  const low = s.quantity <= s.low_threshold;
                  return (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                        <span className="sub">
                          {[s.category, s.brand, s.model].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className={`num${low ? ' neg' : ''}`}>
                        <b>{s.quantity}</b> {s.unit}
                        {low && (
                          <span className="sub">
                            {s.quantity <= 0 ? 'Out of stock' : 'Running low'}
                          </span>
                        )}
                      </td>
                      <td className="num">{s.used_30d}</td>
                      <td className="num">{s.used_total}</td>
                      <td>{s.last_used?.slice(0, 10) || '—'}</td>
                      {inBtn(s)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </div>
  );
}

function Kpi({ icon: Icon, tone, label, value }) {
  return (
    <div className={`ws-kpi ${tone}`}>
      <span className="ico">
        <Icon />
      </span>
      <span>
        <small>{label}</small>
        <b>{value ?? '—'}</b>
      </span>
    </div>
  );
}
