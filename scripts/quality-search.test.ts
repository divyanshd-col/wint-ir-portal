import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch, emailDisputeTab, hrefFor, readTarget, type Hit, type OpenTarget } from '../lib/quality-search';

const target: OpenTarget = { section: 'disputes', channel: 'calls', tab: 'reviewed', id: 'a&b 1', row: '2026-10-01T00:00:00+05:30-9' };

test('a hit address reads back as the same item, for every role', () => {
  for (const role of ['agent', 'tl', 'quality', 'admin'] as const) assert.deepEqual(readTarget(hrefFor(role, target).split('?')[1]), target);
  assert.match(hrefFor('admin', target), /^\/quality\/call-evaluation\?/);
  assert.match(hrefFor('agent', target), /^\/quality\?/);
});

test('an address without an item, or with an unknown channel, opens nothing', () => {
  assert.equal(readTarget('section=quality&channel=chats'), null);
  assert.equal(readTarget('open=1&channel=pages'), null);
});

test('an e-mail dispute goes to the tab its owner sees it in', () => {
  assert.equal(emailDisputeTab('agent', { dispute_status: null }), null);
  assert.equal(emailDisputeTab('agent', { dispute_status: 'Under_Review' }), 'disputes');
  assert.equal(emailDisputeTab('tl', { dispute_status: 'Under_Review' }, 'qa'), 'reviewed');
  assert.equal(emailDisputeTab('tl', { dispute_status: 'Under_Review' }, 'tl'), 'raised');
  assert.equal(emailDisputeTab('tl', { dispute_status: 'Raised', raised_by_role: 'tl' }, 'tl'), 'reviewed');
  assert.equal(emailDisputeTab('tl', { dispute_status: 'Rejected' }, 'tl'), 'reviewed');
});

test('an agent searches only their own lists, and a list that fails is reported', async t => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    if (url.startsWith('/api/email')) return new Response('', { status: 500 });
    return Response.json(url.includes('status=pending') ? { disputes: [{ flagId: 'f2', chatId: '7', callId: 'c7' }] } : {});
  });
  const hits: Hit[] = [];
  const failed = await createSearch('agent', 'Asha')('98765', new AbortController().signal, h => hits.push(...h));
  assert.deepEqual(hits.map(h => [h.row, h.channel, h.tab]), [['f2', 'calls', 'disputes']]);
  assert.equal(failed, true);
  assert.ok(!urls.some(u => /\/(tl|qa)\//.test(u)));
  assert.ok(urls.filter(u => /scores/.test(u)).every(u => u.includes('agent=Asha')));
});
