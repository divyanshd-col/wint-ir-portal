/**
 * What QA can read and change: every team's numbers and reviewed work; queues and Reopen stay on their own topics.
 * Runs the real routes against a fake session, config and database. Run: npx tsx --test scripts/qa-access.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qaMayReopen } from '../lib/qa-scope';

const email = 'qa@example.test';
const session = { user: { email, name: 'Asha', role: 'quality', skills: ['quality:analytics:access'] } };
const config = { users: [], qaDispositionMap: [{ email, dispositions: ['Payments'] }] };
const stub = (id: string, exports: object) => { require.cache[require.resolve(id)] = { exports, loaded: true } as any; };
stub('next-auth', { getServerSession: async () => session });
stub('../auth', { authOptions: {} });
stub('../lib/config', { readConfig: async () => config });

const sqls: { sql: string; params: any[] }[] = [];
const run = async (sql: string, params: any[] = []) => {
  sqls.push({ sql, params });
  if (sql.includes("tags->>'disposition' AS d") || sql.includes('call_disposition AS d')) return { rows: [{ d: 'Payments' }, { d: 'KYC' }], rowCount: 2 };
  return { rows: [], rowCount: 0 };
};
(globalThis as any)._cx_db_pool = { query: run, connect: async () => ({ query: run, release() {} }), on() {} };

async function get(route: string, qs = '') {
  sqls.length = 0;
  const { NextRequest } = await import('next/server');
  const { GET } = await import(route);
  const res: Response = await GET(new NextRequest(`http://localhost/x?${qs}`), { params: Promise.resolve({}) });
  return { res, listed: sqls.filter(q => /COUNT\(/.test(q.sql)) };
}

for (const route of ['../app/api/cx/qa/chats-to-review/route', '../app/api/cx/qa/calls-to-review/route']) {
  test(`${route.split('/').at(-2)}: the queue is their topics, reviewed is every topic`, async () => {
    const queue = await get(route);
    assert.equal(queue.res.status, 200);
    assert.deepEqual(queue.listed[0].params.find(Array.isArray), ['Payments']);

    const reviewed = await get(route, 'reviewed=true');
    assert.equal(reviewed.res.status, 200);
    const topics = reviewed.listed[0].params.find(Array.isArray);
    assert.ok(!topics || topics.includes('KYC'), `still limited to ${topics}`);
  });
}

test('e-mail: the queue is their topics, reviewed is every topic', async () => {
  const limited = (q: { sql: string }) => /intent_l1, ''\)\)\) = ANY/.test(q.sql);
  const items = () => sqls.filter(q => q.sql.includes('flag_raiser_name'));
  await get('../app/api/email-evaluations/route', 'tab=pending');
  assert.equal(items().some(limited), true);
  await get('../app/api/email-evaluations/route', 'tab=reviewed');
  assert.equal(items().some(limited), false);
});

test('team screens open to QA with every team', async () => {
  const team = await get('../app/api/cx/tl/team-analytics/route');
  assert.equal(team.res.status, 200);
  assert.ok(Array.isArray((await team.res.json()).tls), 'team picker list');
  for (const route of ['../app/api/cx/tl/member-analytics/route', '../app/api/cx/admin/ir-performance/route']) {
    assert.notEqual((await get(route)).res.status, 403, route);
  }
});

test('reopen stays on their own topics and reviews', () => {
  const qa = { email, name: 'Asha', topics: ['Payments'] };
  assert.equal(qaMayReopen(qa, { disposition: 'Payments' }), true);
  assert.equal(qaMayReopen(qa, { disposition: 'KYC', reviewedBy: 'QA@example.test' }), true);
  assert.equal(qaMayReopen(qa, { disposition: 'KYC', reviewedBy: 'other@example.test', agentQaName: 'Asha' }), false);
  assert.equal(qaMayReopen({ ...qa, topics: [] }, { disposition: 'KYC', agentQaName: 'asha' }), true);
});
