'use client';

import { Fragment, useMemo } from 'react';
import { sortRows, type ColumnPrefs } from '@/lib/bonds/columnState';
import { C } from '../ui';

type Cell = string | number | boolean | null | undefined;

export interface ColumnDef<T, Child = unknown> {
  id: string;
  label: string;
  /** Tooltip on the header. */
  title?: string;
  align?: 'left' | 'right';
  defaultHidden?: boolean;
  render: (row: T) => React.ReactNode;
  /** Makes the header sortable. */
  sortValue?: (row: T) => number | string | null | undefined;
  /** CSV value; defaults to sortValue. */
  csv?: (row: T) => Cell;
  /** Cell for an expanded child row (Common with Wint: the ISIN rows under an issuer). */
  renderChild?: (child: Child, row: T) => React.ReactNode;
  csvChild?: (child: Child, row: T) => Cell;
}

export interface Expandable<T, Child> {
  isOpen: (row: T) => boolean;
  toggle: (row: T) => void;
  children: (row: T) => Child[];
  childKey: (child: Child) => string;
  onChildClick?: (child: Child, row: T) => void;
}

export function DataTable<T, Child = unknown>({ columns, rows, rowKey, sort, onSort, onRowClick, expandable, empty }: {
  columns: ColumnDef<T, Child>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort: ColumnPrefs['sort'];
  onSort: (id: string) => void;
  onRowClick?: (row: T) => void;
  expandable?: Expandable<T, Child>;
  empty: string;
}) {
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.id === sort.id);
    return col?.sortValue ? sortRows(rows, col.sortValue, sort!.dir) : rows;
  }, [rows, columns, sort]);
  const span = columns.length + (expandable ? 1 : 0);
  return (
    <table className="w-full text-xs">
      <thead className={`sticky top-0 z-10 bg-[var(--color-background-primary)] text-[11px] ${C.muted} shadow-[inset_0_-1px_0_var(--color-border-tertiary)]`}>
        <tr>
          {expandable && <th className="w-6" />}
          {columns.map((c) => (
            <th key={c.id} title={c.title} onClick={c.sortValue ? () => onSort(c.id) : undefined}
              aria-sort={sort?.id === c.id ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
              className={`py-2.5 px-3 font-medium whitespace-nowrap ${c.align === 'right' ? 'text-right' : 'text-left'} ${c.sortValue ? 'cursor-pointer select-none hover:text-[var(--color-text-primary)]' : ''}`}>
              {c.label}{sort?.id === c.id && <span className="ml-0.5">{sort.dir === 1 ? '↑' : '↓'}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => {
          const open = expandable?.isOpen(r) ?? false;
          return (
            <Fragment key={rowKey(r)}>
              <tr onClick={() => (expandable ? expandable.toggle(r) : onRowClick?.(r))}
                className={`border-t border-[var(--color-border-tertiary)] first:border-t-0 align-top transition-colors hover:bg-[var(--color-background-secondary)] ${expandable || onRowClick ? 'cursor-pointer' : ''}`}>
                {expandable && <td className={`py-2.5 pl-3 text-[10px] ${C.muted}`}>{open ? '▼' : '▶'}</td>}
                {columns.map((c) => <td key={c.id} className={`py-2.5 px-3 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>{c.render(r)}</td>)}
              </tr>
              {open && expandable!.children(r).map((ch) => (
                <tr key={expandable!.childKey(ch)} onClick={() => expandable!.onChildClick?.(ch, r)}
                  className="align-top transition-colors hover:bg-[var(--color-background-secondary)] cursor-pointer">
                  <td className="pl-3"><div className="ml-1 h-full min-h-[36px] border-l border-[var(--color-border-secondary)]" /></td>
                  {columns.map((c) => <td key={c.id} className={`py-2 px-3 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>{c.renderChild ? c.renderChild(ch, r) : null}</td>)}
                </tr>
              ))}
            </Fragment>
          );
        })}
        {!sorted.length && <tr><td colSpan={span} className={`py-10 text-center ${C.muted}`}>{empty}</td></tr>}
      </tbody>
    </table>
  );
}

/** CSV rows exactly as shown: visible columns, visible order; expandable tables export their child rows. */
export function tableCsvRows<T, Child>(columns: ColumnDef<T, Child>[], rows: T[], children?: (row: T) => Child[]): { head: string[]; body: Cell[][] } {
  const head = columns.map((c) => c.label);
  const val = (c: ColumnDef<T, Child>, r: T): Cell => (c.csv ? c.csv(r) : c.sortValue ? c.sortValue(r) : null);
  const body = children
    ? rows.flatMap((r) => children(r).map((ch) => columns.map((c) => (c.csvChild ? c.csvChild(ch, r) : val(c, r)))))
    : rows.map((r) => columns.map((c) => val(c, r)));
  return { head, body };
}
