import { query } from '@/lib/cx/db';
import { HttpError } from '@/lib/roster-server';
import { cleanReason } from '@/lib/leave-controls';
import { addEvent, approverContext, getRequest, lockApplicant, notify, tlOfPerson } from '@/lib/leave-requests';
import { loadPerms } from '@/lib/leave-permissions';
import { PERM_ROLES, PERM_ROLE_LABEL, RULES, cellKey, checkChange, fixedReason, isPermRole, isRuleKey, ruleOf, titleOf, type PermRole, type RuleKey } from '@/lib/leave-permissions-rules';
import type { Db } from '@/lib/leave-server';

/**
 * The Permissions screen: every rule with its cells, the change log, and changing one cell. A change needs a reason, is checked against what is on
 * screen (so two people can't overwrite each other), and is written to hrms_audit (the change log) in the same transaction.
 */
const ADVISORY = 727004;

async function thresholds(db: Db): Promise<{ t2: number | null; t3: number | null }> {
  const r = await db.query<{ key: string; value: string }>(`SELECT key, value FROM leave_settings WHERE key IN ('threshold_2','threshold_3')`);
  const n = (k: string) => { const v = r.find(x => x.key === k)?.value; return v === undefined || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v); };
  return { t2: n('threshold_2'), t3: n('threshold_3') };
}

export interface Cell { role: PermRole; on: boolean; live: boolean; why: string | null }
export interface RuleRow { key: RuleKey; title: string; note: string; cells: Cell[] }

export async function permissionsLog(db: Db) {
  const rows = await db.query<{ ts: string; who: string | null; role: string | null; detail: { what?: string; old?: string; new?: string; reason?: string } | null }>(
    `SELECT a.ts, u.name AS who, u.role, a.detail FROM hrms_audit a LEFT JOIN users u ON u.user_id = a.actor_user_id WHERE a.action = 'permission_changed' ORDER BY a.ts DESC, a.id DESC LIMIT 300`);
  const roleName = (r: string | null) => (r === 'admin' ? 'Admin' : r === 'tl' ? 'Team lead' : r === 'quality' ? 'QA analyst' : r ? 'Agent' : '');
  return rows.map(r => ({ at: r.ts, who: r.who ? `${r.who} (${roleName(r.role)})` : 'System', what: r.detail?.what ?? 'Permission', old: r.detail?.old ?? '–', new: r.detail?.new ?? '–', reason: r.detail?.reason ?? '' }));
}

export async function permissionsView(db: Db = { query }): Promise<{ roles: { key: PermRole; label: string }[]; rules: RuleRow[]; log: Awaited<ReturnType<typeof permissionsLog>> }> {
  const [perms, t, log] = await Promise.all([loadPerms(db), thresholds(db), permissionsLog(db)]);
  const rules = RULES.map(def => ({
    key: def.key, title: titleOf(def, t), note: def.note,
    cells: PERM_ROLES.map(role => ({ role, on: perms[cellKey(def.key, role)] === true, live: def.live.includes(role), why: def.live.includes(role) ? null : fixedReason(def, role) })),
  }));
  return { roles: PERM_ROLES.map(r => ({ key: r, label: PERM_ROLE_LABEL[r] })), rules, log };
}

/**
 * After a switch that decides who can act on a request (approve, above threshold 2, over the limit, forward) has changed: a waiting request whose
 * holder can no longer approve or reject it moves to the other level, if that level can act on it. Nothing is left waiting on someone who can't answer it.
 */
