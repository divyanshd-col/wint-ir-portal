import { fmtQ } from '@/lib/leave';
import type { Db } from '@/lib/leave-server';

/**
 * The audit log: every action with who did it, when, the leave ID and the reason. Two sources, read together: the history of each leave request
 * (applied, decided, cancelled…) and the log of everything else (roster, Controls, adjustments, credits).
 */
const LEAVE_LABELS: Record<string, string> = {
  applied: 'Applied', in_process: 'In process', edited: 'Edited', sent: 'Sent for approval', forwarded: 'Forwarded', moved_up: 'Moved up', moved_down: 'Moved to the TL', approved: 'Approved', auto_approved: 'Auto-approved',
  rejected: 'Rejected', auto_rejected: 'Auto-rejected', cancelled: 'Cancelled', auto_cancelled: 'Auto-cancelled', lop_converted: 'LOP converted to leave', reminder: 'Reminder sent',
};
const AUDIT_LABELS: Record<string, string> = {
  roster_pattern_scheduled: 'Roster type scheduled', roster_pattern_edited: 'Roster change edited', roster_pattern_cancelled: 'Roster change cancelled', roster_extra_marked: 'Extra day marked',
  roster_channels_set: 'Skills changed', roster_team_lead_changed: 'Team lead changed', control_changed: 'Controls changed', permission_changed: 'Permission changed', holiday_added: 'Holiday added', holiday_deleted: 'Holiday deleted',
  adjustment: 'Adjustment', cash_out: 'Cash-out', fnf_payout: 'Paid in FnF', credit_retry: 'Credit retry',
  person_added: 'Person added', role_changed: 'Role changed', role_change_scheduled: 'Role change scheduled', role_change_edited: 'Role change edited', role_change_cancelled: 'Role change cancelled',
  last_days_set: 'Last days entered', login_stopped: 'Login stopped', login_on: 'Login turned on', invite_resent: 'Invite resent', person_exited: 'Login stopped (last day passed)', payroll_pulled: 'Payroll report pulled',
};
export const labelOf = (code: string) => LEAVE_LABELS[code] ?? AUDIT_LABELS[code] ?? (code.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()));
const codesFor = (label: string) => [...Object.entries(LEAVE_LABELS), ...Object.entries(AUDIT_LABELS)].filter(([, l]) => l === label).map(([c]) => c);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One line of detail for a log row of the second kind, from what was recorded. */
export function detailOf(code: string, j: Record<string, unknown> | null): string {
  if (!j) return '';
  const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  if (['control_changed', 'holiday_added', 'holiday_deleted', 'permission_changed'].includes(code)) return `${s(j.what)}: ${s(j.old) || '–'} → ${s(j.new) || '–'}`;
  if (['adjustment', 'cash_out', 'fnf_payout'].includes(code)) {
    const a = Number(j.amount); const pm = s(j.payrollMonth);
    return `${a > 0 ? '+' : ''}${Number.isFinite(a) ? fmtQ(a) : ''}${pm ? ` · ${MON[Number(pm.slice(5, 7)) - 1]} payroll` : ''}`;
  }
  if (code === 'person_added') return `${s(j.rehire) === 'true' || j.rehire === true ? 'Rehired' : 'Added'} as ${s(j.role)} · joins ${s(j.joinedOn)}${j.credit != null ? ` · +${fmtQ(Number(j.credit))} first credit` : ''}`;
  if (code === 'role_changed' || code.startsWith('role_change_')) return `${s(j.from)} → ${s(j.to)}${s(j.on) ? ` · from ${s(j.on)}` : ''}`;
  if (code === 'last_days_set') return `Team ${s(j.team)} · Org ${s(j.org)}${Array.isArray(j.cancelled) ? ` · ${j.cancelled.length} cancelled (exit)` : ''}`;
  if (code === 'payroll_pulled') return `${s(j.month) ? MON[Number(s(j.month).slice(5, 7)) - 1] + ' ' + s(j.month).slice(0, 4) : ''} · ${j.afterLock ? 'after the lock' : 'month so far'} · ${s(j.people)} people`;
  if (code === 'person_exited') return `Last day in the team was ${s(j.lastDayTeam)}`;
  if (code === 'credit_retry') return `${s(j.done)} of ${s(j.due)} credited`;
  return Object.entries(j).filter(([k, v]) => k !== 'reason' && (typeof v === 'string' || typeof v === 'number')).slice(0, 4).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ');
}

export interface AuditFilter { person: number | null; action: string; from: string; leaveId: string; limit: number }
export interface AuditRow { at: string; who: string; action: string; person: string | null; leaveId: string | null; detail: string; reason: string }
const roleName = (r: string | null) => (r === 'admin' ? 'Admin' : r === 'tl' ? 'Team lead' : r === 'quality' ? 'QA analyst' : r ? 'Agent' : '');

export async function auditFeed(db: Db, f: AuditFilter): Promise<{ rows: AuditRow[]; total: number; actions: string[]; people: { id: number; name: string }[] }> {
  const codes = f.action ? codesFor(f.action) : null;
  const where = `WHERE ($1::int IS NULL OR f.person_id = $1) AND ($2::text[] IS NULL OR f.code = ANY($2::text[])) AND ($3::timestamptz IS NULL OR f.at >= $3::timestamptz) AND ($4::text IS NULL OR f.leave_id ILIKE $4)`;
  const feed = `WITH feed AS (
      SELECT e.at, e.actor_user_id, e.event AS code, r.user_id AS person_id, e.leave_id, e.text AS detail, e.reason, NULL::jsonb AS j, e.id
        FROM leave_events e JOIN leave_requests r ON r.leave_id = e.leave_id
      UNION ALL
      SELECT a.ts, a.actor_user_id, a.action, a.target_user_id, NULL, NULL, a.detail->>'reason', a.detail, a.id FROM hrms_audit a)`;
  const params = [f.person, codes && codes.length ? codes : f.action ? ['__none__'] : null, f.from ? `${f.from}T00:00:00+05:30` : null, f.leaveId ? `%${f.leaveId}%` : null];
  const rows = await db.query<{ at: string; code: string; detail: string | null; reason: string | null; j: Record<string, unknown> | null; leave_id: string | null; actor: string | null; actor_role: string | null; person: string | null }>(
    `${feed} SELECT f.at, f.code, f.detail, f.reason, f.j, f.leave_id, ua.name AS actor, ua.role AS actor_role, up.name AS person
       FROM feed f LEFT JOIN users ua ON ua.user_id = f.actor_user_id LEFT JOIN users up ON up.user_id = f.person_id ${where} ORDER BY f.at DESC, f.id DESC LIMIT $5`, [...params, f.limit]);
  const total = Number((await db.query<{ n: string }>(`${feed} SELECT COUNT(*) AS n FROM feed f ${where}`, params))[0].n);
  const present = await db.query<{ code: string }>(`SELECT DISTINCT event AS code FROM leave_events UNION SELECT DISTINCT action FROM hrms_audit`);
  const people = await db.query<{ user_id: number; name: string }>(`SELECT user_id, name FROM users WHERE platform_domain <> 'pcg' AND role IN ('agent','tl','quality') ORDER BY name`);
  return {
    total, actions: [...new Set(present.map(p => labelOf(p.code)))].sort(), people: people.map(p => ({ id: p.user_id, name: p.name })),
    rows: rows.map(r => ({ at: r.at, who: r.actor ? `${r.actor} (${roleName(r.actor_role)})` : 'System', action: labelOf(r.code), person: r.person, leaveId: r.leave_id, detail: r.detail ?? detailOf(r.code, r.j), reason: r.reason ?? '' })),
  };
}
