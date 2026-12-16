/**
 * GET /api/cron/system-health-report
 *
 * Runs nightly at 10:00 PM IST (16:30 UTC in vercel.json).
 * Reviews the entire day across CX, PCG, and Email:
 *  - Daily incoming vs. scored counts + items waiting > 4 hours
 *  - Silent webhook outage detection (0 events today on working days for active sources)
 *  - Grouped failures from `system_failure_logs` & permanently failed items (`system_item_retries`)
 *  - Plain-English "What to Do Next" suggestions
 * Posts one concise summary to #system-health-report on Slack.
 */

import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { postSlackMessage } from '@/lib/slack';
import {
  ensureSystemHealthTables,
  formatEntitySlackLink,
  getHealthSlackConfig,
  logFailure,
} from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true;
  const auth = req.headers.get('authorization') || '';
  if (auth === `Bearer ${cronSecret}`) return true;
  const { searchParams } = new URL(req.url);
  if (searchParams.get('secret') === cronSecret) return true;
  return false;
}

async function safeCount(sql: string, params: any[] = []): Promise<number> {
  try {
    const rows = await query<{ cnt: string | number }>(sql, params);
    return Number(rows[0]?.cnt ?? 0);
  } catch (err: any) {
    console.error('[system-health-report] safeCount query failed:', err?.message || err);
    return NaN; // shown as "unknown", never as zero
  }
}

/** The one-line result of the daily audit that ran at noon on yesterday's data. */
async function auditLine(): Promise<string> {
  try {
    const rows = await query<{ overall_status: string; broken: number; warnings: number }>(`
      SELECT overall_status,
        (SELECT COUNT(*) FROM jsonb_array_elements(checks) c WHERE c->>'status' = 'broken')::int AS broken,
        (SELECT COUNT(*) FROM jsonb_array_elements(checks) c WHERE c->>'status' = 'warning')::int AS warnings
      FROM daily_system_audit_logs
      WHERE audit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1
    `);
    const a = rows[0];
    return a
      ? `*Daily audit (yesterday):* *${a.overall_status}* (${a.broken} broken, ${a.warnings} warnings)`
      : '*Daily audit (yesterday):* *did not run*';
  } catch (err: any) {
    console.error('[system-health-report] audit status query failed:', err?.message || err);
    return '*Daily audit (yesterday):* *status unavailable*';
  }
}

interface ChannelStats {
  label: string;
  incoming: number;
  scored: number;
  waitingOver4h: number;
}

interface WebhookVolumeRow {
  source: string;
  todayCount: number;
  last7dCount: number;
}

interface GroupedFailure {
  error_code: string;
  source: string;
  suggested_action: string | null;
  cnt: number;
  sample_ids: string[];
  has_critical: boolean;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const dryRun = searchParams.get('dryRun') === '1' || searchParams.get('dryRun') === 'true';

