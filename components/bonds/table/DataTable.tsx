'use client';

import { Fragment, useMemo } from 'react';
import { sortRows, type ColumnPrefs } from '@/lib/bonds/columnState';
import { C } from '../ui';

type Cell = string | number | boolean | null | undefined;

export interface ColumnDef<T, Child = unknown, Grand = unknown> {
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
  /** Exports as several CSV columns instead of one (e.g. Best → Best YTM, Best tenure, Best platform). */
  csvColumns?: { label: string; value: (row: T) => Cell; child?: (child: Child, row: T) => Cell }[];
  /** Cell for an expanded child row (Shared issuers: the ISIN rows under an issuer). */
  renderChild?: (child: Child, row: T) => React.ReactNode;
  csvChild?: (child: Child, row: T) => Cell;
  /** Cell for a row under an expanded child (Shared issuers: the tenure rows under an ISIN). */
  renderGrandchild?: (grand: Grand, child: Child, row: T) => React.ReactNode;
}

export interface Expandable<T, Child, Grand = unknown> {
  isOpen: (row: T) => boolean;
  toggle: (row: T) => void;
  children: (row: T) => Child[];
  childKey: (child: Child) => string;
  /** Used when there is no third level. */
  onChildClick?: (child: Child, row: T) => void;
  /** Third level: a child row expands to these rows. */
  grand?: {
    isOpen: (child: Child, row: T) => boolean;
    toggle: (child: Child, row: T) => void;
    items: (child: Child) => Grand[];
    key: (grand: Grand) => string;
    onClick?: (grand: Grand, child: Child, row: T) => void;
  };
}

const Rule = ({ depth }: { depth: 1 | 2 }) => (
  <div className={`h-full min-h-[32px] border-l border-[var(--color-border-secondary)] ${depth === 1 ? 'ml-1' : 'ml-4'}`} />
);

export function DataTable<T, Child = unknown, Grand = unknown>({ columns, rows, rowKey, sort, onSort, onRowClick, expandable, empty }: {
  columns: ColumnDef<T, Child, Grand>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort: ColumnPrefs['sort'];
  onSort: (id: string) => void;
  onRowClick?: (row: T) => void;
  expandable?: Expandable<T, Child, Grand>;
  empty: string;
}) {
  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.id === sort.id);
    return col?.sortValue ? sortRows(rows, col.sortValue, sort!.dir) : rows;
  }, [rows, columns, sort]);
  const span = columns.length + (expandable ? 1 : 0);
  const cellAlign = (c: ColumnDef<T, Child, Grand>) => (c.align === 'right' ? 'text-right tabular-nums' : '');
  const grand = expandable?.grand;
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
                {columns.map((c) => <td key={c.id} className={`py-2.5 px-3 ${cellAlign(c)}`}>{c.render(r)}</td>)}
              </tr>
              {open && expandable!.children(r).map((ch) => {
                const chOpen = grand?.isOpen(ch, r) ?? false;
                return (
                  <Fragment key={expandable!.childKey(ch)}>
                    <tr onClick={() => (grand ? grand.toggle(ch, r) : expandable!.onChildClick?.(ch, r))}
                      className="align-top transition-colors hover:bg-[var(--color-background-secondary)] cursor-pointer">
                      <td className="pl-3"><Rule depth={1} /></td>
                      {columns.map((c, i) => (
                        <td key={c.id} className={`py-2 px-3 ${cellAlign(c)}`}>
                          {i === 0 && grand
                            ? <div className="flex gap-1.5"><span className={`pt-px text-[9px] ${C.muted}`}>{chOpen ? '▼' : '▶'}</span><div>{c.renderChild ? c.renderChild(ch, r) : null}</div></div>
                            : c.renderChild ? c.renderChild(ch, r) : null}
                        </td>
                      ))}
                    </tr>
                    {chOpen && grand!.items(ch).map((g) => (
                      <tr key={grand!.key(g)} onClick={() => grand!.onClick?.(g, ch, r)}
                        className={`align-top transition-colors hover:bg-[var(--color-background-secondary)] ${grand!.onClick ? 'cursor-pointer' : ''}`}>
                        <td className="pl-3"><Rule depth={2} /></td>
                        {columns.map((c, i) => (
                          <td key={c.id} className={`py-1.5 px-3 ${i === 0 ? 'pl-8' : ''} ${cellAlign(c)}`}>{c.renderGrandchild ? c.renderGrandchild(g, ch, r) : null}</td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </Fragment>
          );
        })}
        {!sorted.length && <tr><td colSpan={span} className={`py-10 text-center ${C.muted}`}>{empty}</td></tr>}
      </tbody>
    </table>
  );
}

/** CSV rows exactly as shown: visible columns, visible order; expandable tables export their child rows. */
export function tableCsvRows<T, Child, Grand = unknown>(columns: ColumnDef<T, Child, Grand>[], rows: T[], children?: (row: T) => Child[]): { head: string[]; body: Cell[][] } {
  const head = columns.flatMap((c) => (c.csvColumns ? c.csvColumns.map((x) => x.label) : [c.label]));
  const val = (c: ColumnDef<T, Child, Grand>, r: T): Cell[] =>
    c.csvColumns ? c.csvColumns.map((x) => x.value(r)) : [c.csv ? c.csv(r) : c.sortValue ? c.sortValue(r) : null];
  const valChild = (c: ColumnDef<T, Child, Grand>, ch: Child, r: T): Cell[] =>
    c.csvColumns ? c.csvColumns.map((x) => (x.child ? x.child(ch, r) : x.value(r))) : c.csvChild ? [c.csvChild(ch, r)] : val(c, r);
  const body = children
    ? rows.flatMap((r) => children(r).map((ch) => columns.flatMap((c) => valChild(c, ch, r))))
    : rows.map((r) => columns.flatMap((c) => val(c, r)));
  return { head, body };
}
