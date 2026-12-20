'use client';

import { useEffect, useState, type ReactNode } from 'react';
import CollapseIcon from '@/components/shell/CollapseIcon';
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher';

/** Collapsed state shared by every sidebar (same storage key). */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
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
  return [collapsed, toggle] as const;
}

/** The one sidebar frame for CX and PCG: workspace switcher and collapse on top, rows, account at the foot. */
export default function SidebarShell({ collapsed, onToggle, account, modals, children }: {
  collapsed: boolean; onToggle: () => void; account: ReactNode; modals?: ReactNode; children: ReactNode;
}) {
  return (
    <nav className={`quality-shell-sidebar tl-nav${collapsed ? ' collapsed' : ''}`} aria-label="Main">
      <div className="quality-shell-sidebar-head">
        {!collapsed && <WorkspaceSwitcher />}
        <button type="button" className="quality-shell-sidebar-toggle" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <CollapseIcon />
        </button>
      </div>
      <div className="tl-nav-scroll">{children}</div>
      <div className="tl-nav-foot">{account}</div>
      {modals}
    </nav>
  );
}
