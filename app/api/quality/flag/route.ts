import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-guard';
import { storeAppendIQSFlag, storeGetIQSFlags, storeUpdateIQSFlag, storeAppendAuditEntry, storeAppendFlagComment } from '@/lib/store';
import type { IQSFlag, IQSChallengedParam, IQSAuditEntry } from '@/lib/store';
import { resolveQANameForChat } from '@/lib/qa-resolver';
import { randomUUID } from 'crypto';

// Only QA/admin can give a dispute its final review decision — TL's only power
// over a dispute is forwarding it on (see /api/cx/tl/disputes/forward).
function reviewAccess(session: any) {
  return ['admin', 'quality'].includes(session?.user?.role || '');
}

// Every agent-raised dispute goes to the TL first for review/forwarding — no
// CAT1/CAT2 split, just a single queue the TL forwards on to QA.
export async function POST(req: NextRequest) {
  const { session, response } = await requireRole(['admin', 'quality', 'tl', 'agent']);
  if (response) return response;

  const { scoreId, chatId, callId, agentNote, challengedParams, raisedByRole, originalScore: bodyOriginalScore } = await req.json();
  const effectiveChatId = chatId || callId;
  if (!effectiveChatId) return NextResponse.json({ error: 'chatId or callId required' }, { status: 400 });

  const { readConfig } = await import('@/lib/config');
  const config = await readConfig();
  const email = (session.user as any)?.email || '';
  const role  = (session.user as any)?.role  || '';
  const configUser = config.users.find(u => (u.email || u.username)?.toLowerCase() === email.toLowerCase());
  let submitterName = configUser?.agentName || '';
  if (!submitterName && email) {
    const { getUserByEmail } = await import('@/lib/users');
    const dbUser = await getUserByEmail(email).catch(() => null);
    if (dbUser?.name) submitterName = dbUser.name;
  }
  if (!submitterName) submitterName = email.split('@')[0];

  const params: IQSChallengedParam[] = Array.isArray(challengedParams) ? challengedParams : [];
  const now = new Date().toISOString();

  const isTL = role === 'tl' || raisedByRole === 'tl';
  const effectiveRaisedByRole = isTL ? 'tl' : 'ir';
  const initialStatus = isTL ? 'tl_forwarded' : 'pending';

  // Snapshot the original score being disputed
  let originalScore: number | null = typeof bodyOriginalScore === 'number' ? bodyOriginalScore : null;
  if (originalScore === null) {
    try {
      const { query } = await import('@/lib/cx/db');
      if (callId) {
        const cRows = await query<{ iqs_percent: string }>(
          `SELECT iqs_percent FROM call_evaluations WHERE call_id = $1 LIMIT 1`,
          [callId]
        );
        if (cRows[0]?.iqs_percent != null) originalScore = parseFloat(cRows[0].iqs_percent);
      } else if (effectiveChatId) {
        const sRows = await query<{ iqs_score: string; parameters: any }>(
          `SELECT iqs_score, parameters FROM iqs_scores WHERE chat_id = $1 LIMIT 1`,
          [effectiveChatId]
        );
        if (sRows[0]) {
          const rawParams = typeof sRows[0].parameters === 'string' ? JSON.parse(sRows[0].parameters) : sRows[0].parameters;
          if (rawParams?.__scores?.agent_iqs != null) {
            originalScore = parseFloat(rawParams.__scores.agent_iqs);
          } else if (sRows[0].iqs_score != null) {
            originalScore = parseFloat(sRows[0].iqs_score);
          }
        }
      }
    } catch {}
  }

  // If raised by TL on behalf of an agent, look up the actual agent from the conversation/call
  let targetAgentName = submitterName;
  if (isTL) {
    try {
      const { query } = await import('@/lib/cx/db');
      if (callId) {
        const callRows = await query<{ agent_name: string | null }>(
          `SELECT cr.agent_name FROM call_recordings cr WHERE cr.id = $1 OR cr.chat_id = $1 LIMIT 1`,
          [callId]
        );
        if (callRows[0]?.agent_name) {
          targetAgentName = callRows[0].agent_name;
        }
      } else if (chatId) {
        const chatRows = await query<{ agent_name: string | null }>(
          `SELECT a.name AS agent_name FROM conversations c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 LIMIT 1`,
          [chatId]
        );
        if (chatRows[0]?.agent_name) {
          targetAgentName = chatRows[0].agent_name;
        }
      }
    } catch {}
  }

  const flag: IQSFlag = {
    id: randomUUID(), scoreId, chatId: effectiveChatId, callId: callId || undefined,
    agentName: targetAgentName, agentEmail: email,
    agentNote: agentNote || '', challengedParams: params, flaggedAt: now,
    raisedByRole: effectiveRaisedByRole, paramCategory: 'qa', status: initialStatus,
    originalScore,
  };
  const saved = await storeAppendIQSFlag(flag);
  if (!saved) {
    // Don't report success on a swallowed insert failure — the dispute would
    // simply never appear in anyone's queue.
    return NextResponse.json({ error: 'Failed to save dispute — please retry' }, { status: 500 });
  }

  if (isTL) {
    const qaName = await resolveQANameForChat(effectiveChatId, undefined, callId);
    await storeAppendFlagComment({
      id: randomUUID(),
      flagId: flag.id,
      authorEmail: email,
      authorName: submitterName,
      role: 'tl',
      content: `Forwarded to ${qaName}`,
      createdAt: now,
    });
  }

  const auditAction = isTL ? 'tl_dispute_raised' : 'ir_dispute_raised';
  await storeAppendAuditEntry({ id: randomUUID(), action: auditAction, chatId: effectiveChatId, actorEmail: email, actorRole: role, ts: now, meta: { challengedParams: params, agentName: targetAgentName, submitterName } } as IQSAuditEntry);

  // Synchronize PCG call evaluation dispute state if this is a PCG call
  try {
    const { query } = await import('@/lib/cx/db');
    const pcgCheck = await query<{ call_id: string; rm_name: string; tl_name: string }>(
      `SELECT e.call_id, e.rm_name, e.tl_name
       FROM pcg_call_evaluations e
       WHERE e.call_id = $1
          OR e.call_id LIKE '%' || $1
          OR e.call_id = (SELECT call_id FROM pcg_call_recordings WHERE call_id = $1 OR call_id LIKE '%' || $1 OR id::text = $1 LIMIT 1)
       LIMIT 1`,
      [effectiveChatId]
    );

    if (pcgCheck.length > 0) {
      const resolvedAgent = pcgCheck[0].rm_name || targetAgentName || submitterName;
      const { canonicalizePcgRmName } = await import('@/lib/pcg/canonical-names');
      const canRm = canonicalizePcgRmName(resolvedAgent);
      let mappedTl = pcgCheck[0].tl_name;
      if (!mappedTl) {
        const { TL_TEAMS } = await import('@/app/api/admin/pcg-calls/route');
        for (const [tl, members] of Object.entries(TL_TEAMS)) {
          if (members.some(n => n.toLowerCase() === canRm.toLowerCase() || n.toLowerCase() === resolvedAgent.toLowerCase())) {
            mappedTl = `Team ${tl}`;
            break;
          }
        }
      }
      mappedTl = mappedTl || 'Team Tanisha Mittal';

      const pSummary = params.length > 0
        ? `Parameters challenged: ${params.map(p => p.param).join(', ')}. `
        : '';
      const disputeReason = (pSummary + (agentNote || 'Agent challenged score.')).trim();

      await query(
        `UPDATE pcg_call_evaluations
         SET
           dispute_status = 'pending',
           dispute_reason = $1,
           tl_name = COALESCE(NULLIF(tl_name, ''), $2),
           updated_at = NOW()
         WHERE call_id = $3`,
        [disputeReason, mappedTl, pcgCheck[0].call_id]
      );
    }
  } catch (pcgErr) {
    console.error('Error syncing PCG dispute in flag route:', pcgErr);
  }

  return NextResponse.json({ ok: true, flagId: flag.id });
}


