import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { getAgentNamesByTL } from '@/lib/robylon/db';
import { fetchUsage, usageScope } from '@/lib/portal-usage';

export const dynamic = 'force-dynamic';

/**
 * GET /api/cx/portal-usage?days=7|30|90
 * Logins per user for the last N days (default 30), scoped by lib/portal-usage.ts: admins see everyone, the usage POCs see all CX IRs,
 * TLs see their own team, everyone else gets 403.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const user = session?.user as Record<string, any> | undefined;
  const email = String(user?.email ?? '').toLowerCase().trim();
  if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { getUserByEmail } = await import('@/lib/users');
  const dbUser = await getUserByEmail(email).catch(() => null);
  const name = dbUser?.name || user?.name || '';
  const scope = usageScope({ role: dbUser?.role || user?.role, name, isSuperAdmin: Boolean(user?.isSuperAdmin) });
  if (scope.kind === 'none') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const days = [7, 30, 90].includes(Number(req.nextUrl.searchParams.get('days'))) ? Number(req.nextUrl.searchParams.get('days')) : 30;

  try {
    const team = scope.kind === 'team' ? (await getAgentNamesByTL(name)).map(n => n.trim().toLowerCase()) : [];
    const rows = await fetchUsage(scope, days, team);
    return NextResponse.json({ scope: scope.kind, days, rows });
  } catch (e) {
    console.error('[portal-usage]', e);
    return NextResponse.json({ error: 'Could not load portal usage.' }, { status: 500 });
  }
}
