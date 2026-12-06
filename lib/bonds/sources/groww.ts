/**
 * Groww: read from its public pages only. Its robots.txt disallows /v1/api/*, and the public pages already carry
 * every field we need in the data Next.js embeds for the first render.
 *  - /bonds/corporate-bonds → `bonds` (ISIN, yield, months left), `totalCount`, `hasNext`. The list comes in Groww's
 *    default order (sort: popularity), which becomes each row's `position`.
 *  - /bonds               → `openData.dataList` (NCD IPOs and their series)
 */
import type { BondRow, PlatformResult } from '../types';
import { fetchText, sleep, type RequestCounter } from '../http';
import { pageProps, num, str, isin as toIsin } from '../next-data';
import { addMonths } from '../tenure';
import { normFrequency } from '../repayment';

const BASE = 'https://groww.in';

/** "Muthoot Fincorp Ltd. Sep '29" → "Muthoot Fincorp Ltd." */
export const growwIssuer = (name: string) => name.replace(/\s+[A-Z][a-z]{2}\s+'\d{2}$/, '').trim();

export function parseGrowwList(props: Record<string, unknown>, runDate: string): { rows: BondRow[]; warnings: string[] } {
  const bonds = props.bonds;
  if (!Array.isArray(bonds)) throw new Error('Groww page layout changed: no bonds list on /bonds/corporate-bonds');
  const warnings: string[] = [];
  const total = num(props.totalCount);
  if (props.hasNext === true || (total !== null && total > bonds.length)) {
    warnings.push(`Groww lists ${total ?? 'more'} bonds but the page carried ${bonds.length}; only these were read`);
  }
  const rows: BondRow[] = [];
  const seen = new Set<string>();
  for (const [index, b] of (bonds as Record<string, unknown>[]).entries()) {
    const id = toIsin(b.isin);
    if (!id) { warnings.push(`Groww bond without a valid ISIN skipped: ${String(b.name ?? b.searchId)}`); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    const name = str(b.name) ?? id;
    const months = num(b.tenure);
    rows.push({
      platform: 'groww',
      platformBondId: id,
      isin: id,
      issuer: growwIssuer(name),
      name,
      status: 'live',
      soldOutPct: null,
      xirrPct: num(b.yieldPercentage),
      xirrMaxPct: null,
      yieldLabel: 'YTM',
      yieldNote: null,
      tenureMonths: months,
      maturityDate: months !== null ? addMonths(runDate, months) : null,
      maturityEstimated: true,
      rating: str(b.rating),
      minInvestment: num(b.minInvestmentAmount),
      instrumentType: 'Corporate bond',
      url: `${BASE}/bonds/corporate-bonds/${id}`,
      position: index + 1,
      interestFrequency: normFrequency(b.payoutType),
      principalRepayment: null,
      flags: [],
      extra: { payoutType: b.payoutType ?? null, searchId: b.searchId ?? null, vendorCode: b.vendorCode ?? null },
    });
  }
  return { rows, warnings };
}

/** NCD IPOs whose bidding window is open at `now`: one row per series. The figure is a coupon, labelled so. */
export function parseGrowwIpos(props: Record<string, unknown>, now: Date, runDate: string): BondRow[] {
  const list = (props.openData as { dataList?: unknown } | undefined)?.dataList;
  if (!Array.isArray(list)) return [];
  const t = now.getTime();
  const rows: BondRow[] = [];
  for (const ipo of list as Record<string, unknown>[]) {
    const start = num(ipo.biddingStartTimestamp);
    const end = num(ipo.biddingEndTimestamp);
    if (start === null || end === null || t < start || t > end) continue;
    const searchId = str(ipo.searchId);
    const issuer = str(ipo.bondName) ?? searchId ?? 'Unknown issuer';
    const face = num(ipo.faceValueInPaisa);
    const minQty = num(ipo.minQty);
    const startDate = str(ipo.listingDate) ?? runDate;
    for (const s of (Array.isArray(ipo.seriesList) ? ipo.seriesList : []) as Record<string, unknown>[]) {
      const months = num(s.tenureInMonths);
      rows.push({
        platform: 'groww',
        platformBondId: `ipo:${searchId}:${String(s.series)}`,
        isin: null,
        issuer,
        name: `${issuer} NCD IPO, series ${String(s.series)}`,
        status: 'live',
        soldOutPct: null,
        xirrPct: num(s.interest),
        xirrMaxPct: null,
        yieldLabel: 'Coupon (NCD IPO)',
        yieldNote: `Coupon rate, ${String(s.interestPayoutType ?? '').toLowerCase() || 'payout n/a'}; bidding closes ${new Date(end).toISOString().slice(0, 10)}`,
        tenureMonths: months,
        maturityDate: months !== null ? addMonths(startDate, months) : null,
        maturityEstimated: true,
        rating: str(ipo.creditRating),
        minInvestment: face !== null && minQty !== null ? (face / 100) * minQty : null,
        instrumentType: 'NCD IPO',
        url: searchId ? `${BASE}/bonds/ipo/${searchId}` : null,
        position: null, // IPOs sit outside the corporate-bonds listing
        interestFrequency: normFrequency(s.interestPayoutType),
        principalRepayment: null,
        flags: [],
        extra: { series: s.series ?? null, payout: s.interestPayoutType ?? null, biddingEnd: new Date(end).toISOString() },
      });
    }
  }
  return rows;
}

export async function scrapeGroww(runDate: string, now: Date): Promise<Omit<PlatformResult, 'status'>> {
  const counter: RequestCounter = { n: 0 };
  const listHtml = await fetchText(`${BASE}/bonds/corporate-bonds`, counter);
  const { rows, warnings } = parseGrowwList(pageProps(listHtml), runDate);
  await sleep(1_500);
  try {
    const homeHtml = await fetchText(`${BASE}/bonds`, counter);
    rows.push(...parseGrowwIpos(pageProps(homeHtml), now, runDate));
  } catch (err) {
    warnings.push(`Groww NCD IPOs not read: ${(err as Error).message}`);
  }
  return { platform: 'groww', rows, warnings, requests: counter.n };
}
