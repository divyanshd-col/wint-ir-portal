/**
 * lib/system-health/logger.ts
 *
 * Central failure logbook, error classifier, 3-strike poison-pill tracker,
 * time-budget helper for crons, and throttled Slack alerting.
 */

import type { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { log } from '@/lib/log';
import { postSlackMessage } from '@/lib/slack';

export type FailureDomain = 'cx' | 'pcg' | 'email' | 'system';

export type FailureCategory =
  | 'webhook_payload'
  | 'webhook_save'
  | 'recording_download'
  | 'ai_scoring'
  | 'slack_alert'
  | 'cron_job'
  | 'api_error'
  | 'db_error';

export type FailureSeverity = 'warn' | 'error' | 'critical';

export type RetryEntityType =
  | 'cx_call'
  | 'cx_chat'
  | 'pcg_call'
  | 'pcg_chat'
  | 'email';

export interface LogFailureInput {
  source: string;
  domain?: FailureDomain;
  category?: FailureCategory;
  severity?: FailureSeverity;
  entityType?: string;
  entityId?: string;
  errorCode?: string;
  errorMessage: string;
  isTransient?: boolean;
  suggestedAction?: string;
  metadata?: Record<string, unknown>;
  /** Set true when logging a Slack failure itself, or to suppress immediate Slack ping */
  skipSlack?: boolean;
  /** Force immediate throttled Slack alert (e.g. webhook failures or critical DB/cron crash) */
  notifySlack?: boolean;
}

export interface ClassifiedError {
  errorCode: string;
  category: FailureCategory;
  isTransient: boolean;
  suggestedAction: string;
  message: string;
}

let tablesReadyPromise: Promise<void> | null = null;

/**
 * Lazily ensures system_failure_logs and system_item_retries exist
 * so a missed SQL migration self-heals automatically.
 */
export async function ensureSystemHealthTables(): Promise<void> {
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      try {
        await query(`
          CREATE TABLE IF NOT EXISTS system_failure_logs (
            id               BIGSERIAL PRIMARY KEY,
            source           TEXT NOT NULL,
            domain           TEXT NOT NULL DEFAULT 'system',
            category         TEXT NOT NULL,
            severity         TEXT NOT NULL DEFAULT 'error',
            entity_type      TEXT,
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
          CREATE INDEX IF NOT EXISTS idx_sys_fail_created ON system_failure_logs (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_sys_fail_source_created ON system_failure_logs (source, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_sys_fail_entity ON system_failure_logs (entity_type, entity_id);
          CREATE INDEX IF NOT EXISTS idx_sys_fail_code_created ON system_failure_logs (error_code, created_at DESC);

          CREATE TABLE IF NOT EXISTS system_item_retries (
            entity_type        TEXT NOT NULL,
            entity_id          TEXT NOT NULL,
            retry_count        INT NOT NULL DEFAULT 0,
            status             TEXT NOT NULL DEFAULT 'retrying',
            last_error_code    TEXT,
            last_error_message TEXT,
            last_attempt_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            marked_failed_at   TIMESTAMPTZ,
            PRIMARY KEY (entity_type, entity_id)
          );
          CREATE INDEX IF NOT EXISTS idx_sys_retries_type_status ON system_item_retries (entity_type, status);
        `);
      } catch (err) {
        // Reset promise so next call can retry if DB was temporarily unavailable
        tablesReadyPromise = null;
        throw err;
      }
    })();
  }
  return tablesReadyPromise;
}

/**
 * Classifies an error into a normalized errorCode, category, transient flag,
 * and plain-English suggested action for the 10:00 PM Slack summary.
 */
