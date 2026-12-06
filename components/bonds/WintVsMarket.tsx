'use client';

import { COMPETITORS, PLATFORM_LABEL, type BondView, type Competitor } from '@/lib/bonds/types';
import { median, type CompareResult, type CompetitorOnly, type WintComparison } from '@/lib/bonds/compare';
import { toCsv } from '@/lib/bonds/derive';

const muted = 'text-[var(--color-text-tertiary)]';
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`);
const months = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} mo`);
const signedBps = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v} bps`);

export const RESULT_TEXT: Record<CompareResult, string> = {
  losing: 'Competitor pays more',
  tie: 'Tie',
  winning: 'Wint pays more',
  different_tenure: 'Different tenure',
  not_comparable: 'Not comparable',
  not_listed: 'Only on Wint',
};
const RESULT_STYLE: Record<CompareResult, string> = {
  losing: 'bg-[var(--color-background-danger)] text-[var(--color-text-danger)]',
  tie: 'bg-[var(--color-background-warning)] text-[var(--color-text-warning)]',
  winning: 'bg-[var(--color-background-success)] text-[var(--color-text-success)]',
  different_tenure: 'bg-[var(--color-background-info)] text-[var(--color-text-info)]',
  not_comparable: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
  not_listed: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
};
const gapTone = (v: number | null) =>
  v === null ? muted : v >= 5 ? 'text-[var(--color-text-danger)]' : v <= -5 ? 'text-[var(--color-text-success)]' : 'text-[var(--color-text-warning)]';

function Tag({ r }: { r: CompareResult }) {
  return <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${RESULT_STYLE[r]}`}>{RESULT_TEXT[r]}</span>;
}