export async function rerouteWaiting(tx: Db, byUserId: number): Promise<number> {
  await tx.query(`SELECT pg_advisory_xact_lock(727001)`); // the decisions lock, taken before any applicant or request row (the order everywhere)
  const waiting = await tx.query<{ leave_id: string }>(`SELECT leave_id FROM leave_requests WHERE status = 'Pending for approval' AND with_level IN ('tl','admin') ORDER BY leave_id`);
  const admins = (await tx.query<{ user_id: number }>(`SELECT user_id FROM users WHERE role = 'admin' AND status = 'active' AND platform_domain <> 'pcg'`)).map(a => a.user_id);
  let moved = 0;
  for (const w of waiting) {
    await lockApplicant(tx, w.leave_id);
    const r = await getRequest(tx, w.leave_id, true);
    if (!r || r.status !== 'Pending for approval' || !r.with_level) continue;
    const tl = await tlOfPerson(tx, r.user_id);
    const acts = async (who: { userId: number; role: string }) => (await approverContext(tx, r, who)).actions;
    const tlA = tl ? await acts({ userId: tl.userId, role: 'tl' }) : null;
    const adminA = await acts({ userId: byUserId, role: 'admin' });
    // stuck = the holder can't approve because Permissions says so (not because of the daily limit or the date), while the other level can
    const blocked = (a: { approve: boolean; approveBlockedWhy?: string } | null) => !!a && !a.approve && /Permissions/.test(a.approveBlockedWhy ?? '');
    let to: 'tl' | 'admin' | null = null;
    if (r.with_level === 'tl' && blocked(tlA) && adminA.approve) to = 'admin';
    else if (r.with_level === 'admin' && blocked(adminA) && tlA?.approve) to = 'tl';
    if (!to) continue;
    await tx.query(`UPDATE leave_requests SET with_level = $2, with_since = NOW() WHERE leave_id = $1`, [w.leave_id, to]);
    const text = to === 'admin' ? 'Moved to an admin: the TL can no longer decide this under Permissions' : 'Moved to the TL: an admin can no longer decide this under Permissions';
    await addEvent(tx, w.leave_id, byUserId, to === 'admin' ? 'moved_up' : 'moved_down', text);
    await notify(tx, to === 'admin' ? admins.filter(a => a !== r.user_id) : tl ? [tl.userId] : [], `${text} (${w.leave_id})`, w.leave_id);
    moved++;
  }
  return moved;
}

export interface ChangeInput { rule?: unknown; role?: unknown; on?: unknown; from?: unknown; reason?: unknown }
export async function changePermission(tx: Db, actor: { userId: number }, input: ChangeInput): Promise<{ what: string; role: PermRole; on: boolean; moved: number }> {
  const reason = cleanReason(input.reason);
  if (!isRuleKey(input.rule)) throw new HttpError(400, 'Pick a permission.');
  if (!isPermRole(input.role)) throw new HttpError(400, 'Pick a role.');
  if (typeof input.on !== 'boolean') throw new HttpError(400, 'Say whether it is on or off.');
  if (input.from !== undefined && typeof input.from !== 'boolean') throw new HttpError(400, 'Invalid request.');
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [ADVISORY]); // changes go one at a time, so what is checked below is what is saved
  const cur = await loadPerms(tx);
  const key = cellKey(input.rule, input.role);
  if (typeof input.from === 'boolean' && cur[key] !== input.from && ruleOf(input.rule)!.live.includes(input.role)) throw new HttpError(409, 'This changed since you opened the page. Refresh to see the latest.');
  const bad = checkChange(cur, input.rule, input.role, input.on);
  if (bad) throw new HttpError(bad.status, bad.message);
  const def = ruleOf(input.rule)!;
  await tx.query(
    `INSERT INTO hrms_permissions (rule_key, role, allowed, updated_by_user_id) VALUES ($1,$2,$3,$4)
     ON CONFLICT (rule_key, role) DO UPDATE SET allowed = EXCLUDED.allowed, updated_at = NOW(), updated_by_user_id = EXCLUDED.updated_by_user_id`, [input.rule, input.role, input.on, actor.userId]);
  const what = `${titleOf(def, await thresholds(tx))} · ${PERM_ROLE_LABEL[input.role]}`;
  await tx.query(`INSERT INTO hrms_audit (actor_user_id, action, target_user_id, detail) VALUES ($1,'permission_changed',NULL,$2)`,
    [actor.userId, JSON.stringify({ what, old: input.on ? 'Off' : 'On', new: input.on ? 'On' : 'Off', reason, rule: input.rule, role: input.role })]);
  const moved = ['approve_reports', 'above_t2', 'over_limit', 'forward'].includes(input.rule) ? await rerouteWaiting(tx, actor.userId) : 0;
  return { what, role: input.role, on: input.on, moved };
}
