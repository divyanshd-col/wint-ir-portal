/**
 * Backfills / re-evaluates CX email replies from 15 Oct 2026 onward using the
 * updated CX email evaluation pipeline (full ordered thread, stripped quoted
 * chains, attachments, 4-part thread_summary, and lenient account-data rule).
 *
 * Skips any reply that already has a manual QA override (`qa_override_score IS NOT NULL`)
 * and any reply already re-evaluated after `2026-12-01T16:45:00Z` (safe to resume).
 *
 * Usage:
 *   set -a && source .env && set +a && npx tsx scripts/backfill-cx-emails-oct15.ts
 */

import { query } from '../lib/cx/db';
import { evaluateSingleReplySync } from '../lib/email/gemini-batch-evaluator';

const SINCE_IST = '2026-10-15T00:00:00+05:30';
const CUTOFF_REEVAL_UTC = '2026-12-01T16:45:00Z';
const CONCURRENCY = 5;

async function main() {
  const rows = await query<{
    message_id: string;
    ticket_id: string;
    chat_id: string | null;
    agent_name: string | null;
    sent_at: string;
  }>(
    `SELECT e.message_id, e.ticket_id, c.chat_id, e.agent_name, e.sent_at
     FROM email_reply_evaluations e
     JOIN email_conversations c ON c.id = e.ticket_id
     WHERE e.sent_at >= $1::timestamptz
       AND e.qa_override_score IS NULL
       AND (e.evaluated_at IS NULL OR e.evaluated_at < $2::timestamptz)
     ORDER BY e.sent_at ASC`,
    [SINCE_IST, CUTOFF_REEVAL_UTC]
  );

  const total = rows.length;
  console.log(`Found ${total} CX email replies to re-evaluate (since 2026-10-15 IST, excluding manual QA overrides).`);
  if (total === 0) {
    process.exit(0);
  }

  let done = 0;
  let failed = 0;

  for (let i = 0; i < total; i += CONCURRENCY) {
    const batch = rows.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (r) => {
        const ref = r.chat_id || r.ticket_id;
        try {
          const parsed = await evaluateSingleReplySync(r.message_id);
          done++;
          const pct = ((done + failed) / total * 100).toFixed(1);
          console.log(
            `[${done + failed}/${total} · ${pct}%] OK · Ticket ${ref} · ${r.agent_name || 'Agent'} · IQS ${parsed?.quality_score ?? 'N/A'}%`
          );
        } catch (err: any) {
          failed++;
          const pct = ((done + failed) / total * 100).toFixed(1);
          console.error(
            `[${done + failed}/${total} · ${pct}%] ERR · Ticket ${ref} · ${r.agent_name || 'Agent'} · ${err?.message || err}`
          );
        }
      })
    );
  }

  console.log(`\nFinished! Succeeded: ${done}, Failed: ${failed}, Total: ${total}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error in backfill:', err);
  process.exit(1);
});
