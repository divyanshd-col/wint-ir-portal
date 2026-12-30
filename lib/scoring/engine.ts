import Anthropic from '@anthropic-ai/sdk';
import { query } from '@/lib/cx/db';
import { readConfig } from '@/lib/config';
import { resolveScoringModel, DEFAULT_GEMINI_MODEL } from '@/lib/models';
import { PASCAL_TO_DB } from '@/lib/param-keys';
import { geminiGenerate, callGeminiForCall, getIQSGeminiKeys, fetchAndTranscribeAudio } from '@/lib/gemini';
import { fetchKnowledgeChunks, retrieveRelevantChunks } from '@/lib/drive';
import { fireQualityAlert, fireBotQualityAlert } from '@/lib/quality-alert';
import {
  getSystemPrompt, buildScoringPrompt, parseScoringResponse,
  analyzeConversationTiming, isJunkDisposition,
} from '@/lib/quality';
import { buildScoringPrompt as buildScoringPromptV4, parseAndScore } from '@/lib/scoring/prompt_v4';
import type { TimedMessage, ParamScore } from '@/lib/quality';
import {
  CALL_TRANSCRIPTION_PROMPT,
  CALL_DISPOSITION_CLASSIFY_PROMPT,
  parseTranscriptionResponse,
  extractDurationFromTranscript,
  parseCallDispositionClassified,
  segmentsToText,
} from '@/lib/call-quality';
import {
  upsertConversation,
  insertIQSScore,
  updateCallIQSScore,
  getLinkedUnscoredCallsForChat,
  updateCallRecordingStatus,
  insertCallRecording,
  updateCallRecordingMetrics,
  type ConversationRow,
  type IQSParameterResult,
} from '@/lib/robylon/db';
import { storeAcquireScoringLock, storeAppendAuditEntry } from '@/lib/store';
import { transcriptFromJsonb, extractQueryFromTranscript } from './transcript';
import { classifyChatCsat } from '@/lib/csat-bifurcation';

// ── Convert ParamScore → IQSParameterResult ───────────────────────────────────────────
function toParamResult(score: ParamScore, reasoning: string): IQSParameterResult {
  return {
    score: score === 'Yes' ? true : score === 'No' ? false : score === 'Half' ? 0.5 : null,
    reasoning,
  };
}

// ── Shared KB Context Retrieval helper ───────────────────────────────────────────────
export async function getKbContextForScoring(
  disposition: string,
  subDisposition: string,
  transcriptText: string,
  config: any,
  requireDisposition = false
): Promise<string> {
  try {
    if (requireDisposition && !disposition) return '';
    // The disposition finds the main topic; the transcript finds anything else stated on the call (e.g. Form 121 on a payout call),
    // so facts are checked against the KB instead of the model's own, possibly outdated, knowledge.
    const topicQuery = `${disposition || ''} ${subDisposition || ''}`.trim();
    const talkQuery  = extractQueryFromTranscript(transcriptText || '');
    if (!topicQuery && !talkQuery) return '';

    const allChunks = await fetchKnowledgeChunks();
    const relevant  = [...new Set([
      ...(topicQuery ? retrieveRelevantChunks(allChunks, topicQuery, 5) : []),
      ...(talkQuery ? retrieveRelevantChunks(allChunks, talkQuery, 3) : []),
    ])];
    if (!relevant.length) return '';

    const docNames = config.knowledgeBaseDocNames || {};
    return relevant.map(c => {
      const driveId = c.fileName.trim();
      const label = docNames[driveId] || (/^[A-Za-z0-9_-]{25,}$/.test(driveId) ? (c.content.split('\n')[0].trim() || 'KB Document') : driveId);
      return `[${label}]\n${c.content}`;
    }).join('\n---\n');
  } catch (err: any) {
    console.warn('[scoring-engine] KB context retrieval failed:', err.message);
    return '';
  }
}