// GET — list flags (quality/admin/tl: all; agent: own only)
export async function GET() {
  const { session, response } = await requireRole(['admin', 'quality', 'tl', 'agent']);
  if (response) return response;

  const role = (session.user as any)?.role;
  const email = (session.user as any)?.email || '';

  const raw = await storeGetIQSFlags(role === 'agent' ? { agentEmail: email } : {});
  const flags: IQSFlag[] = raw.map(r => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);

  if (role === 'agent') {
    return NextResponse.json({ flags: flags.filter(f => f.agentEmail === email) });
  }

  if (role === 'quality') {
    const { readConfig } = await import('@/lib/config');
    const config = await readConfig();
    const me = config.users.find(u => (u.email || u.username)?.toLowerCase() === email.toLowerCase());
    const myQAName = me?.agentName || email.split('@')[0];
    try {
      const { query } = await import('@/lib/cx/db');
      const rows = await query<{ name: string }>(
        `SELECT name FROM agents WHERE LOWER(qa_name) = LOWER($1)`,
        [myQAName],
      );
      const myAgents = new Set(rows.map((r: any) => (r.name || '').toLowerCase()));

      const chatIds = [...new Set(flags.map(f => f.chatId).filter(Boolean))];
      let reviewerMap = new Map<string, string>();
      if (chatIds.length > 0) {
        const revRows = await query<{ chat_id: string; reviewed_by: string }>(
          `SELECT c.id AS chat_id,
                  COALESCE(
                    i.reviewed_by,
                    (SELECT reviewed_by FROM call_evaluations ce WHERE ce.chat_id = c.id AND reviewed_by IS NOT NULL AND reviewed_by != '' LIMIT 1)
                  ) AS reviewed_by
           FROM conversations c
           LEFT JOIN iqs_scores i ON i.chat_id = c.id
           WHERE c.id = ANY($1)`,
          [chatIds]
        );
        for (const r of revRows) {
          if (r.reviewed_by) reviewerMap.set(r.chat_id, r.reviewed_by);
        }
      }

      const filteredFlags = flags.filter(f => {
        const chatReviewer = reviewerMap.get(f.chatId)?.trim();
        if (chatReviewer) {
          const revLower = chatReviewer.toLowerCase();
          const reviewerUser = config.users?.find((u: any) =>
            (u.email || u.username)?.toLowerCase() === revLower ||
            u.agentName?.toLowerCase() === revLower
          );

          if (reviewerUser?.role === 'quality') {
            const emailLower = email.toLowerCase();
            const qaNameLower = (myQAName || '').toLowerCase();
            const usernameLower = (me?.username || '').toLowerCase();

            return (
              revLower === emailLower ||
              (qaNameLower && revLower === qaNameLower) ||
              (usernameLower && revLower === usernameLower) ||
              (emailLower.includes('@') && revLower === emailLower.split('@')[0])
            );
          }
        }
        return myAgents.has((f.agentName || '').toLowerCase());
      });

      return NextResponse.json({ flags: filteredFlags });
    } catch {
      // CX DB unavailable
    }
  }

  return NextResponse.json({ flags });
}

