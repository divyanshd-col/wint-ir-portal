import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import MyQualityEmailsPage from '@/components/ir/MyQualityEmailsPage';

export default async function AgentQualityEmailsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');

  const role = ((session.user as any)?.role || '').toLowerCase();
  const email = (session.user as any)?.email || '';
  if (role === 'agent') {
    redirect('/quality');
  }
  const { getUserByEmail } = await import('@/lib/users');
  const [config, dbUser] = await Promise.all([
    readConfig().catch(() => ({} as any)),
    email ? getUserByEmail(email).catch(() => null) : Promise.resolve(null),
  ]);
  const configUser = config.users?.find((u: any) => (u.email || u.username)?.toLowerCase() === email.toLowerCase());
  const agentName: string = configUser?.agentName || dbUser?.name || email.split('@')[0] || 'Agent';

  return <MyQualityEmailsPage agentName={agentName} />;
}
