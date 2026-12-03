/**
 * GET  /api/bonds                         → tracker data (latest snapshot per platform, changes since the run before)
 * GET  /api/bonds?isin=INE…               → that ISIN's history on every platform
 * GET  /api/bonds?platform=grip&id=3044   → history of a bond with no ISIN
 * POST /api/bonds                         → "Run now" (admins only; refused within 10 minutes of the last run)
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireSkillCheck } from '@/lib/api-guard';
import { getHistory, getTrackerData, lastRunStartedAt, ensureBondTables } from '@/lib/bonds/store';
import { runBondScrape } from '@/lib/bonds/run';
import { PLATFORMS, type Platform } from '@/lib/bonds/types';
import { ISIN_RE } from '@/lib/bonds/next-data';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const MANUAL_GAP_MS = 10 * 60 * 1000;

export async function GET(req: NextRequest) {
  const { response } = await requireSkillCheck('bonds:view:access');
  if (response) return response;
  const sp = req.nextUrl.searchParams;
  try {
    const isin = sp.get('isin')?.toUpperCase();
    if (isin) {
      if (!ISIN_RE.test(isin)) return NextResponse.json({ error: 'Invalid ISIN' }, { status: 400 });
      return NextResponse.json({ history: await getHistory({ isin }) });
    }
    const platform = sp.get('platform') as Platform | null;
    const id = sp.get('id');
    if (platform || id) {
      if (!platform || !PLATFORMS.includes(platform) || !id) return NextResponse.json({ error: 'platform and id are both required' }, { status: 400 });
      return NextResponse.json({ history: await getHistory({ platform, platformBondId: id }) });
    }
    return NextResponse.json(await getTrackerData());
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST() {
  const { session, response } = await requireSkillCheck('bonds:view:access');
  if (response) return response;
  const user = session?.user as { role?: string; isAdmin?: boolean } | undefined;
  if (!(user?.isAdmin || user?.role === 'admin')) return NextResponse.json({ error: 'Only admins can start a run' }, { status: 403 });
  try {
    await ensureBondTables();
    const last = await lastRunStartedAt();
    if (last && Date.now() - last.getTime() < MANUAL_GAP_MS) {
      const mins = Math.ceil((MANUAL_GAP_MS - (Date.now() - last.getTime())) / 60_000);
      return NextResponse.json({ error: `A run started less than 10 minutes ago. Try again in ${mins} min.` }, { status: 429 });
    }
    const summary = await runBondScrape('manual');
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
