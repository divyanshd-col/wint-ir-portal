/**
 * Permissions: who can do what, per role. The 21 rules of the prototype, on the portal's four roles: Agent, TL (the Sr TL counts as a TL for now),
 * Quality and Admin (the Manager and HR are both admins). A cell is "live" when the engine reads it, so switching it changes what happens.
 * The others are fixed (they follow how the role works) or follow a setting that lives elsewhere (Approval routing in Controls).
 * Pure and shared with the screen.
 */
export type PermRole = 'agent' | 'tl' | 'quality' | 'admin';
export const PERM_ROLES: PermRole[] = ['agent', 'tl', 'quality', 'admin'];
export const PERM_ROLE_LABEL: Record<PermRole, string> = { agent: 'Agent', tl: 'TL', quality: 'Quality', admin: 'Admin' };

export type RuleKey =
  | 'own' | 'approve_reports' | 'above_t2' | 'above_t3' | 'from_date' | 'over_limit' | 'forward' | 'behalf_approval' | 'behalf_direct' | 'extra_days' | 'roster_set'
  | 'see_team' | 'see_everyone' | 'adjust' | 'cash_out' | 'payroll' | 'role_change' | 'people_manage' | 'credit_alerts' | 'controls' | 'permissions';

export interface RuleDef {
  key: RuleKey;
  /** The prototype's wording. {t2} and {t3} turn into the current thresholds. */
  title: string;
  note: string;
  defaults: PermRole[];
  /** Roles whose cell can be switched. Every other cell is fixed at its default (or follows a setting, see `follows`). */
  live: PermRole[];
  /** At least one of these must stay on: switching the last one off would leave the rule with nobody (it would stop requests being decided). */
  keepOne?: PermRole[];
  /** Cells that show a setting kept elsewhere. */
  follows?: Partial<Record<PermRole, 'routing_after'>>;
  /** Why a fixed cell that is On stays On, and why a fixed cell that is Off stays Off (shown as its tooltip). */
  fixedWhy?: string;
  offWhy?: string;
}

