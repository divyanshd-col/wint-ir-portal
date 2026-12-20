'use client';
import { useState, useEffect } from 'react';
import WoWChart, { formatWeek, type TrendMetric } from '@/components/cx/WoWChart';
import Skeleton from '@/components/shell/Skeleton';

interface WeekData {
  weekStart:          string;
  weekLabel:          string;
  iqsPct:             number | null;
  automationPct:      number | null;
  avgResolutionSecs:  number | null;
  avgResolutionLabel: string | null;
}

interface Props {
  dispositions: string[];
}

const DownloadIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/>
  </svg>
);

const minutes = (secs: number) => {
  const m = Math.floor(secs / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${Math.round(secs % 60)}s`;
};

const TREND_METRICS: TrendMetric[] = [
  { key: 'iqsPct',            label: 'IQS avg',             domain: [0, 100],    format: v => `${v}` },
  { key: 'automationPct',     label: 'Automation %',        domain: [0, 100],    format: v => `${v}%` },
  { key: 'avgResolutionSecs', label: 'Avg Resolution Time', domain: [0, 'auto'], format: minutes, tick: v => `${Math.round(v / 60)}m` },
];

function downloadCSV(weeks: WeekData[], disposition: string) {
  const lines = [['Week','IQS Avg','Automation %','Avg Resolution Time'].join(',')];
  for (const w of weeks) {
    lines.push([
      `"${w.weekLabel}"`,
      w.iqsPct ?? '—',
      w.automationPct != null ? `${w.automationPct}%` : '—',
      w.avgResolutionLabel ?? '—',
    ].join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = `qa-wow-trend-${disposition}.csv`; a.click();
  URL.revokeObjectURL(url);
}

export default function WoWTrendChart({ dispositions }: Props) {
  const [selectedDispo, setSelectedDispo] = useState('all');
  const [weeks,   setWeeks]   = useState<WeekData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const url = `/api/cx/qa/wow-trend?disposition=${encodeURIComponent(selectedDispo)}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setWeeks(data);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [selectedDispo]);

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ padding: 24 }}>
        {/* Chart header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 className="card-title" style={{ margin: 0 }}>Week-on-Week Trends</h3>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* Disposition selector */}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)' }}>
                Disposition
              </span>
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <select
                  value={selectedDispo}
                  onChange={e => setSelectedDispo(e.target.value)}
                  style={{
                    appearance: 'none', height: 32, padding: '0 30px 0 12px',
                    background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8,
                    fontFamily: 'inherit', fontSize: 13, color: 'var(--qa-text)', cursor: 'pointer',
                    minWidth: 168,
                  }}
                >
                  <option value="all">All Dispositions</option>
                  {dispositions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
                <span style={{ position: 'absolute', right: 11, fontSize: 10, color: 'var(--qa-text-2)', pointerEvents: 'none' }}>▾</span>
              </div>
            </label>

            <button
              onClick={() => downloadCSV(weeks, selectedDispo)}
              disabled={loading || !weeks.length}
              title="Export as CSV"
              style={{
                width: 28, height: 28, border: '1px solid var(--qa-border)', borderRadius: 6,
                background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <DownloadIcon />
            </button>
          </div>
        </div>

        {loading || weeks.length === 0 ? (
          <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--qa-text-3)', fontSize: 13 }}>
            {loading ? <Skeleton /> : 'No data for this period'}
          </div>
        ) : (
          <div style={{ marginTop: 12 }}>
            <WoWChart data={weeks.map(w => ({ ...w, week: formatWeek(w.weekStart) }))} metrics={TREND_METRICS} />
          </div>
        )}
      </div>
    </div>
  );
}
