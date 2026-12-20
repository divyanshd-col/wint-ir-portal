import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/cx/db';
import { adminActor } from '@/lib/leave-admin';
import { withLeaveErrors } from '@/lib/leave-api';
import { HttpError } from '@/lib/roster-server';
import { cancelRoleChange, changeRole, changeTl, inviteTarget, previewLastDays, saveLastDays, setLogin } from '@/lib/leave-people';
import { validateLastDays } from '@/lib/leave-people-rules';
import { toIstDate } from '@/lib/ist';
import { requireRule } from '@/lib/leave-permissions';
import { createSignupToken } from '@/lib/users';
import { mailerConfigured, sendInviteEmail } from '@/lib/mailer';

const idOf = async (ctx: { params: Promise<{ id: string }> }) => { const n = Number((await ctx.params).id); return Number.isSafeInteger(n) && n > 0 ? n : null; };

/** What last days would cancel for this person, for the team last day in ?team=YYYY-MM-DD. */
const GET_ = async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { actor, response } = await adminActor('people_manage');
  if (response) return response;
  const id = await idOf(ctx);
  if (id === null || id === actor.userId) return NextResponse.json({ error: 'Person not found.' }, { status: 404 });
  const team = req.nextUrl.searchParams.get('team') ?? '';
  const bad = validateLastDays(team, team, toIstDate(new Date()));
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  return NextResponse.json(await previewLastDays({ query }, id, team));
};
export const GET = withLeaveErrors(GET_);

/**
 * One change on one person. Body: { action, reason, ... }:
 *   role { to, on } · cancel-role · tl { tlId } · last-days { team, org } · login { on } · resend
 */
const PATCH_ = async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { actor, response } = await adminActor('role_change', 'people_manage');
  if (response) return response;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  // Permissions: roles and reporting lines are one switch; last days, logins and invites are the other
  await requireRule('admin', b.action === 'role' || b.action === 'cancel-role' || b.action === 'tl' ? 'role_change' : 'people_manage');
  const id = await idOf(ctx);
  if (id === null) throw new HttpError(404, 'Person not found.');
  const me = { userId: actor.userId, name: actor.name, email: actor.email };
  switch (b.action) {
    case 'role': return NextResponse.json({ ok: true, ...(await withTransaction(tx => changeRole(tx, me, id, b))) });
    case 'cancel-role': return NextResponse.json({ ok: true, ...(await withTransaction(tx => cancelRoleChange(tx, me, id))) });
    case 'tl': return NextResponse.json({ ok: true, ...(await withTransaction(tx => changeTl(tx, me, id, b.tlId, b.reason))) });
    case 'last-days': return NextResponse.json({ ok: true, ...(await withTransaction(tx => saveLastDays(tx, me, id, b))) });
    case 'login': return NextResponse.json({ ok: true, ...(await withTransaction(tx => setLogin(tx, me, id, b.on, b.reason))) });
    case 'resend': {
      if (!mailerConfigured()) throw new HttpError(409, 'Email isn’t set up on this server, so the invite can’t be sent.');
      const u = await inviteTarget(me, id);
      const { token, expiresAt } = await createSignupToken(u.userId, u.email);
      const emailed = await sendInviteEmail({ to: u.email, name: u.name, token, expiresAt });
      return NextResponse.json({ ok: true, name: u.name, emailed });
    }
    default: throw new HttpError(400, 'Unknown action.');
  }
};
export const PATCH = withLeaveErrors(PATCH_);
