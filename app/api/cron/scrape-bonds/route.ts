/**
 * GET /api/cron/scrape-bonds
 *
 * Runs at 9:00 AM and 6:00 PM IST (03:30 and 12:30 UTC in vercel.json). Fetches competitor bond listings from
 * Stable Money, Groww and Grip and stores a snapshot for the Bond Tracker page (/bonds).
 */
import { NextRequest, NextResponse } from 'next/server';
import { runBondScrape } from '@/lib/bonds/run';
import { logFailure } from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function isAuthorized(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return true;
  const auth = req.headers.get('authorization') || '';
  if (auth === `Bearer ${cronSecret}`) return true;
  const { searchParams } = new URL(req.url);
  return searchParams.get('secret') === cronSecret;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const summary = await runBondScrape('cron');
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    await logFailure({
      source: 'bond-scraper',
      domain: 'system',
      category: 'cron_job',
      severity: 'error',
      errorCode: 'BOND_SCRAPE_RUN_FAILED',
      errorMessage: (err as Error).message,
      suggestedAction: 'Check the database connection; the tracker keeps showing the last good data.',
    });
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
