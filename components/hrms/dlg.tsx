'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Button, Field, Ico } from './ui';

/** For a dialog that scrolls: 'dlg-under' while content sits under the title, 'dlg-more' while more sits below the buttons. The CSS draws a divider for each. Pass `remount` when the dialog element is swapped out and back (it re-attaches then). */
export function useDlgEdges(remount?: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [cls, setCls] = useState('');
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const upd = () => { const c = [el.scrollTop > 0 && 'dlg-under', el.scrollTop + el.clientHeight < el.scrollHeight - 1 && 'dlg-more'].filter(Boolean).join(' '); setCls(p => (p === c ? p : c)); };
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const mo = new MutationObserver(upd); mo.observe(el, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); mo.disconnect(); ro.disconnect(); };
  }, [remount]);
  return [ref, cls] as const;
}

/** The prototype's dialog pieces (page-people.jsx, cmp-apply.jsx), shared by the admin screens. */
export const DlgShell = ({ title, width, onClose, children }: { title: string; width?: number; onClose: () => void; children: React.ReactNode }) => {
  const [ref, edges] = useDlgEdges();
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label={title}>
      <div ref={ref} className={`dlg col ${edges}`} style={{ gap: 16, width: width ?? 560 }}>
        <div className="row dlg-head" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span className="h2s">{title}</span><button type="button" className="iconbtn" aria-label="Close" onClick={onClose}><Ico n="x" /></button></div>
        {children}
      </div>
    </div>
  );
};
export const PvRow = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="pvrow"><div className="mut">{k}</div><div>{children}</div></div>;
export const ReasonField = ({ v, set, help }: { v: string; set: (v: string) => void; help?: string | null }) => (
  <Field label="Reason" req help={v.trim() ? help ?? null : 'Required. The button stays off until it’s filled.'}><textarea className="input" placeholder="Write your reason" value={v} maxLength={500} onChange={e => set(e.target.value)} /></Field>
);
export const DlgFoot = ({ onClose, ok, label, onOk, busy }: { onClose: () => void; ok: boolean; label: string; onOk: () => void; busy?: boolean }) => (
  <div className="row dlg-foot" style={{ justifyContent: 'flex-end' }}><Button kind="secondary" onClick={onClose}>Go back</Button><Button disabled={!ok || !!busy} onClick={onOk}>{label}</Button></div>
);