  try {
    await ensureSystemHealthTables();

    // Current IST date & day-of-week (0 = Sun, 1 = Mon ... 6 = Sat)
    const istMeta = await query<{ ist_date: string; dow: number }>(`
      SELECT
        TO_CHAR((NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS ist_date,
        EXTRACT(DOW FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))::int AS dow
    `);
    const istDate = istMeta[0]?.ist_date || new Date().toISOString().slice(0, 10);
    const isSunday = istMeta[0]?.dow === 0;

    // 1. Daily Numbers across CX, PCG, and Email (IST today)
    const [
      cxCallsIn, cxCallsScored, cxCallsWaiting4h,
      cxChatsIn, cxChatsScored, cxChatsWaiting4h,
      cxEmailsIn, cxEmailsScored, cxEmailsWaiting4h,
      pcgCallsIn, pcgCallsScored, pcgCallsWaiting4h,
      pcgChatsIn, pcgChatsScored, pcgChatsWaiting4h,
      pcgEmailsIn, pcgEmailsScored, pcgEmailsWaiting4h,
    ] = await Promise.all([
      // CX Calls
      safeCount(`SELECT COUNT(*) AS cnt FROM call_recordings WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM call_evaluations WHERE (scored_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM call_recordings cr
        LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
        WHERE cr.status IN ('received','stored','linked','transcribed')
          AND ce.call_id IS NULL
          AND cr.created_at < NOW() - INTERVAL '4 hours'
          AND cr.created_at >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'cx_call' AND sir.entity_id = cr.id::text AND sir.status = 'failed')
      `),

      // CX Chats
      safeCount(`SELECT COUNT(*) AS cnt FROM conversations WHERE (COALESCE(closed_at, created_at) AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM iqs_scores WHERE (scored_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM conversations c
        LEFT JOIN iqs_scores s ON s.chat_id = c.id
        WHERE s.chat_id IS NULL
          AND c.closed_at IS NOT NULL
          AND c.closed_at < NOW() - INTERVAL '4 hours'
          AND c.closed_at >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'cx_chat' AND sir.entity_id = c.id::text AND sir.status = 'failed')
      `),

      // CX Emails
      safeCount(`SELECT COUNT(*) AS cnt FROM email_reply_evaluations WHERE (sent_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM email_reply_evaluations WHERE (sent_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AND evaluation_status IN ('Completed', 'Evaluated')`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM email_reply_evaluations e
        WHERE e.evaluation_status = 'Pending'
          AND e.sent_at < NOW() - INTERVAL '4 hours'
          AND e.sent_at >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'email' AND sir.entity_id = e.message_id AND sir.status = 'failed')
      `),

      // PCG Calls
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_call_recordings WHERE (COALESCE(start_time, created_at) AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_call_evaluations WHERE (scored_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM pcg_call_recordings r
        LEFT JOIN pcg_call_evaluations e ON r.call_id = e.call_id
        WHERE e.call_id IS NULL
          AND r.duration_seconds >= 15
          AND r.recording_url IS NOT NULL
          AND COALESCE(r.start_time, r.created_at) < NOW() - INTERVAL '4 hours'
          AND COALESCE(r.start_time, r.created_at) >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'pcg_call' AND sir.entity_id = r.call_id AND sir.status = 'failed')
      `),

      // PCG Chats
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_conversations WHERE (COALESCE(closed_at, last_message_at) AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_chat_evaluations WHERE (scored_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM pcg_conversations c
        WHERE (c.status = 'CLOSED' OR c.closed_at IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM pcg_chat_evaluations e WHERE e.conversation_id = c.id)
          AND COALESCE(c.closed_at, c.last_message_at) < NOW() - INTERVAL '4 hours'
          AND COALESCE(c.closed_at, c.last_message_at) >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'pcg_chat' AND sir.entity_id = c.id::text AND sir.status = 'failed')
      `),

      // PCG Emails
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_email_evaluations WHERE (sent_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
      safeCount(`SELECT COUNT(*) AS cnt FROM pcg_email_evaluations WHERE (sent_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AND evaluation_status IN ('Completed', 'Evaluated')`),
      safeCount(`
        SELECT COUNT(*) AS cnt FROM pcg_email_evaluations e
        WHERE e.evaluation_status = 'Pending'
          AND e.sent_at < NOW() - INTERVAL '4 hours'
          AND e.sent_at >= NOW() - INTERVAL '7 days'
          AND NOT EXISTS (SELECT 1 FROM system_item_retries sir WHERE sir.entity_type = 'email' AND sir.entity_id = e.message_id AND sir.status = 'failed')
      `),
    ]);

    const channels: ChannelStats[] = [
      { label: 'CX Calls', incoming: cxCallsIn, scored: cxCallsScored, waitingOver4h: cxCallsWaiting4h },
      { label: 'CX Chats', incoming: cxChatsIn, scored: cxChatsScored, waitingOver4h: cxChatsWaiting4h },
      { label: 'CX Emails', incoming: cxEmailsIn, scored: cxEmailsScored, waitingOver4h: cxEmailsWaiting4h },
      { label: 'PCG Calls (Runo)', incoming: pcgCallsIn, scored: pcgCallsScored, waitingOver4h: pcgCallsWaiting4h },
      { label: 'PCG Chats (DoubleTick)', incoming: pcgChatsIn, scored: pcgChatsScored, waitingOver4h: pcgChatsWaiting4h },
      { label: 'PCG Emails', incoming: pcgEmailsIn, scored: pcgEmailsScored, waitingOver4h: pcgEmailsWaiting4h },
    ];

    // 2. Silent Webhook Outage Check (0 received today for sources active in last 7 days)
    const webhookVolumes: WebhookVolumeRow[] = await Promise.all([
      (async () => ({
        source: 'Robylon Chat (CX)',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'chat' AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'chat' AND received_at >= NOW() - INTERVAL '7 days'`),
      }))(),
      (async () => ({
        source: 'Robylon Call (CX)',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'call' AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'call' AND received_at >= NOW() - INTERVAL '7 days'`),
      }))(),
      (async () => ({
        source: 'Robylon Email',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'email' AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM robylon_webhook_payloads WHERE source = 'email' AND received_at >= NOW() - INTERVAL '7 days'`),
      }))(),
      (async () => ({
        source: 'Runo Calls (PCG)',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM pcg_webhook_payloads WHERE source = 'runo' AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM pcg_webhook_payloads WHERE source = 'runo' AND received_at >= NOW() - INTERVAL '7 days'`),
      }))(),
      (async () => ({
        source: 'DoubleTick WhatsApp (PCG)',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM pcg_webhook_payloads WHERE source = 'doubletick' AND (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM pcg_webhook_payloads WHERE source = 'doubletick' AND received_at >= NOW() - INTERVAL '7 days'`),
      }))(),
      (async () => ({
        source: 'Exotel Sync (CX)',
        todayCount: await safeCount(`SELECT COUNT(*) AS cnt FROM exotel_call_recordings WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`),
        last7dCount: await safeCount(`SELECT COUNT(*) AS cnt FROM exotel_call_recordings WHERE created_at >= NOW() - INTERVAL '7 days'`),
      }))(),
    ]);

    const silentOutages = isSunday
      ? []
      : webhookVolumes.filter(w => w.todayCount === 0 && w.last7dCount > 0);

    // 3. Grouped Failures from `system_failure_logs` (last 24 hours)
    const groupedFailures = await query<GroupedFailure>(`
      SELECT
        error_code,
        source,
        MAX(suggested_action) AS suggested_action,
        COUNT(*)::int AS cnt,
        ARRAY_REMOVE(ARRAY_AGG(DISTINCT entity_id), NULL) AS sample_ids,
        BOOL_OR(severity = 'critical') AS has_critical
      FROM system_failure_logs
      WHERE created_at >= NOW() - INTERVAL '24 hours'
      GROUP BY error_code, source
      ORDER BY BOOL_OR(severity = 'critical') DESC, COUNT(*) DESC
      LIMIT 15
    `);

    // Permanently failed (3-strike) items in the last 24h
    const failedItems = await query<{ entity_type: string; entity_id: string; last_error_code: string }>(`
      SELECT entity_type, entity_id, last_error_code
      FROM system_item_retries
      WHERE status = 'failed'
        AND marked_failed_at >= NOW() - INTERVAL '24 hours'
      ORDER BY marked_failed_at DESC
      LIMIT 20
    `);

    // 4. Determine Overall Status
    const totalWaiting4h = channels.reduce((s, c) => s + c.waitingOver4h, 0);
    const totalFailureEvents = groupedFailures.reduce((s, f) => s + f.cnt, 0);
    const hasCritical = groupedFailures.some(f => f.has_critical);

    const countFailed =
      channels.some(c => [c.incoming, c.scored, c.waitingOver4h].some(Number.isNaN)) ||
      webhookVolumes.some(w => Number.isNaN(w.todayCount) || Number.isNaN(w.last7dCount));

    let statusLabel = 'All good';
    if (countFailed || hasCritical || silentOutages.length > 0 || failedItems.length > 0 || totalFailureEvents >= 5) {
      statusLabel = 'Needs attention';
    } else if (totalWaiting4h > 0 || totalFailureEvents > 0) {
      statusLabel = 'Minor delays';
    }

    // 5. Format Slack Message (no emojis, no backticks, clickable IDs)
    const lines: string[] = [];
    lines.push(`*Overall Status:* *${statusLabel}*${isSunday ? ' _(Sunday)_' : ''}`);
    lines.push(await auditLine());
    lines.push('');
    lines.push('*Daily Numbers (Today IST):*');
    for (const ch of channels) {
      const waitNote = ch.waitingOver4h > 0 ? ` — *${ch.waitingOver4h} waiting >4h*` : '';
      const n = (v: number) => (Number.isNaN(v) ? 'unknown' : v);
      lines.push(`• *${ch.label}:* ${n(ch.incoming)} in / ${n(ch.scored)} scored${waitNote}`);
    }

    if (silentOutages.length > 0) {
      lines.push('');
      lines.push('*Silent Outage Alerts (0 received today):*');
      for (const o of silentOutages) {
        lines.push(`• *${o.source}* received 0 events today (had ${o.last7dCount} in last 7d).`);
      }
    }

    if (groupedFailures.length > 0 || failedItems.length > 0) {
      lines.push('');
      lines.push('*What Broke & Why (Last 24h):*');
      for (const f of groupedFailures) {
        const ids = (f.sample_ids || [])
          .slice(0, 5)
          .map(id => formatEntitySlackLink(undefined, id, f.source));
        const extra = (f.sample_ids?.length || 0) > 5 ? ` (+${f.sample_ids.length - 5} more)` : '';
        const idText = ids.length ? ` | IDs: ${ids.join(', ')}${extra}` : '';
        lines.push(`• *${f.cnt}×* ${f.error_code} (${f.source})${idText}`);
      }
      if (failedItems.length > 0) {
        const list = failedItems
          .slice(0, 6)
          .map(i => `${i.entity_type}:${formatEntitySlackLink(i.entity_type, i.entity_id)}`)
          .join(', ');
        const more = failedItems.length > 6 ? ` (+${failedItems.length - 6} more)` : '';
        lines.push(`• *Marked Failed (3 strikes):* ${list}${more}`);
      }

      // What to Do Next (deduplicated plain-English actions)
      const actions = new Set<string>();
      for (const f of groupedFailures) {
        if (f.suggested_action) actions.add(f.suggested_action);
      }
      if (silentOutages.length > 0) {
        actions.add('Check webhook delivery / API credentials for the sources reporting 0 events today.');
      }
      if (actions.size > 0) {
        lines.push('');
        lines.push('*What to Do Next:*');
        for (const act of Array.from(actions).slice(0, 5)) {
          lines.push(`• ${act}`);
        }
      }
    } else if (totalWaiting4h > 0) {
      lines.push('');
      lines.push('*What to Do Next:*');
      lines.push('• Some items have been waiting >4 hours for scheduled overnight scoring; monitor if still pending after the morning cron.');
    }

    const messageText = lines.join('\n');

    let slackSent = false;
    let slackError: string | undefined;

    if (!dryRun) {
      const { channel, token } = getHealthSlackConfig();
      const res = await postSlackMessage(channel, messageText, token, undefined, {
        username: 'health-bot',
        unfurl_links: false,
        unfurl_media: false,
      });
      slackSent = res.ok;
      slackError = res.error;

      if (!res.ok) {
        await logFailure({
          source: 'cron:system-health-report',
          domain: 'system',
          category: 'slack_alert',
          severity: 'error',
          entityType: 'slack_channel',
          entityId: channel,
          errorCode: 'SLACK_SEND_FAILED',
          errorMessage: res.error || 'Failed to post nightly health report to Slack.',
          suggestedAction: 'Verify SLACK_BOT_TOKEN / SLACK_WEBHOOK_URL and #system-health-report access.',
          skipSlack: true,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      dryRun,
      istDate,
      status: statusLabel,
      slackSent,
      slackError,
      channels,
      silentOutages,
      groupedFailuresCount: groupedFailures.length,
      markedFailedCount: failedItems.length,
      preview: messageText,
    });
  } catch (err: any) {
    console.error('[cron/system-health-report] Error:', err);
    await logFailure({
      source: 'cron:system-health-report',
      domain: 'system',
      category: 'cron_job',
      severity: 'critical',
      entityType: 'cron',
      entityId: 'system-health-report',
      errorCode: 'HEALTH_REPORT_CRASHED',
      errorMessage: err?.message || String(err),
      suggestedAction: 'Check system-health-report cron logs and Postgres connectivity.',
      notifySlack: true,
    });
    return NextResponse.json({ ok: false, error: err?.message || 'Unknown error' }, { status: 500 });
  }
}

