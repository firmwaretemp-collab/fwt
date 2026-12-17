import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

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
  const seg = payload[0];
  if (typeof seg.dataKey !== 'string' || !seg.dataKey.startsWith('duration_')) return null;
  const wo = seg.payload?.[`meta_${seg.dataKey.slice('duration_'.length)}`];
  if (!wo) return null;
  return (
    <div className="chart-tip">
      <div className="chart-tip-title">{wo.wo_number || '-'} - {wo.customer || '-'}</div>
      <div>{formatFull(wo.timeline_start_at || wo.started_at)} → {formatFull(wo.estimated_completion_date || wo.ended_at)}</div>
    </div>
  );
}

export default function EngineerGantt({ rows = [] }) {
  if (!rows.length) return <div className="text-muted">No active assignments.</div>;

  const now = Date.now();
  const ranges = rows
    .filter((row) => row.wo_id && (row.timeline_start_at || row.started_at))
    .map((row) => {
      const start = new Date(row.timeline_start_at || row.started_at).getTime();
      const endValue = row.estimated_completion_date || row.ended_at || now;
      // Floor to one day so same-day assignments stay visible.
      const end = Math.max(new Date(endValue).getTime(), start + DAY);
      return { start, end };
    });
  const domainStart = startOfDay(ranges.length ? Math.min(...ranges.map((r) => r.start)) : now - 7 * DAY);
  const domainEnd = endOfDay(Math.max(now, ...ranges.map((r) => r.end)));

  const byEngineer = [];
  const seen = new Map();
  for (const row of rows) {
    let g = seen.get(row.coder_id);
    if (!g) { g = { coder_id: row.coder_id, engineer: row.engineer, wos: [] }; seen.set(row.coder_id, g); byEngineer.push(g); }
    if (row.wo_id && (row.timeline_start_at || row.started_at)) g.wos.push(row);
  }

  let maxSlots = 0;
  const chartRows = byEngineer.map((g) => {
    const wos = g.wos.slice().sort((a, b) => new Date(a.timeline_start_at || a.started_at) - new Date(b.timeline_start_at || b.started_at));
    maxSlots = Math.max(maxSlots, wos.length);
    const out = { label: wos.length ? g.engineer : `${g.engineer} · idle`, coder_id: g.coder_id };
    let prevEnd = domainStart;
    wos.forEach((wo, i) => {
      const start = new Date(wo.timeline_start_at || wo.started_at).getTime();
      const endValue = wo.estimated_completion_date || wo.ended_at || now;
      const end = Math.max(new Date(endValue).getTime(), start + DAY);
      // shortcut: overlapping same-engineer WOs render end-to-start, not overlapped, upgrade to custom SVG shapes if overlap becomes real
      const gap = Math.max(0, start - prevEnd);
      out[`offset_${i}`] = gap;
      out[`duration_${i}`] = end - start;
      out[`meta_${i}`] = { ...wo, engineer: g.engineer };
      prevEnd = start + gap + (end - start);
    });
    return out;
  });

  const slots = Array.from({ length: maxSlots }, (_, i) => i);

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
          <Tooltip shared={false} content={<GanttTooltip />} />
          {slots.flatMap((i) => [
            <Bar key={`o${i}`} dataKey={`offset_${i}`} stackId="g" fill="transparent" isAnimationActive={false} />,
            <Bar key={`d${i}`} dataKey={`duration_${i}`} stackId="g" isAnimationActive={false} radius={[4, 4, 4, 4]}>
              {chartRows.map((row) => {
                const wo = row[`meta_${i}`];
                return <Cell key={`${row.coder_id}-${i}`} fill={wo ? (STATUS_COLORS[wo.status] || 'var(--text-faint)') : 'transparent'} />;
              })}
            </Bar>,
          ])}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
