'use client';

import React, { useEffect } from 'react';
import { Button, Field, Ico } from './ui';

/** The prototype's dialog pieces (page-people.jsx, cmp-apply.jsx), shared by the admin screens. */
export const DlgShell = ({ title, width, onClose, children }: { title: string; width?: number; onClose: () => void; children: React.ReactNode }) => {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label={title}>
      <div className="dlg col" style={{ gap: 16, width: width ?? 560, maxHeight: '92vh', overflow: 'auto' }}>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span className="h2s">{title}</span><button type="button" className="iconbtn" aria-label="Close" onClick={onClose}><Ico n="x" /></button></div>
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
  <div className="row" style={{ justifyContent: 'flex-end' }}><Button kind="secondary" onClick={onClose}>Go back</Button><Button disabled={!ok || !!busy} onClick={onOk}>{label}</Button></div>
);
