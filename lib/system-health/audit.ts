/**
 * Daily sanity check of one IST day: incoming data, scoring output, pipeline failures
 * and Exotel vs Robylon calls. Read-only; the cron route saves the result.
 *
 * A check whose query fails is reported as broken, never as zero.
 */
import { query } from '@/lib/cx/db';
import { addDays, weekday } from '@/lib/ist';
import { BOT_AGENT_IDS_SQL } from '@/lib/cx/bots';
import { EVENT_SPECS, type EventSpec, type MustHave } from './audit-spec';

export type CheckStatus = 'ok' | 'warning' | 'broken';
export type Bucket = 'incoming' | 'scoring' | 'pipeline' | 'exotel';

export interface Check {
  bucket: Bucket;
  check: string;
  status: CheckStatus;
  count: number;
  sample_ids: string[];
  reason: string;
}

export type OverallStatus = 'Healthy' | 'Warning' | 'Broken';

export function overallStatus(checks: Check[]): OverallStatus {
  if (checks.some(c => c.status === 'broken')) return 'Broken';
  if (checks.some(c => c.status === 'warning')) return 'Warning';
  return 'Healthy';
}

/** Working days after `lastSeen` up to and including `day`. PCG works Mon-Fri, CX Mon-Sat. */
export function silentWorkingDays(lastSeen: string, day: string, pcg: boolean): number {
  let n = 0;
  // ponytail: public holidays count as working days; read the leave engine's holiday table if that gets noisy.
  for (let d = addDays(lastSeen, 1); d <= day; d = addDays(d, 1)) {
    const w = weekday(d);
    if (w !== 0 && !(pcg && w === 6)) n++;
  }
  return n;
}

export function diffKeys(spec: string, seen: string[]): { added: string[]; gone: string[] } {
  const listed = spec.split(' ');
  const known = new Set(listed.map(k => k.replace(/\?$/, '')));
  const got = new Set(seen);
  return {
    added: seen.filter(k => !known.has(k)).sort(),
    gone: listed.filter(k => !k.endsWith('?') && !got.has(k)),
  };
}

const flag = (bucket: Bucket, check: string, count: number, reason: string, ids: (string | null)[] | null = [], level: CheckStatus = 'warning'): Check => ({
  bucket,
  check,
  status: count > 0 ? level : 'ok',
  count,
  sample_ids: (ids || []).filter((x): x is string => Boolean(x)).slice(0, 10),
  reason: count > 0 ? reason : '',
});

/** Run one group of checks. A failure becomes a broken check instead of an empty result. */
export async function guard(bucket: Bucket, name: string, run: () => Promise<Check[]>): Promise<Check[]> {
  try {
    return await run();
  } catch (err: any) {
    return [{ bucket, check: name, status: 'broken', count: 0, sample_ids: [], reason: `Check could not run: ${err?.message || err}` }];
  }
}

/** [start, end) of an IST calendar day, for index-friendly range filters on $1. */
const onDay = (col: string) =>
  `${col} >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata' AND ${col} < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`;

// ── Incoming data ─────────────────────────────────────────────────────────────

const emptyField = ({ path }: MustHave) =>
  path.split('|').map(p => `COALESCE(payload #>> '{${p.split('.').join(',')}}', '') IN ('', '{}', '[]')`).join(' AND ');

// Robylon chat ids are safe to store; PCG chat_id can be a customer phone, so use the row id there.
const sampleId = (table: EventSpec['table']) =>
  table === 'robylon_webhook_payloads' ? `COALESCE(chat_id, 'payload:' || id)` : `'payload:' || id`;

