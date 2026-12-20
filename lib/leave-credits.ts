import { withTransaction } from '@/lib/cx/db';
import { addDays, toIstDate } from '@/lib/ist';
import { cycleOf, isOff, patternOn, type Assignment, type Pattern } from '@/lib/roster';
import { LIVE_STATUSES, fmtDayLong, fmtQ, quarter, type Half } from '@/lib/leave';
import type { Db } from '@/lib/leave-server';
import { partMonthCredit } from '@/lib/leave-people-rules';
import { loadPerms } from '@/lib/leave-permissions';
import { permOf } from '@/lib/leave-permissions-rules';

/**
 * Credits: the monthly credit, the holiday extra day, LOP turning into leave, and the 9 am check. Every credit line carries a key
 * (migration 049), and only one line per person per key is allowed, so running anything again only fills gaps.
 */

/** People who earn credits and use leave: the Manager (admin) is outside the leave rules. */
export const CREDIT_ROLES = ['agent', 'tl', 'quality'];
/** Someone added in People management earns from their joining date, even before they have set their password (status 'invited'). */
const ELIGIBLE = `(u.status = 'active' OR (u.status = 'invited' AND u.joined_on IS NOT NULL)) AND u.platform_domain <> 'pcg' AND u.role IN ('agent','tl','quality')`;
/** The day a person starts earning: their joining date, or the day their record was made for people from before joining dates were kept. */
const SINCE = `COALESCE(u.joined_on, u.created_at::date)`;
const WAITING_OR_LIVE = [...LIVE_STATUSES, 'In process', 'Pending for approval'];
const HELD_STATUSES = ['In process', 'Pending for approval', 'Auto-rejected'];
const floorQuarter = (n: number) => Math.floor(n * 4 + 1e-9) / 4;
const days = (n: number) => `${fmtQ(n)} ${Math.abs(n) === 1 ? 'day' : 'days'}`;

// ── pure rules (unit-tested) ────────────────────────────────────────────────────────────────────────────────────────────
/** The monthly credit: the yearly count divided by 12, in quarter days. */
export const monthlyAmount = (yearly: number) => quarter(yearly / 12);
/** The holiday extra day: 1 for a rostered day, less whatever part of the day is leave. Nothing on full leave. */
export const holidayAmount = (leaveCharge: number) => quarter(Math.max(0, 1 - leaveCharge));
/** Payroll runs from the 25th to the 24th and is named after the month it ends in: 25 Nov to 24 Dec is '2026-12'. */
export function payrollMonthOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const mm = d >= 25 ? m + 1 : m;
  const yy = mm > 12 ? y + 1 : y;
  return `${yy}-${String(((mm - 1) % 12) + 1).padStart(2, '0')}`;
}
/** A payroll month locks at 11:59 pm IST on the 24th. */
export const payrollLockAt = (key: string) => new Date(`${key}-24T23:59:00+05:30`);
export const isPayrollLocked = (day: string, now: Date) => now.getTime() >= payrollLockAt(payrollMonthOf(day)).getTime();
export const monthLabel = (period: string) => `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

export interface LopLine { leave_id: string; day: string; charge: number; live: boolean; locked: boolean }
export interface Conversion { leave_id: string; day: string; amount: number; live: boolean }
/**
 * Which LOP turns into leave, earliest date first, as far as the room allows. LOP in a locked payroll month stays LOP.
 * `room` is how much leave can still be taken: balance, less days held, less the negative limit (so -2 with a limit of -2 and a 2.75 credit gives 2.75).
 */
export function planConversion(lines: LopLine[], room: number): Conversion[] {
  let left = Math.max(0, floorQuarter(room));
  const out: Conversion[] = [];
  for (const l of [...lines].sort((a, b) => a.day.localeCompare(b.day) || a.leave_id.localeCompare(b.leave_id))) {
    if (l.locked || left <= 0) continue;
    const x = quarter(Math.min(l.charge, left));
    if (x > 0) { out.push({ leave_id: l.leave_id, day: l.day, amount: x, live: l.live }); left = quarter(left - x); }
  }
  return out;
}

// ── settings ────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function setting(db: Db, key: string): Promise<string | null> {
  const r = await db.query<{ value: string }>(`SELECT value FROM leave_settings WHERE key = $1`, [key]);
  return r[0]?.value ?? null;
}
export async function yearlyLeaveCount(db: Db): Promise<number | null> {
  const n = Number(await setting(db, 'yearly_leave_count'));
  return Number.isFinite(n) && n > 0 ? n : null;
}
async function negativeLimit(db: Db): Promise<number> {
  const n = Number(await setting(db, 'negative_limit'));
  return Number.isFinite(n) ? n : -2;
}

// ── runs ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type RunKind = 'monthly' | 'holiday' | 'conversion' | 'check';
export interface Trigger { by: 'cron' | 'retry' | 'change'; userId?: number | null }
export interface RunOutcome { id: number; kind: RunKind; period: string; due: number; done: number; amount: number | null; status: 'ok' | 'partial' | 'failed'; note: string | null; missing: string[] }

async function record(db: Db, o: Omit<RunOutcome, 'id'>, t: Trigger, detail: unknown = null): Promise<RunOutcome> {
  const r = await db.query<{ id: number }>(
    `INSERT INTO credit_runs (kind, period, due, done, amount, status, note, detail, triggered_by, triggered_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [o.kind, o.period, o.due, o.done, o.amount, o.status, o.note, JSON.stringify(detail ?? { missing: o.missing }), t.by, t.userId ?? null]);
  return { id: Number(r[0].id), ...o };
}
const statusOf = (due: number, done: number): 'ok' | 'partial' => (done >= due ? 'ok' : 'partial');

