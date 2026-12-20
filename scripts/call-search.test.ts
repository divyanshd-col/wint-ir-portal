import test from 'node:test';
import assert from 'node:assert/strict';
import { callSearchTerms, matchesCallSearch } from '../lib/call-search';

test('callSearchTerms: phone punctuation and trunk zero are stripped, call ids are left alone', () => {
  assert.equal(callSearchTerms(' +91 98765-43210 ').phone, '919876543210');
  assert.equal(callSearchTerms('09876543210').phone, '9876543210');
  assert.deepEqual(callSearchTerms('ab12-cd34'), { id: 'ab12-cd34', phone: 'ab12-cd34' });
});

test('callSearchTerms: punctuation alone never becomes a match-everything pattern', () => {
  assert.equal(callSearchTerms('()').phone, '()');
});

test('matchesCallSearch: finds a row by id or by phone, however the number is written', () => {
  assert.ok(matchesCallSearch('CALL-7', 'call-7', null));
  assert.ok(matchesCallSearch('098765 43210', 'x', '+91 98765 43210'));
  assert.ok(matchesCallSearch('', 'x', null));
  assert.ok(!matchesCallSearch('12345', 'x', '+919876543210'));
  assert.ok(!matchesCallSearch('()', 'x', '+919876543210'));
});
