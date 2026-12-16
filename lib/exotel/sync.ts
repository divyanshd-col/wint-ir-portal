import { query } from '@/lib/cx/db';

export interface ExotelSyncOptions {
  limit?: number;
  startDateOverride?: string;
  /** End of a backfill window. Only used with startDateOverride. */
  endDateOverride?: string;
}

export interface ExotelSyncResult {
  success: boolean;
  insertedCount: number;
  watermark: string;
  totalFetched: number;
  error?: string;
}

// Default initial cutoff: 2026-11-13 17:45:00 IST (implementation start time)
// Any call created before this timestamp is strictly excluded.
const DEFAULT_INITIAL_CUTOFF = '2026-11-13T17:45:00+05:30';

// Exotel lists a call only after it ends, but dates it by when it started. Re-read this
// far behind the newest stored call, or anything longer than the gap between syncs is lost.
const OVERLAP_MS = 6 * 60 * 60 * 1000;
const MAX_PAGES = 200;

/** Exotel sends IST wall-clock time with no zone ("2026-12-12 16:02:58"). */
export function parseExotelDate(value: string): Date {
  return new Date(`${value.replace(' ', 'T')}+05:30`);
}

/**
 * Without a DateCreated filter Exotel only returns recent history, so a backfill has to ask
 * for its range. One request spans at most a month; `to` defaults to 30 days after `from`.
 */
export function exotelDateFilter(from: Date, to?: Date, now: Date = new Date()): string {
  const end = to || new Date(Math.min(from.getTime() + 30 * 24 * 60 * 60 * 1000, now.getTime()));
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  return new URLSearchParams({ DateCreated: `gte:${ist(from)};lte:${ist(end)}` }).toString();
}

/** Every call started at or after `since`, oldest first. The API returns newest first. */
export async function fetchExotelCallsSince(
  origin: string,
  firstPath: string,
  since: Date,
  headers: Record<string, string>,
  fetchFn: typeof fetch = fetch,
): Promise<{ call: any; calledAt: Date }[]> {
  const found: { call: any; calledAt: Date }[] = [];
  let path: string | null = firstPath;

  for (let page = 0; path; page++) {
    // Fail rather than store a partial window: the next run would skip past the rest.
    if (page >= MAX_PAGES) throw new Error(`Exotel paging passed ${MAX_PAGES} pages; use a later start date`);
    const res: Response = await fetchFn(`${origin}${path}`, { headers });
    if (!res.ok) {
      throw new Error(`Exotel API error (${res.status} ${res.statusText}): ${await res.text()}`);
    }
    const data: any = await res.json();
    const calls: any[] = Array.isArray(data?.Calls) ? data.Calls : [];
    let inWindow = 0;
    for (const call of calls) {
      if (!call.Sid || !call.DateCreated) continue;
      const calledAt = parseExotelDate(call.DateCreated);
      if (calledAt < since) continue;
      found.push({ call, calledAt });
      inWindow++;
    }
    path = inWindow > 0 ? data?.Metadata?.NextPageUri || null : null;
  }

  return found.sort((a, b) => a.calledAt.getTime() - b.calledAt.getTime());
}

export async function syncExotelCalls(options?: ExotelSyncOptions): Promise<ExotelSyncResult> {
  const accountSid = process.env.EXOTEL_ACCOUNT_SID || 'wintwealth1';
  const subdomain = process.env.EXOTEL_SUBDOMAIN || 'api.exotel.com';
  const apiKey = process.env.EXOTEL_API_KEY;
  const apiToken = process.env.EXOTEL_API_TOKEN;

  if (!apiKey || !apiToken) {
    return {
      success: false,
      insertedCount: 0,
      totalFetched: 0,
      watermark: '',
      error: 'Missing EXOTEL_API_KEY or EXOTEL_API_TOKEN environment variables',
    };
  }

  // 1. Determine watermark: latest called_at in DB or initial cutoff
  const maxRow = await query<{ max_called: string | null }>(`
    SELECT MAX(called_at) as max_called FROM exotel_call_recordings
  `);

  let watermarkDate: Date;
  if (options?.startDateOverride) {
    watermarkDate = new Date(options.startDateOverride);
  } else if (maxRow[0]?.max_called) {
    watermarkDate = new Date(maxRow[0].max_called);
  } else {
    const envCutoff = process.env.EXOTEL_SYNC_START_DATE || DEFAULT_INITIAL_CUTOFF;
    watermarkDate = new Date(envCutoff);
  }

  const pageSize = options?.limit || 100;
  const authHeader = Buffer.from(`${apiKey}:${apiToken}`).toString('base64');
  const since = options?.startDateOverride
    ? watermarkDate
    : new Date(watermarkDate.getTime() - OVERLAP_MS);

  const from = new Date(Math.max(since.getTime(), new Date(DEFAULT_INITIAL_CUTOFF).getTime()));
  const range = options?.startDateOverride
    ? `&${exotelDateFilter(from, options.endDateOverride ? new Date(options.endDateOverride) : undefined)}`
    : '';

  let calls: { call: any; calledAt: Date }[];
  try {
    calls = await fetchExotelCallsSince(
      `https://${subdomain}`,
      `/v1/Accounts/${accountSid}/Calls.json?PageSize=${pageSize}${range}`,
      from,
      { Authorization: `Basic ${authHeader}` },
    );
  } catch (err: any) {
    return {
      success: false,
      insertedCount: 0,
      totalFetched: 0,
      watermark: watermarkDate.toISOString(),
      error: err?.message || String(err),
    };
  }

  let insertedCount = 0;

  for (const { call, calledAt } of calls) {
    const durationSec = parseInt(call.Duration || '0', 10);
    const recordingUrl = call.RecordingUrl && call.RecordingUrl.trim().length > 0 ? call.RecordingUrl.trim() : null;

    await query(
      `INSERT INTO exotel_call_recordings (
        call_sid, agent_phone, customer_phone, duration_seconds,
        recording_url, status, direction, called_at, raw_payload
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (call_sid) DO UPDATE SET
        recording_url = COALESCE(EXCLUDED.recording_url, exotel_call_recordings.recording_url),
        duration_seconds = EXCLUDED.duration_seconds,
        status = EXCLUDED.status`,
      [
        call.Sid,
        call.From || null,
        call.To || null,
        isNaN(durationSec) ? 0 : durationSec,
        recordingUrl,
        call.Status || null,
        call.Direction || null,
        calledAt.toISOString(),
        JSON.stringify(call),
      ]
    );

    insertedCount++;
  }

  return {
    success: true,
    insertedCount,
    totalFetched: calls.length,
    watermark: watermarkDate.toISOString(),
  };
}

