import { NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { leaveActor, withLeaveErrors } from '@/lib/leave-api';
import { retryCredits } from '@/lib/leave-credits';
import { audit } from '@/lib/roster-server';
import { requireRule } from '@/lib/leave-permissions';

/** Retry: add any missing credits (nobody is credited twice), turn LOP into leave where balance allows, then check again. Admins only. */
const POST_ = async () => {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return response;
  if (actor.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await requireRule(actor.role, 'credit_alerts');
  const out = await retryCredits({ query }, actor.userId);
  await audit(actor.userId, 'credit_retry', null, { due: out.due, done: out.done, status: out.status });
  return NextResponse.json({ ok: out.status === 'ok', check: out });
};
export const POST = withLeaveErrors(POST_);
