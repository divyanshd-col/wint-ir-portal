'use client';

import React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ViewHeader from '../ir/ViewHeader';
import RoleShell, { type NavItem } from '../RoleShell';

interface Props {
  role:     string;
  email?:   string;
  name:     string;
  skills?:  string[];
  children: React.ReactNode;
}

const BarChartIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>
  </svg>
);
const TrendingUpIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>
  </svg>
);
const PhoneIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3-8.63 2 2 0 0 1 2-2.18h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>
  </svg>
);
const UserIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
  </svg>
);
const StarIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
  </svg>
);

const DocumentIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <polyline points="14 2 14 8 20 8"/>
    <line x1="16" y1="13" x2="8" y2="13"/>
    <line x1="16" y1="17" x2="8" y2="17"/>
    <polyline points="10 9 9 9 8 9"/>
  </svg>
);

const TrophyIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
    <path d="M4 22h16" />
    <path d="M10 14.66V17c0 .55-.45 1-1 1H7" />
    <path d="M14 14.66V17c0 .55.45 1 1 1h2" />
    <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
  </svg>
);

// The admin sidebar (components/tl/TLNav.tsx): one entry per job, not one per role. The evaluation screens give admin
// every override, so the TL and IR Agent copies of them are not listed.
export const NAV_ALL: NavItem[] = [
  { label: 'Analytics',           href: '/quality',                  icon: BarChartIcon,   roles: ['admin'] },
  { label: 'IR Performance',      href: '/tl/ir-performance',        icon: TrophyIcon,     roles: ['admin'] },
  { label: 'Quality',             href: '/quality/chat-evaluation',  icon: StarIcon,       roles: ['admin'] },
  { label: 'Team Analytics',      href: '/tl',                       icon: TrendingUpIcon, roles: ['admin'] },
  { label: 'Member Analytics',    href: '/tl/member-analytics',      icon: UserIcon,       roles: ['admin'] },
  { label: 'IR Reports',          href: '/tl/reports',               icon: DocumentIcon,   roles: ['admin'] },
];

const ROLE_LABELS: Record<string, string> = {
  admin:   'Admin',
  quality: 'QA Analyst',
  tl:      'Team Lead',
  agent:   'IR Agent',
};

import { useSession } from 'next-auth/react';

const PCG_NAV: NavItem[] = [
  { label: 'PCG Calls & Analytics', href: '/admin/pcg-calls', icon: PhoneIcon, roles: ['admin', 'tl', 'agent'], section: 'PCG' },
  { label: 'RM Weekly Scorecards',  href: '/admin/pcg-calls?tab=scorecard', icon: DocumentIcon, roles: ['admin', 'tl', 'agent'], section: 'PCG' },
];

export default function QualityShell({ role, name, skills, children }: Props) {
  const { data: session } = useSession();
  const user = session?.user as any;
  const pathname = usePathname() || '';
  const router = useRouter();
  const platformDomain = user?.platformDomain || 'cx';
  const activeDomain: 'cx' | 'pcg' = user?.activeDomain || (platformDomain === 'pcg' ? 'pcg' : 'cx');

  const resolvedRole = (role || user?.role || '').toLowerCase();
  // In CX the sidebar is components/tl/TLNav.tsx (or the QA dashboard's own). Admin pages keep the content padding.
  if (activeDomain !== 'pcg') {
    if (resolvedRole !== 'admin') return <>{children}</>;
    return (
      <div className="quality-shell-container">
        <div className="quality-shell-body">
          <main className={`quality-shell-main${pathname.endsWith('-evaluation') ? ' page-panel' : ''}`} style={pathname.endsWith('-evaluation') ? { padding: '0 24px 24px' } : undefined}>
            {pathname.endsWith('-evaluation') && (
              // ViewHeader brings its own side margins; cancel them so it lines up with the page below.
              <div style={{ margin: '0 -24px 20px' }}>
                <ViewHeader title="Quality" groups={[{ label: 'Channel', value: pathname, onChange: router.push, options: [['/quality/chat-evaluation', 'Chats'], ['/quality/call-evaluation', 'Calls'], ['/quality/email-evaluation', 'Emails']] }]} />
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    );
  }

  return (
    <RoleShell
      role={role}
      name={name}
      skills={skills}
      navItems={PCG_NAV}
      roleLabel={ROLE_LABELS[role] ?? role}
    >
      {children}
    </RoleShell>
  );
}