// The full lifecycle union from IQSFlag — writes outside it are rejected so the
// column can't accumulate arbitrary strings (it has no CHECK constraint in PG).
const VALID_FLAG_STATUSES = new Set(['ir_pending_tl', 'pending', 'tl_forwarded', 'tl_resolved', 'reviewed', 'cancelled']);

export async function PATCH(req: NextRequest) {
  const { session, response } = await requireRole(['admin', 'quality', 'agent']);
  if (response) return response;

  const { id, status, reviewNote, action } = await req.json();
  if (!id || !status) return NextResponse.json({ error: 'id and status required' }, { status: 400 });
  if (!VALID_FLAG_STATUSES.has(status)) return NextResponse.json({ error: `invalid status: ${status}` }, { status: 400 });

  const role = (session.user as any)?.role;
  const email = (session.user as any)?.email || '';

  // Agent can cancel their own ir_pending_tl flag
  if (action === 'cancel' || status === 'cancelled') {
    if (role !== 'agent' && role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const raw = await storeGetIQSFlags({ ids: [String(id)] });
    const flags = raw.map(r => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
    const flag = flags.find((f: any) => f.id === id);
    if (!flag) return NextResponse.json({ error: 'Flag not found' }, { status: 404 });
    if (role === 'agent' && flag.agentEmail !== email) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    // Agent can only withdraw a dispute while it's still awaiting TL review —
    // once forwarded to QA, it's out of the agent's hands.
    if (flag.status !== 'ir_pending_tl' && flag.status !== 'pending') {
      return NextResponse.json({ error: 'Can only cancel pending disputes' }, { status: 400 });
    }
    const ok = await storeUpdateIQSFlag(id, { status: 'cancelled', updatedAt: new Date().toISOString() });
    if (!ok) return NextResponse.json({ error: 'Flag not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (!reviewAccess(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const ok = await storeUpdateIQSFlag(id, {
    status,
    reviewedBy: email,
    reviewedAt: new Date().toISOString(),
    reviewNote: reviewNote || '',
  });

  if (!ok) return NextResponse.json({ error: 'Flag not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
