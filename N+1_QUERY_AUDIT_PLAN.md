# N+1 Query Audit & Implementation Plan

Date: 2026-12-14
Scope: static audit of every server-side DB access under `app/api/**` and `lib/**` (pg via `query()` / `withClient()` / `withTransaction()` in `lib/cx/db.ts`) for loops that issue per-row SQL.
Status: **audit/planning only — no code or schema changes made.** No runtime profiling was run; findings are from code reading.

## Context

The portal has no ORM; routes and shared helpers call parameterised SQL directly. Several hot paths iterate over query results and issue one or more SQL statements per row. This report lists every N+1 found, grouped by fix strategy:

- **A. JOIN / single-grouped-query fixes** — read paths where related rows live behind an FK; replace the loop with one aggregate query (or an `= ANY($1)` prefetch where a JOIN would duplicate rows).
- **B. Write-side per-row SQL** — not a JOIN problem, but the same N+1 loop shape; fixed with multi-row `INSERT … SELECT unnest` / `UPDATE … FROM`.
- **C. Intrinsically per-item (LLM/pipeline) loops** — the per-item work is an AI/audio call, not SQL; only shared reads/writes and batch bounds can be improved.

Largest wins by queries per request: HRMS approvals list (~20 queries × up to 100 requests; plus `sweepDue` on every leave GET), CX per-week trend endpoints (4 queries × up to ~17 weeks), CX admin agents (6 queries × every agent), IR report enrichment (3 queries × every agent), call-linking loops (3–4 queries × every call).

---

## A. JOIN / batched-read fixes (recommended first pass)