export function classifyError(
  err: unknown,
  defaultCategory: FailureCategory = 'api_error',
): ClassifiedError {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? 'Unknown error');
  const msg = rawMsg.slice(0, 1000);
  const lower = msg.toLowerCase();

  // Recording / media download failures
  if (
    lower.includes('expired') ||
    (lower.includes('recording') && (lower.includes('404') || lower.includes('403') || lower.includes('410') || lower.includes('not found'))) ||
    lower.includes('failed to fetch recording') ||
    lower.includes('unable to download audio') ||
    lower.includes('audio download')
  ) {
    return {
      errorCode: 'RECORDING_LINK_EXPIRED',
      category: 'recording_download',
      isTransient: false,
      suggestedAction: 'Check the recording link expiry settings or re-sync the call from Exotel/Runo.',
      message: msg,
    };
  }

  if (
    lower.includes('corrupt') ||
    lower.includes('invalid audio') ||
    lower.includes('empty audio') ||
    lower.includes('unsupported mime') ||
    lower.includes('0 bytes')
  ) {
    return {
      errorCode: 'DAMAGED_AUDIO_FILE',
      category: 'recording_download',
      isTransient: false,
      suggestedAction: 'Verify the source audio file in Exotel/Runo; mark as unscoreable if recording is corrupt.',
      message: msg,
    };
  }

  // Gemini / AI scoring failures
  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota')
  ) {
    return {
      errorCode: 'GEMINI_RATE_LIMIT',
      category: 'ai_scoring',
      isTransient: true,
      suggestedAction: 'Gemini API hit rate/quota limits. Check Gemini API quota or reduce cron concurrency.',
      message: msg,
    };
  }

  if (
    lower.includes('503') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('gemini') && (lower.includes('timeout') || lower.includes('timed out'))
  ) {
    return {
      errorCode: 'GEMINI_BUSY_OR_TIMEOUT',
      category: 'ai_scoring',
      isTransient: true,
      suggestedAction: 'Gemini service was busy or timed out. Items will auto-retry on the next run.',
      message: msg,
    };
  }

  if (lower.includes('gemini') || lower.includes('generativelanguage') || lower.includes('googleai')) {
    return {
      errorCode: 'GEMINI_REQUEST_FAILED',
      category: 'ai_scoring',
      isTransient: false,
      suggestedAction: 'Inspect Gemini API response/prompt for the affected item IDs.',
      message: msg,
    };
  }

  // Database errors
  if (
    lower.includes('postgres') ||
    lower.includes('econnrefused') ||
    lower.includes('connection terminated') ||
    lower.includes('remaining connection slots') ||
    lower.includes('syntax error at or near') ||
    lower.includes('violates unique constraint') ||
    lower.includes('violates not-null constraint')
  ) {
    const isTransient =
      lower.includes('econnrefused') ||
      lower.includes('connection terminated') ||
      lower.includes('remaining connection slots') ||
      lower.includes('timeout');
    return {
      errorCode: 'DB_ERROR',
      category: 'db_error',
      isTransient,
      suggestedAction: 'Check Postgres/Neon database health, connection pool, and recent schema migrations.',
      message: msg,
    };
  }

  // Network timeouts
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('aborterror') ||
    lower.includes('fetch failed')
  ) {
    return {
      errorCode: 'NETWORK_TIMEOUT',
      category: defaultCategory,
      isTransient: true,
      suggestedAction: 'Transient network timeout; monitor if it persists across consecutive runs.',
      message: msg,
    };
  }

  // Missing fields / webhook data
  if (lower.includes('missing agent') || lower.includes('agent_name') || lower.includes('agent name')) {
    return {
      errorCode: 'MISSING_AGENT_NAME',
      category: 'webhook_payload',
      isTransient: false,
      suggestedAction: 'Check agent mapping in Runo/Exotel/Robylon/DoubleTick or portal user directory.',
      message: msg,
    };
  }

  return {
    errorCode: 'UNHANDLED_ERROR',
    category: defaultCategory,
    isTransient: false,
    suggestedAction: 'Review the error details in system_failure_logs for the listed entity IDs.',
    message: msg,
  };
}

export function getHealthSlackConfig(): { channel: string; token: string } {
  const channel =
    process.env.SYSTEM_HEALTH_SLACK_CHANNEL ||
    'C0CN29G31HV';
  const token =
    process.env.HEALTH_BOT_SLACK_TOKEN ||
    process.env.SYSTEM_HEALTH_SLACK_BOT_TOKEN ||
    process.env.SLACK_BOT_TOKEN ||
    process.env.COMPLIANCE_SLACK_BOT_TOKEN ||
    process.env.PCG_SOP_SLACK_BOT_TOKEN ||
    '';
  return { channel, token };
}

