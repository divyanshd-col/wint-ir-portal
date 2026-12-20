import * as XLSX from 'xlsx';
import { query, withTransaction } from '@/lib/cx/db';
import { HttpError } from '@/lib/roster-server';
import { addDays, toIstDate } from '@/lib/ist';
import { cycleOf, isOff, patternOn, type Assignment, type Pattern } from '@/lib/roster';
import { payrollLockAt, payrollMonthOf } from '@/lib/leave-credits';
import { ROLE_LABEL } from '@/lib/leave-people-rules';
import type { Db } from '@/lib/leave-server';

/**
 * The payroll report. A payroll month runs from the 25th to the 24th and is named after the month it ends in (25 Nov to 24 Dec is Dec 2026).
 * It locks at 11:59 pm IST on the 24th. Until then a pull shows the month so far. When it locks the file is frozen (payroll_months), so the
 * file for a locked month never changes: a later change to it comes through as a reversal item in a later month's file.
 * Every pull is written down (payroll_pulls) so HR can see which file was sent. Admins only.
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ADVISORY = 727003; // freezing a month: one at a time
const BACK_MONTHS = 11;   // how far back the list goes (the current month plus this many)

// ── pure helpers (unit-tested) ─────────────────────────────────────────────────────────────────────────────
/** '2026-12' → { from: '2026-11-25', to: '2026-12-24' } */
export function monthRange(key: string): { from: string; to: string } {
  const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  return { from: `${py}-${String(pm).padStart(2, '0')}-25`, to: `${key}-24` };
}
/** '2026-11' → 'Nov 2026' */
export const monthName = (key: string) => `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
/** 'Sat, 25 Oct 2026' for an IST date. */
export const dayLong = (iso: string) => `${WD[new Date(iso + 'T00:00:00Z').getUTCDay()]}, ${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
/** 'Sat, 25 Oct 2026 – Tue, 24 Nov 2026' */
export const rangeLong = (key: string) => { const r = monthRange(key); return `${dayLong(r.from)} – ${dayLong(r.to)}`; };
/** Month keys before `key`, newest first, never before `floor`. */
export function priorMonths(key: string, floor: string, n = BACK_MONTHS): string[] {
  const out: string[] = []; let y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
  for (let i = 0; i < n; i++) {
    m -= 1; if (m === 0) { m = 12; y -= 1; }
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k < floor) break;
    out.push(k);
  }
  return out;
}
export const isLocked = (key: string, now: Date) => now.getTime() >= payrollLockAt(key).getTime();
/** 'Sat, 24 Oct 2026 · 11:59 pm IST' */
export const lockedAtText = (key: string) => `${dayLong(`${key}-24`)} · 11:59 pm IST`;
/** 'Fri, 23 Oct 2026 · 6:10 pm IST' */
export function pulledAtText(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 330 * 60000); const h = d.getUTCHours();
  return `${dayLong(d.toISOString().slice(0, 10))} · ${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'} IST`;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PayRow {
  userId: number; name: string; email: string; role: string;
  lop: number; leaves: number; extra: number; holiday: number; cashOuts: number; fnf: number; adjustments: number;
  teamLast: string | null; orgLast: string | null; paidNotRostered: number; daysWorked: number | null;
}
export const NUMBER_FIELDS = ['lop', 'leaves', 'extra', 'holiday', 'cashOuts', 'fnf', 'adjustments'] as const;
export type NumberField = typeof NUMBER_FIELDS[number];
export const FIELD_LABEL: Record<NumberField, string> = { lop: 'LOP days', leaves: 'Leaves taken', extra: 'Extra days', holiday: 'Holiday credits', cashOuts: 'Cash-outs', fnf: 'Paid in FnF', adjustments: 'Balance adjustments' };
export interface Reversal { month: string; userId: number; name: string; field: NumberField; was: number; now: number; change: number }

/** Days between two last days that are paid but not rostered: after the team last day, up to and including the org last day, inside the month. */
export function paidNotRostered(teamLast: string | null, orgLast: string | null, from: string, to: string): number {
  if (!teamLast || !orgLast || orgLast <= teamLast) return 0;
  const s = addDays(teamLast, 1) > from ? addDays(teamLast, 1) : from;
  const e = orgLast < to ? orgLast : to;
  return e < s ? 0 : Math.round((Date.parse(e) - Date.parse(s)) / 86400000) + 1;
}

