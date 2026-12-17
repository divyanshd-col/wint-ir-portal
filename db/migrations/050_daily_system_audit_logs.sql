-- 050_daily_system_audit_logs.sql
-- One row per IST day: the result of the nightly sanity check (app/api/cron/daily-audit).
-- Re-running a day overwrites its row.

CREATE TABLE IF NOT EXISTS daily_system_audit_logs (
  audit_date     DATE PRIMARY KEY,
  overall_status TEXT NOT NULL,                        -- 'Healthy' | 'Warning' | 'Broken'
  checks         JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{bucket, check, status, count, sample_ids, reason}]
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
