'use client';

import { COMPETITORS, SOURCES, PLATFORM_LABEL, type BondStatus, type BondView, type Competitor, type Platform } from '@/lib/bonds/types';
import { EARLY_EXIT, distinctProductName, offerKind, type IsinGroup, type IssuerGroup, type TenureRow } from '@/lib/bonds/entity';
import { bestCombination, type BestPick } from '@/lib/bonds/best';
import { RESULT_ORDER, type CompetitorOnly, type WintComparison } from '@/lib/bonds/compare';
import { FLAG_TEXT } from '@/lib/bonds/derive';
import { offerType } from '@/lib/bonds/filters';
import { soldText } from '@/lib/bonds/format';
import type { ColumnDef } from './table/DataTable';
import { BestCell, IsinCell, SummaryCell, TenureCell, TenureLabel } from './CommonWithWint';
import { CompetitorCell, ResultTag, RESULT_TEXT, bestOn, gapTone } from './WintVsMarket';
import { C, Muted, bps, inr, months, pct } from './ui';

export const STATUS_SHORT: Record<BondStatus, string> = { live: 'Live', sold_out: 'Sold out', coming_soon: 'Soon', not_listed: 'Gone' };
const posText = (p: number | null | undefined) => (p === null || p === undefined ? '—' : `#${p}`);
const R = 'right' as const;

/* ── Shared issuers: issuer rows, ISIN rows when expanded ─────────────────────────────────────── */

const heldOffer = (g: IsinGroup, p: Platform) => {
  const os = g.offers.filter((o) => o.platform === p && o.status !== 'not_listed');
  return os.find((o) => !EARLY_EXIT.has(o.instrumentType)) ?? os[0] ?? null;
};
/** Best tenure + YTM combination, cached per issuer / ISIN group (both render and sort ask for it). */
const bestCache = new WeakMap<object, BestPick | null>();
const bestOf = (g: IssuerGroup | IsinGroup): BestPick | null => {
  if (!bestCache.has(g)) bestCache.set(g, bestCombination('offers' in g ? g.offers : g.isins.flatMap((i) => i.offers)));
  return bestCache.get(g)!;
};

const bestAcross = (s: Record<Platform, { bestYtm: number | null }>): { p: Platform; ytm: number } | null =>
  SOURCES.reduce<{ p: Platform; ytm: number } | null>((b, p) => (s[p].bestYtm !== null && (!b || s[p].bestYtm! > b.ytm) ? { p, ytm: s[p].bestYtm! } : b), null);

