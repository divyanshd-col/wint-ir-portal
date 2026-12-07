ALTER TABLE pcg_call_recordings
  ADD COLUMN IF NOT EXISTS source VARCHAR(50) NOT NULL DEFAULT 'runo';

CREATE INDEX IF NOT EXISTS idx_pcg_call_recordings_source
  ON pcg_call_recordings (source);
