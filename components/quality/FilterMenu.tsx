'use client';
import React, { useEffect, useRef, useState } from 'react';
import DropdownSearch, { matchesSearch } from '@/components/shell/DropdownSearch';
import DateRangePicker from './DateRangePicker';
import type { PeriodState } from './PeriodFilter';
import { RowsPerPage } from './TablePaging';

type Option = { value: string; label: string };

export interface FilterItem {
  label: string;
  /** What the row shows on the right, e.g. "All". */
  summary: string;
  active: boolean;
  options?: Option[];
  /** An array makes the list a multi-select: it stays open and each click toggles. */
  selected?: string | string[];
  onSelect?: (value: string) => void;
  /** Own side panel instead of an option list (text, number range, calendar). `bare` panels draw their own box. */
  panel?: (close: () => void) => React.ReactNode;
  bare?: boolean;
}

/** A filter chosen from a list; the first option is the "no filter" one, with value ''. */
export function listItem(label: string, value: string, options: Option[], onSelect: (v: string) => void): FilterItem {
  return { label, options, selected: value, onSelect, active: value !== '', summary: options.find(o => o.value === value)?.label ?? value };
}

export function agentItem(value: string, agents: string[], onSelect: (v: string) => void): FilterItem {
  return listItem('Agent', value, [{ value: '', label: 'All' }, ...agents.map(a => ({ value: a, label: a }))], onSelect);
}

export function multiItem(label: string, values: string[], options: Option[], onChange: (v: string[]) => void): FilterItem {
  const names = values.map(v => options.find(o => o.value === v)?.label ?? v);
  return {
    label,
    options: [{ value: '', label: 'All' }, ...options],
    selected: values.length ? values : [''],
    onSelect: v => onChange(!v ? [] : values.includes(v) ? values.filter(x => x !== v) : [...values, v]),
    active: values.length > 0,
    summary: values.length === 0 ? 'All' : values.length <= 2 ? names.join(', ') : `${values.length} selected`,
  };
}

export function textItem(label: string, value: string, onChange: (v: string) => void, placeholder: string): FilterItem {
  return {
    label,
    summary: value || 'Any',
    active: Boolean(value),
    panel: () => (
      <div className="fm-text">
        <input type="text" value={value} placeholder={placeholder} aria-label={placeholder} onChange={e => onChange(e.target.value)} />
      </div>
    ),
  };
}

export function rangeItem(label: string, min: string, max: string, onMin: (v: string) => void, onMax: (v: string) => void): FilterItem {
  const digits = (v: string) => v.replace(/[^0-9]/g, '');
  return {
    label,
    summary: min && max ? `${min}–${max}` : min ? `≥ ${min}` : max ? `≤ ${max}` : 'Any',
    active: Boolean(min || max),
    panel: () => (
      <div className="fm-range">
        <input type="number" placeholder="min" aria-label={`Minimum ${label}`} value={min} onChange={e => onMin(digits(e.target.value))} />
        <span className="qf-label">to</span>
        <input type="number" placeholder="max" aria-label={`Maximum ${label}`} value={max} onChange={e => onMax(digits(e.target.value))} />
      </div>
    ),
  };
}

const day = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export function dateItem(from: string, to: string, apply: (from: string, to: string) => void): FilterItem {
  return {
    label: 'Date',
    summary: from && to ? (from === to ? day(from) : `${day(from)} – ${day(to)}`) : 'Any time',
    active: Boolean(from || to),
    bare: true,
    panel: close => <DateRangePicker align="right" initialFrom={from} initialTo={to} onApply={(f, t) => { apply(f, t); close(); }} onCancel={close} />,
  };
}

/** The e-mail queues keep their dates as a PeriodState (all / 7 / 30 / custom). */
export function periodItem(value: PeriodState, onChange: (v: PeriodState) => void): FilterItem {
  const custom = value.period === 'custom';
  const item = dateItem(custom ? value.customFrom ?? '' : '', custom ? value.customTo ?? '' : '', (f, t) => onChange({ period: 'custom', customFrom: f, customTo: t }));
  if (value.period === '7' || value.period === '30') return { ...item, summary: `Last ${value.period} days`, active: true };
  return item;
}