/**
 * Changes since a month was frozen, as reversal items. `carried` is what later files already carry (so one change is never carried twice).
 * Quarter-day amounts; anything under a hundredth is noise.
 */
export function diffMonths(month: string, was: PayRow[], now: PayRow[], carried: Reversal[] = []): Reversal[] {
  const out: Reversal[] = [];
  const w = new Map(was.map(r => [r.userId, r])), n = new Map(now.map(r => [r.userId, r]));
  const done = new Map<string, number>();
  for (const c of carried) if (c.month === month) done.set(`${c.userId}:${c.field}`, (done.get(`${c.userId}:${c.field}`) ?? 0) + c.change);
  for (const id of [...new Set([...w.keys(), ...n.keys()])]) {
    const a = w.get(id), b = n.get(id);
    for (const f of NUMBER_FIELDS) {
      const was = a?.[f] ?? 0, cur = b?.[f] ?? 0;
      const change = r2(cur - was - (done.get(`${id}:${f}`) ?? 0));
      if (Math.abs(change) >= 0.01) out.push({ month, userId: id, name: (b ?? a)!.name, field: f, was, now: cur, change });
    }
  }
  return out.sort((x, y) => x.name.localeCompare(y.name) || NUMBER_FIELDS.indexOf(x.field) - NUMBER_FIELDS.indexOf(y.field));
}

// ── building the rows ─────────────────────────────────────────────────────────────────────────────────────────
interface U { user_id: number; name: string; email: string; role: string; level: string | null; status: string; joined: string; last_team: string | null; last_org: string | null }

