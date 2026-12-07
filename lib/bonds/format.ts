/**
 * "% sold" as text. Never rounds up to 100%: 99.89% subscribed with units left reads "99.8%", not "100%".
 * Below 99%, whole numbers are enough.
 */
export function soldText(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (v >= 100) return '100%';
  if (v >= 99) return `${(Math.floor(v * 10) / 10).toFixed(1)}%`;
  return `${Math.round(v)}%`;
}
