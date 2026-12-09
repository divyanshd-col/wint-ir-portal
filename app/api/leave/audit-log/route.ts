import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { auditFeed } from '@/lib/leave-audit';
import { requestsReady } from '@/lib/leave-requests';
import { isIsoDate } from '@/lib/ist';
import { asId } from '@/lib/roster';

/** The audit log, newest first. Filters: person (user id), action (its label), from (date), leaveId. Open to the Sr TL, the Manager and HR (admins). */
const GET_ = async (req: NextRequest) => {
  const { response } = await adminActor();
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  const sp = req.nextUrl.searchParams;
  const personRaw = sp.get('person') ?? ''; const person = personRaw === '' ? null : asId(personRaw);
  if (personRaw !== '' && person === null) return NextResponse.json({ error: 'Pick a person from the list.' }, { status: 400 });
  const from = sp.get('from') ?? ''; if (from !== '' && !isIsoDate(from)) return NextResponse.json({ error: 'Pick a date.' }, { status: 400 });
  const leaveId = (sp.get('leaveId') ?? '').trim(); if (leaveId !== '' && !/^[A-Za-z0-9-]{1,20}$/.test(leaveId)) return NextResponse.json({ error: 'A leave ID has letters, numbers and dashes only.' }, { status: 400 });
  const action = (sp.get('action') ?? '').trim().slice(0, 60);
  const limitRaw = Number(sp.get('limit') ?? 300); const limit = Number.isInteger(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 1000) : 300;
  return NextResponse.json(await auditFeed({ query }, { person, action, from, leaveId, limit }));
};
export const GET = withLeaveErrors(GET_);
