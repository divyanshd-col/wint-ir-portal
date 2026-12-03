/**
 * KB search for scoring: the transcript must find facts outside the disposition (Form 121 said on a payout call).
 * Run: npx tsx --test scripts/kb-query.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractQueryFromTranscript } from '../lib/scoring/transcript';
import { retrieveRelevantChunks } from '../lib/drive';

const chunk = (fileName: string, content: string) => ({ fileName, content }) as any;
const form121 = chunk('Taxation Doc', 'Taxation > Form 121 (previously 15G/15H)\nForm 121 is the government form that replaces Form 15G and Form 15H from FY 2026-27. Submit Form 121 to avoid TDS on bond interest if your income is below the taxable limit.');
const payouts = Array.from({ length: 6 }, (_, i) => chunk(`Repayment ${i}`, `Repayment > Payout query ${i}\nPayout query: interest payout is credited to the demat-linked bank account on the payout date. Delayed payout query steps ${i}.`));
const chunks = [...payouts, form121, chunk('Orders', 'Orders > Cancel order\nHow to cancel a pending order.')];

const call = [
  '[INVESTOR]: Hello, my interest payout has not come yet.',
  '[IR_EXECUTIVE]: Sir, the payout will be credited by tomorrow. Also, since TDS was deducted, you can submit Form 121 if you are under the taxable limit.',
  '[INVESTOR]: Okay, thank you.',
].join('\n');

test('call transcripts give a query from both speakers, labels and filler words dropped, each word once', () => {
  const q = extractQueryFromTranscript(call).split(' ');
  for (const w of ['form', '121', 'tds', 'taxable', 'payout']) assert.ok(q.includes(w), w);
  for (const w of ['investor', 'ir_executive', 'the', 'sir', 'okay']) assert.ok(!q.includes(w), w);
  assert.equal(q.length, new Set(q).size);
  assert.equal(extractQueryFromTranscript(''), '');
  assert.ok(extractQueryFromTranscript('Customer: my form 121 status?').includes('121')); // chat format still works
});

test('the disposition alone misses Form 121 on a payout call; the transcript search finds it', () => {
  assert.ok(!retrieveRelevantChunks(chunks, 'Payout Query Delay in payout credit', 5).includes(form121)); // the bug
  assert.ok(retrieveRelevantChunks(chunks, extractQueryFromTranscript(call), 3).includes(form121));    // the fix
});
