/**
 * The "best combination" of return and tenure among a set of offers (one ISIN, or every offer of an issuer).
 *
 * Low tenure and high YTM is the best combination. The rule, as agreed with product ops:
 *   1. The highest YTM is the top offer.
 *   2. A shorter offer beats it when it pays less than 0.50% (50 bps) below the top. Any shorter offer qualifies,
 *      flexi or a shorter bond alike. "Shorter" means more than TENURE_TOLERANCE_MONTHS shorter: offers within a
 *      month of each other are the same tenure, as in Who pays more.
 *   3. If several shorter offers qualify, the highest YTM among them wins.
 * The allowance is always measured from the top offer; it never chains (24M 10.5% → 12M 10.1% does not then let a
 * 6M 9.8% win). Ties at any step: shorter tenure, then Wint, then better rank, then platform order.
 *
 * Only live offers with both a YTM and a tenure count. Grip's top-tier rate is ignored (xirrPct is the base rate).
 */
import { SOURCES, type BondView } from './types';
import { TENURE_TOLERANCE_MONTHS } from './compare';

export const SHORTER_ALLOWANCE_BPS = 50;

export interface BestPick {
  offer: BondView;
  /** The highest-YTM offer the pick was measured against (the pick itself when reason is 'top'). */
  top: BondView;
  reason: 'top' | 'shorter';
  /** How far the pick pays below the top, in bps (0 when reason is 'top'). */
  gapBps: number;
}

type Priced = BondView & { xirrPct: number; tenureMonths: number };

const bps = (a: number, b: number) => Math.round((a - b) * 100);

/** Highest YTM first, then shorter, then Wint, then better rank, then platform order. */
function better(a: Priced, b: Priced): number {
  return b.xirrPct - a.xirrPct
    || a.tenureMonths - b.tenureMonths
    || Number(b.platform === 'wint') - Number(a.platform === 'wint')
    || (a.position ?? 1e9) - (b.position ?? 1e9)
    || SOURCES.indexOf(a.platform) - SOURCES.indexOf(b.platform);
}

export function bestCombination(offers: BondView[]): BestPick | null {
  const priced = offers.filter((o): o is Priced => o.status === 'live' && o.xirrPct !== null && o.tenureMonths !== null);
  if (!priced.length) return null;
  const top = [...priced].sort(better)[0];
  const shorter = priced
    .filter((o) => top.tenureMonths - o.tenureMonths > TENURE_TOLERANCE_MONTHS && bps(top.xirrPct, o.xirrPct) < SHORTER_ALLOWANCE_BPS)
    .sort(better);
  const pick = shorter[0];
  return pick
    ? { offer: pick, top, reason: 'shorter', gapBps: bps(top.xirrPct, pick.xirrPct) }
    : { offer: top, top, reason: 'top', gapBps: 0 };
}