/** Everyone due this month's credit who doesn't have it yet. People added after the 1st aren't due: they get a part-month credit when they are added. */
async function monthlyMissing(db: Db, period: string): Promise<{ due: number; missing: string[] }> {
  const first = `${period}-01`;
  const due = await db.query<{ c: string }>(`SELECT count(*) AS c FROM users u WHERE ${ELIGIBLE} AND ${SINCE} <= $1::date`, [first]);
  const miss = await db.query<{ name: string }>(
    `SELECT u.name FROM users u WHERE ${ELIGIBLE} AND ${SINCE} <= $1::date
        AND NOT EXISTS (SELECT 1 FROM leave_ledger l WHERE l.user_id = u.user_id AND l.credit_key = $2) ORDER BY u.name`, [first, `monthly:${period}`]);
  return { due: Number(due[0].c), missing: miss.map(m => m.name) };
}

/** The monthly credit for `period` ('2026-12'): yearly count ÷ 12 to everyone who doesn't have it yet. */
export async function runMonthly(db: Db, period: string, t: Trigger): Promise<RunOutcome> {
  const yearly = await yearlyLeaveCount(db);
  if (yearly === null) return record(db, { kind: 'monthly', period, due: 0, done: 0, amount: null, status: 'failed', note: 'The yearly leave count is not set in Controls, so nobody was credited.', missing: [] }, t);
  const amount = monthlyAmount(yearly);
  await db.query(
    `INSERT INTO leave_ledger (user_id, entry_type, amount, description, credit_key)
     SELECT u.user_id, 'Monthly credit', $1, $2, $3 FROM users u WHERE ${ELIGIBLE} AND ${SINCE} <= $4::date
     ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING`,
    [amount, `Monthly credit for ${monthLabel(period)}: ${yearly} days a year ÷ 12`, `monthly:${period}`, `${period}-01`]);
  const { due, missing } = await monthlyMissing(db, period);
  const done = due - missing.length;
  return record(db, { kind: 'monthly', period, due, done, amount, status: statusOf(due, done), note: missing.length ? `${missing.length} ${missing.length === 1 ? 'person' : 'people'} didn’t get the credit: ${missing.join(', ')}.` : null, missing }, t);
}

/**
 * The first credit for someone who joins: the part-month credit (the ordinary monthly credit if they join on the 1st), one line, once.
 * Returns what was credited, or null if they already have it.
 */
