import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { changePermission, permissionsView } from '@/lib/leave-permissions-admin';
import { requestsReady } from '@/lib/leave-requests';

/** Every permission with its cells for Agent, TL, Quality and Admin, and the change log. HR, the Sr TL and the Manager (admins). */
const GET_ = async () => {
  const { response } = await adminActor('permissions');
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  return NextResponse.json(await permissionsView({ query }));
};
export const GET = withLeaveErrors(GET_);

/** Switch one cell. Body: { rule, role, on, from, reason }. `from` is what the screen showed: if it changed meanwhile, nothing is saved. */
const PUT_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('permissions');
  if (response) return response;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const out = await withTransaction(tx => changePermission(tx, { userId: actor.userId }, b));
  return NextResponse.json({ ok: true, ...out });
};
export const PUT = withLeaveErrors(PUT_);
