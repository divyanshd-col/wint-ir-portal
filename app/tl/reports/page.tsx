import { Suspense } from 'react';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import AgentReportsClient from '@/components/ir/AgentReportsClient';
import Skeleton from '@/components/shell/Skeleton';

export default async function TLReportsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');

  const userAny = session.user as Record<string, string | undefined>;
  const rawRole = userAny?.role;
  const role = rawRole || (userAny?.isAdmin ? 'admin' : 'agent');
  const email = userAny?.email || '';

  const [{ getUserByEmail }, { hasSkill, getSkillsForPersona }, config] = await Promise.all([
    import('@/lib/users'),
    import('@/lib/skills'),
    readConfig(),
  ]);
  const dbUser = email ? await getUserByEmail(email).catch(() => null) : null;
  const resolvedRole = dbUser?.role || role;
  const skills = (session.user as any)?.skills || (await getSkillsForPersona(resolvedRole));

  if (!hasSkill({ ...userAny, role: resolvedRole, skills }, 'tl:reports:access')) redirect('/quality');
  const configUser = config.users.find((u: any) => (u.email || u.username).toLowerCase() === email.toLowerCase());
  const name = dbUser?.name || configUser?.agentName || email.split('@')[0];

  if (resolvedRole === 'tl') {
    redirect('/quality?section=performance&sub=scorecard');
  }

  // Render the same report client component but with TL/Admin role so it runs in read-only mode for comments
  return (
    <Suspense fallback={<div className="p-8 text-zinc-500 font-sans text-sm"><Skeleton label="Loading Reports" /></div>}>
      <AgentReportsClient agentName={name} role={resolvedRole} />
    </Suspense>
  );
}
