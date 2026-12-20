'use client';
import { useEffect } from 'react';

/** Expand/collapse button for a transcript + score panel. While expanded, Esc collapses it. */
export function ExpandToggle({ expanded, onToggle, plain = false }: { expanded: boolean; onToggle: () => void; /** No box of its own, for use as a menu item. */ plain?: boolean }) {
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onToggle(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, onToggle]);

  return (
    <button
      type="button"
      onClick={onToggle}
      title={expanded ? 'Close expanded view (Esc)' : 'Expand to a larger view'}
      aria-label={expanded ? 'Collapse' : 'Expand'}
      style={plain ? undefined : {
        height: 28, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8,
        background: expanded ? 'var(--ink)' : 'var(--qa-card)',
        color: expanded ? 'var(--ink-fg)' : 'var(--qa-text-2)',
        cursor: 'pointer', fontSize: 12, fontFamily: 'inherit',
        display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0,
      }}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {expanded
          ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
          : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
      </svg>
      {expanded ? 'Close' : 'Expand'}
    </button>
  );
}

/** Click-away dimmer behind an expanded panel. */
export function ExpandBackdrop({ onClick }: { onClick: () => void }) {
  return <div className="eval-backdrop" onClick={onClick} />;
}
