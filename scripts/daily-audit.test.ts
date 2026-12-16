import test from 'node:test';
import assert from 'node:assert/strict';
import { diffKeys, guard, overallStatus, silentWorkingDays, type Check } from '../lib/system-health/audit';
import { EVENT_SPECS } from '../lib/system-health/audit-spec';

const check = (status: Check['status']): Check => ({ bucket: 'incoming', check: 'x', status, count: 0, sample_ids: [], reason: '' });

test('the worst check decides the day', () => {
  assert.equal(overallStatus([check('ok')]), 'Healthy');
  assert.equal(overallStatus([check('ok'), check('warning')]), 'Warning');
  assert.equal(overallStatus([check('warning'), check('broken')]), 'Broken');
});

test('weekends do not count as silence', () => {
  // 2026-12-12 is a Saturday.
  assert.equal(silentWorkingDays('2026-12-12', '2026-12-13', false), 0);
  assert.equal(silentWorkingDays('2026-12-11', '2026-12-13', false), 1);
  assert.equal(silentWorkingDays('2026-12-11', '2026-12-13', true), 0);
  assert.equal(silentWorkingDays('2026-12-11', '2026-12-15', true), 2);
});

test('new and missing payload fields are reported, optional ones are not', () => {
  assert.deepEqual(diffKeys('a b c?', ['a', 'z']), { added: ['z'], gone: ['b'] });
});

test('a check that cannot run is broken, not zero', async () => {
  const [result] = await guard('scoring', 'CX chats', async () => { throw new Error('out of memory'); });
  assert.equal(result.status, 'broken');
  assert.match(result.reason, /out of memory/);
});

test('each event is listed once', () => {
  const ids = EVENT_SPECS.map(s => `${s.table}/${s.source}/${s.event}`);
  assert.equal(new Set(ids).size, ids.length);
});
