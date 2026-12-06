/** Column layout per tab (order, hidden, sort), kept in the browser and merged safely with the current column list. */

export interface ColumnPrefs {
  order: string[];
  hidden: string[];
  sort: { id: string; dir: 1 | -1 } | null;
}

interface ColumnLike { id: string; defaultHidden?: boolean }

/**
 * Saved order and visibility applied to today's columns. A column added since the layout was saved appears at its
 * default place with its default visibility; one removed is dropped. No saved layout → the defaults.
 */
export function resolveColumns<T extends ColumnLike>(defs: T[], prefs?: ColumnPrefs | null): { ordered: T[]; visible: T[]; hidden: Set<string> } {
  const byId = new Map(defs.map((d) => [d.id, d]));
  if (!prefs) {
    const hidden = new Set(defs.filter((d) => d.defaultHidden).map((d) => d.id));
    return { ordered: defs, visible: defs.filter((d) => !hidden.has(d.id)), hidden };
  }
  const order = [...new Set(prefs.order)].filter((id) => byId.has(id));
  const seen = new Set(order);
  const hidden = new Set(prefs.hidden.filter((id) => byId.has(id)));
  defs.forEach((d, i) => {
    if (seen.has(d.id)) return;
    // insert a new column after the nearest earlier default column that is already placed
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = order.indexOf(defs[j].id); if (k !== -1) { at = k + 1; break; } }
    order.splice(at, 0, d.id);
    seen.add(d.id);
    if (d.defaultHidden) hidden.add(d.id);
  });
  const ordered = order.map((id) => byId.get(id)!);
  return { ordered, visible: ordered.filter((d) => !hidden.has(d.id)), hidden };
}

/** Move one column up (-1) or down (+1) in the full order. */
export function moveColumn(order: string[], id: string, dir: -1 | 1): string[] {
  const i = order.indexOf(id);
  const j = i + dir;
  if (i === -1 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function sanitizePrefs(raw: unknown): ColumnPrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const s = r.sort as Record<string, unknown> | null | undefined;
  return {
    order: ids(r.order),
    hidden: ids(r.hidden),
    sort: s && typeof s.id === 'string' && (s.dir === 1 || s.dir === -1) ? { id: s.id, dir: s.dir } : null,
  };
}

/** Sort rows by a value; empty values always last. */
export function sortRows<T>(rows: T[], value: (r: T) => number | string | null | undefined, dir: 1 | -1): T[] {
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  });
}
