/** Top-level navigation rules: which tabs a user sees, which one is active, where each role lands. Pure, so it is unit-tested. */

/** Scalloped badge outline behind the Quality (check) and Disputes (!) sidebar icons. */
export const BADGE_PATH = 'M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76z';

export type TabKey = 'chat' | 'analytics' | 'quality' | 'roster' | 'leave' | 'settings' | 'pcg-calls' | 'pcg-scorecard' | 'pcg-disputes' | 'bonds';
export interface NavTab { key: TabKey; label: string; href: string }

// Same defaults the sidebars use when a session carries no explicit skills.
const DEFAULT_ROLE_SKILLS: Record<string, string[]> = {
  tl: ['chat:access', 'analytics:access', 'call_analysis:access', 'cx_dashboard:access', 'quality:analytics:access', 'roster:view:access', 'roster:manage:access', 'leave:approve:access'],
  quality: ['chat:access', 'cx_dashboard:access', 'quality:analytics:access', 'roster:view:access'],
  agent: ['chat:access', 'quality:analytics:access'], // Roster is off for agents for now: grant roster:view:access to the agent persona in Settings > Skills to open it
};

export function hasNavSkill(role: string | undefined, skills: string[] | undefined, req: string): boolean {
  if (role === 'admin') return true;
  const effective = skills && skills.length ? skills : DEFAULT_ROLE_SKILLS[role ?? ''] ?? [];
  return effective.includes(req);
}

const TABS: (NavTab & { skill: string | string[] })[] = [
  { key: 'chat',      label: 'IR Assistant',   href: '/chat',      skill: 'chat:access' },
  { key: 'analytics', label: 'MCP', href: '/analytics', skill: 'analytics:access' },
  { key: 'quality',   label: 'Quality',   href: '/quality',   skill: 'quality:analytics:access' },
  { key: 'roster',    label: 'Roster',    href: '/roster',    skill: 'roster:view:access' },
  { key: 'leave',     label: 'Leave',     href: '/leave',     skill: ['leave:use:access', 'leave:approve:access'] }, // off for everyone but admins (and TLs, to approve) until switched on in Settings > Skills
  { key: 'bonds',     label: 'Bonds',     href: '/bonds',     skill: 'bonds:view:access' }, // competitor bond tracker: admins by default, grant in Settings > Skills
  { key: 'settings',  label: 'Settings',  href: '/settings',  skill: 'settings:manage:access' }, // shown by the top bar as an icon, not a tab
];

export function topTabs(role: string | undefined, skills: string[] | undefined, activeDomain: 'cx' | 'pcg' = 'cx'): NavTab[] {
  if (activeDomain === 'pcg') {
    return [];
  }
  return TABS.filter((t) => [t.skill].flat().some((k) => hasNavSkill(role, skills, k))).map(({ key, label, href }) => ({ key, label, href }));
}

const AREAS: [TabKey, string[]][] = [
  ['chat', ['/chat']],
  ['analytics', ['/analytics', '/call-analysis', '/cx']],
  ['quality', ['/quality', '/tl', '/agent']],
  ['roster', ['/roster']],
  ['leave', ['/leave']],
  ['bonds', ['/bonds']],
  ['settings', ['/settings', '/tokens']],
  ['pcg-calls', ['/admin/pcg-calls', '/pcg']],
];

const inPath = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

export function activeTab(pathname: string): TabKey | null {
  return AREAS.find(([, bases]) => bases.some((b) => inPath(pathname, b)))?.[0] ?? null;
}

/** Admins, team leads, QA and IR agents in the CX workspace get one sidebar (components/tl/TLNav.tsx) instead of the top bar. */
export const usesTlNav = (u?: { role?: string; activeDomain?: string; platformDomain?: string }) =>
  ['admin', 'tl', 'quality', 'agent'].includes(u?.role?.toLowerCase() ?? '') && (u?.activeDomain || u?.platformDomain) !== 'pcg';

/** Which sidebar item a page belongs to. */
export function tlActiveKey(pathname: string, section: string | null): 'chat' | 'performance' | 'quality' | 'disputes' | 'ai-accuracy' | 'mcp' | null {
  if (pathname === '/quality') return section === 'quality' || section === 'disputes' || section === 'ai-accuracy' ? section : 'performance';
  if (inPath(pathname, '/quality') || pathname.startsWith('/tl/quality-')) return 'quality';
  if (inPath(pathname, '/tl')) return 'performance';
  const area = activeTab(pathname);
  return area === 'chat' ? 'chat' : area === 'analytics' ? 'mcp' : null;
}

export const isAuthPath = (pathname: string) => ['/login', '/setup', '/set-password'].some((b) => inPath(pathname, b));

/** The name at the top of the sidebar: the workspace, then the role. Admins see the workspace alone. */
export function brandName(domain: 'cx' | 'pcg', role: string | undefined): string {
  const suffix = domain === 'pcg' ? { agent: 'RM', tl: 'TL' }[role ?? ''] : { agent: 'IR', tl: 'TL', quality: 'QA' }[role ?? ''];
  return ['Wint', domain.toUpperCase(), suffix].filter(Boolean).join(' ');
}