| # | Location | Loop source | Per-iteration queries | Join / batching plan |
|---|---|---|---|---|
| A1 | `lib/leave-views.ts:135-167` (`approvalsList`, called from `app/api/leave/approvals/route.ts:14`) | Waiting: all pending for viewer; Done: `LIMIT 100` (`:121-130`) | `getRequest`, `loadPerson`, `tlOfPerson`, `leave_days`, `loadPerson(applied_by)`, `approverContext` (rules/settings/person/roster/lines/counts), `leave_events`, `others`, `roster`, `offCounts`, `limitFor`, `holidays`, `balanceOf` — **~20/item** | **YES (main rows)**: join `leave_requests` + `users` (applicant & applied_by) + latest `reporting_lines` TL + `leave_days` aggregate + latest `leave_events` + `leave_ledger` balance into one query; load rules/patterns/assignments/limits once outside loop; batch `othersOff`, `holidays`, `roster`, `offCounts` with `= ANY($1::date[]/int[])`. |
| A2 | `lib/leave-controls.ts:83-87` (`loadControls` → `holidayDue`) | All rows in `holidays` | `holidayDue` = 4 queries per holiday (`lib/leave-credits.ts:130-135`) | **YES**: load `roster_patterns` + `roster_assignments` once; one query joining `holidays.day` to grouped `leave_days`/`leave_requests` totals and eligible `users` (`u.created_at::date <= h.day`), or batch `holidayDue` over `day = ANY($1::date[])`. |
| A3 | `lib/leave-controls.ts:190-191` (holiday delete preview) | Users credited for that holiday | `SUM(amount)` per `user_id` | **YES**: add grouped `leave_ledger` balance subquery joined on `user_id` to the existing `lines` query (`:186-188`). |
| A4 | `lib/leave-credits.ts:269-276` (`creditCheck`), `:294`, `:308` | Holidays in last 7 days | `have()` + `holidayDue` (4 queries) per holiday, re-run on mismatch | **YES**: fetch names + due rows + credited keys for all days with `day = ANY($1::date[])` / `credit_key = ANY($1::text[])`; run one batched credit insert per window. |
| A5 | `lib/leave-credits.ts:172-177` (`reverseHoliday`) | Users with holiday credit and no reversal | `SUM(leave_ledger)` + insert per user | **YES**: join grouped ledger balance onto the `lines` query; one `INSERT … SELECT`. |
| A6 | `app/api/cx/admin/agents/route.ts:51-70` | Every agent returned at `:40` | 6 queries/agent (QA, CSAT, volume × current + prev week) | **YES**: 3 grouped queries filtered by `agent_id = ANY($1) AND week_start = ANY($2)` (or one CTE with `DISTINCT ON (agent_id, week_start)` for `cx_qa_audits`), map by `(agent_id, week)`. |
| A7 | `app/api/cx/tl/wow-trend/route.ts:55-80` | `weeks` (up to ~17) | 4 queries/week (QA, CSAT, tickets, `getCxBenchmark`) | **YES**: grouped queries `WHERE agent_id = ANY($1) AND week_start = ANY($2) GROUP BY week_start`; one benchmark query grouped across all weeks (`lib/cx/benchmark.ts`). |
| A8 | `app/api/cx/agent/my-performance/route.ts:45-65` | `weeks` | Same 4 queries/week | **YES**: same shape as A7 for a single `agent_id`. |
| A9 | `app/api/ir/reports/route.ts:572-579, 595-602` → `enrichDhanushLatestScorecard` (`:198`, `:285`, `:354`) | Unique agents' latest reports | 3 queries/agent (chats, calls, emails) | **YES / PARTIAL**: pass `(agent_id, week_start, week_end)` list as `VALUES`/arrays and batch-join `conversations`, `call_recordings`+`call_evaluations`, `email_reply_evaluations` (email matches by `agent_id` text or `LOWER(TRIM(agent_name)) = LOWER(TRIM(a.name))`). |
| A10 | `app/api/email-evaluations/route.ts:792` → `getSubmitterName` (`:44-80` → `lib/users.ts:54,59`) | Unique reviewers on the page | Up to 2 `users` SELECTs + `readConfig()` per reviewer | **YES**: resolve config users in memory first; one `SELECT email, name FROM users WHERE LOWER(email) = ANY($1) OR LOWER(name) = ANY($1)` mapped to a `Map`. |
| A11 | `lib/email/gemini-batch-evaluator.ts:295-315` (`submitPendingEmailBatchJob` → `buildCxThreadContext` `:51-61`) | Every pending reply (unbounded) | 1 `robylon_webhook_payloads` thread query per reply/ticket | **YES**: prefetch all rows for the distinct `chat_id`s with `chat_id = ANY($1::text[])` and group by `chat_id`; apply the per-reply `<= sent_at` filter in memory. |
| A12 | `lib/email/gemini-batch-evaluator.ts:423-537` (`collectAndProcessEmailBatchResults`) + `lib/email/compliance-alert.ts:94,112,137` | Every Gemini result item / breach | `intent_l1` SELECT, evaluation UPDATE, `persistCxThreadSummary` UPDATE, compliance fallback SELECTs per item | **YES / PARTIAL**: prefetch `email_conversations` (`id`, `intent_l1`, `chat_id`, thread summary), agent TL names and reply texts with `ANY($1)`; collect result rows and apply one batched UPDATE (e.g. `jsonb_to_recordset`); pass resolved `tlName`/`chatId`/`replySnippet` into the Slack helper. |
| A13 | `lib/email/gemini-batch-evaluator.ts:410-417, 555-562` | Distinct `batch_job_id`s | Failed-job UPDATE per job | **YES (low)**: collect failed job IDs, one `UPDATE … WHERE batch_job_id = ANY($1)`. |
| A14 | `lib/bonds/store.ts:206-209` (`getTrackerData`); `lib/bonds/run.ts:42-65` | 4 static `SOURCES` | `successfulRuns` + up to 2 `snapshot` queries per platform (3–4×4) | **YES**: one window query (`ROW_NUMBER() OVER (PARTITION BY platform ORDER BY id DESC) <= 2`) joined to `bond_snapshots`, or fetch both run IDs' snapshots with `run_id = ANY($1)`. |
| A15 | `app/api/config/route.ts:84-85` → `lib/email/inbox.ts:81-87` | Newly added PCG inboxes (≤20) | Full 7-day webhook scan per inbox | **YES**: one `GROUP BY inbox` query returning shares for all candidate inboxes, evaluate thresholds in JS. |
| A16 | `app/api/admin/run-pending-scores/route.ts:34` and `app/api/cron/process-pending-scores/route.ts:148` → `getAgentName` (`lib/robylon/db.ts:152`); `lib/scoring/engine.ts:275`, `:429`, `:435` | Batches from `getUnscoredConversations` (`lib/robylon/db.ts:1051`) | `agents.name` SELECT per chat; `call_recordings.transcript` SELECT per chat; TL lookup per chat (`tl_name` / `getAgentTLByName`) | **YES**: extend `getUnscoredConversations` to `LEFT JOIN agents a ON a.id = c.agent_id` selecting `a.name AS agent_name, a.tl_name`; prefetch call transcripts by `chat_id = ANY($1)`; pass into `executeScoring`. |
| A17 | `app/api/cron/generate-pcg-scorecards/route.ts:110-156` → `lib/pcg/scorecard-generator.ts:323-352` | Each target RM | Full-week `pcg_call_recordings LEFT JOIN pcg_call_evaluations` query **re-run identically for every RM**; per-RM `pcg_reports` INSERT | **YES**: run the week calls query once, group by canonical RM in JS/SQL (`GROUP BY`), batch-upsert `pcg_reports` (`UNIQUE(rm_name, week_start)`) via `unnest`/`jsonb_to_recordset`. |
| A18 | `app/api/quality/update/route.ts:147-154` → `storeUpdateIQSFlag` (`lib/store.ts:409-414`) | Active flags for the chat | 1 UPDATE per flag | **YES**: single `UPDATE iqs_flags SET status='reviewed', reviewed_by=$2, reviewed_at=$3, review_note=$4, updated_at=$3 WHERE chat_id=$1 AND status = ANY($5)` (also fetch flags for that chat, not the whole store). |
| A19 | `linkCallToChat` loops: `app/api/quality/transcript/route.ts:107-124`, `app/api/call-quality/unified-score/route.ts:271-288`, `app/api/webhooks/chat/route.ts:101`, `app/api/cron/process-pending-scores/route.ts:89,97` | Unlinked call recordings | `linkCallToChat` = SELECT + 2 UPDATEs (`lib/robylon/db.ts:1385,1400,1408`) plus status UPDATE per call | **YES**: one `UPDATE call_recordings cr SET chat_id=$1, status='linked', agent_id=COALESCE(cr.agent_id, c.agent_id), updated_at=NOW() FROM conversations c WHERE c.id=$1 AND cr.id = ANY($2::text[])` with the forward/agent guard in `WHERE`; drop the per-row status UPDATE. |
| A20 | Retry bookkeeping helpers `lib/system-health/logger.ts:535-540` (`recordItemSuccess`), `:463-493` + `:409-429` (`recordItemFailure`/`logFailure`) called from `process-calls:58,62`, `email-batch-eval:104,112,155,163`, `process-pending-scores:80,107,114,120,154,160,193,199` | Every processed item | 1 UPDATE (success) / 2 queries (failure) per item | **YES**: accumulate success IDs per entity type, one `UPDATE system_item_retries … WHERE entity_type=$1 AND entity_id = ANY($2)`; multi-row insert failure logs via `jsonb_to_recordset`. |
| A21 | `app/api/pcg/admin/teams/route.ts:101-125` | Assignment entries | `UPDATE pcg_rm_directory` per entry | **YES**: `UPDATE pcg_rm_directory d SET tl_name=v.tl_name, updated_at=NOW() FROM unnest($1::text[],$2::text[],$3::text[]) v(k1,k2,tl)` matching `LOWER(TRIM(d.rm_name)) IN (v.k1,v.k2)`. |
| A22 | `app/api/admin/backfill-dispositions/route.ts:46-72` | Request body rows (unbounded) | `UPDATE conversations … WHERE id=$3 RETURNING id` per row | **YES**: `UPDATE conversations c SET tags = … FROM jsonb_to_recordset($1::jsonb) x(chat_id,disposition,sub_disposition) WHERE c.id=x.chat_id RETURNING c.id`, diff for not-found. |
| A23 | `lib/pcg/doubletick.ts:118-467` (DoubleTick webhook) | `items` array in one webhook body | Open-session SELECT + 1–2 writes per message item | **PARTIAL**: collect distinct `(customer_phone, waba_number)` pairs, preload open sessions once (`WHERE (customer_phone, waba_number) IN …` via unnest), merge turns per conversation in memory, write once per distinct conversation. |
| A24 | `lib/pcg/email-db.ts:726-733` (PCG email backfill) and `lib/pcg/db.ts:95-102` (adopt CX ticket) → `ingestPcgEmailEvent` (`email-db.ts:455,538,587,652`) | All matching payload rows (same ticket) | SELECT conversation + upsert conversation + conditional evaluation INSERT per payload | **YES/PARTIAL**: group payloads by `ticket_id` first, merge transcript in memory, one upsert per ticket (`ticket_id UNIQUE`) and one multi-row `pcg_email_evaluations` upsert. |