export function getPortalBaseUrl(): string {
  const raw =
    process.env.PORTAL_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    'https://ir-portal.wintwealth.com';
  return raw.replace(/\/+$/, '');
}

export function formatEntitySlackLink(
  entityType: string | null | undefined,
  entityId: string,
  source?: string,
): string {
  const base = getPortalBaseUrl();
  const t = (entityType || '').toLowerCase();
  const s = (source || '').toLowerCase();
  const cleanId = entityId.replace(/^runo-/, '').replace(/^call-/, '');

  let url = `${base}/quality?chatId=${encodeURIComponent(entityId)}`;
  if (t === 'pcg_call' || s.includes('runo') || s.includes('pcg-evaluations')) {
    url = `${base}/admin/pcg-calls?callId=${encodeURIComponent(cleanId)}`;
  } else if (t === 'pcg_chat' || s.includes('doubletick') || s.includes('pcg-chat')) {
    url = `${base}/admin/pcg-chats?chatId=${encodeURIComponent(entityId)}`;
  } else if (t === 'email' || s.includes('email')) {
    url = `${base}/quality?tab=email&messageId=${encodeURIComponent(entityId)}`;
  } else if (t === 'cron' || t === 'endpoint' || t === 'webhook' || t === 'slack_channel') {
    return entityId;
  }

  return `<${url}|${entityId}>`;
}

// In-memory throttle map (per warm serverless instance) to prevent Slack flooding
const lastSlackAlertByKey = new Map<string, number>();
const SLACK_THROTTLE_MS = 15 * 60 * 1000; // 15 minutes per source+errorCode

/**
 * Sends a Slack alert for urgent/real-time failures, throttled per (source + errorCode).
 * Never throws; logs SLACK_SEND_FAILED to DB if posting fails.
 */
export async function notifySlackThrottled(params: {
  source: string;
  errorCode: string;
  errorMessage: string;
  entityType?: string;
  entityId?: string;
  suggestedAction?: string;
  severity?: FailureSeverity;
}): Promise<boolean> {
  const throttleKey = `${params.source}:${params.errorCode}`;
  const now = Date.now();
  const prev = lastSlackAlertByKey.get(throttleKey) || 0;
  if (now - prev < SLACK_THROTTLE_MS) {
    return false;
  }
  lastSlackAlertByKey.set(throttleKey, now);

  const { channel, token } = getHealthSlackConfig();
  if (!token && !process.env.SLACK_WEBHOOK_URL && !process.env.COMPLIANCE_SLACK_WEBHOOK_URL) {
    return false;
  }

  const entityLine = params.entityId
    ? `\n• *Item:* ${formatEntitySlackLink(params.entityType, params.entityId, params.source)}`
    : '';
  const actionLine = params.suggestedAction
    ? `\n• *Next:* ${params.suggestedAction}`
    : '';

  const text =
    `*[${params.source}]* ${params.errorCode}` +
    entityLine +
    `\n• *Reason:* ${params.errorMessage.slice(0, 300)}` +
    actionLine;

  const res = await postSlackMessage(channel, text, token, undefined, {
    username: 'health-bot',
    unfurl_links: false,
    unfurl_media: false,
  });

  if (!res.ok) {
    // Log Slack failure itself without triggering Slack again
    await logFailure({
      source: 'slack',
      domain: 'system',
      category: 'slack_alert',
      severity: 'error',
      entityType: 'slack_channel',
      entityId: channel,
      errorCode: 'SLACK_SEND_FAILED',
      errorMessage: res.error || 'Unknown Slack postMessage failure',
      suggestedAction: 'Verify SLACK_BOT_TOKEN / SLACK_WEBHOOK_URL and bot membership in #system-health-report.',
      metadata: { originalSource: params.source, originalErrorCode: params.errorCode },
      skipSlack: true,
    });
    return false;
  }

  return true;
}

