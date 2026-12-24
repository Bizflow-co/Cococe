import { useEffect, useState } from 'react';
import { Gift, Trophy, TrendingUp, TrendingDown, Printer, Users, Package, CalendarHeart } from 'lucide-react';
import { api, todayStr, useApp } from '../lib.js';
import { BarsChart } from './charts.jsx';
import '../holiday.css';

/* Christmas & New Year on the dashboard (seasonal.js): holiday sales tracker and the year in review. */

const pct = (v) => (v == null ? null : `${v > 0 ? '+' : ''}${v}%`);
const fmtDay = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Change({ value, against }) {
  if (value == null) return <small className="holiday-change">No sales on the same days last year</small>;
  const up = value >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <small className={`holiday-change ${up ? 'up' : 'down'}`}>
      <Icon /> {pct(value)} {against}
    </small>
  );
}

function TopList({ title, icon: Icon, rows, money, sub }) {
  return (
    <div className="holiday-list">
      <h4>
        <Icon /> {title}
      </h4>
      {rows.length === 0 ? (
        <p className="hint">Nothing yet.</p>
      ) : (
        <ol>
          {rows.map((r, i) => (
            <li key={r.name + i}>
              <span className="n">{i + 1}</span>
              <span className="grow">
                {r.name}
                <small>{sub(r)}</small>
              </span>
              <b>{money(r.revenue)}</b>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Dashboard: the holiday sales tracker (during the season) and the year in review (December, January). */
export function HolidayInsights() {
  const { money } = useApp();
  const [data, setData] = useState(null);
  const [year, setYear] = useState(null);
  useEffect(() => {
    api('/season/insights' + (year ? '?year=' + year : ''))
      .then(setData)
      .catch(() => setData(null));
  }, [year]);
  if (!data || (!data.tracker && !data.year)) return null;
  const t = data.tracker;
  const y = data.year;
  const thisYear = Number(todayStr().slice(0, 4));

  return (
    <div className="holiday-insights">
      {t && (
        <section className="card holiday-card tracker" aria-labelledby="holiday-tracker-title">
          <div className="card-title">
            <div>
              <h3 id="holiday-tracker-title">
                <Gift /> Holiday sales tracker
              </h3>
              <span className="sub">
                {fmtDay(t.start)} to {fmtDay(t.end)} · season ends {fmtDay(t.seasonEnd)}
              </span>
            </div>
          </div>
          <div className="holiday-tracker-body">
            <div className="holiday-figures">
              <div>
                <small>Sales this season</small>
                <strong>{money(t.revenue)}</strong>
                <Change value={t.change} against={`vs ${money(t.lastYear)} last year`} />
              </div>
              <div>
                <small>Sales</small>
                <strong>{t.count}</strong>
                <small>{t.units} items sold</small>
              </div>
            </div>
            <TopList
              title="Best sellers this season"
              icon={Package}
              rows={t.products}
              money={money}
              sub={(r) => `${r.qty} sold`}
            />
          </div>
        </section>
      )}

      {y && (
        <section className="card holiday-card review" aria-labelledby="holiday-review-title">
          <div className="card-title">
            <div>
              <h3 id="holiday-review-title">
                <Trophy /> {y.year} in review
              </h3>
              <span className="sub">The whole year, 1 January to 31 December</span>
            </div>
            <div className="row">
              <select
                value={y.year}
                onChange={(e) => setYear(Number(e.target.value))}
                aria-label="Year"
                style={{ width: 'auto' }}
              >
                {[0, 1, 2].map((n) => (
                  <option key={n} value={thisYear - n}>
                    {thisYear - n}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="small"
                onClick={() => {
                  // print only this card
                  document.body.classList.add('print-year-review');
                  const done = () => {
                    document.body.classList.remove('print-year-review');
                    window.removeEventListener('afterprint', done);
                  };
                  window.addEventListener('afterprint', done);
                  window.print();
                }}
              >
                <Printer /> Print
              </button>
            </div>
          </div>
          <div className="holiday-kpis">
            <div>
              <small>Total sales</small>
              <strong>{money(y.revenue)}</strong>
              <Change value={y.change} against={`vs ${y.year - 1}`} />
            </div>
            <div>
              <small>Sales made</small>
              <strong>{y.count.toLocaleString()}</strong>
              <small>{y.units.toLocaleString()} items sold</small>
            </div>
            <div>
              <small>Best month</small>
              <strong>{y.bestMonth ? y.bestMonth.month : '–'}</strong>
              <small>{y.bestMonth ? money(y.bestMonth.revenue) : 'No sales yet'}</small>
            </div>
            <div>
              <small>Credits collected</small>
              <strong>{money(y.creditsCollected)}</strong>
              <small>Paid back to us by customers</small>
            </div>
            <div>
              <small>Loans repaid</small>
              <strong>{money(y.loansRepaid)}</strong>
              <small>Paid back by the business</small>
            </div>
          </div>
          <div className="holiday-review-body">
            <div className="holiday-chart">
              <h4>
                <CalendarHeart /> Sales by month
              </h4>
              <BarsChart
                data={y.months.map((m) => ({ label: m.month, revenue: m.revenue }))}
                series={[{ key: 'revenue', label: 'Sales', color: '#15803d' }]}
                format={money}
                height={220}
              />
            </div>
            <TopList title="Top products" icon={Package} rows={y.products} money={money} sub={(r) => `${r.qty} sold`} />
            <TopList
              title="Top customers"
              icon={Users}
              rows={y.customers}
              money={money}
              sub={(r) => `${r.count} purchase${r.count === 1 ? '' : 's'}`}
            />
          </div>
        </section>
      )}
    </div>
  );
}
