/** Token usage is charted in India time. A bucket is 'YYYY-MM-DD', or 'YYYY-MM-DD HH:00' for hourly charts. */
export const IST = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 3_600_000; // no daylight saving

export function istBucket(ms: number, hourly: boolean): string {
  const iso = new Date(ms + IST_OFFSET_MS).toISOString();
  return hourly ? `${iso.slice(0, 10)} ${iso.slice(11, 13)}:00` : iso.slice(0, 10);
}

/** Every hour or day from `start` to `end`, so quiet ones show as zero instead of vanishing from the chart. */
export function bucketRange(start: string, end: string): string[] {
  const hourly = start.length > 10;
  const at = (b: string) => Date.parse(`${hourly ? b.replace(' ', 'T') : `${b}T00:00`}Z`);
  const out: string[] = [];
  for (let t = at(start); t <= at(end); t += hourly ? 3_600_000 : 86_400_000) out.push(istBucket(t - IST_OFFSET_MS, hourly));
  return out;
}
