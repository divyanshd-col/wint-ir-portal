-- 051_fix_exotel_called_at.sql
-- Exotel's DateCreated is IST with no zone and was stored as if it were UTC, so called_at
-- is 5h30m ahead. Recompute it from the stored payload. Safe to re-run.

UPDATE exotel_call_recordings
SET called_at = (raw_payload->>'DateCreated')::timestamp AT TIME ZONE 'Asia/Kolkata'
WHERE raw_payload->>'DateCreated' IS NOT NULL
  AND called_at IS DISTINCT FROM (raw_payload->>'DateCreated')::timestamp AT TIME ZONE 'Asia/Kolkata';
