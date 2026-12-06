'use client';

import { PLATFORM_LABEL, type Competitor } from '@/lib/bonds/types';
import { median, type CompareResult, type WintComparison } from '@/lib/bonds/compare';
import { Stats } from './CommonWithWint';
import { C, ExternalLink, Muted, bps, months, pct } from './ui';

export const RESULT_TEXT: Record<CompareResult, string> = {
  losing: 'They pay more', tie: 'Tie', winning: 'Wint pays more',
  different_tenure: 'Diff. tenure', not_comparable: 'Not comparable', not_listed: 'Only Wint',
};
const RESULT_STYLE: Record<CompareResult, string> = {
  losing: 'bg-[var(--color-background-danger)] text-[var(--color-text-danger)]',
  tie: 'bg-[var(--color-background-warning)] text-[var(--color-text-warning)]',
  winning: 'bg-[var(--color-background-success)] text-[var(--color-text-success)]',
  different_tenure: 'bg-[var(--color-background-info)] text-[var(--color-text-info)]',
  not_comparable: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
  not_listed: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
};
export const gapTone = (v: number | null | undefined) =>
  v === null || v === undefined ? C.muted : v >= 5 ? 'text-[var(--color-text-danger)]' : v <= -5 ? 'text-[var(--color-text-success)]' : 'text-[var(--color-text-warning)]';

export function ResultTag({ r }: { r: CompareResult }) {
  return <span className={`inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${RESULT_STYLE[r]}`}>{RESULT_TEXT[r]}</span>;
}

/** A competitor's offer of the same ISIN: YTM, then tenure and gap in bps (or why there is no gap). */
export function CompetitorCell({ row, c }: { row: WintComparison; c: Competitor }) {
  const cell = row.competitors[c];
  if (cell.result === 'not_listed') return <span className={C.muted}>—</span>;
  const o = cell.match ?? cell.offers.find((x) => x.status === 'live') ?? cell.offers[0];
  const why = cell.match ? null : cell.result === 'different_tenure' ? 'diff. tenure' : o.status.replace('_', ' ');
  return (
    <div className={cell.match ? '' : C.muted} title={[o.yieldLabel, o.yieldNote, o.stale ? 'stale' : null].filter(Boolean).join(' · ')}>
      <ExternalLink href={o.url}><span className={cell.match ? 'font-semibold' : ''}>{pct(o.xirrPct)}</span></ExternalLink>
      {o.yieldLabel === 'YTM (advertised)' && <span className="text-[var(--color-text-warning)]">*</span>}
      <Muted>{months(o.tenureMonths)} · {why ?? <span className={gapTone(cell.gapBps)}>{bps(cell.gapBps)}</span>}</Muted>
    </div>
  );
}

export function GapSummary({ rows }: { rows: WintComparison[] }) {
  const n = (r: CompareResult) => rows.filter((x) => x.result === r).length;
  const med = median(rows.map((r) => r.best?.gapBps).filter((g): g is number => g !== undefined && g !== null));
  return <Stats items={[
    ['Also elsewhere', rows.filter((r) => r.listedOn > 0).length],
    ['They pay more', n('losing'), 'text-[var(--color-text-danger)]'],
    ['Tie', n('tie'), 'text-[var(--color-text-warning)]'],
    ['Wint pays more', n('winning'), 'text-[var(--color-text-success)]'],
    ['Diff. tenure', n('different_tenure')],
    ['Median gap (bps)', med === null ? '—' : bps(Math.round(med)), gapTone(med)],
  ]} />;
}

export const bestOn = (r: WintComparison) => (r.best ? PLATFORM_LABEL[r.best.platform] : null);
