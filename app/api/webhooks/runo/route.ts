import { NextRequest, NextResponse, after } from 'next/server';
import { savePcgWebhookPayload } from '@/lib/pcg/db';
import { query } from '@/lib/cx/db';
import { isPcgExcludedInternalPhone } from '@/lib/pcg/excluded-numbers';
import { logFailure, recordItemFailure, recordItemSuccess } from '@/lib/system-health/logger';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Runo PCG Call Webhook / Ingestion Route
 * POST /api/webhooks/runo
 *
 * Dedicated endpoint for Runo PCG call events & S3 recording URL webhooks.
 * Stores raw payloads into `pcg_webhook_payloads` (source='runo', channel='call')
 * and populates the dedicated `pcg_call_recordings` table.
 */

function isAuthorised(req: NextRequest): boolean {
  const secret = process.env.RUNO_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET;
  if (!secret) return true;
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader === `Bearer ${secret}`) return true;
  const url = new URL(req.url);
  if (url.searchParams.get('secret') === secret) return true;
  return false;
}

function parseEpochTime(val: any): string | null {
  if (!val) return null;
  const num = Number(val);
  if (isNaN(num) || num <= 0) return null;
  // Handle both epoch seconds (10 digits) and milliseconds (13 digits)
  const ms = num < 1e11 ? num * 1000 : num;
  return new Date(ms).toISOString();
}

function sanitizeHeaders(req: NextRequest): Record<string, string> {
  const headersObj: Record<string, string> = {};
  req.headers.forEach((val, key) => {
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
    provider: 'runo',
    message: 'Runo PCG Call Ingestion Endpoint is active and listening for POST requests.',
    endpoint: '/api/webhooks/runo',
    supportedMethod: 'POST',
  }, { status: 200 });
}