---

## B. Write-side N+1 loops (set-based SQL instead of JOIN)

These are genuine N+1 loops, but the fix is a multi-row statement (not a JOIN). Lower urgency than A except HRMS leave.

**HRMS leave (biggest cluster):**
- `lib/leave-credits.ts:117-123` `topUpMonthly` — ledger INSERT per user → single `INSERT … SELECT` from the grouped `have` query (`:112-115`).
- `lib/leave-credits.ts:153-157` `runHoliday` — ledger INSERT per credited person → `INSERT … SELECT` over computed rows.
- `lib/leave-credits.ts:195-236` `convertLop` — transaction + ~6 queries per candidate user; inner `:212-223` per LOP day (delete/update/upsert/ledger/event); `:225-234` per touched pending request → batch read lines/balances/held/limit with `= ANY($1::int[])`, keep per-user advisory lock, consolidate writes via `unnest` keyed by `(leave_id, day, kind)`.
- `lib/leave-credits.ts:284` — credit-alert notification per admin → `INSERT INTO notifications SELECT user_id, $1, 'credit_alert' FROM users WHERE role='admin' …`.
- `lib/leave-requests.ts:199-201` `notify` — notification INSERT per recipient → `INSERT … SELECT uid, … FROM unnest($1::int[]) uid`.
- `lib/leave-requests.ts:230-233` `replaceLines` — `leave_days` INSERT per day → multi-row `INSERT … SELECT $1, unnest(...)`.
- `lib/leave-requests.ts:436-448` `sweepDue` (`In process` due) — full transaction + `finalizeOne` (`:384-419`, `computeRequest`, `replaceLines`, events, notifications) per request → preload shared context (rules, persons, rosters, lines, balances, held, counts) for the batch of 20; keep the advisory lock per request; batch its writes. **PARTIAL.**
- `lib/leave-requests.ts:453-464` (expired auto-rejected) — transaction + 6 queries per expired row (unbounded, runs on every leave GET via `sweepDue`) → one locked transaction, `leave_id = ANY($1)` updates and multi-row event/notification inserts.
- `lib/leave-server.ts:157-176` pattern-change reconciliation (`applyReconciled`) — per changed day/kind `leave_days` writes + ledger insert → `unnest` batches.
- `lib/leave-controls.ts:171-175` save controls — settings upsert, limits upsert, `hrms_audit` insert per changed value → unnest upserts + one multi-row audit insert (`lib/roster-server.ts:45`).