async function eventChecks(spec: EventSpec, day: string): Promise<Check[]> {
  const scope = `FROM ${spec.table} WHERE source = '${spec.source}' AND event_type = '${spec.event}'`;
  const fields = spec.mustHave.map((f, i) => {
    const need = f.when ? `(${f.when})` : 'TRUE';
    return `COUNT(*) FILTER (WHERE ${need}) AS need${i},
      COUNT(*) FILTER (WHERE ${need} AND ${emptyField(f)}) AS miss${i},
      (array_agg(${sampleId(spec.table)}) FILTER (WHERE ${need} AND ${emptyField(f)}))[1:10] AS ids${i}`;
  });
  const [row] = await query<any>(`SELECT COUNT(*) AS total, ${fields.join(', ')} ${scope} AND ${onDay('received_at')}`, [day]);
  const total = Number(row.total);

  if (total === 0) {
    const [last] = await query<{ d: string | null }>(
      `SELECT TO_CHAR(MAX(received_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS d ${scope}
        AND received_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND received_at >= ($1::date - 30)::timestamp AT TIME ZONE 'Asia/Kolkata'`,
      [day],
    );
    const silent = last?.d ? silentWorkingDays(last.d, day, spec.table === 'pcg_webhook_payloads') : 30;
    const down = silent >= spec.maxSilentDays;
    return [flag('incoming', spec.label, down ? 1 : 0, `Nothing received for ${silent} working day(s); last seen ${last?.d || 'over 30 days ago'}.`, [], 'broken')];
  }

  const out: Check[] = [flag('incoming', spec.label, 0, '')];
  spec.mustHave.forEach((f, i) => {
    const need = Number(row[`need${i}`]);
    const miss = Number(row[`miss${i}`]);
    if (need > 0 && miss / need > (f.maxShare || 0)) {
      out.push(flag('incoming', `${spec.label}: ${f.path} missing`, miss, `${miss} of ${need} payloads arrived without ${f.path}.`, row[`ids${i}`]));
    }
  });

  const keys = await query<{ k: string }>(
    `SELECT DISTINCT k FROM (
       SELECT jsonb_object_keys(payload) AS k ${scope} AND ${onDay('received_at')} AND jsonb_typeof(payload) = 'object'
       UNION ALL
       SELECT 'data.' || jsonb_object_keys(CASE WHEN jsonb_typeof(payload->'data') = 'object' THEN payload->'data' ELSE '{}'::jsonb END) ${scope} AND ${onDay('received_at')}
     ) x`,
    [day],
  );
  const { added, gone } = diffKeys(spec.keys, keys.map(r => r.k));
  if (added.length || gone.length) {
    const what = [added.length && `new: ${added.join(', ')}`, gone.length && `gone: ${gone.join(', ')}`].filter(Boolean).join('; ');
    out.push(flag('incoming', `${spec.label}: format changed`, added.length + gone.length, `Payload fields ${what}.`));
  }
  return out;
}

// ── Scoring ───────────────────────────────────────────────────────────────────

