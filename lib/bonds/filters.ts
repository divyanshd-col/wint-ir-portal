/** One filter state for every tab of the Bond Tracker. Pure, so it is unit-tested. Empty lists mean "no restriction". */
import { SOURCES, type BondStatus, type BondView, type Platform } from './types';

export const RATING_BANDS = ['AAA', 'AA', 'A', 'BBB', 'BB & below', 'Unrated'] as const;
export type RatingBand = (typeof RATING_BANDS)[number];

export const OFFER_TYPES = ['To maturity', 'Flexi', 'Auto-sell', 'NCD IPO', 'MLD', 'G-Sec'] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const STATUSES: BondStatus[] = ['live', 'sold_out', 'coming_soon', 'not_listed'];
export const UNKNOWN = 'Unknown';

export interface FilterState {
  platforms: Platform[];
  ratings: RatingBand[];
  ytmMin: number | null;
  ytmMax: number | null;
  tenureMin: number | null;
  tenureMax: number | null;
  /** Interest frequencies; `Unknown` matches offers that don't show one. */
  interest: string[];
  types: OfferType[];
  statuses: BondStatus[];
  positionMax: number | null;
  search: string;
}

export const DEFAULT_FILTERS: FilterState = {
  platforms: [], ratings: [], ytmMin: null, ytmMax: null, tenureMin: null, tenureMax: null,
  interest: [], types: [], statuses: ['live'], positionMax: null, search: '',
};

/** "AA+ (Stable)", "ICRA BBB-", "IND AA" → AA, BBB, AA. Letters only, outlook and agency ignored. */
export function ratingBand(r: string | null | undefined): RatingBand {
  if (!r) return 'Unrated';
  const grades = r.toUpperCase().replace(/\(.*?\)/g, ' ').match(/(?<![A-Z])(AAA|AA|A|BBB|BB|B|C|D)[+-]?(?![A-Z])/g);
  const g = grades?.[grades.length - 1]?.replace(/[+-]$/, '');
  if (!g) return 'Unrated';
  return g === 'AAA' || g === 'AA' || g === 'A' || g === 'BBB' ? g : 'BB & below';
}

export function offerType(b: Pick<BondView, 'instrumentType'>): OfferType {
  switch (b.instrumentType) {
    case 'Flexi': case 'Auto-sell': case 'NCD IPO': case 'MLD': case 'G-Sec': return b.instrumentType;
    default: return 'To maturity';
  }
}

export interface ApplyOptions {
  /** Comparison tabs judge status themselves (sold out = "not comparable"), so they skip the status filter. */
  ignoreStatus?: boolean;
  /** Comparison tabs always keep Wint's rows: the platform filter then picks which competitors to compare with. */
  keepWint?: boolean;
}

export function applyFilters(bonds: BondView[], f: FilterState, opts: ApplyOptions = {}): BondView[] {
  const q = f.search.trim().toLowerCase();
  return bonds.filter((b) =>
    (!f.platforms.length || f.platforms.includes(b.platform) || (opts.keepWint && b.platform === 'wint')) &&
    (!f.ratings.length || f.ratings.includes(ratingBand(b.rating))) &&
    (f.ytmMin === null || (b.xirrPct !== null && b.xirrPct >= f.ytmMin)) &&
    (f.ytmMax === null || (b.xirrPct !== null && b.xirrPct <= f.ytmMax)) &&
    (f.tenureMin === null || (b.tenureMonths !== null && b.tenureMonths >= f.tenureMin)) &&
    (f.tenureMax === null || (b.tenureMonths !== null && b.tenureMonths <= f.tenureMax)) &&
    (!f.interest.length || f.interest.includes(b.interestFrequency ?? UNKNOWN)) &&
    (!f.types.length || f.types.includes(offerType(b))) &&
    (opts.ignoreStatus || !f.statuses.length || f.statuses.includes(b.status)) &&
    (f.positionMax === null || (b.position !== null && b.position <= f.positionMax)) &&
    (!q || b.issuer.toLowerCase().includes(q) || (b.isin ?? '').toLowerCase().includes(q) || (b.name ?? '').toLowerCase().includes(q)),
  );
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x) => b.includes(x));

/** How many filters differ from the defaults (for the "Clear" button). */
export function activeFilterCount(f: FilterState): number {
  const d = DEFAULT_FILTERS;
  return [
    f.platforms.length > 0, f.ratings.length > 0, f.ytmMin !== null || f.ytmMax !== null, f.tenureMin !== null || f.tenureMax !== null,
    f.interest.length > 0, f.types.length > 0, !same(f.statuses, d.statuses), f.positionMax !== null, f.search.trim() !== '',
  ].filter(Boolean).length;
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const listOf = <T extends string>(v: unknown, allowed?: readonly T[]): T[] =>
  Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && (!allowed || allowed.includes(x as T))) as T[]) : [];

/** Whatever was stored in the browser, back to a valid FilterState (unknown values dropped). */
export function sanitizeFilters(raw: unknown): FilterState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    platforms: listOf(r.platforms, SOURCES),
    ratings: listOf(r.ratings, RATING_BANDS),
    ytmMin: numOrNull(r.ytmMin), ytmMax: numOrNull(r.ytmMax),
    tenureMin: numOrNull(r.tenureMin), tenureMax: numOrNull(r.tenureMax),
    interest: listOf(r.interest),
    types: listOf(r.types, OFFER_TYPES),
    statuses: Array.isArray(r.statuses) ? listOf(r.statuses, STATUSES) : DEFAULT_FILTERS.statuses,
    positionMax: numOrNull(r.positionMax),
    search: typeof r.search === 'string' ? r.search : '',
  };
}
