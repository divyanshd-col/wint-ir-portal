import test from 'node:test';
import assert from 'node:assert/strict';
import { isIso, partMonthCredit, validateLastDays } from '../lib/leave-people-rules';

test('part-month credit: the monthly credit × days left ÷ days in the month, rounded up to a whole day', () => {
  // the prototype's own example: 2.75 a month, joining 26 Oct (6 of 31 days left) → 0.53 → 1
  assert.deepEqual(partMonthCredit('2026-10-26', 2.75), { left: 6, days: 31, raw: 0.53, credit: 1, full: false });
  assert.equal(partMonthCredit('2026-12-10', 2.5).credit, 2);   // 22 of 31 days → 1.77 → 2
  assert.equal(partMonthCredit('2026-12-17', 2.5).left, 15);
  assert.equal(partMonthCredit('2026-12-17', 2.5).credit, 2);   // 1.21 → 2
  assert.equal(partMonthCredit('2026-12-31', 2.5).credit, 1);   // the last day: 0.08 → 1
  assert.equal(partMonthCredit('2027-02-15', 2.5).days, 28);    // February
  assert.equal(partMonthCredit('2028-02-15', 2.5).days, 29);    // a leap year
});

test('joining on the 1st is the ordinary monthly credit, not rounded up', () => {
  const p = partMonthCredit('2026-12-01', 2.5);
  assert.equal(p.full, true);
  assert.equal(p.credit, 2.5);
  assert.equal(partMonthCredit('2026-12-01', 2.75).credit, 2.75);
});

test('an exact whole number is not rounded up a day further', () => {
  // 2 × 31 ÷ 31 would be exact; 3 × 10 ÷ 30 = 1 exactly
  assert.equal(partMonthCredit('2026-04-21', 3).credit, 1);
});

test('last days: a real date, not in the past, the org day the same or later', () => {
  assert.equal(validateLastDays('2026-12-20', '2026-12-31', '2026-12-17'), null);
  assert.equal(validateLastDays('2026-12-17', '2026-12-17', '2026-12-17'), null); // today is allowed
  assert.match(validateLastDays('2026-12-16', '2026-12-31', '2026-12-17')!, /past/);
  assert.match(validateLastDays('2026-12-20', '2026-12-19', '2026-12-17')!, /same as the last day in the team/);
  assert.match(validateLastDays('', '2026-12-19', '2026-12-17')!, /Pick the last day in the team/);
  assert.match(validateLastDays('2026-12-20', 'x', '2026-12-17')!, /Pick the last day in the org/);
  assert.match(validateLastDays('2026-12-20', '2029-12-31', '2026-12-17')!, /too far/);
});

test('dates must be real calendar dates', () => {
  assert.equal(isIso('2026-12-17'), true);
  assert.equal(isIso('2026-02-30'), false);
  assert.equal(isIso('2026-13-01'), false);
  assert.equal(isIso('17-12-2026'), false);
  assert.equal(isIso(20261217), false);
  assert.equal(isIso(null), false);
});
