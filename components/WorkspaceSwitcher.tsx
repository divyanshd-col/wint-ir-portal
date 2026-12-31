'use client';

import React, { useState, useRef, useEffect } from 'react';
import { uiZoom } from '@/lib/ui-zoom';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { brandName } from '@/lib/nav';
import { NewYearLogo } from '@/components/new-year/NewYear';

type Domain = 'cx' | 'pcg';

const WORKSPACES: { id: Domain; name: string; home: string }[] = [
  { id: 'cx',  name: 'Wint CX',  home: '/quality' },
  { id: 'pcg', name: 'Wint PCG', home: '/admin/pcg-calls' },
];

// The Wint elephant: green on white for CX, lime on dark for PCG.
export function WorkspaceIcon({ domain, size = 28 }: { domain: Domain; size?: number }) {
  return <img className="ws-tile" src={`/workspace-${domain}.png`} width={size} height={size} alt="" />;
}

/** Which workspace this page is in, and the name to show for it ("Wint CX TL"). */
export function useWorkspace() {
  const user = useSession().data?.user;
  // On a PCG page you are in PCG, even when a deep link opened it from a CX session: otherwise "Wint CX" looks selected and does nothing.
  const onPcgPage = usePathname()?.startsWith('/admin/pcg-calls');
  const domain: Domain = onPcgPage || (user?.activeDomain || user?.platformDomain) === 'pcg' ? 'pcg' : 'cx';
  return { domain, brand: brandName(domain, user?.isAdmin ? 'admin' : user?.role?.toLowerCase()) };
}

/** Workspace name and, for admins, the switcher. Sits at the top of the sidebar, like
 *  Todoist's profile button. The menu is portalled to <body>: the sticky sidebar is its own stacking context and
 *  clips overflow, so a menu inside it would sit under the page content. */
export default function WorkspaceSwitcher() {
  const { data: session, update } = useSession();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (!rootRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const user = session?.user;
  const { domain: activeDomain, brand } = useWorkspace();
  const isSuperAdmin = Boolean(user?.isSuperAdmin);
  // Everyone sees which workspace they are in; only admins with both can switch (and anyone already in PCG, so they can get back).
  const canOpen = (isSuperAdmin || user?.platformDomain === 'both') && (Boolean(user?.isAdmin) || activeDomain === 'pcg');
  if (!canOpen) return (
    <div className="ws-root">
      <span className="ws-trigger ws-static">
        <WorkspaceIcon domain={activeDomain} />
        <span className="ws-trigger-name">{brand}</span>
      </span>
      <NewYearLogo />
    </div>
  );

  const toggle = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) { const z = uiZoom(); setPos({ top: r.bottom / z + 6, left: r.left / z }); }
    setOpen(o => !o);
  };

  const handleSwitch = async (target: Domain) => {
    if (target === activeDomain || loading) { setOpen(false); return; }
    try {
      setLoading(true);
      const res = await fetch('/api/auth/switch-domain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: target }),
      });
      if (!res.ok) throw new Error('Failed to switch workspace profile');
      await update({ activeDomain: target });
      window.location.href = WORKSPACES.find(w => w.id === target)!.home;
    } catch (err) {
      console.error('[WorkspaceSwitcher] Error switching domain:', err);
      setLoading(false);
      setOpen(false);
    }
  };

  return (
    <div className="ws-root" ref={rootRef}>
      <button
        ref={btnRef} type="button" className="ws-trigger" onClick={toggle} disabled={loading}
        aria-haspopup="menu" aria-expanded={open} aria-label={`Workspace: ${brand}. Switch workspace`}
      >
        <WorkspaceIcon domain={activeDomain} />
        <span className="ws-trigger-name">{brand}</span>
        {loading ? (
          <svg className="animate-spin" width="14" height="14" viewBox="0 0 24 24" fill="none"><circle opacity=".25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path opacity=".75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" /></svg>
        ) : (
          <svg className="ws-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
        )}
      </button>
      <NewYearLogo />

      {open && createPortal(
        <div ref={menuRef} className="ws-menu" role="menu" aria-label="Switch workspace" style={{ top: pos.top, left: pos.left }}>
          {WORKSPACES.map(w => (
            <button
              key={w.id} type="button" role="menuitemradio" aria-checked={w.id === activeDomain}
              className={`ws-menu-item${w.id === activeDomain ? ' active' : ''}`} onClick={() => handleSwitch(w.id)}
            >
              <WorkspaceIcon domain={w.id} />
              <span className="ws-menu-item-name">{w.name}</span>
              {w.id === activeDomain && (
                <span className="ws-check" aria-hidden>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.5 3.5L13 4.5" /></svg>
                </span>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
