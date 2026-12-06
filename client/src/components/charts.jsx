import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { TrendingDown, TrendingUp } from 'lucide-react';

export const COLORS = {
  blue: '#e10600', // brand red (main series)
  orange: '#f5a524',
  teal: '#14b8a6',
  pink: '#ec4899',
  sky: '#22b8f0',
  violet: '#6d4bd8',
  ok: '#16a34a',
  warn: '#f59e0b',
  bad: '#ef4444',
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function Trend({ value }) {
  if (value == null) return null;
  const down = value < 0;
  const Icon = down ? TrendingDown : TrendingUp;
  return (
    <span className={`trend ${down ? 'down' : ''}`}>
      <Icon />
      {Math.abs(value)}%
    </span>
  );
}

/** Small chart at the bottom of a KPI card. type: area | bars | dots | line */
export function Spark({ data, dataKey, color, type = 'area' }) {
  const values = data.map((item) => Number(item[dataKey]) || 0);
  if (values.length === 0) return <div className="spark" aria-hidden="true" />;

  const width = 120;
  const height = 44;
  const inset = 4;
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const range = max - min || 1;
  const points = values.map((value, index) => ({
    x: values.length === 1 ? width / 2 : (index / (values.length - 1)) * width,
    y:
      max === 0
        ? height - inset
        : inset + ((max - value) / range) * (height - inset * 2),
  }));
  const line = points.map((point) => `${point.x},${point.y}`).join(' ');
  const area = `${line} ${width},${height} 0,${height}`;
  const barMax = Math.max(1, ...values);
  const barWidth = Math.max(2, (width / values.length) * 0.58);

  return (
    <div className="spark" aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" focusable="false">
        {type === 'bars' ? (
          values.map((value, index) => {
            const barHeight = value > 0 ? (value / barMax) * (height - inset * 2) : 0;
            const x = points[index].x - barWidth / 2;
            return (
              <rect
                key={index}
                x={x}
                y={height - inset - barHeight}
                width={barWidth}
                height={barHeight}
                rx="1.5"
                fill={color}
                opacity="0.82"
              />
            );
          })
        ) : (
          <>
            {type === 'area' && <polygon points={area} fill={color} opacity="0.12" />}
            <polyline
              points={line}
              fill="none"
              stroke={color}
              strokeWidth={type === 'dots' ? 1.5 : 2}
              strokeDasharray={type === 'dots' ? '3 4' : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {type === 'dots' &&
              points.map((point, index) => (
                <circle key={index} cx={point.x} cy={point.y} r="2.5" fill={color} />
              ))}
          </>
        )}
      </svg>
    </div>
  );
}

function ChartTooltip({ active, payload, label, series, format }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tooltip-box">
      <div className="t">{label}</div>
      {series.map((s) => {
        const p = payload.find((x) => x.dataKey === s.key);
        return p ? (
          <div key={s.key}>
            <span className="swatch" style={{ background: s.color }} />
            {s.label}: <b>{format(p.value)}</b>
          </div>
        ) : null;
      })}
    </div>
  );
}

const compact = (n) =>
  Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Smooth area chart with gradient fills, used for the big flow charts. */
export function FlowChart({ data, series, format = (v) => v, height = 300 }) {
  const animate = !prefersReducedMotion();
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: -6, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`fc-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="#eef0f4" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#7b8194', fontSize: 12 }}
            interval="preserveStartEnd"
            minTickGap={8}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#7b8194', fontSize: 12 }}
            tickFormatter={compact}
            width={48}
          />
          <Tooltip
            content={<ChartTooltip series={series} format={format} />}
            cursor={{ stroke: '#c7cbd8', strokeDasharray: '4 4' }}
          />
          {series.map((s) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={2.5}
              fill={`url(#fc-${s.key})`}
              isAnimationActive={animate}
              animationDuration={260}
              animationEasing="ease-out"
              activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Grouped bars for reports. */
export function BarsChart({ data, series, format = (v) => v, height = 280 }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 10, left: -6, bottom: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke="#eef0f4" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#7b8194', fontSize: 12 }}
            interval="preserveStartEnd"
            minTickGap={6}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#7b8194', fontSize: 12 }}
            tickFormatter={compact}
            width={48}
          />
          <Tooltip
            content={<ChartTooltip series={series} format={format} />}
            cursor={{ fill: '#f3f4f8' }}
          />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[5, 5, 0, 0]} maxBarSize={26} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut with a label in the middle and a legend underneath. */
export function Donut({ data, centerValue, centerLabel, format = (v) => v }) {
  const total = data.reduce((t, d) => t + d.value, 0);
  const shown = total > 0 ? data : [{ name: 'None', value: 1, color: '#eceef3' }];
  return (
    <>
      <div className="donut-wrap">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={shown}
              dataKey="value"
              nameKey="name"
              innerRadius="66%"
              outerRadius="92%"
              paddingAngle={total > 0 ? 3 : 0}
              cornerRadius={6}
              stroke="none"
              isAnimationActive={false}
            >
              {shown.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center">
          <div>
            <b>{centerValue}</b>
            <small>{centerLabel}</small>
          </div>
        </div>
      </div>
      <ul className="legend">
        {data.map((d) => (
          <li key={d.name}>
            <span className="swatch" style={{ background: d.color }} />
            {d.name}
            <b>{format(d.value)}</b>
          </li>
        ))}
      </ul>
    </>
  );
}