/** "Filters" button with a drop-down: one row per filter showing its current value, choices flying out to the side. */
export default function FilterMenu({ items, onReset }: { items: FilterItem[]; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const [row, setRow] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const count = items.filter(i => i.active).length;
  const close = () => { setOpen(false); setRow(null); };
  const show = (label: string) => { if (label !== row) { setRow(label); setFind(''); } };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={root} style={{ position: 'relative' }}>
      <button type="button" className="qf-chip" aria-haspopup="true" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
        Filters
        {count > 0 && <span className="fm-count">{count}</span>}
      </button>
      {open && (
        <div className="fm-menu">
          {/* mousemove, not mouseenter: after a chosen option's panel unmounts under the pointer, the next enter can be lost */}
          {items.map(item => (
            <div key={item.label} style={{ position: 'relative' }} onMouseMove={() => show(item.label)}>
              <button type="button" className={`fm-row${row === item.label ? ' open' : ''}`} aria-expanded={row === item.label} onClick={() => show(item.label)}>
                <span>{item.label}</span>
                <span className={`fm-value${item.active ? ' on' : ''}`}>{item.summary}</span>
                <span className="fm-chevron" aria-hidden="true">›</span>
              </button>
              {row === item.label && (item.bare
                ? <div className="fm-anchor">{item.panel?.(() => setRow(null))}</div>
                : (
                  <div className="fm-sub">
                    {item.panel?.(() => setRow(null))}
                    {item.options && <DropdownSearch value={find} onChange={setFind} count={item.options.length} />}
                    {item.options?.filter(o => matchesSearch(find, o.label)).map(o => {
                      const multi = Array.isArray(item.selected);
                      const on = multi ? (item.selected as string[]).includes(o.value) : item.selected === o.value;
                      return (
                        <button key={o.value} type="button" className="fm-row" aria-pressed={on} onClick={() => { item.onSelect?.(o.value); if (!multi) setRow(null); }}>
                          <span className="fm-check" aria-hidden="true">{on ? '✓' : ''}</span>
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                ))}
            </div>
          ))}
          <div className="fm-foot">
            <button type="button" className="fm-row" disabled={count === 0} onClick={() => { onReset(); close(); }}>Reset filters</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Search field with a magnifier and a clear button, styled by .qfilters .qf-search. */
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <span className="qf-search">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
      <input type="text" value={value} placeholder={placeholder} aria-label={placeholder} onChange={e => onChange(e.target.value)} />
      {value && <button type="button" className="qf-x" aria-label="Clear search" onClick={() => onChange('')}>×</button>}
    </span>
  );
}

const TabsContext = React.createContext<React.ReactNode>(null);

/** Puts a page's tabs on the same row as Filters and search, for every QueueBar below. With no tabs it changes nothing,
 *  so an embedded queue keeps its parent's. */
export function QueueTabs({ tabs, children }: { tabs: React.ReactNode; children: React.ReactNode }) {
  return tabs ? <TabsContext.Provider value={tabs}>{children}</TabsContext.Provider> : <>{children}</>;
}

/** A pill tab for QueueTabs; the row's spacing and count come from .page-tabs in globals.css. */
export const tabStyle = (active: boolean): React.CSSProperties => ({
  height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 6,
  background: active ? 'var(--qa-fill-med)' : 'var(--qa-card)', boxShadow: active ? 'none' : 'var(--shadow-card)',
  color: active ? 'var(--qa-text)' : 'var(--qa-text-3)', fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap', cursor: 'pointer',
});

/** One queue tab with its count. */
export function QueueTab({ active, onClick, count, children }: { active: boolean; onClick: () => void; count?: number; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} style={tabStyle(active)}>
      {children}
      {count != null && <span style={{ fontSize: 11, padding: '1px 6px', borderRadius: 10, fontWeight: 600, lineHeight: '18px', background: 'var(--qa-fill-light)', color: 'var(--qa-text-2)' }}>{count}</span>}
    </button>
  );
}

/** The bar above every queue: tabs or count on the left; Filters, search and rows-per-page on the right. */
export function QueueBar({ leading, count, items, onReset, search, onSearch, placeholder, pageSize, onPageSize, actions }: {
  leading?: React.ReactNode;
  count: React.ReactNode;
  items: FilterItem[];
  onReset: () => void;
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  pageSize: number;
  onPageSize: (n: number) => void;
  actions?: React.ReactNode;
}) {
  const tabs = React.useContext(TabsContext);
  return (
    <div className={`qfilters plain${tabs ? ' has-tabs' : ''}`}>
      {tabs && <div className="page-tabs">{tabs}</div>}
      {leading}
      <span className="qf-count">{count}</span>
      <FilterMenu items={items} onReset={onReset} />
      <SearchBox value={search} onChange={onSearch} placeholder={placeholder} />
      {actions}
      <RowsPerPage pageSize={pageSize} onPageSize={onPageSize} />
    </div>
  );
}
