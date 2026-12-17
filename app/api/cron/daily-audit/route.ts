/**
 * GET /api/cron/daily-audit
 *
 * Runs at 12:00 IST (06:30 UTC in vercel.json) on the previous IST day, after the morning
 * scoring batches. Saves one row per day to `daily_system_audit_logs`.
 * ?date=YYYY-MM-DD re-runs a day; ?dryRun=1 returns the result without saving it.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { addDays, isIsoDate, todayIST } from '@/lib/ist';
import { runDailyAudit } from '@/lib/system-health/audit';
import { logFailure } from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const { searchParams } = new URL(req.url);
  if (cronSecret && req.headers.get('authorization') !== `Bearer ${cronSecret}` && searchParams.get('secret') !== cronSecret) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const date = searchParams.get('date') || addDays(todayIST(), -1);
  if (!isIsoDate(date)) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
  const dryRun = ['1', 'true'].includes(searchParams.get('dryRun') || '');

  try {
    const result = await runDailyAudit(date);
    if (!dryRun) {
      await query(
        `INSERT INTO daily_system_audit_logs (audit_date, overall_status, checks)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (audit_date) DO UPDATE SET
           overall_status = EXCLUDED.overall_status, checks = EXCLUDED.checks, updated_at = NOW()`,
        [result.day, result.status, JSON.stringify(result.checks)],
      );
    }
    return NextResponse.json({ ok: true, dryRun, ...result });
  } catch (err: any) {
    await logFailure({
      source: 'cron:daily-audit',
      category: 'cron_job',
      severity: 'critical',
      entityType: 'cron',
      entityId: 'daily-audit',
      errorCode: 'DAILY_AUDIT_FAILED',
      errorMessage: err?.message || String(err),
      suggestedAction: 'Check migration 050 is applied and Postgres is reachable, then re-run with ?date=.',
    });
    return NextResponse.json({ ok: false, error: err?.message || 'Unknown error' }, { status: 500 });
  }
}
