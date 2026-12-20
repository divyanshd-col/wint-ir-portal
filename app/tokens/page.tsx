import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import TokenUsageClient from '@/components/tokens/TokenUsageClient';

export const metadata = {
  title: 'Token Usage & Cost Intelligence – Wint IR Portal',
};

export default async function TokenUsagePage() {
  const session = await getServerSession(authOptions);
  if (!session || !session.user) redirect('/login');

  const user = session.user as any;
  const isAdmin = !!user.isAdmin || user.role === 'admin';
  if (!isAdmin && user.role !== 'quality' && user.role !== 'tl') redirect('/quality');

  return <TokenUsageClient />;
}
