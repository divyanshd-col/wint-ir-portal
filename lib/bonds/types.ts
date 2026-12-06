/** Bond Tracker: competitor bond listings compared with Wint's own (PRD Competitor YTM, V4). */

export const COMPETITORS = ['stable_money', 'groww', 'grip'] as const;
export type Competitor = (typeof COMPETITORS)[number];
/** Every source the scraper reads: Wint's own public catalogue first, then the competitors. */
export const SOURCES = ['wint', ...COMPETITORS] as const;
export type Platform = (typeof SOURCES)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  wint: 'Wint',
  stable_money: 'Stable Money',
  groww: 'Groww',
  grip: 'Grip',
};

/** What the platform itself says about the offer at fetch time. */
export type ListingStatus = 'live' | 'sold_out' | 'coming_soon';
/** Shown on the page: a listing status, or `not_listed` when a bond seen last run is gone now (PRD V4 rule 7). */
export type BondStatus = ListingStatus | 'not_listed';

/** `Auto-sell` (Stable) and `Flexi` (Wint) are early-exit offers: their tenure and YTM run to the exit date, not maturity. */
export type InstrumentType = 'Corporate bond' | 'NCD' | 'G-Sec' | 'NCD IPO' | 'Auto-sell' | 'Flexi' | 'MLD';

export interface BondRow {
  platform: Platform;
  /** Stable within a platform: ISIN, ISIN + auto-sell id, Grip asset id, or an IPO series. */
  platformBondId: string;
  isin: string | null;
  issuer: string;
  name: string | null;
  status: ListingStatus;
  soldOutPct: number | null;
  /** Headline yield, as the platform displays it (not recalculated). For Grip: the base rate where known. */
  xirrPct: number | null;
  /** A higher rate the platform also shows for the same offer (Grip's top-tier slab), else null. */
  xirrMaxPct: number | null;
  /** What the platform calls the headline figure. */
  yieldLabel: string;
  yieldNote: string | null;
  /** Months from the fetch date (IST) to maturity, or to the auto-sell date. One decimal. */
  tenureMonths: number | null;
  maturityDate: string | null;
  /** True when the maturity date was worked out from a rounded tenure rather than given by the platform. */
  maturityEstimated: boolean;
  rating: string | null;
  minInvestment: number | null;
  instrumentType: InstrumentType;
  url: string | null;
  /** 1-based rank in the platform's default listing order (what a visitor sees first); null when not in that listing. */
  position: number | null;
  /** How often interest is paid (Monthly, Quarterly, Half-yearly, Annually, At maturity…), where the platform shows it. */
  interestFrequency: string | null;
  /** How principal comes back (At maturity, Staggered…), where the platform shows it. */
  principalRepayment: string | null;
  flags: string[];
  extra: Record<string, unknown>;
}

export type PlatformRunStatus = 'ok' | 'blocked' | 'error' | 'empty' | 'disabled';

export interface PlatformResult {
  platform: Platform;
  status: PlatformRunStatus;
  rows: BondRow[];
  warnings: string[];
  error?: string;
  requests: number;
}

/** Stored per run in bond_scrape_runs.platform_status. */
export interface PlatformRunSummary {
  status: PlatformRunStatus;
  count: number;
  warnings: string[];
  error?: string;
  requests: number;
}

export interface BondView extends Omit<BondRow, 'status'> {
  status: BondStatus;
  fetchedAt: string;
  isNew: boolean;
  stale: boolean;
  prevXirrPct: number | null;
  deltaXirrPct: number | null;
  deltaSoldOutPct: number | null;
}

export interface PlatformView {
  platform: Platform;
  label: string;
  lastAttemptAt: string | null;
  lastAttempt: PlatformRunSummary | null;
  lastSuccessAt: string | null;
  stale: boolean;
  count: number;
}

export interface TrackerData {
  generatedAt: string;
  lastRunAt: string | null;
  platforms: PlatformView[];
  bonds: BondView[];
}

export interface HistoryPoint {
  at: string;
  platform: Platform;
  platformBondId: string;
  status: ListingStatus;
  xirrPct: number | null;
  xirrMaxPct: number | null;
  soldOutPct: number | null;
  tenureMonths: number | null;
}
