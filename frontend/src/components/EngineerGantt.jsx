import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { statusBadgeMeta } from './StatusBadge';

const DAY = 86400000;
const STATUS_COLORS = {
  ANALYZED: 'var(--warning)',
  FINALIZED: 'var(--production)',
  PRODUCTION: 'var(--success)',
  READY_TO_CLOSE: 'var(--info)',
  COMPLETED: 'var(--success)'
};
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const endOfDay = (ts) => { const d = new Date(ts); d.setHours(23, 59, 59, 999); return d.getTime(); };
const formatDay = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()}`; };
const formatFull = (ts) => {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
};

function GanttTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row?.wo_id) return null;
  const statusMeta = statusBadgeMeta(row.status);
  return (
    <div className="chart-tip">
      <div className="chart-tip-title">{row.wo_number} · {row.engineer}</div>
      <div>{row.customer || '-'}</div>
      <div>{statusMeta.label}</div>
      <div>{formatFull(row.started_at)} → {formatFull(row.ended_at)}</div>
      <div>
        {row.total_hours > 0 ? `${Number(row.total_hours).toFixed(1)}h` : '-'}
        {' · '}{row.open_count}/{row.item_count} open
      </div>
    </div>
  );
}

export default function EngineerGantt({ rows = [] }) {
  if (!rows.length) return <div className="text-muted">No active assignments.</div>;

  const now = Date.now();
  const ranges = rows
    .filter((row) => row.wo_id && row.started_at)
    .map((row) => {
      const start = new Date(row.started_at).getTime();
      // Floor to one day so same-day assignments stay visible.
      const end = Math.max(new Date(row.ended_at || now).getTime(), start + DAY);
      return { start, end };
    });
  const domainStart = startOfDay(ranges.length ? Math.min(...ranges.map((r) => r.start)) : now - 7 * DAY);
  const domainEnd = endOfDay(Math.max(now, ...ranges.map((r) => r.end)));

  const chartRows = rows.map((row) => {
    if (!row.wo_id || !row.started_at) {
      return { ...row, label: `${row.engineer} · idle`, offset: null, duration: null };
    }
    const start = new Date(row.started_at).getTime();
    const end = Math.max(new Date(row.ended_at || now).getTime(), start + DAY);
    return {
      ...row,
      label: `${row.engineer}`,
      offset: start - domainStart,
      duration: end - start,
    };
  });

  const usedStatuses = Object.keys(STATUS_COLORS).filter((status) => chartRows.some((row) => row.status === status));

  return (
    <div>
      <ResponsiveContainer width="100%" height={Math.max(200, chartRows.length * 34 + 40)}>
        <BarChart
          data={chartRows}
          layout="vertical"
          margin={{ top: 8, right: 24, left: 8, bottom: 8 }}
          barCategoryGap={6}
        >
          <CartesianGrid strokeDasharray="3 6" stroke="var(--chart-grid)" horizontal={false} />
          <XAxis
            type="number"
            domain={[0, domainEnd - domainStart]}
            tickFormatter={(value) => formatDay(domainStart + value)}
            stroke="var(--chart-axis)"
            tickLine={false}
            axisLine={{ stroke: 'var(--chart-grid)' }}
            fontSize={11}
            tickCount={6}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={200}
            stroke="var(--chart-axis)"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 14 }}
          />
          <Tooltip content={<GanttTooltip />} cursor={{ fill: 'var(--chart-cursor)' }} />
          <Bar dataKey="offset" stackId="wo" fill="transparent" isAnimationActive={false} />
          <Bar dataKey="duration" stackId="wo" isAnimationActive={false} radius={[4, 4, 4, 4]}>
            {chartRows.map((row) => (
              <Cell
                key={`${row.coder_id}-${row.wo_id || 'idle'}`}
                fill={STATUS_COLORS[row.status] || 'var(--text-faint)'}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
