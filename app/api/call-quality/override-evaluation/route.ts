const ROUTE = 'call-quality/override-evaluation';
import { log, withLogging } from '@/lib/log';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-guard';
import { query } from '@/lib/cx/db';
import { computeCallIQS, finalVerdict } from '@/lib/scoring/call-pipeline';
import { isJunkDisposition } from '@/lib/quality';
import { checkTlResolve, checkTlOverride, tlEditStatus } from '@/lib/dispute-owner';
import { readConfig } from '@/lib/config';
import { reviewThreshold } from '@/lib/quality-thresholds';

async function _PATCH(req: NextRequest): Promise<NextResponse> {
  const { session, response } = await requireRole(['admin', 'quality', 'tl']);
  if (response) return response;

  const email = (session.user as any)?.email || '';

  let body: {
    callId?: string;
    scores?: Record<string, string>;
    reasoning?: Record<string, string>;
    gates?: Record<string, any>;
    callGateResult?: string;
    call_gate_result?: string;
    note?: string;
    flagId?: string;
    action?: string;
  };

  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { callId, note, flagId } = body;
  let { reasoning, gates: incomingGates, callGateResult, call_gate_result } = body;
  if (!callId?.trim() || !body.scores) {
    return NextResponse.json({ error: 'callId and scores are required' }, { status: 400 });
  }
  let scores: Record<string, unknown> = body.scores;

  const evalRows = await query(`
    SELECT * FROM call_evaluations WHERE call_id = $1 OR chat_id = $1
  `, [callId.trim()]);

  if (!evalRows.length) {
    return NextResponse.json({ error: 'Call evaluation not found' }, { status: 404 });
  }

  const existingEval = evalRows[0];
  const actualCallId = existingEval.call_id;
  const actualChatId = existingEval.chat_id || callId.trim();

  // A TL works on their own team only: with a flagId they resolve that open dispute, without one they override an undisputed call.
  const role = (session.user as any)?.role as string;
  if (role === 'tl') {
    const agentRows = existingEval.agent_id != null
      ? await query<{ name: string }>(`SELECT name FROM agents WHERE id = $1`, [existingEval.agent_id])
      : [];
    const agentName = agentRows[0]?.name;
    const allowed = flagId
      ? await checkTlResolve({ role, email, flagId, agentName })
      : (await checkTlOverride({ role, email, agentName, ids: [actualCallId] })) ?? {};
    if ('error' in allowed) return NextResponse.json({ error: allowed.error }, { status: allowed.status });
    // The TL may re-score any parameter; the AI's reasons stay as stored. Gates change only while resolving a dispute.
    scores = { ...(existingEval.iqs_scores?.scores || {}), ...scores };
    reasoning = undefined;
    if (!flagId) {
      incomingGates = undefined;
      callGateResult = call_gate_result = undefined;
    }
  }

  // Merge gates
  const existingGates = existingEval.gates || {};
  const mergedGates = incomingGates ? { ...existingGates, ...incomingGates } : existingGates;

  // Determine gate verdict
  let gateVerdict: 'PASS' | 'FAIL' = (callGateResult || call_gate_result || existingEval.call_gate_result || 'PASS') as 'PASS' | 'FAIL';
  if (incomingGates) {
    const hasFail = Object.values(mergedGates).some((g: any) => {
      if (!g || typeof g !== 'object') return false;
      const st = String(g.status || g.score || '').toLowerCase();
      return st === 'fail' || st === 'no';
    });
    gateVerdict = hasFail ? 'FAIL' : (callGateResult || call_gate_result ? ((callGateResult || call_gate_result) as 'PASS' | 'FAIL') : 'PASS');
  }

  const callRec = await query(`
    SELECT cr.call_disposition, cr.call_sub_disposition, c.tags as chat_tags 
    FROM call_recordings cr 
    LEFT JOIN conversations c ON c.id = cr.chat_id 
    WHERE cr.id = $1
  `, [actualCallId]);
  const isJunkCall = isJunkDisposition(callRec[0]?.call_disposition, callRec[0]?.call_sub_disposition) || isJunkDisposition(callRec[0]?.chat_tags);

  // Calculate new IQS percent & verdict
  const { iqs_percent: raw_iqs_percent, applicable_weight: raw_applicable_weight } = computeCallIQS(scores, callRec[0]?.call_disposition, callRec[0]?.call_sub_disposition);
  const iqs_percent = isJunkCall ? null : raw_iqs_percent;
  const applicable_weight = isJunkCall ? 0 : raw_applicable_weight;
  const newVerdict = isJunkCall ? 'NOT_SCOREABLE' : finalVerdict(gateVerdict, iqs_percent);

  // Extract old scores for auditing
  const oldIqsScores = existingEval.iqs_scores || {};
  const oldIqsPercent = existingEval.iqs_percent;
  const aiScoreInt = Math.round(parseFloat(String(oldIqsPercent ?? 0))) || 0;
  const humanScoreInt = Math.round(parseFloat(String(iqs_percent ?? 0))) || 0;

  try {
    // 1. Log to call_review_comparisons for audit trail
    await query(`
      INSERT INTO call_review_comparisons (
        call_id, ai_score, human_score, ai_parameters, human_parameters, action, reviewed_by, reviewed_at, review_note
      ) VALUES ($1, $2, $3, $4, $5, $8, $6, NOW(), $7)
      ON CONFLICT (call_id) DO UPDATE SET
        human_score = EXCLUDED.human_score,
        human_parameters = EXCLUDED.human_parameters,
        reviewed_by = EXCLUDED.reviewed_by,
        reviewed_at = NOW(),
        review_note = EXCLUDED.review_note
    `, [
      actualCallId,
      aiScoreInt,
      humanScoreInt,
      JSON.stringify(oldIqsScores.scores || {}),
      JSON.stringify({ ...scores, __gates: mergedGates, call_gate_result: gateVerdict }),
      email,
      note || '',
      role === 'tl' ? (flagId ? 'tl_resolve' : 'tl_override') : 'override',
    ]);

    // 2. Update call_evaluations
    // Construct new iqs_scores payload structure
    const newIqsScoresPayload = {
      scores,
      evidence: reasoning
        ? Object.entries(reasoning).reduce((acc, [k, v]) => ({ ...acc, [k]: [{ note: v }] }), {})
        : existingEval.iqs_scores?.evidence || {},
      summary: existingEval.iqs_scores?.summary || ''
    };

    await query(`
      UPDATE call_evaluations
      SET iqs_scores = $1,
          iqs_percent = $2,
          applicable_weight = $3,
          gates = $4,
          call_gate_result = $5,
          verdict = $6,
          reviewed_by = $7,
          reviewed_at = NOW(),
          review_note = $8,
          status = $10
        WHERE call_id = $9
    `, [
      JSON.stringify(newIqsScoresPayload),
      iqs_percent,
      applicable_weight,
      JSON.stringify(mergedGates),
      gateVerdict,
      newVerdict,
      email,
      note || '',
      actualCallId,
      // A TL edit keeps at-or-below-threshold calls (and critical-gate failures) in QA's audit queue; QA / admin edits mark reviewed as before.
      role === 'tl'
        ? tlEditStatus(iqs_percent, reviewThreshold(await readConfig().catch(() => null), 'call'), existingEval.status, newVerdict === 'FAILED_CRITICAL')
        : 'reviewed',
    ]);

    // 3. Update IQSFlag if associated with a dispute
    if (flagId) {
      const { storeUpdateIQSFlag, storeAppendAuditEntry } = await import('@/lib/store');
      const { randomUUID } = await import('crypto');
      await storeUpdateIQSFlag(flagId, {
        status: 'reviewed',
        reviewedBy: email,
        reviewedAt: new Date().toISOString(),
        reviewNote: note || '',
      });
      await storeAppendAuditEntry({
        id: randomUUID(),
        action: 'review_submitted',
        chatId: actualChatId,
        actorEmail: email,
        actorRole: (session.user as any)?.role || 'quality',
        ts: new Date().toISOString(),
        meta: { oldIqs: oldIqsPercent, newIqs: iqs_percent, note: note || '', flagId, gates: mergedGates, gateVerdict },
      });
    }

    log.info(ROUTE, `Quality override complete for call ${actualCallId} by ${email} (gateVerdict: ${gateVerdict})`);
    return NextResponse.json({ ok: true, iqs: iqs_percent, verdict: newVerdict, gates: mergedGates, call_gate_result: gateVerdict });
  } catch (err: any) {
    log.error(ROUTE, `Override database operations failed for call ${callId}: ${err.message}`);
    return NextResponse.json({ error: 'Database update failed', detail: err.message }, { status: 500 });
  }
}

export const PATCH = withLogging(ROUTE, _PATCH);
export const POST = withLogging(ROUTE, _PATCH);