export async function creditJoiner(db: Db, userId: number, joinedOn: string, yearly: number, byUserId: number | null): Promise<{ amount: number; key: string } | null> {
  const monthly = monthlyAmount(yearly);
  const pc = partMonthCredit(joinedOn, monthly);
  const period = joinedOn.slice(0, 7);
  const key = pc.full ? `monthly:${period}` : `join:${period}`;
  const desc = pc.full ? `Monthly credit for ${monthLabel(period)}: ${yearly} days a year ÷ 12`
    : `Part-month credit for ${monthLabel(period)}: ${fmtQ(monthly)} × ${pc.left} ÷ ${pc.days} = ${pc.raw}, rounded up to a whole day`;
  const r = await db.query(
    `INSERT INTO leave_ledger (user_id, entry_type, amount, description, credit_key, created_by_user_id) VALUES ($1,'Monthly credit',$2,$3,$4,$5)
     ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING RETURNING id`, [userId, pc.credit, desc, key, byUserId]);
  return r.length ? { amount: pc.credit, key } : null;
}

/** People added with a joining date that has now come, who have no first credit yet. A rerun only fills gaps. */
export async function runJoiners(db: Db, today: string): Promise<{ credited: number }> {
  const yearly = await yearlyLeaveCount(db);
  if (yearly === null) return { credited: 0 };
  const rows = await db.query<{ user_id: number; joined_on: string }>(
    `SELECT u.user_id, to_char(u.joined_on, 'YYYY-MM-DD') AS joined_on FROM users u
      WHERE ${ELIGIBLE} AND u.joined_on IS NOT NULL AND u.joined_on <= $1::date AND u.joined_on >= $2::date ORDER BY u.joined_on, u.user_id`, [today, `${today.slice(0, 7)}-01`]);
  let credited = 0;
  for (const r of rows) if (await creditJoiner(db, r.user_id, r.joined_on, yearly, null)) credited++;
  return { credited };
}

/**
 * The yearly count changed in the middle of a month whose credit has already run: add (or take back) the difference for that month,
 * so the new count ÷ 12 applies from this month. Earlier months stay as they were.
 */
export async function topUpMonthly(db: Db, period: string, yearly: number, byUserId: number | null): Promise<number> {
  const amount = monthlyAmount(yearly);
  const have = await db.query<{ user_id: number; total: string; tops: string }>(
    `SELECT l.user_id, SUM(l.amount) AS total, COUNT(*) FILTER (WHERE l.credit_key LIKE 'monthly-top:%') AS tops
       FROM leave_ledger l JOIN users u ON u.user_id = l.user_id
      WHERE (l.credit_key = $1 OR l.credit_key LIKE $2) AND ${ELIGIBLE} GROUP BY l.user_id`, [`monthly:${period}`, `monthly-top:${period}:%`]);
  let n = 0;
  for (const h of have) {
    const diff = quarter(amount - Number(h.total));
    if (diff === 0) continue;
    await db.query(`INSERT INTO leave_ledger (user_id, entry_type, amount, description, credit_key, created_by_user_id) VALUES ($1,'Monthly credit',$2,$3,$4,$5)`,
      [h.user_id, diff, `Monthly credit for ${monthLabel(period)} now ${yearly} days a year ÷ 12 (${diff > 0 ? '+' : ''}${fmtQ(diff)} on what was credited)`, `monthly-top:${period}:${Number(h.tops) + 1}`, byUserId]);
    n++;
  }
  return n;
}

