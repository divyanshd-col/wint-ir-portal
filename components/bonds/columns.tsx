'use client';

import { COMPETITORS, SOURCES, PLATFORM_LABEL, type BondStatus, type BondView, type Competitor, type Platform } from '@/lib/bonds/types';
import { EARLY_EXIT, type IsinGroup, type IssuerGroup } from '@/lib/bonds/entity';
import { RESULT_ORDER, type CompetitorOnly, type WintComparison } from '@/lib/bonds/compare';
import { FLAG_TEXT } from '@/lib/bonds/derive';
import { offerType } from '@/lib/bonds/filters';
import { soldText } from '@/lib/bonds/format';
import type { ColumnDef } from './table/DataTable';
import { IsinCell, SummaryCell } from './CommonWithWint';
import { CompetitorCell, ResultTag, RESULT_TEXT, bestOn, gapTone } from './WintVsMarket';
import { Badge, C, ExternalLink, Muted, bps, inr, months, pct } from './ui';

const STATUS_STYLE: Record<BondStatus, string> = {
  live: 'bg-[var(--color-background-success)] text-[var(--color-text-success)]',
  sold_out: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
  coming_soon: 'bg-[var(--color-background-info)] text-[var(--color-text-info)]',
  not_listed: 'bg-[var(--color-background-danger)] text-[var(--color-text-danger)]',
};
export const STATUS_SHORT: Record<BondStatus, string> = { live: 'Live', sold_out: 'Sold out', coming_soon: 'Soon', not_listed: 'Gone' };
const posText = (p: number | null | undefined) => (p === null || p === undefined ? '—' : `#${p}`);
const R = 'right' as const;

/* ── Common with Wint: issuer rows, ISIN rows when expanded ─────────────────────────────────────── */

const heldOffer = (g: IsinGroup, p: Platform) => {
  const os = g.offers.filter((o) => o.platform === p && o.status !== 'not_listed');
  return os.find((o) => !EARLY_EXIT.has(o.instrumentType)) ?? os[0] ?? null;
};
const bestAcross = (s: Record<Platform, { bestYtm: number | null }>): { p: Platform; ytm: number } | null =>
  SOURCES.reduce<{ p: Platform; ytm: number } | null>((b, p) => (s[p].bestYtm !== null && (!b || s[p].bestYtm! > b.ytm) ? { p, ytm: s[p].bestYtm! } : b), null);

