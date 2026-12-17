import { NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { creditStatus } from '@/lib/leave-credits';
import { requestsReady } from '@/lib/leave-requests';
import { requireRule } from '@/lib/leave-permissions';

/** The last monthly, holiday and conversion runs, the 9 am check, and who has their credit. HR, the Sr TL and the Manager (admins). */
const GET_ = async () => {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return response;
  if (actor.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await requireRule(actor.role, 'credit_alerts');
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  return NextResponse.json(await creditStatus({ query }));
};
export const GET = withLeaveErrors(GET_);
