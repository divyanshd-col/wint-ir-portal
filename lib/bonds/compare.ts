/**
 * Wint vs market (PRD Competitor YTM, V4 F21): for each Wint bond, the same ISIN on each competitor and the gap.
 *
 * Two offers are compared only when they are the same ISIN AND their tenures are within TENURE_TOLERANCE_MONTHS.
 * That pairs hold-to-maturity with hold-to-maturity, and an early-exit offer (Wint flexi, Stable auto-sell) with one of
 * similar length. A 90-day Wint flexi at 11% against a 33-month Groww bond at 9.1% is a different product, so it is
 * shown as "different tenure", never as a gap.
 *
 * Gap = competitor YTM − Wint YTM, in basis points: positive means the competitor pays more (Wint is losing).
 * Wint YTM = base + extra YTM where an extra is known (`basis: 'final'`), else base. No extra source is wired yet,
 * so every gap today is against Wint's base YTM.
 */
import { COMPETITORS, type BondView, type Competitor } from './types';

export const TIE_BPS = 5;
export const TENURE_TOLERANCE_MONTHS = 1;

export type CompareResult = 'losing' | 'tie' | 'winning' | 'different_tenure' | 'not_comparable' | 'not_listed';

/** Worst for Wint first: the overall result is the first of these that any competitor has. */
export const RESULT_ORDER: CompareResult[] = ['losing', 'tie', 'winning', 'different_tenure', 'not_comparable', 'not_listed'];

export interface CompetitorCell {
  /** The offer compared with Wint's: same ISIN, live, within the tenure tolerance, highest YTM. */
  match: BondView | null;
  /** Every offer of this ISIN on this competitor, any status or tenure, for display. */
  offers: BondView[];
  gapBps: number | null;
  result: CompareResult;
}

export interface WintComparison {
  wint: BondView;
  wintYtm: number | null;
  basis: 'base' | 'final';
  competitors: Record<Competitor, CompetitorCell>;
  best: { platform: Competitor; ytm: number; gapBps: number } | null;
  result: CompareResult;
  /** How many competitors list this ISIN at all (any tenure, any status other than not listed). */
  listedOn: number;
  stale: boolean;
}

const bps = (a: number, b: number) => Math.round((a - b) * 100);

export function resultFor(gapBps: number): CompareResult {
  if (Math.abs(gapBps) < TIE_BPS) return 'tie';
  return gapBps > 0 ? 'losing' : 'winning';
}

export function compareWithWint(bonds: BondView[], extraYtm: Map<string, number> = new Map()): WintComparison[] {
  const byIsin = new Map<string, BondView[]>();
  for (const b of bonds) {
    if (b.platform === 'wint' || !b.isin) continue;
    byIsin.set(b.isin, [...(byIsin.get(b.isin) ?? []), b]);
  }
  return bonds
    .filter((w) => w.platform === 'wint' && w.isin)
    .map((w) => {
      const extra = extraYtm.get(w.isin!);
      const wintYtm = w.xirrPct === null ? null : extra !== undefined ? Math.round((w.xirrPct + extra) * 100) / 100 : w.xirrPct;
      const same = byIsin.get(w.isin!) ?? [];
      const competitors = {} as Record<Competitor, CompetitorCell>;
      let stale = w.stale;
      for (const c of COMPETITORS) {
        const offers = same.filter((b) => b.platform === c);
        const listed = offers.filter((b) => b.status !== 'not_listed');
        const live = listed.filter((b) => b.status === 'live');
        const comparable = live
          .filter((b) => b.xirrPct !== null && b.tenureMonths !== null && w.tenureMonths !== null &&
            Math.abs(b.tenureMonths - w.tenureMonths) <= TENURE_TOLERANCE_MONTHS)
          .sort((a, b) => (b.xirrPct ?? 0) - (a.xirrPct ?? 0));
        const match = wintYtm === null ? null : comparable[0] ?? null;
        let result: CompareResult;
        let gapBps: number | null = null;
        if (!listed.length) result = 'not_listed';
        else if (match) { gapBps = bps(match.xirrPct!, wintYtm!); result = resultFor(gapBps); if (match.stale) stale = true; }
        else if (live.length && wintYtm !== null) result = 'different_tenure';
        else result = 'not_comparable'; // sold out / coming soon, or no yield on one side
        competitors[c] = { match, offers, gapBps, result };
      }
      const matches = COMPETITORS.filter((c) => competitors[c].match).map((c) => ({ platform: c, ytm: competitors[c].match!.xirrPct! }));
      const top = matches.sort((a, b) => b.ytm - a.ytm)[0];
      const result = RESULT_ORDER.find((r) => COMPETITORS.some((c) => competitors[c].result === r)) ?? 'not_listed';
      return {
        wint: w,
        wintYtm,
        basis: extra !== undefined ? 'final' as const : 'base' as const,
        competitors,
        best: top && wintYtm !== null ? { ...top, gapBps: bps(top.ytm, wintYtm) } : null,
        result,
        listedOn: COMPETITORS.filter((c) => competitors[c].result !== 'not_listed').length,
        stale,
      };
    });
}

export interface CompetitorOnly {
  isin: string;
  issuer: string;
  platforms: Competitor[];
  best: BondView;
  offers: BondView[];
}

/** Live competitor ISINs Wint does not list at all (IPO series excluded): bonds missing from Wint's range. */
export function competitorOnly(bonds: BondView[]): CompetitorOnly[] {
  const wintIsins = new Set(bonds.filter((b) => b.platform === 'wint' && b.isin).map((b) => b.isin!));
  const groups = new Map<string, BondView[]>();
  for (const b of bonds) {
    if (b.platform === 'wint' || !b.isin || b.status !== 'live' || b.instrumentType === 'NCD IPO' || wintIsins.has(b.isin)) continue;
    groups.set(b.isin, [...(groups.get(b.isin) ?? []), b]);
  }
  return [...groups.entries()]
    .map(([isin, offers]) => {
      const best = [...offers].sort((a, b) => (b.xirrPct ?? -1) - (a.xirrPct ?? -1))[0];
      const platforms = COMPETITORS.filter((c) => offers.some((o) => o.platform === c));
      return { isin, issuer: best.issuer, platforms, best, offers };
    })
    .sort((a, b) => b.platforms.length - a.platforms.length || (b.best.xirrPct ?? 0) - (a.best.xirrPct ?? 0));
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
