// Robylon records assignment / lifecycle events in the message stream. Some arrive with sender "activity", others with the
// agent's own name ("Claimed by Nirmiti"), which made them look like something the agent said. Treat them as events.
const EVENT_RE = /^(?:claimed by|assigned (?:by|to)|waiting to assign|re-?assigned|unassigned|transferred (?:to|by|from)|(?:chat|conversation|ticket) (?:was )?(?:closed|re-?opened|resolved|merged|snoozed)|snoozed|escalated to|marked (?:as )?\w+|tagged|merged into)\b.{0,100}$/i;

export const isActivityEvent = (sender: string | null | undefined, content: string | null | undefined): boolean => {
  const s = (sender || '').toLowerCase().trim();
  if (s === 'activity' || s === 'system') return true;
  const c = (content || '').trim();
  return c.length <= 120 && !c.includes('\n') && EVENT_RE.test(c);
};

// ── What the chat transcript shows, row by row (drawn by TranscriptBubbles.tsx) ──

export interface TxMessage { sender: string; sender_name?: string; sender_type?: string; content: string; timestamp?: string }
export type TxSpeaker = 'investor' | 'bot' | 'agent';
export type TxNoteKind = 'ticket' | 'data' | 'hidden' | 'note';

/** Most Robylon private notes are machine output: tags, lookup responses, the date, login tokens. */
export function noteKind(content: string): TxNoteKind {
  const c = content.trim();
  if (/['"]token['"]\s*:|_(?:live|test)_[A-Za-z0-9]{8}/.test(c)) return 'hidden';
  if (/^[\d\s+()-]*(\{[^}]+\}\s*)+$/.test(c)) return c.includes('{ticket_raised}') ? 'ticket' : 'hidden';
  if (/^api (response|success)/i.test(c)) return 'data';
  if (/^current date/i.test(c) || /^[[{]/.test(c)) return 'hidden';
  return 'note';
}

const isNote = (m: TxMessage) => /^(private|internal) note$/i.test(m.sender_type ?? m.sender ?? '');

/** Whether "System notes" has anything to bring back. */
export const hasSystemNotes = (messages: TxMessage[]) => messages.some(m => isNote(m) && noteKind(m.content ?? '') !== 'note');

/** Bot replies can arrive with a numbered list run into one line ("record:1. A … Upcoming2. B"): break before each number. */
export function splitRunOnList(text: string): string {
  const cuts: number[] = [];
  let from = 0;
  for (let n = 1; ; n++) {
    const re = new RegExp(`(?<![\\d.,₹])${n}\\.\\s+(?=[\\p{L}*₹"])`, 'gu');
    re.lastIndex = from;
    const hit = re.exec(text);
    if (!hit) break;
    cuts.push(hit.index);
    from = hit.index + hit[0].length;
  }
  if (cuts.length < 2) return text;
  return cuts.reduceRight((t, i) => (i === 0 || t[i - 1] === '\n' ? t : `${t.slice(0, i).trimEnd()}\n${t.slice(i)}`), text);
}

export type TxRow<C> =
  | { type: 'day'; label: string }
  | { type: 'event'; text: string; time: string }
  | { type: 'note'; text: string; time: string }
  | { type: 'data'; data: string[] }
  | { type: 'message'; speaker: TxSpeaker; name: string; text: string; time: string; first: boolean; data: string[] }
  | { type: 'call'; call: C };

const BOT = new Set(['bot', 'myra', 'wint bot', 'wintbot', 'robylon', 'robylon ai']);
const INVESTOR = new Set(['user', 'customer', 'visitor']);
const GROUP_MS = 10 * 60 * 1000;

const clock = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Messages and linked calls in time order, with a row for each new day, back-to-back messages grouped under one name,
 * and machine notes folded away (lookup data goes above the reply it informed) unless `showSystem` asks for everything.
 */
export function buildStream<C extends { calledAt?: string | null }>(messages: TxMessage[], calls: C[] = [], showSystem = false): TxRow<C>[] {
  const items = [
    ...messages.map(m => ({ at: m.timestamp, m, call: undefined as C | undefined })),
    ...calls.map(call => ({ at: call.calledAt ?? undefined, m: undefined as TxMessage | undefined, call })),
  ].map(i => ({ ...i, ms: i.at ? new Date(i.at).getTime() || 0 : 0 }));
  items.sort((a, b) => a.ms - b.ms);

  const rows: TxRow<C>[] = [];
  let data: string[] = [];          // lookups waiting for the reply they informed
  let today = '';
  let prev = { who: '', ms: 0 };    // last message drawn, while nothing has come between
  const flush = () => { if (data.length) { rows.push({ type: 'data', data }); data = []; prev.who = ''; } };

  for (const { m, call, at, ms } of items) {
    const date = ms ? new Date(ms) : null;
    const time = date ? clock(date) : String(at ?? '');
    const text = m?.content ?? '';
    const note = m ? isNote(m) : false;
    const kind = note && !showSystem ? noteKind(text) : 'note';
    if (note && !showSystem && kind === 'hidden') continue;

    if (date && day(date) !== today) { flush(); today = day(date); rows.push({ type: 'day', label: today }); prev.who = ''; }
    if (call) { flush(); rows.push({ type: 'call', call }); prev.who = ''; continue; }
    if (!m) continue;

    if (note) {
      if (kind === 'data') { data.push(text); continue; }
      rows.push(kind === 'ticket' ? { type: 'event', text: 'Ticket raised', time } : { type: 'note', text, time });
      prev.who = '';
      continue;
    }
    const sender = m.sender_type ?? m.sender ?? '';
    if (isActivityEvent(sender, text)) { rows.push({ type: 'event', text, time }); prev.who = ''; continue; }

    const lower = sender.toLowerCase();
    const speaker: TxSpeaker = INVESTOR.has(lower) ? 'investor' : BOT.has(lower) ? 'bot' : 'agent';
    const given = m.sender_name ?? m.sender;
    const name = speaker === 'investor' ? 'Investor' : speaker === 'bot' ? 'Bot' : /^agent$/i.test(given) ? 'Agent' : `${given} (agent)`;
    if (speaker === 'investor') flush();
    const first = prev.who !== name || ms - prev.ms > GROUP_MS || data.length > 0;
    rows.push({ type: 'message', speaker, name, time, first, data, text: speaker === 'investor' ? text : splitRunOnList(text) });
    data = [];
    prev = { who: name, ms };
  }
  flush();
  return rows;
}