interface HolidayRow { user_id: number; name: string; amount: number; state: 'credit' | 'week-off' | 'leave' | 'no-roster' }
/** Who is due the extra day for a holiday, from the roster and leave as they are now. */
export async function holidayDue(db: Db, day: string): Promise<HolidayRow[]> {
  const people = await db.query<{ user_id: number; name: string }>(`SELECT u.user_id, u.name FROM users u WHERE ${ELIGIBLE} AND ${SINCE} <= $1::date ORDER BY u.name`, [day]);
  const patterns = await db.query<Pattern>(`SELECT id, label, off_weekdays, rotates FROM roster_patterns`);
  const cycle = cycleOf(patterns);
  const assigns = await db.query<Assignment & { user_id: number }>(`SELECT user_id, pattern_id, to_char(effective_from,'YYYY-MM-DD') AS effective_from FROM roster_assignments WHERE cancelled_at IS NULL`);
  const byUser = new Map<number, Assignment[]>(); for (const a of assigns) (byUser.get(a.user_id) ?? byUser.set(a.user_id, []).get(a.user_id)!).push(a);
  const leave = await db.query<{ user_id: number; c: string }>(
    `SELECT r.user_id, SUM(d.charge) AS c FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id
      WHERE d.day = $1::date AND d.state <> 'cancelled' AND r.status = ANY($2::text[]) GROUP BY r.user_id`, [day, WAITING_OR_LIVE]);
  const charge = new Map(leave.map(l => [l.user_id, Number(l.c)]));
  return people.map(p => {
    const type = patternOn(byUser.get(p.user_id) ?? [], day, cycle);
    if (type === null) return { user_id: p.user_id, name: p.name, amount: 0, state: 'no-roster' as const };
    if (isOff(patterns, type, day)) return { user_id: p.user_id, name: p.name, amount: 0, state: 'week-off' as const };
    const amount = holidayAmount(charge.get(p.user_id) ?? 0);
    return { user_id: p.user_id, name: p.name, amount, state: amount > 0 ? 'credit' as const : 'leave' as const };
  });
}

/** The extra day for one holiday: +1 for a rostered day, +0.5 on half leave, nothing on a week-off or full leave. */
export async function runHoliday(db: Db, day: string, t: Trigger): Promise<RunOutcome> {
  const hol = await db.query<{ name: string }>(`SELECT name FROM holidays WHERE day = $1::date`, [day]);
  if (!hol[0]) return record(db, { kind: 'holiday', period: day, due: 0, done: 0, amount: null, status: 'failed', note: `${fmtDayLong(day)} is not in the holiday list.`, missing: [] }, t);
  const rows = (await holidayDue(db, day)).filter(r => r.state === 'credit');
  for (const r of rows) {
    await db.query(
      `INSERT INTO leave_ledger (user_id, entry_type, amount, description, credit_key) VALUES ($1,'Holiday credit',$2,$3,$4) ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING`,
      [r.user_id, r.amount, `Holiday credit: ${hol[0].name}, ${fmtDayLong(day)}${r.amount < 1 ? ' (half day)' : ''}`, `holiday:${day}`]);
  }
  const have = await db.query<{ user_id: number }>(`SELECT user_id FROM leave_ledger WHERE credit_key = $1`, [`holiday:${day}`]);
  const got = new Set(have.map(h => h.user_id));
  const missing = rows.filter(r => !got.has(r.user_id)).map(r => r.name);
  return record(db, { kind: 'holiday', period: day, due: rows.length, done: rows.length - missing.length, amount: null, status: statusOf(rows.length, rows.length - missing.length),
    note: missing.length ? `${missing.length} didn’t get it: ${missing.join(', ')}.` : `For people rostered on ${fmtDayLong(day)}. Week-offs and full-day leave get nothing.`, missing }, t);
}

/** A holiday was deleted after its credits ran: take them back, even if that goes below the negative limit. */
export async function reverseHoliday(db: Db, day: string, byUserId: number | null): Promise<{ reversed: number; below: string[] }> {
  const lines = await db.query<{ user_id: number; amount: string; name: string }>(
    `SELECT l.user_id, l.amount, u.name FROM leave_ledger l JOIN users u ON u.user_id = l.user_id
      WHERE l.credit_key = $1 AND NOT EXISTS (SELECT 1 FROM leave_ledger r WHERE r.user_id = l.user_id AND r.credit_key = $2)`, [`holiday:${day}`, `holiday-rev:${day}`]);
  const limit = await negativeLimit(db);
  const below: string[] = [];
  for (const l of lines) {
    const bal = Number((await db.query<{ b: string }>(`SELECT COALESCE(SUM(amount),0) AS b FROM leave_ledger WHERE user_id = $1`, [l.user_id]))[0].b);
    await db.query(`INSERT INTO leave_ledger (user_id, entry_type, amount, description, credit_key, created_by_user_id) VALUES ($1,'Holiday deleted, credit reversed',$2,$3,$4,$5) ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING`,
      [l.user_id, -Number(l.amount), `Holiday on ${fmtDayLong(day)} was deleted, so its credit was taken back`, `holiday-rev:${day}`, byUserId]);
    if (bal - Number(l.amount) < limit) below.push(l.name);
  }
  return { reversed: lines.length, below };
}

