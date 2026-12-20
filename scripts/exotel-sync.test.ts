import test from 'node:test';
import assert from 'node:assert/strict';
import { exotelDateFilter, fetchExotelCallsSince, parseExotelDate } from '../lib/exotel/sync';

const call = (Sid: string, DateCreated: string) => ({ Sid, DateCreated });
const pages: Record<string, unknown> = {
  '/p1': { Calls: [call('newest', '2026-12-15 15:00:00'), call('short', '2026-12-15 14:00:00')], Metadata: { NextPageUri: '/p2' } },
  // A long call: started before the newest stored one, listed only once it ended.
  '/p2': { Calls: [call('long', '2026-12-15 13:00:00')], Metadata: { NextPageUri: '/p3' } },
  '/p3': { Calls: [call('old', '2026-12-14 09:00:00')], Metadata: { NextPageUri: '/p4' } },
};
const fakeFetch = (async (url: string) => {
  const body = pages[new URL(url).pathname];
  return body ? new Response(JSON.stringify(body)) : new Response('boom', { status: 500 });
}) as typeof fetch;

test('Exotel dates are read as IST', () => {
  assert.equal(parseExotelDate('2026-12-15 14:00:00').toISOString(), '2026-12-15T08:30:00.000Z');
});

test('pages until the window ends and returns oldest first', async () => {
  const found = await fetchExotelCallsSince('https://x', '/p1', parseExotelDate('2026-12-15 09:00:00'), {}, fakeFetch);
  assert.deepEqual(found.map(f => f.call.Sid), ['long', 'short', 'newest']);
});

test('a failed page fails the whole read', async () => {
  await assert.rejects(
    fetchExotelCallsSince('https://x', '/nope', new Date(0), {}, fakeFetch),
    /Exotel API error \(500/,
  );
});

test('a backfill asks Exotel for its range in IST, at most 30 days', () => {
  const read = (q: string) => new URLSearchParams(q).get('DateCreated');
  const from = parseExotelDate('2026-11-13 17:45:00');
  const now = parseExotelDate('2026-12-16 22:00:00');
  assert.equal(read(exotelDateFilter(from, parseExotelDate('2026-11-16 00:00:00'), now)), 'gte:2026-11-13 17:45:00;lte:2026-11-16 00:00:00');
  assert.equal(read(exotelDateFilter(from, undefined, now)), 'gte:2026-11-13 17:45:00;lte:2026-12-13 17:45:00');
  assert.equal(read(exotelDateFilter(now, undefined, now)), 'gte:2026-12-16 22:00:00;lte:2026-12-16 22:00:00');
});
