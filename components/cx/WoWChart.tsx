'use client';

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';

export interface TrendMetric {
  key: string;
  label: string;
  domain: [number, number | 'auto'];
  format: (v: number) => string;
  /** Axis tick text, when the full tooltip format is too long. */
  tick?: (v: number) => string;
}

interface WoWChartProps {
  data: ({ week: string } & Record<string, unknown>)[];
  metrics: TrendMetric[];
  /** `week` value of the week that has not finished yet. */
  inProgressWeek?: string;
}

export function formatWeek(weekStart: string): string {
  const d = new Date(weekStart);
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** One small chart per metric over the same weeks: different units never share a Y axis. */
export default function WoWChart({ data, metrics, inProgressWeek }: WoWChartProps) {
  const tickStyle = { fill: 'var(--qa-text-2)', fontSize: 11 };
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full">
      {metrics.map(m => (
        <div key={m.key} className="min-w-0">
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--qa-text)', marginBottom: 4 }}>{m.label}</div>
          <ResponsiveContainer width="100%" height={180}>
            <LineChart data={data} margin={{ top: 16, right: 32, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--qa-border)" />
              <XAxis dataKey="week" tick={tickStyle} axisLine={{ stroke: 'var(--qa-border)' }} tickLine={false} />
              <YAxis domain={m.domain} tickFormatter={m.tick ?? m.format} tick={tickStyle} axisLine={false} tickLine={false} width={48} />
              <Tooltip
                contentStyle={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, fontSize: 12 }}
                labelStyle={{ color: 'var(--qa-text-2)' }}
                itemStyle={{ color: 'var(--qa-text)' }}
                formatter={(value: any) => [typeof value === 'number' ? m.format(value) : '—', m.label]}
              />
              {inProgressWeek && (
                <ReferenceLine x={inProgressWeek} stroke="var(--qa-text-3)" strokeDasharray="4 4"
                  label={{ value: 'In progress', position: 'top', fill: 'var(--qa-text-3)', fontSize: 10 }} />
              )}
              <Line type="monotone" dataKey={m.key} name={m.label} stroke="var(--accent)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ))}
    </div>
  );
}
