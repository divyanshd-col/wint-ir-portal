'use client';

import { PLATFORM_LABEL, type Competitor } from '@/lib/bonds/types';
import { median, type CompareResult, type WintComparison } from '@/lib/bonds/compare';
import { Stats } from './CommonWithWint';
import { C, Muted, bps, months, pct } from './ui';

export const RESULT_TEXT: Record<CompareResult, string> = {
  losing: 'They pay more', tie: 'Tie', winning: 'Wint pays more',
  different_tenure: 'Diff. tenure', not_comparable: 'Not comparable', not_listed: 'Only Wint',
};
/** Only "they pay more" needs attention, so only it is emphasised; everything else reads quietly. */
const RESULT_STYLE: Record<CompareResult, string> = {
  losing: 'font-semibold', tie: '', winning: '', different_tenure: C.muted, not_comparable: C.muted, not_listed: C.muted,
};
export const gapTone = (v: number | null | undefined) =>
  v === null || v === undefined ? C.muted : v >= 5 ? 'font-semibold' : '';

export function ResultTag({ r }: { r: CompareResult }) {
  return <span className={`whitespace-nowrap ${RESULT_STYLE[r]}`}>{RESULT_TEXT[r]}</span>;
}

/** A competitor's offer of the same ISIN: YTM, then tenure and gap in bps (or why there is no gap). */
export function CompetitorCell({ row, c }: { row: WintComparison; c: Competitor }) {
  const cell = row.competitors[c];
  if (cell.result === 'not_listed') return <span className={C.muted}>—</span>;
  const o = cell.match ?? cell.offers.find((x) => x.status === 'live') ?? cell.offers[0];
  const why = cell.match ? null : cell.result === 'different_tenure' ? 'diff. tenure' : o.status.replace('_', ' ');
  return (
    <div className={cell.match ? '' : C.muted} title={[o.yieldLabel, o.yieldNote, o.stale ? 'stale' : null].filter(Boolean).join(' · ')}>
      <span className={cell.match ? 'font-medium' : ''}>{pct(o.xirrPct)}</span>
      {o.yieldLabel === 'YTM (advertised)' && <span className={C.muted}>*</span>}
      <Muted>{months(o.tenureMonths)} · {why ?? <span className={gapTone(cell.gapBps)}>{bps(cell.gapBps)}</span>}</Muted>
    </div>
  );
}

export function GapSummary({ rows }: { rows: WintComparison[] }) {
  const n = (r: CompareResult) => rows.filter((x) => x.result === r).length;
  const med = median(rows.map((r) => r.best?.gapBps).filter((g): g is number => g !== undefined && g !== null));
  return <Stats items={[
    ['also elsewhere', rows.filter((r) => r.listedOn > 0).length],
    ['they pay more', n('losing')],
    ['tie', n('tie')],
    ['Wint pays more', n('winning')],
    ['different tenure', n('different_tenure')],
    ['median gap, bps', med === null ? '—' : bps(Math.round(med)), gapTone(med)],
  ]} />;
}

export const bestOn = (r: WintComparison) => (r.best ? PLATFORM_LABEL[r.best.platform] : null);
