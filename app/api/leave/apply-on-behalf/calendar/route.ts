import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { withLeaveErrors } from '@/lib/leave-api';
import { behalfActor } from '@/lib/leave-admin';
import { checkBehalfTarget, requestsReady } from '@/lib/leave-requests';
import { calendarFor } from '@/lib/leave-views';

/** One month of the apply calendar for the person being applied for: ?userId=&month=YYYY-MM */
const GET_ = async (req: NextRequest) => {
  const { actor, response } = await behalfActor();
  if (response) return response;
  const month = req.nextUrl.searchParams.get('month') ?? '';
  const userId = Number(req.nextUrl.searchParams.get('userId'));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: 'Pick a month, like 2026-12.' }, { status: 400 });
  if (!Number.isInteger(userId) || userId <= 0) return NextResponse.json({ error: 'Pick a person.' }, { status: 400 });
  if (!(await requestsReady({ query }))) return NextResponse.json({ month, days: [] });
  await checkBehalfTarget({ query }, { userId: actor.userId, role: actor.role }, userId);
  return NextResponse.json(await calendarFor({ query }, userId, month));
};
export const GET = withLeaveErrors(GET_);
