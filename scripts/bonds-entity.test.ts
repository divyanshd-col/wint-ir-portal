/** Issuer → ISIN → offers grouping, positions, repayment and the Wint listing fix, on synthetic fixtures. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { commonWithWint, distinctProductName, issuerGroups, issuerKeyFromIsin, nameAliases } from '../lib/bonds/entity';
import { normFrequency } from '../lib/bonds/repayment';
import { buildWintRows, parseWintProducts, type WintProduct } from '../lib/bonds/sources/wint';
import { collectPasses, isinsToDetail, mergePasses, parseStableItems, parseStablePayout } from '../lib/bonds/sources/stablebonds';
import { carryForward } from '../lib/bonds/derive';
import { parseGrowwList } from '../lib/bonds/sources/groww';
import { buildGripRows, parseGripDeals, parseGripExplore, type GripDeal } from '../lib/bonds/sources/grip';
import { compareWithWint } from '../lib/bonds/compare';
import type { BondRow, BondView, Platform } from '../lib/bonds/types';

const v = (platform: Platform, over: Partial<BondView> = {}): BondView => ({
  platform, platformBondId: over.isin ?? 'INE549K07JC1', isin: 'INE549K07JC1', issuer: 'Muthoot Fincorp', name: null, status: 'live',
  soldOutPct: null, xirrPct: 11, xirrMaxPct: null, yieldLabel: 'YTM', yieldNote: null, tenureMonths: 20, maturityDate: '2028-08-04',
  maturityEstimated: false, rating: 'AA', minInvestment: 10000, instrumentType: 'Corporate bond', url: null, position: null,
  interestFrequency: null, principalRepayment: null, flags: [], extra: {},
  fetchedAt: '2026-12-06T03:31:00Z', isNew: false, stale: false, prevXirrPct: null, deltaXirrPct: null, deltaSoldOutPct: null, ...over,
});

test('issuer key comes from the ISIN issuer code; government securities group by state/central code', () => {
  assert.equal(issuerKeyFromIsin('INE549K07JC1'), 'E:549K');
  assert.equal(issuerKeyFromIsin('INE549K07GX3'), 'E:549K');
  assert.equal(issuerKeyFromIsin('IN0020250141'), 'GOV:00');
  assert.equal(issuerKeyFromIsin('IN1920160067'), 'GOV:19');
});

test('name aliases drop legal suffixes and keep bracketed names', () => {
  assert.deepEqual(nameAliases('Fibe (formerly EarlySalary) Pvt. Ltd.'), ['fibe', 'earlysalary']);
  assert.deepEqual(nameAliases('Marwadi Shares & Finance Ltd.'), ['marwadi shares and finance']);
});

test('one issuer row across platforms, names and ISINs; Wint name shown; no-ISIN Grip bond joins by name', () => {
  const g = issuerGroups([
    v('wint', { issuer: 'Muthoot Fincorp', position: 3, interestFrequency: 'Monthly', principalRepayment: 'At maturity' }),
    v('wint', { platformBondId: 'INE549K07JC1:flexi:90d', instrumentType: 'Flexi', tenureMonths: 3, maturityDate: '2027-03-06', maturityEstimated: true, position: 1 }),
    v('groww', { issuer: "Muthoot Fincorp Ltd. Sep '29", xirrPct: 9.1, position: 1, interestFrequency: 'Monthly' }),
    v('stable_money', { isin: 'INE549K07HK8', platformBondId: 'INE549K07HK8', issuer: 'Muthoot Fincorp Ltd', xirrPct: 9.5, tenureMonths: 10, maturityDate: '2027-10-01', position: 40 }),
    v('grip', { isin: null, platformBondId: '2094', issuer: 'MUTHOOT FINCORP LIMITED', xirrPct: 10, position: 7 }),
    v('grip', { isin: 'INE000Z00001', platformBondId: '9', issuer: 'Other Co' }),
  ]);
  const m = g.find((x) => x.key === 'E:549K')!;
  assert.equal(m.name, 'Muthoot Fincorp');
  assert.equal(m.names.length, 4);
  assert.deepEqual(m.livePlatforms, ['wint', 'stable_money', 'groww', 'grip']);
  assert.deepEqual(m.byPlatform.wint, { offers: 2, live: 2, bestYtm: 11, bestPosition: 1 });
  assert.equal(m.byPlatform.grip.bestPosition, 7);
  assert.equal(m.isins.length, 3); // two ISINs + the no-ISIN Grip bond
  const jc1 = m.isins.find((i) => i.isin === 'INE549K07JC1')!;
  assert.equal(jc1.maturityDate, '2028-08-04'); // from the hold-to-maturity offer, not the flexi exit date
  assert.equal(jc1.interestFrequency, 'Monthly');
  assert.equal(jc1.principalRepayment, 'At maturity');
  assert.equal(jc1.byPlatform.wint.live, 2);
  assert.ok(m.isins[0].byPlatform.wint.live > 0); // Wint's ISINs listed first
});

test('commonWithWint: needs a live Wint offer and a live competitor offer (or the competitor asked for)', () => {
  const groups = issuerGroups([
    v('wint'), v('groww', { xirrPct: 9 }),
    v('wint', { isin: 'INE111A01011', platformBondId: 'INE111A01011', issuer: 'Only Wint' }),
    v('stable_money', { isin: 'INE222B01022', platformBondId: 'INE222B01022', issuer: 'Only Stable' }),
    v('wint', { isin: 'INE333C01033', platformBondId: 'INE333C01033', issuer: 'Sold out elsewhere' }),
    v('grip', { isin: 'INE333C01041', platformBondId: '5', issuer: 'Sold out elsewhere', status: 'sold_out' }),
  ]);
  assert.deepEqual(commonWithWint(groups).map((x) => x.key), ['E:549K']);
  assert.deepEqual(commonWithWint(groups, 'grip').map((x) => x.key), []);
  assert.deepEqual(commonWithWint(groups, 'groww').map((x) => x.key), ['E:549K']);
});

const product = (over: Partial<WintProduct>): WintProduct => ({
  productId: 1, productName: 'IIFL Samasta', entityDisplayName: 'IIFL Samasta', isin: 'INE413U07426', productType: 'BOND',
  status: 'CURRENT', isPublic: true, displayStatus: 'ENABLED_FOR_ALL', targetXirr: 11, maturityDate: '2027-07-23',
  isFlexiTenureEnabled: false, totalUnitsLeftInInventory: 50, percentSubscribed: '94', currentPrice: 10024, minUnitsForBuyTransaction: 1,
  interestRepayment: 'Monthly', principalRepayment: 'At Maturity', ...over,
});

test('Wint listing: every tenure entry of a flexi product is a row, positioned by its place in the listing', () => {
  const listing = [
    product({ productTenureId: 7007, isFlexiTenureEnabled: true, tenureNoOfDays: 90, tenureDisplay: '90 days', isDefaultTenure: true } as Partial<WintProduct>),
    product({ productId: 2, isin: 'INE000B00002', entityDisplayName: 'Other' }),
    product({ productTenureId: 7005, isFlexiTenureEnabled: true, tenureNoOfDays: null, isMaxTenure: true }),
  ];
  const html = `<script>self.__next_f.push([1,${JSON.stringify(`5:{"assetsData":${JSON.stringify(listing)}}`)}])</script>`;
  const products = parseWintProducts(html);
  assert.deepEqual(products.map((p) => p.listPosition), [1, 2, 3]);
  const { rows } = buildWintRows(products, '2026-12-06');
  assert.deepEqual(rows.map((r) => [r.platformBondId, r.position, r.instrumentType]), [
    ['INE413U07426:flexi:90d', 1, 'Flexi'], ['INE000B00002', 2, 'Corporate bond'], ['INE413U07426', 3, 'Corporate bond'],
  ]);
  assert.equal(rows[2].tenureMonths, 7.5); // 229 days to 23 Jul 2027
  assert.equal(rows[0].interestFrequency, 'Monthly');
  assert.equal(rows[0].principalRepayment, 'At maturity');
});

test('the Wint maturity row now meets a same-tenure competitor offer; the flexi row stays a different tenure', () => {
  const rows = compareWithWint([
    v('wint', { isin: 'INE413U07426', platformBondId: 'INE413U07426:flexi:90d', instrumentType: 'Flexi', tenureMonths: 3, xirrPct: 11 }),
    v('wint', { isin: 'INE413U07426', platformBondId: 'INE413U07426', tenureMonths: 7.6, xirrPct: 11 }),
    v('stable_money', { isin: 'INE413U07426', platformBondId: 'INE413U07426', tenureMonths: 7.5, xirrPct: 9 }),
  ]);
  assert.equal(rows.find((r) => r.wint.instrumentType === 'Flexi')!.competitors.stable_money.result, 'different_tenure');
  const held = rows.find((r) => r.wint.instrumentType !== 'Flexi')!;
  assert.equal(held.competitors.stable_money.gapBps, -200);
  assert.equal(held.result, 'winning');
});

test('positions follow each platform list order; Groww IPO series have none', () => {
  const stable = parseStableItems([
    { isin: 'INE000A00001', displayTitle: 'A', ytm: 10, tenure: '1Y', investabilityStatus: 'LIVE', soldOutPercentage: 10 },
    { isin: 'INE000B00002', displayTitle: 'B', ytm: 11, tenure: '2Y', investabilityStatus: 'SOLD_OUT', soldOutPercentage: 100 },
  ], '2026-12-06', new Map([['INE000A00001', 'Quarterly']])).rows;
  assert.deepEqual(stable.map((r) => [r.position, r.interestFrequency]), [[1, 'Quarterly'], [2, null]]);
  const groww = parseGrowwList({ bonds: [{ isin: 'INE000C00003', name: 'C', tenure: 12, yieldPercentage: 9, payoutType: 'Monthly' }, { isin: 'INE000D00004', name: 'D', tenure: 6, yieldPercentage: 8 }] }, '2026-12-06').rows;
  assert.deepEqual(groww.map((r) => [r.position, r.interestFrequency]), [[1, 'Monthly'], [2, null]]);
  const explore = parseGripExplore({ bonds: [
    { assetID: 7, name: 'X', partnerName: 'P', category: 'bonds', irr: 12, maturityDate: '2028-01-01', returnFrequency: 'Semi Annually' },
    { assetID: 8, name: 'Y', partnerName: 'Q', category: 'bonds', irr: 11, maturityDate: '2028-01-01', returnFrequency: 'Monthly' },
  ] });
  const deals = new Map<number, GripDeal>(parseGripDeals({ dealTabs: [{ deals: [
    { assetID: 7, financeProductType: 'Bonds', isinNumber: 'INE000E00005', irr: 12, assetMappingData: { couponPrincipalPaymentFrequency: 'At Maturity' } },
  ] }] }).map((d) => [d.assetID, d]));
  const grip = buildGripRows(explore, deals, new Map(), '2026-12-06');
  assert.deepEqual(grip.map((r) => [r.position, r.interestFrequency, r.principalRepayment]), [[1, 'Half-yearly', 'At maturity'], [2, 'Monthly', null]]);
});

test('Stable details: payout read from the maturity fact sheet; only live, uncached or old ISINs fetched, capped', () => {
  assert.equal(parseStablePayout({ bondFactSheet: { MATURITY: { payoutType: 'Monthly' } } }), 'Monthly');
  assert.equal(parseStablePayout({ bondFactSheet: { X: { payoutType: 'Quarterly' } } }), 'Quarterly');
  assert.equal(parseStablePayout({}), null);
  const now = Date.parse('2026-12-06T00:00:00Z');
  const items = [
    { isin: 'INE000A00001', investabilityStatus: 'LIVE' },
    { isin: 'INE000B00002', investabilityStatus: 'SOLD_OUT' },
    { isin: 'INE000C00003', investabilityStatus: 'LIVE' },
    { isin: 'INE000D00004', investabilityStatus: 'LIVE' },
    { isin: 'INE000A00001', investabilityStatus: 'LIVE', autoSellTenureId: 'x' },
  ];
  const cache = new Map([
    ['INE000C00003', { interestFrequency: 'Monthly', fetchedAt: now - 1000 }],
    ['INE000D00004', { interestFrequency: 'Monthly', fetchedAt: now - 40 * 86_400_000 }],
  ]);
  assert.deepEqual(isinsToDetail(items, cache, now), ['INE000A00001', 'INE000D00004']);
  assert.deepEqual(isinsToDetail(items, cache, now, 1), ['INE000A00001']);
});

test('payment frequency wording normalised across platforms', () => {
  assert.equal(normFrequency('Semi Annually'), 'Half-yearly');
  assert.equal(normFrequency('Half Yearly'), 'Half-yearly');
  assert.equal(normFrequency('ANNUALLY'), 'Annually');
  assert.equal(normFrequency('Annual'), 'Annually');
  assert.equal(normFrequency('At Maturity'), 'At maturity');
  assert.equal(normFrequency('Multiple Payouts'), 'Staggered');
  assert.equal(normFrequency('Last 2M'), 'Last 2M');
  assert.equal(normFrequency(''), null);
  assert.equal(normFrequency(undefined), null);
});

test('Stable passes merge: first pass sets positions, a retry pass only adds what the first missed', () => {
  const merged = mergePasses([
    [{ isin: 'INE000A00001' }, { isin: 'INE000B00002' }, { isin: 'INE000A00001' }],
    [{ isin: 'INE000C00003' }, { isin: 'INE000B00002' }, { isin: 'INE000A00001', autoSellTenureId: 'x' }],
  ]);
  assert.deepEqual(merged.map((m) => [m.isin, m.autoSellTenureId ?? '', m.listPosition]), [
    ['INE000A00001', '', 1], ['INE000C00003', '', 1], ['INE000B00002', '', 2], ['INE000A00001', 'x', 3],
  ]);
});

test('issuer ratings: the same grade with and without an outlook is listed once', () => {
  const [g] = issuerGroups([v('wint', { rating: 'A+' }), v('stable_money', { rating: 'A+ (Stable)' }), v('grip', { rating: 'A' })]);
  assert.deepEqual(g.ratings, ['A+', 'A']);
});

/** A fake Stable: each request is answered by the "full" server (7 listings) or the "short" one (5, missing two live). */
const FULL = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((c) => ({ isin: `INE000${c}00001` }));
const SHORT = FULL.filter((_, i) => i !== 1 && i !== 4);
const fakeStable = (servers: ('full' | 'short')[]) => {
  let n = 0;
  return async (page: number, size: number) => {
    const s = servers[Math.min(n++, servers.length - 1)];
    const list = s === 'full' ? FULL : SHORT;
    return { count: list.length, items: list.slice(page * size, page * size + size) };
  };
};