// ── Call IQS scoring for calls linked to a chat ─────────────────────────────────────
export async function scoreLinkedCallsForChat(
  chatId: string,
  chatTranscriptText: string,
  disposition: string,
  subDisposition: string,
  config: any,
): Promise<void> {
  const calls = await getLinkedUnscoredCallsForChat(chatId);
  if (!calls.length) return;

  const geminiKeys = getIQSGeminiKeys(config);
  if (!geminiKeys.length) return;

  const kbContext = await getKbContextForScoring(disposition, subDisposition, chatTranscriptText, config, true);

  const promises = calls.map(async (call) => {
    let segments = Array.isArray(call.transcript) ? call.transcript : [];
    let callText  = segmentsToText(segments);

    if (!callText && call.recording_url) {
      console.log(`[scoring-engine] Call ${call.id} transcript is empty/null. Attempting auto-transcription on the fly before scoring...`);
      try {
        const parsed = await fetchAndTranscribeAudio(call.recording_url, geminiKeys);
        const intCount = parsed.segments.filter(s => s.type === 'interruption').length;
        const daCount  = parsed.segments.filter(s => s.type === 'dead_air').length;
        
        await insertCallRecording({
          id: call.id,
          chatId: call.chat_id,
          agentId: call.agent_id,
          contactId: call.contact_id,
          recordingUrl: call.recording_url,
          durationSeconds: call.duration_seconds ?? extractDurationFromTranscript(parsed.segments),
          calledAt: call.called_at,
          language: parsed.language,
          transcript: parsed.segments,
        });
        await updateCallRecordingMetrics({ id: call.id, interruptionCount: intCount, deadAirCount: daCount, status: 'linked' });
        
        segments = parsed.segments;
        callText = segmentsToText(segments);
      } catch (err: any) {
        console.error(`[scoring-engine] scoreLinkedCalls auto-transcription failed for call ${call.id}:`, err.message);
      }
    }

    if (!callText) {
      await updateCallRecordingStatus(call.id, 'scored');
      return;
    }

    const combinedTranscript = `--- WHATSAPP CHAT TRANSCRIPT ---\n${chatTranscriptText}\n\n--- TELEPHONE CALL TRANSCRIPT ---\n${callText}`;
    const scoringPrompt = buildScoringPrompt(
      combinedTranscript,
      disposition,
      chatId,
      '',
      kbContext,
      subDisposition,
      'agent',
      true,
    );

    try {
      const iqsSystemPrompt = getSystemPrompt('agent', config.iqsScoringPrompt);
      const raw = await geminiGenerate(
        geminiKeys,
        (m => m.provider === 'gemini' ? m.id : DEFAULT_GEMINI_MODEL)(resolveScoringModel(config)),
        [{ role: 'user', parts: [{ text: iqsSystemPrompt + '\n\n' + scoringPrompt }] }],
        {},
        60_000,
      );

      const parsed = parseScoringResponse(raw, chatId, 'agent');
      const parameters: Record<string, IQSParameterResult> = {};
      for (const [k, val] of Object.entries(parsed.scores || {})) {
        const key = PASCAL_TO_DB[k] || k.toLowerCase();
        parameters[key] = toParamResult(val as ParamScore, (parsed.reasoning || {})[k] || (parsed.reasoning || {})[key] || '');
      }

      // Persist transcript
      await insertCallRecording({
        id: call.id,
        transcript: segments,
      });

      const isJunkChat = Boolean(
        isJunkDisposition(disposition, subDisposition) ||
        isJunkDisposition(call.call_disposition, call.call_sub_disposition)
      );

      await updateCallIQSScore({ chatId, callIqsScore: isJunkChat ? null : parsed.iqs, callParameters: parameters, callModelVersion: DEFAULT_GEMINI_MODEL });
      await updateCallRecordingStatus(call.id, 'scored');
      console.log(`[scoring-engine] Scored combined chat+call for ${chatId} → IQS ${isJunkChat ? 'NIL' : parsed.iqs}`);

      try {
        const { runCallPipeline } = await import('@/lib/scoring/call-pipeline');
        await runCallPipeline(call.id);
        console.log(`[scoring-engine] Automatically executed call-pipeline for call ${call.id}`);
      } catch (pipelineErr: any) {
        console.error(`[scoring-engine] Call pipeline trigger failed for call ${call.id}:`, pipelineErr.message);
      }
    } catch (err: any) {
      console.error(`[scoring-engine] Combined IQS scoring failed for call ${call.id}:`, err.message);
    }
  });

  await Promise.allSettled(promises);
}

