import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRobylonMessages, parseRobyTimestamp } from '../lib/scoring/transcript';
import { analyzeConversationTiming } from '../lib/quality';
import { detectMissedCallSlot } from '../lib/quality-alert';

test('an ordinary message is read as IST in the chat\'s year', () => {
  assert.equal(parseRobyTimestamp('Dec 25, 12:06 PM', '2026-12-25T06:36:06.643479+00:00'), '2026-12-25T06:36:00.000Z');
  assert.equal(parseRobyTimestamp('Jun 2, 12:00 AM', '2026-06-01T18:30:00Z'), '2026-06-01T18:30:00.000Z');
});

test('a chat that runs past midnight on 31 December keeps its real length', () => {
  const started = '2026-12-31T18:20:00+00:00', ended = '2026-12-31T19:00:00+00:00';
  const { timedMessages } = normalizeRobylonMessages([
    { sender: 'User', content: 'hi', timestamp: 'Dec 31, 11:50 PM' },
    { sender: 'Bot', content: 'connecting you', timestamp: 'Dec 31, 11:52 PM' },
    { sender: 'Agent A', content: 'hello', timestamp: 'Jan 1, 12:05 AM' },
    { sender: 'User', content: 'thanks', timestamp: 'Jan 1, 12:20 AM' },
  ], started);
  assert.deepEqual(timedMessages.map(m => m.timestamp), [
    '2026-12-31T18:20:00.000Z', '2026-12-31T18:22:00.000Z', '2026-12-31T18:35:00.000Z', '2026-12-31T18:50:00.000Z',
  ]);
  const timing = analyzeConversationTiming(timedMessages, ended, parseRobyTimestamp('Dec 31, 11:52 PM', started));
  assert.equal(timing.resolutionTime, 30 * 60);
  assert.equal(timing.frt, 13 * 60);
});

test('a chat that starts early on 1 January IST, still 31 December in UTC, is dated in the new year', () => {
  assert.equal(parseRobyTimestamp('Jan 1, 2:00 AM', '2026-12-31T20:30:00+00:00'), '2026-12-31T20:30:00.000Z');
});

test('dating from the close time works too: a December message in a chat closed in January', () => {
  assert.equal(parseRobyTimestamp('Dec 31, 3:00 PM', new Date('2027-01-01T06:00:00Z')), '2026-12-31T09:30:00.000Z');
  assert.equal(parseRobyTimestamp('Dec 20, 3:00 PM', '2027-01-05T06:00:00Z'), '2026-12-20T09:30:00.000Z');
});

test('a call slot missed on 1 January still alerts', () => {
  const { transcriptForStorage } = normalizeRobylonMessages([
    { sender: 'User', content: 'Call me', timestamp: 'Jan 1, 12:10 AM' },
    { sender: 'Robylon AI', content: "Available slots - [{'id': '1'}]", timestamp: 'Jan 1, 12:10 AM', is_private: true },
  ], '2026-12-31T18:40:00+00:00');
  assert.equal(detectMissedCallSlot(transcriptForStorage)?.offeredAt, '2026-12-31T18:40:00.000Z');
});

test('unreadable times use the fallback', () => {
  assert.equal(parseRobyTimestamp('yesterday', '2026-12-25T06:36:06Z', 'yesterday'), 'yesterday');
  assert.equal(parseRobyTimestamp('Foo 1, 2:00 AM', '2026-12-25T06:36:06Z'), '');
});