/** One row per person for a payroll month, from what is recorded now. An open month stops at `today`. */
export async function buildRows(db: Db, key: string, today: string): Promise<PayRow[]> {
  const { from, to } = monthRange(key);
  const upTo = to < today ? to : today;
  const month = `${key}-01`;
  const [users, leave, marks, hol, ledger, patterns, assigns] = await Promise.all([
    db.query<U>(`SELECT u.user_id, u.name, u.email, u.role, u.level, u.status, to_char(COALESCE(u.joined_on, u.created_at::date),'YYYY-MM-DD') AS joined,
                   to_char(u.last_day_team,'YYYY-MM-DD') AS last_team, to_char(u.last_day_org,'YYYY-MM-DD') AS last_org
                 FROM users u WHERE u.platform_domain <> 'pcg' AND u.is_super_admin = FALSE AND u.role IN ('agent','tl','quality') ORDER BY u.name`),
    db.query<{ user_id: number; kind: string; day: string; charge: string }>(
      `SELECT r.user_id, d.kind, to_char(d.day,'YYYY-MM-DD') AS day, d.charge FROM leave_days d JOIN leave_requests r ON r.leave_id = d.leave_id
        WHERE r.status IN ('Approved','Auto-approved','Taken','Cancelled (exit)') AND d.state <> 'cancelled' AND d.day BETWEEN $1::date AND $2::date`, [from, upTo]),
    db.query<{ user_id: number; half: string }>(`SELECT user_id, half FROM roster_extra_marks WHERE reversed_at IS NULL AND day BETWEEN $1::date AND $2::date`, [from, upTo]),
    db.query<{ user_id: number; amount: string }>(
      `SELECT user_id, SUM(amount) AS amount FROM leave_ledger
        WHERE credit_key ~ '^holiday(-rev)?:[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND to_date(right(credit_key, 10), 'YYYY-MM-DD') BETWEEN $1::date AND $2::date GROUP BY user_id`, [from, upTo]),
    db.query<{ user_id: number; entry_type: string; amount: string }>(
      `SELECT user_id, entry_type, SUM(amount) AS amount FROM leave_ledger WHERE payroll_month = $1::date AND entry_type IN ('Cash-out','Adjustment','Paid in FnF') GROUP BY user_id, entry_type`, [month]),
    db.query<Pattern>(`SELECT id, label, off_weekdays, rotates FROM roster_patterns ORDER BY id`),
    db.query<Assignment & { user_id: number }>(`SELECT user_id, id, pattern_id, to_char(effective_from,'YYYY-MM-DD') AS effective_from, cancelled_at FROM roster_assignments WHERE cancelled_at IS NULL`),
  ]);
  const by = <T extends { user_id: number }>(rows: T[]) => { const m = new Map<number, T[]>(); for (const r of rows) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r]); return m; };
  const L = by(leave), X = by(marks), H = new Map(hol.map(h => [h.user_id, Number(h.amount)])), G = by(ledger), A = by(assigns);
  const cycle = cycleOf(patterns);
  const rows: PayRow[] = [];
  for (const u of users) {
    const lines = G.get(u.user_id) ?? [];
    const sum = (t: string) => lines.filter(l => l.entry_type === t).reduce((s, l) => s + Number(l.amount), 0);
    // on the file while still in the team, or in the days between the two last days (those are paid, not rostered)
    const lastDay = u.last_org && (!u.last_team || u.last_org > u.last_team) ? u.last_org : u.last_team;
    const inTeam = u.joined <= upTo && (lastDay ? lastDay >= from : u.status !== 'disabled');
    const mine = L.get(u.user_id) ?? [];
    const extraMarks = X.get(u.user_id) ?? [];
    // anything recorded for the month puts a person on the file, even one who has stopped or not joined: nothing recorded is dropped
    if (!inTeam && !lines.length && !mine.length && !extraMarks.length && !(H.get(u.user_id) ?? 0)) continue;
    const lop = mine.filter(l => l.kind === 'lop').reduce((s, l) => s + Number(l.charge), 0);
    const leaves = mine.filter(l => l.kind === 'leave').reduce((s, l) => s + Number(l.charge), 0);
    const extra = extraMarks.reduce((s, m) => s + (m.half === 'full' ? 1 : 0.5), 0);
    // rostered working days from the later of the 25th and joining, to the earlier of the 24th (or today) and the team last day
    const start = u.joined > from ? u.joined : from, end = u.last_team && u.last_team < upTo ? u.last_team : upTo;
    const mineA = A.get(u.user_id) ?? [];
    let daysWorked: number | null = null; // null: no roster type was known on any day of the month
    if (mineA.length && inTeam) {
      if (start > end) daysWorked = 0; // only the days between the two last days fall in this month
      else {
        let n = 0, known = 0;
        for (let d = start; d <= end; d = addDays(d, 1)) { const t = patternOn(mineA, d, cycle); if (t === null) continue; known += 1; if (!isOff(patterns, t, d)) n += 1; }
        const off = mine.filter(l => l.day >= start && l.day <= end).reduce((s, l) => s + Number(l.charge), 0);
        if (known) daysWorked = Math.max(0, r2(n - off));
      }
    }
    const exit = (u.last_team && u.last_team >= from && u.last_team <= to) || (u.last_org && u.last_org >= from && u.last_org <= to);
    rows.push({
      userId: u.user_id, name: u.name, email: u.email, role: `${ROLE_LABEL[u.role] ?? u.role}${u.role === 'agent' && u.level ? ' ' + u.level : ''}`,
      lop: r2(lop), leaves: r2(leaves), extra: r2(extra), holiday: r2(H.get(u.user_id) ?? 0), cashOuts: r2(-sum('Cash-out')), fnf: r2(-sum('Paid in FnF')), adjustments: r2(sum('Adjustment')),
      teamLast: exit ? u.last_team : null, orgLast: exit ? u.last_org : null, paidNotRostered: exit ? paidNotRostered(u.last_team, u.last_org, from, to) : 0, daysWorked,
    });
  }
  return rows;
}

