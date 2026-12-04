/**
 * Wint's own catalogue, read from its public home page exactly as a logged-out visitor gets it. The page embeds each
 * bond's Product Details object in its app-router "flight" data: ISIN, targetXirr (= reportedXirr), maturity date,
 * flexi-tenure fields, units left. A logged-out visitor sees base YTM (ytmBoostPercentage is 0), never the extra YTM
 * that competitor-app users get.
 *
 * Flexi products are listed at their default tenure: when `tenureNoOfDays` is set, the YTM shown is for that early
 * exit (e.g. 90 days), not for holding to maturity, and the row is typed `Flexi` with that tenure.
 */
import type { BondRow, InstrumentType, PlatformResult } from '../types';
import { fetchText, type RequestCounter } from '../http';
import { extractFlight, jsonObjectsAt, num, str, isin as toIsin } from '../next-data';
import { addYmd, isIsoDay, monthsBetween } from '../tenure';

const HOME = 'https://www.wintwealth.com/';
const AVG_MONTH_DAYS = 365.25 / 12;

export interface WintProduct {
  productId: number; productName?: string; entityDisplayName?: string; isin?: string; productType?: string;
  status?: string; isPublic?: boolean; displayStatus?: string; targetXirr?: number; reportedXirr?: number;
  ytmBoostPercentage?: number; maturityDate?: string; timeLeftForMaturity?: string; isFlexiTenureEnabled?: boolean;
  tenureNoOfDays?: number | null; tenureDisplay?: string | null; productTenureId?: number | null; isMaxTenure?: boolean;
  totalUnitsLeftInInventory?: number; percentSubscribed?: string | number; currentPrice?: number;
  minUnitsForBuyTransaction?: number; bondRating?: string; bondRatingAgency?: string;
  mldDetails?: { mldType?: string | null; underlyingIndex?: string | null; multiplierDisplayText?: string | null } | null;
}

/**
 * Market-linked debentures: a MULTIPLIER MLD pays a multiple of an index's return, so it has no fixed yield (the page
 * data carries a 0.1 placeholder). Other MLD types carry a real figure, labelled for what it is.
 */
export function mldYield(p: WintProduct): { ytm: number | null; label: string; note: string | null } | null {
  if (p.productType !== 'MLD') return null;
  const d = p.mldDetails ?? {};
  const index = str(d.underlyingIndex) ?? 'an index';
  const ytm = num(p.targetXirr) ?? num(p.reportedXirr);
  if (d.mldType === 'MULTIPLIER') {
    return { ytm: null, label: 'Index-linked', note: `Market-linked debenture: return follows ${index}${str(d.multiplierDisplayText) ? ` (${str(d.multiplierDisplayText)})` : ''}; no fixed YTM` };
  }
  const label = d.mldType === 'MAX_YTM' ? 'Max YTM (MLD)' : d.mldType === 'MIN_RETURNS' ? 'Min return (MLD)' : 'YTM (MLD)';
  return { ytm, label, note: `Market-linked debenture on ${index}` };
}

/** Product objects embedded in the home page, one per productId. */
export function parseWintProducts(html: string): WintProduct[] {
  const byId = new Map<number, WintProduct>();
  for (const o of jsonObjectsAt(extractFlight(html), '{"productId":')) {
    const id = num(o.productId);
    if (id !== null && !byId.has(id)) byId.set(id, o as unknown as WintProduct);
  }
  if (!byId.size) throw new Error('Wint home page layout changed: no products in its page data');
  return [...byId.values()];
}

const wintType = (p: WintProduct, id: string, flexi: boolean): InstrumentType =>
  flexi ? 'Flexi' : p.productType === 'MLD' ? 'MLD' : /^IN\d/.test(id) ? 'G-Sec' : 'Corporate bond';

export function buildWintRows(products: WintProduct[], runDate: string): { rows: BondRow[]; warnings: string[] } {
  const rows: BondRow[] = [];
  const warnings: string[] = [];
  for (const p of products) {
    // Only what a visitor can buy: current, public, shown to everyone.
    if (p.status !== 'CURRENT' || p.isPublic === false || (p.displayStatus && p.displayStatus !== 'ENABLED_FOR_ALL')) continue;
    const id = toIsin(p.isin);
    if (!id) { warnings.push(`Wint product ${p.productId} (${p.productName ?? '?'}) has no valid ISIN; skipped`); continue; }
    const days = p.isFlexiTenureEnabled ? num(p.tenureNoOfDays) : null;
    const flexi = days !== null && days > 0;
    const maturity = isIsoDay(p.maturityDate) ? p.maturityDate : null;
    const exitDate = flexi ? addYmd(runDate, { y: 0, m: 0, d: days! }) : maturity;
    const units = num(p.totalUnitsLeftInInventory);
    const price = num(p.currentPrice);
    const minUnits = num(p.minUnitsForBuyTransaction) ?? 1;
    const boost = num(p.ytmBoostPercentage) ?? 0;
    const mld = mldYield(p);
    rows.push({
      platform: 'wint',
      platformBondId: flexi ? `${id}:flexi:${days}d` : id,
      isin: id,
      issuer: str(p.entityDisplayName) ?? str(p.productName) ?? id,
      name: str(p.productName),
      status: units !== null && units <= 0 ? 'sold_out' : 'live',
      soldOutPct: num(p.percentSubscribed),
      xirrPct: mld ? mld.ytm : num(p.targetXirr) ?? num(p.reportedXirr),
      xirrMaxPct: null,
      yieldLabel: mld ? mld.label : 'YTM (base)',
      yieldNote: [
        mld?.note ?? null,
        flexi ? `Flexi offer: sold back after ${str(p.tenureDisplay) ?? `${days} days`}; YTM runs to that date, not to maturity (${maturity ?? 'n/a'})` : null,
        boost ? `Includes a ${boost}% boost shown to every visitor` : null,
      ].filter(Boolean).join('. ') || null,
      tenureMonths: flexi ? Math.round((days! / AVG_MONTH_DAYS) * 10) / 10 : maturity ? monthsBetween(runDate, maturity) : null,
      maturityDate: exitDate,
      maturityEstimated: flexi,
      rating: str(p.bondRating),
      minInvestment: price !== null ? price * minUnits : null,
      instrumentType: wintType(p, id, flexi),
      url: null, // Wint's /bonds pages did not answer from the server when this was built
      flags: [],
      extra: {
        productId: p.productId, productType: p.productType ?? null, unitsLeft: units, maturityDate: maturity,
        productTenureId: p.productTenureId ?? null, tenureDisplay: p.tenureDisplay ?? null, ytmBoostPercentage: boost,
      },
    });
  }
  return { rows, warnings };
}

export async function scrapeWint(runDate: string): Promise<Omit<PlatformResult, 'status'>> {
  const counter: RequestCounter = { n: 0 };
  const { rows, warnings } = buildWintRows(parseWintProducts(await fetchText(HOME, counter)), runDate);
  return { platform: 'wint', rows, warnings, requests: counter.n };
}
