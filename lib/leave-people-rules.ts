/**
 * People management: the rules that need no database, shared by the server and the screen.
 */
export type PersonRole = 'agent' | 'tl' | 'quality' | 'admin';
export const PERSON_ROLES: PersonRole[] = ['agent', 'tl', 'quality', 'admin'];
export const ROLE_LABEL: Record<string, string> = { agent: 'Agent', tl: 'TL', quality: 'Quality', admin: 'Admin' };
/** People who earn leave and use the roster. An admin (HR or the Manager) is outside the leave rules. */
export const LEAVE_ROLES: string[] = ['agent', 'tl', 'quality'];
export const LEVELS = ['L1', 'L2', 'L3'];

const isoOk = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isIso = isoOk;

/**
 * The first credit for someone who joins part-way through a month: the monthly credit × days left (joining day included) ÷ days in the month,
 * rounded up to a whole day. Joining on the 1st is the ordinary monthly credit.
 */
export function partMonthCredit(joinedOn: string, monthly: number): { left: number; days: number; raw: number; credit: number; full: boolean } {
  const [y, m, d] = joinedOn.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const left = days - d + 1;
  const raw = (monthly * left) / days;
  const full = d === 1;
  return { left, days, raw: Math.round(raw * 100) / 100, credit: full ? monthly : Math.ceil(raw - 1e-9), full };
}

/** How far ahead a joining date can be set, and the earliest: the 1st of the current month (earlier months are never credited by hand). */
export const MAX_JOIN_AHEAD_DAYS = 90;
export const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;

/** A request that runs past the last day in the team is cancelled. */
export const EXIT_CANCEL_STATUSES = ['In process', 'Pending for approval', 'Approved', 'Auto-approved'];

export function validateLastDays(team: unknown, org: unknown, today: string): string | null {
  if (!isoOk(team)) return 'Pick the last day in the team.';
  if (!isoOk(org)) return 'Pick the last day in the org.';
  if (team < today) return 'A last day can’t be in the past.';
  if (org < team) return 'The last day in the org must be the same as the last day in the team, or later.';
  if (org > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`) return 'That last day is too far away.';
  return null;
}