// ── Core scoring (called from webhook + cron) ────────────────────────────────────
export async function executeScoring(
  conv: ConversationRow,
  agentName: string,
  disposition: string,
  subDisposition: string,
  contactPhone?: string,
): Promise<{ chatId: string; iqs: number; botIqs?: number } | null> {
  const chatId = conv.id;

  // Atomic lock — prevents concurrent duplicate scorings when Robylon fires
  // multiple CLASSIFICATION_UPDATED events before any LLM call completes.
  const acquired = await storeAcquireScoringLock(chatId);
  if (!acquired) {
    console.log(`[scoring-engine] Scoring lock held for chat ${chatId} — skipping duplicate`);
    return null;
  }

  // Build transcript from JSONB array or fall back to plain text if stored differently
  let transcriptMessages: any[] = [];
  if (Array.isArray(conv.transcript)) {
    transcriptMessages = conv.transcript;
  } else if (conv.transcript && typeof conv.transcript === 'object' && Array.isArray((conv.transcript as any).messages)) {
    transcriptMessages = (conv.transcript as any).messages;
  }

  let transcriptText = transcriptFromJsonb(transcriptMessages);
  if (!transcriptText) {
    console.warn(`[scoring-engine] executeScoring: empty transcript for chat ${chatId}`);
    return null;
  }

  // Determine conversation type from stored timed messages
  const timedMessages: TimedMessage[] = transcriptMessages.map((m: any) => ({
    sender: m.sender_type === 'customer' ? 'user'
          : m.sender_type === 'bot'      ? 'bot'
          : (m.sender_name || 'Agent'),
    content: m.content || '',
    timestamp: m.timestamp,
  }));

  const timing = timedMessages.length
    ? analyzeConversationTiming(timedMessages, conv.closed_at ?? undefined)
    : { conversationType: 'agent' as const, frt: undefined, botToTeamSecs: undefined, resolutionTime: undefined, closureTime: undefined };

  let effectiveAgentName = agentName;
  if (!effectiveAgentName && conv.agent_id) {
    try {
      const { getAgentName } = await import('@/lib/robylon/db');
      effectiveAgentName = await getAgentName(conv.agent_id);
    } catch {}
  }
  if (!effectiveAgentName && transcriptMessages.length) {
    const { extractAgentName } = await import('@/lib/scoring/transcript');
    effectiveAgentName = extractAgentName(transcriptMessages);
  }
  if (!effectiveAgentName && conv.raw_payload) {
    const rawName = (
      (conv.raw_payload as any)?.human_agent_info?.name ||
      (conv.raw_payload as any)?.data?.human_agent_info?.name ||
      ''
    ).trim();
    if (rawName) effectiveAgentName = rawName;
  }
  if (!effectiveAgentName && timing.conversationType === 'bot') {
    effectiveAgentName = 'Myra';
  }

  const effectiveTranscript = timing.conversationType === 'bot'
    ? `[BOT-HANDLED CHAT — No human agent involved. Score Opening, Call, Empathy as NA unless the bot explicitly performed them.]\n\n${transcriptText}`
    : transcriptText;

  const config       = await readConfig();
  const scoringModel = resolveScoringModel(config);
  const provider     = scoringModel.provider;
  const geminiKeys   = getIQSGeminiKeys(config);
  const anthropicKey = config.iqsAnthropicApiKey || config.anthropicApiKey;

  // ── Fetch relevant KB chunks to ground the Technical scoring parameter ──────
  const kbContext = await getKbContextForScoring(disposition, subDisposition, transcriptText, config, false);

  let callTranscripts: string[] = [];
  try {
    const calls = await query<any>('SELECT transcript FROM call_recordings WHERE chat_id = $1 ORDER BY called_at ASC', [chatId]);
    callTranscripts = calls.map(c => typeof c.transcript === 'string' ? c.transcript : transcriptFromJsonb(c.transcript)).filter(Boolean);
  } catch (err) {
    console.error(`[scoring-engine] executeScoring error checking calls:`, err);
  }

  const runLeg = async (legType: 'bot' | 'human') => {
    const { system, user } = buildScoringPromptV4(effectiveTranscript, {
      kbContext,
      callTranscripts,
      leg: legType,
      channel: timing.conversationType === 'bot' ? 'bot' : 'human'
    });
    let raw = '';
    if (provider === 'claude' && anthropicKey) {
      const startTime = Date.now();
      const client = new Anthropic({ apiKey: anthropicKey });
      const resp = await client.messages.create({
        model: scoringModel.id, max_tokens: 2000,
        system, messages: [{ role: 'user', content: user }],
      });
      const latencyMs = Date.now() - startTime;
      if (resp.usage) {
        try {
          const { recordTokenUsage } = await import('@/lib/tokens/tracker');
          recordTokenUsage({
            provider: 'anthropic',
            model: scoringModel.id,
            feature: 'quality_scoring',
            inputTokens: resp.usage.input_tokens,
            outputTokens: resp.usage.output_tokens,
            latencyMs,
          });
        } catch {}
      }
      raw = resp.content[0].type === 'text' ? resp.content[0].text : '';
    } else if (geminiKeys.length) {
      raw = await geminiGenerate(
        geminiKeys, scoringModel.provider === 'gemini' ? scoringModel.id : DEFAULT_GEMINI_MODEL,
        [{ role: 'user', parts: [{ text: system + '\n\n' + user }] }],
        { feature: 'quality_scoring' }, 60000,
      );
    } else {
      throw new Error('No LLM API key configured');
    }
    return parseAndScore(raw);
  };

  let botPass: any = null;
  let humanPass: any = null;

  try {
    if (timing.conversationType === 'bot') {
      botPass = await runLeg('bot');
    } else if (timing.conversationType === 'agent') {
      humanPass = await runLeg('human');
    } else {
      botPass = await runLeg('bot');
      humanPass = await runLeg('human');
    }
  } catch (e: any) {
    console.error(`[scoring-engine] LLM generation failed for ${chatId}:`, e);
    return null;
  }

  const modelVersion = provider === 'claude' && anthropicKey ? scoringModel.id : (provider === 'gemini' ? scoringModel.id : DEFAULT_GEMINI_MODEL);

  const convertParameters = (parsed: any): Record<string, IQSParameterResult> => {
    if (!parsed || !parsed.parameters) return {};
    const out: Record<string, IQSParameterResult> = {};
    for (const [k, cell] of Object.entries(parsed.parameters)) {
      const typedCell = cell as any;
      const key = PASCAL_TO_DB[k] || k.toLowerCase();
      out[key] = {
        score: typedCell.score === 1 ? true : typedCell.score === 0 ? false : typedCell.score === 0.5 ? 0.5 : null,
        reasoning: typedCell.comment || ''
      };
    }
    return out;
  };

  const primaryPass = humanPass || botPass;
  if (!primaryPass) return null;

  const isBotOnly = timing.conversationType === 'bot';

  const parameters = isBotOnly ? {} : convertParameters(humanPass || primaryPass);
  const botParameters = botPass ? convertParameters(botPass) : undefined;
  const complianceBorderline = Array.isArray(primaryPass.compliance?.borderline) ? primaryPass.compliance.borderline : [];
  if (complianceBorderline.length > 0) {
    (parameters as any).__borderline_breaches = complianceBorderline;
  }

  const uncertainParameters = primaryPass.review_parameters?.map((p: string) => ({
    parameter: p,
    question: p === 'Compliance'
      ? complianceBorderline.map((b: any) => `${b.type || 'compliance'}: ${b.quote || ''} (${b.note || ''})`).join('; ')
      : (primaryPass.parameters[p]?.comment || '')
  })) || [];

  const noGradeableLeg =
    Object.keys(parameters).length === 0 ||
    Object.values(parameters).every(p => p.score === null);

  const isJunk = Boolean(
    isJunkDisposition(disposition, subDisposition) ||
    isJunkDisposition(conv.tags) ||
    isJunkDisposition((conv.raw_payload as any)?.tags) ||
    isJunkDisposition((conv.raw_payload as any)?.data?.classifications) ||
    isJunkDisposition((conv.raw_payload as any)?.classifications)
  );

  await insertIQSScore({
    chatId,
    iqsScore: (isBotOnly || noGradeableLeg || isJunk) ? null : (humanPass?.iqs_score ?? primaryPass.iqs_score ?? 0),
    parameters,
    modelVersion,
    uncertainParameters,
    botIqsScore: (isBotOnly || botPass) ? (isJunk ? null : (botPass?.iqs_score ?? 0)) : undefined,
    botParameters,
    botModelVersion: botPass ? modelVersion : undefined,
    breaches: primaryPass.breaches?.map((b: any) => `${b.type}: ${b.quote}`),
    answerChanges: primaryPass.answer_changes?.map((b: any) => `${b.type}: ${b.quote}`),
    unrelatedCallFlag: primaryPass.unrelated_call_flag
  });

  const effectiveIqs = (isBotOnly || noGradeableLeg || isJunk) ? null : (humanPass?.iqs_score ?? primaryPass.iqs_score ?? null);
  const bifurcationInfo = classifyChatCsat(
    disposition,
    subDisposition,
    effectiveIqs,
    conv.csat_label,
    config
  );

  // Update timing and CSAT bifurcation on conversation row
  await upsertConversation({
    id: chatId,
    conversationType: timing.conversationType,
    frtSeconds: timing.frt ?? null,
    botToTeamSeconds: timing.botToTeamSecs ?? null,
    resolutionSeconds: timing.resolutionTime ?? null,
    csatBifurcation: bifurcationInfo.bifurcation,
    bifurcatedCsatLabel: bifurcationInfo.bifurcatedCsatLabel,
  });

  // Await AI CSAT explanation if this chat already has a Bad / Could Be Better rating so serverless runtimes don't drop it early
  if (conv.csat_label === 'bad' || conv.csat_label === 'could_be_better' || conv.csat_score === 1 || conv.csat_score === 3) {
    try {
      const { maybeTagCsatReasonInBackground } = await import('@/lib/csat-reason-ai');
      await maybeTagCsatReasonInBackground(chatId);
    } catch {}
  }

  const finalAgentName = effectiveAgentName;
  console.log(`[scoring-engine] Scored chat ${chatId} → IQS ${isJunk ? 'NIL' : `${primaryPass.iqs_score}%`} type=${timing.conversationType}`);

  // Resolve TL name directly via agent_id or agent name
  let resolvedTlName: string | undefined;
  if (conv.agent_id) {
    try {
      const { getAgentTLById } = await import('@/lib/robylon/db');
      resolvedTlName = (await getAgentTLById(conv.agent_id)) || undefined;
    } catch {}
  }
  if (!resolvedTlName && finalAgentName) {
    try {
      const { getAgentTLByName } = await import('@/lib/robylon/db');
      resolvedTlName = (await getAgentTLByName(finalAgentName)) || undefined;
    } catch {}
  }

  // Audit: log every scoring event for full traceability
  storeAppendAuditEntry({
    id: crypto.randomUUID(),
    action: 'bot_scored',
    chatId,
    actorEmail: 'bot',
    actorRole: 'system',
    ts: new Date().toISOString(),
    meta: { iqs: isJunk ? null : primaryPass.iqs_score, agentName: finalAgentName, model: modelVersion },
  }).catch(() => {});

  // ── Slack + Sheet alert — deduplicated via KV (suppressed for junk interactions) ─────
  if (!isJunk) {
    await fireQualityAlert({
      chatId,
      agentName:           finalAgentName,
      tlName:              resolvedTlName,
      contactPhone,
      scores:              Object.fromEntries(Object.entries(parameters).map(([k,v]) => [k, String(v.score)])),
      reasoning:           Object.fromEntries(Object.entries(parameters).map(([k,v]) => [k, v.reasoning])),
      iqs:                 primaryPass.iqs_score || 0,
      disposition,
      subDisposition,
      uncertainParameters,
      breaches:            primaryPass.breaches,
      complianceFlag:      primaryPass.compliance_flag || !!(primaryPass.breaches && primaryPass.breaches.length > 0),
      conversationType:    timing.conversationType,
      isBot:               timing.conversationType === 'bot',
    }).catch(err => console.error('[scoring-engine] fireQualityAlert error:', err));
  }

  // BOT flag channel alert: only for pure bot chats that were not transferred and not junk
  if (!isJunk && botParameters && timing.conversationType === 'bot') {
    await fireBotQualityAlert({
      chatId,
      agentName:           finalAgentName,
      contactPhone,
      scores:              Object.fromEntries(Object.entries(botParameters).map(([k,v]) => [k, String(v.score)])),
      reasoning:           Object.fromEntries(Object.entries(botParameters).map(([k,v]) => [k, v.reasoning])),
      iqs:                 botPass?.iqs_score ?? undefined,
      disposition,
      subDisposition,
      conversationType:    'bot',
      isTransferred:       false,
      transcript:          transcriptText,
    }).catch(err => console.error('[scoring-engine] fireBotQualityAlert error:', err));
  }

  return { 
    chatId, 
    iqs: isJunk ? (null as any) : (primaryPass.iqs_score || 0),
    botIqs: isJunk ? null : (botPass && humanPass ? (botPass.iqs_score || 0) : undefined)
  };
}
