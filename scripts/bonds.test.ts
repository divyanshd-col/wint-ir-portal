/** Bond Tracker: parsers and rules, on synthetic fixtures shaped like each platform's data (no real listings committed). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYmd, addYmd, monthsBetween, addMonths } from '../lib/bonds/tenure';
import { parseStableItems, stableStatus } from '../lib/bonds/sources/stablebonds';
import { parseGrowwList, parseGrowwIpos, growwIssuer } from '../lib/bonds/sources/groww';
import { buildGripRows, parseGripDeals, parseGripExplore, gripUrl, orderCategoryPages, type GripDeal } from '../lib/bonds/sources/grip';
import { deriveViews, sanityFlags, toCsv, parseDisabled, isStale, settle } from '../lib/bonds/derive';
import { BlockedError, classifyStatus } from '../lib/bonds/http';
import { extractNextData } from '../lib/bonds/next-data';
import type { BondRow } from '../lib/bonds/types';

const RUN = '2026-12-03';

test('tenure: parses Stable "xY yM zD" text', () => {
  assert.deepEqual(parseYmd('2Y 5M 20D'), { y: 2, m: 5, d: 20 });
  assert.deepEqual(parseYmd('1Y 11M'), { y: 1, m: 11, d: 0 });
  assert.deepEqual(parseYmd('3M 15D'), { y: 0, m: 3, d: 15 });
  assert.equal(parseYmd(''), null);
  assert.equal(parseYmd(undefined), null);
});

test('tenure: calendar add clamps month ends, months use the average month', () => {
  assert.equal(addYmd('2026-01-31', { y: 0, m: 1, d: 0 }), '2026-02-28');
  assert.equal(addYmd('2026-12-03', { y: 2, m: 5, d: 20 }), '2029-05-23');
  assert.equal(addMonths('2026-12-03', 33), '2029-09-03');
  assert.equal(monthsBetween('2026-12-03', '2027-12-03'), 12);
  assert.ok(monthsBetween('2026-12-03', '2026-11-03') < 0);
});

test('Stable: status follows their own "can buy" rule', () => {
  assert.equal(stableStatus('LIVE', 79), 'live');
  assert.equal(stableStatus('LIVE', 100), 'sold_out');
  assert.equal(stableStatus('SOLD_OUT', 100), 'sold_out');
  assert.equal(stableStatus('COMING_SOON', 0), 'coming_soon');
  assert.equal(stableStatus('SOMETHING_NEW', 0), null);
});

test('Stable: auto-sell offers are separate rows; bad ISINs and unknown statuses are skipped with a warning', () => {
  const { rows, warnings } = parseStableItems([
    { isin: 'INE000A00001', displayTitle: 'Alpha Finance', slug: 'alpha-finance-ltd', ytm: 11.3, tenure: '2Y 4M 18D', investabilityStatus: 'LIVE', soldOutPercentage: 40, minimumInvestment: 10100, autoSellTenureId: '' },
    { isin: 'INE000A00001', displayTitle: 'Alpha Finance', slug: 'alpha-finance-ltd', ytm: 11.25, tenure: '1Y 11M', investabilityStatus: 'LIVE', soldOutPercentage: 40, autoSellTenureId: 'abc-123' },
    { isin: 'INE000A00001', displayTitle: 'Alpha Finance', ytm: 11.3, tenure: '2Y', investabilityStatus: 'LIVE', autoSellTenureId: '' }, // duplicate
    { isin: 'BAD', displayTitle: 'Broken', ytm: 10, tenure: '1Y', investabilityStatus: 'LIVE' },
    { isin: 'INE000B00002', displayTitle: 'Beta', ytm: 10, tenure: '1Y', investabilityStatus: 'PAUSED' },
  ], RUN);
  assert.equal(rows.length, 2);
  const [std, auto] = rows;
  assert.equal(std.platformBondId, 'INE000A00001');
  assert.equal(std.instrumentType, 'Corporate bond');
  assert.equal(std.maturityDate, '2029-04-21');
  assert.equal(std.url, 'https://stablebonds.in/bonds/alpha-finance-ltd/INE000A00001');
  assert.equal(auto.platformBondId, 'INE000A00001:autosell:abc-123');
  assert.equal(auto.instrumentType, 'Auto-sell');
  assert.ok(auto.yieldNote?.includes('auto-sell'));
  assert.equal(warnings.length, 2);
});

test('Groww: list rows, issuer without the maturity suffix, warning when the page is not the whole list', () => {
  const props = { bonds: [
    { isin: 'INE000C00003', name: "Gamma Fincorp Ltd. Sep '29", tenure: 33, yieldPercentage: 9.1, rating: 'AA', minInvestmentAmount: 1000.68 },
    { isin: 'nope', name: 'No ISIN' },
  ], totalCount: 30, hasNext: true };
  const { rows, warnings } = parseGrowwList(props, RUN);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].issuer, 'Gamma Fincorp Ltd.');
  assert.equal(rows[0].xirrPct, 9.1);
  assert.equal(rows[0].maturityDate, '2029-09-03');
  assert.equal(rows[0].maturityEstimated, true);
  assert.equal(rows[0].url, 'https://groww.in/bonds/corporate-bonds/INE000C00003');
  assert.equal(warnings.length, 2);
  assert.equal(growwIssuer('Plain Name'), 'Plain Name');
  assert.throws(() => parseGrowwList({}, RUN), /layout changed/);
});

test('Groww: NCD IPO series appear only while bidding is open, labelled as coupons', () => {
  const now = new Date('2026-12-03T06:00:00Z');
  const props = { openData: { dataList: [
    { bondName: 'Delta Ltd', searchId: 'delta-ncd', creditRating: 'AA', biddingStartTimestamp: now.getTime() - 1e6, biddingEndTimestamp: now.getTime() + 1e6,
      listingDate: '2026-12-18', faceValueInPaisa: 100000, minQty: 10,
      seriesList: [{ series: '5', interest: 10.47, interestPayoutType: 'ANNUALLY', tenureInMonths: 60 }, { series: '1', interest: 9.25, interestPayoutType: 'MONTHLY', tenureInMonths: 30 }] },
    { bondName: 'Closed Ltd', searchId: 'closed', biddingStartTimestamp: 1, biddingEndTimestamp: 2, seriesList: [{ series: '1', interest: 9, tenureInMonths: 12 }] },
  ] } };
  const rows = parseGrowwIpos(props, now, RUN);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].yieldLabel, 'Coupon (NCD IPO)');
  assert.equal(rows[0].minInvestment, 10000);
  assert.equal(rows[0].maturityDate, '2031-12-18');
  assert.equal(rows[0].isin, null);
});

test('Grip: base rate is the headline, top tier kept; bonds without public pricing use the advertised rate and remembered ISIN', () => {
  const explore = parseGripExplore({ bonds: [
    { assetID: 1, name: 'RCBX261001', partnerName: 'Orange Retail Finance', category: 'bonds', irr: 13.8, maturityDate: '2029-03-29', rating: 'BBB-', productSubcategory: 'Corporate Bonds' },
    { assetID: 2, name: 'RCBY250701', partnerName: 'Mangal Credit', category: 'ncd', irr: 12, maturityDate: '2027-10-03', productSubcategory: 'Corporate Bonds' },
    { assetID: 3, name: 'GSEC31', partnerName: 'GOI Loan', category: 'bonds', irr: 6.25, maturityDate: '2031-02-16', productSubcategory: 'G-SEC' },
  ] });
  const deals = new Map<number, GripDeal>(parseGripDeals({ dealTabs: [{ deals: [
    { assetID: 1, financeProductType: 'Bonds', isinNumber: 'INE786X07BN6', irr: 13.8, isTieredPricing: true, basePricing: { ytm: 13.25 }, slabPricing: { ytm: 13.8 } },
    { assetID: 3, financeProductType: 'Bonds', isinNumber: 'IN0020250141', irr: 6.25, isTieredPricing: false, basePricing: { ytm: 6.25 } },
    { assetID: 9, financeProductType: 'Mutual Funds', isinNumber: 'INF000000000' },
  ] }] }).map((d) => [d.assetID, d]));
  const rows = buildGripRows(explore, deals, new Map([['2', 'INE000D00004']]), RUN);
  const [a, b, c] = rows;
  assert.equal(a.isin, 'INE786X07BN6');
  assert.equal(a.xirrPct, 13.25);
  assert.equal(a.xirrMaxPct, 13.8);
  assert.equal(a.yieldLabel, 'YTM (base)');
  assert.equal(a.maturityEstimated, false);
  assert.equal(b.isin, 'INE000D00004'); // from memory
  assert.equal(b.xirrPct, 12);
  assert.equal(b.yieldLabel, 'YTM (advertised)');
  assert.equal(b.instrumentType, 'NCD');
  assert.equal(c.instrumentType, 'G-Sec');
  assert.equal(c.xirrMaxPct, null);
  assert.equal(c.yieldLabel, 'YTM');
  assert.equal(gripUrl(explore[0]), 'https://www.gripinvest.in/assetdetails/orange-retail-finance/bonds/rcbx261001/1');
});

test('Grip: only bond category pages are read, busiest first', () => {
  const pages = orderCategoryPages([
    'https://www.gripinvest.in/mutual-funds', 'https://www.gripinvest.in/bonds/tax-free-bonds',
    'https://www.gripinvest.in/corporate-bonds', 'https://www.gripinvest.in/bonds', 'https://www.gripinvest.in/bonds',
  ]);
  assert.deepEqual(pages, ['/bonds', '/corporate-bonds', '/bonds/tax-free-bonds']);
});

const row = (over: Partial<BondRow>): BondRow => ({
  platform: 'stable_money', platformBondId: 'INE000A00001', isin: 'INE000A00001', issuer: 'Alpha', name: null, status: 'live',
  soldOutPct: 40, xirrPct: 11, xirrMaxPct: null, yieldLabel: 'YTM', yieldNote: null, tenureMonths: 20, maturityDate: '2028-08-03',
  maturityEstimated: true, rating: 'A', minInvestment: 10000, instrumentType: 'Corporate bond', url: null, position: null, interestFrequency: null, principalRepayment: null, flags: [], extra: {}, ...over,
});

test('sanity flags: out of range, non-positive tenure, big jump, missing ISIN; never drop the row', () => {
  assert.deepEqual(sanityFlags(row({})), []);
  assert.deepEqual(sanityFlags(row({ xirrPct: 25 })), ['ytm_out_of_range']);
  assert.deepEqual(sanityFlags(row({ xirrPct: null })), ['ytm_missing']);
  assert.deepEqual(sanityFlags(row({ tenureMonths: 0 })), ['tenure_not_positive']);
  assert.deepEqual(sanityFlags(row({ xirrPct: 13 }), { xirrPct: 11 }), ['ytm_jump']);
  assert.deepEqual(sanityFlags(row({ isin: null })), ['no_isin']);
  assert.deepEqual(sanityFlags(row({ isin: null, instrumentType: 'NCD IPO' })), []);
});

test('derive: new, not listed (with last values), yield and sold-out deltas, stale after 24h', () => {
  const prev = [row({}), row({ platformBondId: 'INE000Z00009', isin: 'INE000Z00009', issuer: 'Gone' })];
  const latest = [row({ xirrPct: 11.25, soldOutPct: 55 }), row({ platformBondId: 'INE000N00007', isin: 'INE000N00007', issuer: 'Fresh' })];
  const now = new Date('2026-12-03T13:00:00Z');
  const views = deriveViews(latest, '2026-12-03T12:31:00Z', prev, '2026-12-03T03:31:00Z', now);
  const by = (id: string) => views.find((v) => v.platformBondId === id)!;
  assert.equal(by('INE000A00001').deltaXirrPct, 0.25);
  assert.equal(by('INE000A00001').deltaSoldOutPct, 15);
  assert.equal(by('INE000A00001').isNew, false);
  assert.equal(by('INE000N00007').isNew, true);
  assert.equal(by('INE000Z00009').status, 'not_listed');
  assert.equal(by('INE000Z00009').fetchedAt, '2026-12-03T03:31:00Z');
  assert.equal(views.every((v) => !v.stale), true);
  // first ever run: nothing is "new"
  assert.equal(deriveViews(latest, '2026-12-03T12:31:00Z', null, null, now).some((v) => v.isNew), false);
  // stale: last success more than 24h ago
  assert.equal(deriveViews(latest, '2026-12-01T12:31:00Z', null, null, now)[0].stale, true);
  assert.equal(isStale(null, now), true);
});

test('http: 403 and 429 mean blocked (no retry), 5xx retries once, other 4xx fail', () => {
  assert.equal(classifyStatus(200), 'ok');
  assert.equal(classifyStatus(403), 'blocked');
  assert.equal(classifyStatus(429), 'blocked');
  assert.equal(classifyStatus(503), 'retry');
  assert.equal(classifyStatus(404), 'fail');
});

test('settle: blocked, error, empty and ok outcomes', () => {
  const blocked = settle('grip', { status: 'rejected', reason: new BlockedError('https://www.gripinvest.in/bonds', 403) });
  assert.equal(blocked.status, 'blocked');
  assert.equal(settle('grip', { status: 'rejected', reason: new Error('boom') }).status, 'error');
  assert.equal(settle('groww', { status: 'fulfilled', value: { platform: 'groww', rows: [], warnings: [], requests: 1 } }).status, 'empty');
  assert.equal(settle('groww', { status: 'fulfilled', value: { platform: 'groww', rows: [row({ platform: 'groww' })], warnings: [], requests: 1 } }).status, 'ok');
});

test('kill switch parsing and CSV escaping (quotes, commas, formula injection)', () => {
  assert.deepEqual([...parseDisabled(' Grip, stable_money ,')], ['grip', 'stable_money']);
  assert.equal(parseDisabled(undefined).size, 0);
  assert.equal(toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['=SUM(A1)', null], [1.5, true]]), 'a,b\r\n"x,y","say ""hi"""\r\n\'=SUM(A1),\r\n1.5,true');
});

test('next data: reads the embedded JSON and fails loudly when the layout changes', () => {
  assert.deepEqual(extractNextData('<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"x":1}}}</script>').props?.pageProps, { x: 1 });
  assert.throws(() => extractNextData('<html></html>'), /layout changed/);
});

test('sanity flags: an index-linked product without a yield is expected, not flagged', () => {
  assert.deepEqual(sanityFlags(row({ xirrPct: null, yieldLabel: 'Index-linked' })), []);
});
