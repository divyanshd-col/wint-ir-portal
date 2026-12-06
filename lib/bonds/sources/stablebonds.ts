/**
 * Stable Money sells bonds through stablebonds.in. Its pages render in the browser from this search endpoint, which
 * returns the whole catalogue (live, sold out, coming soon) in pages of up to 100.
 */
import type { BondRow, ListingStatus, PlatformResult } from '../types';
import { postJson, sleep, type RequestCounter } from '../http';
import { num, str, isin as toIsin } from '../next-data';
import { addYmd, monthsBetween, parseYmd } from '../tenure';

const SEARCH_URL = 'https://broking-api.stablebonds.in/v2/filter-search/query';
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

interface StableItem {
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

export function parseStableItems(items: StableItem[], runDate: string): { rows: BondRow[]; warnings: string[] } {
  const rows: BondRow[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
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

export async function scrapeStableBonds(runDate: string): Promise<Omit<PlatformResult, 'status'>> {
  const counter: RequestCounter = { n: 0 };
  const items: StableItem[] = [];
  let total = Infinity;
  for (let page = 0; page < MAX_PAGES && items.length < total; page++) {
    if (page > 0) await sleep(1_500);
    const res = await postJson<{ count?: number; items?: StableItem[] }>(
      SEARCH_URL,
      { filters: [], sort: 'YTM_HIGH_TO_LOW', paginationRequest: { page, size: PAGE_SIZE } },
      counter,
    );
    if (!Array.isArray(res.items)) throw new Error('Stable Bonds response changed: no items list');
    total = num(res.count) ?? items.length + res.items.length;
    items.push(...res.items);
    if (res.items.length < PAGE_SIZE) break;
  }
  const { rows, warnings } = parseStableItems(items, runDate);
  if (Number.isFinite(total) && items.length < total) warnings.push(`Stable Bonds reports ${total} rows but ${items.length} were read`);
  return { platform: 'stable_money', rows, warnings, requests: counter.n };
}
