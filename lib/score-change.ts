/** A dispute's score before and after review. `updated` is null when the score did not move. */
export function scoreChange(original: number | string | null | undefined, current: number | string | null | undefined) {
  const before = original == null ? null : Number(original);
  const after = current == null ? null : Number(current);
  const changed = before != null && after != null && Math.round(before) !== Math.round(after);
  return { old: before ?? after, updated: changed ? after : null };
}