test('Stable passes: at least two, then stop as soon as every reported listing is in', async () => {
  const r = await collectPasses(fakeStable(['full']), { pageSize: 3 });
  assert.equal(r.passes, 2);
  assert.equal(r.items.length, 7);
  assert.equal(r.reportedTotal, 7);
});

test('Stable passes: a short server early is made up by later passes, positions from the first pass', async () => {
  const r = await collectPasses(fakeStable(['short', 'short', 'full']), { pageSize: 3 });
  assert.equal(r.items.length, 7);
  assert.equal(r.items.find((i) => i.isin === 'INE000A00001')?.listPosition, 1);
});

test('Stable passes: never complete stops at the cap and says so', async () => {
  let n = 0;
  const lying = async (page: number, size: number) => ({ count: 7, items: SHORT.slice(page * size, page * size + size), n: n++ });
  const r = await collectPasses(lying, { pageSize: 3 });
  assert.equal(r.passes, 5);
  assert.ok(r.items.length < r.reportedTotal);
});

test('carry forward: only rows missing from a short run, flagged, never carried twice', () => {
  const prev = [v('stable_money', { isin: 'INE000A00001', platformBondId: 'INE000A00001' }), v('stable_money', { isin: 'INE000B00002', platformBondId: 'INE000B00002' }),
    v('stable_money', { isin: 'INE000C00003', platformBondId: 'INE000C00003', flags: ['carried'] })];
  const cur = [v('stable_money', { isin: 'INE000A00001', platformBondId: 'INE000A00001' })];
  const carried = carryForward(cur as BondRow[], prev as BondRow[]);
  assert.deepEqual(carried.map((r) => [r.platformBondId, r.flags]), [['INE000B00002', ['carried']]]);
  assert.deepEqual(carryForward(prev as BondRow[], prev as BondRow[]), []);
});

test('product names shown only when they add something to the issuer name', () => {
  assert.equal(distinctProductName('Kissht', 'Si Creva Capital Services Private Limited'), 'Kissht');
  assert.equal(distinctProductName('Marwadi Series A MLD', 'MARWADI SHARES AND FINANCE LIMITED'), 'Marwadi Series A MLD');
  assert.equal(distinctProductName('Marwadi Shares and Finance', 'MARWADI SHARES AND FINANCE LIMITED'), null);
  assert.equal(distinctProductName('IIFL Samasta', 'IIFL Samasta'), null);
  assert.equal(distinctProductName(null, 'X'), null);
});
