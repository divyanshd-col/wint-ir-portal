import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import MyQualityChatsPage from '@/components/ir/MyQualityChatsPage';

export default async function AgentQualityChatsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');

  const role = (session.user as any)?.role || '';
  const { hasSkill, getSkillsForPersona } = await import('@/lib/skills');
  const skills = (session.user as any)?.skills || (await getSkillsForPersona(role));
  if (!hasSkill({ ...(session.user as any), skills }, 'agent:my_chats:access')) redirect('/quality');

  const email = (session.user as any)?.email || '';
  if (role.toLowerCase() === 'agent') {
    redirect('/quality');
  }
  const { getUserByEmail } = await import('@/lib/users');
  const [config, dbUser] = await Promise.all([
    readConfig(),
    email ? getUserByEmail(email).catch(() => null) : Promise.resolve(null),
  ]);
  const configUser = config.users.find((u: any) => (u.email || u.username)?.toLowerCase() === email.toLowerCase());
  const agentName: string = configUser?.agentName || dbUser?.name || email.split('@')[0] || 'Agent';

  return <MyQualityChatsPage agentName={agentName} />;
}
