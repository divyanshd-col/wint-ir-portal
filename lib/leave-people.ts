import { query, withTransaction } from '@/lib/cx/db';
import { HttpError } from '@/lib/roster-server';
import { audit as identityAudit } from '@/lib/users';
import { isAllowedEmail, normalizeEmail, normalizeName } from '@/lib/identity';
import { addDays, toIstDate } from '@/lib/ist';
import { cleanReason } from '@/lib/leave-controls';
import { creditJoiner, monthlyAmount, yearlyLeaveCount } from '@/lib/leave-credits';
import { addEvent, cancelForExit, notify } from '@/lib/leave-requests';
import { EXIT_CANCEL_STATUSES, LEAVE_ROLES, LEVELS, MAX_JOIN_AHEAD_DAYS, PERSON_ROLES, ROLE_LABEL, firstOfMonth, isIso, validateLastDays } from '@/lib/leave-people-rules';
import { fmtDayLong, quarter } from '@/lib/leave';
import type { Db } from '@/lib/leave-server';

/**
 * People management: add people, change roles and team leads, enter last days, stop and turn on logins. Admins only, never on their own record.
 * Logins use the portal's invite: the person gets an email to set their own password, so nobody ever sets or sees one for them.
 * Every change is one transaction and is written to the audit log with its reason.
 */
export interface Actor { userId: number; name: string; email: string }

const ADVISORY = 727001; // balances and decisions change one at a time, in order
const today = () => toIstDate(new Date());

async function log(db: Db, actorId: number | null, action: string, target: number | null, detail: unknown) {
  await db.query(`INSERT INTO hrms_audit (actor_user_id, action, target_user_id, detail) VALUES ($1,$2,$3,$4)`, [actorId, action, target, JSON.stringify(detail)]);
}
async function adminIds(db: Db, except?: number): Promise<number[]> {
  const r = await db.query<{ user_id: number }>(`SELECT user_id FROM users WHERE role = 'admin' AND status = 'active' AND platform_domain <> 'pcg' AND user_id <> $1`, [except ?? -1]);
  return r.map(x => x.user_id);
}

interface UserRow { user_id: number; name: string; email: string; role: string; status: string; platform_domain: string; is_super_admin: boolean; last_day_team: string | null; password_hash: string | null; joined_on: string | null }
const USER_SQL = `SELECT user_id, name, email, role, status, platform_domain, is_super_admin, to_char(last_day_team,'YYYY-MM-DD') AS last_day_team, password_hash, to_char(joined_on,'YYYY-MM-DD') AS joined_on FROM users`;