// ── LOP turning into leave ──────────────────────────────────────────────────────────────────────────────────────────────
export interface ConversionSummary { people: number; days: number; requestsRechecked: number }

/**
 * New balance arrived (a credit, an extra day, a positive adjustment): LOP not yet in a locked payroll month becomes leave,
 * earliest date first, as far as the balance and the negative limit allow. Approved LOP is debited; LOP still waiting just changes kind.
 * A request that went to the TL only because of LOP, and has none left, goes back through the system check.
 */
export async function convertLop(userIds: number[] | null, t: Trigger): Promise<ConversionSummary> {
  const sum: ConversionSummary = { people: 0, days: 0, requestsRechecked: 0 };
  const cands = await withTransaction(async tx => tx.query<{ user_id: number }>(
    `SELECT DISTINCT r.user_id FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id
      WHERE d.kind = 'lop' AND d.state <> 'cancelled' AND r.status = ANY($1::text[]) AND ($2::int[] IS NULL OR r.user_id = ANY($2::int[]))`,
    [[...LIVE_STATUSES, 'Pending for approval'], userIds]));
  for (const c of cands) {
    await withTransaction(async tx => {
      await tx.query(`SELECT pg_advisory_xact_lock(727001)`); // decisions and conversions happen one at a time
      await tx.query(`SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE`, [c.user_id]);
      const lines = await tx.query<{ leave_id: string; day: string; half: Half; charge: string; state: string; status: string }>(
        `SELECT d.leave_id, to_char(d.day,'YYYY-MM-DD') AS day, d.half, d.charge, d.state, r.status FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id
          WHERE r.user_id = $1 AND d.kind = 'lop' AND d.state <> 'cancelled' AND r.status = ANY($2::text[]) ORDER BY d.day, d.leave_id FOR UPDATE OF d, r`, [c.user_id, [...LIVE_STATUSES, 'Pending for approval']]);
      if (!lines.length) return;
      const bal = Number((await tx.query<{ b: string }>(`SELECT COALESCE(SUM(amount),0) AS b FROM leave_ledger WHERE user_id = $1`, [c.user_id]))[0].b);
      const held = Number((await tx.query<{ h: string }>(
        `SELECT COALESCE(SUM(d.charge),0) AS h FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id WHERE r.user_id = $1 AND d.kind = 'leave' AND d.state <> 'cancelled' AND r.status = ANY($2::text[])`, [c.user_id, HELD_STATUSES]))[0].h);
      const room = bal - held - await negativeLimit(tx);
      const now = new Date();
      const status = new Map(lines.map(l => [l.leave_id, l.status]));
      const plan = planConversion(lines.map(l => ({ leave_id: l.leave_id, day: l.day, charge: Number(l.charge), live: (LIVE_STATUSES as readonly string[]).includes(l.status), locked: isPayrollLocked(l.day, now) })), room);
      if (!plan.length) return;
      const touched = new Set<string>();
      for (const p of plan) {
        const line = lines.find(l => l.leave_id === p.leave_id && l.day === p.day)!;
        if (p.amount >= Number(line.charge)) await tx.query(`DELETE FROM leave_days WHERE leave_id = $1 AND day = $2::date AND kind = 'lop'`, [p.leave_id, p.day]);
        else await tx.query(`UPDATE leave_days SET charge = charge - $3 WHERE leave_id = $1 AND day = $2::date AND kind = 'lop'`, [p.leave_id, p.day, p.amount]);
        await tx.query(`INSERT INTO leave_days (leave_id, day, kind, half, state, charge) VALUES ($1,$2::date,'leave',$3,$4,$5) ON CONFLICT (leave_id, day, kind) DO UPDATE SET charge = leave_days.charge + EXCLUDED.charge`,
          [p.leave_id, p.day, line.half, line.state, p.amount]);
        if (p.live) await tx.query(`INSERT INTO leave_ledger (user_id, entry_type, amount, leave_id, description) VALUES ($1,'LOP converted to leave',$2,$3,$4)`,
          [c.user_id, -p.amount, p.leave_id, `${days(p.amount)} of LOP on ${fmtDayLong(p.day)} turned into leave, earliest date first`]);
        await tx.query(`INSERT INTO leave_events (leave_id, actor_user_id, event, text) VALUES ($1, NULL, 'lop_converted', $2)`,
          [p.leave_id, `${days(p.amount)} of LOP on ${fmtDayLong(p.day)} turned into leave: new balance arrived.`]);
        touched.add(p.leave_id); sum.days = quarter(sum.days + p.amount);
      }
      sum.people++;
      for (const id of touched) {
        if (status.get(id) !== 'Pending for approval') continue;
        const left = await tx.query<{ c: string }>(`SELECT count(*) AS c FROM leave_days WHERE leave_id = $1 AND kind = 'lop' AND state <> 'cancelled'`, [id]);
        const sentForLop = await tx.query(`SELECT 1 FROM leave_requests r WHERE r.leave_id = $1 AND r.with_level = 'tl' AND NOT r.sent_to_tl AND EXISTS (SELECT 1 FROM leave_events e WHERE e.leave_id = r.leave_id AND e.event = 'sent' AND e.text ILIKE '%LOP%')`, [id]);
        if (Number(left[0].c) === 0 && sentForLop.length) {
          await tx.query(`UPDATE leave_requests SET status = 'In process', window_ends_at = NOW() - interval '1 second', with_level = NULL, with_since = NULL, holds_spot = TRUE WHERE leave_id = $1`, [id]);
          await tx.query(`INSERT INTO leave_events (leave_id, actor_user_id, event, text) VALUES ($1, NULL, 'in_process', 'All of the LOP turned into leave, so the system checks the request again.')`, [id]);
          sum.requestsRechecked++;
        }
      }
    });
  }
  if (cands.length || t.by !== 'cron') {
    await withTransaction(async tx => record(tx, { kind: 'conversion', period: toIstDate(new Date()), due: cands.length, done: cands.length, amount: null, status: 'ok',
      note: sum.days > 0 ? `${days(sum.days)} of LOP turned into leave for ${sum.people} ${sum.people === 1 ? 'person' : 'people'}, earliest date first.` : 'No LOP could be turned into leave: no balance to convert with.', missing: [] }, t, { people: sum.people, days: sum.days, rechecked: sum.requestsRechecked }));
  }
  return sum;
}

