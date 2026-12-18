import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import { readConfig } from '@/lib/config';
import HomeClient from '@/components/HomeClient';

export default async function ChatPage() {
  const [config, session] = await Promise.all([
    readConfig(),
    getServerSession(authOptions),
  ]);
  if (!config.isConfigured) redirect('/setup');
  if (!session) redirect('/login');

  const isAdmin = (session.user as any)?.isAdmin ?? false;
  const username = (session.user?.name || session.user?.email || 'Investor') as string;
  const role = (session.user as any)?.role ?? 'agent';
  const historyEnabled = config.conversationHistoryEnabled ?? false;

  return (
    <div className="flex h-screen bg-[var(--page-bg)]">
      <HomeClient username={username} isAdmin={isAdmin} role={role} historyEnabled={historyEnabled} />
    </div>
  );
}