/** Each query yields one row per item that happened on $1: id, scored, skipped, blank (booleans). */
const CHANNELS: { label: string; items: string }[] = [
  {
    label: 'CX chats',
    items: `SELECT c.id::text AS id,
        s.iqs_score IS NOT NULL AS scored,
        COALESCE(c.tags::text ILIKE '%junk%', FALSE) OR COALESCE(c.transcript::text, '[]') IN ('[]', 'null') AS skipped,
        COALESCE(s.parameters, '{}'::jsonb) = '{}'::jsonb OR c.tags->>'disposition' IS NULL AS blank
      FROM conversations c LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE ${onDay('c.closed_at')}`,
  },
  {
    label: 'CX calls',
    items: `SELECT r.id::text AS id,
        COALESCE(e.verdict <> 'NOT_SCOREABLE', FALSE) AS scored,
        COALESCE(e.verdict = 'NOT_SCOREABLE', FALSE) OR COALESCE(r.duration_seconds, -1) = 0
          OR COALESCE(r.call_disposition, '') || COALESCE(r.call_sub_disposition, '') ILIKE '%junk%' AS skipped,
        COALESCE(e.gates, '{}'::jsonb) = '{}'::jsonb OR COALESCE(e.iqs_scores, '{}'::jsonb) = '{}'::jsonb AS blank
      FROM call_recordings r LEFT JOIN call_evaluations e ON e.call_id = r.id
      WHERE ${onDay('r.created_at')}`,
  },
  {
    label: 'CX emails',
    items: `SELECT message_id AS id,
        COALESCE(evaluation_status IN ('Completed', 'Evaluated'), FALSE) AS scored,
        COALESCE(evaluation_status = 'Skipped', FALSE) AS skipped,
        COALESCE(c.intent_l1, '') NOT ILIKE '%junk%'
          AND (e.quality_score IS NULL OR COALESCE(e.parameter_scores, '{}'::jsonb) = '{}'::jsonb) AS blank
      FROM email_reply_evaluations e LEFT JOIN email_conversations c ON c.id = e.ticket_id
      WHERE ${onDay('e.sent_at')}`,
  },
  {
    label: 'PCG calls',
    items: `SELECT r.call_id AS id,
        e.call_id IS NOT NULL AND COALESCE(e.verdict, '') NOT IN ('NOT_SCOREABLE', 'EXCLUDED_NON_CLIENT') AS scored,
        COALESCE(e.verdict IN ('NOT_SCOREABLE', 'EXCLUDED_NON_CLIENT'), FALSE) OR COALESCE(r.duration_seconds, 0) < 15
          OR r.recording_url IS NULL OR COALESCE(r.call_nature = 'non_client', FALSE) AS skipped,
        e.iqs_score IS NULL OR COALESCE(e.parameters::text, '{}') IN ('{}', '[]') AS blank
      FROM pcg_call_recordings r LEFT JOIN pcg_call_evaluations e ON e.call_id = r.call_id
      WHERE ${onDay('COALESCE(r.start_time, r.created_at)')} AND COALESCE(r.source, '') <> 'historical_import'`,
  },
  {
    label: 'PCG chats',
    items: `SELECT c.id::text AS id,
        e.id IS NOT NULL AND COALESCE(e.verdict, '') <> 'NOT_SCOREABLE' AS scored,
        COALESCE(e.verdict = 'NOT_SCOREABLE', FALSE) AS skipped,
        e.iqs_score IS NULL OR COALESCE(e.parameters::text, '{}') IN ('{}', '[]') AS blank
      FROM pcg_conversations c
      LEFT JOIN LATERAL (
        SELECT * FROM pcg_chat_evaluations x
        WHERE x.conversation_id = c.id
          OR (x.customer_phone = c.customer_phone AND x.chat_closed_at = COALESCE(c.closed_at, c.last_message_at))
        ORDER BY x.scored_at DESC LIMIT 1
      ) e ON TRUE
      WHERE ${onDay('c.closed_at')}`,
  },
  {
    label: 'PCG emails',
    items: `SELECT message_id AS id,
        COALESCE(evaluation_status IN ('Completed', 'Evaluated'), FALSE) AS scored,
        COALESCE(evaluation_status = 'Skipped', FALSE) AS skipped,
        iqs_score IS NULL OR COALESCE(parameters::text, '{}') IN ('{}', '[]') AS blank
      FROM pcg_email_evaluations WHERE ${onDay('sent_at')}`,
  },
];

async function channelChecks(label: string, items: string, day: string): Promise<Check[]> {
  const [r] = await query<any>(
    `WITH i AS (${items})
     SELECT COUNT(*) AS total,
       COUNT(*) FILTER (WHERE scored) AS scored,
       COUNT(*) FILTER (WHERE NOT scored AND skipped) AS skipped,
       COUNT(*) FILTER (WHERE NOT scored AND NOT skipped) AS stuck,
       (array_agg(id) FILTER (WHERE NOT scored AND NOT skipped))[1:10] AS stuck_ids,
       COUNT(*) FILTER (WHERE scored AND blank) AS blank,
       (array_agg(id) FILTER (WHERE scored AND blank))[1:10] AS blank_ids
     FROM i`,
    [day],
  );
  const summary = `${r.total} arrived, ${r.scored} scored, ${r.skipped} skipped, ${r.stuck} not scored.`;
  const volume = flag('scoring', `${label}: volume`, Number(r.stuck), summary, r.stuck_ids);
  if (!volume.reason) volume.reason = summary;
  return [volume, flag('scoring', `${label}: blank output`, Number(r.blank), `${r.blank} scored items have an empty score, parameters or disposition.`, r.blank_ids)];
}

