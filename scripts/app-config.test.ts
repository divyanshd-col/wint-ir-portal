import test from 'node:test';
import assert from 'node:assert/strict';
import { getAppConfig } from '../lib/app-config';
import { saveBotFlagChannel } from '../lib/quality-alert';

const KEY = 'BOT_FAIL_SLACK_CHANNEL';
const fakeDb = (rows: () => { value: string }[]) => {
  (globalThis as any)._cx_db_pool = { connect: async () => ({ query: async () => ({ rows: rows() }), release() {} }) };
};

test('the app_config row wins over env; no row, a blank row or a failed read falls back to env', async () => {
  process.env[KEY] = 'C_ENV';
  fakeDb(() => [{ value: ' C_DB ' }]);
  assert.equal(await getAppConfig(KEY), 'C_DB');
  fakeDb(() => []);
  assert.equal(await getAppConfig(KEY), 'C_ENV');
  fakeDb(() => [{ value: ' ' }]);
  assert.equal(await getAppConfig(KEY), 'C_ENV');
  fakeDb(() => { throw new Error('relation "app_config" does not exist'); });
  assert.equal(await getAppConfig(KEY), 'C_ENV');
  delete process.env[KEY];
  assert.equal(await getAppConfig(KEY), '');
});

test('a bot flag channel is saved only after the bot could post there', async (t) => {
  process.env.BOT_FAIL_SLACK_BOT_TOKEN = 'test-token';
  const writes: any[][] = [];
  (globalThis as any)._cx_db_pool = { connect: async () => ({ query: async (sql: string, p: any[]) => { if (sql.includes('INSERT')) writes.push(p); return { rows: [] }; }, release() {} }) };
  const posts: string[] = [];
  let reply: object = { ok: false, error: 'not_in_channel' };
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: any) => { posts.push(JSON.parse(init.body).channel); return new Response(JSON.stringify(reply)); });

  for (const bad of ['', '#bot-flag', 'https://hooks.example.com/x', 'U0123ABCDEF']) assert.equal((await saveBotFlagChannel(bad, 'a')).ok, false);
  assert.deepEqual(posts, []);
  assert.equal((await saveBotFlagChannel('C0123ABCDEF', 'a')).ok, false);
  assert.deepEqual(writes, []);
  reply = { ok: true, ts: '1.0' };
  assert.deepEqual(await saveBotFlagChannel('C0123ABCDEF', 'a'), { ok: true });
  assert.deepEqual(writes, [['BOT_FAIL_SLACK_CHANNEL', 'C0123ABCDEF', 'a']]);
});