**Other write loops:**
- `app/api/cron/process-pcg-evaluations/route.ts:40-75` `syncShortCalls` — eval upsert + recording update per short call → multi-row upsert (`call_id = ANY` / unnest) + single `UPDATE … FROM (VALUES …)`.
- `lib/pcg/sop-alert.ts:829-877` `savePcgSopTriggers` (INSERT per trigger) and `:969-974` `updatePcgSopSlackStatus` (UPDATE per trigger; loops at `lib/scoring/pcg-pipeline.ts:1086-1110` and `app/api/pcg/sop-triggers/route.ts:118-139`) → multi-row `INSERT … RETURNING *`, batch update via `FROM (VALUES …)`.
- `lib/exotel/sync.ts:77-109` — upsert per Exotel call → one `INSERT … SELECT FROM jsonb_to_recordset($1::jsonb) ON CONFLICT (call_sid) DO UPDATE` (chunk if >100).
- `lib/settings-history.ts:32-36` — history INSERT per changed setting → one `INSERT … SELECT FROM unnest/jsonb_to_recordset`.
- `app/api/admin/retranscribe-calls/route.ts:167` (per-call transcript UPDATE + disposition UPDATE; LLM part stays per call) → have `transcribeCall` return results, batch UPDATE after `Promise.allSettled`.
- `lib/scoring/engine.ts:97-179` `scoreLinkedCallsForChat` — per-linked-call transcript/status/IQS writes around `runCallPipeline` → batch the DB writes keyed by `call_recordings.id`; keep audio/LLM per call.
- `lib/leave-views.ts` `requestDetail` / `leaveMe` are already single-request queries (not N+1).

---

## C. Intrinsically per-item pipelines (not JOIN-fixable — bound/batch only)