// ── the 9 am check ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function adminIds(db: Db): Promise<number[]> {
  const r = await db.query<{ user_id: number }>(`SELECT user_id FROM users WHERE role = 'admin' AND status = 'active' AND platform_domain <> 'pcg'`);
  return r.map(a => a.user_id);
}
const dayLabel = (iso: string) => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}`; };

/**
 * 9:00 am IST: did everyone due a credit get one? If not, fill the gaps and check again. Still short: alert HR, the Sr TL and the Manager
 * (every admin) once a day, with a Retry button. Holidays of the last week are checked too.
 */
export async function creditCheck(db: Db, t: Trigger): Promise<RunOutcome> {
  const today = toIstDate(new Date());
  const period = today.slice(0, 7);
  const yearly = await yearlyLeaveCount(db);
  const problems: string[] = [];
  let due = 0, done = 0;
  if (yearly === null) problems.push('The yearly leave count is not set in Controls.');
  else {
    let m = await monthlyMissing(db, period);
    if (m.missing.length) { await runMonthly(db, period, { by: 'retry', userId: t.userId }); m = await monthlyMissing(db, period); }
    due += m.due; done += m.due - m.missing.length;
    if (m.missing.length) problems.push(`${m.missing.length} ${m.missing.length === 1 ? 'person' : 'people'} didn’t get their monthly credit.`);
  }
  const hols = await db.query<{ day: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day FROM holidays WHERE day < $1::date AND day >= $2::date ORDER BY day`, [today, addDays(today, -7)]);
  for (const h of hols) {
    const have = async () => new Set((await db.query<{ user_id: number }>(`SELECT user_id FROM leave_ledger WHERE credit_key = $1`, [`holiday:${h.day}`])).map(x => x.user_id));
    let need = (await holidayDue(db, h.day)).filter(r => r.state === 'credit'); let got = await have();
    if (need.some(r => !got.has(r.user_id))) { await runHoliday(db, h.day, { by: 'retry', userId: t.userId }); got = await have(); need = (await holidayDue(db, h.day)).filter(r => r.state === 'credit'); }
    const miss = need.filter(r => !got.has(r.user_id));
    due += need.length; done += need.length - miss.length;
    if (miss.length) problems.push(`${miss.length} didn’t get the ${dayLabel(h.day)} holiday credit.`);
  }
  await convertLop(null, { by: 'retry', userId: t.userId }); // the 12:05 check: anyone credited whose LOP should have converted
  const ok = problems.length === 0;
  const note = `Credit check, 9:00 am IST: ${dayLabel(today)}, ${done} of ${due} credited.${ok ? ' Everyone due a credit got one.' : ' ' + problems.join(' ') + ' Retry only fills the gaps, so nobody is credited twice.'}`;
  const out = await record(db, { kind: 'check', period, due, done, amount: null, status: ok ? 'ok' : 'partial', note, missing: [] }, t, { problems });
  if (ok) await db.query(`UPDATE notifications SET acked_at = NOW(), read_at = COALESCE(read_at, NOW()) WHERE kind = 'credit_alert' AND acked_at IS NULL`);
  else {
    const already = await db.query(`SELECT 1 FROM notifications WHERE kind = 'credit_alert' AND acked_at IS NULL AND created_at::date = CURRENT_DATE`);
    if (!already.length && permOf(await loadPerms(db), 'admin', 'credit_alerts')) for (const uid of await adminIds(db)) await db.query(`INSERT INTO notifications (user_id, text, kind) VALUES ($1,$2,'credit_alert')`, [uid, note]);
  }
  return out;
}

