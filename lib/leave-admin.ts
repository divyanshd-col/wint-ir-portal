import { NextResponse } from 'next/server';
import { leaveActor, type LeaveActor } from '@/lib/leave-api';
import { NOT_ALLOWED, loadPerms } from '@/lib/leave-permissions';
import { permOf, type RuleKey } from '@/lib/leave-permissions-rules';

/**
 * HR, the Sr TL and the Manager are all admins in the portal: the admin screens (Controls, Credit status, Adjustments, Audit log) are theirs.
 * `rules` are the Permissions the screen or action needs: any one of them being on for admins lets it through (none given: no rule applies).
 */
export async function adminActor(...rules: RuleKey[]): Promise<{ actor: LeaveActor; response: null } | { actor: null; response: NextResponse }> {
  const { actor, response } = await leaveActor(['leave:use:access', 'leave:approve:access']);
  if (response) return { actor: null, response };
  if (actor.role !== 'admin') return { actor: null, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  if (rules.length) { const p = await loadPerms(); if (!rules.some(r => permOf(p, 'admin', r))) return { actor: null, response: NextResponse.json({ error: NOT_ALLOWED }, { status: 403 }) }; }
  return { actor, response: null };
}

/** TLs (their own team) and admins (everyone) can apply on someone's behalf. The approve skill switches it on, and so do Permissions (a TL: needing approval, an admin: approved directly). */
export async function behalfActor(): Promise<{ actor: LeaveActor; response: null } | { actor: null; response: NextResponse }> {
  const { actor, response } = await leaveActor('leave:approve:access');
  if (response) return { actor: null, response: response };
  if (actor.role !== 'admin' && actor.role !== 'tl') return { actor: null, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  if (!permOf(await loadPerms(), actor.role, actor.role === 'admin' ? 'behalf_direct' : 'behalf_approval')) return { actor: null, response: NextResponse.json({ error: NOT_ALLOWED }, { status: 403 }) };
  return { actor, response: null };
}
