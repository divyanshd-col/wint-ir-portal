import { readFileSync, existsSync } from 'fs';

// Load .env / .env.local before importing DB/pipeline modules
const envFile = existsSync('.env.local') ? '.env.local' : '.env';
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf-8').split('\n')) {
    const m = line.match(/^([^#=\s]+)\s*=\s*"?(.+?)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

async function main() {
  const ingestOnly = process.argv.includes('--ingest-only');
  const { query } = await import('../lib/cx/db');
  const { upsertDoubleTickCallRecording } = await import('../lib/pcg/doubletick-calls');
  const { runPcgCallPipeline } = await import('../lib/scoring/pcg-pipeline');

  console.log('=== Step 1: Backfilling DoubleTick calls from pcg_webhook_payloads -> pcg_call_recordings ===');
  const payloadRows = await query<{ call_id: string; payload: any }>(`
    SELECT DISTINCT ON (payload->>'callId')
      payload->>'callId' AS call_id,
      payload
    FROM pcg_webhook_payloads
    WHERE source = 'doubletick'
      AND payload ? 'callId'
    ORDER BY
      payload->>'callId',
      CASE
        WHEN payload->>'event' = 'CALL_ENDED' THEN 0
        WHEN payload->>'event' IN ('CALL_MISSED', 'CALL_REJECTED') THEN 1
        ELSE 2
      END,
      received_at DESC
  `);

  console.log(`Found ${payloadRows.length} unique DoubleTick calls in pcg_webhook_payloads.`);

  let upserted = 0;
  let failedIngest = 0;
  for (let i = 0; i < payloadRows.length; i++) {
    const row = payloadRows[i];
    try {
      const res = await upsertDoubleTickCallRecording(row.payload);
      upserted++;
      if ((i + 1) % 25 === 0 || i + 1 === payloadRows.length) {
        console.log(`  [${i + 1}/${payloadRows.length}] Ingested ${res.callId} (${res.event}, recording=${res.hasRecording})`);
      }
    } catch (err: any) {
      failedIngest++;
      console.error(`  [${i + 1}/${payloadRows.length}] FAILED to ingest ${row.call_id}: ${err?.message || err}`);
    }
  }
  console.log(`Step 1 complete: ${upserted} upserted, ${failedIngest} failed.\n`);

  if (ingestOnly) {
    console.log('--ingest-only passed; skipping AI evaluation.');
    process.exit(0);
  }

  console.log('=== Step 2: Evaluating un-evaluated DoubleTick calls (recording present & >= 15s) ===');
  const pendingCalls = await query<{
    call_id: string;
    agent_name: string | null;
    duration_seconds: number | null;
    recording_url: string | null;
  }>(`
    SELECT r.call_id, r.agent_name, r.duration_seconds, r.recording_url
    FROM pcg_call_recordings r
    LEFT JOIN pcg_call_evaluations e ON e.call_id = r.call_id
    WHERE r.source = 'doubletick'
      AND e.call_id IS NULL
      AND r.recording_url IS NOT NULL
      AND COALESCE(r.duration_seconds, 0) >= 15
    ORDER BY r.start_time DESC NULLS LAST, r.created_at DESC
  `);

  console.log(`Found ${pendingCalls.length} un-evaluated DoubleTick calls.\n`);

  let evaluated = 0;
  let evalErrors = 0;
  for (let i = 0; i < pendingCalls.length; i++) {
    const c = pendingCalls[i];
    const label = `[${i + 1}/${pendingCalls.length}] ${c.call_id} (${c.agent_name || 'Unknown'}, ${c.duration_seconds || 0}s)`;
    try {
      process.stdout.write(`${label} -> evaluating... `);
      const res = await runPcgCallPipeline(c.call_id);
      evaluated++;
      console.log(`DONE | Verdict: ${res?.verdict || 'N/A'} | IQS: ${res?.iqs ?? 'null'}`);
    } catch (err: any) {
      evalErrors++;
      console.log(`ERROR: ${err?.message || err}`);
    }
  }

  console.log(`\n=== Backfill Complete ===`);
  console.log(`Ingested: ${upserted} | Evaluated: ${evaluated} | Eval Errors: ${evalErrors}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal backfill error:', err);
  process.exit(1);
});
