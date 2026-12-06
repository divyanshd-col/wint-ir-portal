/**
 * Grip, from its public pages:
 *  - /bonds/explore: the full list of bonds on sale (asset id, advertised IRR, exact maturity date), but no ISIN
 *  - its bond category pages (from sitemap-product-detail.xml): "deals" carrying ISIN plus base and slab (top-tier) YTM
 * Grip's advertised IRR is the slab rate. The headline we show is the base rate where a category page gives it.
 * api.gripinvest.in refuses anonymous requests and is not used.
 *
 * Category pages are read one at a time and reading stops once every bond with a known ISIN has fresh pricing. In
 * practice (Dec 2026) the 43 priced bonds are spread across nearly all 13 bond pages, so a run makes about 15 requests
 * (explore + sitemap + pages), 1.5 s apart. A full sweep of every page also runs when an asset appears that was never
 * checked, and on the morning run, so ISINs that rotate into a category tab are picked up within a day.
 */
import type { BondRow, InstrumentType, PlatformResult } from '../types';
import { fetchText, sleep, type RequestCounter } from '../http';
import { pageProps, num, str, isin as toIsin } from '../next-data';
import { isIsoDay, monthsBetween } from '../tenure';
import { normFrequency } from '../repayment';

const BASE = 'https://www.gripinvest.in';
/** Pages that carried the most deals in testing go first, so the early stop comes as soon as it can. */
const PRIORITY = ['/bonds', '/corporate-bonds', '/bonds/aa-rated-bonds', '/bonds/aaa-rated-bonds', '/bonds/high-yield-bonds'];

export interface GripExploreBond {
  assetID: number; name: string; partnerName: string; category: string; rating?: string | null;
  productSubcategory?: string | null; irr?: number | null; tenureMonths?: number | null; maturityDate?: string | null;
  minInvestmentAmount?: number | null; closingDate?: string | null; badges?: string[]; returnFrequency?: string | null;
}

export interface GripDeal {
  assetID: number; isin: string | null; baseYtm: number | null; slabYtm: number | null; tiered: boolean; irr: number | null;
  /** How principal is repaid, from the deal's asset mapping (e.g. "At Maturity", "Multiple Payouts"). */
  principal: string | null;
}

export function parseGripExplore(props: Record<string, unknown>): GripExploreBond[] {
  const bonds = props.bonds;
  if (!Array.isArray(bonds)) throw new Error('Grip page layout changed: no bonds list on /bonds/explore');
  return (bonds as GripExploreBond[]).filter((b) => num(b.assetID) !== null);
}

export function parseGripDeals(props: Record<string, unknown>): GripDeal[] {
  const out: GripDeal[] = [];
  const take = (x: Record<string, unknown>) => {
    if (x.financeProductType !== 'Bonds') return;
    const id = num(x.assetID);
    if (id === null) return;
    out.push({
      assetID: id,
      isin: toIsin(x.isinNumber),
      baseYtm: num((x.basePricing as Record<string, unknown> | null)?.ytm),
      slabYtm: num((x.slabPricing as Record<string, unknown> | null)?.ytm),
      tiered: x.isTieredPricing === true,
      irr: num(x.irr),
      principal: normFrequency((x.assetMappingData as Record<string, unknown> | null)?.couponPrincipalPaymentFrequency),
    });
  };
  for (const tab of (Array.isArray(props.dealTabs) ? props.dealTabs : []) as { deals?: unknown }[]) {
    for (const d of (Array.isArray(tab.deals) ? tab.deals : []) as Record<string, unknown>[]) take(d);
  }
  for (const d of (Array.isArray(props.deals) ? props.deals : []) as Record<string, unknown>[]) take(d);
  return out;
}

/** /assetdetails/{partner}/{category}/{name}/{id}: matched Grip's own links 9 out of 9. */
export const gripUrl = (b: GripExploreBond) =>
  `${BASE}/assetdetails/${b.partnerName.toLowerCase().replace(/\s+/g, '-')}/${b.category}/${b.name.toLowerCase()}/${b.assetID}`;

const gripType = (b: GripExploreBond): InstrumentType =>
  /g-?sec|government|t-?bill/i.test(b.productSubcategory ?? '') ? 'G-Sec' : b.category === 'ncd' ? 'NCD' : 'Corporate bond';

