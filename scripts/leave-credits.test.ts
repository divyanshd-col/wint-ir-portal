import test from 'node:test';
import assert from 'node:assert/strict';
import { holidayAmount, isPayrollLocked, monthLabel, monthlyAmount, payrollLockAt, payrollMonthOf, planConversion } from '../lib/leave-credits';

test('monthly credit is the yearly count over 12, in quarter days', () => {
  assert.equal(monthlyAmount(30), 2.5);
  assert.equal(monthlyAmount(33), 2.75);
  assert.equal(monthlyAmount(36), 3);
  assert.equal(monthlyAmount(32), 2.75); // 2.666… rounds to the nearest quarter
});

test('holiday credit is 1 less whatever part of the day is leave', () => {
  assert.equal(holidayAmount(0), 1);
  assert.equal(holidayAmount(0.5), 0.5);
  assert.equal(holidayAmount(0.75), 0.25);
  assert.equal(holidayAmount(1), 0);
  assert.equal(holidayAmount(1.25), 0); // never negative
});

test('payroll month: 25th to 24th, named after the month it ends in', () => {
  assert.equal(payrollMonthOf('2026-12-24'), '2026-12');
  assert.equal(payrollMonthOf('2026-12-25'), '2027-01');
  assert.equal(payrollMonthOf('2026-11-25'), '2026-12');
  assert.equal(payrollMonthOf('2027-01-01'), '2027-01');
  assert.equal(payrollMonthOf('2026-01-24'), '2026-01');
});

test('a payroll month locks at 11:59 pm IST on the 24th', () => {
  assert.equal(payrollLockAt('2026-12').toISOString(), '2026-12-24T18:29:00.000Z');
  const before = new Date('2026-12-24T18:28:59Z'), after = new Date('2026-12-24T18:29:00Z');
  assert.equal(isPayrollLocked('2026-12-10', before), false);
  assert.equal(isPayrollLocked('2026-12-10', after), true);
  assert.equal(isPayrollLocked('2026-12-25', after), false); // that day is in January's payroll
  assert.equal(isPayrollLocked('2026-09-10', new Date('2026-12-08T00:00:00Z')), true);
});

test('month label', () => { assert.equal(monthLabel('2026-12'), 'December 2026'); assert.equal(monthLabel('2027-01'), 'January 2027'); });

test('LOP converts earliest date first, as far as the room allows', () => {
  const lines = [
    { leave_id: 'LV-2', day: '2026-12-20', charge: 1, live: true, locked: false },
    { leave_id: 'LV-1', day: '2026-12-10', charge: 1, live: true, locked: false },
    { leave_id: 'LV-3', day: '2026-12-15', charge: 0.5, live: false, locked: false },
  ];
  assert.deepEqual(planConversion(lines, 2.75), [
    { leave_id: 'LV-1', day: '2026-12-10', amount: 1, live: true },
    { leave_id: 'LV-3', day: '2026-12-15', amount: 0.5, live: false },
    { leave_id: 'LV-2', day: '2026-12-20', amount: 1, live: true },
  ]);
  assert.deepEqual(planConversion(lines, 1.5).map(c => [c.leave_id, c.amount]), [['LV-1', 1], ['LV-3', 0.5]]);
  assert.deepEqual(planConversion(lines, 1.25).map(c => [c.leave_id, c.amount]), [['LV-1', 1], ['LV-3', 0.25]]);
});

test('LOP in a locked payroll month never converts, and no room means nothing converts', () => {
  const lines = [{ leave_id: 'LV-1', day: '2026-09-10', charge: 1, live: true, locked: true }, { leave_id: 'LV-2', day: '2026-12-10', charge: 1, live: true, locked: false }];
  assert.deepEqual(planConversion(lines, 5).map(c => c.leave_id), ['LV-2']);
  assert.deepEqual(planConversion(lines, 0), []);
  assert.deepEqual(planConversion(lines, -1), []);
  assert.deepEqual(planConversion(lines, 0.1), []); // less than a quarter day of room
  assert.deepEqual(planConversion([], 3), []);
});
