-- Bond Tracker v3: listing position and repayment structure per offer, plus a cache of facts a platform shows only on
-- a bond's detail page (Stable's interest frequency). lib/bonds/store.ts runs the same DDL on first use.

ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS position INTEGER;            -- 1-based rank in the platform's default listing
ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS interest_frequency TEXT;     -- Monthly, Quarterly, Half-yearly, Annually, At maturity…
ALTER TABLE bond_snapshots ADD COLUMN IF NOT EXISTS principal_repayment TEXT;    -- At maturity, Staggered…

CREATE TABLE IF NOT EXISTS bond_static (
  platform           TEXT NOT NULL,
  isin               TEXT NOT NULL,
  interest_frequency TEXT,
  fetched_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, isin)
);
