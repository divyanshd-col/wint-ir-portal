/** Wint vs market: comparison rules, and the Wint page parser, on synthetic fixtures. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareWithWint, competitorOnly, median, resultFor, TIE_BPS } from '../lib/bonds/compare';
import { buildWintRows, parseWintProducts, type WintProduct } from '../lib/bonds/sources/wint';
import type { BondView, Platform } from '../lib/bonds/types';
import { bestCombination } from '../lib/bonds/best';
import { tenureRows } from '../lib/bonds/entity';

const v = (platform: Platform, over: Partial<BondView> = {}): BondView => ({
  platform, platformBondId: over.isin ?? 'INE000A00001', isin: 'INE000A00001', issuer: 'Alpha', name: null, status: 'live',
  soldOutPct: null, xirrPct: 11, xirrMaxPct: null, yieldLabel: 'YTM', yieldNote: null, tenureMonths: 20, maturityDate: '2028-08-04',
  maturityEstimated: false, rating: 'A', minInvestment: 10000, instrumentType: 'Corporate bond', url: null, position: null, interestFrequency: null, principalRepayment: null, flags: [], extra: {},
  fetchedAt: '2026-12-04T03:31:00Z', isNew: false, stale: false, prevXirrPct: null, deltaXirrPct: null, deltaSoldOutPct: null, ...over,
});

test('gap sign and tie band: positive = competitor pays more (Wint losing); under 5 bps is a tie', () => {
  assert.equal(resultFor(70), 'losing');
  assert.equal(resultFor(-35), 'winning');
  assert.equal(resultFor(TIE_BPS - 1), 'tie');
  assert.equal(resultFor(-(TIE_BPS - 1)), 'tie');
  assert.equal(resultFor(TIE_BPS), 'losing');
});

test('same ISIN and tenure: gap per competitor, best competitor, worst-for-Wint overall result', () => {
  const [c] = compareWithWint([
    v('wint', { xirrPct: 10.75 }),
    v('stable_money', { xirrPct: 11.45, tenureMonths: 20.6 }),
    v('grip', { xirrPct: 10.5, tenureMonths: 19.4, yieldLabel: 'YTM (base)' }),
  ]);
  assert.equal(c.basis, 'base');
  assert.equal(c.competitors.stable_money.gapBps, 70);
  assert.equal(c.competitors.stable_money.result, 'losing');
  assert.equal(c.competitors.grip.gapBps, -25);
  assert.equal(c.competitors.grip.result, 'winning');
  assert.equal(c.competitors.groww.result, 'not_listed');
  assert.deepEqual(c.best, { platform: 'stable_money', ytm: 11.45, gapBps: 70 });
  assert.equal(c.result, 'losing');
  assert.equal(c.listedOn, 2);
});

test('a short Wint flexi is never gapped against a hold-to-maturity bond; it matches a similar-length auto-sell', () => {
  const [c] = compareWithWint([
    v('wint', { platformBondId: 'INE000A00001:flexi:90d', instrumentType: 'Flexi', xirrPct: 11, tenureMonths: 3 }),
    v('groww', { xirrPct: 9.1, tenureMonths: 33 }),
    v('stable_money', { xirrPct: 9.2, tenureMonths: 33 }),
    v('stable_money', { platformBondId: 'INE000A00001:autosell:x', instrumentType: 'Auto-sell', xirrPct: 10.5, tenureMonths: 3.5 }),
  ]);
  assert.equal(c.competitors.groww.result, 'different_tenure');
  assert.equal(c.competitors.groww.gapBps, null);
  assert.equal(c.competitors.stable_money.match?.instrumentType, 'Auto-sell');
  assert.equal(c.competitors.stable_money.gapBps, -50);
  assert.equal(c.result, 'winning');
  assert.equal(c.competitors.stable_money.offers.length, 2);
});

test('sold out or coming soon is not comparable; not listed (gone since last run) counts as not listed', () => {
  const [c] = compareWithWint([
    v('wint'),
    v('stable_money', { status: 'sold_out', xirrPct: 12 }),
    v('grip', { status: 'not_listed', xirrPct: 12 }),
  ]);
  assert.equal(c.competitors.stable_money.result, 'not_comparable');
  assert.equal(c.competitors.grip.result, 'not_listed');
  assert.equal(c.result, 'not_comparable');
  assert.equal(c.best, null);
});

test('only on Wint: every competitor not listed; stale competitor data marks the row stale', () => {
  assert.equal(compareWithWint([v('wint')])[0].result, 'not_listed');
  const [c] = compareWithWint([v('wint'), v('groww', { xirrPct: 11.02, stale: true })]);
  assert.equal(c.result, 'tie');
  assert.equal(c.stale, true);
});

test('extra YTM switches the basis to final (base + extra)', () => {
  const [c] = compareWithWint([v('wint', { xirrPct: 10.75 }), v('stable_money', { xirrPct: 11.45 })], new Map([['INE000A00001', 0.5]]));
  assert.equal(c.basis, 'final');
  assert.equal(c.wintYtm, 11.25);
  assert.equal(c.competitors.stable_money.gapBps, 20);
});

test('competitorOnly: live ISINs Wint does not list, most platforms first; IPOs left out', () => {
  const rows = competitorOnly([
    v('wint', { isin: 'INE000A00001' }),
    v('stable_money', { isin: 'INE000A00001' }),
    v('stable_money', { isin: 'INE000B00002', xirrPct: 12 }),
    v('grip', { isin: 'INE000C00003', xirrPct: 10 }),
    v('groww', { isin: 'INE000C00003', xirrPct: 10.4 }),
    v('groww', { isin: 'INE000D00004', status: 'sold_out' }),
    v('groww', { isin: 'INE000E00005', instrumentType: 'NCD IPO' }),
  ]);
  assert.deepEqual(rows.map((r) => r.isin), ['INE000C00003', 'INE000B00002']);
  assert.deepEqual(rows[0].platforms, ['groww', 'grip']);
  assert.equal(rows[0].best.platform, 'groww');
});

test('median', () => {
  assert.equal(median([]), null);
  assert.equal(median([30, -10, 70]), 30);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

const product = (over: Partial<WintProduct>): WintProduct => ({
  productId: 1, productName: 'Alpha Finance', entityDisplayName: 'Alpha', isin: 'INE000A00001', productType: 'BOND',
  status: 'CURRENT', isPublic: true, displayStatus: 'ENABLED_FOR_ALL', targetXirr: 11, reportedXirr: 11, ytmBoostPercentage: 0,
  maturityDate: '2028-08-04', isFlexiTenureEnabled: false, tenureNoOfDays: null, totalUnitsLeftInInventory: 50,
  percentSubscribed: '94.55', currentPrice: 10024.35, minUnitsForBuyTransaction: 1, bondRating: 'AA-', ...over,
});

test('Wint page: product objects come out of the streamed page data, nested ones ignored', () => {
  const payload = `0:[{"productId":7,"isin":"INE000A00001","basketCompositionList":[{"productId":99}]},{"productId":7,"isin":"dup"}]`;
  const html = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;
  const out = parseWintProducts(html);
  assert.equal(out.length, 1);
  assert.equal(out[0].productId, 7);
  assert.throws(() => parseWintProducts('<html></html>'), /layout changed/);
});

test('Wint rows: hold-to-maturity vs flexi exit, MLD type, only what a visitor can buy', () => {
  const { rows, warnings } = buildWintRows([
    product({}),
    product({ productId: 2, isin: 'INE000B00002', isFlexiTenureEnabled: true, tenureNoOfDays: 90, tenureDisplay: '90 days' }),
    product({ productId: 3, isin: 'INE000C00003', isFlexiTenureEnabled: true, tenureNoOfDays: null }), // flexi at max tenure = maturity
    product({ productId: 4, isin: 'INE000D00004', productType: 'MLD' }),
    product({ productId: 5, isin: 'INE000E00005', isPublic: false }),
    product({ productId: 6, isin: 'INE000F00006', status: 'MATURED' }),
    product({ productId: 7, isin: 'bad' }),
    product({ productId: 8, isin: 'INE000G00007', totalUnitsLeftInInventory: 0 }),
  ], '2026-12-04');
  assert.equal(rows.length, 5);
  const [std, flexi, max, mld, sold] = rows;
  assert.equal(std.platformBondId, 'INE000A00001');
  assert.equal(std.tenureMonths, 20);
  assert.equal(std.maturityEstimated, false);
  assert.equal(std.soldOutPct, 94.55);
  assert.equal(std.yieldLabel, 'YTM (base)');
  assert.equal(flexi.platformBondId, 'INE000B00002:flexi:90d');
  assert.equal(flexi.instrumentType, 'Flexi');
  assert.equal(flexi.tenureMonths, 3);
  assert.equal(flexi.maturityDate, '2027-03-04');
  assert.ok(flexi.yieldNote?.includes('not to maturity'));
  assert.equal(max.instrumentType, 'Corporate bond');
  assert.equal(mld.instrumentType, 'MLD');
  assert.equal(sold.status, 'sold_out');
  assert.equal(warnings.length, 1);
});

test('Wint MLDs: index-linked multipliers carry no yield; other MLD types are labelled for what their figure is', () => {
  const { rows } = buildWintRows([
    product({ productId: 1, isin: 'INE000M00001', productType: 'MLD', targetXirr: 0.1, mldDetails: { mldType: 'MULTIPLIER', underlyingIndex: 'Nifty 50', multiplierDisplayText: '1.2x' } }),
    product({ productId: 2, isin: 'INE000M00002', productType: 'MLD', targetXirr: 13.85, mldDetails: { mldType: 'MAX_YTM', underlyingIndex: 'Gold MCX' } }),
    product({ productId: 3, isin: 'INE000M00003', productType: 'MLD', targetXirr: 6.39, mldDetails: { mldType: 'MIN_RETURNS', underlyingIndex: 'Nifty 50' } }),
  ], '2026-12-04');
  assert.equal(rows[0].xirrPct, null);
  assert.equal(rows[0].yieldLabel, 'Index-linked');
  assert.ok(rows[0].yieldNote?.includes('Nifty 50 (1.2x)'));
  assert.equal(rows[1].xirrPct, 13.85);
  assert.equal(rows[1].yieldLabel, 'Max YTM (MLD)');
  assert.equal(rows[2].yieldLabel, 'Min return (MLD)');
});

/* ── Best combination: every scenario agreed with product ops (lib/bonds/best.ts) ──────────────── */

