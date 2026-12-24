'use client';

import { useEffect, useState, type ReactNode, type SyntheticEvent } from 'react';
import CollapseIcon from '@/components/shell/CollapseIcon';
import WorkspaceSwitcher, { WorkspaceIcon, useWorkspace } from '@/components/WorkspaceSwitcher';
import { uiZoom } from '@/lib/ui-zoom';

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

const shortcut = () => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⇧⌘S' : 'Ctrl+Shift+S');

/** The one sidebar frame for CX and PCG: brand and collapse on top, rows, account at the foot.
 *  Collapsed, it is an icon rail: the logo turns into the open button on hover, and every row names itself in a tooltip. */
export default function SidebarShell({ collapsed, onToggle, account, modals, children }: {
  collapsed: boolean; onToggle: () => void; account: ReactNode; modals?: ReactNode; children: ReactNode;
}) {
  const { domain } = useWorkspace();
  const [tip, setTip] = useState<{ label: string; keys?: string; top: number; left: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.code !== 'KeyS') return;
      e.preventDefault(); // the browser's own "Save page as"
      setTip(null);
      onToggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // One listener for every row, so rows need no tooltip code of their own: the label is the row's aria-label.
  const showTip = (e: SyntheticEvent) => {
    const el = (e.target as Element).closest('.sb-toggle, .quality-shell-sidebar-link, .topbar-account-btn');
    const isToggle = el?.classList.contains('sb-toggle');
    if (!el || el.getAttribute('aria-expanded') === 'true' && !isToggle || (!collapsed && !isToggle)) { setTip(null); return; }
    const r = el.getBoundingClientRect(), z = uiZoom();
    setTip({ label: el.getAttribute('aria-label') ?? '', keys: isToggle ? shortcut() : undefined, top: (r.top + r.height / 2) / z, left: r.right / z + 10 });
  };
  const hideTip = () => setTip(null);

  return (
    <nav
      className={`quality-shell-sidebar tl-nav${collapsed ? ' collapsed' : ''}`} aria-label="Main"
      onMouseOver={showTip} onMouseLeave={hideTip} onFocus={e => { if (e.target.matches(':focus-visible')) showTip(e); }} onBlur={hideTip} onClick={hideTip}
    >
      <div className="quality-shell-sidebar-head">
        {!collapsed && <WorkspaceSwitcher />}
        <button type="button" className={`quality-shell-sidebar-toggle sb-toggle${collapsed ? ' sb-logo' : ''}`} onClick={onToggle} aria-label={collapsed ? 'Open sidebar' : 'Close sidebar'} aria-expanded={!collapsed}>
          {collapsed && <WorkspaceIcon domain={domain} />}
          <CollapseIcon />
        </button>
      </div>
      <div className="tl-nav-scroll" onScroll={hideTip}>{children}</div>
      <div className="tl-nav-foot">{account}</div>
      {modals}
      {tip && <div className="sb-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}>{tip.label}{tip.keys && <kbd>{tip.keys}</kbd>}</div>}
    </nav>
  );
}
