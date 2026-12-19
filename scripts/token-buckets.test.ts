/** Token usage trend: India-time buckets with no gaps. Run: npx tsx --test scripts/token-buckets.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketRange, istBucket } from '../lib/tokens/buckets';

test('buckets are India time, not UTC', () => {
  const lateUtc = Date.parse('2026-12-18T20:00:00Z'); // 01:30 on the 19th in India
  assert.equal(istBucket(lateUtc, false), '2026-12-19');
  assert.equal(istBucket(lateUtc, true), '2026-12-19 01:00');
});

test('quiet days and hours are kept, across month and year ends', () => {
  assert.deepEqual(bucketRange('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(bucketRange('2026-12-18 22:00', '2026-12-19 01:00'), ['2026-12-18 22:00', '2026-12-18 23:00', '2026-12-19 00:00', '2026-12-19 01:00']);
  assert.deepEqual(bucketRange('2026-12-02', '2026-12-01'), []);
});
