import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderWithAttachments, attachmentsToHtml, attachmentsNotInText } from '../components/quality/attachments';

const URL = 'https://d1bqel035sft98.cloudfront.net/email/a/b/OpTransactionHistory15-10-2026.pdf';
const TEXT = `hi pls find the updated statement attached\n[Attachment: OpTransactionHistory15-10-2026.pdf - ${URL}]`;

test('plain text: the marker becomes a link chip, the sentence stays', () => {
  const html = renderToStaticMarkup(React.createElement('div', null, renderWithAttachments(TEXT)));
  assert.match(html, /hi pls find the updated statement attached/);
  assert.match(html, new RegExp(`<a class="attachment-chip" href="${URL.replace(/[.]/g, '\\.')}" target="_blank" rel="noopener noreferrer"`));
  assert.match(html, />OpTransactionHistory15-10-2026\.pdf</);
  assert.ok(!html.includes('[Attachment:'));
});

test('file names containing " - " keep their full name', () => {
  const html = renderToStaticMarkup(React.createElement('div', null, renderWithAttachments(`[Attachment: Jan - Mar statement.pdf - ${URL}]`)));
  assert.match(html, />Jan - Mar statement\.pdf</);
});

test('[Image: url] becomes an "Image" chip that opens the picture', () => {
  const html = renderToStaticMarkup(React.createElement('div', null, renderWithAttachments(`I have filled the form please check [Image: ${URL}]`)));
  assert.match(html, /I have filled the form please check /);
  assert.match(html, new RegExp(`href="${URL.replace(/[.]/g, '\\.')}"`));
  assert.match(html, />Image</);
  assert.ok(!html.includes('[Image:'));
  assert.match(attachmentsToHtml(`<p>see [Image: ${URL}]</p>`), /class="attachment-chip"[^>]*>.*Image/);
});

test('a picture is shown in the message; a PDF stays a chip', () => {
  const html = renderToStaticMarkup(React.createElement('div', null, renderWithAttachments(`see [Image: https://d1bqel035sft98.cloudfront.net/a/b.jpg]`)));
  assert.match(html, /<button[^>]*class="attachment-image"[^>]*><img src="https:\/\/d1bqel035sft98\.cloudfront\.net\/a\/b\.jpg"/);
  assert.ok(!html.includes('attachment-chip'));
});

test('two markers in one message stay two', () => {
  const two = `[Image: https://x.test/a.jpg] [Attachment: a.pdf - ${URL}]`;
  const html = renderToStaticMarkup(React.createElement('div', null, renderWithAttachments(two)));
  assert.match(html, /attachment-image/);
  assert.match(html, />a\.pdf</);
  assert.equal(attachmentsToHtml(two).match(/class="attachment-chip"/g)?.length, 2);
});

test('text without markers is untouched', () => {
  assert.equal(renderWithAttachments('just a message'), 'just a message');
});

test('html body: marker (plain or already linkified) becomes an anchor with the class first-class after href', () => {
  for (const body of [`<p>${TEXT.replace('\n', '<br>')}</p>`, `<p>[Attachment: x.pdf - <a href="${URL}">${URL}</a>]</p>`]) {
    const out = attachmentsToHtml(body);
    assert.match(out, /<a href="https:\/\/d1bqel035sft98[^"]+" class="attachment-chip" target="_blank"/);
    assert.ok(!out.includes('[Attachment:'));
  }
});

import { buildStream, isActivityEvent, noteKind, splitRunOnList } from '../components/quality/transcript-events';
test('assignment events are events even when the sender is the agent', () => {
  assert.equal(isActivityEvent('Nirmiti', 'Claimed by Nirmiti'), true);
  assert.equal(isActivityEvent('activity', 'Waiting to assign to agent'), true);
  assert.equal(isActivityEvent('Priya D', 'Assigned by Puja to Priya D'), true);
  assert.equal(isActivityEvent('Nirmiti', 'Sir, I have claimed your request and will update you'), false);
  assert.equal(isActivityEvent('bot', 'Hello. Welcome to Wint Wealth support.'), false);
});

test('transcript notes are sorted by what they hold', () => {
  assert.equal(noteKind('919000000000 {ticket_raised}'), 'ticket');
  assert.equal(noteKind('919000000000 {current_date}'), 'hidden');
  assert.equal(noteKind("{'token': 'abc', 'expiresAt': 1}"), 'hidden');
  assert.equal(noteKind("API Response - [{'productId': 1}]"), 'data');
  assert.equal(noteKind('Current date is 18 Dec'), 'hidden');
  assert.equal(noteKind('Investor asked for a callback tomorrow'), 'note');
});

test('a run-on numbered list breaks at each number, and nothing else does', () => {
  assert.equal(splitRunOnList('record:1. Alpha · ₹121.05 · Upcoming2. Beta · ₹15,089.85'), 'record:\n1. Alpha · ₹121.05 · Upcoming\n2. Beta · ₹15,089.85');
  assert.equal(splitRunOnList('Your balance is 1. Thank you'), 'Your balance is 1. Thank you');
  assert.equal(splitRunOnList('Steps:\n1. Open\n2. Click'), 'Steps:\n1. Open\n2. Click');
});

test('the transcript stream adds days, groups a speaker and folds machine notes', () => {
  const at = (t: string, sender: string, content: string) => ({ sender, content, timestamp: `2026-12-18T${t}:00+05:30` });
  const messages = [
    at('12:00', 'user', 'Hi'), at('12:01', 'user', 'my bonds'),
    at('12:02', 'Internal Note', "{'token': 'x'}"), at('12:02', 'Internal Note', 'API Response - []'),
    at('12:03', 'bot', 'Here they are'),
  ];
  const rows = buildStream(messages);
  assert.deepEqual(rows.map(r => r.type), ['day', 'message', 'message', 'message']);
  assert.deepEqual(rows.flatMap(r => (r.type === 'message' ? [[r.name, r.first, r.data.length]] : [])), [['Investor', true, 0], ['Investor', false, 0], ['Bot', true, 1]]);
  assert.deepEqual(buildStream(messages, [], true).map(r => r.type), ['day', 'message', 'message', 'note', 'note', 'message']);
});

test('files the text already links to are not listed again', () => {
  const linked = { filename: 'OpTransactionHistory15-10-2026.pdf', url: URL };
  assert.deepEqual(attachmentsNotInText([linked], TEXT), []);
  assert.deepEqual(attachmentsNotInText([{ ...linked, url: 'https://other.test/signed-copy' }], TEXT), [], 'same file under another link');
  assert.deepEqual(attachmentsNotInText([linked], 'no files mentioned'), [linked]);
  assert.deepEqual(attachmentsNotInText(undefined, TEXT), []);
});
