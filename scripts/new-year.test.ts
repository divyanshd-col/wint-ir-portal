import test from 'node:test';
import assert from 'node:assert/strict';
import { todayIST } from '../lib/ist';
import { inNewYear } from '../lib/new-year';

test('the greeting starts at midnight IST on 1 January 2027 and stops after the 31st', () => {
  const at = (iso: string) => inNewYear(todayIST(new Date(iso)));
  assert.equal(at('2026-12-31T18:29:59Z'), false); // 11:59:59 pm IST
  assert.equal(at('2026-12-31T18:30:00Z'), true); // midnight IST
  assert.equal(at('2027-01-31T18:29:59Z'), true);
  assert.equal(at('2027-01-31T18:30:00Z'), false);
});
