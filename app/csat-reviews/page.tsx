import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { redirect } from 'next/navigation';
import CsatReviewsPage from '@/components/cx/CsatReviewsPage';

export const metadata = { title: 'CSAT Reviews | Wint IR Portal' };

export default async function CsatReviewsRoute() {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect('/login');

  const user = session.user as Record<string, any>;
  const role = String(user.role || (user.isAdmin ? 'admin' : 'agent')).toLowerCase();
  const isAdmin = role === 'admin' || Boolean(user.isAdmin);

  if (!isAdmin && role !== 'tl') {
    redirect('/quality');
  }

  return <CsatReviewsPage isAdmin={isAdmin} />;
}
