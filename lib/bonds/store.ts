/** Postgres storage for the Bond Tracker. Every run is kept (history), one snapshot row per bond per platform per run. */
import { query, withTransaction } from '@/lib/cx/db';
import { deriveViews, isStale } from './derive';
import {
  SOURCES, PLATFORM_LABEL,
  type BondRow, type BondView, type HistoryPoint, type Platform, type PlatformRunSummary, type PlatformView, type TrackerData,
} from './types';

/** Same DDL as db/migrations/047_bond_tracker.sql and 048_bond_tracker_position.sql, so the feature works before they are applied. */
export const BOND_DDL = `
CREATE TABLE IF NOT EXISTS bond_scrape_runs (
  id              BIGSERIAL PRIMARY KEY,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ,
  trigger         TEXT NOT NULL,
  platform_status JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS bond_snapshots (
  run_id             BIGINT NOT NULL REFERENCES bond_scrape_runs(id) ON DELETE CASCADE,
  platform           TEXT NOT NULL,
  platform_bond_id   TEXT NOT NULL,
  isin               TEXT,
  issuer             TEXT NOT NULL,
  name               TEXT,
  status             TEXT NOT NULL,
  sold_out_pct       NUMERIC,
  xirr_pct           NUMERIC,
  xirr_max_pct       NUMERIC,
  yield_label        TEXT NOT NULL,
  yield_note         TEXT,
  tenure_months      NUMERIC,
  maturity_date      DATE,
  maturity_estimated BOOLEAN NOT NULL DEFAULT false,
  rating             TEXT,
  min_investment     NUMERIC,
  instrument_type    TEXT NOT NULL,
  url                TEXT,
  flags              TEXT[] NOT NULL DEFAULT '{}',
  extra              JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (run_id, platform, platform_bond_id)
);
CREATE INDEX IF NOT EXISTS idx_bond_snapshots_platform_run ON bond_snapshots (platform, run_id DESC);
CREATE INDEX IF NOT EXISTS idx_bond_snapshots_isin ON bond_snapshots (isin);
CREATE TABLE IF NOT EXISTS bond_isin_map (
  platform         TEXT NOT NULL,
  platform_bond_id TEXT NOT NULL,
  isin             TEXT,
  first_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, platform_bond_id)
);
ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS position INTEGER;
ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS interest_frequency TEXT;
ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS principal_repayment TEXT;
CREATE TABLE IF NOT EXISTS bond_static (
  platform           TEXT NOT NULL,
  isin               TEXT NOT NULL,
  interest_frequency TEXT,
  fetched_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, isin)
);
`;

const SKILL_SQL = `
INSERT INTO skills (id, name, description, category) VALUES
  ('bonds:view:access', 'View Bond Tracker', 'See competitor bond listings (Stable Money, Groww, Grip): ISIN, YTM and tenure, refreshed at 9 AM and 6 PM IST.', 'Market')
ON CONFLICT (id) DO NOTHING;
INSERT INTO persona_skills (persona_id, skill_id, assigned_by) VALUES ('admin', 'bonds:view:access', 'system')
ON CONFLICT (persona_id, skill_id) DO NOTHING;
`;

let ready: Promise<void> | null = null;
export function ensureBondTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await query(BOND_DDL);
      // The skill row lets Settings > Skills grant the page to product ops. Admins see it regardless.
      await query(SKILL_SQL).catch(() => {});
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

export async function createRun(trigger: string): Promise<number> {
  const [r] = await query<{ id: string }>(`INSERT INTO bond_scrape_runs (trigger) VALUES ($1) RETURNING id`, [trigger]);
  return Number(r.id);
}

/** The most recent run start, to refuse a second manual run within minutes. */
export async function lastRunStartedAt(): Promise<Date | null> {
  const [r] = await query<{ started_at: Date }>(`SELECT started_at FROM bond_scrape_runs ORDER BY id DESC LIMIT 1`);
  return r ? new Date(r.started_at) : null;
}

