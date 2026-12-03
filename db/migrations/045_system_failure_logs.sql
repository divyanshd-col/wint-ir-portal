-- 045_system_failure_logs.sql
-- Central failure logbook and poison-pill retry tracker for CX, PCG, Email, Webhooks, Crons, and APIs.

CREATE TABLE IF NOT EXISTS system_failure_logs (
  id               BIGSERIAL PRIMARY KEY,
  source           TEXT NOT NULL,
  domain           TEXT NOT NULL DEFAULT 'system',      -- 'cx' | 'pcg' | 'email' | 'system'
  category         TEXT NOT NULL,                       -- 'webhook_payload' | 'webhook_save' | 'recording_download' | 'ai_scoring' | 'slack_alert' | 'cron_job' | 'api_error' | 'db_error'
  severity         TEXT NOT NULL DEFAULT 'error',       -- 'warn' | 'error' | 'critical'
  entity_type      TEXT,                                -- 'call' | 'chat' | 'email' | 'cron' | 'endpoint' | 'webhook'
  entity_id        TEXT,
  error_code       TEXT NOT NULL,
  error_message    TEXT NOT NULL,
  is_transient     BOOLEAN NOT NULL DEFAULT false,
  suggested_action TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  slack_alerted    BOOLEAN NOT NULL DEFAULT false,
  resolved_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sys_fail_created
  ON system_failure_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_fail_source_created
  ON system_failure_logs (source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sys_fail_entity
  ON system_failure_logs (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_sys_fail_code_created
  ON system_failure_logs (error_code, created_at DESC);

-- Tracks consecutive failures per item across all queues so broken items (3 strikes)
-- are marked 'failed' and stop blocking batches.
CREATE TABLE IF NOT EXISTS system_item_retries (
  entity_type        TEXT NOT NULL,                     -- 'cx_call' | 'cx_chat' | 'pcg_call' | 'pcg_chat' | 'email'
  entity_id          TEXT NOT NULL,
  retry_count        INT NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'retrying',  -- 'retrying' | 'failed' | 'resolved'
  last_error_code    TEXT,
  last_error_message TEXT,
  last_attempt_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  marked_failed_at   TIMESTAMPTZ,
  PRIMARY KEY (entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_sys_retries_type_status
  ON system_item_retries (entity_type, status);

