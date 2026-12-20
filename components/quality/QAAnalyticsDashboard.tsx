'use client';
import { useState, useEffect, useCallback } from 'react';
import PendingReviewCard from './PendingReviewCard';
import IQSRingCard from './IQSRingCard';
import DispositionTreeTable from './DispositionTreeTable';
import WoWTrendChart from './WoWTrendChart';
import PeriodFilter from './PeriodFilter';

// ── Types ──────────────────────────────────────────────────────────────────

export interface DispositionRow {
  disposition:    string;
  count:          number;
  pct:            number | null;
  csatChat:       number | null;
  csatCall:       number | null;
  aiChatCsat:     number | null;
  pctDeflected:   number | null;
  iqsChat:        number | null;
  iqsCall:        number | null;
  resolutionSecs: number | null;
  children: SubDispositionRow[];
}

export interface SubDispositionRow {
  subDisposition: string;
  count:          number;
  pct:            number | null;
  csatChat:       number | null;
  csatCall:       number | null;
  aiChatCsat:     number | null;
  pctDeflected:   number | null;
  iqsChat:        number | null;
  iqsCall:        number | null;
  resolutionSecs: number | null;
}

export interface AnalyticsData {
  pending: { total: number; chats: number; calls: number };
  iqs:     { chat: number | null; call: number | null; email: number | null };
  byDisposition: DispositionRow[];
}

export type Period = '7' | '30' | 'custom';

// ── Component ─────────────────────────────────────────────────────────────

export default function QAAnalyticsDashboard() {
  const [period, setPeriod] = useState<Period>(() => {
    try { return (sessionStorage.getItem('qa_period') as Period) || '7'; } catch { return '7'; }
  });
  const [customFrom, setCustomFrom] = useState(() => {
    try { return sessionStorage.getItem('qa_custom_from') || ''; } catch { return ''; }
  });
  const [customTo, setCustomTo] = useState(() => {
    try { return sessionStorage.getItem('qa_custom_to') || ''; } catch { return ''; }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem('qa_period', period);
      if (customFrom) sessionStorage.setItem('qa_custom_from', customFrom); else sessionStorage.removeItem('qa_custom_from');
      if (customTo)   sessionStorage.setItem('qa_custom_to',   customTo);   else sessionStorage.removeItem('qa_custom_to');
    } catch {}
  }, [period, customFrom, customTo]);

  const [data,    setData]    = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  function fmtDate(iso: string) {
    const d = new Date(iso + 'T00:00:00Z');
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }

  const periodLabel = period === '7' ? 'Last 7 days'
    : period === 'custom' && customFrom && customTo
      ? `${fmtDate(customFrom)} – ${fmtDate(customTo)}`
      : 'Last 30 days';

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      let url = `/api/cx/qa/analytics?period=${period}`;
      if (period === 'custom' && customFrom && customTo) {
        url += `&from=${customFrom}&to=${customTo}`;
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error(await res.text());
      setData(await res.json());
    } catch (e: any) {
      setError(e.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const allDispositions = (data?.byDisposition ?? []).map(d => d.disposition);

  return (
    <div style={{ position: 'relative' }}>
      {/* ── Page header ─────────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <h1 className="dup-title" style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>Analytics</h1>

        <PeriodFilter
          showAll={false}
          value={{ period, customFrom, customTo }}
          onChange={v => {
            if (v.period === 'custom') { setCustomFrom(v.customFrom ?? ''); setCustomTo(v.customTo ?? ''); }
            setPeriod(v.period as Period);
          }}
        />
      </div>

      {/* ── Error ───────────────────────────────────────────────────── */}
      {error && (
        <div style={{ padding: '12px 16px', background: '#fee2e2', borderRadius: 8, color: '#b91c1c', marginBottom: 24, fontSize: 13 }}>
          {error}
        </div>
      )}

      {/* ── Stat cards ──────────────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16, marginBottom: 32 }}>
        <PendingReviewCard
          data={loading ? null : (data?.pending ?? null)}
          loading={loading}
        />
        <IQSRingCard
          data={loading ? null : (data?.iqs ?? null)}
          loading={loading}
        />
      </div>

      {/* ── By Disposition ──────────────────────────────────────────── */}
      <section style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>By Disposition</h2>
          <span style={{ fontSize: 11, color: 'var(--qa-text-3)', fontStyle: 'italic' }}>
            {periodLabel}
          </span>
        </div>

        <DispositionTreeTable
          rows={data?.byDisposition ?? []}
          loading={loading}
          periodLabel={periodLabel}
          totalChatIQS={data?.iqs?.chat}
          totalCallIQS={data?.iqs?.call}
        />
      </section>

      {/* ── Week-on-Week Trends ──────────────────────────────────────── */}
      <section style={{ marginBottom: 32 }}>
        <WoWTrendChart dispositions={allDispositions} />
      </section>
    </div>
  );
}
