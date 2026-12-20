import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { requireRule } from '@/lib/leave-permissions';
import { personDetail } from '@/lib/leave-team';
import { asId } from '@/lib/roster';

/** One person: balances, pattern, skills, their requests of the last three months and a two-week roster strip. Their TL, or an admin. */
const GET_ = async (_req: NextRequest, ctx: { params: Promise<{ userId: string }> }) => {
  const { actor, response } = await leaveActor(['leave:approve:access', 'leave:use:access']);
  if (response) return response;
  if (actor.role !== 'admin' && actor.role !== 'tl') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await requireRule(actor.role, actor.role === 'admin' ? 'see_everyone' : 'see_team'); // Permissions: a TL sees their team, an admin everyone
  const id = asId((await ctx.params).userId);
  if (id === null) return NextResponse.json({ error: 'Person not found.' }, { status: 404 });
  return NextResponse.json(await personDetail({ query }, { userId: actor.userId, role: actor.role }, id));
};
export const GET = withLeaveErrors(GET_);
