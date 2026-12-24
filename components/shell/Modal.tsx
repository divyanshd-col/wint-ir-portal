'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** A small dialog on the native <dialog>: the browser traps focus and gives it back. Esc and a press on the backdrop close it, unless `busy`. */
export default function Modal({ title, sub, busy, wide, onClose, children }: { title: string; sub?: ReactNode; busy?: boolean; /** For pictures. */ wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  const close = () => { if (!busy) onClose(); };
  return (
    <dialog
      ref={ref} aria-label={title}
      className={`motion-pop !m-auto w-full ${wide ? 'max-w-4xl' : 'max-w-md'} max-h-[90%] overflow-y-auto rounded-2xl border border-[var(--qa-border)] bg-[var(--qa-card)] text-[var(--qa-text)] shadow-xl backdrop:bg-black/45`}
      onCancel={e => { e.preventDefault(); close(); }}
      // Handled here so Esc closes only this dialog, not the Settings screen under it (RouteModal skips a prevented key).
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }}
      onWheel={e => e.stopPropagation()} // an evaluation holds the page behind it by counting scrolls (holdPage)
      onMouseDown={e => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {sub && <p className="mt-0.5 text-xs text-[var(--qa-text-3)]">{sub}</p>}
          </div>
          <button type="button" onClick={close} className="quality-shell-sidebar-toggle -mr-2 -mt-2" aria-label="Close">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