export const commonColumns: ColumnDef<IssuerGroup, IsinGroup>[] = [
  {
    id: 'issuer', label: 'Issuer',
    render: (g) => <div title={g.names.length > 1 ? g.names.join(' · ') : undefined}><span className="font-medium">{g.name}</span><Muted>{g.isins.length} ISIN{g.isins.length > 1 ? 's' : ''}</Muted></div>,
    renderChild: (i) => { const w = i.offers.find((o) => o.platform === 'wint' && o.name)?.name; return <div><span className="font-mono">{i.isin ?? 'no ISIN'}</span><Muted>{i.maturityDate ?? ''}{w ? ` · Wint: ${w}` : ''}</Muted></div>; },
    sortValue: (g) => g.name, csvChild: (i, g) => `${g.name} ${i.isin ?? ''}`.trim(),
  },
  { id: 'rating', label: 'Rating', render: (g) => g.ratings.slice(0, 2).join(', ') || '—', renderChild: (i) => i.rating ?? '—', sortValue: (g) => g.ratings[0] ?? null, csvChild: (i) => i.rating },
  ...SOURCES.map((p): ColumnDef<IssuerGroup, IsinGroup> => ({
    id: p, label: PLATFORM_LABEL[p], align: R,
    render: (g) => <SummaryCell s={g.byPlatform[p]} best={bestAcross(g.byPlatform)?.p === p} />,
    renderChild: (i) => <IsinCell g={i} p={p} />,
    sortValue: (g) => g.byPlatform[p].bestYtm, csvChild: (i) => heldOffer(i, p)?.xirrPct ?? null,
  })),
  {
    id: 'interest', label: 'Interest', render: (g) => g.interestFrequencies.join(', ') || '—',
    renderChild: (i) => <>{i.interestFrequency ?? '—'}{i.principalRepayment && i.principalRepayment !== 'At maturity' ? <Muted>principal {i.principalRepayment.toLowerCase()}</Muted> : null}</>,
    sortValue: (g) => g.interestFrequencies.join(', ') || null, csvChild: (i) => i.interestFrequency,
  },
  { id: 'platforms', label: 'Platforms', align: R, defaultHidden: true, render: (g) => g.livePlatforms.length, renderChild: (i) => SOURCES.filter((p) => i.byPlatform[p].live).length, sortValue: (g) => g.livePlatforms.length, csvChild: (i) => SOURCES.filter((p) => i.byPlatform[p].live).length },
  { id: 'best', label: 'Best YTM', align: R, defaultHidden: true, render: (g) => pct(bestAcross(g.byPlatform)?.ytm), renderChild: (i) => pct(bestAcross(i.byPlatform)?.ytm), sortValue: (g) => bestAcross(g.byPlatform)?.ytm ?? null, csvChild: (i) => bestAcross(i.byPlatform)?.ytm ?? null },
  { id: 'bestOn', label: 'Best on', defaultHidden: true, render: (g) => { const b = bestAcross(g.byPlatform); return b ? PLATFORM_LABEL[b.p] : '—'; }, renderChild: (i) => { const b = bestAcross(i.byPlatform); return b ? PLATFORM_LABEL[b.p] : '—'; }, sortValue: (g) => { const b = bestAcross(g.byPlatform); return b ? PLATFORM_LABEL[b.p] : null; } },
  { id: 'isins', label: 'ISINs', align: R, defaultHidden: true, render: (g) => g.isins.length, sortValue: (g) => g.isins.length },
];

/* ── ISIN gaps: one row per Wint offer ──────────────────────────────────────────────────────────── */

export const gapColumns: ColumnDef<WintComparison>[] = [
  { id: 'issuer', label: 'Issuer', render: (r) => <>{r.wint.issuer}{r.wint.name && r.wint.name !== r.wint.issuer && <span className={C.muted}> · {r.wint.name}</span>}{r.stale && <span className="text-[var(--color-text-warning)]" title="Older than 24 h"> ⏱</span>}</>, sortValue: (r) => r.wint.issuer },
  { id: 'isin', label: 'ISIN', render: (r) => <span className="font-mono">{r.wint.isin}</span>, sortValue: (r) => r.wint.isin },
  { id: 'wint', label: 'Wint', align: R, title: 'Base YTM (logged-out visitor)', render: (r) => <><span className="font-semibold">{pct(r.wintYtm)}</span>{r.basis === 'final' && <Muted>final</Muted>}</>, sortValue: (r) => r.wintYtm },
  { id: 'tenure', label: 'Tenure', align: R, render: (r) => <>{months(r.wint.tenureMonths)}<Muted>{r.wint.instrumentType === 'Flexi' ? 'flexi' : ''}</Muted></>, sortValue: (r) => r.wint.tenureMonths },
  ...COMPETITORS.map((c: Competitor): ColumnDef<WintComparison> => ({
    id: c, label: PLATFORM_LABEL[c], align: R, render: (r) => <CompetitorCell row={r} c={c} />,
    sortValue: (r) => r.competitors[c].gapBps, csv: (r) => (r.competitors[c].match ?? r.competitors[c].offers[0])?.xirrPct ?? null,
  })),
  { id: 'gap', label: 'Gap', align: R, title: 'Best competitor − Wint, bps', render: (r) => r.best ? <><span className={`font-semibold ${gapTone(r.best.gapBps)}`}>{bps(r.best.gapBps)}</span><Muted>{bestOn(r)}</Muted></> : <span className={C.muted}>—</span>, sortValue: (r) => r.best?.gapBps ?? null },
  { id: 'result', label: 'Result', render: (r) => <ResultTag r={r.result} />, sortValue: (r) => RESULT_ORDER.indexOf(r.result), csv: (r) => RESULT_TEXT[r.result] },
  { id: 'type', label: 'Type', defaultHidden: true, render: (r) => offerType(r.wint), sortValue: (r) => offerType(r.wint) },
  { id: 'pos', label: 'Wint pos', align: R, defaultHidden: true, render: (r) => posText(r.wint.position), sortValue: (r) => r.wint.position },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (r) => soldText(r.wint.soldOutPct), sortValue: (r) => r.wint.soldOutPct },
  { id: 'rating', label: 'Rating', defaultHidden: true, render: (r) => r.wint.rating ?? '—', sortValue: (r) => r.wint.rating },
  { id: 'maturity', label: 'Maturity', defaultHidden: true, render: (r) => r.wint.maturityDate ?? '—', sortValue: (r) => r.wint.maturityDate },
];

