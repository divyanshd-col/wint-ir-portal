/**
 * POST /api/webhooks/call
 *
 * Receives call recording webhooks (e.g. CC_VOICE_CALL_COMPLETE from Robylon).
 * Expected payload:
 *   { call_id, chat_id?, recording_url, agent_name?, duration_seconds?, called_at?, customer_phone? }
 *
 * Processing (fire-and-forget after 202):
 *   1. Fetch audio → Gemini multimodal transcription → INSERT call_recordings (status='pending_link')
 *   2. Count interruptions/dead_air → UPDATE call_recordings metrics
 *
 * Scoring does NOT happen here. It fires from the chat webhook when TICKET_CLOSED
 * links this call to a chat and both transcript + disposition are available.
 *
 * Auth: Authorization: Bearer <WEBHOOK_SECRET>  OR  ?secret=<WEBHOOK_SECRET>
 */

import { NextRequest, NextResponse } from 'next/server';
import { readConfig } from '@/lib/config';
import { callGeminiForCall, getIQSGeminiKeys } from '@/lib/gemini';
import { logFailure, recordItemFailure, recordItemSuccess } from '@/lib/system-health/logger';
import {
  CALL_TRANSCRIPTION_PROMPT,
  buildCallTranscriptionPrompt,
  parseTranscriptionResponse,
  extractDurationFromTranscript,
} from '@/lib/call-quality';
import { verifyAndFixCxSpeakerLabels } from '@/lib/cx/speaker-diarization';
import {
  storeHasProcessedEvent,
  storeMarkProcessedEvent,
} from '@/lib/store';
import {
  upsertAgent,
  upsertContact,
  insertCallRecording,
  updateCallRecordingMetrics,
  findClosedConversationForCall,
  linkCallToChat,
  saveRobylonWebhookPayload,
} from '@/lib/robylon/db';

// ── Auth ──────────────────────────────────────────────────────────────────────
function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) return true;
  const header = req.headers.get('authorization') ?? '';
  if (header === `Bearer ${secret}`) return true;
  const url = new URL(req.url);
  if (url.searchParams.get('secret') === secret) return true;
  return false;
}

// ── Determine MIME type from URL ──────────────────────────────────────────────
function mimeFromUrl(url: string): string {
  const u = url.toLowerCase().split('?')[0];
  if (u.endsWith('.mp3'))  return 'audio/mpeg';
  if (u.endsWith('.wav'))  return 'audio/wav';
  if (u.endsWith('.m4a'))  return 'audio/mp4';
  if (u.endsWith('.ogg'))  return 'audio/ogg';
  if (u.endsWith('.flac')) return 'audio/flac';
  return 'audio/mpeg';
}

