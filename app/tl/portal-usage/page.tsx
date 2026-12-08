import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import PortalUsageDashboard from '@/components/cx/PortalUsageDashboard';
import { usageScope } from '@/lib/portal-usage';

export const metadata = { title: 'Portal Usage | Wint IR Portal' };

export default async function PortalUsagePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');

  const user = session.user as Record<string, any>;
  const { getUserByEmail } = await import('@/lib/users');
  const dbUser = user?.email ? await getUserByEmail(user.email).catch(() => null) : null;
  // Same rule as /api/cx/portal-usage, which refuses everyone else too.
  const scope = usageScope({ role: dbUser?.role || user?.role, name: dbUser?.name || user?.name, isSuperAdmin: Boolean(user?.isSuperAdmin) });
  if (scope.kind === 'none') redirect('/tl/member-analytics');

  return (
    <div className="p-6 md:p-8 overflow-y-auto min-w-0 max-w-7xl">
      <PortalUsageDashboard />
    </div>
  );
}