/* ── Not on Wint ────────────────────────────────────────────────────────────────────────────────── */

export const missingColumns: ColumnDef<CompetitorOnly>[] = [
  { id: 'issuer', label: 'Issuer', render: (r) => r.issuer, sortValue: (r) => r.issuer },
  { id: 'isin', label: 'ISIN', render: (r) => <span className="font-mono">{r.isin}</span>, sortValue: (r) => r.isin },
  { id: 'on', label: 'On', render: (r) => r.platforms.map((p) => PLATFORM_LABEL[p]).join(', '), sortValue: (r) => r.platforms.length, csv: (r) => r.platforms.map((p) => PLATFORM_LABEL[p]).join('; ') },
  { id: 'ytm', label: 'Best YTM', align: R, render: (r) => <><ExternalLink href={r.best.url}><span className="font-semibold">{pct(r.best.xirrPct)}</span></ExternalLink><Muted>{PLATFORM_LABEL[r.best.platform]}</Muted></>, sortValue: (r) => r.best.xirrPct },
  { id: 'pos', label: 'Pos', align: R, render: (r) => posText(r.best.position), sortValue: (r) => r.best.position },
  { id: 'tenure', label: 'Tenure', align: R, render: (r) => months(r.best.tenureMonths), sortValue: (r) => r.best.tenureMonths },
  { id: 'rating', label: 'Rating', render: (r) => r.best.rating ?? '—', sortValue: (r) => r.best.rating },
  { id: 'interest', label: 'Interest', defaultHidden: true, render: (r) => r.best.interestFrequency ?? '—', sortValue: (r) => r.best.interestFrequency },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (r) => soldText(r.best.soldOutPct), sortValue: (r) => r.best.soldOutPct },
  { id: 'min', label: 'Min', align: R, defaultHidden: true, render: (r) => inr(r.best.minInvestment), sortValue: (r) => r.best.minInvestment },
];

/* ── All bonds / Changes: one row per offer ─────────────────────────────────────────────────────── */

