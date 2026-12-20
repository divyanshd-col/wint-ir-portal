'use client';

import ChannelSwitch, { isChannelSwitch } from '@/components/shell/ChannelSwitch';
import type { ReactNode } from 'react';

/** Sticky card holding a title and/or labelled segmented controls (shared by TL, QA and agent dashboards). */
export default function ViewHeader({ title, groups = [], right }: {
  title?: string;
  right?: ReactNode;
  groups?: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }[];
}) {
  return (
    <div style={{
      position: 'sticky', top: 0, zIndex: 20, margin: '16px 24px 0', padding: '10px 16px',
      background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 12,
      display: 'flex', alignItems: 'center', gap: title ? 16 : 24, flexWrap: 'wrap',
    }}>
      {title && <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--qa-text)', margin: 0 }}>{title}</h2>}
      {groups.map(({ label, value, onChange, options }) => isChannelSwitch(options) ? (
        <ChannelSwitch key={label} value={value} onChange={onChange} options={options} />
      ) : (
        <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--qa-text-3)' }}>{label}:</span>
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', background: 'var(--qa-fill-light)', border: '1px solid var(--qa-border)', borderRadius: 8, padding: 2, gap: 2 }}>
            {options.map(([v, text]) => (
              <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} style={{
                height: 28, padding: '0 14px', border: 0, borderRadius: 6, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap',
                background: value === v ? 'var(--qa-card)' : 'transparent',
                color: value === v ? 'var(--qa-text)' : 'var(--qa-text-2)',
                fontWeight: value === v ? 600 : 400,
                boxShadow: value === v ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}>{text}</button>
            ))}
          </div>
        </div>
      ))}
      {right && <div style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--qa-text-3)' }}>{right}</div>}
    </div>
  );
}
