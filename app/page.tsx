import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';

// "/" has no page of its own: it sends each user to their home. Chat lives at /chat (top bar tab).
// The checks below are the same ones the target pages make, so a redirect can never bounce back here.
export default async function Home() {
  const [config, session] = await Promise.all([
    readConfig(),
    getServerSession(authOptions),
  ]);
  if (!config.isConfigured) redirect('/setup');
  if (!session) redirect('/login');

  const user = session.user as any;
  const role = (user?.role || '').toLowerCase();
  const isPcg = user?.activeDomain === 'pcg' || user?.platformDomain === 'pcg';

  // No CX role has a launcher page: the sidebar reaches everything, so they open on AI Chat.
  if (!isPcg && ['admin', 'tl', 'agent', 'quality'].includes(role)) redirect('/chat');

  const { hasSkill, getSkillsForPersona } = await import('@/lib/skills');
  const withSkills = { ...user, skills: user.skills || (await getSkillsForPersona(user.role)) };

  if (hasSkill(withSkills, 'analytics:access')) redirect('/analytics');
  if (['admin', 'quality', 'tl', 'agent'].includes(user.role ?? '') && hasSkill(withSkills, 'quality:analytics:access')) redirect('/quality');
  redirect('/chat');
}
