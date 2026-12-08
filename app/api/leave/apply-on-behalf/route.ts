import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { applyInputFrom, withLeaveErrors } from '@/lib/leave-api';
import { behalfActor } from '@/lib/leave-admin';
import { createOnBehalf, requestsReady, sweepDue } from '@/lib/leave-requests';
import { teamList } from '@/lib/leave-team';
import { toIstDate } from '@/lib/ist';

/** The people the caller can apply for (a TL's agents, or everyone for an admin), never themselves. */
const GET_ = async () => {
  const { actor, response } = await behalfActor();
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  const t = await teamList({ query }, { userId: actor.userId, role: actor.role });
  const people = t.people.filter(p => p.userId !== actor.userId && (actor.role === 'admin' || p.role === 'agent'));
  const patterns = await query<{ id: number; label: string; off_weekdays: number[] }>(`SELECT id, label, off_weekdays FROM roster_patterns ORDER BY id`);
  return NextResponse.json({ today: toIstDate(new Date()), role: actor.role, people, patterns });
};

/** Body: { userId, start, startHalf, end, endHalf, reason } */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await behalfActor();
  if (response) return response;
  const b = await req.json().catch(() => ({}));
  const userId = Number(b.userId);
  if (!Number.isInteger(userId) || userId <= 0) return NextResponse.json({ error: 'Pick a person.' }, { status: 400 });
  await sweepDue(withTransaction, { query });
  const r = await withTransaction(tx => createOnBehalf(tx, { userId: actor.userId, role: actor.role }, userId, applyInputFrom(b), typeof b.reason === 'string' ? b.reason : ''));
  return NextResponse.json(r);
};
export const GET = withLeaveErrors(GET_);
export const POST = withLeaveErrors(POST_);
