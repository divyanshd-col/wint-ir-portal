import { HttpError } from '@/lib/roster-server';
import { addDays, toIstDate } from '@/lib/ist';
import { CHANNELS, ROSTER_START, cellKind, cycleOf, isOff, patternOn, type Assignment, type CellKind, type ExtraMark, type Pattern } from '@/lib/roster';
import { LIVE_STATUSES, daysBetween, leaveByDay, quarter, type Half } from '@/lib/leave';
import { offCounts, type Db } from '@/lib/leave-server';
import { limitFor } from '@/lib/leave-requests';

/** The team calendar and the Team and people page. A TL sees their own team; admins see everyone on leave rules. */
export interface Viewer { userId: number; role: string }
const CREDIT_ROLES = ['agent', 'tl', 'quality'];
const WAITING = ['In process', 'Pending for approval'];
const HELD = ['In process', 'Pending for approval', 'Auto-rejected'];

interface Base { userId: number; name: string; role: string; email: string; tlUserId: number | null; tlName: string | null; createdAt: string }
async function basePeople(db: Db): Promise<Base[]> {
  const rows = await db.query<{ user_id: number; name: string; role: string; email: string; created_at: string; tl_id: number | null; tl_name: string | null }>(
    `SELECT u.user_id, u.name, u.role, u.email, u.created_at, t.user_id AS tl_id, t.name AS tl_name FROM users u
       LEFT JOIN LATERAL (SELECT l.tl_user_id FROM reporting_lines l WHERE l.user_id = u.user_id AND l.effective_from <= CURRENT_DATE ORDER BY l.effective_from DESC LIMIT 1) rl ON TRUE
       LEFT JOIN users t ON t.user_id = rl.tl_user_id
      WHERE u.status = 'active' AND u.platform_domain <> 'pcg' AND u.role = ANY($1::text[]) ORDER BY u.name`, [CREDIT_ROLES]);
  return rows.map(r => ({ userId: r.user_id, name: r.name, role: r.role, email: r.email, tlUserId: r.tl_id, tlName: r.tl_name, createdAt: r.created_at }));
}
const assertViewer = (v: Viewer) => { if (v.role !== 'admin' && v.role !== 'tl') throw new HttpError(403, 'Forbidden'); };
/** What the viewer may see of someone: admins everyone; a TL their reports (and, on the calendar, themselves). */
const inScope = (v: Viewer, p: Base, withSelf: boolean) => v.role === 'admin' || p.tlUserId === v.userId || (withSelf && p.userId === v.userId);

async function rosterBits(db: Db) {
  const patterns = await db.query<Pattern>(`SELECT id, label, off_weekdays, rotates FROM roster_patterns ORDER BY id`);
  const assigns = await db.query<Assignment & { user_id: number }>(`SELECT user_id, pattern_id, to_char(effective_from,'YYYY-MM-DD') AS effective_from FROM roster_assignments WHERE cancelled_at IS NULL`);
  const by = new Map<number, Assignment[]>(); for (const a of assigns) (by.get(a.user_id) ?? by.set(a.user_id, []).get(a.user_id)!).push(a);
  return { patterns, by, cycle: cycleOf(patterns) };
}
async function skillsOf(db: Db): Promise<Map<number, string[]>> {
  const rows = await db.query<{ user_id: number; channel: string }>(`SELECT user_id, channel FROM work_channels`);
  const m = new Map<number, string[]>(); for (const r of rows) (m.get(r.user_id) ?? m.set(r.user_id, []).get(r.user_id)!).push(r.channel);
  for (const l of m.values()) l.sort((a, b) => CHANNELS.indexOf(a as never) - CHANNELS.indexOf(b as never));
  return m;
}

