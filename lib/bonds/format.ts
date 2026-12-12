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

const DAYS_PER_MONTH = 30.4375;

/**
 * Tenure as people read it, rounded to the nearest month: "6M" up to 24 months, "2Y 1M" above that, "3Y" on a whole
 * year. Under 1.5 months (it would round to 1M or less) it shows days instead: "30 days". Sorting and the CSV keep the
 * exact months; this is display only.
 */
export function tenureText(m: number | null | undefined): string {
  if (m === null || m === undefined || !Number.isFinite(m)) return '—';
  if (m < 1.5) {
    const d = Math.max(0, Math.round(m * DAYS_PER_MONTH));
    return `${d} day${d === 1 ? '' : 's'}`;
  }
  const n = Math.round(m);
  if (n <= 24) return `${n}M`;
  const y = Math.floor(n / 12);
  const r = n % 12;
  return r ? `${y}Y ${r}M` : `${y}Y`;
}
