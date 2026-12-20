/**
 * Pass rate (0–100, one decimal) per e-mail parameter: Yes counts 1, Half 0.5, No 0; N/A is left out
 * by the query. Rows may repeat a parameter (one per agent); points are summed before dividing.
 */
export function emailPassRates(rows: { param_key: string; points: number; scored: number }[]): Record<string, number | null> {
  const sum: Record<string, { points: number; scored: number }> = {};
  for (const r of rows) {
    const s = (sum[r.param_key] ??= { points: 0, scored: 0 });
    s.points += r.points;
    s.scored += r.scored;
  }
  return Object.fromEntries(Object.entries(sum).map(([k, s]) => [k, s.scored ? Math.round((s.points / s.scored) * 1000) / 10 : null]));
}
