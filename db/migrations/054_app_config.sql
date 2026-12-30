-- 054_app_config.sql
-- Runtime config that can change without a redeploy. `key` is the env var it overrides; no row (or a blank value) = use the env var.
-- Read and written by lib/app-config.ts, which creates this table on the first save if it is missing. Not for secrets: tokens and API keys stay in env.

CREATE TABLE IF NOT EXISTS app_config (
  key        TEXT PRIMARY KEY,                     -- e.g. 'BOT_FAIL_SLACK_CHANNEL'
  value      TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
