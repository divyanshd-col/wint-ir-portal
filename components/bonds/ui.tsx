'use client';

import { useEffect, useRef, useState } from 'react';

/** Shared styles and small formatters for the Bond Tracker. */
export const C = {
  card: 'rounded-2xl border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)]',
  muted: 'text-[var(--color-text-tertiary)]',
  sub: 'text-[var(--color-text-secondary)]',
  btn: 'px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-background-secondary)] transition disabled:opacity-50',
  input: 'px-2.5 py-1.5 rounded-xl text-xs border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30',
  chip: 'px-2.5 py-1.5 rounded-xl text-xs font-medium border transition whitespace-nowrap',
  chipOn: 'border-[var(--accent)] text-[var(--accent)] bg-[var(--color-background-success)]',
  chipOff: 'border-[var(--color-border-tertiary)] text-[var(--color-text-secondary)] bg-[var(--color-background-primary)] hover:bg-[var(--color-background-secondary)]',
};

export const fmtIst = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`);
export const inr = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`);
export const months = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)} mo`);
export const bps = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}`);

export function Muted({ children }: { children: React.ReactNode }) {
  return <div className={`text-[10px] leading-tight ${C.muted}`}>{children}</div>;
}

export function Badge({ className, children, title }: { className: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${className}`}>{children}</span>;
}

/** Opens competitor pages without telling them where the click came from. */
export function ExternalLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <>{children}</>;
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline decoration-dotted underline-offset-2 hover:text-[var(--accent)]" onClick={(e) => e.stopPropagation()}>{children}</a>;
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
        <div className={`absolute z-50 mt-1 ${align === 'right' ? 'right-0' : 'left-0'} min-w-[180px] rounded-xl border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] shadow-lg p-2 text-xs ${className}`}>
          {children}
        </div>
      )}
    </div>
  );
}
