import { HttpError, audit } from '@/lib/roster-server';
import { toIstDate } from '@/lib/ist';
import { reasonTooLong } from '@/lib/roster';
import { fmtDayLong, fmtQ } from '@/lib/leave';
import { holidayDue, reverseHoliday, runHoliday, topUpMonthly } from '@/lib/leave-credits';
import { parseRouting } from '@/lib/leave-rules';
import type { Db } from '@/lib/leave-server';

/**
 * Controls: every setting in one place. Changes are made by admins (HR, the Sr TL and the Manager), need a reason, and go into the change log
 * (hrms_audit): one row per value that changed, with the old and the new value.
 */

export interface NumberSetting { key: string; label: string; min: number; max: number; step: number }
export const NUMBER_SETTINGS: NumberSetting[] = [
  { key: 'yearly_leave_count', label: 'Yearly leave count', min: 1, max: 365, step: 0.25 },
  { key: 'negative_limit', label: 'Negative balance limit', min: -30, max: 0, step: 0.25 },
  { key: 'notice_band_1_length', label: 'Notice band 1 length', min: 1, max: 60, step: 1 },
  { key: 'notice_band_1_days', label: 'Notice band 1 notice', min: 0, max: 120, step: 1 },
  { key: 'notice_band_2_length', label: 'Notice band 2 length', min: 1, max: 60, step: 1 },
  { key: 'notice_band_2_days', label: 'Notice band 2 notice', min: 0, max: 120, step: 1 },
  { key: 'notice_band_3_days', label: 'Notice band 3 notice', min: 0, max: 120, step: 1 },
  { key: 'threshold_1', label: 'Threshold 1', min: 1, max: 60, step: 1 },
  { key: 'threshold_2', label: 'Threshold 2', min: 1, max: 60, step: 1 },
  { key: 'threshold_3', label: 'Threshold 3', min: 1, max: 60, step: 1 },
  { key: 'max_length', label: 'Maximum length', min: 1, max: 90, step: 1 },
  { key: 'reminder_days', label: 'Reminder days', min: 1, max: 30, step: 1 },
];
const BY_KEY = new Map(NUMBER_SETTINGS.map(s => [s.key, s]));
export const LIMIT_ROLES = ['agent', 'tl'] as const;
export type LimitRole = (typeof LIMIT_ROLES)[number];
export interface LimitCell { role: LimitRole; weekday: number; half: 'first' | 'second'; value: number }
export interface Routing { agent: { before: 'tl' | 'admin'; after: 'admin' | 'tl' } }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Checks one number against its limits and step. Returns an error message or null. */
export function validateNumber(key: string, v: unknown): string | null {
  const s = BY_KEY.get(key);
  if (!s) return `Unknown setting ${String(key).slice(0, 40)}.`;
  if (!isNum(v)) return `${s.label} must be a number.`;
  if (v < s.min || v > s.max) return `${s.label} must be between ${s.min} and ${s.max}.`;
  if (Math.abs(v / s.step - Math.round(v / s.step)) > 1e-9) return `${s.label} must be in steps of ${s.step}.`;
  return null;
}
/** The rules between settings: bands grow, thresholds grow, nothing is longer than the maximum. Returns an error message or null. */
export function validateRelations(v: Record<string, number>): string | null {
  const g = (k: string) => v[k];
  if (isNum(g('notice_band_1_length')) && isNum(g('notice_band_2_length')) && g('notice_band_1_length') >= g('notice_band_2_length')) return 'Notice band 1 must be shorter than band 2.';
  if (isNum(g('notice_band_1_days')) && isNum(g('notice_band_2_days')) && g('notice_band_1_days') > g('notice_band_2_days')) return 'Band 2 can’t need less notice than band 1.';
  if (isNum(g('notice_band_2_days')) && isNum(g('notice_band_3_days')) && g('notice_band_2_days') > g('notice_band_3_days')) return 'Band 3 can’t need less notice than band 2.';
  if (isNum(g('threshold_1')) && isNum(g('threshold_2')) && g('threshold_1') > g('threshold_2')) return 'Threshold 1 can’t be above threshold 2.';
  if (isNum(g('threshold_2')) && isNum(g('threshold_3')) && g('threshold_2') > g('threshold_3')) return 'Threshold 2 can’t be above threshold 3.';
  if (isNum(g('threshold_3')) && isNum(g('max_length')) && g('threshold_3') > g('max_length')) return 'Threshold 3 can’t be above the maximum length.';
  if (isNum(g('threshold_2')) && isNum(g('max_length')) && g('threshold_2') > g('max_length')) return 'Threshold 2 can’t be above the maximum length.';
  return null;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const limitLabel = (role: LimitRole, weekday: number, half: string) => `${role === 'agent' ? 'Agent' : 'TL'} daily limit · ${WD[weekday]}, ${half} half`;
const show = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Number.isInteger(n) ? String(n) : fmtQ(n));