/** `isinMap`: asset id → ISIN remembered from earlier runs (null = checked, not public). */
export function buildGripRows(
  explore: GripExploreBond[],
  deals: Map<number, GripDeal>,
  isinMap: Map<string, string | null>,
  runDate: string,
): BondRow[] {
  return explore.map((b, index) => {
    const deal = deals.get(b.assetID);
    const advertised = num(b.irr) ?? deal?.irr ?? null;
    let xirr = advertised;
    let xirrMax: number | null = null;
    let label = 'YTM (advertised)';
    let note: string | null = 'Base rate not shown on Grip\'s public pages for this bond. Grip advertises its top-tier rate, so this may be above what a minimum-ticket investor gets';
    if (deal) {
      const base = deal.baseYtm ?? advertised;
      const top = deal.tiered ? (deal.slabYtm ?? advertised) : null;
      xirr = base;
      xirrMax = top !== null && base !== null && top > base ? top : null;
      label = deal.tiered ? 'YTM (base)' : 'YTM';
      note = xirrMax !== null ? 'Top-tier YTM needs a larger investment' : null;
    }
    const maturity = isIsoDay(b.maturityDate) ? b.maturityDate : null;
    return {
      platform: 'grip' as const,
      platformBondId: String(b.assetID),
      isin: deal?.isin ?? isinMap.get(String(b.assetID)) ?? null,
      issuer: str(b.partnerName) ?? b.name,
      name: str(b.name),
      status: 'live' as const,
      soldOutPct: null,
      xirrPct: xirr,
      xirrMaxPct: xirrMax,
      yieldLabel: label,
      yieldNote: note,
      tenureMonths: maturity ? monthsBetween(runDate, maturity) : num(b.tenureMonths),
      maturityDate: maturity,
      maturityEstimated: !maturity,
      rating: str(b.rating),
      minInvestment: num(b.minInvestmentAmount),
      instrumentType: gripType(b),
      url: gripUrl(b),
      position: index + 1, // /bonds/explore order, as a visitor sees it
      interestFrequency: normFrequency(b.returnFrequency),
      principalRepayment: deal?.principal ?? null,
      flags: [],
      extra: {
        assetID: b.assetID, badges: b.badges ?? [], closingDate: b.closingDate ?? null,
        returnFrequency: b.returnFrequency ?? null, pricingFromCategoryPage: !!deal,
      },
    };
  });
}

export function orderCategoryPages(urls: string[]): string[] {
  const paths = [...new Set(urls.map((u) => { try { return new URL(u).pathname; } catch { return ''; } }))]
    .filter((p) => /bond/i.test(p));
  const rank = (p: string) => { const i = PRIORITY.indexOf(p); return i === -1 ? PRIORITY.length : i; };
  return paths.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export interface GripScrape extends Omit<PlatformResult, 'status'> {
  /** asset id → ISIN (or null when a full sweep found none), to remember for later runs. */
  mapUpdates: { platformBondId: string; isin: string | null }[];
}

export async function scrapeGrip(isinMap: Map<string, string | null>, runDate: string, opts: { fullSweep: boolean }): Promise<GripScrape> {
  const counter: RequestCounter = { n: 0 };
  const warnings: string[] = [];
  const explore = parseGripExplore(pageProps(await fetchText(`${BASE}/bonds/explore`, counter)));
  const ids = explore.map((b) => String(b.assetID));
  const neverChecked = ids.filter((id) => !isinMap.has(id));
  const fullSweep = opts.fullSweep || neverChecked.length > 0;
  const wanted = new Set(ids.filter((id) => isinMap.get(id)));

  await sleep(1_500);
  const sitemap = await fetchText(`${BASE}/sitemap-product-detail.xml`, counter);
  const pages = orderCategoryPages([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  if (!pages.length) warnings.push('Grip sitemap has no bond pages; base rates and ISINs unavailable this run');

  const deals = new Map<number, GripDeal>();
  let read = 0;
  for (const path of pages) {
    if (!fullSweep && [...wanted].every((id) => deals.has(Number(id)))) break;
    await sleep(1_500);
    try {
      for (const d of parseGripDeals(pageProps(await fetchText(`${BASE}${path}`, counter)))) if (!deals.has(d.assetID)) deals.set(d.assetID, d);
      read++;
    } catch (err) {
      if ((err as Error).name === 'BlockedError') throw err;
      warnings.push(`Grip ${path} not read: ${(err as Error).message}`);
    }
  }

  const mapUpdates: GripScrape['mapUpdates'] = [];
  for (const b of explore) {
    const d = deals.get(b.assetID);
    const id = String(b.assetID);
    if (d?.isin && isinMap.get(id) !== d.isin) mapUpdates.push({ platformBondId: id, isin: d.isin });
    else if (!d && fullSweep && read === pages.length && !isinMap.has(id)) mapUpdates.push({ platformBondId: id, isin: null });
  }
  const rows = buildGripRows(explore, deals, isinMap, runDate);
  const noIsin = rows.filter((r) => !r.isin).length;
  if (noIsin) warnings.push(`${noIsin} of ${rows.length} Grip bonds have no public ISIN`);
  return { platform: 'grip', rows, warnings, requests: counter.n, mapUpdates };
}
