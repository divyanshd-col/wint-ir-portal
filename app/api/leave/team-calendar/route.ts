import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { requireRule } from '@/lib/leave-permissions';
import { teamCalendar } from '@/lib/leave-team';
import { requestsReady } from '@/lib/leave-requests';
import { isIsoDate } from '@/lib/ist';

/** Month or week for the team calendar: ?from=&to= (up to 45 days), &cells=1 for who is off in each half (the week view). A TL sees their own team, admins everyone; counts are always for the whole CX team. */
const GET_ = async (req: NextRequest) => {
  const { actor, response } = await leaveActor(['leave:approve:access', 'leave:use:access']);
  if (response) return response;
  if (actor.role !== 'admin' && actor.role !== 'tl') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await requireRule(actor.role, actor.role === 'admin' ? 'see_everyone' : 'see_team'); // Permissions: a TL sees their team, an admin everyone
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  const from = req.nextUrl.searchParams.get('from') ?? '', to = req.nextUrl.searchParams.get('to') ?? '';
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) return NextResponse.json({ error: 'Pick a start and an end date.' }, { status: 400 });
  return NextResponse.json(await teamCalendar({ query }, { userId: actor.userId, role: actor.role }, from, to, req.nextUrl.searchParams.get('cells') === '1'));
};
export const GET = withLeaveErrors(GET_);