export async function finishRun(runId: number, status: Partial<Record<Platform, PlatformRunSummary>>, rows: BondRow[]): Promise<void> {
  await withTransaction(async (tx) => {
    if (rows.length) {
      await tx.query(
        `INSERT INTO bond_snapshots (run_id, platform, platform_bond_id, isin, issuer, name, status, sold_out_pct, xirr_pct, xirr_max_pct,
           yield_label, yield_note, tenure_months, maturity_date, maturity_estimated, rating, min_investment, instrument_type, url, flags, extra,
           position, interest_frequency, principal_repayment)
         SELECT $1, x.platform, x."platformBondId", x.isin, x.issuer, x.name, x.status, x."soldOutPct", x."xirrPct", x."xirrMaxPct",
           x."yieldLabel", x."yieldNote", x."tenureMonths", x."maturityDate"::date, x."maturityEstimated", x.rating, x."minInvestment",
           x."instrumentType", x.url, ARRAY(SELECT jsonb_array_elements_text(x.flags)), x.extra,
           x.position, x."interestFrequency", x."principalRepayment"
         FROM jsonb_to_recordset($2::jsonb) AS x(platform text, "platformBondId" text, isin text, issuer text, name text, status text,
           "soldOutPct" numeric, "xirrPct" numeric, "xirrMaxPct" numeric, "yieldLabel" text, "yieldNote" text, "tenureMonths" numeric,
           "maturityDate" text, "maturityEstimated" boolean, rating text, "minInvestment" numeric, "instrumentType" text, url text,
           flags jsonb, extra jsonb, position integer, "interestFrequency" text, "principalRepayment" text)
         ON CONFLICT DO NOTHING`,
        [runId, JSON.stringify(rows)],
      );
    }
    await tx.query(`UPDATE bond_scrape_runs SET finished_at = now(), platform_status = $2::jsonb WHERE id = $1`, [runId, JSON.stringify(status)]);
  });
}

export async function loadIsinMap(platform: Platform): Promise<Map<string, string | null>> {
  const rows = await query<{ platform_bond_id: string; isin: string | null }>(
    `SELECT platform_bond_id, isin FROM bond_isin_map WHERE platform = $1`, [platform]);
  return new Map(rows.map((r) => [r.platform_bond_id, r.isin]));
}

export async function upsertIsinMap(platform: Platform, updates: { platformBondId: string; isin: string | null }[]): Promise<void> {
  if (!updates.length) return;
  await query(
    `INSERT INTO bond_isin_map (platform, platform_bond_id, isin)
     SELECT $1, x.id, x.isin FROM jsonb_to_recordset($2::jsonb) AS x(id text, isin text)
     ON CONFLICT (platform, platform_bond_id) DO UPDATE
       SET isin = COALESCE(EXCLUDED.isin, bond_isin_map.isin), updated_at = now()`,
    [platform, JSON.stringify(updates.map((u) => ({ id: u.platformBondId, isin: u.isin })))],
  );
}

/** Cached per-ISIN facts that a platform shows only on a detail page (today: Stable's interest frequency). */
export async function loadStatic(platform: Platform): Promise<Map<string, { interestFrequency: string | null; fetchedAt: number }>> {
  const rows = await query<{ isin: string; interest_frequency: string | null; fetched_at: Date }>(
    `SELECT isin, interest_frequency, fetched_at FROM bond_static WHERE platform = $1`, [platform]);
  return new Map(rows.map((r) => [r.isin, { interestFrequency: r.interest_frequency, fetchedAt: new Date(r.fetched_at).getTime() }]));
}

export async function upsertStatic(platform: Platform, updates: { isin: string; interestFrequency: string | null }[]): Promise<void> {
  if (!updates.length) return;
  await query(
    `INSERT INTO bond_static (platform, isin, interest_frequency, fetched_at)
     SELECT $1, x.isin, x.freq, now() FROM jsonb_to_recordset($2::jsonb) AS x(isin text, freq text)
     ON CONFLICT (platform, isin) DO UPDATE SET interest_frequency = EXCLUDED.interest_frequency, fetched_at = now()`,
    [platform, JSON.stringify(updates.map((u) => ({ isin: u.isin, freq: u.interestFrequency })))],
  );
}

type SnapRow = {
  platform: Platform; platform_bond_id: string; isin: string | null; issuer: string; name: string | null; status: BondRow['status'];
  sold_out_pct: string | null; xirr_pct: string | null; xirr_max_pct: string | null; yield_label: string; yield_note: string | null;
  tenure_months: string | null; maturity_date: Date | string | null; maturity_estimated: boolean; rating: string | null;
  min_investment: string | null; instrument_type: BondRow['instrumentType']; url: string | null; flags: string[]; extra: Record<string, unknown>;
  position: number | null; interest_frequency: string | null; principal_repayment: string | null;
};

const n = (v: string | null) => (v === null ? null : Number(v));
const day = (v: Date | string | null) => (v === null ? null : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10));

const toRow = (r: SnapRow): BondRow => ({
  platform: r.platform, platformBondId: r.platform_bond_id, isin: r.isin, issuer: r.issuer, name: r.name, status: r.status,
  soldOutPct: n(r.sold_out_pct), xirrPct: n(r.xirr_pct), xirrMaxPct: n(r.xirr_max_pct), yieldLabel: r.yield_label,
  yieldNote: r.yield_note, tenureMonths: n(r.tenure_months), maturityDate: day(r.maturity_date),
  maturityEstimated: r.maturity_estimated, rating: r.rating, minInvestment: n(r.min_investment),
  instrumentType: r.instrument_type, url: r.url, flags: r.flags ?? [], extra: r.extra ?? {},
  position: r.position ?? null, interestFrequency: r.interest_frequency ?? null, principalRepayment: r.principal_repayment ?? null,
});

