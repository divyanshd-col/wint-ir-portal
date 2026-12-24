'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { uiZoom } from '@/lib/ui-zoom';

/** The pieces every Settings section is built from. A new setting is a <Group> with <Row>s; do not restyle these per section. */

/** Size, radius and focus come from app/globals.css. */
export const INPUT = 'border border-[var(--qa-border)] rounded-lg px-3 py-2 text-sm text-[var(--qa-text)] bg-[var(--qa-card)] placeholder:text-[var(--qa-text-3)]';
export const LINK = 'text-xs font-semibold text-accent-active hover:underline disabled:opacity-50';
export const MUTED = 'text-xs text-[var(--qa-text-3)]';

export function Section({ title, sub, action, children }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-semibold text-[var(--qa-text)]">{title}</h1>
          {sub && <p className="mt-1 text-sm text-[var(--qa-text-2)]">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

/** A titled block under a hairline. */
export function Group({ title, sub, action, children }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--qa-border)] pb-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="card-title">{title}</h2>
          {sub && <p className={`${MUTED} mt-1 max-w-2xl`}>{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One setting: name and explanation on the left, its control on the right. */
export function Row({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-[var(--qa-border-sub)] py-4">
      <div className="min-w-0 flex-1 basis-64">
        <label htmlFor={htmlFor} className="text-sm font-medium text-[var(--qa-text)]">{label}</label>
        {hint && <p className={`${MUTED} mt-0.5`}>{hint}</p>}
      </div>
      <div className="max-w-full">{children}</div>
    </div>
  );
}

/** A stacked form field. The label wraps the control, so clicking it focuses the control. */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block text-xs font-medium text-[var(--qa-text-2)]">{label}</span>
        {children}
      </label>
      {hint && <p className="mt-1 text-[11px] text-[var(--qa-text-3)]">{hint}</p>}
    </div>
  );
}

export function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, ReactNode])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg bg-[var(--qa-fill-light)] p-1">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={`h-7 whitespace-nowrap rounded-md px-3 text-[13px] font-medium ${v === value ? 'bg-[var(--sb-active-bg)] text-[var(--qa-text)] shadow-sm' : 'text-[var(--qa-text-2)] hover:text-[var(--qa-text)]'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-[var(--line-strong)]'}`}>
      <span aria-hidden className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--qa-card)] shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative min-w-0 flex-1 basis-56">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--qa-text-3)]" aria-hidden>
        <circle cx="7" cy="7" r="4.5" /><path d="M11 11l3 3" />
      </svg>
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} className={`${INPUT} w-full !pl-9`} />
    </div>
  );
}

