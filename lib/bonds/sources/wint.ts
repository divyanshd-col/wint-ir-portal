/**
 * Wint's own catalogue, read from its public home page exactly as a logged-out visitor gets it. The page embeds each
 * bond's Product Details object in its app-router "flight" data: ISIN, targetXirr (= reportedXirr), maturity date,
 * flexi-tenure fields, units left. A logged-out visitor sees base YTM (ytmBoostPercentage is 0), never the extra YTM
 * that competitor-app users get.
 *
 * The bond listing is one ordered array (`assetsData`). A flexi product appears there once per tenure option it offers
 * a visitor: its default early exit (e.g. 90 days, `tenureNoOfDays` set, typed `Flexi`) and its maturity tenure
 * (`isMaxTenure`), each with its own `productTenureId` and YTM. Every entry becomes a row; `position` is its place in
 * that list, i.e. what a visitor sees first.
 */
import type { BondRow, InstrumentType, PlatformResult } from '../types';
import { fetchText, type RequestCounter } from '../http';
import { extractFlight, jsonArrayAfter, jsonObjectsAt, num, str, isin as toIsin } from '../next-data';
import { normFrequency } from '../repayment';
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
  interestRepayment?: string | null; principalRepayment?: string | null;
  /** 1-based place in the listing (`assetsData`); set by parseWintProducts. */
  listPosition?: number | null;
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

/**
 * Listing entries in the order a visitor sees them: one per product and tenure option. Falls back to scanning for
 * product objects (one per product and tenure id, no position) if the listing array is ever renamed.
 */
export function parseWintProducts(html: string): WintProduct[] {
  const flight = extractFlight(html);
  const listing = jsonArrayAfter(flight, 'assetsData');
  const entries = listing?.filter((o): o is WintProduct => !!o && typeof o === 'object' && num((o as WintProduct).productId) !== null);
  if (entries?.length) return entries.map((p, i) => ({ ...p, listPosition: i + 1 }));
  const seen = new Set<string>();
  const out: WintProduct[] = [];
  for (const o of jsonObjectsAt(flight, '{"productId":') as unknown as WintProduct[]) {
    const k = `${o.productId}:${o.productTenureId ?? ''}`;
    if (!seen.has(k)) { seen.add(k); out.push({ ...o, listPosition: null }); }
  }
  if (!out.length) throw new Error('Wint home page layout changed: no products in its page data');
  return out;
}

const wintType = (p: WintProduct, id: string, flexi: boolean): InstrumentType =>
  flexi ? 'Flexi' : p.productType === 'MLD' ? 'MLD' : /^IN\d/.test(id) ? 'G-Sec' : 'Corporate bond';

export function buildWintRows(products: WintProduct[], runDate: string): { rows: BondRow[]; warnings: string[] } {
  const rows: BondRow[] = [];
  const warnings: string[] = [];
  const keys = new Set<string>();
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
    const key = flexi ? `${id}:flexi:${days}d` : id;
    if (keys.has(key)) continue; // the same offer listed twice keeps its first (highest) position
    keys.add(key);
    rows.push({
      platform: 'wint',
      platformBondId: key,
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
      position: num(p.listPosition),
      interestFrequency: normFrequency(p.interestRepayment),
      principalRepayment: normFrequency(p.principalRepayment),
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