// o(platform, tenure months, YTM, extra fields)
const o = (platform: Platform, tenureMonths: number | null, xirrPct: number | null, over: Partial<BondView> = {}) =>
  v(platform, { platformBondId: `${platform}-${tenureMonths}-${xirrPct}-${over.status ?? 'live'}`, tenureMonths, xirrPct, ...over });
const pick = (...offers: BondView[]) => bestCombination(offers);
const show = (p: ReturnType<typeof bestCombination>) => (p ? `${p.offer.platform} ${p.offer.tenureMonths}M ${p.offer.xirrPct}% ${p.reason}` : null);

test('best combination: highest YTM, unless a shorter option pays less than 0.50% below it', () => {
  // S1 one offer
  assert.equal(show(pick(o('wint', 16, 10.5))), 'wint 16M 10.5% top');
  // S2 shorter and higher: it is the top
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 10.6, { instrumentType: 'Flexi' }))), 'wint 6M 10.6% top');
  // S3 same tenure: higher YTM
  assert.equal(show(pick(o('wint', 16, 10.2), o('stable_money', 16, 10.5))), 'stable_money 16M 10.5% top');
  // S4 equal YTM: shorter
  assert.equal(show(pick(o('stable_money', 16, 10.5), o('grip', 6, 10.5))), 'grip 6M 10.5% top');
  // S5 shorter, 20 bps below the top
  const s5 = pick(o('stable_money', 16, 10.5), o('wint', 6, 10.3, { instrumentType: 'Flexi' }))!;
  assert.equal(show(s5), 'wint 6M 10.3% shorter');
  assert.equal(s5.gapBps, 20);
  assert.equal(s5.top.platform, 'stable_money');
  // S6 exactly 50 bps below: the allowance is "less than 0.5", so the top wins
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 10.0))), 'wint 16M 10.5% top');
  // S7 60 bps below
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 9.9))), 'wint 16M 10.5% top');
  // S8 two shorter options qualify: highest YTM among them
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 10.3), o('wint', 3, 10.1))), 'wint 6M 10.3% shorter');
  // S9 two shorter options at the same YTM: the shorter one
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 10.3), o('grip', 3, 10.3))), 'grip 3M 10.3% shorter');
  // S10 no chaining: 6M is 70 bps below the top, even though it is 30 bps below 12M
  assert.equal(show(pick(o('wint', 24, 10.5), o('wint', 12, 10.1), o('wint', 6, 9.8))), 'wint 12M 10.1% shorter');
  // S11 within a month of each other = the same tenure (as in Who pays more), so higher YTM wins
  assert.equal(show(pick(o('wint', 16.0, 10.5), o('stable_money', 15.9, 10.4))), 'wint 16M 10.5% top');
  assert.equal(show(pick(o('wint', 16.0, 10.5), o('stable_money', 15.0, 10.4))), 'wint 16M 10.5% top'); // exactly 1 month
  // S12 a flexi that is also the highest YTM
  assert.equal(show(pick(o('wint', 16, 10.5), o('wint', 6, 10.6, { instrumentType: 'Flexi' }))), 'wint 6M 10.6% top');
  // S13 full tie: Wint first, then better rank
  assert.equal(show(pick(o('stable_money', 12, 10.5, { position: 1 }), o('wint', 12, 10.5, { position: 9 }))), 'wint 12M 10.5% top');
  assert.equal(show(pick(o('grip', 12, 10.5, { position: 7 }), o('stable_money', 12, 10.5, { position: 2 }))), 'stable_money 12M 10.5% top');
  // S14 sold-out, coming-soon and gone offers are ignored
  assert.equal(show(pick(o('grip', 16, 11, { status: 'sold_out' }), o('wint', 16, 10.5), o('wint', 6, 10.2), o('groww', 3, 12, { status: 'coming_soon' }), o('stable_money', 2, 12, { status: 'not_listed' }))), 'wint 6M 10.2% shorter');
  // S15 no YTM (index-linked MLD) or no tenure: skipped
  assert.equal(show(pick(o('wint', 16, null, { instrumentType: 'MLD' }), o('groww', null, 12), o('wint', 20, 9.5))), 'wint 20M 9.5% top');
  // S16 Grip is judged on its base rate, not the top-tier rate
  assert.equal(show(pick(o('grip', 16, 10.5, { xirrMaxPct: 11 }), o('wint', 16, 10.6))), 'wint 16M 10.6% top');
  // S17 nothing live
  assert.equal(pick(o('wint', 16, 10.5, { status: 'sold_out' })), null);
  assert.equal(pick(), null);
});

test('tenure rows: one row per displayed tenure across platforms, shortest first; gone offers dropped', () => {
  const rows = tenureRows({ offers: [
    o('wint', 16.0, 10.5), o('stable_money', 15.6, 10.4), o('wint', 5.9, 10, { instrumentType: 'Flexi' }),
    o('stable_money', 6.2, 10.1, { instrumentType: 'Auto-sell' }), o('grip', 16, 11, { status: 'not_listed' }), o('grip', 16, 10.9, { status: 'sold_out' }),
  ] });
  assert.deepEqual(rows.map((r) => [r.label, r.kinds.join('+'), r.offers.map((x) => x.platform).join('+')]), [
    ['6M', 'flexi+auto-sell', 'wint+stable_money'],
    ['16M', 'maturity', 'wint+stable_money+grip'],
  ]);
});