function extractCallCategory(body: any): string | null {
  if (!body || typeof body !== 'object') return null;

  // 1. Direct keys
  const direct =
    body.callCategory ||
    body.call_category ||
    body['Call Category'] ||
    body['callCategory'] ||
    body['call_category'] ||
    body.call_type_category ||
    body.category ||
    body.disposition ||
    body['Disposition'] ||
    body['Status'] ||
    body.sub_status ||
    body['Sub Status'] ||
    body.callStatus ||
    body.interactionStatus;
  if (direct && typeof direct === 'string' && direct.trim()) {
    const dTrimmed = direct.trim();
    // Ignore generic technical/dialer status codes
    const genericStatuses = ['success', 'ok', 'failed', 'error', 'completed', 'answered', 'unanswered', 'busy'];
    if (!genericStatuses.includes(dTrimmed.toLowerCase())) {
      return dTrimmed;
    }
  }

  // Also check body.status if it matches a known status/category
  if (body.status && typeof body.status === 'string') {
    const sTrimmed = body.status.trim();
    const genericStatuses = ['success', 'ok', 'failed', 'error', 'completed', 'answered', 'unanswered', 'busy'];
    if (!genericStatuses.includes(sTrimmed.toLowerCase())) {
      return sTrimmed;
    }
  }

  // 2. Nested containers (crmFields, customFields, fields, data, interactionDetails)
  const containers = [
    body.crmFields,
    body.crm_fields,
    body.customFields,
    body.custom_fields,
    body.interactionDetails,
    body.interaction_details,
    body.fields,
    body.data,
  ];

  for (const c of containers) {
    if (c && typeof c === 'object') {
      const val =
        c['Call Category'] ||
        c.callCategory ||
        c.call_category ||
        c.category ||
        c['call category'] ||
        c['Status'] ||
        c.status ||
        c['Disposition'] ||
        c.disposition;
      if (val && typeof val === 'string' && val.trim()) {
        const vTrimmed = val.trim();
        const genericStatuses = ['success', 'ok', 'failed', 'error', 'completed', 'answered', 'unanswered', 'busy'];
        if (!genericStatuses.includes(vTrimmed.toLowerCase())) {
          return vTrimmed;
        }
      }
    }
  }

  // 3. Match against known Runo status/category options (case-insensitive substring/match)
  const knownCategories = [
    // Options configured in Runo (per user screenshot)
    'General Query',
    'Other Query',
    '13 call',
    'Rm Introduction',
    // Options previously referenced
    'General / Support Calls',
    '13% Club / Pitching Calls',
    'Upselling Calls',
  ];

  for (const val of Object.values(body)) {
    if (typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      const matched = knownCategories.find(k => k.toLowerCase() === trimmed.toLowerCase());
      if (matched) return matched;
      if (trimmed.toLowerCase().includes('general query')) return 'General Query';
      if (trimmed.toLowerCase().includes('other query')) return 'Other Query';
      if (trimmed.toLowerCase().includes('13 call') || trimmed.toLowerCase().includes('13%')) return '13 call';
      if (trimmed.toLowerCase().includes('rm introduction') || trimmed.toLowerCase().includes('introduction')) return 'Rm Introduction';
      if (trimmed.toLowerCase().includes('pitching')) return '13% Club / Pitching Calls';
      if (trimmed.toLowerCase().includes('upselling')) return 'Upselling Calls';
    }
  }

  return null;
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
      source: 'webhook:runo',
      domain: 'pcg',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'webhook',
      errorCode: 'INVALID_JSON',
      errorMessage: 'Runo webhook received invalid or empty JSON body.',
      suggestedAction: 'Check Runo webhook configuration.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Invalid or empty JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object') {
    await logFailure({
      source: 'webhook:runo',
      domain: 'pcg',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'webhook',
      errorCode: 'INVALID_PAYLOAD',
      errorMessage: 'Runo webhook payload must be a JSON object.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Payload must be a JSON object' }, { status: 400 });
  }

  const callId = String(body.callId || body.call_id || body.id || '').trim();
  if (!callId) {
    await logFailure({
      source: 'webhook:runo',
      domain: 'pcg',
      category: 'webhook_payload',
      severity: 'error',
      entityType: 'call',
      errorCode: 'MISSING_CALL_ID',
      errorMessage: 'Runo webhook payload is missing required field: callId.',
      suggestedAction: 'Check Runo webhook field mapping for callId.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Missing required field: callId' }, { status: 400 });
  }

  const recordingUrl = body.recordingUrl || body.recording_url || null;
  const callType = body.type || body.call_type || (recordingUrl ? 'audio_recording' : 'call_event');
  const headers = sanitizeHeaders(req);
  const callCategory = extractCallCategory(body);

  // 1. Instantly store raw payload into pcg_webhook_payloads
  try {
    await savePcgWebhookPayload({
      source: 'runo',
      channel: 'call',
      eventType: callType.toUpperCase(),
      eventId: callId,
      chatId: callId,
      payload: body,
      headers: headers,
    });
  } catch (err: any) {
    // Not stored: answer 500 so Runo can retry rather than lose the call event.
    console.error('[runo-webhook] Failed to store raw payload:', err?.message || err);
    await logFailure({
      source: 'webhook:runo',
      domain: 'pcg',
      category: 'webhook_save',
      severity: 'critical',
      entityType: 'call',
      entityId: callId,
      errorCode: 'WEBHOOK_SAVE_FAILED',
      errorMessage: `Failed to store Runo payload: ${err?.message || err}`,
      suggestedAction: 'Check Postgres connectivity and pcg_webhook_payloads table.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Failed to store payload' }, { status: 500 });
  }

  // 2. Process & Upsert into dedicated `pcg_call_recordings` table
  try {
    const callerId = body.callerId ? String(body.callerId).trim() : null;
    const calledBy = body.calledBy ? String(body.calledBy).trim() : null;
    const agentName = body.name ? String(body.name).trim() : null;
    const customerId = body.customerId ? String(body.customerId).trim() : null;
    const phoneNumber = body.phoneNumber ? String(body.phoneNumber).trim() : null;
    const userPhone = body.userPhone ? String(body.userPhone).trim() : null;
    const processId = body.processId ? String(body.processId).trim() : null;
    const tag = body.tag ? String(body.tag).trim() : null;
    const duration = body.duration != null ? Math.max(0, parseInt(body.duration, 10) || 0) : 0;
    const startTime = parseEpochTime(body.startTime);
    const createdAtTime = parseEpochTime(body.createdAt);

    // Identify if call is from a known internal excluded number or an unverified unanswered non-client
    const isInternalExcluded = isPcgExcludedInternalPhone(phoneNumber);
    const isUnanswered = (duration === 0) || tag === 'unanswered' || callType === 'missed';
    let determinedCallNature = isInternalExcluded ? 'non_client' : 'client';
    if (!isInternalExcluded && isUnanswered) {
      if (customerId) {
        determinedCallNature = 'client';
      } else if (phoneNumber) {
        const cleanPhone = phoneNumber.replace(/\+/g, '').trim();
        const contactCheck = await query(`SELECT 1 FROM contacts WHERE phone = $1 LIMIT 1`, [cleanPhone]);
        determinedCallNature = contactCheck.length > 0 ? 'client' : 'non_client';
      } else {
        determinedCallNature = 'non_client';
      }
    }
    const effectiveCallCategory = isInternalExcluded ? 'internal_personal' : callCategory;
    const effectiveExclusionReason = isInternalExcluded ? 'Internal company number' : null;
    const effectiveCategorySource = isInternalExcluded ? 'internal_number_rule' : null;

    if (recordingUrl) {
      // Audio Recording URL Payload (can also include duration, calledBy, etc.)
      await query(`
        INSERT INTO pcg_call_recordings (
          call_id, source, recording_url, call_category, raw_payload,
          caller_id, called_by, agent_name, customer_id, phone_number,
          user_phone, process_id, call_type, tag, duration_seconds,
          start_time, created_at_time, call_nature, exclusion_reason, category_source
        )
        VALUES ($1, 'runo', $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
        ON CONFLICT (call_id) DO UPDATE SET
          source           = 'runo',
          recording_url    = EXCLUDED.recording_url,
          call_category    = CASE WHEN EXCLUDED.category_source = 'internal_number_rule' THEN 'internal_personal' ELSE COALESCE(EXCLUDED.call_category, pcg_call_recordings.call_category) END,
          caller_id        = COALESCE(EXCLUDED.caller_id, pcg_call_recordings.caller_id),
          called_by        = COALESCE(EXCLUDED.called_by, pcg_call_recordings.called_by),
          agent_name       = COALESCE(EXCLUDED.agent_name, pcg_call_recordings.agent_name),
          customer_id      = COALESCE(EXCLUDED.customer_id, pcg_call_recordings.customer_id),
          phone_number     = COALESCE(EXCLUDED.phone_number, pcg_call_recordings.phone_number),
          user_phone       = COALESCE(EXCLUDED.user_phone, pcg_call_recordings.user_phone),
          process_id       = COALESCE(EXCLUDED.process_id, pcg_call_recordings.process_id),
          call_type        = COALESCE(NULLIF(EXCLUDED.call_type, 'call_event'), pcg_call_recordings.call_type),
          tag              = COALESCE(EXCLUDED.tag, pcg_call_recordings.tag),
          duration_seconds = CASE WHEN EXCLUDED.duration_seconds > 0 THEN EXCLUDED.duration_seconds ELSE pcg_call_recordings.duration_seconds END,
          start_time       = COALESCE(EXCLUDED.start_time, pcg_call_recordings.start_time),
          created_at_time  = COALESCE(EXCLUDED.created_at_time, pcg_call_recordings.created_at_time),
          raw_payload      = pcg_call_recordings.raw_payload || EXCLUDED.raw_payload,
          call_nature      = CASE WHEN EXCLUDED.category_source = 'internal_number_rule' THEN 'non_client' ELSE COALESCE(pcg_call_recordings.call_nature, EXCLUDED.call_nature) END,
          exclusion_reason = COALESCE(EXCLUDED.exclusion_reason, pcg_call_recordings.exclusion_reason),
          category_source  = COALESCE(EXCLUDED.category_source, pcg_call_recordings.category_source),
          updated_at       = NOW()
      `, [
        callId,
        String(recordingUrl).trim(),
        effectiveCallCategory,
        JSON.stringify(body),
        callerId,
        calledBy,
        agentName,
        customerId,
        phoneNumber,
        userPhone,
        processId,
        callType,
        tag,
        duration,
        startTime,
        createdAtTime,
        determinedCallNature,
        effectiveExclusionReason,
        effectiveCategorySource,
      ]);

      console.log(`[runo-webhook] S3 Recording URL and call metadata saved for PCG call ${callId}`);
    } else {
      // Call Event Payload (Outgoing Answered, Unanswered, Incoming Missed, etc.)
      await query(`
        INSERT INTO pcg_call_recordings (
          call_id, source, caller_id, called_by, agent_name, customer_id,
          phone_number, user_phone, process_id, call_type, tag,
          duration_seconds, start_time, created_at_time, call_category, raw_payload,
          call_nature, exclusion_reason, category_source
        ) VALUES ($1, 'runo', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18)
        ON CONFLICT (call_id) DO UPDATE SET
          source           = 'runo',
          caller_id        = COALESCE(EXCLUDED.caller_id, pcg_call_recordings.caller_id),
          called_by        = COALESCE(EXCLUDED.called_by, pcg_call_recordings.called_by),
          agent_name       = COALESCE(EXCLUDED.agent_name, pcg_call_recordings.agent_name),
          customer_id      = COALESCE(EXCLUDED.customer_id, pcg_call_recordings.customer_id),
          phone_number     = COALESCE(EXCLUDED.phone_number, pcg_call_recordings.phone_number),
          user_phone       = COALESCE(EXCLUDED.user_phone, pcg_call_recordings.user_phone),
          process_id       = COALESCE(EXCLUDED.process_id, pcg_call_recordings.process_id),
          call_type        = COALESCE(NULLIF(EXCLUDED.call_type, 'call_event'), pcg_call_recordings.call_type),
          tag              = COALESCE(EXCLUDED.tag, pcg_call_recordings.tag),
          duration_seconds = CASE WHEN EXCLUDED.duration_seconds > 0 THEN EXCLUDED.duration_seconds ELSE pcg_call_recordings.duration_seconds END,
          start_time       = COALESCE(EXCLUDED.start_time, pcg_call_recordings.start_time),
          created_at_time  = COALESCE(EXCLUDED.created_at_time, pcg_call_recordings.created_at_time),
          call_category    = CASE WHEN EXCLUDED.category_source = 'internal_number_rule' THEN 'internal_personal' ELSE COALESCE(EXCLUDED.call_category, pcg_call_recordings.call_category) END,
          raw_payload      = pcg_call_recordings.raw_payload || EXCLUDED.raw_payload,
          call_nature      = CASE WHEN EXCLUDED.category_source = 'internal_number_rule' THEN 'non_client' ELSE COALESCE(pcg_call_recordings.call_nature, EXCLUDED.call_nature) END,
          exclusion_reason = COALESCE(EXCLUDED.exclusion_reason, pcg_call_recordings.exclusion_reason),
          category_source  = COALESCE(EXCLUDED.category_source, pcg_call_recordings.category_source),
          updated_at       = NOW()
      `, [
        callId,
        callerId,
        calledBy,
        agentName,
        customerId,
        phoneNumber,
        userPhone,
        processId,
        callType,
        tag,
        duration,
        startTime,
        createdAtTime,
        effectiveCallCategory,
        JSON.stringify(body),
        determinedCallNature,
        effectiveExclusionReason,
        effectiveCategorySource,
      ]);

      console.log(`[runo-webhook] Call event (${callType}) stored for PCG call ${callId}`);
    }

    // Flag incomplete webhook data (missing agent name on answered/recorded call)
    if (!calledBy && !agentName && (duration > 0 || recordingUrl)) {
      await logFailure({
        source: 'webhook:runo',
        domain: 'pcg',
        category: 'webhook_payload',
        severity: 'warn',
        entityType: 'call',
        entityId: callId,
        errorCode: 'MISSING_AGENT_NAME',
        errorMessage: `Runo call ${callId} arrived without calledBy or agent_name.`,
        suggestedAction: 'Verify agent mapping in Runo / PCG RM directory.',
        notifySlack: true,
      });
    }

    // Automatically trigger AI evaluation in the background once recordingUrl is available (or if internal/short unanswered)
    if (recordingUrl || isInternalExcluded) {
      after(async () => {
        try {
          const { runPcgCallPipeline } = await import('@/lib/scoring/pcg-pipeline');
          await runPcgCallPipeline(callId);
          await recordItemSuccess('pcg_call', callId);
          console.log(`[runo-webhook] Auto-evaluation finished for call ${callId}`);
        } catch (pipeErr: any) {
          console.error(`[runo-webhook] Auto-evaluation failed for call ${callId}:`, pipeErr?.message || pipeErr);
          await recordItemFailure({
            source: 'webhook:runo',
            domain: 'pcg',
            entityType: 'pcg_call',
            entityId: callId,
            err: pipeErr,
          });
        }
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Runo PCG call payload ingested successfully',
      callId: callId,
      callType: callType,
      receivedAt: new Date().toISOString(),
    }, { status: 200 });

  } catch (err: any) {
    console.error(`[runo-webhook] Error processing PCG call ${callId}:`, err?.message || err);
    await logFailure({
      source: 'webhook:runo',
      domain: 'pcg',
      category: 'webhook_save',
      severity: 'error',
      entityType: 'call',
      entityId: callId,
      errorCode: 'RUNO_PROCESS_FAILED',
      errorMessage: `Failed to process Runo call ${callId}: ${err?.message || err}`,
      suggestedAction: 'Check pcg_call_recordings schema and Runo payload.',
      notifySlack: true,
    });
    return NextResponse.json({ error: 'Failed to process Runo call payload' }, { status: 500 });
  }
}
