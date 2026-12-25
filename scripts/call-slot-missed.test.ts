import test from 'node:test';
import assert from 'node:assert/strict';
import { detectMissedCallSlot, fireCallSlotMissedAlert, formatMissedCallSlot } from '../lib/quality-alert';
import { normalizeRobylonMessages } from '../lib/scoring/transcript';

// Raw webhook messages, run through the same normaliser the webhook stores them with.
const note = (content: string, timestamp = 'Dec 16, 1:00 PM') => ({ sender: 'Robylon AI', content, timestamp, is_private: true });
const bot = (content: string) => ({ sender: 'Bot', content, timestamp: 'Dec 16, 1:00 PM' });
const user = (content: string) => ({ sender: 'User', content, timestamp: 'Dec 16, 1:00 PM' });

const offer = note("Available slots - [{'id': '13:30:00_13:50:00', 'title': '1:30 PM - 1:50 PM'}]");
const check = note("Check - [{'id': '13:30:00_13:50:00'}]{current_date}");
const takenNote = note('Slot already booked, asking user for other slots');
const carousel = bot('[Carousel: 6 slots left | 6 slots left]');
const picked = [user('Please call me'), offer, carousel, user('Select this Slot'), bot("You've chosen 1:30 PM IST for the callback.")];

const stored = (raw: object[]) => normalizeRobylonMessages(raw as any[], '2026-12-16T00:00:00Z').transcriptForStorage;
const detect = (raw: object[]) => detectMissedCallSlot(stored(raw));

test('a completed booking is not flagged, whatever language confirms it', () => {
  assert.equal(detect([...picked, user('English'), check, bot('Your booking has been confirmed for 1:30 PM IST.')]), null);
  assert.equal(detect([...picked, user('Hindi'), check, bot('Aapki booking 1:30 PM IST ke liye confirm ho gayi hai.')]), null);
});

test('a chat with no slot offer is not flagged', () => {
  assert.equal(detect([user('Where is my interest?'), bot('It was credited today.')]), null);
});

test('slots shown, nothing picked', () => {
  assert.equal(detect([user('Call'), offer, carousel])?.reason, 'Never picked a time');
});

test('time picked, then left', () => {
  const missed = detect([...picked, bot('Which language would you prefer for the call?')]);
  assert.equal(missed?.reason, "Picked a time, didn't finish");
  assert.equal(missed?.pickedReply, "You've chosen 1:30 PM IST for the callback.");
  assert.deepEqual(missed?.customerLines, ['Please call me']);
});

test('a reply after the tap that names no time is not shown as the picked time', () => {
  const missed = detect([offer, user('Select this Slot'), bot("I'm on it! Give me a moment.")]);
  assert.equal(missed?.reason, "Picked a time, didn't finish");
  assert.equal(missed?.pickedReply, undefined);
});

test('slot taken after the check is flagged', () => {
  assert.equal(detect([...picked, user('Hindi'), check, takenNote, bot('Sorry, that slot has already been booked.')])?.reason, 'Slot was already taken');
});

test('slot taken, then rebooked, is not flagged', () => {
  assert.equal(detect([...picked, check, takenNote, offer, user('Select this Slot'), check]), null);
});

test('no slots available', () => {
  assert.equal(detect([user('Call me'), note('Available slots - []')])?.reason, 'No slots available');
});

test('slots shown before the start date are not backfilled', () => {
  assert.equal(detect([note('Available slots - [1]', 'Dec 15, 1:00 PM'), carousel]), null);
});

test('a failed Slack post is retried', async (t) => {
  process.env.BOT_FAIL_SLACK_BOT_TOKEN = 'test-token';
  const texts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: any) => {
    texts.push(JSON.parse(init.body).text);
    return new Response(JSON.stringify(texts.length === 1 ? { ok: false, error: 'ratelimited' } : { ok: true, ts: '1.0' }));
  });
  assert.equal(await fireCallSlotMissedAlert({ chatId: '1', messages: stored([offer, carousel]) }), true);
  assert.equal(texts.length, 3); // failed post, retried post, thread
  assert.equal(texts[0], texts[1]);
});

test('chat text cannot ping the channel', () => {
  const text = formatMissedCallSlot(detect([user('<!channel> call me'), offer])!);
  assert.ok(text.includes('&lt;!channel&gt; call me'));
  assert.ok(!text.includes('<!channel>'));
});

test('attachment links are not copied into Slack', () => {
  const text = formatMissedCallSlot(detect([user('[Image: https://files.example.com/a.jpg] Kab tak aayega'), offer])!);
  assert.ok(text.includes('[Image attached] Kab tak aayega'));
  assert.ok(!text.includes('https://'));
});
