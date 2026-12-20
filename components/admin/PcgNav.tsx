'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import SidebarShell, { useSidebarCollapsed } from '@/components/shell/SidebarShell';
import { AccountMenu } from '@/components/shell/TopBar';
import { ICONS } from '@/components/tl/TLNav';
import PcgTools from './PcgTools';

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const HOME = icon(<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10" />);
const SCORECARD = icon(<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8" />);
const PARAMETERS = icon(<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5zM8 7h8M8 11h8M8 15h5" />);

export type PcgNavKey = 'home' | 'performance' | 'scorecard' | 'quality' | 'disputes' | 'parameters';

/** PCG's navigation, in the same sidebar frame as CX. */
export default function PcgNav({ persona, active, onNavigate, name, email, role }: {
  persona: 'agent' | 'tl' | 'admin'; active: PcgNavKey | null; onNavigate: (key: PcgNavKey) => void; name: string; email: string; role: string;
}) {
  const [collapsed, toggle] = useSidebarCollapsed();
  const [tool, setTool] = useState<'notes' | 'calendar' | null>(null);
  const row = (key: string, label: string, glyph: ReactNode, on: boolean, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className={`quality-shell-sidebar-link quality-shell-sidebar-btn${on ? ' active' : ''}`} aria-current={on ? 'page' : undefined} aria-label={label} title={collapsed ? label : undefined}>
      <span>{glyph}</span>
      <span className="quality-shell-sidebar-label">{label}</span>
    </button>
  );
  const nav = (key: PcgNavKey, label: string, glyph: ReactNode) => row(key, label, glyph, active === key, () => onNavigate(key));

  return (
    <SidebarShell
      collapsed={collapsed}
      onToggle={toggle}
      account={<AccountMenu name={name} email={email} role={role} roleLabel={role === 'agent' ? 'RM' : role === 'tl' ? 'Team Lead' : 'Admin'} inSidebar />}
      modals={<PcgTools tool={tool} onClose={() => setTool(null)} owner={email || name} />}
    >
      {nav('home', 'Home', HOME)}
      {nav('performance', persona === 'admin' ? 'Team Performance' : persona === 'tl' ? 'Team Performance & Scorecard' : 'My Performance', ICONS.performance)}
      {persona === 'admin' && nav('scorecard', 'Scorecard', SCORECARD)}
      {nav('quality', 'Quality', ICONS.quality)}
      {nav('disputes', 'Disputes', ICONS.disputes)}
      {persona !== 'agent' && nav('parameters', 'Quality Parameters', PARAMETERS)}
      <div className="quality-shell-sidebar-title">Tools</div>
      {row('notes', 'Quick notes', ICONS.notes, false, () => setTool('notes'))}
      {row('calendar', 'Holiday calendar', ICONS.calendar, false, () => setTool('calendar'))}
      {persona === 'admin' && (
        <Link href="/settings?section=pcg-users" className="quality-shell-sidebar-link" aria-label="Settings" title={collapsed ? 'Settings' : undefined}>
          <span>{ICONS.settings}</span>
          <span className="quality-shell-sidebar-label">Settings</span>
        </Link>
      )}
    </SidebarShell>
  );
}
