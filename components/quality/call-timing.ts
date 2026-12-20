// Timing rules for the call player (CallPlayback.tsx). Stored lines have a start time and no end time.

export interface CallLine { idx: number; start: number; end: number; text: string; agent: boolean }
export type Quiet = [from: number, to: number];

export function toSeconds(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const parts = String(v ?? '').trim().split(':').map(Number);
  return parts.length < 2 || parts.some(Number.isNaN) ? null : parts.reduce((a, b) => a * 60 + b, 0);
}

export const isAgentLine = (s: any) =>
  s.speaker === 'IR_EXECUTIVE' || s.speaker === 'IR EXECUTIVE' || (s.speaker || '').toLowerCase().includes('agent') ||
  (s.speaker || '').toLowerCase() === 'rm' || (s.role || '').toLowerCase() === 'agent' || s.sender === 'agent';

/** The spoken lines, in stored order: a score's "turn 8" is the eighth of these. `idx` is the place in `segments`. */
export function callLines(segments: any[], duration?: number | null): CallLine[] {
  let last = 0;
  const lines = segments.flatMap((s, idx) => {
    if (!s || !(s.type === 'turn' || s.type === 'speech' || (!s.type && s.speaker))) return [];
    last = toSeconds(s.ts ?? s.timestamp ?? s.start ?? s.start_time) ?? last;
    return [{ idx, start: last, end: 0, text: String(s.text || s.message || s.translation || s.content || ''), agent: isAgentLine(s) }];
  });
  // Some calls have a time out of order, so "next" is the next later start, not the next row.
  const starts = lines.map(l => l.start).sort((a, b) => a - b);
  for (const l of lines) l.end = starts.find(t => t > l.start) ?? Math.max(duration ?? 0, l.start + 3);
  return lines;
}

/** Start time of the line being spoken at `t`, or null before the first one. */
export function activeStart(lines: CallLine[], t: number): number | null {
  return lines.reduce<number | null>((best, l) => (l.start <= t && (best === null || l.start > best) ? l.start : best), null);
}

// Most markers are noise: a one-second pause, or a one-word "okay" logged as an interruption.
const MIN_DEAD_AIR_SECONDS = 3;
const MIN_INTERRUPTION_WORDS = 3;

/** Whether a dead-air or interruption marker is worth a row. One whose size is unknown is kept. */
export function showMarker(s: any): boolean {
  if (s.type === 'dead_air') return !(parseFloat(String(s.duration ?? '').replace(/[^\d.]/g, '')) < MIN_DEAD_AIR_SECONDS);
  if (s.type === 'interruption') return !(Number(s.words_spoken ?? NaN) < MIN_INTERRUPTION_WORDS);
  return true;
}

/** What a score cites for one parameter. CX stores it by parameter name; PCG stores a list with a quote on each. */
export function paramEvidence(raw: any, aliases: string[]): unknown {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return null; } }
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw.parameters) ? raw.parameters : null;
  if (list) return list.filter((p: any) => p && p.id === aliases[0]);
  for (const a of aliases) {
    const ev = raw.evidence?.[a] ?? raw.scores?.[a]?.evidence ?? raw[a]?.evidence ?? raw[`${a}_evidence`];
    if (ev) return ev;
  }
  return null;
}

/** Cited moments in seconds, from items that give a turn number, a time, or a quote of the line. */
export function citedTimes(evidence: unknown, lines: CallLine[]): number[] {
  const items = Array.isArray(evidence) ? evidence : evidence ? [evidence] : [];
  const times = items.flatMap((e: any) => {
    if (!e || typeof e !== 'object') return [];
    const quote = typeof e.quote === 'string' ? e.quote.trim().toLowerCase() : '';
    const at = (e.turn != null ? lines[Number(e.turn) - 1]?.start : undefined)
      ?? toSeconds(e.timestamp)
      ?? (quote.length > 8 ? lines.find(l => l.text.toLowerCase().includes(quote))?.start : undefined);
    return at == null ? [] : [at];
  });
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Quiet stretches safe to jump: none where the transcript puts a line, which may be faint speech. */
export const skippable = (quiet: Quiet[], lines: CallLine[]) => quiet.filter(([from, to]) => !lines.some(l => l.start > from + 2 && l.start < to - 2));

/**
 * Stretches of at least `minSeconds` with next to no sound, measured from the recording itself.
 * ponytail: a fixed fraction of the call's loud level; raise or lower `floor` if a noisy line hides silences.
 */
export function quietRanges(samples: Float32Array, rate: number, minSeconds = 3, floor = 0.06): Quiet[] {
  const size = Math.round(rate / 10);
  const loudness: number[] = [];
  for (let i = 0; i + size <= samples.length; i += size) {
    let sum = 0;
    for (let j = i; j < i + size; j++) sum += samples[j] * samples[j];
    loudness.push(Math.sqrt(sum / size));
  }
  const threshold = [...loudness].sort((a, b) => a - b)[Math.floor(loudness.length * 0.95)] * floor;
  const ranges: Quiet[] = [];
  let from = -1;
  [...loudness, Infinity].forEach((v, i) => {
    if (v < threshold) { if (from < 0) from = i; return; }
    if (from >= 0 && i - from >= minSeconds * 10) ranges.push([from / 10, i / 10]);
    from = -1;
  });
  return ranges;
}

export type ScriptBlock =
  | { kind: 'turn'; idx: number; agent: boolean; start: number; lines: CallLine[]; short: CallLine[] }
  | { kind: 'marker'; idx: number; seg: any };

// An "okay" or "mm, yes" while the other side is talking. An answer to a question is never one.
const ACKNOWLEDGEMENT = /^(?:(?:ok|okay|yes|yeah|yep|ya|hmm+|mm+|uh|huh|um|ah|oh|haan|ha|ji|right|sure|fine|correct|alright|got it|sir|ma'?am|madam)[\s,.!…-]*)+$/i;
// ponytail: a long explanation starts a new block this often, so it still shows a time now and then.
const MAX_TURN_SECONDS = 30;

/** The transcript as turns: one side's back-to-back lines together, with the other side's short replies set aside. */
export function callScript(segments: any[], lines: CallLine[], merge = true): ScriptBlock[] {
  const spoken = new Map(lines.map(l => [l.idx, l]));
  const blocks: ScriptBlock[] = [];
  let turn: Extract<ScriptBlock, { kind: 'turn' }> | null = null;
  let previous = '';
  segments.forEach((seg, idx) => {
    const line = spoken.get(idx);
    if (!line) {
      if ((seg?.type === 'dead_air' || seg?.type === 'interruption') && showMarker(seg)) { blocks.push({ kind: 'marker', idx, seg }); turn = null; }
      return;
    }
    const text = line.text.trim();
    if (!text) return;
    const answers = previous.endsWith('?');
    previous = text;
    if (merge && turn && line.agent !== turn.agent && !answers && ACKNOWLEDGEMENT.test(text)) turn.short.push(line);
    else if (merge && turn && line.agent === turn.agent && line.start - turn.start <= MAX_TURN_SECONDS) turn.lines.push(line);
    else blocks.push(turn = { kind: 'turn', idx, agent: line.agent, start: line.start, lines: [line], short: [] });
  });
  return blocks;
}
