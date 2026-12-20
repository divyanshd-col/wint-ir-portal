import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { addPerson, applyDue, peopleList } from '@/lib/leave-people';
import { loadPerms } from '@/lib/leave-permissions';
import { permOf } from '@/lib/leave-permissions-rules';
import { requestsReady } from '@/lib/leave-requests';
import { createSignupToken } from '@/lib/users';
import { mailerConfigured, sendInviteEmail } from '@/lib/mailer';

/** Everyone on the CX side with their role, TL, joining date, last days and login, plus what the dialogs need. Admins only. */
const GET_ = async () => {
  const { actor, response } = await adminActor('role_change', 'people_manage');
  if (response) return response;
  if (!(await requestsReady({ query }))) return NextResponse.json({ error: 'Leave tables are missing. Run migrations 038 and 039 on this database.' }, { status: 503 });
  await applyDue({ query }); // a last day that has passed stops the login, a promotion whose date has come starts
  const perms = await loadPerms({ query });
  return NextResponse.json({ me: actor.userId, mailer: mailerConfigured(), can: { roleChange: permOf(perms, 'admin', 'role_change'), peopleManage: permOf(perms, 'admin', 'people_manage') }, ...(await peopleList({ query }, actor.userId)) });
};
export const GET = withLeaveErrors(GET_);

/** Add a person (or a rehire): a record, the TL and roster pattern, the first credit, then the invite email. Body: { name, email, role, level, tlId, patternId, joinedOn, reason } */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await adminActor('people_manage');
  if (response) return response;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const out = await withTransaction(tx => addPerson(tx, { userId: actor.userId, name: actor.name, email: actor.email }, b));
  // the invite goes after the record is saved: if the email fails, the person stays invited and an admin can resend
  let emailed = false;
  if (mailerConfigured()) {
    try {
      const { token, expiresAt } = await createSignupToken(out.userId, out.email);
      emailed = await sendInviteEmail({ to: out.email, name: out.name, token, expiresAt });
    } catch (e) { console.error('[people] invite email failed:', (e as Error)?.message); }
  }
  return NextResponse.json({ ok: true, ...out, emailed });
};
export const POST = withLeaveErrors(POST_);
