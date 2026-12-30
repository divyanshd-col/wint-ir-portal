import { query } from '@/lib/cx/db';

/** A runtime setting: the app_config row for `key`, else the env var of the same name. Never throws. Not for secrets. */
export async function getAppConfig(key: string): Promise<string> {
  try {
    const [row] = await query<{ value: string }>('SELECT value FROM app_config WHERE key = $1', [key]);
    if (row?.value?.trim()) return row.value.trim();
  } catch (err) {
    console.warn(`[app-config] Could not read ${key}, using env:`, (err as Error)?.message);
  }
  return process.env[key] || '';
}

/** Stores the value that overrides the env var `key`. Creates the table if migration 054 has not been applied. */
export async function setAppConfig(key: string, value: string, updatedBy: string): Promise<void> {
  await query(`CREATE TABLE IF NOT EXISTS app_config (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await query(
    `INSERT INTO app_config (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, value, updatedBy],
  );
}