/** Retry from the Credit status page or the alert: fill the gaps for that run, then check again. */
export async function retryCredits(db: Db, userId: number): Promise<RunOutcome> {
  const today = toIstDate(new Date());
  await runMonthly(db, today.slice(0, 7), { by: 'retry', userId });
  const hols = await db.query<{ day: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day FROM holidays WHERE day < $1::date AND day >= $2::date`, [today, addDays(today, -7)]);
  for (const h of hols) await runHoliday(db, h.day, { by: 'retry', userId });
  await convertLop(null, { by: 'retry', userId });
  return creditCheck(db, { by: 'retry', userId });
}

/** The cron: holiday credit, then monthly credit (on the 1st), then LOP conversion: the order the rules ask for. */
export async function runDaily(db: Db, step: 'credit' | 'convert' | 'check'): Promise<Record<string, unknown>> {
  const today = toIstDate(new Date());
  const t: Trigger = { by: 'cron' };
  if (step === 'check') return { check: await creditCheck(db, t) };
  if (step === 'convert') return { converted: await convertLop(null, t) };
  const out: Record<string, unknown> = {};
  const hols = await db.query<{ day: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day FROM holidays WHERE day < $1::date AND day >= $2::date ORDER BY day`, [today, addDays(today, -7)]);
  out.holidays = [];
  for (const h of hols) (out.holidays as unknown[]).push(await runHoliday(db, h.day, t)); // a rerun only fills gaps
  if (today.endsWith('-01')) out.monthly = await runMonthly(db, today.slice(0, 7), t);
  out.joiners = await runJoiners(db, today); // people whose joining date has come get their first credit
  out.converted = await convertLop(null, t);
  return out;
}

