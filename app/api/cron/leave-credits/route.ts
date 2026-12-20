import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { runDaily } from '@/lib/leave-credits';
import { requestsReady } from '@/lib/leave-requests';
import { applyDue } from '@/lib/leave-people';
import { freezeDue } from '@/lib/leave-payroll';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Credits, by step: ?step=credit (12:00 am IST: holiday credit for yesterday's holiday, then the monthly credit on the 1st, then LOP conversion),
 * ?step=convert (12:05 am IST: converts LOP for anyone whose balance came in without it), ?step=check (9:00 am IST: did everyone get their credit?
 * Fills gaps, alerts HR, the Sr TL and the Manager if not). Each is safe to run again: a credit is one line per person per month or holiday.
 * Fails closed: needs `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const step = req.nextUrl.searchParams.get('step');
  if (step !== 'credit' && step !== 'convert' && step !== 'check') return NextResponse.json({ error: 'step must be credit, convert or check' }, { status: 400 });
  if (!(await requestsReady({ query }))) return NextResponse.json({ ok: true, skipped: 'leave tables not ready' });
  try {
    // 12:00 am IST: a last day that has passed stops the login, a promotion whose date has come starts, then the credits
    const people = step === 'credit' ? await applyDue({ query }) : undefined;
    // right after the 24th's lock, the payroll month is frozen so its file never changes
    const payroll = step === 'credit' ? await freezeDue({ query }) : undefined;
    return NextResponse.json({ ok: true, step, ...(people ? { people } : {}), ...(payroll ? { payroll } : {}), ...(await runDaily({ query }, step)) });
  }
  catch (e) { console.error('[leave-credits]', step, (e as Error)?.message); return NextResponse.json({ ok: false, step, error: 'The credit run failed. Check the logs; run it again from Credit status.' }, { status: 500 }); }
}
