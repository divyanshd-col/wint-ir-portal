import { NextRequest, NextResponse } from 'next/server';
import { syncExotelCalls } from '@/lib/exotel/sync';
import { logFailure } from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get('authorization') || '';
    const { searchParams } = new URL(req.url);
    if (auth !== `Bearer ${cronSecret}` && searchParams.get('secret') !== cronSecret) {
      return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
    }
  }

  try {
    // ?since=2026-11-13&until=2026-11-16 re-reads history (backfill after an outage or a sync
    // bug). Without `until` it covers 30 days, the most Exotel allows in one request.
    const params = new URL(req.url).searchParams;
    const since = params.get('since') || undefined;
    const until = params.get('until') || undefined;
    if ([since, until].some(d => d && Number.isNaN(Date.parse(d)))) {
      return NextResponse.json({ success: false, error: 'since and until must be dates' }, { status: 400 });
    }
    const result = await syncExotelCalls({ startDateOverride: since, endDateOverride: until });
    if (!result.success) {
      await logFailure({
        source: 'cron:sync-exotel-calls',
        domain: 'cx',
        category: 'cron_job',
        severity: 'error',
        entityType: 'cron',
        entityId: 'sync-exotel-calls',
        errorCode: 'EXOTEL_SYNC_FAILED',
        errorMessage: JSON.stringify(result).slice(0, 500),
        suggestedAction: 'Check Exotel API credentials and sync-exotel-calls cron logs.',
        notifySlack: true,
      });
    }
    return NextResponse.json(result, { status: result.success ? 200 : 500 });
  } catch (err: any) {
    await logFailure({
      source: 'cron:sync-exotel-calls',
      domain: 'cx',
      category: 'cron_job',
      severity: 'critical',
      entityType: 'cron',
      entityId: 'sync-exotel-calls',
      errorCode: 'EXOTEL_SYNC_CRASHED',
      errorMessage: err?.message || String(err),
      suggestedAction: 'Check Exotel API connectivity and Postgres health.',
      notifySlack: true,
    });
    return NextResponse.json(
      { success: false, error: err.message || 'Unknown sync error' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}

