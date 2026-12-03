const ROUTE = 'cron/process-calls';
import { log, withLogging } from '@/lib/log';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { ensureRetryColumns, recordCallPipelineFailure } from '@/lib/robylon/db';
import { runCallPipeline } from '@/lib/scoring/call-pipeline';
import {
  ensureSystemHealthTables,
  recordItemFailure,
  recordItemSuccess,
  createTimeBudget,
} from '@/lib/system-health/logger';

export const maxDuration = 300;

async function _GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get('authorization') || '';
    const { searchParams } = new URL(req.url);
    if (auth !== `Bearer ${cronSecret}` && searchParams.get('secret') !== cronSecret) {
      return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
    }
  }

  const budget = createTimeBudget(240_000);
  await ensureSystemHealthTables().catch(() => {});
  await ensureRetryColumns();

  // 1. Fetch unprocessed calls from the last 7 days with < 3 failed retries
  //    and not permanently marked failed in system_item_retries.
  const pendingCalls = await query(`
    SELECT cr.id, cr.status
    FROM call_recordings cr
    LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
    WHERE cr.status IN ('received', 'stored', 'linked', 'transcribed')
      AND (ce.call_id IS NULL OR cr.status IN ('received', 'stored'))
      AND cr.called_at >= NOW() - INTERVAL '7 days'
      AND COALESCE(cr.retry_count, 0) < 3
      AND NOT EXISTS (
        SELECT 1 FROM system_item_retries sir
        WHERE sir.entity_type = 'cx_call' AND sir.entity_id = cr.id::text AND sir.status = 'failed'
      )
    ORDER BY cr.called_at DESC
    LIMIT 10
  `);

  log.info(ROUTE, `[cron] Found ${pendingCalls.length} calls pending evaluation processing`);

  const results: any[] = [];
  for (const call of pendingCalls) {
    if (!budget.hasTimeRemaining(15_000)) {
      log.info(ROUTE, `[cron] Time budget reached (${budget.elapsedMs()}ms); pausing cleanly.`);
      break;
    }
    try {
      const res = await runCallPipeline(call.id);
      await recordItemSuccess('cx_call', String(call.id));
      results.push({ callId: call.id, success: true, verdict: res.verdict, iqs: res.iqs });
    } catch (err: any) {
      log.error(ROUTE, `[cron] Error processing call ${call.id}: ${err.message}`);
      const rec = await recordItemFailure({
        source: 'cron:process-calls',
        domain: 'cx',
        entityType: 'cx_call',
        entityId: String(call.id),
        err,
      });
      await recordCallPipelineFailure(call.id, err.message).catch(() => {});
      results.push({ callId: call.id, success: false, error: err.message, markedFailed: rec.markedFailed });

      // Mark status as failed_pipeline only once 3-strike limit is hit
      if (rec.markedFailed) {
        await query(
          `UPDATE call_recordings SET status = 'failed_pipeline', updated_at = NOW() WHERE id = $1`,
          [call.id]
        ).catch(() => {});
      }
    }
  }

  const successCount = results.filter(r => r.success).length;
  log.info(ROUTE, `[cron] process-calls: successfully processed ${successCount}/${pendingCalls.length} calls`);

  return NextResponse.json({
    ok: true,
    processedCount: pendingCalls.length,
    successCount,
    results
  });
}

export const GET = withLogging(ROUTE, _GET);
export const POST = withLogging(ROUTE, _GET);