// ── the Credit status page ──────────────────────────────────────────────────────────────────────────────────────────────
export interface CreditStatus {
  yearly: number | null; period: string;
  check: (RunOutcome & { run_at: string }) | null;
  runs: { monthly: (RunOutcome & { run_at: string }) | null; conversion: (RunOutcome & { run_at: string }) | null; holiday: (RunOutcome & { run_at: string; holidayName: string | null }) | null };
  holiday: { day: string; name: string } | null;
  people: { userId: number; name: string; role: string; tlName: string | null; monthly: { state: 'credited' | 'missing'; amount: number | null; at: string | null }; holiday: { state: 'credited' | 'week-off' | 'leave' | 'missing' | 'none'; amount: number | null } | null }[];
}

export async function creditStatus(db: Db): Promise<CreditStatus> {
  const today = toIstDate(new Date());
  const latest = async (kind: RunKind) => {
    const r = await db.query<{ id: number; kind: RunKind; period: string; run_at: string; due: number; done: number; amount: string | null; status: 'ok' | 'partial' | 'failed'; note: string | null }>(
      `SELECT id, kind, period, run_at, due, done, amount, status, note FROM credit_runs WHERE kind = $1 ORDER BY run_at DESC, id DESC LIMIT 1`, [kind]);
    return r[0] ? { ...r[0], id: Number(r[0].id), amount: r[0].amount === null ? null : Number(r[0].amount), missing: [] as string[] } : null;
  };
  const [monthly, conversion, holiday, check] = await Promise.all([latest('monthly'), latest('conversion'), latest('holiday'), latest('check')]);
  const period = monthly?.period ?? today.slice(0, 7);
  const hol = holiday ? (await db.query<{ day: string; name: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day, name FROM holidays WHERE day = $1::date`, [holiday.period]))[0] ?? null : null;
  const people = await db.query<{ user_id: number; name: string; role: string; tl_name: string | null; m_amount: string | null; m_at: string | null; h_amount: string | null }>(
    `SELECT u.user_id, u.name, u.role,
            (SELECT t.name FROM reporting_lines l JOIN users t ON t.user_id = l.tl_user_id WHERE l.user_id = u.user_id ORDER BY l.effective_from DESC LIMIT 1) AS tl_name,
            (SELECT SUM(amount) FROM leave_ledger l WHERE l.user_id = u.user_id AND l.credit_key = $1) AS m_amount,
            (SELECT MIN(entry_at) FROM leave_ledger l WHERE l.user_id = u.user_id AND l.credit_key = $1) AS m_at,
            (SELECT SUM(amount) FROM leave_ledger l WHERE l.user_id = u.user_id AND l.credit_key = $2) AS h_amount
       FROM users u WHERE ${ELIGIBLE} AND ${SINCE} <= $3::date ORDER BY u.name`, [`monthly:${period}`, hol ? `holiday:${hol.day}` : 'none', `${period}-01`]);
  const due = hol ? new Map((await holidayDue(db, hol.day)).map(r => [r.user_id, r])) : new Map<number, HolidayRow>();
  return {
    yearly: await yearlyLeaveCount(db), period,
    check: check && { ...check, run_at: check.run_at }, runs: { monthly, conversion, holiday: holiday && { ...holiday, holidayName: hol?.name ?? null } },
    holiday: hol,
    people: people.map(p => {
      const d = due.get(p.user_id);
      return {
        userId: p.user_id, name: p.name, role: p.role, tlName: p.tl_name,
        monthly: p.m_amount === null ? { state: 'missing' as const, amount: null, at: null } : { state: 'credited' as const, amount: Number(p.m_amount), at: p.m_at },
        holiday: !hol ? null : p.h_amount !== null ? { state: 'credited' as const, amount: Number(p.h_amount) } : d?.state === 'credit' ? { state: 'missing' as const, amount: null } : d?.state === 'week-off' ? { state: 'week-off' as const, amount: null } : d?.state === 'leave' ? { state: 'leave' as const, amount: null } : { state: 'none' as const, amount: null },
      };
    }),
  };
}
