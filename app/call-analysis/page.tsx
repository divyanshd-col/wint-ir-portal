import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import CallAnalysisClient from '@/components/CallAnalysisClient';

export default async function CallAnalysisPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');
  const user = session.user as any;
  const { hasSkill, getSkillsForPersona } = await import('@/lib/skills');
  const [skills, config] = await Promise.all([
    user?.skills ? Promise.resolve(user.skills) : getSkillsForPersona(user?.role),
    readConfig(),
  ]);
  if (!hasSkill({ ...user, skills }, 'call_analysis:access')) redirect('/');
  if (!config.callAnalysisEnabled) redirect('/');
  const flags = {
    callAnalysis: config.callAnalysisEnabled ?? false,
    cxDashboard: config.cxDashboardEnabled ?? false,
  };

  return (
    <CallAnalysisClient
      username={user.email ?? ''}
      role={user.role ?? ''}
      isAdmin={!!user.isAdmin}
      flags={flags}
    />
  );
}
