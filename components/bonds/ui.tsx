'use client';

import { useEffect, useRef, useState } from 'react';
import { tenureText } from '@/lib/bonds/format';

/**
 * Shared styles for the Bond Tracker. Monochrome on purpose: hierarchy comes from weight and grey levels, and the
 * portal accent appears only on the active tab. All colours are theme variables, so dark mode follows.
 */
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-secondary)] focus-visible:ring-offset-1';
export const C = {
  card: 'rounded-xl border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)]',
  muted: 'text-[var(--color-text-tertiary)]',
  sub: 'text-[var(--color-text-secondary)]',
  btn: `h-8 px-3 rounded-lg whitespace-nowrap text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-background-tertiary)] active:translate-y-px transition-colors disabled:opacity-40 ${FOCUS}`,
  btnPrimary: `h-8 px-3 rounded-lg whitespace-nowrap text-xs font-medium bg-[var(--color-text-primary)] text-[var(--color-background-primary)] hover:opacity-90 active:translate-y-px transition disabled:opacity-40 ${FOCUS}`,
  input: `h-8 px-2.5 rounded-lg text-xs bg-[var(--color-background-primary)] border border-[var(--color-border-tertiary)] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] focus-visible:border-[var(--color-border-secondary)] ${FOCUS}`,
  chip: `h-8 px-2.5 rounded-lg text-xs whitespace-nowrap transition-colors ${FOCUS}`,
  chipOn: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-primary)] font-medium',
  chipOff: 'text-[var(--color-text-secondary)] hover:bg-[var(--color-background-tertiary)] hover:text-[var(--color-text-primary)]',
};

export const fmtIst = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`);
export const inr = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`);
/** Tenure for display: "6M", "2Y 1M", "30 days" (see tenureText). */
export const months = tenureText;
export const bps = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}`);

export function Muted({ children }: { children: React.ReactNode }) {
  return <div className={`text-[11px] leading-tight ${C.muted}`}>{children}</div>;
}

export function Badge({ className, children, title }: { className: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${className}`}>{children}</span>;
}

/** Opens competitor pages without telling them where the click came from. */
export function ExternalLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <>{children}</>;
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="hover:underline underline-offset-2" onClick={(e) => e.stopPropagation()}>{children}<span className={`ml-0.5 ${C.muted}`}>↗</span></a>;
}

/** A button that opens a small panel below it; closes on outside click or Escape. */
export function Popover({ button, children, align = 'left', className = '' }: {
  button: (open: boolean) => React.ReactNode; children: React.ReactNode; align?: 'left' | 'right'; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <div onClick={() => setOpen((o) => !o)}>{button(open)}</div>
      {open && (
        <div className={`absolute z-50 mt-1 ${align === 'right' ? 'right-0' : 'left-0'} min-w-[180px] rounded-lg border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.08)] p-1.5 text-xs ${className}`}>
          {children}
        </div>
      )}
    </div>
  );
}
