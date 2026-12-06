'use client';

import { moveColumn } from '@/lib/bonds/columnState';
import { C, Popover } from '../ui';

/** "Columns" menu: tick to show, arrows to reorder, Reset for the defaults. */
export function ColumnPicker({ columns, hidden, onChange, onReset }: {
  columns: { id: string; label: string }[];
  hidden: Set<string>;
  onChange: (order: string[], hidden: string[]) => void;
  onReset: () => void;
}) {
  const order = columns.map((c) => c.id);
  const toggle = (id: string) => {
    const h = new Set(hidden);
    if (h.has(id)) h.delete(id); else h.add(id);
    onChange(order, [...h]);
  };
  const arrow = 'w-5 h-5 rounded hover:bg-[var(--color-background-tertiary)] disabled:opacity-20';
  return (
    <Popover align="right" button={(open) => <button className={`${C.chip} ${open ? C.chipOn : C.chipOff}`}>Columns</button>}>
      <ul className="max-h-[60vh] overflow-y-auto">
        {columns.map((c, i) => (
          <li key={c.id} className="flex items-center gap-1 py-0.5">
            <label className="flex-1 flex items-center gap-2 cursor-pointer px-1">
              <input type="checkbox" checked={!hidden.has(c.id)} onChange={() => toggle(c.id)} />
              {c.label}
            </label>
            <button className={arrow} disabled={i === 0} onClick={() => onChange(moveColumn(order, c.id, -1), [...hidden])} aria-label={`Move ${c.label} up`}>↑</button>
            <button className={arrow} disabled={i === columns.length - 1} onClick={() => onChange(moveColumn(order, c.id, 1), [...hidden])} aria-label={`Move ${c.label} down`}>↓</button>
          </li>
        ))}
      </ul>
      <button onClick={onReset} className={`mt-2 w-full ${C.btn}`}>Reset</button>
    </Popover>
  );
}
