import { NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { requireRule } from '@/lib/leave-permissions';
import { teamList } from '@/lib/leave-team';
import { requestsReady } from '@/lib/leave-requests';

/** People with balance, pending days, pattern, skills, TL and next leave. A TL sees their own team, admins everyone on leave rules. */
const GET_ = async () => {
  const { actor, response } = await leaveActor(['leave:approve:access', 'leave:use:access']);
  if (response) return response;
  if (actor.role !== 'admin' && actor.role !== 'tl') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await requireRule(actor.role, actor.role === 'admin' ? 'see_everyone' : 'see_team'); // Permissions: a TL sees their team, an admin everyone
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  return NextResponse.json(await teamList({ query }, { userId: actor.userId, role: actor.role }));
};
export const GET = withLeaveErrors(GET_);
