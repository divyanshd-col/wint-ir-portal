/** Run: npx tsx --test scripts/chat-search.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatContactSql, chatContactTerm, chatSearchSql } from '../lib/chat-search';

const sql = (q: string, o?: { wholeOnly?: boolean }) => {
  const p: string[] = [];
  const s = chatContactSql(q, v => `$${p.push(v)}`, o);
  return { s, p };
};

test('a chat ID is never read as a phone number', () => {
  assert.equal(chatContactTerm('483920'), null);
  assert.equal(chatContactTerm('abc 98765 43210'), null);
  assert.deepEqual(sql('483920'), { s: null, p: [] });
});

test('a phone matches with or without the country code, spaces or a leading 0', () => {
  for (const q of ['9876543210', '+91 98765 43210', '919876543210', '09876543210']) assert.deepEqual(sql(q).p, ['%9876543210']);
  assert.deepEqual(sql('9876543').p, ['%9876543%']);
});

test('an email ignores case, and its wildcards are plain text', () => {
  assert.deepEqual(sql(' A_b@Example.com ').p, ['a\\_b@example.com%']);
});

test('IR agents find a contact only when it is typed in full', () => {
  assert.equal(sql('9876543', { wholeOnly: true }).s, null);
  assert.equal(sql('a@ex', { wholeOnly: true }).s, null);
  assert.deepEqual(sql('a@example.com', { wholeOnly: true }).p, ['a@example.com']);
  assert.deepEqual(sql('9876543210', { wholeOnly: true }).p, ['%9876543210']);
});

test("a chat list looks for an email only in one agent's own chats", () => {
  const run = (q: string, wholeOnly = false) => { const p: string[] = []; const add = (v: string) => `$${p.push(v)}`; return { s: chatSearchSql(q, () => `id ${add('id')}`, add, { wholeOnly }), p }; };
  assert.deepEqual(run('a@example.com'), { s: 'id $1', p: ['id'] });
  assert.deepEqual(run('a@example.com', true).p, ['a@example.com']);
  assert.match(run('9876543210').s, /id \$2 OR/);
  assert.equal(run('483920').s, 'id $1');
});
