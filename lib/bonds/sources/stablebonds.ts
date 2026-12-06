/**
 * Stable Money sells bonds through stablebonds.in. Its pages render in the browser from this search endpoint, which
 * returns the whole catalogue (live, sold out, coming soon) in pages of up to 100. It is called without a `sort`, so the
 * order is the API's default listing order, which becomes each row's `position`.
 *
 * Interest frequency is not in the search results, only in each bond's details (`bondFactSheet.*.payoutType`). Those
 * are cached per ISIN (bond_static) and fetched only for live ISINs not cached in the last 30 days, at most
 * DETAIL_CAP per run, so after a few runs a run makes only a handful of extra requests.
 */
import type { BondRow, ListingStatus, PlatformResult } from '../types';
import { fetchJson, postJson, sleep, type RequestCounter } from '../http';
import { num, str, isin as toIsin } from '../next-data';
import { addYmd, monthsBetween, parseYmd } from '../tenure';
import { normFrequency } from '../repayment';

const SEARCH_URL = 'https://broking-api.stablebonds.in/v2/filter-search/query';
const DETAIL_URL = 'https://broking-api.stablebonds.in/v2/bond-details/';
export const DETAIL_CAP = 40;
export const DETAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Detail fetching stops after this long so a slow site can't push the whole run past Vercel's 120 s limit; the rest wait for the next run. */
export const DETAIL_BUDGET_MS = 40_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export interface StableItem {
  /** Set by the fetcher: 1-based place in the default listing. */
  listPosition?: number;
  isin?: string; displayTitle?: string; slug?: string; ytm?: number; tenure?: string;
  investabilityStatus?: string; soldOutPercentage?: number; minimumInvestment?: number;
  autoSellTenureId?: string; rating?: string; ratingDetails?: { rating?: string };
  pricePerBond?: number; perBondMaturityAmount?: number; instrumentStructure?: string;
}

/** Their own "can buy" rule is `investabilityStatus === 'LIVE' && soldOutPercentage < 100`. */
export function stableStatus(s: unknown, soldOut: number | null): ListingStatus | null {
  if (s === 'LIVE') return soldOut !== null && soldOut >= 100 ? 'sold_out' : 'live';
  if (s === 'SOLD_OUT') return 'sold_out';
  if (s === 'COMING_SOON') return 'coming_soon';
  return null;
}

export function parseStableItems(items: StableItem[], runDate: string, payout: Map<string, string | null> = new Map()): { rows: BondRow[]; warnings: string[] } {
  const rows: BondRow[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const [index, it] of items.entries()) {
    const id = toIsin(it.isin);
    if (!id) { warnings.push(`Stable bond without a valid ISIN skipped: ${it.displayTitle ?? '?'}`); continue; }
    const soldOut = num(it.soldOutPercentage);
    const status = stableStatus(it.investabilityStatus, soldOut);
    if (!status) { warnings.push(`Unknown Stable status "${String(it.investabilityStatus)}" for ${id}; skipped`); continue; }
    const autoSellId = str(it.autoSellTenureId);
    const key = autoSellId ? `${id}:autosell:${autoSellId}` : id;
    if (seen.has(key)) continue;
    seen.add(key);
    const parts = parseYmd(it.tenure);
    const maturity = parts ? addYmd(runDate, parts) : null;
    const issuer = str(it.displayTitle) ?? id;
    const slug = str(it.slug);
    rows.push({
      platform: 'stable_money',
      platformBondId: key,
      isin: id,
      issuer,
      name: null,
      status,
      soldOutPct: soldOut,
      xirrPct: num(it.ytm),
      xirrMaxPct: null,
      yieldLabel: 'YTM',
      yieldNote: autoSellId ? 'Auto-sell offer: sold back before maturity; tenure and YTM run to the auto-sell date' : null,
      tenureMonths: maturity ? monthsBetween(runDate, maturity) : null,
      maturityDate: maturity,
      maturityEstimated: true,
      rating: str(it.ratingDetails?.rating) ?? str(it.rating),
      minInvestment: num(it.minimumInvestment),
      instrumentType: autoSellId ? 'Auto-sell' : 'Corporate bond',
      url: slug ? `https://stablebonds.in/bonds/${slug}/${id}` : null,
      position: it.listPosition ?? index + 1,
      interestFrequency: payout.get(id) ?? null,
      principalRepayment: null,
      flags: [],
      extra: {
        tenureText: it.tenure ?? null,
        investabilityStatus: it.investabilityStatus ?? null,
        autoSellTenureId: autoSellId,
        pricePerBond: it.pricePerBond ?? null,
        perBondMaturityAmount: it.perBondMaturityAmount ?? null,
        structure: it.instrumentStructure ?? null,
      },
    });
  }
  return { rows, warnings };
}