/**
 * Writes a failure entry to the central Postgres logbook (`system_failure_logs`).
 * Fail-safe: never throws back to callers.
 */
export async function logFailure(input: LogFailureInput): Promise<void> {
  const category = input.category || 'api_error';
  const errorCode = input.errorCode || 'UNHANDLED_ERROR';
  const severity = input.severity || 'error';
  const domain = input.domain || 'system';

  log.error(input.source, `${errorCode}: ${input.errorMessage}`, {
    domain,
    category,
    entityType: input.entityType,
    entityId: input.entityId,
    isTransient: input.isTransient ?? false,
  });

  let slackAlerted = false;
  if (!input.skipSlack && (input.notifySlack || severity === 'critical')) {
    slackAlerted = await notifySlackThrottled({
      source: input.source,
      errorCode,
      errorMessage: input.errorMessage,
      entityType: input.entityType,
      entityId: input.entityId,
      suggestedAction: input.suggestedAction,
      severity,
    }).catch(() => false);
  }

  try {
    await ensureSystemHealthTables();
    await query(
      `INSERT INTO system_failure_logs (
        source, domain, category, severity,
        entity_type, entity_id, error_code, error_message,
        is_transient, suggested_action, metadata, slack_alerted
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)`,
      [
        input.source,
        domain,
        category,
        severity,
        input.entityType || null,
        input.entityId || null,
        errorCode,
        input.errorMessage.slice(0, 2000),
        input.isTransient ?? false,
        input.suggestedAction || null,
        JSON.stringify(input.metadata || {}),
        slackAlerted,
      ],
    );
  } catch (dbErr: any) {
    // Never throw from logger; fallback to stderr + direct Slack if DB is down
    console.error('[system-health] Failed to write system_failure_logs:', dbErr?.message || dbErr);
    if (!input.skipSlack && !slackAlerted) {
      await notifySlackThrottled({
        source: input.source,
        errorCode: 'DB_LOGBOOK_UNREACHABLE',
        errorMessage: `Logbook write failed (${dbErr?.message || 'DB error'}) while logging ${errorCode}: ${input.errorMessage}`,
        severity: 'critical',
        suggestedAction: 'Check Postgres/Neon connectivity immediately.',
      }).catch(() => {});
    }
  }
}

const MAX_PERMANENT_RETRIES = 3;
const MAX_TRANSIENT_RETRIES = 8;

/**
 * Records a per-item processing failure in `system_item_retries` and `system_failure_logs`.
 * After 3 consecutive permanent failures (or 8 transient failures), marks the item as 'failed'
 * so batch jobs stop retrying it and move on.
 *
 * Returns `{ markedFailed, retryCount, classified }`.
 */
