-- One-off: remove Wint API tokens that Robylon notes left in stored chats.
-- NOT a migration. Run by hand in the Neon SQL editor, and only after the code that
-- redacts on save is deployed, or new chats will keep arriving with tokens.
--
-- This rewrites production rows and cannot be undone. Create a Neon branch first as
-- a backup, and delete that branch once step 3 returns 0: it holds the tokens too.
--
-- Tokens are lowercase hex, so the pattern never matches the REDACTED marker and
-- the script is safe to run again. First token seen: 2026-10-15.

-- 1. Count what will change (about 24,000 rows on 2026-12-30).
SELECT COUNT(*) FROM conversations
WHERE (closed_at >= '2026-10-12' OR closed_at IS NULL)
  AND (transcript::text ~ 'ck_(live|test)_[0-9a-f]{16,}'
    OR raw_payload::text ~ 'ck_(live|test)_[0-9a-f]{16,}');

-- 2. Redact. If it times out, narrow the closed_at range and run it in pieces.
UPDATE conversations
SET transcript  = regexp_replace(transcript::text,  'ck_(live|test)_[0-9a-f]{16,}', 'ck_\1_REDACTED', 'g')::jsonb,
    raw_payload = regexp_replace(raw_payload::text, 'ck_(live|test)_[0-9a-f]{16,}', 'ck_\1_REDACTED', 'g')::jsonb
WHERE (closed_at >= '2026-10-12' OR closed_at IS NULL)
  AND (transcript::text ~ 'ck_(live|test)_[0-9a-f]{16,}'
    OR raw_payload::text ~ 'ck_(live|test)_[0-9a-f]{16,}');

-- 3. Check: should return 0.
SELECT COUNT(*) FROM conversations
WHERE (closed_at >= '2026-10-12' OR closed_at IS NULL)
  AND (transcript::text ~ 'ck_(live|test)_[0-9a-f]{16,}'
    OR raw_payload::text ~ 'ck_(live|test)_[0-9a-f]{16,}');
