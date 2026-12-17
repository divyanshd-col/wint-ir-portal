import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { loadControls, saveControls, NUMBER_SETTINGS } from '@/lib/leave-controls';
import { requestsReady } from '@/lib/leave-requests';

/** Every setting, the holiday list, the routing, the daily limits and the change log. Admins only. */
const GET_ = async () => {
  const { response } = await adminActor();
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  return NextResponse.json({ ...(await loadControls({ query })), numbers: NUMBER_SETTINGS });
};
export const GET = withLeaveErrors(GET_);

/** Body: { settings?, routing?, limits?, base?, reason }. Needs a reason. All or nothing. */
const PUT_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('controls'); // changing Controls (viewing them is open to every admin)
  if (response) return response;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const out = await withTransaction(tx => saveControls(tx, { userId: actor.userId }, b));
  return NextResponse.json({ ok: true, ...out });
};
export const PUT = withLeaveErrors(PUT_);
