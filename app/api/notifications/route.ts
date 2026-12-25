import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { requestsReady, sweepDue } from '@/lib/leave-requests';
import { listNotifications } from '@/lib/leave-views';

let ready = false; // the tables do not go away once they are there
/** The bell. Anyone who uses or approves leave. */
const GET_ = async (req: NextRequest) => {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return response;
  ready ||= await requestsReady({ query });
  if (!ready) return NextResponse.json({ items: [], unread: 0 });
  await sweepDue(withTransaction, { query });
  const n = Number(req.nextUrl.searchParams.get('limit') ?? 50);
  return NextResponse.json(await listNotifications({ query }, actor.userId, Number.isInteger(n) && n >= 1 ? Math.min(n, 200) : 50)); // the bell shows 50, the full page up to 200
};
export const GET = withLeaveErrors(GET_);

/** Body: { action: 'read_all' } */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return response;
  const b = await req.json().catch(() => ({}));
  if (b.action === 'read_all') await query(`UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`, [actor.userId]);
  return NextResponse.json({ ok: true });
};
export const POST = withLeaveErrors(POST_);
