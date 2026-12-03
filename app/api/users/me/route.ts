import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { readConfig } from '@/lib/config';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  const email  = session.user.email;
  const config = await readConfig();
  const user   = config.users.find(u => (u.email || u.username || '').toLowerCase() === email.toLowerCase());

  // The login role (users table) wins: a stale legacy config.users entry must not override it.
  const role = (session.user as any)?.role ?? user?.role ?? 'agent';
  const { getSkillsForPersona } = await import('@/lib/skills');
  const skills = await getSkillsForPersona(role).catch(() => []);

  return NextResponse.json({
    email,
    role,
    agentName: user?.agentName ?? (session.user as any)?.agentName ?? '',
    isAdmin:   role === 'admin' || !!(session.user as any)?.isAdmin,
    skills,
  });
}
