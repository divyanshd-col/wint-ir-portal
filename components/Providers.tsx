'use client';
import { useEffect } from 'react';
import type { Session } from 'next-auth';
import { getSession, SessionProvider } from 'next-auth/react';

export default function Providers({ session, children }: { session: Session | null; children: React.ReactNode }) {
  // Handed a session, SessionProvider no longer requests it on load. That request also renews the 8 hour
  // sign-in cookie, which the server read in app/layout.tsx cannot do, so still make it.
  useEffect(() => { if (session) void getSession(); }, [session]);
  // Signed out stays undefined, so the provider asks for itself as before.
  return <SessionProvider session={session ?? undefined}>{children}</SessionProvider>;
}