const TONES = {
  neutral: 'bg-[var(--qa-fill-light)] text-[var(--qa-text-2)]',
  good: 'bg-status-success-bg text-status-success-fg',
  warn: 'bg-status-warning-bg text-status-warning-fg',
};
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = 'neutral', title, children }: { tone?: Tone; title?: string; children: ReactNode }) => (
  <span title={title} className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${TONES[tone]}`}>{children}</span>
);

export const ErrorText = ({ children }: { children?: ReactNode }) => (children ? <p role="alert" className="text-xs text-[var(--fail)]">{children}</p> : null);

/** Table frame with its header. `cols`: header texts; an empty one is a column for actions. */
export function Table({ cols, empty, footer, children }: { cols: ReactNode[]; empty?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--qa-border)]">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-[var(--qa-text)] [&_td]:px-4 [&_td]:py-3 [&_tbody_tr]:border-t [&_tbody_tr]:border-[var(--qa-border-sub)] [&_tbody_tr:hover]:bg-[var(--qa-gray-50)]">
          <thead className="bg-[var(--qa-gray-50)]">
            <tr>{cols.map((c, i) => <th key={i} className="whitespace-nowrap px-4 py-2.5 text-xs font-medium text-[var(--qa-text-2)]">{c || <span className="sr-only">Actions</span>}</th>)}</tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {empty && <div className="border-t border-[var(--qa-border-sub)] px-4 py-10 text-center text-sm text-[var(--qa-text-3)]">{empty}</div>}
      {footer}
    </div>
  );
}

/** The ⋮ menu of a table row. A native popover: drawn above everything, so a scrolling table cannot clip it. */
export function RowMenu({ label, items }: { label: string; items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const place = () => {
    const r = btn.current!.getBoundingClientRect(), z = uiZoom(), height = items.length * 38 + 14, m = menu.current!.style;
    const below = r.bottom / z + 4;
    m.top = `${below + height > window.innerHeight / z ? r.top / z - height - 4 : below}px`;
    m.left = `${Math.max(8, r.right / z - 184)}px`;
  };
  return (
    // Esc closes the menu only, not the Settings screen under it.
    <span onKeyDown={e => { if (e.key === 'Escape' && menu.current?.matches(':popover-open')) { e.preventDefault(); menu.current.hidePopover(); btn.current?.focus(); } }}>
      <button ref={btn} type="button" className="quality-shell-sidebar-toggle" aria-label={label} aria-haspopup="menu" popoverTarget={id} onClick={place}>
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden><circle cx="8" cy="3" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="8" cy="13" r="1.4" /></svg>
      </button>
      <div ref={menu} id={id} popover="auto" role="menu" className="fixed m-0 w-[184px] rounded-xl border border-[var(--qa-border)] bg-[var(--qa-card)] p-1.5 shadow-lg">
        {items.map(i => (
          <button key={i.label} type="button" role="menuitem" className={`topbar-menu-item !text-[13px] ${i.danger ? '!text-[var(--fail)]' : ''}`} onClick={() => { menu.current?.hidePopover(); i.onClick(); }}>{i.label}</button>
        ))}
      </div>
    </span>
  );
}

/** Bar shown while a table holds edits that are not saved yet. */
export function UnsavedBar({ count, saving, onSave, onDiscard }: { count: number; saving: boolean; onSave: () => void; onDiscard: () => void }) {
  if (!count) return null;
  return (
    <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--qa-border)] bg-[var(--qa-card)] px-4 py-3 shadow-lg">
      <p className="text-sm font-medium text-[var(--qa-text)]">{count} unsaved change{count === 1 ? '' : 's'}</p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onDiscard} disabled={saving} className="ui-btn">Discard</button>
        <button type="button" onClick={onSave} disabled={saving} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

/** PATCH /api/config with the saving and error state every section needs. `save` resolves to true when it was stored. */
export function useSaveConfig(onSaved: (msg: string) => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (payload: Record<string, unknown>, message: string): Promise<boolean> => {
    setSaving(true); setError('');
    try {
      const res = await fetch('/api/config', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error || 'Could not save'); return false; }
      onSaved(message);
      return true;
    } catch { setError('Could not save'); return false; } finally { setSaving(false); }
  };
  return { saving, error, save };
}

/** A key or token: says whether one is stored, never shows it, and replaces it on request. `field` is its name in /api/config. */
export function SecretRow({ label, hint, field, placeholder, configured, onSaved }: { label: string; hint?: ReactNode; field: string; placeholder: string; configured: boolean; onSaved: (msg: string) => void }) {
  const [isSet, setIsSet] = useState(configured);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const { saving, error, save } = useSaveConfig(onSaved);
  const done = () => { setValue(''); setEditing(false); };
  const submit = async () => { if (value.trim() && await save({ [field]: value.trim() }, `${label} saved`)) { setIsSet(true); done(); } };
  return (
    <Row label={label} hint={hint} htmlFor={editing ? `key-${field}` : undefined}>
      {editing ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
          <input id={`key-${field}`} type="password" autoComplete="off" autoFocus value={value} onChange={e => setValue(e.target.value)} placeholder={placeholder} className={`${INPUT} w-52`} />
          <button type="submit" disabled={saving || !value.trim()} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" onClick={done} disabled={saving} className="ui-btn">Cancel</button>
          <ErrorText>{error}</ErrorText>
        </form>
      ) : (
        <div className="flex items-center gap-3">
          <Badge tone={isSet ? 'good' : 'neutral'}>{isSet ? 'Configured' : 'Not set'}</Badge>
          <button type="button" onClick={() => setEditing(true)} className="ui-btn ui-btn-sm" aria-label={`${isSet ? 'Replace' : 'Add'} ${label}`}>{isSet ? 'Replace' : 'Add'}</button>
        </div>
      )}
    </Row>
  );
}