/** Each query yields the ids that break one scoring rule on $1. */
const LOGIC_RULES: { check: string; reason: string; sql: string }[] = [
  {
    check: 'Bot chat credited to a person',
    reason: 'Bot-only conversations scored against a human agent.',
    sql: `SELECT c.id::text AS id FROM conversations c JOIN iqs_scores s ON s.chat_id = c.id
      WHERE ${onDay('c.closed_at')} AND c.conversation_type = 'bot' AND s.iqs_score IS NOT NULL
        AND c.agent_id IS NOT NULL AND c.agent_id NOT IN (${BOT_AGENT_IDS_SQL})`,
  },
  {
    check: 'CX call under 15s scored',
    reason: 'Calls too short to judge were given a score.',
    sql: `SELECT r.id::text AS id FROM call_recordings r JOIN call_evaluations e ON e.call_id = r.id
      WHERE ${onDay('r.created_at')} AND r.duration_seconds < 15 AND e.verdict <> 'NOT_SCOREABLE'`,
  },
  {
    check: 'Junk item carrying a score',
    reason: 'Junk chats or calls must have no IQS.',
    sql: `SELECT c.id::text AS id FROM conversations c JOIN iqs_scores s ON s.chat_id = c.id
        WHERE ${onDay('c.closed_at')} AND c.tags::text ILIKE '%junk%' AND s.iqs_score IS NOT NULL
      UNION ALL
      SELECT r.id::text FROM call_recordings r JOIN call_evaluations e ON e.call_id = r.id
        WHERE ${onDay('r.created_at')} AND e.iqs_percent IS NOT NULL
          AND COALESCE(r.call_disposition, '') || COALESCE(r.call_sub_disposition, '') ILIKE '%junk%'`,
  },
  {
    check: 'QA review overwritten by AI',
    reason: 'The AI score is newer than the manual review of the same item.',
    sql: `SELECT chat_id::text AS id FROM iqs_scores WHERE ${onDay('scored_at')} AND reviewed_at < scored_at
      UNION ALL SELECT call_id::text FROM call_evaluations WHERE ${onDay('scored_at')} AND reviewed_at < scored_at`,
  },
  {
    check: 'Unscoreable call with a score',
    reason: 'Marked NOT_SCOREABLE but has an IQS above zero.',
    sql: `SELECT call_id::text AS id FROM call_evaluations WHERE ${onDay('scored_at')} AND verdict = 'NOT_SCOREABLE' AND iqs_percent > 0`,
  },
];

// ── Pipeline failures ─────────────────────────────────────────────────────────

async function failureChecks(day: string): Promise<Check[]> {
  const logged = await query<{ source: string; error_code: string; n: number; ids: string[] | null }>(
    `SELECT source, error_code, COUNT(*)::int AS n, (array_remove(array_agg(DISTINCT entity_id), NULL))[1:10] AS ids
     FROM system_failure_logs WHERE ${onDay('created_at')} AND source <> 'cron:daily-audit'
     GROUP BY 1, 2 ORDER BY 3 DESC`,
    [day],
  );
  const [failed] = await query<{ n: number; ids: string[] | null }>(
    `SELECT COUNT(*)::int AS n, (array_agg(entity_type || ':' || entity_id))[1:10] AS ids
     FROM system_item_retries WHERE status = 'failed' AND ${onDay('marked_failed_at')}`,
    [day],
  );
  return [
    ...logged.map(f => {
      const lost = f.error_code === 'WEBHOOK_SAVE_FAILED';
      // Payload entity ids can be phone numbers on PCG sources, so keep them out of the audit row.
      const ids = /doubletick|runo/.test(f.source) ? [] : f.ids;
      return flag('pipeline', `${f.source}: ${f.error_code}`, f.n, lost ? `${f.n} payloads could not be saved and may be lost.` : `${f.n} failures logged.`, ids, lost ? 'broken' : 'warning');
    }),
    flag('pipeline', 'Items given up after retries', failed.n, 'These will not be retried again.', failed.ids),
  ];
}

// ── Exotel vs Robylon ─────────────────────────────────────────────────────────

const SID = `substring(recording_url from '([0-9a-z]{20,})\\.(?:wav|mp3)')`;

