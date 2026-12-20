import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { FIELD_LABEL, SHEET_COLUMNS, diffMonths, fileName, isLocked, lockedAtText, monthName, monthRange, paidNotRostered, priorMonths, pulledAtText, rangeLong, workbook, type PayRow } from '../lib/leave-payroll';

const row = (userId: number, name: string, o: Partial<PayRow> = {}): PayRow => ({
  userId, name, email: `${name.toLowerCase().replace(/\s/g, '.')}@x.com`, role: 'Agent L1', lop: 0, leaves: 0, extra: 0, holiday: 0, cashOuts: 0, fnf: 0, adjustments: 0,
  teamLast: null, orgLast: null, paidNotRostered: 0, daysWorked: 20, ...o,
});

test('a payroll month runs 25th to 24th and is named after the month it ends in', () => {
  assert.deepEqual(monthRange('2026-12'), { from: '2026-11-25', to: '2026-12-24' });
  assert.deepEqual(monthRange('2026-01'), { from: '2025-12-25', to: '2026-01-24' });
  assert.equal(monthName('2026-11'), 'Nov 2026');
  assert.equal(rangeLong('2026-11'), 'Sun, 25 Oct 2026 – Tue, 24 Nov 2026');
  assert.equal(lockedAtText('2026-10'), 'Sat, 24 Oct 2026 · 11:59 pm IST');
});

test('the month locks at 11:59 pm IST on the 24th, to the minute', () => {
  assert.equal(isLocked('2026-11', new Date('2026-11-24T18:28:00Z')), false); // 11:58 pm IST
  assert.equal(isLocked('2026-11', new Date('2026-11-24T18:29:00Z')), true);  // 11:59 pm IST
  assert.equal(isLocked('2026-11', new Date('2026-11-10T00:00:00Z')), false);
});

test('the month list goes back from the current month and stops at the floor', () => {
  assert.deepEqual(priorMonths('2026-12', '2026-09'), ['2026-11', '2026-10', '2026-09']);
  assert.deepEqual(priorMonths('2026-12', '2026-12'), []);
  assert.deepEqual(priorMonths('2027-01', '2026-10'), ['2026-12', '2026-11', '2026-10']);
  assert.equal(priorMonths('2026-12', '2020-01').length, 11);
});

test('pulls are written in IST the way the prototype writes them', () => {
  assert.equal(pulledAtText('2026-10-23T12:40:00Z'), 'Fri, 23 Oct 2026 · 6:10 pm IST');
  assert.equal(pulledAtText('2026-09-25T04:32:00Z'), 'Fri, 25 Sep 2026 · 10:02 am IST');
  assert.equal(pulledAtText('2026-10-24T18:30:00Z'), 'Sun, 25 Oct 2026 · 12:00 am IST');
  assert.equal(fileName('2026-11'), 'CX-payroll-Nov-2026.xlsx');
});

test('days between the two last days are paid, not rostered, and only those inside the month', () => {
  assert.equal(paidNotRostered('2026-09-30', '2026-10-07', '2026-09-25', '2026-10-24'), 7);
  assert.equal(paidNotRostered('2026-09-30', '2026-09-30', '2026-09-25', '2026-10-24'), 0);
  assert.equal(paidNotRostered(null, '2026-10-07', '2026-09-25', '2026-10-24'), 0);
  assert.equal(paidNotRostered('2026-09-30', '2026-11-10', '2026-09-25', '2026-10-24'), 24); // 1 Oct to 24 Oct
  assert.equal(paidNotRostered('2026-09-20', '2026-09-27', '2026-09-25', '2026-10-24'), 3); // 25, 26, 27 Sep
});

test('a change to a frozen month becomes a reversal item, once', () => {
  const was = [row(1, 'Riya Sharma', { leaves: 3.5, holiday: 1 }), row(2, 'Aman Verma', { lop: 1 })];
  const now = [row(1, 'Riya Sharma', { leaves: 2.5, holiday: 1 }), row(2, 'Aman Verma', { lop: 1 }), row(3, 'Karan Mehta', { extra: 1 })];
  const d = diffMonths('2026-10', was, now);
  assert.deepEqual(d.map(x => [x.name, x.field, x.was, x.now, x.change]), [['Karan Mehta', 'extra', 0, 1, 1], ['Riya Sharma', 'leaves', 3.5, 2.5, -1]]);
  // a later file already carried Riya's change: only what is new since is carried again
  assert.equal(diffMonths('2026-10', was, now, d).length, 0);
  const later = [row(1, 'Riya Sharma', { leaves: 2, holiday: 1 }), row(2, 'Aman Verma', { lop: 1 }), row(3, 'Karan Mehta', { extra: 1 })];
  assert.deepEqual(diffMonths('2026-10', was, later, d).map(x => [x.field, x.change]), [['leaves', -0.5]]);
  // another month's carried items don't count
  assert.equal(diffMonths('2026-09', was, now, d).length, 2);
  // nothing changed, nothing to carry
  assert.deepEqual(diffMonths('2026-10', was, was), []);
});

test('someone who left the file is a negative reversal', () => {
  const d = diffMonths('2026-10', [row(1, 'Riya Sharma', { cashOuts: 1 })], []);
  assert.deepEqual(d.map(x => [x.field, x.was, x.now, x.change]), [['cashOuts', 1, 0, -1]]);
});

test('the workbook has one row per person, the reversal sheet and the about sheet', () => {
  const item = { key: '2026-11', label: 'Nov 2026', range: rangeLong('2026-11'), state: 'locked' as const, lockedAt: '2026-11-24T18:29:00.000Z', lockedAtText: lockedAtText('2026-11'), pulled: false, missed: true };
  const rows = [row(1, 'Riya Sharma', { leaves: 3.5, holiday: 1, cashOuts: 1, adjustments: -0.5 }), row(2, 'Pranav K', { fnf: 3.25, teamLast: '2026-09-30', orgLast: '2026-10-07', paidNotRostered: 7, daysWorked: null })];
  const rev = diffMonths('2026-10', [row(1, 'Riya Sharma', { leaves: 3.5 })], [row(1, 'Riya Sharma', { leaves: 2.5 })]);
  const wb = XLSX.read(workbook('2026-11', item, rows, rev, '2026-11-25T09:35:00.000Z', 'Test Admin'), { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['Payroll Nov 2026', 'Reversal items', 'About this file']);
  const sheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Payroll Nov 2026']);
  assert.equal(sheet.length, 2);
  assert.deepEqual(Object.keys(sheet[0]), SHEET_COLUMNS);
  assert.equal(sheet[0]['Leaves taken'], 3.5); assert.equal(sheet[0]['Balance adjustments'], -0.5); assert.equal(sheet[0]['Cash-outs'], 1);
  assert.equal(sheet[1]['Paid in FnF'], 3.25); assert.equal(sheet[1]['Team last day'], 'Wed, 30 Sep 2026'); assert.equal(sheet[1]['Paid, not rostered (days)'], 7);
  const rv = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Reversal items']);
  assert.deepEqual(rv.map(r => [r['Earlier month'], r['Person'], r['Item'], r['Was'], r['Now'], r['Change']]), [['Oct 2026', 'Riya Sharma', FIELD_LABEL.leaves, 3.5, 2.5, -1]]);
  const about = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['About this file'], { header: 1 });
  assert.ok(about.some(r => r[0] === 'Status' && String(r[1]).startsWith('Locked on Tue, 24 Nov 2026 · 11:59 pm IST')));
  assert.ok(about.some(r => r[0] === 'Pulled by' && r[1] === 'Test Admin'));
});