export interface HolidayItem { day: string; name: string; rostered: number; credited: boolean; creditedOn: string | null }
export interface ControlsData {
  settings: Record<string, number | null>;
  routing: Routing;
  limits: LimitCell[];
  holidays: HolidayItem[];
  credit: { note: string | null; status: string | null };
  log: { at: string; who: string; what: string; old: string; new: string; reason: string }[];
}

export async function loadControls(db: Db): Promise<ControlsData> {
  const rows = await db.query<{ key: string; value: string }>(`SELECT key, value FROM leave_settings`);
  const raw = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const settings: Record<string, number | null> = {};
  for (const s of NUMBER_SETTINGS) { const n = Number(raw[s.key]); settings[s.key] = raw[s.key] !== undefined && raw[s.key].trim() !== '' && Number.isFinite(n) ? n : null; }
  const r = parseRouting(raw.approval_routing);
  const lim = await db.query<{ role: LimitRole; weekday: number; half: 'first' | 'second'; max_off: number }>(`SELECT role, weekday, half, max_off FROM limits_by_role WHERE role = ANY($1::text[]) ORDER BY role, weekday, half`, [[...LIMIT_ROLES]]);
  const hol = await db.query<{ day: string; name: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day, name FROM holidays ORDER BY day`);
  const credited = new Map((await db.query<{ k: string; n: string; at: string }>(`SELECT credit_key AS k, COUNT(*) AS n, MIN(entry_at) AS at FROM leave_ledger WHERE credit_key LIKE 'holiday:%' GROUP BY credit_key`)).map(c => [c.k, c]));
  const holidays: HolidayItem[] = [];
  for (const h of hol) {
    const due = await holidayDue(db, h.day);
    const c = credited.get(`holiday:${h.day}`);
    holidays.push({ day: h.day, name: h.name, rostered: due.filter(d => d.state === 'credit' || d.state === 'leave').length, credited: !!c, creditedOn: c ? toIstDate(new Date(c.at)) : null });
  }
  const check = (await db.query<{ note: string | null; status: string }>(`SELECT note, status FROM credit_runs WHERE kind = 'check' ORDER BY run_at DESC, id DESC LIMIT 1`))[0];
  const log = await controlsLog(db);
  return { settings, routing: { agent: { before: r.routingBefore, after: r.routingAfter } }, limits: lim.map(l => ({ role: l.role, weekday: l.weekday, half: l.half, value: l.max_off })), holidays, credit: { note: check?.note ?? null, status: check?.status ?? null }, log };
}

export async function controlsLog(db: Db) {
  const rows = await db.query<{ ts: string; who: string | null; role: string | null; action: string; detail: { what?: string; old?: string; new?: string; reason?: string } | null }>(
    `SELECT a.ts, u.name AS who, u.role, a.action, a.detail FROM hrms_audit a LEFT JOIN users u ON u.user_id = a.actor_user_id
      WHERE a.action IN ('control_changed','holiday_added','holiday_deleted') ORDER BY a.ts DESC, a.id DESC LIMIT 300`);
  const roleName = (r: string | null) => (r === 'admin' ? 'Admin' : r === 'tl' ? 'Team lead' : r === 'quality' ? 'QA analyst' : r ? 'Agent' : '');
  return rows.map(r => ({
    at: r.ts, who: r.who ? `${r.who} (${roleName(r.role)})` : 'System', what: r.detail?.what ?? r.action, old: r.detail?.old ?? '–', new: r.detail?.new ?? '–', reason: r.detail?.reason ?? '',
  }));
}

export interface SaveInput { settings?: Record<string, unknown>; routing?: unknown; limits?: unknown; base?: Record<string, unknown>; reason?: unknown }
export interface Actor { userId: number }

/** The reason box on every change: required, and not longer than the box allows. */
export function cleanReason(v: unknown): string {
  const r = typeof v === 'string' ? v.trim() : '';
  if (!r) throw new HttpError(400, 'A reason is required.');
  const long = reasonTooLong(r); if (long) throw new HttpError(400, long);
  return r;
}

/**
 * Saves a change to the numbers, the routing or the daily limits, all or nothing. `base` carries the old values the screen was showing:
 * if someone else changed one in the meantime, nothing is saved ("This changed, please refresh").
 */
export async function saveControls(tx: Db, actor: Actor, input: SaveInput): Promise<{ changed: number; toppedUp: number }> {
  const reason = cleanReason(input.reason);
  await tx.query(`SELECT pg_advisory_xact_lock(727002)`); // saves go one at a time, so the old values checked below are the real ones
  const cur = await loadControls(tx);
  const log: { what: string; old: string; new: string }[] = [];
  const nextSettings: Record<string, number> = {};
  for (const k of Object.keys(cur.settings)) if (cur.settings[k] !== null) nextSettings[k] = cur.settings[k] as number;
  const upserts: [string, string][] = [];
  let newYearly: number | null = null;

  for (const [key, val] of Object.entries(input.settings ?? {})) {
    const err = validateNumber(key, val); if (err) throw new HttpError(400, err);
    const v = val as number; const old = cur.settings[key];
    if (old === v) continue;
    if (input.base && key in input.base && input.base[key] !== old) throw new HttpError(409, 'This changed, please refresh.');
    nextSettings[key] = v; upserts.push([key, String(v)]);
    log.push({ what: BY_KEY.get(key)!.label, old: show(old), new: show(v) });
    if (key === 'yearly_leave_count') newYearly = v;
  }
  const rel = validateRelations(nextSettings); if (rel) throw new HttpError(400, rel);

  if (input.routing !== undefined) {
    const a = (input.routing as { agent?: { before?: unknown; after?: unknown } } | null)?.agent;
    if (!a || !['tl', 'admin'].includes(String(a.before)) || !['tl', 'admin'].includes(String(a.after))) throw new HttpError(400, 'Pick who approves before and after the date.');
    const next = { before: a.before as 'tl' | 'admin', after: a.after as 'admin' | 'tl' };
    const old = cur.routing.agent;
    if (next.before !== old.before || next.after !== old.after) {
      const base = (input.base as { routing?: unknown } | undefined)?.routing as { before?: string; after?: string } | undefined;
      if (base && (base.before !== old.before || base.after !== old.after)) throw new HttpError(409, 'This changed, please refresh.');
      const label = (x: string) => (x === 'tl' ? 'TL, or an admin' : 'Admin only');
      if (next.before !== old.before) log.push({ what: 'Approval routing · Agent, before the date', old: label(old.before), new: label(next.before) });
      if (next.after !== old.after) log.push({ what: 'Approval routing · Agent, after the date', old: label(old.after), new: label(next.after) });
      upserts.push(['approval_routing', JSON.stringify({ agent: next })]);
    }
  }

  const limitWrites: LimitCell[] = [];
  if (input.limits !== undefined) {
    if (!Array.isArray(input.limits)) throw new HttpError(400, 'Invalid request.');
    for (const c of input.limits as Partial<LimitCell>[]) {
      if (!c || !LIMIT_ROLES.includes(c.role as LimitRole) || !Number.isInteger(c.weekday) || (c.weekday as number) < 0 || (c.weekday as number) > 6 || !['first', 'second'].includes(String(c.half)) || !Number.isInteger(c.value) || (c.value as number) < 0 || (c.value as number) > 100)
        throw new HttpError(400, 'A daily limit is a whole number from 0 to 100.');
      const old = cur.limits.find(l => l.role === c.role && l.weekday === c.weekday && l.half === c.half)?.value ?? null;
      if (old === c.value) continue;
      const baseLim = (input.base as { limits?: Record<string, unknown> } | undefined)?.limits;
      const bk = `${c.role}|${c.weekday}|${c.half}`;
      if (baseLim && bk in baseLim && baseLim[bk] !== old) throw new HttpError(409, 'This changed, please refresh.');
      limitWrites.push(c as LimitCell);
      log.push({ what: limitLabel(c.role as LimitRole, c.weekday as number, c.half as string), old: show(old), new: show(c.value) });
    }
  }
  if (!log.length) throw new HttpError(400, 'Nothing changed.');

  for (const [k, v] of upserts) await tx.query(`INSERT INTO leave_settings (key, value, updated_by_user_id, updated_at) VALUES ($1,$2,$3,NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = NOW()`, [k, v, actor.userId]);
  for (const c of limitWrites) await tx.query(`INSERT INTO limits_by_role (role, weekday, half, max_off) VALUES ($1,$2,$3,$4) ON CONFLICT (role, weekday, half) DO UPDATE SET max_off = EXCLUDED.max_off`, [c.role, c.weekday, c.half, c.value]);
  let toppedUp = 0;
  if (newYearly !== null) toppedUp = await topUpMonthly(tx, toIstDate(new Date()).slice(0, 7), newYearly, actor.userId);
  for (const l of log) await audit(actor.userId, 'control_changed', null, { ...l, reason, ...(l.what === 'Yearly leave count' ? { toppedUp } : {}) }, tx);
  return { changed: log.length, toppedUp };
}

// ── holidays ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface HolidayPreview { day: string; rostered: number; past: boolean; credits: number; reversed: number; below: string[]; exists: boolean }
/** What adding or deleting a holiday does to balances, before anyone clicks save. */
export async function previewHoliday(db: Db, day: string): Promise<HolidayPreview> {
  const today = toIstDate(new Date());
  const due = await holidayDue(db, day);
  const exists = (await db.query(`SELECT 1 FROM holidays WHERE day = $1::date`, [day])).length > 0;
  const lines = await db.query<{ user_id: number; amount: string; name: string }>(
    `SELECT l.user_id, l.amount, u.name FROM leave_ledger l JOIN users u ON u.user_id = l.user_id
      WHERE l.credit_key = $1 AND NOT EXISTS (SELECT 1 FROM leave_ledger r WHERE r.user_id = l.user_id AND r.credit_key = $2)`, [`holiday:${day}`, `holiday-rev:${day}`]);
  const neg = Number((await db.query<{ value: string }>(`SELECT value FROM leave_settings WHERE key = 'negative_limit'`))[0]?.value ?? -2);
  const below: string[] = [];
  for (const l of lines) { const b = Number((await db.query<{ b: string }>(`SELECT COALESCE(SUM(amount),0) AS b FROM leave_ledger WHERE user_id = $1`, [l.user_id]))[0].b); if (b - Number(l.amount) < neg) below.push(l.name); }
  return { day, rostered: due.filter(d => d.state === 'credit' || d.state === 'leave').length, past: day < today, credits: due.filter(d => d.state === 'credit').length, reversed: lines.length, below, exists };
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
export function cleanHolidayName(v: unknown): string {
  const n = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!n) throw new HttpError(400, 'A name is required.');
  if (n.length > 120) throw new HttpError(400, 'Keep the name under 120 characters.');
  return n;
}

export async function addHoliday(tx: Db, actor: Actor, input: { day: unknown; name: unknown; reason: unknown }): Promise<{ credited: number }> {
  const reason = cleanReason(input.reason); const name = cleanHolidayName(input.name);
  if (!isDay(input.day)) throw new HttpError(400, 'Pick a date.');
  if (input.day < '2026-01-01' || input.day > '2035-12-31') throw new HttpError(400, 'Pick a date between 2026 and 2035.');
  const ins = await tx.query(`INSERT INTO holidays (day, name, created_by_user_id) VALUES ($1::date,$2,$3) ON CONFLICT (day) DO NOTHING RETURNING day`, [input.day, name, actor.userId]);
  if (!ins.length) throw new HttpError(409, `${fmtDayLong(input.day)} is already a holiday.`);
  let credited = 0;
  if (input.day < toIstDate(new Date())) { // its date has passed: everyone rostered that day is credited now
    const run = await runHoliday(tx, input.day, { by: 'change', userId: actor.userId });
    credited = run.done;
  }
  await audit(actor.userId, 'holiday_added', null, { what: 'Public holiday list', old: '–', new: `Added ${fmtDayLong(input.day)} · ${name}${credited ? `. ${credited} holiday credits added` : ''}`, reason, day: input.day, credited }, tx);
  return { credited };
}

export async function deleteHoliday(tx: Db, actor: Actor, input: { day: unknown; reason: unknown }): Promise<{ reversed: number; below: string[] }> {
  const reason = cleanReason(input.reason);
  if (!isDay(input.day)) throw new HttpError(400, 'Pick a date.');
  const h = await tx.query<{ name: string }>(`SELECT name FROM holidays WHERE day = $1::date FOR UPDATE`, [input.day]);
  if (!h[0]) throw new HttpError(404, 'That holiday isn’t in the list.');
  const rev = await reverseHoliday(tx, input.day, actor.userId);
  await tx.query(`DELETE FROM holidays WHERE day = $1::date`, [input.day]);
  await audit(actor.userId, 'holiday_deleted', null, { what: 'Public holiday list', old: `${fmtDayLong(input.day)} · ${h[0].name}`, new: `Deleted. ${rev.reversed} holiday credits reversed`, reason, day: input.day, reversed: rev.reversed }, tx);
  return rev;
}