/** Interest frequency from a bond-details response (the hold-to-maturity fact sheet, else the first one). */
export function parseStablePayout(detail: unknown): string | null {
  const sheet = (detail as { bondFactSheet?: Record<string, { payoutType?: string }> } | null)?.bondFactSheet;
  if (!sheet || typeof sheet !== 'object') return null;
  return normFrequency(sheet.MATURITY?.payoutType ?? Object.values(sheet)[0]?.payoutType);
}

export interface StaticEntry { interestFrequency: string | null; fetchedAt: number }

/** Live ISINs whose details are missing or older than the max age, capped. Pure, so it is unit-tested. */
export function isinsToDetail(items: StableItem[], cache: Map<string, StaticEntry>, now: number, cap = DETAIL_CAP): string[] {
  const out: string[] = [];
  for (const it of items) {
    const id = toIsin(it.isin);
    if (!id || it.investabilityStatus !== 'LIVE' || out.includes(id)) continue;
    const c = cache.get(id);
    if (!c || now - c.fetchedAt > DETAIL_MAX_AGE_MS) out.push(id);
    if (out.length >= cap) break;
  }
  return out;
}

export interface StableScrape extends Omit<PlatformResult, 'status'> {
  /** Fetched bond details to cache: ISIN → interest frequency. */
  staticUpdates: { isin: string; interestFrequency: string | null }[];
}

export const stableKey = (it: StableItem) => `${it.isin ?? ''}|${it.autoSellTenureId ?? ''}`;

/**
 * Merge listing passes: the first pass sets positions; a later pass only adds what the first missed. Stable's servers
 * do not always agree (consecutive requests report 256 or 270 rows and page differently), so one pass can skip bonds.
 */
export function mergePasses(passes: StableItem[][]): StableItem[] {
  const out = new Map<string, StableItem>();
  for (const pass of passes) {
    for (const [i, it] of pass.entries()) if (!out.has(stableKey(it))) out.set(stableKey(it), { ...it, listPosition: i + 1 });
  }
  return [...out.values()].sort((a, b) => (a.listPosition ?? 0) - (b.listPosition ?? 0));
}

export async function scrapeStableBonds(runDate: string, cache: Map<string, StaticEntry> = new Map(), now = Date.now()): Promise<StableScrape> {
  const counter: RequestCounter = { n: 0 };
  let maxCount = 0;
  const pass = async (): Promise<StableItem[]> => {
    const got: StableItem[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      if (counter.n > 0) await sleep(1_500);
      const res = await postJson<{ count?: number; items?: StableItem[] }>(
        SEARCH_URL,
        { filters: [], paginationRequest: { page, size: PAGE_SIZE } }, // no sort: the API's default listing order
        counter,
      );
      if (!Array.isArray(res.items)) throw new Error('Stable Bonds response changed: no items list');
      maxCount = Math.max(maxCount, num(res.count) ?? 0);
      got.push(...res.items);
      if (res.items.length < PAGE_SIZE || got.length >= maxCount) break;
    }
    return got;
  };
  const passes = [await pass()];
  if (mergePasses(passes).length < maxCount) passes.push(await pass()); // one retry pass when the first came up short
  const items = mergePasses(passes);
  const warnings: string[] = [];
  if (items.length < maxCount) warnings.push(`Stable reported up to ${maxCount} listings; ${items.length} distinct were read after ${passes.length} pass(es)`);
  const staticUpdates: StableScrape['staticUpdates'] = [];
  const detailStart = Date.now();
  const toFetch = isinsToDetail(items, cache, now);
  for (const [i, id] of toFetch.entries()) {
    if (Date.now() - detailStart > DETAIL_BUDGET_MS) { warnings.push(`Repayment details: ${toFetch.length - i} ISINs left for the next run (time budget)`); break; }
    await sleep(1_500);
    try {
      staticUpdates.push({ isin: id, interestFrequency: parseStablePayout(await fetchJson(`${DETAIL_URL}${id}`, counter)) });
    } catch (err) {
      if ((err as Error).name === 'BlockedError') throw err;
      warnings.push(`Stable details for ${id} not read: ${(err as Error).message}`);
    }
  }
  const payout = new Map<string, string | null>([...cache].map(([k, v]) => [k, v.interestFrequency]));
  for (const u of staticUpdates) payout.set(u.isin, u.interestFrequency);
  const parsed = parseStableItems(items, runDate, payout);
  warnings.push(...parsed.warnings);
  return { platform: 'stable_money', rows: parsed.rows, warnings, requests: counter.n, staticUpdates };
}