Keep the per-item LLM/audio call, but prefetch shared reads and batch bookkeeping as above:
- `app/api/cron/email-batch-eval/route.ts:100-128, 151-179` — `evaluateSingleReplySync` / `evaluatePcgEmailReplySync` per pending reply (~4 queries + LLM each). Prefetch conversation/thread/compliance data (A11, A12), batch status updates and retry bookkeeping (A20).
- `app/api/cron/process-calls/route.ts:51-74` — full `runCallPipeline` per call; batch bookkeeping/status updates.
- `app/api/cron/process-pending-scores/route.ts:64, 137, 177` — per-call/per-chat pipeline + bookkeeping; apply A16/A19/A20.
- `app/api/cron/process-pcg-evaluations/route.ts:147-180` — `runPcgCallPipeline` per call; prefetch recording/transcript with `call_id = ANY($1)`, batch eval insert + recording update + `system_item_retries`.
- `app/api/cron/process-pcg-chat-evaluations/route.ts:81-118` — prior-session SELECT + evaluation INSERT + conversation UPDATE + retries per conversation → preload prior sessions by `customer_phone = ANY($1)`, batch writes.
- `app/api/cron/pcg-close-inactive/route.ts:42-46` — have `closeInactivePcgConversations` return full rows (`RETURNING id, customer_phone, waba_number, transcript, …`) instead of re-fetching in the pipeline; batch writes.
- `app/api/admin/re-evaluate-calls/route.ts:40-44` and `app/api/admin/evaluate-pending-calls/route.ts:43-47` — unbounded full `runCallPipeline` per call; add `LIMIT`/time budget (not a JOIN fix).
- `app/api/cx/qa/rerun-calls/route.ts:38-51` — sequential `runCallPipeline` + intentional delay; no SQL consolidation possible.
- `app/api/cron/generate-scorecards/route.ts:91-134` — per-agent `generateScorecard` data SELECT (`lib/scorecard/generator.ts:201`) + `ir_reports` upsert; batch the data query (`agent_id = ANY($1)`) and collect upserts.
- `lib/email/gemini-batch-evaluator.ts:423-537` — item loop SQL covered in A12; Gemini parsing/Slack posts remain per item.

**Client-side note:** `components/settings/UsersManager.tsx:266` fires one `PATCH /api/cx/admin/agents` per changed agent in `Promise.all` — a UI-level N+1 (not SQL). A bulk PATCH or sequential loop would be cleaner if revamped.

---

## Suggested implementation order

1. **A1–A3, A6–A9** (leave approvals/controls, CX weekly/agent dashboards, IR reports) — biggest user-facing read wins, pure SQL consolidation, no schema changes.
2. **A10–A12, A16, A19–A22** (email evaluator prefetches, pending-score enrichment, call linking, retry bookkeeping, teams/dispositions) — remove the remaining read/update storms.
3. **A4, A5, A13–A15, A17, A18, A23, A24** (leave credit checks, bonds, config inbox share, PCG scorecards/ingestion, quality flags).
4. **B (HRMS leave first)** — convert write loops to set-based SQL; leave the per-user advisory-lock semantics intact.
5. **C** — only prefetch/batch bookkeeping and add batch bounds; do not rewrite LLM orchestration.

Reuse existing utilities: `query`, `withTransaction` (`lib/cx/db.ts:106,132`); `= ANY($1::…)` pattern already used e.g. `lib/leave-server.ts:38`, `app/api/quality/flag/route.ts:218`; `getUnscoredConversations` (`lib/robylon/db.ts:1051`); `holidayDue`/`runHoliday`/`convertLop` (`lib/leave-credits.ts`); `getPcgRmDirectory()` (cached directory); `loadRules`/`computeRequest`/`loadPerson` (`lib/leave-requests.ts`, `lib/leave-server.ts`).

## Verification (when implementing)

- `npx tsc --noEmit` and `npm test` (existing suite already includes `scripts/leave.test.ts`, `leave-rules.test.ts`, `hrms.test.ts`, `roster.test.ts`, `sla-analytics.test.ts`, `email-ui.test.ts`, `portal-usage.test.ts`, etc.).
- For each changed endpoint, compare JSON responses before/after against a Neon branch (or captured fixtures) for: `GET /api/leave/approvals?tab=waiting|done`, `GET /api/cx/admin/agents`, `/api/cx/tl/wow-trend`, `/api/cx/agent/my-performance`, `/api/ir/reports`, `/api/email-evaluations`, `/api/bonds`, `PATCH /api/config` (inbox share), `POST /api/cron/generate-pcg-scorecards`, quality update/flag, and leave credit runs (`creditCheck`, `retryCredits`, `convertLop`).
- Count statements per request (temporary query counter around `lib/cx/db.ts:query` in a dev run, or inspect the built-in `slow query` log) before vs after; expected reduction: e.g. approvals wait list from `~20 × N` to `~6` constant queries.
- Run `EXPLAIN (ANALYZE, BUFFERS)` on the new aggregate/JOIN queries against production-like data sizes (`leave_days`, `leave_ledger`, `cx_qa_audits`/`cx_csat_responses`/`cx_tickets`, `robylon_webhook_payloads`, `pcg_call_recordings`); add indexes via a new idempotent migration (`db/migrations/050_…sql`; next migration numbering starts after 049) only where the plan shows a sequential scan on FK/join columns.
- For write-side changes, wrap multi-statement conversions in `withTransaction` and assert idempotency (re-run `runHoliday`/`runMonthly`/`convertLop`/`settings-history` twice → no duplicate rows; respect `ON CONFLICT DO NOTHING`/`credit_key` unique index).