// ── months: the list, freezing at the lock, the file ──────────────────────────────────────────────────────────
/** The first payroll month there is anything to report: the month of the earliest balance line or leave, never more than a year back. */
async function floorMonth(db: Db, current: string): Promise<string> {
  const r = await db.query<{ d: string | null }>(`SELECT to_char(LEAST((SELECT MIN(entry_at AT TIME ZONE 'Asia/Kolkata')::date FROM leave_ledger), (SELECT MIN(start_date) FROM leave_requests)),'YYYY-MM-DD') AS d`);
  const first = r[0]?.d ? payrollMonthOf(r[0].d) : current;
  return first < current ? first : current;
}
interface Frozen { month: string; rows: PayRow[]; reversals: Reversal[]; locked_at: string }
async function frozenMonths(db: Db): Promise<Frozen[]> {
  const r = await db.query<{ month: string; rows: PayRow[]; reversals: Reversal[]; locked_at: string }>(`SELECT to_char(month,'YYYY-MM') AS month, rows, reversals, locked_at FROM payroll_months ORDER BY month`);
  return r;
}
/** Reversal items a month's file carries: changes to earlier frozen months that no file between them has carried yet. */
export async function reversalsFor(db: Db, key: string, today: string, frozen?: Frozen[]): Promise<Reversal[]> {
  const fr = frozen ?? await frozenMonths(db);
  const out: Reversal[] = [];
  for (const f of fr.filter(x => x.month < key)) {
    const carried = fr.filter(x => x.month > f.month && x.month < key).flatMap(x => x.reversals);
    const now = await buildRows(db, f.month, today);
    out.push(...diffMonths(f.month, f.rows, now, carried));
  }
  return out;
}
/** Freeze every month that has locked and isn't frozen yet (the 12:00 am IST job does it right after the lock; a first look does it if the job missed). */
export async function freezeDue(db: Db, now: Date = new Date()): Promise<string[]> {
  const today = toIstDate(now), current = payrollMonthOf(today);
  const floor = await floorMonth(db, current);
  const have = new Set((await frozenMonths(db)).map(f => f.month));
  const todo = [current, ...priorMonths(current, floor)].filter(k => !have.has(k) && isLocked(k, now)).sort(); // the current month counts in its last minute, between 11:59 pm and midnight on the 24th
  const done: string[] = [];
  for (const k of todo) {
    await withTransaction(async tx => {
      await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
      if ((await tx.query(`SELECT 1 FROM payroll_months WHERE month = $1::date`, [`${k}-01`])).length) return;
      const rows = await buildRows(tx, k, today);
      const reversals = await reversalsFor(tx, k, today);
      await tx.query(`INSERT INTO payroll_months (month, locked_at, rows, reversals) VALUES ($1::date,$2,$3,$4) ON CONFLICT (month) DO NOTHING`, [`${k}-01`, payrollLockAt(k).toISOString(), JSON.stringify(rows), JSON.stringify(reversals)]);
      done.push(k);
    });
  }
  return done;
}

export interface Pull { at: string; atText: string; afterLock: boolean; by: string | null }
export interface MonthItem { key: string; label: string; range: string; state: 'open' | 'locked'; lockedAt: string; lockedAtText: string; pulled: boolean; missed: boolean }
export interface MonthDetail extends MonthItem {
  pulls: Pull[]; total: number; sample: PayRow[]; reversals: number; sampleLimit: number;
}
const SAMPLE = 10;

async function pullsOf(db: Db, key: string): Promise<Pull[]> {
  const r = await db.query<{ at: string; after_lock: boolean; by: string | null }>(
    `SELECT p.pulled_at AS at, p.after_lock, u.name AS by FROM payroll_pulls p LEFT JOIN users u ON u.user_id = p.pulled_by_user_id WHERE p.month = $1::date ORDER BY p.pulled_at DESC`, [`${key}-01`]);
  return r.map(x => ({ at: new Date(x.at).toISOString(), atText: pulledAtText(new Date(x.at).toISOString()), afterLock: x.after_lock, by: x.by }));
}

export async function payrollMonths(db: Db, now: Date = new Date()): Promise<{ today: string; now: string; current: string; months: MonthItem[] }> {
  await freezeDue(db, now);
  const today = toIstDate(now), current = payrollMonthOf(today);
  const floor = await floorMonth(db, current);
  const keys = [current, ...priorMonths(current, floor)];
  const after = new Set((await db.query<{ m: string }>(`SELECT DISTINCT to_char(month,'YYYY-MM') AS m FROM payroll_pulls WHERE after_lock`)).map(x => x.m));
  const months: MonthItem[] = keys.map(k => {
    const locked = isLocked(k, now);
    return { key: k, label: monthName(k), range: rangeLong(k), state: locked ? 'locked' : 'open', lockedAt: payrollLockAt(k).toISOString(), lockedAtText: lockedAtText(k), pulled: after.has(k), missed: locked && !after.has(k) };
  });
  return { today, now: now.toISOString(), current, months };
}

/** A month as the screen shows it: the pulls so far and sample rows. A locked month shows its frozen file. */
export async function monthDetail(db: Db, key: string, now: Date = new Date()): Promise<MonthDetail> {
  const list = await payrollMonths(db, now);
  const item = list.months.find(m => m.key === key);
  if (!item) throw new HttpError(404, 'That payroll month isn’t in the list.');
  const f = item.state === 'locked' ? (await frozenMonths(db)).find(x => x.month === key) : undefined;
  const rows = f ? f.rows : await buildRows(db, key, list.today);
  const reversals = f ? f.reversals : await reversalsFor(db, key, list.today);
  return { ...item, pulls: await pullsOf(db, key), total: rows.length, sample: rows.slice(0, SAMPLE), reversals: reversals.length, sampleLimit: SAMPLE };
}

