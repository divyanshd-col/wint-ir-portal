import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { addHoliday, deleteHoliday, previewHoliday } from '@/lib/leave-controls';

/** What adding or deleting this holiday does to balances: ?day=YYYY-MM-DD */
const GET_ = async (req: NextRequest) => {
  const { response } = await adminActor();
  if (response) return response;
  const day = req.nextUrl.searchParams.get('day') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) return NextResponse.json({ error: 'Pick a date.' }, { status: 400 });
  return NextResponse.json(await previewHoliday({ query }, day));
};
export const GET = withLeaveErrors(GET_);

/** Body: { day, name, reason }. A date that has passed is credited now to everyone rostered that day. */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('controls');
  if (response) return response;
  const b = await req.json().catch(() => ({}));
  return NextResponse.json({ ok: true, ...(await withTransaction(tx => addHoliday(tx, { userId: actor.userId }, b))) });
};
export const POST = withLeaveErrors(POST_);

/** Body: { day, reason }. Credits that already ran are taken back, even below the negative limit. */
const DELETE_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('controls');
  if (response) return response;
  const b = await req.json().catch(() => ({}));
  return NextResponse.json({ ok: true, ...(await withTransaction(tx => deleteHoliday(tx, { userId: actor.userId }, b))) });
};
export const DELETE = withLeaveErrors(DELETE_);
