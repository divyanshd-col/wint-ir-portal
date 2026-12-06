-- Migration 046: who ended the call (Robylon CC_VOICE_CALL_COMPLETE data.call_end_reason)
-- Known values: CUSTOMER_HANGUP, INTERNAL_ERROR
ALTER TABLE call_recordings
  ADD COLUMN IF NOT EXISTS end_reason VARCHAR(50);

-- Backfill from the stored webhook body
UPDATE call_recordings
SET end_reason = raw_payload->'data'->>'call_end_reason'
WHERE end_reason IS NULL
  AND raw_payload->'data'->>'call_end_reason' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_call_recordings_end_reason ON call_recordings (end_reason);