// ── team calendar ───────────────────────────────────────────────────────────────────────────────────────────────────────
export type CalState = 'off' | 'hol' | 'leave' | 'taken' | 'pend' | 'lop' | 'work' | 'none';
export interface CalHalf { agents: number; agentLimit: number | null; tls: number; tlLimit: number | null }
export interface TeamCalendar {
  from: string; to: string; today: string; scope: 'team' | 'all';
  days: { day: string; holiday: string | null; first: CalHalf; second: CalHalf }[];
  people: { userId: number; name: string; role: string; tlUserId: number | null; tlName: string | null; pattern: number | null; skills: string[]; cells?: Record<string, [CalState, CalState]> }[];
  offs: Record<string, { userId: number; name: string; role: string; tlName: string | null; half: Half; status: string; lop: boolean }[]>;
  weekoffs: Record<string, number[]>; hidden: Record<string, number>;
  teams: { userId: number; name: string }[]; skills: string[];
}
export const MAX_CAL_DAYS = 45;

export async function teamCalendar(db: Db, v: Viewer, from: string, to: string, cells: boolean): Promise<TeamCalendar> {
  assertViewer(v);
  const days = daysBetween(from, to);
  if (!days.length || days.length > MAX_CAL_DAYS) throw new HttpError(400, `Pick up to ${MAX_CAL_DAYS} days.`);
  const all = await basePeople(db); const mine = all.filter(p => inScope(v, p, true));
  const inView = new Set(mine.map(p => p.userId));
  const { patterns, by, cycle } = await rosterBits(db); const skills = await skillsOf(db);
  const hols = new Map((await db.query<{ day: string; name: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day, name FROM holidays WHERE day BETWEEN $1 AND $2`, [from, to])).map(h => [h.day, h.name]));
  const [aCounts, tCounts] = [await offCounts(db, 'agent', days, 0, true), await offCounts(db, 'tl', days, 0, true)];
  const [aLim, tLim] = [await limitFor(db, 'agent'), await limitFor(db, 'tl')];
  const lines = await db.query<{ day: string; half: Half; kind: string; user_id: number; status: string }>(
    `SELECT to_char(d.day,'YYYY-MM-DD') AS day, d.half, d.kind, r.user_id, r.status FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id
      WHERE d.day = ANY($1::date[]) AND d.state <> 'cancelled' AND (r.status = ANY($2::text[]) OR (r.status = 'Auto-rejected' AND r.holds_spot)) ORDER BY d.day`, [days, [...LIVE_STATUSES, ...WAITING]]);
  const byId = new Map(all.map(p => [p.userId, p]));
  type Rec = { halves: [boolean, boolean]; lop: boolean; status: string };
  const leave = new Map<string, Rec>(); // `${userId}|${day}`
  const rank = (s: string) => (s === 'Taken' ? 4 : s === 'Approved' || s === 'Auto-approved' ? 3 : s === 'Pending for approval' ? 2 : 1);
  for (const l of lines) {
    const k = `${l.user_id}|${l.day}`; const r = leave.get(k) ?? leave.set(k, { halves: [false, false], lop: false, status: l.status }).get(k)!;
    if (l.half !== 'second') r.halves[0] = true; if (l.half !== 'first') r.halves[1] = true;
    if (l.kind === 'lop') r.lop = true; if (rank(l.status) > rank(r.status)) r.status = l.status;
  }
  const offs: TeamCalendar['offs'] = {}; const hidden: Record<string, number> = {}; const weekoffs: Record<string, number[]> = {};
  for (const [k, r] of leave) {
    const [uid, day] = [Number(k.split('|')[0]), k.split('|')[1]]; const p = byId.get(uid); if (!p) continue;
    if (!inView.has(uid)) { hidden[day] = (hidden[day] ?? 0) + 1; continue; }
    (offs[day] ??= []).push({ userId: uid, name: p.name, role: p.role, tlName: p.tlName, half: r.halves[0] && r.halves[1] ? 'full' : r.halves[0] ? 'first' : 'second', status: r.status, lop: r.lop });
  }
  for (const list of Object.values(offs)) list.sort((a, b) => a.name.localeCompare(b.name));
  const people: TeamCalendar['people'] = mine.map(p => {
    const a = by.get(p.userId) ?? [];
    const cell: Record<string, [CalState, CalState]> | undefined = cells ? {} : undefined;
    for (const day of days) {
      const type = patternOn(a, day, cycle); const off = type !== null && isOff(patterns, type, day);
      if (off) (weekoffs[day] ??= []).push(p.userId);
      if (cell) {
        const lv = leave.get(`${p.userId}|${day}`);
        const st = (i: 0 | 1): CalState => type === null ? 'none' : off ? 'off' : lv?.halves[i] ? (lv.lop ? 'lop' : lv.status === 'Taken' ? 'taken' : lv.status === 'Approved' || lv.status === 'Auto-approved' ? 'leave' : 'pend') : hols.has(day) ? 'hol' : 'work';
        cell[day] = [st(0), st(1)];
      }
    }
    return { userId: p.userId, name: p.name, role: p.role, tlUserId: p.tlUserId, tlName: p.tlName, pattern: patternOn(a, from, cycle), skills: skills.get(p.userId) ?? [], ...(cell ? { cells: cell } : {}) };
  });
  const half = (day: string, h: 'first' | 'second'): CalHalf => ({ agents: aCounts[`${day}|${h}`] ?? 0, agentLimit: aLim(day, h), tls: tCounts[`${day}|${h}`] ?? 0, tlLimit: tLim(day, h) });
  return {
    from, to, today: toIstDate(new Date()), scope: v.role === 'admin' ? 'all' : 'team',
    days: days.map(day => ({ day, holiday: hols.get(day) ?? null, first: half(day, 'first'), second: half(day, 'second') })),
    people, offs, weekoffs, hidden,
    teams: all.filter(p => p.role === 'tl').map(p => ({ userId: p.userId, name: p.name })), skills: [...CHANNELS],
  };
}

// ── team and people ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface TeamPerson { userId: number; name: string; role: string; tlUserId: number | null; tlName: string | null; pattern: number | null; skills: string[]; balance: number; held: number; available: number; nextLeave: { start: string; end: string; startHalf: Half; endHalf: Half } | null }

async function balances(db: Db, ids: number[]) {
  const rows = await db.query<{ user_id: number; balance: string; held: string }>(
    `SELECT u.user_id, COALESCE((SELECT SUM(amount) FROM leave_ledger l WHERE l.user_id = u.user_id), 0) AS balance,
            COALESCE((SELECT SUM(d.charge) FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id WHERE r.user_id = u.user_id AND d.kind = 'leave' AND d.state <> 'cancelled' AND r.status = ANY($2::text[])), 0) AS held
       FROM users u WHERE u.user_id = ANY($1::int[])`, [ids, HELD]);
  return new Map(rows.map(r => [r.user_id, { balance: Number(r.balance), held: Number(r.held) }]));
}

export async function teamList(db: Db, v: Viewer): Promise<{ people: TeamPerson[]; teams: { userId: number; name: string }[]; scope: 'team' | 'all'; skills: string[] }> {
  assertViewer(v);
  const all = await basePeople(db); const mine = all.filter(p => inScope(v, p, false));
  const { patterns, by, cycle } = await rosterBits(db); void patterns; const skills = await skillsOf(db); const bal = await balances(db, mine.map(p => p.userId));
  const today = toIstDate(new Date());
  const next = await db.query<{ user_id: number; s: string; e: string; sh: Half; eh: Half }>(
    `SELECT DISTINCT ON (r.user_id) r.user_id, to_char(r.start_date,'YYYY-MM-DD') AS s, to_char(r.end_date,'YYYY-MM-DD') AS e, r.start_half AS sh, r.end_half AS eh FROM leave_requests r
      WHERE r.user_id = ANY($1::int[]) AND r.status IN ('Approved','Auto-approved') AND r.end_date >= $2::date ORDER BY r.user_id, r.start_date`, [mine.map(p => p.userId), today]);
  const nx = new Map(next.map(n => [n.user_id, { start: n.s, end: n.e, startHalf: n.sh, endHalf: n.eh }]));
  return {
    scope: v.role === 'admin' ? 'all' : 'team', skills: [...CHANNELS], teams: all.filter(p => p.role === 'tl').map(p => ({ userId: p.userId, name: p.name })),
    people: mine.map(p => { const b = bal.get(p.userId) ?? { balance: 0, held: 0 }; return { userId: p.userId, name: p.name, role: p.role, tlUserId: p.tlUserId, tlName: p.tlName, pattern: patternOn(by.get(p.userId) ?? [], today, cycle), skills: skills.get(p.userId) ?? [], balance: quarter(b.balance), held: quarter(b.held), available: quarter(b.balance - b.held), nextLeave: nx.get(p.userId) ?? null }; }),
  };
}

export async function personDetail(db: Db, v: Viewer, userId: number) {
  assertViewer(v);
  const all = await basePeople(db); const p = all.find(x => x.userId === userId);
  if (!p || !inScope(v, p, false)) throw new HttpError(404, 'Person not found.');
  const today = toIstDate(new Date());
  const { patterns, by, cycle } = await rosterBits(db); const sk = await skillsOf(db); const b = (await balances(db, [userId])).get(userId)!;
  const start = addDays(today, -6); const days = daysBetween(start, addDays(start, 13));
  const assigns = by.get(userId) ?? [];
  const marks = await db.query<ExtraMark>(`SELECT to_char(day,'YYYY-MM-DD') AS day, half, reversed_at FROM roster_extra_marks WHERE user_id = $1 AND day BETWEEN $2 AND $3`, [userId, start, days[days.length - 1]]);
  const lines = await db.query<{ day: string; kind: string; charge: string; state: string }>(
    `SELECT to_char(d.day,'YYYY-MM-DD') AS day, d.kind, d.charge, d.state FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id WHERE r.user_id = $1 AND d.day BETWEEN $2 AND $3 AND d.state <> 'cancelled' AND r.status = ANY($4::text[])`, [userId, start, days[days.length - 1], [...LIVE_STATUSES, ...WAITING]]);
  const hol = new Set((await db.query<{ day: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day FROM holidays WHERE day BETWEEN $1 AND $2`, [start, days[days.length - 1]])).map(h => h.day));
  const ctx = { leave: leaveByDay(lines.map(l => ({ day: l.day, kind: l.kind as 'leave' | 'lop', charge: Number(l.charge), state: l.state as 'upcoming' | 'taken' | 'cancelled' }))), holidays: hol };
  const strip: CellKind[] = days.map(d => (d < ROSTER_START ? 'none' : cellKind(patterns, assigns, marks, d, ctx)));
  const reqs = await db.query<{ leave_id: string; status: string; s: string; e: string; sh: Half; eh: Half; days: string; lop: string }>(
    `SELECT r.leave_id, r.status, to_char(r.start_date,'YYYY-MM-DD') AS s, to_char(r.end_date,'YYYY-MM-DD') AS e, r.start_half AS sh, r.end_half AS eh,
            COALESCE((SELECT SUM(charge) FROM leave_days d WHERE d.leave_id = r.leave_id AND (d.state <> 'cancelled' OR r.status IN ('Cancelled','Auto-cancelled','Cancelled (exit)','Rejected'))), 0) AS days,
            COALESCE((SELECT SUM(charge) FROM leave_days d WHERE d.leave_id = r.leave_id AND d.kind = 'lop' AND (d.state <> 'cancelled' OR r.status IN ('Cancelled','Auto-cancelled','Cancelled (exit)','Rejected'))), 0) AS lop
       FROM leave_requests r WHERE r.user_id = $1 AND r.end_date >= $2::date ORDER BY r.start_date DESC, r.leave_id DESC LIMIT 100`, [userId, addDays(today, -92)]);
  const cur = patternOn(assigns, today, cycle);
  return {
    today, canMark: true, canApplyBehalf: true,
    person: { userId: p.userId, name: p.name, role: p.role, email: p.email, tlUserId: p.tlUserId, tlName: p.tlName, addedOn: toIstDate(new Date(p.createdAt)), pattern: cur, patternLabel: patterns.find(x => x.id === cur)?.label ?? null, offWeekdays: patterns.find(x => x.id === cur)?.off_weekdays ?? [], skills: sk.get(userId) ?? [] },
    balance: quarter(b.balance), held: quarter(b.held), available: quarter(b.balance - b.held),
    requests: reqs.map(r => ({ leave_id: r.leave_id, status: r.status, start_date: r.s, end_date: r.e, start_half: r.sh, end_half: r.eh, days: Number(r.days), lop: Number(r.lop) > 0 })),
    roster: { days, cells: strip }, patterns,
  };
}
