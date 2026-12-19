'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { hasNavSkill, tlActiveKey } from '@/lib/nav';
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher';
import TLTools from '@/components/tl/TLTools';

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const ICONS = {
  chat: icon(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
  performance: icon(<path d="M18 20V10M12 20V4M6 20v-6" />),
  quality: icon(<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.3L5.8 21 7 14.1l-5-4.9 6.9-1z" />),
  disputes: icon(<><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></>),
  notes: icon(<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />),
  calendar: icon(<path d="M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM16 2v4M8 2v4M3 10h18" />),
  mcp: icon(<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" />),
};

/** The team lead's one navigation, on every page in place of the top bar. The top bar passes in the pieces it owns. */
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

  const can = (skill: string) => hasNavSkill('tl', user?.skills, skill);
  const canSwitch = Boolean(user?.isSuperAdmin) || user?.platformDomain === 'both';
  const active = tlActiveKey(pathname, section);

  const link = (key: keyof typeof ICONS, href: string, label: string, scroll?: boolean) => (
    <Link href={href} scroll={scroll} className={`quality-shell-sidebar-link${active === key ? ' active' : ''}`} aria-current={active === key ? 'page' : undefined} aria-label={label} title={collapsed ? label : undefined}>
      <span>{ICONS[key]}</span>
      <span className="quality-shell-sidebar-label">{label}</span>
    </Link>
  );
  const toolButton = (key: 'notes' | 'calendar', label: string) => (
    <button type="button" onClick={() => setTool(key)} className="quality-shell-sidebar-link quality-shell-sidebar-btn" aria-label={label} title={collapsed ? label : undefined}>
      <span>{ICONS[key]}</span>
      <span className="quality-shell-sidebar-label">{label}</span>
    </button>
  );

  return (
    <nav className={`quality-shell-sidebar tl-nav${collapsed ? ' collapsed' : ''}`} aria-label="Main">
      <div className="quality-shell-sidebar-head">
        {canSwitch ? (!collapsed && <WorkspaceSwitcher />) : <div className="quality-shell-sidebar-title">Wint CX</div>}
        <button type="button" className="quality-shell-sidebar-toggle" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
        </button>
      </div>
      {canSwitch && collapsed && <div className="quality-shell-ws-collapsed"><WorkspaceSwitcher collapsed /></div>}
      {bell}

      <div className="tl-nav-scroll">
        {can('chat:access') && link('chat', '/chat', 'AI Chat')}
        {/* The chat page puts "New chat" and recent chats here (components/Sidebar.tsx). */}
        <div id="tl-nav-chat" />
        {can('quality:analytics:access') && (
          <>
            {link('performance', '/quality?section=performance', 'Performance')}
            {link('quality', '/quality?section=quality', 'Quality')}
            {link('disputes', '/quality?section=disputes', 'Disputes')}
          </>
        )}
        <div className="quality-shell-sidebar-title">Tools</div>
        {toolButton('notes', 'Quick notes')}
        {toolButton('calendar', 'Holiday calendar')}
        {can('analytics:access') && link('mcp', '/analytics', 'MCP connector', false)}
        {usage}
      </div>

      <div className="tl-nav-foot">{account}</div>
      <TLTools tool={tool} onClose={closeTool} />
    </nav>
  );
}