async function snapshot(runId: number, platform: Platform): Promise<BondRow[]> {
  const rows = await query<SnapRow>(
    `SELECT platform, platform_bond_id, isin, issuer, name, status, sold_out_pct, xirr_pct, xirr_max_pct, yield_label, yield_note,
            tenure_months, to_char(maturity_date, 'YYYY-MM-DD') AS maturity_date, maturity_estimated, rating, min_investment,
            instrument_type, url, flags, extra, position, interest_frequency, principal_repayment
       FROM bond_snapshots WHERE run_id = $1 AND platform = $2`,
    [runId, platform],
  );
  return rows.map(toRow);
}

/** The last two runs where a platform succeeded. */
async function successfulRuns(platform: Platform): Promise<{ id: number; at: string }[]> {
  const rows = await query<{ id: string; finished_at: Date }>(
    `SELECT id, finished_at FROM bond_scrape_runs
      WHERE finished_at IS NOT NULL AND platform_status -> $1 ->> 'status' = 'ok'
      ORDER BY id DESC LIMIT 2`,
    [platform],
  );
  return rows.map((r) => ({ id: Number(r.id), at: new Date(r.finished_at).toISOString() }));
}

/** Latest successful rows per platform, used for the run-over-run yield jump flag and the count-drop warning. */
export async function latestSuccessfulRows(platform: Platform): Promise<BondRow[]> {
  const [last] = await successfulRuns(platform);
  return last ? snapshot(last.id, platform) : [];
}

export async function getTrackerData(now = new Date()): Promise<TrackerData> {
  await ensureBondTables();
  const [lastRun] = await query<{ started_at: Date; finished_at: Date | null; platform_status: Partial<Record<Platform, PlatformRunSummary>> }>(
    `SELECT started_at, finished_at, platform_status FROM bond_scrape_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`);
  const platforms: PlatformView[] = [];
  const bonds: BondView[] = [];
  for (const p of SOURCES) {
    const runs = await successfulRuns(p);
    const latest = runs[0] ? await snapshot(runs[0].id, p) : [];
    const previous = runs[1] ? await snapshot(runs[1].id, p) : null;
    if (runs[0]) bonds.push(...deriveViews(latest, runs[0].at, previous, runs[1]?.at ?? null, now));
    platforms.push({
      platform: p,
      label: PLATFORM_LABEL[p],
      lastAttemptAt: lastRun?.finished_at ? new Date(lastRun.finished_at).toISOString() : null,
      lastAttempt: lastRun?.platform_status?.[p] ?? null,
      lastSuccessAt: runs[0]?.at ?? null,
      stale: isStale(runs[0]?.at ?? null, now),
      count: latest.length,
    });
  }
  return {
    generatedAt: now.toISOString(),
    lastRunAt: lastRun?.finished_at ? new Date(lastRun.finished_at).toISOString() : null,
    platforms,
    bonds,
  };
}

/** Every stored point for one ISIN on every platform, or for one platform's bond when there is no ISIN. */
export async function getHistory(key: { isin: string } | { platform: Platform; platformBondId: string }): Promise<HistoryPoint[]> {
  await ensureBondTables();
  const where = 'isin' in key ? 's.isin = $1' : 's.platform = $1 AND s.platform_bond_id = $2';
  const params = 'isin' in key ? [key.isin] : [key.platform, key.platformBondId];
  const rows = await query<{ finished_at: Date; platform: Platform; platform_bond_id: string; status: BondRow['status'];
    xirr_pct: string | null; xirr_max_pct: string | null; sold_out_pct: string | null; tenure_months: string | null }>(
    `SELECT r.finished_at, s.platform, s.platform_bond_id, s.status, s.xirr_pct, s.xirr_max_pct, s.sold_out_pct, s.tenure_months
       FROM bond_snapshots s JOIN bond_scrape_runs r ON r.id = s.run_id
      WHERE ${where} ORDER BY r.id ASC LIMIT 2000`,
    params,
  );
  return rows.map((r) => ({
    at: new Date(r.finished_at).toISOString(), platform: r.platform, platformBondId: r.platform_bond_id, status: r.status,
    xirrPct: n(r.xirr_pct), xirrMaxPct: n(r.xirr_max_pct), soldOutPct: n(r.sold_out_pct), tenureMonths: n(r.tenure_months),
  }));
}
