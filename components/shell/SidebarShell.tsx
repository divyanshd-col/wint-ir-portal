'use client';

import { useEffect, useState, type ReactNode, type SyntheticEvent } from 'react';
import CollapseIcon from '@/components/shell/CollapseIcon';
import CommandMenu from '@/components/shell/CommandMenu';
import WorkspaceSwitcher, { WorkspaceIcon, useWorkspace } from '@/components/WorkspaceSwitcher';
import { uiZoom } from '@/lib/ui-zoom';
import type { SearchRole } from '@/lib/quality-search';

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

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

/** The one sidebar frame for CX and PCG: brand, collapse and search (⌘K) on top, rows, account at the foot. `searchAs` lets the search find chats, calls and e-mails too.
 *  Collapsed, it is an icon rail: the logo turns into the open button on hover, and every row names itself in a tooltip. */
export default function SidebarShell({ collapsed, onToggle, account, modals, searchAs, children }: {
  collapsed: boolean; onToggle: () => void; account: ReactNode; modals?: ReactNode; searchAs?: SearchRole; children: ReactNode;
}) {
  const { domain } = useWorkspace();
  const [tip, setTip] = useState<{ label: string; keys?: string; top: number; left: number } | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.code === 'KeyK' && !e.shiftKey && !e.altKey) {
        // Another dialog is open: leave it alone rather than move the page under it.
        if (!searching && document.querySelector('[aria-modal="true"], dialog[open]')) return;
        e.preventDefault();
        setTip(null);
        setSearching(!searching);
        return;
      }
      if (!e.shiftKey || e.code !== 'KeyS') return;
      e.preventDefault(); // the browser's own "Save page as"
      setTip(null);
      onToggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // One listener for every row, so rows need no tooltip code of their own: the label is the row's aria-label.
  const showTip = (e: SyntheticEvent) => {
    const el = (e.target as Element).closest('.sb-toggle, .sb-search, .quality-shell-sidebar-link, .topbar-account-btn');
    const keys = el?.classList.contains('sb-toggle') ? (isMac() ? '⇧⌘S' : 'Ctrl+Shift+S') : el?.classList.contains('sb-search') ? (isMac() ? '⌘K' : 'Ctrl+K') : undefined;
    if (!el || (!keys && (!collapsed || el.getAttribute('aria-expanded') === 'true'))) { setTip(null); return; }
    const r = el.getBoundingClientRect(), z = uiZoom();
    setTip({ label: el.getAttribute('aria-label') ?? '', keys, top: (r.top + r.height / 2) / z, left: r.right / z + 10 });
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
      <button type="button" className="quality-shell-sidebar-link quality-shell-sidebar-btn sb-search" onClick={() => setSearching(true)} aria-label="Search">
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.9-3.9" /></svg></span>
        <span className="quality-shell-sidebar-label">Search</span>
      </button>
      <div className="tl-nav-scroll" onScroll={hideTip}>{children}</div>
      <div className="tl-nav-foot">{account}</div>
      {modals}
      {searching && <CommandMenu role={searchAs} onClose={() => setSearching(false)} />}
      {tip && <div className="sb-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}>{tip.label}{tip.keys && <kbd>{tip.keys}</kbd>}</div>}
    </nav>
  );
}
