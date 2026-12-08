-- Migration 049: credits, credit runs and message kinds (additive, safe to run again)
--
-- Monthly credit, holiday credit and the 9 am check. Each credit line carries a key, and only one line per person per key is
-- allowed, so a rerun can only fill gaps: nobody is credited twice.

-- 'monthly:2026-12', 'holiday:2026-12-25', 'holiday-rev:2026-12-25', 'monthly-top:2026-12:36' (a changed yearly count)
ALTER TABLE leave_ledger ADD COLUMN IF NOT EXISTS credit_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_ledger_credit ON leave_ledger (user_id, credit_key) WHERE credit_key IS NOT NULL;

-- One row per run, for the Credit status page: the monthly run, each holiday run, the LOP conversion check, the 9 am check.
CREATE TABLE IF NOT EXISTS credit_runs (
  id                   BIGSERIAL PRIMARY KEY,
  kind                 VARCHAR(12) NOT NULL CHECK (kind IN ('monthly', 'holiday', 'conversion', 'check')),
  period               TEXT NOT NULL,                     -- '2026-12' (monthly, check) or the holiday date '2026-12-25'
  run_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due                  INTEGER NOT NULL DEFAULT 0,        -- people due a credit (or LOP lines looked at)
  done                 INTEGER NOT NULL DEFAULT 0,        -- people who have it now (or lines converted)
  amount               NUMERIC(6, 2),                     -- credit each, where one amount applies
  status               VARCHAR(8) NOT NULL CHECK (status IN ('ok', 'partial', 'failed')),
  note                 TEXT,
  detail               JSONB,                             -- who is missing, what was converted
  triggered_by         VARCHAR(8) NOT NULL DEFAULT 'cron' CHECK (triggered_by IN ('cron', 'retry', 'change')),
  triggered_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_runs_kind ON credit_runs (kind, run_at DESC);

-- A message can carry an action: 'credit_alert' shows a Retry button next to its text.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS kind TEXT;

-- The reason typed for an adjustment, cash-out or FnF payout, kept apart from the description so Recent can show it in its own column.
ALTER TABLE leave_ledger ADD COLUMN IF NOT EXISTS reason TEXT;

-- Apply on behalf: who applied for the person when it was a TL or an admin and not the person themselves.
ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS applied_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL;
