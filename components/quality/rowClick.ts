import type { KeyboardEvent, MouseEvent } from 'react';

/** Row-level expand handler shared by every queue table: a click anywhere on the row toggles it, except on controls inside the row. */
export const rowClick = (toggle: () => void) => (e: MouseEvent) => {
  if ((e.target as HTMLElement).closest('button, a, input, select, textarea, label, [role="button"]')) return;
  toggle();
};

/** For rows that are the only way into their detail: clickable, and reachable with Tab then Enter or Space. */
export const rowProps = (toggle: () => void) => ({
  'data-row-click': true,
  tabIndex: 0,
  onClick: rowClick(toggle),
  onKeyDown: (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    toggle();
  },
});