function Link({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <>{children}</>;
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={(e) => e.stopPropagation()} className="underline decoration-dotted underline-offset-2 hover:text-[var(--accent)]">{children}</a>;
}

function CompetitorCellView({ row, c }: { row: WintComparison; c: Competitor }) {
  const cell = row.competitors[c];
  if (cell.result === 'not_listed') return <span className={muted}>—</span>;
  if (cell.match) {
    const m = cell.match;
    return (
      <div title={[m.yieldLabel, m.yieldNote].filter(Boolean).join('. ')}>
        <Link href={m.url}><span className="font-semibold">{pct(m.xirrPct)}</span></Link>
        {m.yieldLabel === 'YTM (advertised)' && <span className="text-[var(--color-text-warning)]" title="Grip's advertised rate, may be its top tier"> *</span>}
        {m.stale && <span className="text-[var(--color-text-warning)]" title={`Stale: last fetched ${m.fetchedAt}`}> ⏱</span>}
        <div className={`text-[10px] ${muted}`}>{months(m.tenureMonths)}{m.instrumentType === 'Auto-sell' ? ' · auto-sell' : ''} · <span className={gapTone(cell.gapBps)}>{signedBps(cell.gapBps)}</span></div>
      </div>
    );
  }
  // Listed, but nothing to compare: show what is there so the reason is visible.
  const o = cell.offers.find((x) => x.status === 'live') ?? cell.offers[0];
  return (
    <div className={muted} title={cell.offers.map((x) => `${pct(x.xirrPct)} @ ${months(x.tenureMonths)} (${x.status.replace('_', ' ')}${x.instrumentType === 'Auto-sell' ? ', auto-sell' : ''})`).join('\n')}>
      <Link href={o.url}>{pct(o.xirrPct)}</Link>
      <div className="text-[10px]">{months(o.tenureMonths)} · {cell.result === 'different_tenure' ? 'diff. tenure' : o.status.replace('_', ' ')}</div>
    </div>
  );
}

export function WintSummary({ rows }: { rows: WintComparison[] }) {
  const listed = rows.filter((r) => r.listedOn > 0);
  const count = (r: CompareResult) => rows.filter((x) => x.result === r).length;
  const gaps = rows.map((r) => r.best?.gapBps).filter((g): g is number => g !== undefined && g !== null);
  const med = median(gaps);
  const stat = (label: string, value: React.ReactNode, tone = '') => (
    <div className="px-4 py-2 border-r last:border-r-0 border-[var(--color-border-tertiary)]">
      <div className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
      <div className={`text-[11px] ${muted}`}>{label}</div>
    </div>
  );
  return (
    <div className="flex flex-wrap border-b border-[var(--color-border-tertiary)]">
      {stat('Wint bonds', rows.length)}
      {stat('also on a competitor', listed.length)}
      {stat('competitor pays more', count('losing'), 'text-[var(--color-text-danger)]')}
      {stat('tie (< 5 bps)', count('tie'), 'text-[var(--color-text-warning)]')}
      {stat('Wint pays more', count('winning'), 'text-[var(--color-text-success)]')}
      {stat('different tenure only', count('different_tenure'))}
      {stat('median gap vs best competitor', med === null ? '—' : signedBps(Math.round(med)), gapTone(med))}
    </div>
  );
}

export function WintVsMarketTable({ rows, onOpen }: { rows: WintComparison[]; onOpen: (b: BondView) => void }) {
  return (
    <table className="w-full text-xs">
      <thead className={`${muted} bg-[var(--color-background-secondary)]`}>
        <tr className="text-left">
          <th className="py-2 px-2 font-medium">Wint bond</th>
          <th className="py-2 px-2 font-medium">ISIN</th>
          <th className="py-2 px-2 font-medium text-right">Wint YTM</th>
          <th className="py-2 px-2 font-medium text-right">Tenure</th>
          {COMPETITORS.map((c) => <th key={c} className="py-2 px-2 font-medium text-right">{PLATFORM_LABEL[c]}</th>)}
          <th className="py-2 px-2 font-medium text-right whitespace-nowrap">Gap vs best</th>
          <th className="py-2 px-2 font-medium">Result</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.wint.platformBondId} onClick={() => onOpen(r.wint)} className="border-t border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-secondary)] cursor-pointer align-top">
            <td className="py-2 px-2">
              {r.wint.issuer}
              {r.wint.instrumentType !== 'Corporate bond' && <span className={`ml-1 ${muted}`}>· {r.wint.instrumentType}</span>}
              {r.stale && <span className="ml-1 text-[var(--color-text-warning)]" title="Some of this row's data is more than 24 hours old">⏱ stale</span>}
              <div className={`text-[10px] ${muted}`}>{r.wint.soldOutPct !== null ? `${r.wint.soldOutPct.toFixed(0)}% sold` : ''}{r.wint.rating ? ` · ${r.wint.rating}` : ''}</div>
            </td>
            <td className="py-2 px-2 font-mono whitespace-nowrap">{r.wint.isin}</td>
            <td className="py-2 px-2 text-right tabular-nums" title={r.wint.yieldNote ?? undefined}>
              <span className="font-semibold">{pct(r.wintYtm)}</span>
              <div className={`text-[10px] ${muted}`}>{r.basis === 'final' ? 'final (base + extra)' : 'base'}</div>
            </td>
            <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
              {months(r.wint.tenureMonths)}
              <div className={`text-[10px] ${muted}`}>{r.wint.instrumentType === 'Flexi' ? `exit ~${r.wint.maturityDate}` : r.wint.maturityDate}</div>
            </td>
            {COMPETITORS.map((c) => <td key={c} className="py-2 px-2 text-right tabular-nums"><CompetitorCellView row={r} c={c} /></td>)}
            <td className={`py-2 px-2 text-right tabular-nums font-semibold whitespace-nowrap ${gapTone(r.best?.gapBps ?? null)}`}>
              {r.best ? signedBps(r.best.gapBps) : '—'}
              {r.best && <div className={`text-[10px] font-normal ${muted}`}>{PLATFORM_LABEL[r.best.platform]}</div>}
            </td>
            <td className="py-2 px-2"><Tag r={r.result} /></td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={9} className={`py-10 text-center ${muted}`}>No Wint bonds match these filters.</td></tr>}
      </tbody>
    </table>
  );
}