/** A person this screen may work on: on the CX side and not a super admin. Never the actor themselves. */
async function target(tx: Db, actor: Actor, userId: unknown, lock = true): Promise<UserRow> {
  const id = typeof userId === 'number' && Number.isSafeInteger(userId) && userId > 0 ? userId : null;
  if (id === null) throw new HttpError(400, 'Pick a person.');
  if (id === actor.userId) throw new HttpError(403, 'Nobody can edit their own record.');
  const r = await tx.query<UserRow>(`${USER_SQL} WHERE user_id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!r[0] || r[0].platform_domain === 'pcg' || r[0].is_super_admin) throw new HttpError(404, 'Person not found.');
  return r[0];
}
const hasLeft = (u: { status: string; last_day_team: string | null }, day: string) => u.status === 'disabled' && !!u.last_day_team && u.last_day_team < day;

// ── the list ─────────────────────────────────────────────────────────────────
export interface PersonRow {
  userId: number; name: string; email: string; role: string; level: string | null; status: 'invited' | 'active' | 'disabled'; left: boolean;
  joined: string; tlId: number | null; tlName: string | null; lastTeam: string | null; lastOrg: string | null;
  scheduled: { id: number; to: string; on: string; reason: string } | null; waiting: number; reports: number; balance: number; isMe: boolean;
}
export async function peopleList(db: Db, meId: number) {
  const day = today();
  const rows = await db.query<{
    user_id: number; name: string; email: string; role: string; level: string | null; status: 'invited' | 'active' | 'disabled'; joined: string; tl_id: number | null; tl_name: string | null;
    last_team: string | null; last_org: string | null; rc_id: number | null; rc_to: string | null; rc_on: string | null; rc_reason: string | null; waiting: string; reports: string; balance: string;
  }>(
    `SELECT u.user_id, u.name, u.email, u.role, u.level, u.status, to_char(COALESCE(u.joined_on, u.created_at::date), 'YYYY-MM-DD') AS joined,
            tl.user_id AS tl_id, tl.name AS tl_name, to_char(u.last_day_team, 'YYYY-MM-DD') AS last_team, to_char(u.last_day_org, 'YYYY-MM-DD') AS last_org,
            rc.id AS rc_id, rc.to_role AS rc_to, to_char(rc.effective_on, 'YYYY-MM-DD') AS rc_on, rc.reason AS rc_reason,
            (SELECT COUNT(*) FROM leave_requests r WHERE r.user_id = u.user_id AND r.status = 'Pending for approval' AND r.with_level = 'tl') AS waiting,
            (SELECT COUNT(*) FROM users m WHERE m.status IN ('active','invited') AND m.role = 'agent' AND m.platform_domain <> 'pcg'
                AND (SELECT l.tl_user_id FROM reporting_lines l WHERE l.user_id = m.user_id AND l.effective_from <= $1::date ORDER BY l.effective_from DESC LIMIT 1) = u.user_id) AS reports,
            COALESCE((SELECT SUM(amount) FROM leave_ledger g WHERE g.user_id = u.user_id), 0) AS balance
       FROM users u
       LEFT JOIN LATERAL (SELECT t.user_id, t.name FROM reporting_lines l JOIN users t ON t.user_id = l.tl_user_id WHERE l.user_id = u.user_id AND l.effective_from <= $1::date ORDER BY l.effective_from DESC LIMIT 1) tl ON TRUE
       LEFT JOIN role_changes rc ON rc.user_id = u.user_id AND rc.applied_at IS NULL AND rc.cancelled_at IS NULL
      WHERE u.platform_domain <> 'pcg' AND NOT u.is_super_admin
      ORDER BY (u.status = 'disabled'), LOWER(u.name)`, [day]);
  const people: PersonRow[] = rows.map(r => ({
    userId: r.user_id, name: r.name, email: r.email, role: r.role, level: r.level, status: r.status, left: hasLeft({ status: r.status, last_day_team: r.last_team }, day),
    joined: r.joined, tlId: r.tl_id, tlName: r.tl_name, lastTeam: r.last_team, lastOrg: r.last_org,
    scheduled: r.rc_id ? { id: Number(r.rc_id), to: r.rc_to!, on: r.rc_on!, reason: r.rc_reason ?? '' } : null,
    waiting: Number(r.waiting), reports: Number(r.reports), balance: quarter(Number(r.balance)), isMe: r.user_id === meId,
  }));
  const tls = await db.query<{ user_id: number; name: string }>(`SELECT user_id, name FROM users WHERE role = 'tl' AND status = 'active' AND platform_domain <> 'pcg' AND NOT is_super_admin ORDER BY name`);
  const patterns = await db.query<{ id: number; label: string; off_weekdays: number[] }>(`SELECT id, label, off_weekdays FROM roster_patterns ORDER BY id`);
  const yearly = await yearlyLeaveCount(db);
  return {
    today: day, monthly: yearly === null ? null : monthlyAmount(yearly), people,
    tls: tls.map(t => ({ id: t.user_id, name: t.name })), patterns: patterns.map(p => ({ id: Number(p.id), label: p.label, off: p.off_weekdays })),
    roles: PERSON_ROLES, maxAhead: MAX_JOIN_AHEAD_DAYS,
  };
}

/** Leave that a last day would cancel: requests that run past the last day in the team. */
export async function previewLastDays(db: Db, userId: number, team: string) {
  const reqs = await db.query<{ leave_id: string; start_date: string; end_date: string; status: string }>(
    `SELECT leave_id, to_char(start_date,'YYYY-MM-DD') AS start_date, to_char(end_date,'YYYY-MM-DD') AS end_date, status FROM leave_requests
      WHERE user_id = $1 AND status = ANY($2::text[]) AND end_date > $3::date ORDER BY start_date, leave_id`, [userId, EXIT_CANCEL_STATUSES, team]);
  const reports = await db.query<{ c: string }>(
    `SELECT COUNT(*) AS c FROM users m WHERE m.status IN ('active','invited') AND m.role = 'agent' AND m.platform_domain <> 'pcg'
        AND (SELECT l.tl_user_id FROM reporting_lines l WHERE l.user_id = m.user_id AND l.effective_from <= $2::date ORDER BY l.effective_from DESC LIMIT 1) = $1`, [userId, today()]);
  return { cancel: reqs.map(r => ({ leaveId: r.leave_id, start: r.start_date, end: r.end_date, status: r.status })), reports: Number(reports[0].c) };
}

// ── add a person (a new record, or a rehire) ───────────────────────────────────────────────
export interface AddInput { name: unknown; email: unknown; role: unknown; level: unknown; tlId: unknown; patternId: unknown; joinedOn: unknown; reason: unknown }
export interface AddResult { userId: number; name: string; email: string; role: string; rehire: boolean; joinedOn: string; credit: { amount: number; key: string } | null; creditAt: string | null }

export async function addPerson(tx: Db, actor: Actor, i: AddInput): Promise<AddResult> {
  const name = normalizeName(typeof i.name === 'string' ? i.name : '');
  const email = normalizeEmail(typeof i.email === 'string' ? i.email : '');
  const role = String(i.role) as 'agent' | 'tl' | 'quality' | 'admin';
  if (!name) throw new HttpError(400, 'Enter the full name.');
  if (name.length > 100) throw new HttpError(400, 'That name is too long.');
  if (!email || !isAllowedEmail(email)) throw new HttpError(400, 'Enter a work email that ends in @wintwealth.com.');
  if (!PERSON_ROLES.includes(role)) throw new HttpError(400, 'Pick a role.');
  const level = role === 'agent' ? (LEVELS.includes(String(i.level)) ? String(i.level) : 'L1') : null;
  const day = today();
  if (!isIso(i.joinedOn)) throw new HttpError(400, 'Pick the joining date.');
  const joinedOn = i.joinedOn;
  if (joinedOn < firstOfMonth(day)) throw new HttpError(400, 'The joining date can’t be before the 1st of this month.');
  if (joinedOn > addDays(day, MAX_JOIN_AHEAD_DAYS)) throw new HttpError(400, `The joining date can’t be more than ${MAX_JOIN_AHEAD_DAYS} days away.`);
  const reason = cleanReason(i.reason);
  const leaves = LEAVE_ROLES.includes(role);
  let tlId: number | null = null, patternId: number | null = null;
  if (leaves) {
    patternId = typeof i.patternId === 'number' && Number.isInteger(i.patternId) ? i.patternId : null;
    if (patternId === null || !(await tx.query(`SELECT 1 FROM roster_patterns WHERE id = $1`, [patternId])).length) throw new HttpError(400, 'Pick a roster pattern.');
  }
  if (role === 'agent') {
    tlId = typeof i.tlId === 'number' && Number.isSafeInteger(i.tlId) ? i.tlId : null;
    const t = tlId === null ? [] : await tx.query(`SELECT 1 FROM users WHERE user_id = $1 AND role = 'tl' AND status = 'active' AND platform_domain <> 'pcg' AND NOT is_super_admin`, [tlId]);
    if (!t.length) throw new HttpError(400, 'Pick the TL this person reports to.');
  }
  const yearly = await yearlyLeaveCount(tx);
  if (leaves && yearly === null) throw new HttpError(409, 'Set the yearly leave count in Controls first, so the first credit can be worked out.');

  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
  const prev = (await tx.query<UserRow>(`${USER_SQL} WHERE LOWER(email) = $1 FOR UPDATE`, [email]))[0] ?? null;
  const clash = await tx.query<{ user_id: number }>(`SELECT user_id FROM users WHERE LOWER(name) = LOWER($1) AND user_id <> $2`, [name, prev?.user_id ?? -1]);
  if (clash.length) throw new HttpError(409, `Someone named ${name} already exists. Add a middle name or initial so the two can be told apart.`);
  let rehire = false, userId: number;
  if (prev) {
    if (prev.platform_domain === 'pcg' || prev.is_super_admin) throw new HttpError(409, 'That email already belongs to another account.');
    if (prev.status !== 'disabled') throw new HttpError(409, `${prev.name} already has an active record with this email.`);
    if (!hasLeft(prev, day)) throw new HttpError(409, `${prev.name} has a record with this email and their login is stopped. Turn their login on from the list instead.`);
    // A rehire: the old history stays with the record, the old balance does not carry over.
    const bal = Number((await tx.query<{ b: string }>(`SELECT COALESCE(SUM(amount), 0) AS b FROM leave_ledger WHERE user_id = $1`, [prev.user_id]))[0].b);
    if (bal > 0) throw new HttpError(409, `${prev.name} still has ${bal} ${bal === 1 ? 'day' : 'days'} in their old balance. Record it as Paid in FnF first, then add them again.`);
    if (bal < 0) {
      await tx.query(`INSERT INTO leave_ledger (user_id, entry_type, amount, description, reason, created_by_user_id, credit_key) VALUES ($1,'Adjustment',$2,$3,$4,$5,$6)`,
        [prev.user_id, -bal, `Old balance cleared at rehire: ${bal} days from the previous stay do not carry over`, reason, actor.userId, `rehire:${joinedOn}`]);
    }
    await tx.query(
      `UPDATE users SET name = $2, role = $3, level = $4, status = 'invited', password_hash = NULL, platform_domain = 'cx', joined_on = $5, last_day_team = NULL, last_day_org = NULL,
              status_changed_at = NOW(), status_changed_by = $6 WHERE user_id = $1`, [prev.user_id, name, role, level, joinedOn, actor.email]);
    await tx.query(`UPDATE role_changes SET cancelled_at = NOW() WHERE user_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL`, [prev.user_id]);
    await tx.query(`UPDATE agents SET status = 'active' WHERE user_id = $1 OR LOWER(name) = LOWER($2)`, [prev.user_id, name]);
    userId = prev.user_id; rehire = true;
  } else {
    const ins = await tx.query<{ user_id: number }>(
      `INSERT INTO users (email, name, role, level, status, created_by, platform_domain, joined_on) VALUES ($1,$2,$3,$4,'invited',$5,'cx',$6) RETURNING user_id`,
      [email, name, role, level, actor.email, joinedOn]);
    userId = ins[0].user_id;
  }
  if (tlId !== null) {
    await tx.query(`INSERT INTO reporting_lines (user_id, tl_user_id, effective_from) VALUES ($1,$2,$3) ON CONFLICT (user_id, effective_from) DO UPDATE SET tl_user_id = EXCLUDED.tl_user_id`, [userId, tlId, joinedOn <= day ? joinedOn : day]);
  }
  if (patternId !== null) {
    await tx.query(
      `INSERT INTO roster_assignments (user_id, pattern_id, effective_from, reason, set_by_user_id) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, effective_from) WHERE cancelled_at IS NULL DO UPDATE SET pattern_id = EXCLUDED.pattern_id, reason = EXCLUDED.reason, set_by_user_id = EXCLUDED.set_by_user_id, updated_at = NOW()`,
      [userId, patternId, joinedOn, reason, actor.userId]);
  }
  // the first credit: now if they have joined, else the daily job gives it on the joining date
  let credit: AddResult['credit'] = null;
  if (leaves && joinedOn <= day) credit = await creditJoiner(tx, userId, joinedOn, yearly!, actor.userId);
  await identityAudit('invite', { actorEmail: actor.email, targetEmail: email, detail: { role, name, domain: 'cx', rehire } }, tx);
  await log(tx, actor.userId, 'person_added', userId, { role, level, tlId, patternId, joinedOn, rehire, credit: credit?.amount ?? null, reason });
  return { userId, name, email, role, rehire, joinedOn, credit, creditAt: leaves && !credit && joinedOn > day ? joinedOn : null };
}

// ── role ─────────────────────────────────────────────────────────────────────
async function reportsOf(db: Db, userId: number): Promise<number> {
  return Number((await db.query<{ c: string }>(
    `SELECT COUNT(*) AS c FROM users m WHERE m.status IN ('active','invited') AND m.role = 'agent' AND m.platform_domain <> 'pcg'
        AND (SELECT l.tl_user_id FROM reporting_lines l WHERE l.user_id = m.user_id AND l.effective_from <= $2::date ORDER BY l.effective_from DESC LIMIT 1) = $1`, [userId, today()]))[0].c);
}

/** The role changes now. Requests waiting with their TL go to an admin when they stop being an agent. */
async function applyRole(tx: Db, u: { user_id: number; name: string; email: string; role: string }, to: string, actorId: number | null, actorEmail: string) {
  await tx.query(`UPDATE users SET role = $2 WHERE user_id = $1`, [u.user_id, to]);
  if (to !== 'agent') {
    const moved = await tx.query<{ leave_id: string }>(`UPDATE leave_requests SET with_level = 'admin', with_since = NOW() WHERE user_id = $1 AND status = 'Pending for approval' AND with_level = 'tl' RETURNING leave_id`, [u.user_id]);
    for (const m of moved) {
      await addEvent(tx, m.leave_id, actorId, 'moved_up', `Now with an admin: ${u.name} is now ${ROLE_LABEL[to] ?? to}.`);
      await notify(tx, await adminIds(tx, u.user_id), `${u.name}’s request ${m.leave_id} is now with you: their role changed to ${ROLE_LABEL[to] ?? to}.`, m.leave_id);
    }
  }
  await identityAudit('role_change', { actorEmail, targetEmail: u.email, detail: { from: u.role, to } }, tx);
}

export interface RoleInput { to: unknown; on: unknown; reason: unknown }
export async function changeRole(tx: Db, actor: Actor, userId: unknown, i: RoleInput): Promise<{ applied: boolean; on: string; to: string; name: string }> {
  const to = String(i.to);
  if (!PERSON_ROLES.includes(to as never)) throw new HttpError(400, 'Pick the new role.');
  if (!isIso(i.on)) throw new HttpError(400, 'Pick the promotion date.');
  const on = i.on, day = today();
  if (on > addDays(day, 365)) throw new HttpError(400, 'That date is too far away.');
  if (on < '2020-01-01') throw new HttpError(400, 'That date is too far in the past.');
  const reason = cleanReason(i.reason);
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
  const u = await target(tx, actor, userId);
  if (u.status === 'disabled') throw new HttpError(409, `${u.name} has left or their login is stopped, so their role can’t be changed.`);
  const pend = (await tx.query<{ id: number; to_role: string }>(`SELECT id, to_role FROM role_changes WHERE user_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL FOR UPDATE`, [u.user_id]))[0] ?? null;
  if (to === u.role) throw new HttpError(409, `${u.name} is already ${ROLE_LABEL[u.role] ?? u.role}.`);
  if (u.role === 'tl') {
    const n = await reportsOf(tx, u.user_id);
    if (n > 0) throw new HttpError(409, `${n} ${n === 1 ? 'person reports' : 'people report'} to ${u.name}. Change their TL first.`);
  }
  if (on <= day) { // a past date is for the record only: nothing before today is recalculated
    if (pend) await tx.query(`UPDATE role_changes SET cancelled_at = NOW() WHERE id = $1`, [pend.id]);
    await tx.query(`INSERT INTO role_changes (user_id, from_role, to_role, effective_on, reason, created_by_user_id, applied_at) VALUES ($1,$2,$3,$4,$5,$6,NOW())`, [u.user_id, u.role, to, on, reason, actor.userId]);
    await applyRole(tx, u, to, actor.userId, actor.email);
    await log(tx, actor.userId, 'role_changed', u.user_id, { from: u.role, to, on, reason });
    return { applied: true, on, to, name: u.name };
  }
  if (pend) {
    await tx.query(`UPDATE role_changes SET to_role = $2, effective_on = $3, reason = $4, from_role = $5 WHERE id = $1`, [pend.id, to, on, reason, u.role]);
    await log(tx, actor.userId, 'role_change_edited', u.user_id, { from: u.role, to, on, reason });
  } else {
    await tx.query(`INSERT INTO role_changes (user_id, from_role, to_role, effective_on, reason, created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6)`, [u.user_id, u.role, to, on, reason, actor.userId]);
    await log(tx, actor.userId, 'role_change_scheduled', u.user_id, { from: u.role, to, on, reason });
  }
  return { applied: false, on, to, name: u.name };
}

export async function cancelRoleChange(tx: Db, actor: Actor, userId: unknown): Promise<{ name: string }> {
  const u = await target(tx, actor, userId);
  const r = await tx.query<{ id: number; to_role: string; effective_on: string }>(
    `UPDATE role_changes SET cancelled_at = NOW() WHERE user_id = $1 AND applied_at IS NULL AND cancelled_at IS NULL RETURNING id, to_role, to_char(effective_on,'YYYY-MM-DD') AS effective_on`, [u.user_id]);
  if (!r[0]) throw new HttpError(409, 'There is no scheduled role change to cancel.');
  await log(tx, actor.userId, 'role_change_cancelled', u.user_id, { to: r[0].to_role, on: r[0].effective_on });
  return { name: u.name };
}

// ── team lead ───────────────────────────────────────────────────────────────
export async function changeTl(tx: Db, actor: Actor, userId: unknown, tlId: unknown, reasonIn: unknown): Promise<{ name: string; tlName: string; moved: number }> {
  const reason = cleanReason(reasonIn);
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
  const u = await target(tx, actor, userId);
  if (u.role !== 'agent') throw new HttpError(400, 'Only agents report to a TL.');
  if (u.status === 'disabled') throw new HttpError(409, `${u.name} has left or their login is stopped.`);
  const id = typeof tlId === 'number' && Number.isSafeInteger(tlId) ? tlId : null;
  const t = id === null ? [] : await tx.query<{ user_id: number; name: string }>(`SELECT user_id, name FROM users WHERE user_id = $1 AND role = 'tl' AND status = 'active' AND platform_domain <> 'pcg' AND NOT is_super_admin`, [id]);
  if (!t[0]) throw new HttpError(400, 'Pick a TL.');
  const day = today();
  const prev = await tx.query<{ tl_user_id: number }>(`SELECT tl_user_id FROM reporting_lines WHERE user_id = $1 AND effective_from <= $2 ORDER BY effective_from DESC LIMIT 1`, [u.user_id, day]);
  if (prev[0]?.tl_user_id === t[0].user_id) throw new HttpError(409, `${u.name} already reports to ${t[0].name}.`);
  await tx.query(`INSERT INTO reporting_lines (user_id, tl_user_id, effective_from) VALUES ($1,$2,$3) ON CONFLICT (user_id, effective_from) DO UPDATE SET tl_user_id = EXCLUDED.tl_user_id`, [u.user_id, t[0].user_id, day]);
  // waiting requests follow the TL: who decides is read from the reporting line, so they are with the new TL now
  const waiting = await tx.query<{ leave_id: string }>(`SELECT leave_id FROM leave_requests WHERE user_id = $1 AND status = 'Pending for approval' AND with_level = 'tl'`, [u.user_id]);
  for (const w of waiting) await addEvent(tx, w.leave_id, actor.userId, 'moved_up', `Now with ${t[0].name}: ${u.name}’s TL changed.`, reason);
  await notify(tx, [t[0].user_id], `${u.name} now reports to you.${waiting.length ? ` ${waiting.length} waiting ${waiting.length === 1 ? 'request is' : 'requests are'} with you now.` : ''}`, waiting[0]?.leave_id ?? null);
  await log(tx, actor.userId, 'roster_team_lead_changed', u.user_id, { from: prev[0]?.tl_user_id ?? null, to: t[0].user_id, reason });
  return { name: u.name, tlName: t[0].name, moved: waiting.length };
}

// ── last days ────────────────────────────────────────────────────────────────
export async function saveLastDays(tx: Db, actor: Actor, userId: unknown, i: { team: unknown; org: unknown; reason: unknown }): Promise<{ name: string; cancelled: { id: string; given: number }[]; team: string; org: string }> {
  const bad = validateLastDays(i.team, i.org, today());
  if (bad) throw new HttpError(400, bad);
  const team = i.team as string, org = i.org as string;
  const reason = cleanReason(i.reason);
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
  const u = await target(tx, actor, userId);
  if (u.status === 'disabled') throw new HttpError(409, `${u.name} has left or their login is stopped.`);
  const reqs = await tx.query<{ leave_id: string }>(`SELECT leave_id FROM leave_requests WHERE user_id = $1 AND status = ANY($2::text[]) AND end_date > $3::date ORDER BY start_date, leave_id`, [u.user_id, EXIT_CANCEL_STATUSES, team]);
  const cancelled: { id: string; given: number }[] = [];
  for (const r of reqs) { const c = await cancelForExit(tx, r.leave_id, actor.userId, team, reason); if (c) cancelled.push(c); }
  await tx.query(`UPDATE users SET last_day_team = $2, last_day_org = $3 WHERE user_id = $1`, [u.user_id, team, org]);
  await log(tx, actor.userId, 'last_days_set', u.user_id, { team, org, cancelled: cancelled.map(c => c.id), reason });
  return { name: u.name, cancelled, team, org };
}

// ── login ────────────────────────────────────────────────────────────────────
export async function setLogin(tx: Db, actor: Actor, userId: unknown, on: unknown, reasonIn: unknown): Promise<{ name: string; on: boolean }> {
  if (typeof on !== 'boolean') throw new HttpError(400, 'Say whether to stop or turn on the login.');
  const reason = cleanReason(reasonIn);
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
  const u = await target(tx, actor, userId);
  const day = today();
  let to: string;
  if (on) {
    if (u.status !== 'disabled') throw new HttpError(409, `${u.name}’s login is already on.`);
    if (hasLeft(u, day)) throw new HttpError(409, `${u.name} left on ${fmtDayLong(u.last_day_team!)}. To bring them back, add them as a new person. A rehire gets a new record.`);
    to = u.password_hash ? 'active' : 'invited';
  } else {
    if (u.status === 'disabled') throw new HttpError(409, `${u.name}’s login is already stopped.`);
    to = 'disabled';
  }
  await tx.query(`UPDATE users SET status = $2, status_changed_at = NOW(), status_changed_by = $3 WHERE user_id = $1`, [u.user_id, to, actor.email]);
  await tx.query(`UPDATE agents SET status = $1 WHERE user_id = $2 OR LOWER(name) = LOWER($3)`, [to === 'active' ? 'active' : 'inactive', u.user_id, u.name]);
  await identityAudit('status_change', { actorEmail: actor.email, targetEmail: u.email, detail: { from: u.status, to } }, tx);
  await log(tx, actor.userId, on ? 'login_on' : 'login_stopped', u.user_id, { reason });
  return { name: u.name, on };
}

export async function inviteTarget(actor: Actor, userId: unknown): Promise<{ userId: number; name: string; email: string }> {
  return withTransaction(async tx => {
    const u = await target(tx, actor, userId, false);
    if (u.status !== 'invited') throw new HttpError(409, `${u.name} has already set up their login.`);
    await log(tx, actor.userId, 'invite_resent', u.user_id, {});
    await identityAudit('resend_invite', { actorEmail: actor.email, targetEmail: u.email }, tx);
    return { userId: u.user_id, name: u.name, email: u.email };
  });
}

// ── the daily job: last days that have passed, role changes that have come ────────────────────────────────────
/** Run by the daily job and whenever the People list opens, so a login stops the day after the last day and a promotion starts on its date. */
export async function applyDue(plain: Db = { query }): Promise<{ exited: number; roles: number }> {
  const day = today();
  let exited = 0, roles = 0;
  const gone = await plain.query<{ user_id: number }>(`SELECT user_id FROM users WHERE status IN ('active','invited') AND last_day_team IS NOT NULL AND last_day_team < $1::date AND platform_domain <> 'pcg' ORDER BY user_id`, [day]);
  for (const g of gone) {
    await withTransaction(async tx => {
      await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
      const u = (await tx.query<UserRow>(`${USER_SQL} WHERE user_id = $1 FOR UPDATE`, [g.user_id]))[0];
      if (!u || u.status === 'disabled' || !u.last_day_team || u.last_day_team >= day) return;
      await tx.query(`UPDATE users SET status = 'disabled', status_changed_at = NOW(), status_changed_by = 'system' WHERE user_id = $1`, [u.user_id]);
      await tx.query(`UPDATE agents SET status = 'inactive' WHERE user_id = $1 OR LOWER(name) = LOWER($2)`, [u.user_id, u.name]);
      await identityAudit('status_change', { actorEmail: 'system', targetEmail: u.email, detail: { from: u.status, to: 'disabled', why: 'last day passed' } }, tx);
      await log(tx, null, 'person_exited', u.user_id, { lastDayTeam: u.last_day_team });
      await notify(tx, await adminIds(tx, u.user_id), `${u.name}’s login has stopped: their last day in the team was ${u.last_day_team}. They now show under Paid in FnF.`, null);
      exited++;
    });
  }
  const due = await plain.query<{ id: number; user_id: number }>(`SELECT id, user_id FROM role_changes WHERE applied_at IS NULL AND cancelled_at IS NULL AND effective_on <= $1::date ORDER BY effective_on, id`, [day]);
  for (const d of due) {
    await withTransaction(async tx => {
      await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]);
      const u = (await tx.query<UserRow>(`${USER_SQL} WHERE user_id = $1 FOR UPDATE`, [d.user_id]))[0];
      const rc = (await tx.query<{ to_role: string; reason: string }>(`SELECT to_role, reason FROM role_changes WHERE id = $1 AND applied_at IS NULL AND cancelled_at IS NULL FOR UPDATE`, [d.id]))[0];
      if (!rc) return;
      if (!u || u.status === 'disabled') { await tx.query(`UPDATE role_changes SET cancelled_at = NOW() WHERE id = $1`, [d.id]); return; }
      if (u.role === rc.to_role) { await tx.query(`UPDATE role_changes SET applied_at = NOW() WHERE id = $1`, [d.id]); return; }
      if (u.role === 'tl' && (await reportsOf(tx, u.user_id)) > 0) return; // still has people: waits until they are moved
      await applyRole(tx, u, rc.to_role, null, 'system');
      await tx.query(`UPDATE role_changes SET applied_at = NOW() WHERE id = $1`, [d.id]);
      await log(tx, null, 'role_changed', u.user_id, { from: u.role, to: rc.to_role, on: day, reason: rc.reason, scheduled: true });
      roles++;
    });
  }
  return { exited, roles };
}

