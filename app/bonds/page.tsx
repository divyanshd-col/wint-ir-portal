import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { authOptions } from '@/auth';
import { hasNavSkill } from '@/lib/nav';
import BondTracker from '@/components/bonds/BondTracker';

export const metadata: Metadata = {
  title: 'Bond Tracker – Wint IR Portal',
  // Links on this page open competitor sites: never tell them which page (or portal) the click came from.
  referrer: 'no-referrer',
};

/** Gated on the live skill (like /roster), so granting it in Settings > Skills works without a new login. */
export default async function BondsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect('/login');
  const u = session.user as { role?: string; skills?: string[]; isAdmin?: boolean };
  if (!hasNavSkill(u.role, u.skills, 'bonds:view:access')) redirect('/');
  return <BondTracker canRun={!!u.isAdmin || u.role === 'admin'} />;
}
