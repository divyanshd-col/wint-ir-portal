import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailPassRates } from '../lib/email/pass-rates';

test('e-mail pass rates sum points across agents before dividing', () => {
  const rates = emailPassRates([
    { param_key: 'accuracy', points: 1, scored: 1 },
    { param_key: 'accuracy', points: 0.5, scored: 3 },
    { param_key: 'empathy', points: 0, scored: 0 },
  ]);
  assert.deepEqual(rates, { accuracy: 37.5, empathy: null });
});
