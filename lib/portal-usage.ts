import { query } from '@/lib/cx/db';

/**
 * Portal usage: logins per user over the last N days, from identity_audit 'login_success' rows (sign-ins, not page views;
 * a session lasts 8h). CX only for now: every scope is limited to users with domain cx or both. Who sees whom:
 *   admin / super admin → every active CX user
 *   usage POC           → every CX IR (role agent)
 *   tl                  → the IRs mapped to them (getAgentNamesByTL)
 *   anyone else         → nothing
 */

// ponytail: named list; move to a Settings > Skills grant if the POC list starts changing.
export const USAGE_POC_NAMES = ['yashika', 'manorathi'];

export type UsageScope = { kind: 'all' } | { kind: 'irs' } | { kind: 'team' } | { kind: 'none' };

export function usageScope(u: { role?: string | null; name?: string | null; isSuperAdmin?: boolean }): UsageScope {
  if (u.isSuperAdmin || u.role === 'admin') return { kind: 'all' };
  if (USAGE_POC_NAMES.includes((u.name ?? '').trim().toLowerCase())) return { kind: 'irs' };
  if (u.role === 'tl') return { kind: 'team' };
  return { kind: 'none' };
}

export interface UsageRow {
  name: string;
  role: string;
  tl: string | null;
  logins: number;
  daysActive: number;
  lastLogin: string | null;
}

/** `teamNames` is used only for scope 'team' (lower-cased agent names). Test accounts are left out. */
export async function fetchUsage(scope: UsageScope, days: number, teamNames: string[] = []): Promise<UsageRow[]> {
  if (scope.kind === 'none' || (scope.kind === 'team' && teamNames.length === 0)) return [];
  return query<UsageRow>(
    `WITH l AS (
       SELECT lower(target_email) AS e, ts FROM identity_audit
       WHERE action = 'login_success' AND ts > now() - make_interval(days => $1)
     )
     SELECT u.name, u.role,
            (SELECT NULLIF(trim(a.tl_name), '') FROM agents a WHERE lower(a.name) = lower(u.name) AND a.status = 'active' LIMIT 1) AS "tl",
            COUNT(l.ts)::int AS "logins",
            COUNT(DISTINCT (l.ts AT TIME ZONE 'Asia/Kolkata')::date)::int AS "daysActive",
            u.last_login AS "lastLogin"
     FROM users u
     LEFT JOIN l ON l.e = lower(u.email)
     WHERE u.status = 'active'
       AND u.name NOT LIKE 'Test %'
       AND u.platform_domain IN ('cx', 'both')
       AND ($2 <> 'irs'  OR u.role = 'agent')
       AND ($2 <> 'team' OR lower(u.name) = ANY($3::text[]))
     GROUP BY u.user_id
     ORDER BY "logins" DESC, u.name`,
    [days, scope.kind, teamNames],
  );
}
