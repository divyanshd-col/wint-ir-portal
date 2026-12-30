import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskReplacer, redactTokensReplacer } from '../lib/mask-secrets';

const token = `ck_live_${'0123456789abcdef'.repeat(2)}`;
const jwt = 'eyJhbGciOiJIUzI1.eyJzdWIiOjF9.c2lnbmF0dXJl';
const note = { transcript: [{ content: `{'token': '${token}'}\n${jwt}` }] };

test('MCP output masks tokens and JWTs at any depth', () => {
  const out = JSON.stringify(note, maskReplacer);
  assert.ok(!out.includes(token) && !out.includes(jwt));
  assert.ok(out.includes('ck_live_••••'));
});

test('saving redacts ck_ tokens and keeps JWTs', () => {
  const out = JSON.stringify(note, redactTokensReplacer);
  assert.ok(!out.includes(token));
  assert.ok(out.includes('ck_live_REDACTED') && out.includes(jwt));
});
