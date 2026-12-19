'use client';

import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { hasNavSkill, tlActiveKey } from '@/lib/nav';
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher';
import TLTools from '@/components/tl/TLTools';
import { NAV_ALL } from '@/components/quality/QualityShell';

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const ICONS = {
  chat: icon(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
  performance: icon(<path d="M18 20V10M12 20V4M6 20v-6" />),
  quality: icon(<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.3L5.8 21 7 14.1l-5-4.9 6.9-1z" />),
  disputes: icon(<><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></>),
  'ai-accuracy': icon(<><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" /></>),
  notes: icon(<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />),
  calendar: icon(<path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18" />),
  mcp: icon(<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" />),
  roster: icon(<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />),
  leave: icon(<path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18M9 16l2 2 4-4" />),
  bonds: icon(<path d="M23 6l-9.5 9.5-5-5L1 18M17 6h6v6" />),
  cx: icon(<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" />),
  calls: icon(<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />),
  tokens: icon(<path d="M13 2 3 14h9l-1 8 10-12h-9z" />),
  settings: icon(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></>),
};

/** The one navigation for admins, team leads, QA and IR agents, on every page in place of the top bar. The top bar passes in the pieces it owns. */
export default function TLNav({ bell, usage, account }: { bell: ReactNode; usage: ReactNode; account: ReactNode }) {
  const pathname = usePathname() || '/';
  const section = useSearchParams().get('section');
  const { data: session } = useSession();
  const user = session?.user;
  const [collapsed, setCollapsed] = useState(false);
  const [tool, setTool] = useState<'notes' | 'calendar' | null>(null);
  const closeTool = useCallback(() => setTool(null), []);

  // Same storage key as the other sidebars.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('wint_sidebar');
      setCollapsed(saved ? saved === 'collapsed' : window.innerWidth <= 1100);
    } catch { /* storage blocked: stay expanded */ }
  }, []);
  const toggle = () => setCollapsed(prev => {
    const next = !prev;
    try { localStorage.setItem('wint_sidebar', next ? 'collapsed' : 'expanded'); } catch { /* ignore */ }
    return next;
  });

  const sessionRole = user?.role?.toLowerCase();
  const role = sessionRole === 'agent' || sessionRole === 'admin' || sessionRole === 'quality' ? sessionRole : 'tl';
  // CX Dashboard and Call Analysis can be switched off in Settings, and their pages bounce when they are.
  const [flags, setFlags] = useState<{ cxDashboardEnabled?: boolean; callAnalysisEnabled?: boolean }>({});
  useEffect(() => {
    if (role !== 'admin') return;
    fetch('/api/config').then(r => (r.ok ? r.json() : {})).then(setFlags).catch(() => {});
  }, [role]);
  const can = (skill: string) => hasNavSkill(role, user?.skills, skill);
  // Without a ?section=, /quality opens on Quality for IR agents and on Performance for team leads.
  const active = tlActiveKey(pathname, section ?? (role === 'agent' && pathname === '/quality' ? 'quality' : null));

  const row = (href: string, label: string, glyph: ReactNode, on: boolean, scroll?: boolean) => (
    <Link href={href} scroll={scroll} className={`quality-shell-sidebar-link${on ? ' active' : ''}`} aria-current={on ? 'page' : undefined} aria-label={label} title={collapsed ? label : undefined}>
      <span>{glyph}</span>
      <span className="quality-shell-sidebar-label">{label}</span>
    </Link>
  );
  const link = (key: keyof typeof ICONS, href: string, label: string) => row(href, label, ICONS[key], active === key);
  const page = (key: keyof typeof ICONS, href: string, label: string, scroll?: boolean) => row(href, label, ICONS[key], pathname === href || pathname.startsWith(`${href}/`), scroll);
  const toolButton = (key: 'notes' | 'calendar', label: string) => (
    <button type="button" onClick={() => setTool(key)} className="quality-shell-sidebar-link quality-shell-sidebar-btn" aria-label={label} title={collapsed ? label : undefined}>
      <span>{ICONS[key]}</span>
      <span className="quality-shell-sidebar-label">{label}</span>
    </button>
  );

  return (
    <nav className={`quality-shell-sidebar tl-nav${collapsed ? ' collapsed' : ''}`} aria-label="Main">
      <div className="quality-shell-sidebar-head">
        {!collapsed && <WorkspaceSwitcher />}
        <button type="button" className="quality-shell-sidebar-toggle" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
        </button>
      </div>
      {collapsed && <div className="quality-shell-ws-collapsed"><WorkspaceSwitcher collapsed /></div>}

      <div className="tl-nav-scroll">
        {can('chat:access') && link('chat', '/chat', 'AI Chat')}
        {role === 'admin' ? (
          <>
            {/* Quality stays lit on all three of its channels (chat, call and email evaluation). */}
            {NAV_ALL.map(p => (
              <Fragment key={p.href}>
                {row(p.href, p.label, <p.icon />, pathname === p.href || (p.href.endsWith('-evaluation') && pathname.endsWith('-evaluation')))}
              </Fragment>
            ))}
            <div className="quality-shell-sidebar-title">Team</div>
            {page('roster', '/roster', 'Roster')}
            {page('leave', '/leave', 'Leave')}
            {page('bonds', '/bonds', 'Bonds')}
          </>
        ) : can('quality:analytics:access') && (
          <>
            {link('performance', '/quality?section=performance', 'Performance')}
            {link('quality', '/quality?section=quality', 'Quality')}
            {link('disputes', '/quality?section=disputes', 'Disputes')}
            {role === 'quality' && link('ai-accuracy', '/quality?section=ai-accuracy', 'AI Accuracy')}
          </>
        )}
        {bell}
        <div className="quality-shell-sidebar-title">Tools</div>
        {toolButton('notes', 'Quick notes')}
        {toolButton('calendar', 'Holiday calendar')}
        {/* Never for IR agents, whatever skills they are given: their connection is refused (lib/mcp/tokens.ts). */}
        {role !== 'agent' && can('analytics:access') && row('/analytics', 'MCP connector', ICONS.mcp, role === 'admin' ? pathname === '/analytics' : active === 'mcp', false)}
        {role === 'admin' && (
          <>
            {flags.cxDashboardEnabled && page('cx', '/cx', 'CX Dashboard')}
            {flags.callAnalysisEnabled && page('calls', '/call-analysis', 'Call Analysis')}
            {page('tokens', '/tokens', 'Token usage')}
          </>
        )}
        {usage}
        {role === 'admin' && page('settings', '/settings', 'Settings', false)}
      </div>

      <div className="tl-nav-foot">{account}</div>
      <TLTools tool={tool} onClose={closeTool} notesKey={{ admin: 'wint_admin_notes', agent: 'wint_dhanush_notes', tl: 'wint_harsh_notes', quality: 'wint_qa_notes' }[role]} />
    </nav>
  );
}
