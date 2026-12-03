-- Bond Tracker (PRD Competitor YTM, V4 competitor side): competitor bond listings fetched at 9 AM and 6 PM IST.
-- lib/bonds/store.ts runs the same DDL on first use, so the feature also works before this migration is applied.

CREATE TABLE IF NOT EXISTS bond_scrape_runs (
  id              BIGSERIAL PRIMARY KEY,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ,
  trigger         TEXT NOT NULL,                       -- 'cron' | 'manual'
  platform_status JSONB NOT NULL DEFAULT '{}'::jsonb   -- per platform: status, count, warnings, error, requests
);

-- One row per bond offer per platform per run. Every run is kept (history).
CREATE TABLE IF NOT EXISTS bond_snapshots (
  run_id             BIGINT NOT NULL REFERENCES bond_scrape_runs(id) ON DELETE CASCADE,
  platform           TEXT NOT NULL,                    -- 'stable_money' | 'groww' | 'grip'
  platform_bond_id   TEXT NOT NULL,                    -- ISIN, ISIN:autosell:<id>, Grip asset id, or ipo:<id>:<series>
  isin               TEXT,
  issuer             TEXT NOT NULL,
  name               TEXT,
  status             TEXT NOT NULL,                    -- 'live' | 'sold_out' | 'coming_soon'
  sold_out_pct       NUMERIC,
  xirr_pct           NUMERIC,                          -- headline yield as displayed (Grip: base rate where known)
  xirr_max_pct       NUMERIC,                          -- Grip top-tier rate when higher than the headline
  yield_label        TEXT NOT NULL,
  yield_note         TEXT,
  tenure_months      NUMERIC,                          -- months from fetch date to maturity / auto-sell date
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

-- Grip shows ISINs only on some pages: remember each asset's ISIN once seen (NULL = checked, not public).
CREATE TABLE IF NOT EXISTS bond_isin_map (
  platform         TEXT NOT NULL,
  platform_bond_id TEXT NOT NULL,
  isin             TEXT,
  first_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, platform_bond_id)
);

-- ── permissions (DB side of SBAC) ───────────────────────────────────────────
-- Admins see the page by default. Grant 'bonds:view:access' to product ops in Settings > Skills.
INSERT INTO skills (id, name, description, category) VALUES
  ('bonds:view:access', 'View Bond Tracker', 'See competitor bond listings (Stable Money, Groww, Grip): ISIN, YTM and tenure, refreshed at 9 AM and 6 PM IST.', 'Market')
ON CONFLICT (id) DO NOTHING;
INSERT INTO persona_skills (persona_id, skill_id, assigned_by) VALUES
  ('admin', 'bonds:view:access', 'system')
ON CONFLICT (persona_id, skill_id) DO NOTHING;