// ── Main async processing ─────────────────────────────────────────────────────
async function processCallWebhook(body: any): Promise<void> {
  const callId        = String(body.call_id || `call_${Date.now()}`);
  const chatId        = body.chat_id ? String(body.chat_id) : null;
  const recordingUrl  = body.recording_url || body.recording_link || body.data?.recording_url || '';
  const agentName = String(
    body.human_agent_info?.name ||
    body.data?.human_agent_info?.name ||
    body.agent_name ||
    body.data?.agent_name ||
    ''
  );
  const agentEmail = String(
    body.human_agent_info?.email ||
    body.data?.human_agent_info?.email ||
    body.agent_email ||
    body.data?.agent_email ||
    ''
  );
  const durationSeconds = body.duration_seconds ? Number(body.duration_seconds) : null;
  const calledAt      = body.called_at || body.timestamp || new Date().toISOString();
  const customerPhone = body.customer_phone || body.phone || body.requester_info?.phone_number || undefined;

  if (!recordingUrl) {
    console.warn(`[call-webhook] call_id=${callId} has no recording_url — skipping`);
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'webhook_payload',
      severity: 'warn',
      entityType: 'call',
      entityId: callId,
      errorCode: 'MISSING_RECORDING_URL',
      errorMessage: `Call webhook ${callId} arrived without recording_url.`,
      suggestedAction: 'Check Robylon call webhook configuration for recording_url.',
      notifySlack: true,
    });
    return;
  }

  if (!agentName && !agentEmail) {
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'webhook_payload',
      severity: 'warn',
      entityType: 'call',
      entityId: callId,
      errorCode: 'MISSING_AGENT_NAME',
      errorMessage: `Call webhook ${callId} arrived without agent_name or agent_email.`,
      suggestedAction: 'Check agent mapping in Robylon.',
      notifySlack: true,
    });
  }

  const [agentId, contactId] = await Promise.all([
    (agentName || agentEmail) ? upsertAgent(agentName, agentEmail) : Promise.resolve(null),
    upsertContact(customerPhone),
  ]);

  // Store placeholder row immediately with raw_payload so call is tracked even if transcription fails
  await insertCallRecording({
    id: callId,
    chatId,
    agentId,
    contactId,
    recordingUrl,
    durationSeconds,
    calledAt,
    rawPayload: body,
  });

  // ── STEP 1: Fetch audio → Gemini transcription ─────────────────────────────
  let audioBase64 = '';
  let mimeType = mimeFromUrl(recordingUrl);
  try {
    const audioRes = await fetch(recordingUrl);
    if (!audioRes.ok) throw new Error(`HTTP ${audioRes.status}`);
    const contentType = audioRes.headers.get('content-type');
    if (contentType) mimeType = contentType.split(';')[0].trim() || mimeType;
    audioBase64 = Buffer.from(await audioRes.arrayBuffer()).toString('base64');
  } catch (err: any) {
    console.error(`[call-webhook] Failed to fetch audio for call ${callId}:`, err.message);
    await recordItemFailure({
      source: 'webhook:call',
      domain: 'cx',
      entityType: 'cx_call',
      entityId: callId,
      err: new Error(`Failed to fetch recording (${recordingUrl}): ${err?.message || err}`),
      defaultCategory: 'recording_download',
    });
    return;
  }

  const config = await readConfig();
  const geminiKeys = getIQSGeminiKeys(config);
  if (!geminiKeys.length) {
    console.error('[call-webhook] No Gemini API key configured — cannot transcribe');
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'ai_scoring',
      severity: 'critical',
      entityType: 'call',
      entityId: callId,
      errorCode: 'GEMINI_KEY_MISSING',
      errorMessage: 'No Gemini API key configured — cannot transcribe call.',
      suggestedAction: 'Configure Gemini API key in portal Settings or environment.',
      notifySlack: true,
    });
    return;
  }

  let transcriptionRaw = '';
  const transcriptionPrompt = agentName
    ? `${buildCallTranscriptionPrompt(agentName)}\n\n${CALL_TRANSCRIPTION_PROMPT.split('TRANSCRIPTION RULES')[1] ? '══════════════════════════════════════════\nTRANSCRIPTION RULES' + CALL_TRANSCRIPTION_PROMPT.split('TRANSCRIPTION RULES')[1] : ''}`
    : CALL_TRANSCRIPTION_PROMPT;
  try {
    transcriptionRaw = await callGeminiForCall(
      geminiKeys,
      [{
        parts: [
          { inline_data: { mime_type: mimeType, data: audioBase64 } },
          { text: transcriptionPrompt },
        ],
      }],
      undefined,
      270_000,
    );
  } catch (err: any) {
    console.error(`[call-webhook] Transcription failed for call ${callId}:`, err.message);
    await recordItemFailure({
      source: 'webhook:call',
      domain: 'cx',
      entityType: 'cx_call',
      entityId: callId,
      err,
      defaultCategory: 'ai_scoring',
    });
    return;
  }

  await recordItemSuccess('cx_call', callId);

  const parsedResp = parseTranscriptionResponse(transcriptionRaw);
  const language = parsedResp.language;
  let segments = parsedResp.segments;
  if (segments.length >= 2) {
    const turnOnly = segments.filter(s => s.type === 'speech' || s.speaker);
    const verified = await verifyAndFixCxSpeakerLabels(turnOnly as any, {
      agentName,
      callId,
      geminiKeys,
    });
    if (verified.swapped) {
      let turnIdx = 0;
      segments = segments.map((s) => {
        if (s.type === 'speech' || s.speaker) {
          const updated = verified.turns[turnIdx++];
          return { ...s, speaker: updated.speaker as any };
        }
        return s;
      });
    }
  }
  console.log(`[call-webhook] Transcribed call ${callId} → ${segments.length} segments (${language})`);

  await insertCallRecording({
    id: callId,
    chatId,
    agentId,
    contactId,
    recordingUrl,
    durationSeconds: durationSeconds ?? extractDurationFromTranscript(segments),
    calledAt,
    language,
    transcript: segments,
    rawPayload: body,
  });

  // ── STEP 2: Derive metrics, advance status to pending_link ─────────────────
  const interruptionCount = segments.filter(s => s.type === 'interruption').length;
  const deadAirCount      = segments.filter(s => s.type === 'dead_air').length;

  // If no chatId from payload, check if the ticket already closed while transcription
  // was in progress (race condition: TICKET_CLOSED fires before call recording exists).
  let resolvedChatId = chatId;
  if (!resolvedChatId && contactId) {
    const conv = await findClosedConversationForCall(contactId, calledAt, agentId);
    if (conv) {
      resolvedChatId = conv.id;
      await linkCallToChat(callId, resolvedChatId);
      console.log(`[call-webhook] Late-linked call ${callId} → chat ${resolvedChatId} (ticket closed during transcription)`);
    }
  }

  await updateCallRecordingMetrics({
    id: callId,
    interruptionCount,
    deadAirCount,
    status: resolvedChatId ? 'linked' : 'pending_link',
  });

  console.log(`[call-webhook] Stored call ${callId} — interruptions=${interruptionCount} dead_air=${deadAirCount} status=${resolvedChatId ? 'linked' : 'pending_link'}`);
  // Scoring fires from the chat webhook at TICKET_CLOSED / CLASSIFICATION_UPDATED.
}