export const commonColumns: ColumnDef<IssuerGroup, IsinGroup, TenureRow>[] = [
  {
    id: 'issuer', label: 'Issuer',
    render: (g) => <div title={g.names.length > 1 ? g.names.join(' · ') : undefined}><span className="font-medium">{g.name}</span><Muted>{g.isins.length} ISIN{g.isins.length > 1 ? 's' : ''}</Muted></div>,
    renderChild: (i, g) => { const w = distinctProductName(i.offers.find((o) => o.platform === 'wint' && o.name)?.name, g.name); return <div><span className="font-mono">{i.isin ?? 'no ISIN'}</span><Muted>{i.maturityDate ?? ''}{w ? ` · Wint: ${w}` : ''}</Muted></div>; },
    renderGrandchild: (t) => <TenureLabel row={t} />,
    sortValue: (g) => g.name, csvChild: (i, g) => `${g.name} ${i.isin ?? ''}`.trim(),
  },
  { id: 'rating', label: 'Rating', render: (g) => g.ratings.slice(0, 2).join(', ') || '—', renderChild: (i) => i.rating ?? '—', sortValue: (g) => g.ratings[0] ?? null, csvChild: (i) => i.rating },
  {
    id: 'bestCombo', label: 'Best', title: 'Highest YTM, unless a shorter option pays less than 0.50% below it',
    render: (g) => <BestCell pick={bestOf(g)} />, renderChild: (i) => <BestCell pick={bestOf(i)} />,
    sortValue: (g) => bestOf(g)?.offer.xirrPct ?? null,
    csvColumns: [
      { label: 'Best YTM', value: (g) => bestOf(g)?.offer.xirrPct ?? null, child: (i) => bestOf(i)?.offer.xirrPct ?? null },
      { label: 'Best tenure (months)', value: (g) => bestOf(g)?.offer.tenureMonths ?? null, child: (i) => bestOf(i)?.offer.tenureMonths ?? null },
      { label: 'Best platform', value: (g) => { const o = bestOf(g)?.offer; return o ? `${PLATFORM_LABEL[o.platform]}${offerKind(o) !== 'maturity' ? ` ${offerKind(o)}` : ''}` : null; }, child: (i) => { const o = bestOf(i)?.offer; return o ? `${PLATFORM_LABEL[o.platform]}${offerKind(o) !== 'maturity' ? ` ${offerKind(o)}` : ''}` : null; } },
    ],
  },
  ...SOURCES.map((p): ColumnDef<IssuerGroup, IsinGroup, TenureRow> => ({
    id: p, label: PLATFORM_LABEL[p], align: R, title: 'Best live YTM · live offers · best rank',
    render: (g) => <SummaryCell s={g.byPlatform[p]} best={bestAcross(g.byPlatform)?.p === p} />,
    renderChild: (i) => <IsinCell g={i} p={p} />,
    renderGrandchild: (t) => <TenureCell row={t} p={p} />,
    sortValue: (g) => g.byPlatform[p].bestYtm, csvChild: (i) => heldOffer(i, p)?.xirrPct ?? null,
  })),
  {
    id: 'interest', label: 'Interest', render: (g) => g.interestFrequencies.join(', ') || '—',
    renderChild: (i) => <>{i.interestFrequency ?? '—'}{i.principalRepayment && i.principalRepayment !== 'At maturity' ? <Muted>principal {i.principalRepayment.toLowerCase()}</Muted> : null}</>,
    sortValue: (g) => g.interestFrequencies.join(', ') || null, csvChild: (i) => i.interestFrequency,
  },
  { id: 'platforms', label: 'Platforms', align: R, title: 'Platforms selling it live', defaultHidden: true, render: (g) => g.livePlatforms.length, renderChild: (i) => SOURCES.filter((p) => i.byPlatform[p].live).length, sortValue: (g) => g.livePlatforms.length, csvChild: (i) => SOURCES.filter((p) => i.byPlatform[p].live).length },
  { id: 'best', label: 'Best YTM', align: R, title: 'Highest live YTM on any platform', defaultHidden: true, render: (g) => pct(bestAcross(g.byPlatform)?.ytm), renderChild: (i) => pct(bestAcross(i.byPlatform)?.ytm), sortValue: (g) => bestAcross(g.byPlatform)?.ytm ?? null, csvChild: (i) => bestAcross(i.byPlatform)?.ytm ?? null },
  { id: 'bestOn', label: 'Best at', title: 'Platform with the highest YTM', defaultHidden: true, render: (g) => { const b = bestAcross(g.byPlatform); return b ? PLATFORM_LABEL[b.p] : '—'; }, renderChild: (i) => { const b = bestAcross(i.byPlatform); return b ? PLATFORM_LABEL[b.p] : '—'; }, sortValue: (g) => { const b = bestAcross(g.byPlatform); return b ? PLATFORM_LABEL[b.p] : null; } },
  { id: 'isins', label: 'ISINs', align: R, title: 'ISINs from this issuer', defaultHidden: true, render: (g) => g.isins.length, sortValue: (g) => g.isins.length },
];

/* ── Who pays more: one row per Wint offer ────────────────────────────────────────────────────── */