export async function recordItemFailure(params: {
  source: string;
  domain: FailureDomain;
  entityType: RetryEntityType;
  entityId: string;
  err: unknown;
  defaultCategory?: FailureCategory;
  metadata?: Record<string, unknown>;
}): Promise<{ markedFailed: boolean; retryCount: number; classified: ClassifiedError }> {
  const classified = classifyError(params.err, params.defaultCategory || 'ai_scoring');
  const maxRetries = classified.isTransient ? MAX_TRANSIENT_RETRIES : MAX_PERMANENT_RETRIES;

  let retryCount = 1;
  let markedFailed = false;

  try {
    await ensureSystemHealthTables();
    const rows = await query<{ retry_count: number; status: string }>(
      `INSERT INTO system_item_retries (
        entity_type, entity_id, retry_count, status, last_error_code, last_error_message, last_attempt_at
      ) VALUES ($1, $2, 1, 'retrying', $3, $4, NOW())
      ON CONFLICT (entity_type, entity_id) DO UPDATE SET
        retry_count = CASE
          WHEN system_item_retries.status = 'resolved' THEN 1
          ELSE system_item_retries.retry_count + 1
        END,
        status = CASE
          WHEN (CASE WHEN system_item_retries.status = 'resolved' THEN 1 ELSE system_item_retries.retry_count + 1 END) >= $5
            THEN 'failed'
          ELSE 'retrying'
        END,
        last_error_code = EXCLUDED.last_error_code,
        last_error_message = EXCLUDED.last_error_message,
        last_attempt_at = NOW(),
        marked_failed_at = CASE
          WHEN (CASE WHEN system_item_retries.status = 'resolved' THEN 1 ELSE system_item_retries.retry_count + 1 END) >= $5
            THEN NOW()
          ELSE system_item_retries.marked_failed_at
        END
      RETURNING retry_count, status`,
      [
        params.entityType,
        params.entityId,
        classified.errorCode,
        classified.message.slice(0, 1000),
        maxRetries,
      ],
    );

    if (rows[0]) {
      retryCount = rows[0].retry_count;
      markedFailed = rows[0].status === 'failed';
    }
  } catch (dbErr: any) {
    console.error('[system-health] recordItemFailure DB error:', dbErr?.message || dbErr);
  }

  await logFailure({
    source: params.source,
    domain: params.domain,
    category: classified.category,
    severity: markedFailed ? 'error' : 'warn',
    entityType: params.entityType,
    entityId: params.entityId,
    errorCode: classified.errorCode,
    errorMessage: classified.message,
    isTransient: classified.isTransient,
    suggestedAction: classified.suggestedAction,
    metadata: {
      ...(params.metadata || {}),
      retryCount,
      maxRetries,
      markedFailed,
    },
    notifySlack: classified.errorCode === 'GEMINI_RATE_LIMIT',
  });

  return { markedFailed, retryCount, classified };
}

/**
 * Marks a previously retried item as resolved when it succeeds.
 */
export async function recordItemSuccess(
  entityType: RetryEntityType,
  entityId: string,
): Promise<void> {
  try {
    await ensureSystemHealthTables();
    await query(
      `UPDATE system_item_retries
       SET status = 'resolved', last_attempt_at = NOW()
       WHERE entity_type = $1 AND entity_id = $2 AND status <> 'resolved'`,
      [entityType, entityId],
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Time-budget tracker for Vercel cron jobs (default 240s safe cutoff for 300s maxDuration).
 */
export function createTimeBudget(maxMs = 240_000) {
  const startedAt = Date.now();
  return {
    elapsedMs: () => Date.now() - startedAt,
    hasTimeRemaining: (bufferMs = 0) => Date.now() - startedAt < maxMs - bufferMs,
  };
}

/**
 * Wraps a Next.js App Router handler so unhandled exceptions and 5xx responses
 * are automatically logged to `system_failure_logs`.
 */
export function withApiErrorLogging<T extends unknown[]>(
  source: string,
  domain: FailureDomain,
  handler: (req: NextRequest, ...args: T) => Promise<NextResponse>,
): (req: NextRequest, ...args: T) => Promise<NextResponse> {
  return async (req: NextRequest, ...args: T): Promise<NextResponse> => {
    try {
      const res = await handler(req, ...args);
      if (res.status >= 500) {
        let detail = `HTTP ${res.status} on ${req.method} ${req.nextUrl.pathname}`;
        try {
          const cloned = res.clone();
          const body = await cloned.json();
          if (body?.error) detail = `${detail}: ${String(body.error)}`;
        } catch {
          // Ignore non-JSON body
        }
        await logFailure({
          source,
          domain,
          category: 'api_error',
          severity: 'error',
          entityType: 'endpoint',
          entityId: req.nextUrl.pathname,
          errorCode: `HTTP_${res.status}`,
          errorMessage: detail,
          suggestedAction: `Check server logs for ${req.nextUrl.pathname} (${req.method}).`,
        });
      }
      return res;
    } catch (err: any) {
      const classified = classifyError(err, 'api_error');
      await logFailure({
        source,
        domain,
        category: classified.category,
        severity: 'critical',
        entityType: 'endpoint',
        entityId: req.nextUrl.pathname,
        errorCode: classified.errorCode,
        errorMessage: classified.message,
        isTransient: classified.isTransient,
        suggestedAction: classified.suggestedAction,
        metadata: { method: req.method },
      });
      throw err;
    }
  };
}