async function exotelChecks(day: string): Promise<Check[]> {
  // Exotel call SID = the file name of Robylon's recording link. Where the link is missing,
  // fall back to the raw call webhook with the same phone number within 3 hours.
  const rows = await query<any>(
    `WITH x AS (
       SELECT call_sid, direction, called_at,
         RIGHT(regexp_replace(COALESCE(customer_phone, ''), '\\D', '', 'g'), 10) AS p1,
         RIGHT(regexp_replace(COALESCE(agent_phone, ''), '\\D', '', 'g'), 10) AS p2
       FROM exotel_call_recordings
       WHERE ${onDay('called_at')} AND status = 'completed' AND duration_seconds > 0 AND recording_url IS NOT NULL
     ), r AS (
       SELECT ${SID} AS sid, chat_id, duration_seconds, call_disposition, agent_id
       FROM call_recordings
       WHERE created_at >= ($1::date - 1) AND created_at < ($1::date + 3)
     )
     SELECT x.call_sid, x.direction, r.sid IS NOT NULL AS matched,
       r.duration_seconds IS NULL AS no_duration, r.chat_id IS NULL AS no_chat,
       r.call_disposition IS NULL AS no_disposition, r.agent_id IS NULL AS no_agent,
       r.sid IS NULL AND EXISTS (
         SELECT 1 FROM robylon_webhook_payloads w
         WHERE w.event_type = 'CC_VOICE_CALL_COMPLETE'
           AND w.received_at >= x.called_at AND w.received_at < x.called_at + INTERVAL '3 hours'
           AND COALESCE(w.payload #>> '{data,recording_url}', '') = ''
           AND RIGHT(regexp_replace(COALESCE(w.payload #>> '{data,phone_number}', ''), '\\D', '', 'g'), 10) IN (x.p1, x.p2)
       ) AS no_recording
     FROM x LEFT JOIN r ON r.sid = x.call_sid`,
    [day],
  );
  // outbound-dial calls have never shown up in Robylon; listed apart until the team confirms they should.
  const main = rows.filter(r => r.direction !== 'outbound-dial');
  const dialled = rows.filter(r => r.direction === 'outbound-dial' && !r.matched && !r.no_recording);
  const report = (check: string, hit: any[], reason: string) =>
    flag('exotel', check, hit.length, `${hit.length} of ${main.length} completed calls ${reason}`, hit.map(r => r.call_sid));
  const matched = main.filter(r => r.matched);

  const [reverse] = await query<{ total: number; n: number; ids: string[] | null }>(
    `WITH r AS (SELECT id, ${SID} AS sid FROM call_recordings WHERE ${onDay('created_at')})
     SELECT COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE e.call_sid IS NULL)::int AS n,
       (array_agg(r.sid) FILTER (WHERE e.call_sid IS NULL))[1:10] AS ids
     FROM r LEFT JOIN exotel_call_recordings e ON e.call_sid = r.sid WHERE r.sid IS NOT NULL`,
    [day],
  );

  return [
    report('Exotel calls that never reached Robylon', main.filter(r => !r.matched && !r.no_recording), 'are not in Robylon.'),
    report('Robylon call without recording link', main.filter(r => r.no_recording), 'arrived without a recording link.'),
    report('Robylon call without duration', matched.filter(r => r.no_duration), 'have no duration.'),
    report('Robylon call without chat ID', matched.filter(r => r.no_chat), 'are not linked to a chat.'),
    report('Robylon call without disposition', matched.filter(r => r.no_disposition), 'have no disposition.'),
    report('Robylon call without agent', matched.filter(r => r.no_agent), 'have no agent.'),
    flag('exotel', 'outbound-dial calls not in Robylon', dialled.length, `${dialled.length} outbound-dial calls are not in Robylon.`, dialled.map(r => r.call_sid)),
    flag('exotel', 'Robylon calls missing from the Exotel sync', reverse.n, `${reverse.n} of ${reverse.total} Robylon calls are not in our Exotel table; the sync is losing calls.`, reverse.ids),
  ];
}

// ── Run ───────────────────────────────────────────────────────────────────────

export async function runDailyAudit(day: string): Promise<{ day: string; status: OverallStatus; checks: Check[] }> {
  // One at a time on purpose: this database has run out of connections before.
  const groups: [Bucket, string, () => Promise<Check[]>][] = [
    ...EVENT_SPECS.map((s): [Bucket, string, () => Promise<Check[]>] => ['incoming', s.label, () => eventChecks(s, day)]),
    ...CHANNELS.map((c): [Bucket, string, () => Promise<Check[]>] => ['scoring', c.label, () => channelChecks(c.label, c.items, day)]),
    ...LOGIC_RULES.map((r): [Bucket, string, () => Promise<Check[]>] => ['scoring', r.check, async () => {
      const [hit] = await query<{ n: number; ids: string[] | null }>(
        `WITH i AS (${r.sql}) SELECT COUNT(*)::int AS n, (array_agg(id))[1:10] AS ids FROM i`, [day]);
      return [flag('scoring', r.check, hit.n, r.reason, hit.ids)];
    }]),
    ['pipeline', 'Failure log', () => failureChecks(day)],
    ['exotel', 'Exotel vs Robylon', () => exotelChecks(day)],
  ];

  const checks: Check[] = [];
  for (const [bucket, name, run] of groups) checks.push(...await guard(bucket, name, run));
  return { day, status: overallStatus(checks), checks };
}
