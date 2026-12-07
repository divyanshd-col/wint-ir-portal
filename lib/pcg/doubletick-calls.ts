import { query } from '@/lib/cx/db';
import { isPcgExcludedInternalPhone } from '@/lib/pcg/excluded-numbers';

export function isDoubleTickCallPayload(payload: any): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const ev = String(payload.event || '').toUpperCase();
  return ev.startsWith('CALL_') || Boolean(payload.callId);
}

function parseIsoOrNull(val: any): string | null {
  if (!val || typeof val !== 'string' || !val.trim()) return null;
  const d = new Date(val.trim());
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export async function upsertDoubleTickCallRecording(body: any): Promise<{
  callId: string;
  event: string;
  hasRecording: boolean;
}> {
  const callId = String(body.callId || '').trim();
  if (!callId) {
    throw new Error('Missing callId in DoubleTick call payload');
  }

  const event = String(body.event || 'CALL_EVENT').toUpperCase();
  const rawDirection = String(body.callDirection || '').trim().toLowerCase();
  const callStatus = String(body.callStatus || '').trim().toUpperCase();
  const channel = String(body.channel || 'PSTN').trim().toUpperCase();

  const agentName = body.agentName ? String(body.agentName).trim() : null;
  const customerId = body.customerId ? String(body.customerId).trim() : null;
  const phoneNumberRaw =
    body.customerNumber ||
    (rawDirection === 'incoming' ? body.from : body.to) ||
    null;
  const phoneNumber = phoneNumberRaw ? String(phoneNumberRaw).trim() : null;
  const userPhoneRaw = body.agentNumber || body.pickedBy || null;
  const userPhone = userPhoneRaw ? String(userPhoneRaw).trim() : null;
  const callerIdRaw = body.channelNumber || body.wabaNumber || null;
  const callerId = callerIdRaw ? String(callerIdRaw).trim() : null;
  const processId = body.chatId ? String(body.chatId).trim() : null;
  const calledBy = agentName;

  const duration =
    body.durationInSeconds != null
      ? Math.max(0, parseInt(String(body.durationInSeconds), 10) || 0)
      : 0;

  const recordingUrl =
    body.recordingUrl && String(body.recordingUrl).trim()
      ? String(body.recordingUrl).trim()
      : null;

  const startTime =
    parseIsoOrNull(body.callStartedAt) ||
    parseIsoOrNull(body.callEndedAt) ||
    new Date().toISOString();
  const createdAtTime =
    parseIsoOrNull(body.callEndedAt) ||
    parseIsoOrNull(body.callStartedAt) ||
    new Date().toISOString();

  const callType =
    rawDirection === 'incoming' || rawDirection === 'outgoing'
      ? rawDirection
      : event === 'CALL_MISSED'
        ? 'missed'
        : 'call_event';

  const isUnanswered =
    event === 'CALL_MISSED' ||
    event === 'CALL_REJECTED' ||
    callStatus === 'MISSED' ||
    callStatus === 'FAILED' ||
    callStatus === 'REJECT' ||
    (event === 'CALL_ENDED' && duration === 0);

  const tag = isUnanswered ? (callStatus ? callStatus.toLowerCase() : 'unanswered') : null;

  const isInternalExcluded = isPcgExcludedInternalPhone(phoneNumber);
  const callNature = isInternalExcluded ? 'non_client' : 'client';
  const callCategory = isInternalExcluded ? 'internal_personal' : null;
  const exclusionReason = isInternalExcluded ? 'Internal company number' : null;
  const categorySource = isInternalExcluded ? 'internal_number_rule' : null;

  await query(
    `INSERT INTO pcg_call_recordings (
      call_id, source, recording_url, call_category, raw_payload,
      caller_id, called_by, agent_name, customer_id, phone_number,
      user_phone, process_id, call_type, tag, duration_seconds,
      start_time, created_at_time, call_nature, exclusion_reason, category_source
    )
    VALUES ($1, 'doubletick', $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    ON CONFLICT (call_id) DO UPDATE SET
      source           = 'doubletick',
      recording_url    = COALESCE(EXCLUDED.recording_url, pcg_call_recordings.recording_url),
      call_category    = CASE WHEN EXCLUDED.category_source = 'internal_number_rule' THEN 'internal_personal' ELSE COALESCE(EXCLUDED.call_category, pcg_call_recordings.call_category) END,
      caller_id        = COALESCE(EXCLUDED.caller_id, pcg_call_recordings.caller_id),
      called_by        = COALESCE(EXCLUDED.called_by, CASE WHEN pcg_call_recordings.called_by LIKE 'DoubleTick %' THEN NULL ELSE pcg_call_recordings.called_by END),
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
      updated_at       = NOW()`,
    [
      callId,
      recordingUrl,
      callCategory,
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
      callNature,
      exclusionReason,
      categorySource,
    ]
  );

  return { callId, event, hasRecording: Boolean(recordingUrl) };
}