export function NotOnWintTable({ rows, onOpen }: { rows: CompetitorOnly[]; onOpen: (b: BondView) => void }) {
  return (
    <table className="w-full text-xs">
      <thead className={`${muted} bg-[var(--color-background-secondary)]`}>
        <tr className="text-left">
          <th className="py-2 px-2 font-medium">Issuer</th>
          <th className="py-2 px-2 font-medium">ISIN</th>
          <th className="py-2 px-2 font-medium">Sold on</th>
          <th className="py-2 px-2 font-medium text-right">Best YTM</th>
          <th className="py-2 px-2 font-medium text-right" title="Place of the best offer in its platform's default listing">Pos.</th>
          <th className="py-2 px-2 font-medium text-right">Tenure</th>
          <th className="py-2 px-2 font-medium">Rating</th>
          <th className="py-2 px-2 font-medium text-right">Sold</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.isin} onClick={() => onOpen(r.best)} className="border-t border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-secondary)] cursor-pointer">
            <td className="py-2 px-2">{r.issuer}</td>
            <td className="py-2 px-2 font-mono whitespace-nowrap">{r.isin}</td>
            <td className="py-2 px-2 whitespace-nowrap">{r.platforms.map((p) => PLATFORM_LABEL[p]).join(', ')}</td>
            <td className="py-2 px-2 text-right tabular-nums"><Link href={r.best.url}><span className="font-semibold">{pct(r.best.xirrPct)}</span></Link><div className={`text-[10px] ${muted}`}>{PLATFORM_LABEL[r.best.platform]}{r.best.instrumentType === 'Auto-sell' ? ' · auto-sell' : ''}</div></td>
            <td className="py-2 px-2 text-right tabular-nums">{r.best.position !== null ? `#${r.best.position}` : '—'}</td>
            <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{months(r.best.tenureMonths)}</td>
            <td className="py-2 px-2 whitespace-nowrap">{r.best.rating ?? '—'}</td>
            <td className="py-2 px-2 text-right tabular-nums">{r.best.soldOutPct !== null ? `${r.best.soldOutPct.toFixed(0)}%` : '—'}</td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={8} className={`py-10 text-center ${muted}`}>Every live competitor ISIN is also on Wint.</td></tr>}
      </tbody>
    </table>
  );
}

export function wintCsv(rows: WintComparison[]): string {
  const head = ['ISIN', 'Wint issuer', 'Wint type', 'Wint YTM %', 'Wint YTM basis', 'Wint tenure (months)', 'Wint maturity / exit date', 'Wint % sold'];
  for (const c of COMPETITORS) head.push(`${PLATFORM_LABEL[c]} YTM %`, `${PLATFORM_LABEL[c]} tenure (months)`, `${PLATFORM_LABEL[c]} gap (bps)`, `${PLATFORM_LABEL[c]} result`);
  head.push('Best competitor', 'Best competitor YTM %', 'Gap vs best (bps)', 'Result', 'Stale');
  return toCsv(head, rows.map((r) => [
    r.wint.isin, r.wint.issuer, r.wint.instrumentType, r.wintYtm, r.basis, r.wint.tenureMonths, r.wint.maturityDate, r.wint.soldOutPct,
    ...COMPETITORS.flatMap((c) => {
      const cell = r.competitors[c];
      const o = cell.match ?? cell.offers.find((x) => x.status === 'live') ?? cell.offers[0];
      return [o?.xirrPct ?? null, o?.tenureMonths ?? null, cell.gapBps, RESULT_TEXT[cell.result]];
    }),
    r.best ? PLATFORM_LABEL[r.best.platform] : null, r.best?.ytm ?? null, r.best?.gapBps ?? null, RESULT_TEXT[r.result], r.stale,
  ]));
}

export function notOnWintCsv(rows: CompetitorOnly[]): string {
  return toCsv(['ISIN', 'Issuer', 'Sold on', 'Best YTM %', 'Best on', 'Position', 'Tenure (months)', 'Rating', '% sold'],
    rows.map((r) => [r.isin, r.issuer, r.platforms.map((p) => PLATFORM_LABEL[p]).join('; '), r.best.xirrPct, PLATFORM_LABEL[r.best.platform], r.best.position, r.best.tenureMonths, r.best.rating, r.best.soldOutPct]));
}
