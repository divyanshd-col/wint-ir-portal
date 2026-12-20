import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { afterAdjustment, payrollRange, peopleWithBalances, recentEntries, saveAdjustment } from '@/lib/leave-adjust';
import { payrollMonthOf } from '@/lib/leave-credits';
import { loadPerms, requireRule } from '@/lib/leave-permissions';
import { permOf } from '@/lib/leave-permissions-rules';
import { requestsReady } from '@/lib/leave-requests';
import { toIstDate } from '@/lib/ist';

/** Everyone with their balance, the people whose login has stopped, and the recent entries. Admins only. */
const GET_ = async () => {
  const { actor, response } = await adminActor('adjust', 'cash_out');
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  const today = toIstDate(new Date()); const pm = payrollMonthOf(today);
  const neg = Number((await query<{ value: string }>(`SELECT value FROM leave_settings WHERE key = 'negative_limit'`))[0]?.value ?? -2);
  const perms = await loadPerms({ query });
  return NextResponse.json({ me: actor.userId, can: { adjust: permOf(perms, 'admin', 'adjust'), cashOut: permOf(perms, 'admin', 'cash_out') }, today, payrollMonth: pm, payrollRange: payrollRange(pm), negativeLimit: neg, people: await peopleWithBalances({ query }), recent: await recentEntries({ query }) });
};
export const GET = withLeaveErrors(GET_);

/** Body: { kind: 'adjustment'|'cash-out'|'fnf', userId, amount, reason, requestId }. One ledger line; a double click saves once (requestId). */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('adjust', 'cash_out');
  if (response) return response;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  await requireRule('admin', b.kind === 'adjustment' ? 'adjust' : 'cash_out'); // an adjustment is one switch, a cash-out and a Paid in FnF payout the other
  const out = await withTransaction(tx => saveAdjustment(tx, { userId: actor.userId, name: actor.name }, b));
  if (!out.duplicate && typeof b.userId === 'number') await afterAdjustment(b.userId, out.amount);
  return NextResponse.json({ ok: true, ...out, payrollRange: payrollRange(out.payrollMonth) });
};
export const POST = withLeaveErrors(POST_);
