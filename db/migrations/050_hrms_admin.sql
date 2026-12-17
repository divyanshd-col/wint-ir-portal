-- Migration 050: People management, Payroll report and Permissions (additive, safe to run again)

-- ── People management ───────────────────────────────────────────────────────────────────
-- Joining date and last days. Nothing here changes who can log in on its own: the daily job stops the login after the last day in the team.
ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_on     DATE;   -- the day the person joins the team (null for people added before this)
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_day_team DATE;   -- login stops after this day
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_day_org  DATE;   -- pay runs to this day (the same day or later)
ALTER TABLE users ADD COLUMN IF NOT EXISTS level         VARCHAR(2) CHECK (level IN ('L1','L2','L3')); -- a label for agents only, no rule depends on it

-- A change of role, now or on a date: past or today applies at once, a future date waits and can be edited or cancelled until it starts.
CREATE TABLE IF NOT EXISTS role_changes (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  from_role          VARCHAR(10) NOT NULL,
  to_role            VARCHAR(10) NOT NULL,
  effective_on       DATE NOT NULL,
  reason             TEXT NOT NULL,
  created_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at         TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ
);
-- one waiting change per person
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_changes_pending ON role_changes (user_id) WHERE applied_at IS NULL AND cancelled_at IS NULL;

-- ── Payroll report ──────────────────────────────────────────────────────────────────────
-- A payroll month runs 25th to 24th and locks at 11:59 pm IST on the 24th. When it locks, the file is frozen here, so the file for a
-- locked month never changes. Later changes to it are carried into the next month as reversal items.
CREATE TABLE IF NOT EXISTS payroll_months (
  month      DATE PRIMARY KEY,                    -- the first day of the month it is named after: 2026-12-01 is 25 Nov to 24 Dec 2026
  locked_at  TIMESTAMPTZ NOT NULL,
  frozen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),  -- when this copy was made (right after the lock, or on the first look if the job missed it)
  rows       JSONB NOT NULL,                      -- the file as it was: one entry per person
  reversals  JSONB NOT NULL DEFAULT '[]'          -- earlier months' changes this month's file carries
);

-- Every pull of the file. A pull before the lock shows the month so far; the file to send is the one pulled after the lock.
CREATE TABLE IF NOT EXISTS payroll_pulls (
  id                BIGSERIAL PRIMARY KEY,
  month             DATE NOT NULL,
  pulled_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  pulled_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  after_lock        BOOLEAN NOT NULL,
  people            INTEGER NOT NULL DEFAULT 0,
  reversals         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_payroll_pulls_month ON payroll_pulls (month, pulled_at DESC);

-- ── Permissions ─────────────────────────────────────────────────────────────────────────────────────────
-- Who can do what, per role (the Permissions screen). Only changes from the defaults are stored: a rule and role with no row here follow the default in the code.
-- Every change is also written to hrms_audit (action 'permission_changed') with the reason; that is the change log.
CREATE TABLE IF NOT EXISTS hrms_permissions (
  rule_key           VARCHAR(40) NOT NULL,
  role               VARCHAR(10) NOT NULL CHECK (role IN ('agent', 'tl', 'quality', 'admin')),
  allowed            BOOLEAN NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  PRIMARY KEY (rule_key, role)
);