export const gapColumns: ColumnDef<WintComparison>[] = [
  { id: 'issuer', label: 'Issuer', render: (r) => <>{r.wint.issuer}{distinctProductName(r.wint.name, r.wint.issuer) && <span className={C.muted}> · {r.wint.name}</span>}{r.stale && <span className={C.muted} title="Older than 24 h"> ⏱</span>}</>, sortValue: (r) => r.wint.issuer },
  { id: 'isin', label: 'ISIN', render: (r) => <span className="font-mono">{r.wint.isin}</span>, sortValue: (r) => r.wint.isin },
  { id: 'wint', label: 'Wint', align: R, title: 'Base YTM (logged-out visitor)', render: (r) => <><span className="font-semibold">{pct(r.wintYtm)}</span>{r.basis === 'final' && <Muted>final</Muted>}</>, sortValue: (r) => r.wintYtm },
  { id: 'tenure', label: 'Tenure', align: R, render: (r) => <>{months(r.wint.tenureMonths)}<Muted>{r.wint.instrumentType === 'Flexi' ? 'flexi' : ''}</Muted></>, sortValue: (r) => r.wint.tenureMonths },
  ...COMPETITORS.map((c: Competitor): ColumnDef<WintComparison> => ({
    id: c, label: PLATFORM_LABEL[c], align: R, title: 'YTM · tenure · gap vs Wint (bps)', render: (r) => <CompetitorCell row={r} c={c} />,
    sortValue: (r) => r.competitors[c].gapBps, csv: (r) => (r.competitors[c].match ?? r.competitors[c].offers[0])?.xirrPct ?? null,
  })),
  { id: 'gap', label: 'Gap (bps)', align: R, title: 'Best competitor YTM − Wint YTM; + = they pay more', render: (r) => r.best ? <><span className={`font-semibold ${gapTone(r.best.gapBps)}`}>{bps(r.best.gapBps)}</span><Muted>{bestOn(r)}</Muted></> : <span className={C.muted}>—</span>, sortValue: (r) => r.best?.gapBps ?? null },
  { id: 'result', label: 'Who pays more', title: 'Same ISIN and tenure (±1 mo); under 5 bps = tie', render: (r) => <ResultTag r={r.result} />, sortValue: (r) => RESULT_ORDER.indexOf(r.result), csv: (r) => RESULT_TEXT[r.result] },
  { id: 'type', label: 'Type', defaultHidden: true, render: (r) => offerType(r.wint), sortValue: (r) => offerType(r.wint) },
  { id: 'pos', label: 'Wint rank', align: R, title: 'Place in Wint’s default listing', defaultHidden: true, render: (r) => posText(r.wint.position), sortValue: (r) => r.wint.position },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (r) => soldText(r.wint.soldOutPct), sortValue: (r) => r.wint.soldOutPct },
  { id: 'rating', label: 'Rating', defaultHidden: true, render: (r) => r.wint.rating ?? '—', sortValue: (r) => r.wint.rating },
  { id: 'maturity', label: 'Maturity', defaultHidden: true, render: (r) => r.wint.maturityDate ?? '—', sortValue: (r) => r.wint.maturityDate },
];

/* ── Not on Wint ──────────────────────────────────────────────────────────────────────────────── */

export const missingColumns: ColumnDef<CompetitorOnly>[] = [
  { id: 'issuer', label: 'Issuer', render: (r) => r.issuer, sortValue: (r) => r.issuer },
  { id: 'isin', label: 'ISIN', render: (r) => <span className="font-mono">{r.isin}</span>, sortValue: (r) => r.isin },
  { id: 'on', label: 'Platforms', title: 'Competitors selling it', render: (r) => r.platforms.map((p) => PLATFORM_LABEL[p]).join(', '), sortValue: (r) => r.platforms.length, csv: (r) => r.platforms.map((p) => PLATFORM_LABEL[p]).join('; ') },
  { id: 'ytm', label: 'Best YTM', align: R, title: 'Highest YTM across competitors', render: (r) => <><span className="font-medium">{pct(r.best.xirrPct)}</span><Muted>{PLATFORM_LABEL[r.best.platform]}</Muted></>, sortValue: (r) => r.best.xirrPct },
  { id: 'pos', label: 'Rank', align: R, title: 'Place in that platform’s default listing', render: (r) => posText(r.best.position), sortValue: (r) => r.best.position },
  { id: 'tenure', label: 'Tenure', align: R, render: (r) => months(r.best.tenureMonths), sortValue: (r) => r.best.tenureMonths },
  { id: 'rating', label: 'Rating', render: (r) => r.best.rating ?? '—', sortValue: (r) => r.best.rating },
  { id: 'interest', label: 'Interest', defaultHidden: true, render: (r) => r.best.interestFrequency ?? '—', sortValue: (r) => r.best.interestFrequency },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (r) => soldText(r.best.soldOutPct), sortValue: (r) => r.best.soldOutPct },
  { id: 'min', label: 'Min invest', align: R, title: 'Minimum investment', defaultHidden: true, render: (r) => inr(r.best.minInvestment), sortValue: (r) => r.best.minInvestment },
];

/* ── All bonds / Since last run: one row per offer ────────────────────────────────────────────── */

