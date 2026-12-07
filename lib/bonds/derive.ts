/** Pure rules behind the tracker page: sanity flags, run-over-run changes, "not listed", staleness, CSV. */
import type { BondRow, BondView, Platform, PlatformResult } from './types';
import { BlockedError } from './http';

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000; // two missed runs (PRD V4 open item 5)
export const YTM_RANGE: [number, number] = [4, 20];
export const YTM_JUMP_PP = 1.5;

export const FLAG_TEXT: Record<string, string> = {
  ytm_missing: 'No yield shown',
  ytm_out_of_range: `Yield outside ${YTM_RANGE[0]}–${YTM_RANGE[1]}%`,
  tenure_not_positive: 'Tenure is zero or negative',
  ytm_jump: `Yield moved more than ${YTM_JUMP_PP} pp since last run`,
  no_isin: 'No public ISIN',
  carried: 'Not returned this run (site answered short); last value shown',
};

/** Flags are shown next to a row and never cause it to be dropped. */
export function sanityFlags(row: BondRow, prev?: Pick<BondRow, 'xirrPct'> | null): string[] {
  const f: string[] = [];
  if (row.xirrPct === null) { if (row.yieldLabel !== 'Index-linked') f.push('ytm_missing'); }
  else if (row.xirrPct < YTM_RANGE[0] || row.xirrPct > YTM_RANGE[1]) f.push('ytm_out_of_range');
  if (row.tenureMonths !== null && row.tenureMonths <= 0) f.push('tenure_not_positive');
  if (prev?.xirrPct != null && row.xirrPct !== null && Math.abs(row.xirrPct - prev.xirrPct) > YTM_JUMP_PP) f.push('ytm_jump');
  if (!row.isin && row.instrumentType !== 'NCD IPO') f.push('no_isin');
  return f;
}

export const rowKey = (r: Pick<BondRow, 'platform' | 'platformBondId'>) => `${r.platform}|${r.platformBondId}`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One platform's view: its latest successful snapshot, compared with the one before.
 * Bonds missing from the latest snapshot but present before are kept as `not_listed`, with their last values.
 */
export function deriveViews(
  latest: BondRow[],
  latestAt: string,
  previous: BondRow[] | null,
  previousAt: string | null,
  now: Date,
): BondView[] {
  const stale = now.getTime() - Date.parse(latestAt) > STALE_AFTER_MS;
  const prevByKey = new Map((previous ?? []).map((r) => [rowKey(r), r]));
  const latestKeys = new Set(latest.map(rowKey));
  const views: BondView[] = latest.map((r) => {
    const p = prevByKey.get(rowKey(r));
    return {
      ...r,
      fetchedAt: latestAt,
      stale,
      isNew: previous !== null && !p,
      prevXirrPct: p?.xirrPct ?? null,
      deltaXirrPct: p?.xirrPct != null && r.xirrPct !== null ? round2(r.xirrPct - p.xirrPct) : null,
      deltaSoldOutPct: p?.soldOutPct != null && r.soldOutPct !== null ? round2(r.soldOutPct - p.soldOutPct) : null,
    };
  });
  for (const p of previous ?? []) {
    if (latestKeys.has(rowKey(p))) continue;
    views.push({
      ...p,
      status: 'not_listed',
      fetchedAt: previousAt ?? latestAt,
      stale,
      isNew: false,
      prevXirrPct: p.xirrPct,
      deltaXirrPct: null,
      deltaSoldOutPct: null,
    });
  }
  return views;
}

export function isStale(lastSuccessAt: string | null, now: Date): boolean {
  return !lastSuccessAt || now.getTime() - Date.parse(lastSuccessAt) > STALE_AFTER_MS;
}

/** RFC 4180 CSV. Cells that a spreadsheet would run as a formula are prefixed with a quote. */
export function toCsv(headers: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/**
 * Rows from the last good run that a short run did not return, to keep with their last values (flag `carried`), so a
 * live bond is not shown as gone because one server answered short. A row already carried once is not carried again:
 * missing from two short runs in a row, it drops out. Pure, so it is unit-tested.
 */
export function carryForward(current: BondRow[], previous: BondRow[]): BondRow[] {
  const have = new Set(current.map(rowKey));
  return previous
    .filter((p) => !have.has(rowKey(p)) && !p.flags.includes('carried'))
    .map((p) => ({ ...p, flags: ['carried'] }));
}

/** "a,b" → set of known platform ids. */
export function parseDisabled(env: string | undefined): Set<string> {
  return new Set((env ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** Turn a scrape outcome into a stored status. Pure, so it is unit-tested. */
export function settle(platform: Platform, outcome: PromiseSettledResult<Omit<PlatformResult, 'status'>>): PlatformResult {
  if (outcome.status === 'rejected') {
    const err = outcome.reason as Error;
    return { platform, status: err instanceof BlockedError ? 'blocked' : 'error', rows: [], warnings: [], error: err?.message ?? String(err), requests: 0 };
  }
  const r = outcome.value;
  return { ...r, status: r.rows.length ? 'ok' : 'empty' };
}
