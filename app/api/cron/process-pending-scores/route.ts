/**
 * GET /api/cron/process-pending-scores
 *
 * Runs daily (vercel.json). Safety net for chats that have transcript + tags
 * but were never scored (e.g. classification arrived before transcript edge case,
 * or scoring failed transiently). Picks up conversations closed > 12h ago with
 * no iqs_scores row.
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  getUnscoredConversations,
  getAgentName,
  getConversationsWithUnscoredLinkedCalls,
  getStrandedCallsLast7Days,
  findClosedConversationForCall,
  linkCallToChat,
  recordChatScoringFailure,
  recordLinkedCallsScoringFailure,
  recordCallPipelineFailure,
} from '@/lib/robylon/db';
import { readConfig } from '@/lib/config';
import { executeScoring, scoreLinkedCallsForChat } from '@/lib/scoring/engine';
import { runCallPipeline } from '@/lib/scoring/call-pipeline';
import { transcriptFromJsonb } from '@/lib/scoring/transcript';
import { query } from '@/lib/cx/db';
import {
  ensureSystemHealthTables,
  recordItemFailure,
  recordItemSuccess,
  createTimeBudget,
  logFailure,
} from '@/lib/system-health/logger';

export const maxDuration = 300; // 5 minutes max duration on Vercel Pro

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get('authorization') || '';
    const { searchParams } = new URL(req.url);
    if (auth !== `Bearer ${cronSecret}` && searchParams.get('secret') !== cronSecret) {
      return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
    }
  }

  const budget = createTimeBudget(240_000);
  await ensureSystemHealthTables().catch(() => {});

  try {
    const config = await readConfig();

    // Exclude items that have permanently failed 3 times
    const failedChatsRows = await query<{ entity_id: string }>(
      `SELECT entity_id FROM system_item_retries WHERE entity_type = 'cx_chat' AND status = 'failed'`
    ).catch(() => []);
    const failedChatIds = new Set(failedChatsRows.map(r => r.entity_id));

    // ── Pass 0: Recover stranded calls from the last 7 days ─────────────────────
    const strandedCalls = await getStrandedCallsLast7Days(100);
    const strandedResults: { callId: string; action: string; reason?: string }[] = [];
    let stoppedEarly = false;

    for (const call of strandedCalls) {
      if (!budget.hasTimeRemaining(15_000)) {
        stoppedEarly = true;
        break;
      }
      try {
        if (call.status === 'pending_link') {
          const props = Array.isArray((call as any).raw_payload?.data?.properties)
            ? (call as any).raw_payload.data.properties
            : [];
          const linkedProp = props.find((p: any) => String(p?.name || '').trim().toLowerCase() === 'chat linked call');
          const linkedVal = String(linkedProp?.snapshot_value ?? linkedProp?.selected_value ?? '').trim().toLowerCase();

          if (linkedVal === 'false') {
            if (call.agent_id) {
              await runCallPipeline(call.id);
              await recordItemSuccess('cx_call', String(call.id));
              strandedResults.push({ callId: call.id, action: 'standalone_scored_explicit' });
              continue;
            }
          }

          const chatIdProp = props.find((p: any) => String(p?.name || '').trim().toLowerCase() === 'chat-id');
          const chatIdVal = String(chatIdProp?.snapshot_value ?? chatIdProp?.selected_value ?? '').trim();
          if (linkedVal === 'true' && /^\d+$/.test(chatIdVal) && Number(chatIdVal) > 0) {
            await linkCallToChat(call.id, chatIdVal);
            strandedResults.push({ callId: call.id, action: `explicit_linked:${chatIdVal}` });
            continue;
          }

          if (call.contact_id && call.called_at) {
            const conv = await findClosedConversationForCall(call.contact_id, call.called_at, call.agent_id);
            if (conv) {
              await linkCallToChat(call.id, conv.id);
              strandedResults.push({ callId: call.id, action: `linked:${conv.id}` });
              continue;
            }
          }
          // Forward-only 48h fallback for true standalone calls (with a known agent_id)
          const calledMs = call.called_at ? new Date(call.called_at).getTime() : 0;
          const forwardCutoffMs = new Date('2026-12-01T19:00:00Z').getTime();
          if (call.agent_id && calledMs >= forwardCutoffMs && Date.now() - calledMs >= 48 * 60 * 60 * 1000) {
            await runCallPipeline(call.id);
            await recordItemSuccess('cx_call', String(call.id));
            strandedResults.push({ callId: call.id, action: 'standalone_scored_48h' });
            continue;
          }
          strandedResults.push({ callId: call.id, action: 'still_pending_link' });
        } else {
          await runCallPipeline(call.id);
          await recordItemSuccess('cx_call', String(call.id));
          strandedResults.push({ callId: call.id, action: 'pipeline_recovered' });
        }
      } catch (err: any) {
        console.error(`[cron] Error recovering stranded call ${call.id}:`, err.message);
        await recordCallPipelineFailure(call.id, err.message).catch(() => {});
        await recordItemFailure({
          source: 'cron:process-pending-scores',
          domain: 'cx',
          entityType: 'cx_call',
          entityId: String(call.id),
          err,
        });
        strandedResults.push({ callId: call.id, action: 'error', reason: err.message });
      }
    }

    // ── Pass 1: chats with transcript but no iqs_scores row (closed > 1h ago, last 7 days) ────
    const chatFromDate = new Date(Date.now() - 7 * 86400000).toISOString();
    const convs = budget.hasTimeRemaining(15_000)
      ? (await getUnscoredConversations(1, 50, chatFromDate)).filter(c => !failedChatIds.has(String(c.id)))
      : [];
    const chatResults: { chatId: string; iqs?: number; reason?: string; markedFailed?: boolean }[] = [];

    for (const conv of convs) {
      if (!budget.hasTimeRemaining(15_000)) {
        stoppedEarly = true;
        console.log(`[cron] process-pending-scores time budget reached (${budget.elapsedMs()}ms); pausing.`);
        break;
      }
      const tags = conv.tags as any;
      const disposition    = tags?.disposition    || '';
      const subDisposition = tags?.sub_disposition || '';

      try {
        const agentName = conv.agent_id ? await getAgentName(conv.agent_id) : '';
        const scored = await executeScoring(conv, agentName, disposition, subDisposition);
        if (!scored) {
          chatResults.push({ chatId: conv.id, reason: 'skipped — no entry returned' });
          continue;
        }
        await recordItemSuccess('cx_chat', String(conv.id));
        console.log(`[cron] Scored chat ${conv.id} → IQS ${scored.iqs}%`);
        chatResults.push({ chatId: conv.id, iqs: scored.iqs });
      } catch (err: any) {
        console.error(`[cron] Error scoring chat ${conv.id}:`, err.message);
        await recordChatScoringFailure(conv.id, err.message).catch(() => {});
        const rec = await recordItemFailure({
          source: 'cron:process-pending-scores',
          domain: 'cx',
          entityType: 'cx_chat',
          entityId: String(conv.id),
          err,
        });
        chatResults.push({ chatId: conv.id, reason: `error: ${err.message}`, markedFailed: rec.markedFailed });
      }
    }

    // ── Pass 2: chats that have status='linked' calls (last 7 days) not yet scored ─
    const callConvs = budget.hasTimeRemaining(15_000)
      ? (await getConversationsWithUnscoredLinkedCalls()).filter(c => !failedChatIds.has(String(c.id)))
      : [];
    const callResults: { chatId: string; callsScored?: boolean; reason?: string; markedFailed?: boolean }[] = [];

    for (const conv of callConvs) {
      if (!budget.hasTimeRemaining(15_000)) {
        stoppedEarly = true;
        console.log(`[cron] process-pending-scores time budget reached during Pass 2 (${budget.elapsedMs()}ms); pausing.`);
        break;
      }
      const tags = conv.tags as any;
      const disposition    = tags?.disposition    || '';
      const subDisposition = tags?.sub_disposition || '';

      const transcriptMessages = Array.isArray(conv.transcript) ? conv.transcript
        : Array.isArray((conv.transcript as any)?.messages) ? (conv.transcript as any).messages : [];
      const chatTranscriptText = transcriptFromJsonb(transcriptMessages);

      try {
        await scoreLinkedCallsForChat(conv.id, chatTranscriptText, disposition, subDisposition, config);
        await recordItemSuccess('cx_chat', String(conv.id));
        console.log(`[cron] Scored linked calls for chat ${conv.id}`);
        callResults.push({ chatId: conv.id, callsScored: true });
      } catch (err: any) {
        console.error(`[cron] Error scoring calls for chat ${conv.id}:`, err.message);
        await recordLinkedCallsScoringFailure(conv.id, err.message).catch(() => {});
        const rec = await recordItemFailure({
          source: 'cron:process-pending-scores',
          domain: 'cx',
          entityType: 'cx_call',
          entityId: String(conv.id),
          err,
        });
        callResults.push({ chatId: conv.id, reason: `error: ${err.message}`, markedFailed: rec.markedFailed });
      }
    }

    const chatProcessed = chatResults.filter(r => r.iqs !== undefined).length;
    const callProcessed = callResults.filter(r => r.callsScored).length;
    console.log(`[cron] process-pending-scores: stranded=${strandedResults.length}, chats=${chatProcessed}/${convs.length}, call-scoring-runs=${callProcessed}/${callConvs.length}`);

    return NextResponse.json({
      ok: true,
      stoppedEarly,
      elapsedMs: budget.elapsedMs(),
      stranded: { checked: strandedCalls.length, results: strandedResults },
      chats: { processed: chatProcessed, total: convs.length, results: chatResults },
      calls: { processed: callProcessed, total: callConvs.length, results: callResults },
    });
  } catch (err: any) {
    await logFailure({
      source: 'cron:process-pending-scores',
      domain: 'cx',
      category: 'cron_job',
      severity: 'critical',
      entityType: 'cron',
      entityId: 'process-pending-scores',
      errorCode: 'CRON_CRASHED',
      errorMessage: err?.message || String(err),
      suggestedAction: 'Check process-pending-scores cron logs and database health.',
      notifySlack: true,
    });
    return NextResponse.json({ ok: false, error: err?.message || 'Unknown error' }, { status: 500 });
  }
}
