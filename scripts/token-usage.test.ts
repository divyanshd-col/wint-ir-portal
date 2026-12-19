/** What gets counted from an AI reply. Run: npx tsx --test scripts/token-usage.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usageTokens } from '../lib/tokens/usage';

test('Gemini thinking tokens count as output', () => {
  assert.deepEqual(usageTokens({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30 } }),
    { provider: 'gemini', inputTokens: 100, outputTokens: 50 });
});

test('Claude usage is read, and a reply without usage is skipped', () => {
  assert.deepEqual(usageTokens({ usage: { input_tokens: 7, output_tokens: 3 } }), { provider: 'anthropic', inputTokens: 7, outputTokens: 3 });
  assert.equal(usageTokens({}), null);
  assert.equal(usageTokens(undefined), null);
});