export const bondColumns: ColumnDef<BondView>[] = [
  { id: 'platform', label: 'Platform', render: (b) => PLATFORM_LABEL[b.platform], sortValue: (b) => PLATFORM_LABEL[b.platform] },
  { id: 'pos', label: 'Pos', align: R, render: (b) => posText(b.position), sortValue: (b) => b.position },
  {
    id: 'issuer', label: 'Issuer', sortValue: (b) => b.issuer,
    render: (b) => <><ExternalLink href={b.url}>{b.issuer}</ExternalLink>{b.platform === 'wint' && b.name && b.name !== b.issuer && <span className={C.muted}> · {b.name}</span>}
      {b.isNew && <Badge className="ml-1 bg-[var(--color-background-info)] text-[var(--color-text-info)]">New</Badge>}
      {!!b.flags.length && <span className="ml-1 text-[var(--color-text-warning)]" title={b.flags.map((f) => FLAG_TEXT[f] ?? f).join('\n')}>⚠</span>}</>,
  },
  { id: 'isin', label: 'ISIN', render: (b) => <span className="font-mono">{b.isin ?? '—'}</span>, sortValue: (b) => b.isin },
  { id: 'ytm', label: 'YTM', align: R, render: (b) => <span className="font-semibold" title={[b.yieldLabel, b.yieldNote].filter(Boolean).join(' · ')}>{pct(b.xirrPct)}</span>, sortValue: (b) => b.xirrPct },
  { id: 'delta', label: 'Δ', align: R, title: 'Change since last run (pp)', render: (b) => (b.deltaXirrPct ? <span className={b.deltaXirrPct > 0 ? 'text-[var(--color-text-success)]' : 'text-[var(--color-text-danger)]'}>{b.deltaXirrPct > 0 ? '+' : ''}{b.deltaXirrPct.toFixed(2)}</span> : <span className={C.muted}>—</span>), sortValue: (b) => b.deltaXirrPct },
  { id: 'tenure', label: 'Tenure', align: R, render: (b) => months(b.tenureMonths), sortValue: (b) => b.tenureMonths },
  { id: 'status', label: 'Status', render: (b) => <><Badge className={STATUS_STYLE[b.status]}>{STATUS_SHORT[b.status]}{b.soldOutPct !== null && b.status !== 'not_listed' ? ` ${soldText(b.soldOutPct)}` : ''}</Badge>{b.stale && <span className="ml-1 text-[var(--color-text-warning)]" title="Older than 24 h">⏱</span>}</>, sortValue: (b) => b.status },
  { id: 'rating', label: 'Rating', render: (b) => b.rating ?? '—', sortValue: (b) => b.rating },
  { id: 'type', label: 'Type', defaultHidden: true, render: (b) => offerType(b), sortValue: (b) => offerType(b) },
  { id: 'top', label: 'Top tier', align: R, defaultHidden: true, render: (b) => pct(b.xirrMaxPct), sortValue: (b) => b.xirrMaxPct },
  { id: 'maturity', label: 'Maturity', defaultHidden: true, render: (b) => (b.maturityDate ? `${b.maturityEstimated ? '~' : ''}${b.maturityDate}` : '—'), sortValue: (b) => b.maturityDate },
  { id: 'interest', label: 'Interest', defaultHidden: true, render: (b) => b.interestFrequency ?? '—', sortValue: (b) => b.interestFrequency },
  { id: 'principal', label: 'Principal', defaultHidden: true, render: (b) => b.principalRepayment ?? '—', sortValue: (b) => b.principalRepayment },
  { id: 'min', label: 'Min', align: R, defaultHidden: true, render: (b) => inr(b.minInvestment), sortValue: (b) => b.minInvestment },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (b) => soldText(b.soldOutPct), sortValue: (b) => b.soldOutPct },
  { id: 'flags', label: 'Flags', defaultHidden: true, render: (b) => b.flags.map((f) => FLAG_TEXT[f] ?? f).join(', ') || '—', sortValue: (b) => b.flags.length || null },
];

/* ── Same ISIN on 2+ competitors ────────────────────────────────────────────────────────────────── */

export interface SameIsinRow { isin: string; issuer: string; rows: BondView[]; best: number; spread: number }

export const sameIsinColumns: ColumnDef<SameIsinRow>[] = [
  { id: 'isin', label: 'ISIN', render: (g) => <span className="font-mono">{g.isin}</span>, sortValue: (g) => g.isin },
  { id: 'issuer', label: 'Issuer', render: (g) => g.issuer, sortValue: (g) => g.issuer },
  ...COMPETITORS.map((p): ColumnDef<SameIsinRow> => ({
    id: p, label: PLATFORM_LABEL[p], align: R,
    render: (g) => {
      const r = g.rows.find((x) => x.platform === p);
      if (!r) return <span className={C.muted}>—</span>;
      return <><ExternalLink href={r.url}><span className={r.xirrPct === g.best ? 'font-semibold text-[var(--color-text-success)]' : ''}>{pct(r.xirrPct)}</span></ExternalLink><Muted>{months(r.tenureMonths)}{r.position !== null ? ` · #${r.position}` : ''}</Muted></>;
    },
    sortValue: (g) => g.rows.find((x) => x.platform === p)?.xirrPct ?? null,
  })),
  { id: 'spread', label: 'Spread', align: R, title: 'Highest − lowest YTM, bps', render: (g) => `${Math.round(g.spread * 100)}`, sortValue: (g) => g.spread },
];