export const RULES: RuleDef[] = [
  { key: 'own', title: 'Apply for own leave, and see own leaves, balance statement and roster', note: 'Admins (HR and the Manager) have no leave of their own in the portal', defaults: ['agent', 'tl', 'quality'], live: ['agent', 'tl', 'quality'], offWhy: 'Admins have no leave of their own in the portal' },
  { key: 'approve_reports', title: 'Approve or reject their reports’ leave and LOP, before the date', note: '', defaults: ['tl', 'admin'], live: ['tl', 'admin'], keepOne: ['tl', 'admin'] },
  { key: 'above_t2', title: 'Approve above {t2}', note: '', defaults: ['admin'], live: ['tl', 'admin'], keepOne: ['tl', 'admin'] },
  { key: 'above_t3', title: 'Approve above {t3}', note: 'In the portal an admin decides above threshold 2 already. Saved in Controls; it starts to apply when the Sr TL and the Manager are separate roles', defaults: ['admin'], live: [], fixedWhy: 'Applies when the Sr TL and the Manager are separate roles' },
  { key: 'from_date', title: 'Decide anything from the leave date onwards', note: 'TL: set in Controls › Approval routing', defaults: ['admin'], live: [], follows: { tl: 'routing_after' }, fixedWhy: 'Admins always decide from the leave date onwards' },
  { key: 'over_limit', title: 'Approve over the daily limit', note: '', defaults: ['admin'], live: ['tl', 'admin'] },
  { key: 'forward', title: 'Forward a request upwards', note: 'TL to an admin', defaults: ['tl'], live: ['tl'], offWhy: 'Only a TL forwards: nobody is above an admin' },
  { key: 'behalf_approval', title: 'Apply on someone’s behalf, needing approval', note: 'Own team only', defaults: ['tl'], live: ['tl'], offWhy: 'Admins apply on behalf with direct approval (next row)' },
  { key: 'behalf_direct', title: 'Apply on someone’s behalf, approved directly, except above {t3}', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'A TL’s requests for others are approved by an admin' },
  { key: 'extra_days', title: 'Approve extra days, or mark a week-off as extra day worked', note: 'TL: own team', defaults: ['tl', 'admin'], live: ['tl', 'admin'] },
  { key: 'roster_set', title: 'Set roster pattern and skills', note: 'TL: own team', defaults: ['tl', 'admin'], live: ['tl', 'admin'] },
  { key: 'see_team', title: 'See their team’s leaves, balances and roster', note: '', defaults: ['tl', 'admin'], live: ['tl'], fixedWhy: 'Admins see everyone (next row)' },
  { key: 'see_everyone', title: 'See everyone’s leaves, balances and roster', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'A TL sees their own team only (row above)' },
  { key: 'adjust', title: 'Make balance adjustments', note: 'Never for themselves', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins change balances' },
  { key: 'cash_out', title: 'Make cash-out entries', note: 'Never for themselves. Includes Paid in FnF', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins change balances' },
  { key: 'payroll', title: 'Get the payroll report', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins get the payroll report' },
  { key: 'role_change', title: 'Change someone’s role or reporting line', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins change roles' },
  { key: 'people_manage', title: 'Add people, create logins, deactivate, enter last days', note: 'Never for themselves', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins manage people' },
  { key: 'credit_alerts', title: 'Get credit-failure alerts and press Retry', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins get credit alerts' },
  { key: 'controls', title: 'Change Controls', note: '', defaults: ['admin'], live: ['admin'], offWhy: 'Only admins change Controls' },
  { key: 'permissions', title: 'Change permissions', note: '', defaults: ['admin'], live: [], fixedWhy: 'Always on, so nobody can lock themselves out', offWhy: 'Only admins change permissions' },
];
export const RULE_KEYS: RuleKey[] = RULES.map(r => r.key);
export const ruleOf = (key: string): RuleDef | undefined => RULES.find(r => r.key === key);
export const isRuleKey = (k: unknown): k is RuleKey => typeof k === 'string' && RULE_KEYS.includes(k as RuleKey);
export const isPermRole = (r: unknown): r is PermRole => typeof r === 'string' && (PERM_ROLES as string[]).includes(r);

/** Every cell: rule key and role → on or off. */
export type Perms = Record<string, boolean>;
export const cellKey = (rule: RuleKey, role: PermRole) => `${rule}:${role}`;
export const defaultPerms = (): Perms => { const p: Perms = {}; for (const r of RULES) for (const role of PERM_ROLES) p[cellKey(r.key, role)] = r.defaults.includes(role); return p; };
/** One cell. A role that isn't one of the four (a super admin, say) has nothing switched on. */
export const permOf = (p: Perms, role: string, rule: RuleKey): boolean => (isPermRole(role) ? p[cellKey(rule, role)] === true : false);

/** The title with the thresholds filled in: 'Approve above threshold 2 (6 days)'. */
export function titleOf(def: RuleDef, t: { t2: number | null; t3: number | null }): string {
  const n = (v: number | null) => (v === null ? '' : ` (${v} ${v === 1 ? 'day' : 'days'})`);
  return def.title.replace('{t2}', `threshold 2${n(t.t2)}`).replace('{t3}', `threshold 3${n(t.t3)}`);
}

/** What a change to one cell would do, or why it can't be made. `current` is the cell as it stands. */
export const FIXED_WHY = 'This role doesn’t have this in the portal';
/** The tooltip of a cell that can't be switched. */
export function fixedReason(def: RuleDef, role: PermRole): string {
  if (def.follows?.[role]) return 'Set in Controls › Approval routing';
  return (def.defaults.includes(role) ? def.fixedWhy : def.offWhy) ?? FIXED_WHY;
}
export function checkChange(current: Perms, rule: RuleKey, role: PermRole, on: boolean): { status: 400 | 409; message: string } | null {
  const def = ruleOf(rule)!;
  if (!def.live.includes(role)) return { status: 400, message: `${PERM_ROLE_LABEL[role]} can’t be changed for this permission: ${fixedReason(def, role)}.` };
  if (current[cellKey(rule, role)] === on) return { status: 409, message: `This is already ${on ? 'On' : 'Off'}. Refresh to see the latest.` };
  if (!on && def.keepOne) {
    const rest = def.keepOne.filter(r => r !== role && current[cellKey(rule, r)]);
    if (!rest.length) return { status: 400, message: `At least one of ${def.keepOne.map(r => PERM_ROLE_LABEL[r]).join(' and ')} must keep this, or no one could decide these requests.` };
  }
  return null;
}
