/** Bond Tracker filters and column layouts. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeFilterCount, applyFilters, DEFAULT_FILTERS, offerType, ratingBand, sanitizeFilters, type FilterState } from '../lib/bonds/filters';
import { moveColumn, resolveColumns, sanitizePrefs, sortRows } from '../lib/bonds/columnState';
import { soldText, tenureText } from '../lib/bonds/format';
import type { BondView, Platform } from '../lib/bonds/types';

const v = (platform: Platform, over: Partial<BondView> = {}): BondView => ({
  platform, platformBondId: over.isin ?? 'INE000A00001', isin: 'INE000A00001', issuer: 'Alpha Finance', name: null, status: 'live',
  soldOutPct: null, xirrPct: 11, xirrMaxPct: null, yieldLabel: 'YTM', yieldNote: null, tenureMonths: 20, maturityDate: '2028-08-04',
  maturityEstimated: false, rating: 'A', minInvestment: 10000, instrumentType: 'Corporate bond', url: null, position: 5,
  interestFrequency: 'Monthly', principalRepayment: null, flags: [], extra: {},
  fetchedAt: '2026-12-06T03:31:00Z', isNew: false, stale: false, prevXirrPct: null, deltaXirrPct: null, deltaSoldOutPct: null, ...over,
});
const f = (over: Partial<FilterState>): FilterState => ({ ...DEFAULT_FILTERS, ...over });

test('rating bands: by letter grade, outlook and agency ignored', () => {
  assert.equal(ratingBand('AA+ (Stable)'), 'AA');
  assert.equal(ratingBand('AA-'), 'AA');
  assert.equal(ratingBand('ICRA BBB-'), 'BBB');
  assert.equal(ratingBand('CARE A'), 'A');
  assert.equal(ratingBand('IND AAA'), 'AAA');
  assert.equal(ratingBand('BB+'), 'BB & below');
  assert.equal(ratingBand('D'), 'BB & below');
  assert.equal(ratingBand(null), 'Unrated');
  assert.equal(ratingBand('Not rated'), 'Unrated');
});

test('offer types', () => {
  assert.equal(offerType({ instrumentType: 'Flexi' }), 'Flexi');
  assert.equal(offerType({ instrumentType: 'NCD' }), 'To maturity');
  assert.equal(offerType({ instrumentType: 'Corporate bond' }), 'To maturity');
});

test('defaults keep live bonds only; every filter narrows on its own', () => {
  const rows = [
    v('wint'),
    v('stable_money', { isin: 'INE000B00002', rating: 'AA+ (Stable)', xirrPct: 9, tenureMonths: 6, position: 40, interestFrequency: null }),
    v('grip', { isin: 'INE000C00003', status: 'sold_out' }),
    v('groww', { isin: 'INE000D00004', instrumentType: 'Flexi', issuer: 'Beta Capital', xirrPct: 12.5 }),
  ];
  const ids = (xs: BondView[]) => xs.map((x) => x.isin);
  assert.deepEqual(ids(applyFilters(rows, DEFAULT_FILTERS)), ['INE000A00001', 'INE000B00002', 'INE000D00004']);
  assert.deepEqual(ids(applyFilters(rows, f({ statuses: [] }))).length, 4);
  assert.deepEqual(ids(applyFilters(rows, f({ platforms: ['stable_money'] }))), ['INE000B00002']);
  assert.deepEqual(ids(applyFilters(rows, f({ ratings: ['AA'] }))), ['INE000B00002']);
  assert.deepEqual(ids(applyFilters(rows, f({ ytmMin: 10, ytmMax: 12 }))), ['INE000A00001']);
  assert.deepEqual(ids(applyFilters(rows, f({ tenureMax: 12 }))), ['INE000B00002']);
  assert.deepEqual(ids(applyFilters(rows, f({ interest: ['Unknown'] }))), ['INE000B00002']);
  assert.deepEqual(ids(applyFilters(rows, f({ types: ['Flexi'] }))), ['INE000D00004']);
  assert.deepEqual(ids(applyFilters(rows, f({ positionMax: 10 }))), ['INE000A00001', 'INE000D00004']);
  assert.deepEqual(ids(applyFilters(rows, f({ search: 'beta' }))), ['INE000D00004']);
  assert.deepEqual(ids(applyFilters(rows, f({ search: 'ine000b' }))), ['INE000B00002']);
  assert.deepEqual(ids(applyFilters(rows, f({ ratings: ['A'], platforms: ['wint', 'grip'], statuses: [] }))), ['INE000A00001', 'INE000C00003']);
});

test('comparison tabs: status filter skipped, Wint rows kept whatever platforms are picked', () => {
  const rows = [v('wint'), v('grip', { status: 'sold_out' }), v('groww')];
  assert.deepEqual(applyFilters(rows, f({ platforms: ['grip'] }), { ignoreStatus: true, keepWint: true }).map((x) => x.platform), ['wint', 'grip']);
});

test('active filter count and sanitising stored filters', () => {
  assert.equal(activeFilterCount(DEFAULT_FILTERS), 0);
  assert.equal(activeFilterCount(f({ ratings: ['AA'], ytmMin: 10, search: ' x ' })), 3);
  assert.equal(activeFilterCount(f({ statuses: [] })), 1);
  assert.deepEqual(sanitizeFilters(null), DEFAULT_FILTERS);
  assert.deepEqual(sanitizeFilters('junk'), DEFAULT_FILTERS);
  const s = sanitizeFilters({ platforms: ['groww', 'nope'], ratings: ['AA', 'Z'], ytmMin: '9', tenureMax: 12, statuses: [], search: 5 });
  assert.deepEqual(s.platforms, ['groww']);
  assert.deepEqual(s.ratings, ['AA']);
  assert.equal(s.ytmMin, null);
  assert.equal(s.tenureMax, 12);
  assert.deepEqual(s.statuses, []);
  assert.equal(s.search, '');
});

const defs = [{ id: 'a' }, { id: 'b' }, { id: 'c', defaultHidden: true }, { id: 'd' }];

test('columns: defaults; saved order and hidden columns; new and removed columns handled', () => {
  const d = resolveColumns(defs, null);
  assert.deepEqual(d.visible.map((x) => x.id), ['a', 'b', 'd']);
  const saved = resolveColumns(defs, { order: ['d', 'a', 'c', 'b'], hidden: ['a'], sort: null });
  assert.deepEqual(saved.ordered.map((x) => x.id), ['d', 'a', 'c', 'b']);
  assert.deepEqual(saved.visible.map((x) => x.id), ['d', 'c', 'b']);
  // 'b' added after the layout was saved, 'gone' removed since
  const merged = resolveColumns(defs, { order: ['gone', 'd', 'a', 'c'], hidden: ['gone'], sort: null });
  assert.deepEqual(merged.ordered.map((x) => x.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual([...merged.hidden], []);
  // a new default-hidden column stays hidden
  const withNewHidden = resolveColumns([...defs, { id: 'e', defaultHidden: true }], { order: ['a', 'b', 'c', 'd'], hidden: [], sort: null });
  assert.deepEqual(withNewHidden.visible.map((x) => x.id), ['a', 'b', 'c', 'd']);
});

test('moving columns, stored layouts sanitised, sorting puts empty values last', () => {
  assert.deepEqual(moveColumn(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(moveColumn(['a', 'b', 'c'], 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(moveColumn(['a', 'b', 'c'], 'x', 1), ['a', 'b', 'c']);
  assert.equal(sanitizePrefs('junk'), null);
  assert.deepEqual(sanitizePrefs({ order: ['a', 3], hidden: 'x', sort: { id: 'a', dir: 2 } }), { order: ['a'], hidden: [], sort: null });
  assert.deepEqual(sanitizePrefs({ order: [], hidden: [], sort: { id: 'ytm', dir: -1 } })?.sort, { id: 'ytm', dir: -1 });
  const rows = [{ v: 2 }, { v: null }, { v: 10 }, { v: 1 }];
  assert.deepEqual(sortRows(rows, (r) => r.v, -1).map((r) => r.v), [10, 2, 1, null]);
  assert.deepEqual(sortRows(rows, (r) => r.v, 1).map((r) => r.v), [1, 2, 10, null]);
});

test('sold percent never rounds up to 100% while units are left', () => {
  assert.equal(soldText(99.89), '99.8%');
  assert.equal(soldText(99.96), '99.9%');
  assert.equal(soldText(99), '99.0%');
  assert.equal(soldText(98.6), '99%');
  assert.equal(soldText(100), '100%');
  assert.equal(soldText(42.2), '42%');
  assert.equal(soldText(null), '—');
});

test('tenure: months up to 24, years and months above, days at a month or less, nearest month', () => {
  const cases: [number | null, string][] = [
    [0.03, '1 day'], [0.9, '27 days'], [1.0, '30 days'], [1.4, '43 days'], [1.5, '2M'], [2.96, '3M'], [5.9, '6M'], [12, '12M'],
    [24.4, '24M'], [24.5, '2Y 1M'], [36, '3Y'], [46.8, '3Y 11M'], [112.7, '9Y 5M'], [null, '—'],
  ];
  for (const [m, want] of cases) assert.equal(tenureText(m), want, `${m} months`);
});
