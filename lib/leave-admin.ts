import { NextResponse } from 'next/server';
import { leaveActor, type LeaveActor } from '@/lib/leave-api';

/** HR, the Sr TL and the Manager are all admins in the portal: the admin screens (Controls, Credit status, Adjustments, Audit log) are theirs. */
export async function adminActor(): Promise<{ actor: LeaveActor; response: null } | { actor: null; response: NextResponse }> {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return { actor: null, response };
  if (actor.role !== 'admin') return { actor: null, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  return { actor, response: null };
}

/** TLs (their own team) and admins (everyone) can apply on someone's behalf. The approve skill switches it on. */
export async function behalfActor(): Promise<{ actor: LeaveActor; response: null } | { actor: null; response: NextResponse }> {
  const { actor, response } = await leaveActor('leave:approve:access');
  if (response) return { actor: null, response };
  if (actor.role !== 'admin' && actor.role !== 'tl') return { actor: null, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  return { actor, response: null };
}