// ── the file ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const fileName = (key: string) => `CX-payroll-${monthName(key).replace(' ', '-')}.xlsx`;

/** The .xlsx for a month, built from the frozen copy once locked, and the pull is recorded. */
export async function pullMonth(actor: { userId: number; name: string }, key: string, now: Date = new Date()): Promise<{ file: Buffer; name: string; pulledAt: string; afterLock: boolean; people: number; reversals: number }> {
  const list = await payrollMonths({ query }, now);
  const item = list.months.find(m => m.key === key);
  if (!item) throw new HttpError(404, 'That payroll month isn’t in the list.');
  const afterLock = item.state === 'locked';
  const f = afterLock ? (await frozenMonths({ query })).find(x => x.month === key) : undefined;
  const rows = f ? f.rows : await buildRows({ query }, key, list.today);
  const reversals = f ? f.reversals : await reversalsFor({ query }, key, list.today);
  const ins = await query<{ pulled_at: string }>(
    `INSERT INTO payroll_pulls (month, pulled_by_user_id, after_lock, people, reversals) VALUES ($1::date,$2,$3,$4,$5) RETURNING pulled_at`, [`${key}-01`, actor.userId, afterLock, rows.length, reversals.length]);
  const pulledAt = new Date(ins[0].pulled_at).toISOString();
  await query(`INSERT INTO hrms_audit (actor_user_id, action, target_user_id, detail) VALUES ($1,'payroll_pulled',NULL,$2)`, [actor.userId, JSON.stringify({ month: key, afterLock, people: rows.length, reversals: reversals.length })]);
  return { file: workbook(key, item, rows, reversals, pulledAt, actor.name), name: fileName(key), pulledAt, afterLock, people: rows.length, reversals: reversals.length };
}

export const SHEET_COLUMNS = ['Person', 'Email', 'Role', 'LOP days', 'Leaves taken', 'Extra days', 'Holiday credits', 'Cash-outs', 'Paid in FnF', 'Balance adjustments', 'Team last day', 'Org last day', 'Paid, not rostered (days)', 'Days worked'];
export function workbook(key: string, item: MonthItem, rows: PayRow[], reversals: Reversal[], pulledAt: string, by: string): Buffer {
  const wb = XLSX.utils.book_new();
  const data: (string | number)[][] = [SHEET_COLUMNS, ...rows.map(r => [r.name, r.email, r.role, r.lop, r.leaves, r.extra, r.holiday, r.cashOuts, r.fnf, r.adjustments, r.teamLast ? dayLong(r.teamLast) : '', r.orgLast ? dayLong(r.orgLast) : '', r.paidNotRostered, r.daysWorked ?? ''])];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{ wch: 26 }, { wch: 30 }, { wch: 12 }, ...Array(6).fill({ wch: 14 }), { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 22 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, `Payroll ${monthName(key)}`);
  const rv = XLSX.utils.aoa_to_sheet([['Earlier month', 'Person', 'Item', 'Was', 'Now', 'Change'], ...reversals.map(r => [monthName(r.month), r.name, FIELD_LABEL[r.field], r.was, r.now, r.change])]);
  rv['!cols'] = [{ wch: 14 }, { wch: 26 }, { wch: 22 }, { wch: 10 }, { wch: 10 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, rv, 'Reversal items');
  const about = XLSX.utils.aoa_to_sheet([
    ['Payroll month', monthName(key)], ['Period', rangeLong(key)],
    ['Status', item.state === 'open' ? `Open: the month so far, up to ${dayLong(toIstDate(new Date(pulledAt)))}. Send the file pulled after the lock.` : `Locked on ${item.lockedAtText}. This file never changes.`],
    ['Pulled', pulledAtText(pulledAt)], ['Pulled by', by], ['People', rows.length], ['Reversal items', reversals.length],
    ['Days worked', 'Rostered working days minus leave and LOP.'], ['Paid, not rostered', 'Days between the team last day and the org last day.'],
  ]);
  about['!cols'] = [{ wch: 20 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, about, 'About this file');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
