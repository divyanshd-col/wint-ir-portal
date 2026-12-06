/** Date maths for tenures. All dates are IST calendar dates ('YYYY-MM-DD'). */

const DAY_MS = 86_400_000;
const AVG_MONTH_DAYS = 365.25 / 12;

export interface Ymd { y: number; m: number; d: number }

/** Parses Stable Bonds' "2Y 5M 20D", "1Y 11M", "3M 15D", "20D". Returns null when nothing matches. */
export function parseYmd(s: unknown): Ymd | null {
  if (typeof s !== 'string') return null;
  const t = s.toUpperCase();
  const y = /(\d+)\s*Y/.exec(t);
  const m = /(\d+)\s*M/.exec(t);
  const d = /(\d+)\s*D/.exec(t);
  if (!y && !m && !d) return null;
  return { y: y ? +y[1] : 0, m: m ? +m[1] : 0, d: d ? +d[1] : 0 };
}

const daysInMonth = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

/** Calendar add: years and months first (clamping 31 Jan + 1M to 28/29 Feb), then days. */
export function addYmd(iso: string, p: Ymd): string {
  const [Y, M, D] = iso.split('-').map(Number);
  const totalMonths = (M - 1) + p.m + p.y * 12;
  const year = Y + Math.floor(totalMonths / 12);
  const month0 = ((totalMonths % 12) + 12) % 12;
  const day = Math.min(D, daysInMonth(year, month0));
  const t = Date.UTC(year, month0, day) + p.d * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

export const addMonths = (iso: string, months: number) => addYmd(iso, { y: 0, m: Math.round(months), d: 0 });

/** Months between two dates on the average month (30.44 days), one decimal. Negative when `to` is before `from`. */
export function monthsBetween(fromIso: string, toIso: string): number {
  const days = (Date.parse(toIso + 'T00:00:00Z') - Date.parse(fromIso + 'T00:00:00Z')) / DAY_MS;
  return Math.round((days / AVG_MONTH_DAYS) * 10) / 10;
}

export const isIsoDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
