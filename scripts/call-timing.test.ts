import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeStart, callLines, callScript, citedTimes, paramEvidence, quietRanges, showMarker, skippable, toSeconds } from '../components/quality/call-timing';

const segments = [
  { type: 'speech', speaker: 'INVESTOR', ts: '0:02', text: 'Hello, who is this?' },
  { type: 'dead_air', duration: '~1 seconds' },
  { type: 'speech', speaker: 'IR_EXECUTIVE', ts: '0:05', text: 'This is Wint Wealth calling.' },
  { type: 'speech', speaker: 'INVESTOR', ts: '1:10', text: 'Okay, tell me.' },
];
const lines = callLines(segments, 90);

test('spoken lines get times, ends and the place they came from', () => {
  assert.equal(toSeconds('1:02:03'), 3723);
  assert.equal(toSeconds('soon'), null);
  assert.deepEqual(lines.map(l => [l.idx, l.start, l.end, l.agent]), [[0, 2, 5, false], [2, 5, 70, true], [3, 70, 90, false]]);
  assert.equal(activeStart(lines, 1), null);
  assert.equal(activeStart(lines, 69), 5);
});

test('only pauses of 3 seconds and interruptions of 3 words keep a row', () => {
  assert.equal(showMarker({ type: 'dead_air', duration: '~2 seconds' }), false);
  assert.equal(showMarker({ type: 'dead_air', duration: '~14 seconds' }), true);
  assert.equal(showMarker({ type: 'dead_air' }), true);
  assert.equal(showMarker({ type: 'interruption', words_spoken: 1 }), false);
  assert.equal(showMarker({ type: 'interruption', words_spoken: 4 }), true);
  assert.equal(showMarker({ type: 'interruption' }), true);
});

test('a score jumps to the line it cites, by turn number or by quote', () => {
  const cx = { evidence: { P2: [{ turn: 2, note: 'x' }, { turn: 2 }, { turn: 99 }] } };
  assert.deepEqual(citedTimes(paramEvidence(cx, ['P2_key', 'P2']), lines), [5]);
  const pcg = [{ id: 'CallOpening', quote: 'this is Wint Wealth' }, { id: 'Other', quote: 'Okay, tell me.' }];
  assert.deepEqual(citedTimes(paramEvidence(pcg, ['CallOpening']), lines), [5]);
  assert.deepEqual(citedTimes(paramEvidence(cx, ['missing']), lines), []);
});

test('silences are measured from the sound', () => {
  const rate = 100;
  const samples = new Float32Array(rate * 12).map((_, i) => (i >= rate * 3 && i < rate * 8 ? 0.001 : i >= rate * 9 && i < rate * 10 ? 0 : 0.5));
  assert.deepEqual(quietRanges(samples, rate), [[3, 8]]);
  // A stretch where the transcript puts a line is shown but never skipped.
  assert.deepEqual(skippable([[0, 9], [20, 30]], lines), [[20, 30]]);
});

test('a turn keeps one side together and sets short replies aside, but never an answer', () => {
  const say = (speaker: string, ts: string, text: string) => ({ type: 'speech', speaker, ts, text });
  const talk = [
    say('IR_EXECUTIVE', '0:00', 'Tax is deducted first.'),
    say('INVESTOR', '0:04', 'Okay sir.'),
    say('IR_EXECUTIVE', '0:06', 'You can claim it back.'),
    { type: 'dead_air', duration: '~1 seconds' },
    say('IR_EXECUTIVE', '0:09', 'Shall I send the steps?'),
    say('INVESTOR', '0:12', 'Yes.'),
    { type: 'dead_air', duration: '~9 seconds' },
    say('INVESTOR', '0:25', 'And the date?'),
  ];
  const shape = (merge: boolean) => callScript(talk, callLines(talk, 30), merge)
    .map(b => (b.kind === 'turn' ? `${b.agent ? 'A' : 'I'}${b.lines.length}+${b.short.length}` : 'gap'));
  assert.deepEqual(shape(true), ['A3+1', 'I1+0', 'gap', 'I1+0']);
  assert.equal(shape(false).length, 7);
});
