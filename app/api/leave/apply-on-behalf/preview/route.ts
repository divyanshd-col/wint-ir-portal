import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/cx/db';
import { applyInputFrom, withLeaveErrors } from '@/lib/leave-api';
import { behalfActor } from '@/lib/leave-admin';
import { checkBehalfTarget, computeRequest } from '@/lib/leave-requests';

/** What an on-behalf request would do, before it is sent. Body: { userId, start, startHalf, end, endHalf } */
const POST_ = async (req: NextRequest) => {
  const { actor, response } = await behalfActor();
  if (response) return response;
  const b = await req.json().catch(() => ({}));
  const userId = Number(b.userId);
  if (!Number.isInteger(userId) || userId <= 0) return NextResponse.json({ error: 'Pick a person.' }, { status: 400 });
  await checkBehalfTarget({ query }, { userId: actor.userId, role: actor.role }, userId);
  const p = await computeRequest({ query }, userId, applyInputFrom(b), { appliedAt: new Date(), behalf: actor.role === 'admin' ? 'admin' : 'tl' });
  return NextResponse.json({
    days: p.days, leave: p.leave, lop: p.lop, stretch: p.stretch, run: p.run, runParts: p.runParts, noticeNeeded: p.noticeNeeded, noticeGiven: p.noticeGiven,
    outcome: p.decision.outcome, deciderText: p.deciderText, why: p.why, balance: p.balance, held: p.held, available: p.available, balanceAfter: p.balanceAfter,
    fullHalves: p.fullHalves, lopWarning: p.lopWarning, rejectCode: p.decision.outcome === 'reject' ? p.decision.code : null,
    tooLong: p.stretch > p.rules.maxLength, maxLength: p.rules.maxLength, behalf: p.behalf, direct: p.direct, slow: p.slow, personName: p.personName,
  });
};
export const POST = withLeaveErrors(POST_);
