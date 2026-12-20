import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreChange } from '../lib/score-change';

test('a changed score shows both values', () => {
  assert.deepEqual(scoreChange(84, 100), { old: 84, updated: 100 });
  assert.deepEqual(scoreChange('22', '33'), { old: 22, updated: 33 });
  assert.deepEqual(scoreChange(0, 50), { old: 0, updated: 50 });
});

test('an unchanged or unrecorded score has no updated value', () => {
  assert.deepEqual(scoreChange(75, 75.2), { old: 75, updated: null });
  assert.deepEqual(scoreChange(null, 90), { old: 90, updated: null });
  assert.deepEqual(scoreChange(null, null), { old: null, updated: null });
});
