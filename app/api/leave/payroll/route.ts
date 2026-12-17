import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { fileName, monthDetail, payrollMonths, pullMonth } from '@/lib/leave-payroll';
import { requestsReady } from '@/lib/leave-requests';

const KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The payroll months, and one of them in detail (`?month=2026-11`, the current one by default). Admins only. */
const GET_ = async (req: NextRequest) => {
  const { response } = await adminActor('payroll');
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  const month = req.nextUrl.searchParams.get('month');
  if (month !== null && !KEY.test(month)) return NextResponse.json({ error: 'Pick a payroll month.' }, { status: 400 });
  const list = await payrollMonths({ query });
  return NextResponse.json({ ...list, detail: await monthDetail({ query }, month ?? list.current) });
};
export const GET = withLeaveErrors(GET_);

/** Body: { month: '2026-11' }. Returns the .xlsx (a month that has locked comes from its frozen copy) and writes the pull down. */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('payroll');
  if (response) return response;
  const b = await req.json().catch(() => null);
  const month = b && typeof b === 'object' && !Array.isArray(b) ? (b as { month?: unknown }).month : null;
  if (typeof month !== 'string' || !KEY.test(month)) return NextResponse.json({ error: 'Pick a payroll month.' }, { status: 400 });
  const out = await pullMonth({ userId: actor.userId, name: actor.name }, month);
  return new NextResponse(new Uint8Array(out.file), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName(month)}"`,
      'Cache-Control': 'no-store',
      'X-Pulled-At': out.pulledAt, 'X-File-Name': out.name, 'X-People': String(out.people), 'X-Reversals': String(out.reversals), 'X-After-Lock': String(out.afterLock),
      'Access-Control-Expose-Headers': 'Content-Disposition, X-Pulled-At, X-File-Name, X-People, X-Reversals, X-After-Lock',
    },
  });
};
export const POST = withLeaveErrors(POST_);