export const bondColumns: ColumnDef<BondView>[] = [
  { id: 'platform', label: 'Platform', render: (b) => PLATFORM_LABEL[b.platform], sortValue: (b) => PLATFORM_LABEL[b.platform] },
  { id: 'pos', label: 'Rank', align: R, title: 'Place in the platform’s default listing', render: (b) => posText(b.position), sortValue: (b) => b.position },
  {
    id: 'issuer', label: 'Issuer', sortValue: (b) => b.issuer,
    render: (b) => <>{b.issuer}{b.platform === 'wint' && distinctProductName(b.name, b.issuer) && <span className={C.muted}> · {b.name}</span>}
      {b.isNew && <span className={`ml-1.5 text-[11px] ${C.muted}`}>new</span>}
      {!!b.flags.length && <span className={`ml-1.5 cursor-help ${C.muted}`} title={b.flags.map((f) => FLAG_TEXT[f] ?? f).join('\n')}>⚠</span>}</>,
  },
  { id: 'isin', label: 'ISIN', render: (b) => <span className="font-mono">{b.isin ?? '—'}</span>, sortValue: (b) => b.isin },
  { id: 'ytm', label: 'YTM', align: R, render: (b) => <span className="font-medium" title={[b.yieldLabel, b.yieldNote].filter(Boolean).join(' · ')}>{pct(b.xirrPct)}</span>, sortValue: (b) => b.xirrPct },
  { id: 'delta', label: 'YTM change', align: R, title: 'Change since last run, in % points', render: (b) => (b.deltaXirrPct ? <span>{b.deltaXirrPct > 0 ? '+' : ''}{b.deltaXirrPct.toFixed(2)}</span> : <span className={C.muted}>—</span>), sortValue: (b) => b.deltaXirrPct },
  { id: 'tenure', label: 'Tenure', align: R, render: (b) => months(b.tenureMonths), sortValue: (b) => b.tenureMonths },
  { id: 'status', label: 'Status', render: (b) => <span className={b.status === 'live' ? '' : C.muted}>{STATUS_SHORT[b.status]}{b.soldOutPct !== null && b.status !== 'not_listed' ? <span className={C.muted}> · {soldText(b.soldOutPct)}</span> : null}{b.stale && <span className={`ml-1 ${C.muted}`} title="Older than 24 h">⏱</span>}</span>, sortValue: (b) => b.status },
  { id: 'rating', label: 'Rating', render: (b) => b.rating ?? '—', sortValue: (b) => b.rating },
  { id: 'type', label: 'Type', defaultHidden: true, render: (b) => offerType(b), sortValue: (b) => offerType(b) },
  { id: 'top', label: 'Grip max', align: R, title: 'Grip’s top-tier rate (larger investment)', defaultHidden: true, render: (b) => pct(b.xirrMaxPct), sortValue: (b) => b.xirrMaxPct },
  { id: 'maturity', label: 'Maturity', defaultHidden: true, render: (b) => (b.maturityDate ? `${b.maturityEstimated ? '~' : ''}${b.maturityDate}` : '—'), sortValue: (b) => b.maturityDate },
  { id: 'interest', label: 'Interest', defaultHidden: true, render: (b) => b.interestFrequency ?? '—', sortValue: (b) => b.interestFrequency },
  { id: 'principal', label: 'Principal', defaultHidden: true, render: (b) => b.principalRepayment ?? '—', sortValue: (b) => b.principalRepayment },
  { id: 'min', label: 'Min invest', align: R, title: 'Minimum investment', defaultHidden: true, render: (b) => inr(b.minInvestment), sortValue: (b) => b.minInvestment },
  { id: 'sold', label: 'Sold', align: R, defaultHidden: true, render: (b) => soldText(b.soldOutPct), sortValue: (b) => b.soldOutPct },
  { id: 'flags', label: 'Flags', defaultHidden: true, render: (b) => b.flags.map((f) => FLAG_TEXT[f] ?? f).join(', ') || '—', sortValue: (b) => b.flags.length || null },
];

/* ── Sold by 2+: same ISIN on 2+ competitors ──────────────────────────────────────────────────── */

export interface SameIsinRow { isin: string; issuer: string; rows: BondView[]; best: number; spread: number }

export const sameIsinColumns: ColumnDef<SameIsinRow>[] = [
  { id: 'isin', label: 'ISIN', render: (g) => <span className="font-mono">{g.isin}</span>, sortValue: (g) => g.isin },
  { id: 'issuer', label: 'Issuer', render: (g) => g.issuer, sortValue: (g) => g.issuer },
  ...COMPETITORS.map((p): ColumnDef<SameIsinRow> => ({
    id: p, label: PLATFORM_LABEL[p], align: R, title: 'YTM · tenure · rank',
    render: (g) => {
      const r = g.rows.find((x) => x.platform === p);
      if (!r) return <span className={C.muted}>—</span>;
      return <><span className={r.xirrPct === g.best ? 'font-semibold' : ''}>{pct(r.xirrPct)}</span><Muted>{months(r.tenureMonths)}{r.position !== null ? ` · #${r.position}` : ''}</Muted></>;
    },
    sortValue: (g) => g.rows.find((x) => x.platform === p)?.xirrPct ?? null,
  })),
  { id: 'spread', label: 'YTM range', align: R, title: 'Highest − lowest YTM, in bps', render: (g) => `${Math.round(g.spread * 100)}`, sortValue: (g) => g.spread },
];
