import { NextRequest, NextResponse } from 'next/server';
import { waitUntil } from '@vercel/functions';
import { savePcgWebhookPayload } from '@/lib/pcg/db';
import { ingestDoubleTickPayload, closeInactivePcgConversations } from '@/lib/pcg/doubletick';
import { isDoubleTickCallPayload, upsertDoubleTickCallRecording } from '@/lib/pcg/doubletick-calls';
import { logFailure } from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * DoubleTick Webhook / Ingestion Route
 * POST /api/webhooks/doubletick
 *
 * 1. Dumps incoming DoubleTick chat JSON payloads directly into `pcg_webhook_payloads`
 *    with source='doubletick' and channel='whatsapp'.
 * 2. Parses and threads messages into `pcg_conversations` in real-time.
 *
 * Auth Verification:
 *  - Checks Authorization: Bearer <DOUBLETICK_WEBHOOK_SECRET>
 *  - Or URL query parameter ?secret=<DOUBLETICK_WEBHOOK_SECRET>
 */

function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.DOUBLETICK_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET;
  if (!secret) {
    // If no secret is set yet in env, accept with warning for initial setup
    return true;
  }
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader === `Bearer ${secret}`) return true;
  const url = new URL(req.url);
  if (url.searchParams.get('secret') === secret) return true;
  return false;
}

function sanitizeHeaders(req: NextRequest): Record<string, string> {
  const headersObj: Record<string, string> = {};
  req.headers.forEach((val, key) => {
    // Exclude sensitive credentials to prevent leaks in database logs
    const lowerKey = key.toLowerCase();
    if (lowerKey !== 'authorization' && lowerKey !== 'cookie' && lowerKey !== 'x-api-key') {
      headersObj[key] = val;
    }
  });
  return headersObj;
}

export async function GET() {
  return NextResponse.json({
    status: 'online',
    message: 'DoubleTick Webhook Ingestion Endpoint is active and listening for POST requests.',
    endpoint: '/api/webhooks/doubletick',
    supportedMethod: 'POST',
  }, { status: 200 });
}

