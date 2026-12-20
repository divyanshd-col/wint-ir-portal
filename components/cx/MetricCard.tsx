'use client';

interface MetricCardProps {
  label: string;
  value: number | null;
  benchmark: number | null;
  wowDelta: number | null;
  format: 'score' | 'csat' | 'count';
}

function formatValue(value: number | null, format: MetricCardProps['format']): string {
  if (value === null) return '—';
  if (format === 'score') return `${value.toFixed(1)}%`;
  if (format === 'csat') return `${value.toFixed(2)}/5`;
  return Math.round(value).toString();
}

function formatDelta(delta: number, format: MetricCardProps['format']): string {
  const sign = delta > 0 ? '+' : '';
  if (format === 'score') return `${sign}${delta.toFixed(1)} pts`;
  if (format === 'csat') return `${sign}${delta.toFixed(2)}`;
  return `${sign}${Math.round(delta)}`;
}

export default function MetricCard({ label, value, benchmark, wowDelta, format }: MetricCardProps) {
  const tone = !wowDelta ? 'text-stone-500' : wowDelta > 0 ? 'text-emerald-700' : 'text-red-700';

  return (
    <div className="stat-card flex flex-col gap-2">
      <p className="stat-label">{label}</p>
      <div className="flex items-end justify-between gap-2">
        <span className="stat-value">{formatValue(value, format)}</span>
        {wowDelta !== null && <span className={`text-sm font-medium tabular-nums ${tone}`}>{formatDelta(wowDelta, format)} vs last week</span>}
      </div>
      {benchmark !== null && <p className="text-xs text-stone-500">CX avg: {formatValue(benchmark, format)}</p>}
    </div>
  );
}
