import { query } from '@/lib/cx/db';
import { HttpError } from '@/lib/roster-server';
import { parseRouting, type RulePerms } from '@/lib/leave-rules';
import { PERM_ROLES, RULES, cellKey, defaultPerms, permOf, type Perms, type RuleKey } from '@/lib/leave-permissions-rules';
import type { Db } from '@/lib/leave-server';

/**
 * Reading the Permissions: what each role may do. The defaults live in code (leave-permissions-rules.ts); only changes are stored (hrms_permissions).
 * Cells that are fixed stay at their default, and the TL's "decide from the leave date onwards" follows Approval routing in Controls. A database
 * that doesn't have the table yet (migration 052) simply uses the defaults.
 */
let tableSeen = false;
async function tableThere(db: Db): Promise<boolean> {
  if (tableSeen) return true;
  const r = await db.query<{ ok: boolean }>(`SELECT to_regclass('public.hrms_permissions') IS NOT NULL AS ok`);
  tableSeen = !!r[0]?.ok;
  return tableSeen;
}

export async function loadPerms(db: Db = { query }): Promise<Perms> {
  const p = defaultPerms();
  if (await tableThere(db)) {
    const rows = await db.query<{ rule_key: string; role: string; allowed: boolean }>(`SELECT rule_key, role, allowed FROM hrms_permissions`);
    for (const r of rows) {
      const def = RULES.find(x => x.key === r.rule_key);
      if (def && (def.live as string[]).includes(r.role)) p[`${r.rule_key}:${r.role}`] = r.allowed; // a fixed cell never follows a stored value
    }
  }
  const st = await db.query<{ value: string }>(`SELECT value FROM leave_settings WHERE key = 'approval_routing'`);
  p[cellKey('from_date', 'tl')] = parseRouting(st[0]?.value).routingAfter === 'tl';
  return p;
}

/** The cells the rules engine reads. */
export function rulePermsFrom(p: Perms): RulePerms {
  return {
    tlApprove: permOf(p, 'tl', 'approve_reports'), adminApprove: permOf(p, 'admin', 'approve_reports'),
    tlAboveT2: permOf(p, 'tl', 'above_t2'), adminAboveT2: permOf(p, 'admin', 'above_t2'),
    tlOverLimit: permOf(p, 'tl', 'over_limit'), adminOverLimit: permOf(p, 'admin', 'over_limit'),
    tlForward: permOf(p, 'tl', 'forward'),
  };
}

export const NOT_ALLOWED = 'Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.';

/** Stops the request (403) unless Permissions allows this role. */
export async function requireRule(role: string, rule: RuleKey, db: Db = { query }): Promise<void> {
  if (!permOf(await loadPerms(db), role, rule)) throw new HttpError(403, NOT_ALLOWED);
}
/** True when at least one of the rules is on for the role. */
export async function anyRule(role: string, rules: RuleKey[], db: Db = { query }): Promise<boolean> {
  const p = await loadPerms(db);
  return rules.some(r => permOf(p, role, r));
}
export { PERM_ROLES };