export async function POST(req: NextRequest) {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid webhook secret' }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    await logFailure({
      source: 'webhook:doubletick',
      domain: 'pcg',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'webhook',
      errorCode: 'INVALID_JSON',
      errorMessage: 'DoubleTick webhook received invalid or empty JSON body.',
      suggestedAction: 'Check DoubleTick webhook payload configuration.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Invalid or empty JSON body' }, { status: 400 });
  }

  if (!body || (typeof body !== 'object' && !Array.isArray(body))) {
    await logFailure({
      source: 'webhook:doubletick',
      domain: 'pcg',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'webhook',
      errorCode: 'INVALID_PAYLOAD',
      errorMessage: 'DoubleTick webhook payload was not a JSON object or array.',
      suggestedAction: 'Check DoubleTick webhook payload format.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Payload must be a JSON object or array' }, { status: 400 });
  }

  // Safely extract Chat ID and Event ID from either array or object payload
  let chatId: string | null = null;
  let eventId: string | null = null;

  const target = Array.isArray(body) ? (body[0] || {}) : body;
  const headers = sanitizeHeaders(req);

  // 0. Route DoubleTick Call Events (PSTN & WhatsApp Voice) to `pcg_call_recordings`
  if (isDoubleTickCallPayload(target)) {
    const callId = target.callId ? String(target.callId).trim() : null;
    const callChatId = target.chatId ? String(target.chatId).trim() : callId;
    const eventType = String(target.event || 'CALL_EVENT').toUpperCase();
    const channelName = String(target.channel || 'call').toLowerCase();

    try {
      await savePcgWebhookPayload({
        source: 'doubletick',
        channel: channelName,
        eventType,
        eventId: callId,
        chatId: callChatId,
        payload: body,
        headers,
      });
    } catch (err: any) {
      console.error('[doubletick-webhook] Failed to store raw call payload:', err?.message || err);
      await logFailure({
        source: 'webhook:doubletick',
        domain: 'pcg',
        category: 'webhook_save',
        severity: 'critical',
        entityType: 'call',
        entityId: callId || undefined,
        errorCode: 'WEBHOOK_SAVE_FAILED',
        errorMessage: `Failed to store DoubleTick call payload: ${err?.message || err}`,
        suggestedAction: 'Check Postgres connectivity and pcg_webhook_payloads table.',
        notifySlack: true,
      });
      return NextResponse.json({ error: 'Failed to store payload' }, { status: 500 });
    }

    try {
      const saved = await upsertDoubleTickCallRecording(target);

      // Automatically trigger AI evaluation in the background when a call ends with a recording
      // (or on missed/rejected calls so they are classified immediately), without blocking webhook response.
      const shouldAutoEvaluate =
        (saved.event === 'CALL_ENDED' && saved.hasRecording) ||
        saved.event === 'CALL_MISSED' ||
        saved.event === 'CALL_REJECTED';

      if (shouldAutoEvaluate) {
        try {
          waitUntil(
            (async () => {
              try {
                const { runPcgCallPipeline } = await import('@/lib/scoring/pcg-pipeline');
                await runPcgCallPipeline(saved.callId);
                console.log(`[doubletick-webhook] Auto-evaluation finished for call ${saved.callId}`);
              } catch (pipeErr: any) {
                console.error(`[doubletick-webhook] Auto-evaluation failed for call ${saved.callId}:`, pipeErr?.message || pipeErr);
              }
            })()
          );
        } catch {
          // Fallback outside Vercel runtime
          import('@/lib/scoring/pcg-pipeline')
            .then(({ runPcgCallPipeline }) => runPcgCallPipeline(saved.callId))
            .catch(() => {});
        }
      }

      return NextResponse.json({
        success: true,
        type: 'call',
        source: 'doubletick',
        event: saved.event,
        callId: saved.callId,
        hasRecording: saved.hasRecording,
        autoEvaluating: shouldAutoEvaluate,
        receivedAt: new Date().toISOString(),
      }, { status: 200 });
    } catch (err: any) {
      console.error('[doubletick-webhook] Failed to upsert DoubleTick call recording:', err?.message || err);
      await logFailure({
        source: 'webhook:doubletick',
        domain: 'pcg',
        category: 'db_error',
        severity: 'error',
        entityType: 'call',
        entityId: callId || undefined,
        errorCode: 'DOUBLETICK_CALL_UPSERT_FAILED',
        errorMessage: `Failed to upsert DoubleTick call recording: ${err?.message || err}`,
        suggestedAction: 'Inspect DoubleTick call payload and pcg_call_recordings schema.',
        notifySlack: true,
      });
      return NextResponse.json({ error: 'Failed to save DoubleTick call recording' }, { status: 500 });
    }
  }

  chatId = target['Chat ID'] || target['chatId'] || target['chat_id'] || target.dtCustomerId || target.customerId || target.to || target.from || null;
  eventId = target['Message ID'] || target['messageId'] || target['message_id'] || target.dtMessageId || target.id || null;

  const safeChatId = chatId ? String(chatId).trim() : null;
  const safeEventId = eventId ? String(eventId).trim() : null;

  // 1. Instantly store raw payload into pcg_webhook_payloads (data safety)
  try {
    await savePcgWebhookPayload({
      source: 'doubletick',
      channel: 'whatsapp',
      eventType: 'CHAT_EXPORT',
      eventId: safeEventId,
      chatId: safeChatId,
      payload: body,
      headers: headers,
    });
  } catch (err: any) {
    // Not stored: answer 500 so DoubleTick can retry rather than lose the export.
    console.error('[doubletick-webhook] Failed to store raw payload:', err?.message || err);
    await logFailure({
      source: 'webhook:doubletick',
      domain: 'pcg',
      category: 'webhook_save',
      severity: 'critical',
      entityType: 'chat',
      entityId: safeChatId || undefined,
      errorCode: 'WEBHOOK_SAVE_FAILED',
      errorMessage: `Failed to store DoubleTick payload: ${err?.message || err}`,
      suggestedAction: 'Check Postgres connectivity and pcg_webhook_payloads table.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Failed to store payload' }, { status: 500 });
  }

  // 2. Parse & Thread messages into `pcg_conversations` table
  let ingestedCount = 0;
  try {
    const res = await ingestDoubleTickPayload(body);
    ingestedCount = res?.ingestedCount || 0;
    if (ingestedCount === 0) {
      await logFailure({
        source: 'webhook:doubletick',
        domain: 'pcg',
        category: 'webhook_payload',
        severity: 'warn',
        entityType: 'chat',
        entityId: safeChatId || undefined,
        errorCode: 'MISSING_MESSAGE_TEXT',
        errorMessage: 'DoubleTick webhook payload produced 0 ingested messages (missing text or unparseable format).',
        suggestedAction: 'Inspect raw payload in pcg_webhook_payloads for this chatId.',
        notifySlack: true,
      });
    }
  } catch (err: any) {
    console.error('[doubletick-webhook] Failed to ingest into pcg_conversations:', err?.message || err);
    await logFailure({
      source: 'webhook:doubletick',
      domain: 'pcg',
      category: 'webhook_save',
      severity: 'error',
      entityType: 'chat',
      entityId: safeChatId || undefined,
      errorCode: 'INGEST_FAILED',
      errorMessage: `Failed to ingest DoubleTick chat: ${err?.message || err}`,
      suggestedAction: 'Check pcg_conversations schema and DoubleTick parser.',
      notifySlack: true,
    });
  }

  // 3. Background maintenance: sweep and close any conversations inactive >= 48 hours
  try {
    waitUntil(
      closeInactivePcgConversations().catch((err: any) => {
        console.warn('[doubletick-webhook] Background inactive conversation closure warning:', err?.message || err);
      })
    );
  } catch {
    closeInactivePcgConversations().catch(() => {});
  }

  return NextResponse.json({
    success: true,
    message: 'DoubleTick payload ingested successfully',
    channel: 'doubletick',
    chatId: safeChatId,
    recordCount: Array.isArray(body) ? body.length : 1,
    conversationsIngested: ingestedCount,
    receivedAt: new Date().toISOString(),
  }, { status: 200 });
}