// ── Route handler ─────────────────────────────────────────────────────────────
export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'webhook',
      errorCode: 'INVALID_JSON',
      errorMessage: 'Call webhook received invalid JSON.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const callId = String(body.call_id || '');
  const eventId = body.event_id || (callId || null);

  // Persist the raw payload first; if that fails answer 500 so Robylon retries (see saveRobylonWebhookPayload).
  try {
    await saveRobylonWebhookPayload({
      source: 'call',
      eventType: body?.event_type || 'CC_VOICE_CALL_COMPLETE',
      eventId: eventId ? String(eventId) : null,
      chatId: body?.chat_id ? String(body.chat_id) : (callId || null),
      payload: body,
    });
  } catch (err: any) {
    console.error(`[call-webhook] Failed to store payload for call ${callId}:`, err?.message || err);
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'webhook_save',
      severity: 'critical',
      entityType: 'call',
      entityId: callId || undefined,
      errorCode: 'WEBHOOK_SAVE_FAILED',
      errorMessage: `Failed to store call payload: ${err?.message || err}`,
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Failed to store payload' }, { status: 500 });
  }

  if (!callId) {
    await logFailure({
      source: 'webhook:call',
      domain: 'cx',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'call',
      errorCode: 'MISSING_CALL_ID',
      errorMessage: 'Call webhook payload missing call_id.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'call_id required' }, { status: 400 });
  }

  if (await storeHasProcessedEvent(`call_${eventId}`)) {
    console.log(`[call-webhook] Duplicate event ${eventId} — skipped`);
    return NextResponse.json({ ok: true, duplicate: true });
  }
  await storeMarkProcessedEvent(`call_${eventId}`);

  processCallWebhook(body).catch(err =>
    console.error(`[call-webhook] processCallWebhook error for ${callId}:`, err),
  );

  return NextResponse.json({ ok: true, call_id: callId, status: 'processing' }, { status: 202 });
}
