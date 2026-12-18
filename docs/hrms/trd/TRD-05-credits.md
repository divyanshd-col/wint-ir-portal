# TRD-05 Leave credits

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-07-leave-credits](../prd/PRD-07-leave-credits.md) (also [PRD-00-hrms-overview](../prd/PRD-00-hrms-overview.md)) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. "IST" is Asia/Kolkata. The Vercel server runs in UTC, so every date the code compares is an IST date string from `lib/ist.ts` (`toIstDate`, `addDays`). Anything not confirmed from code or config is marked **[verify]**.

---

## 1. Overview and scope

The credit engine puts days into the append-only leave ledger (`leave_ledger`) on a fixed schedule, and turns unpaid leave (LOP) into leave once balance arrives. It also checks every morning that nobody was missed and tells admins if somebody was.

In scope:

| Area | What it does |
|---|---|
| Monthly credit | On the 1st of each month, every eligible person gets `yearly_leave_count ÷ 12`, in quarter days. |
| Holiday credit | One extra day (less any leave taken that day) for people rostered to work on a holiday. Credited the day after the holiday, or at once when a holiday in the past is added. Reversed if the holiday is deleted. |
| Joiner credit | A person added through People management gets a part-month credit for the month they join (the full monthly credit if they join on the 1st). |
| Yearly count change | When `yearly_leave_count` changes mid-month, the current month's credit is topped up or taken back (`topUpMonthly`). |
| LOP conversion | After new balance arrives, LOP not yet in a locked payroll month turns into leave, earliest date first (`convertLop`, `planConversion`). |
| Daily cron | `GET /api/cron/leave-credits?step=credit\|convert\|check`, protected by `CRON_SECRET`. |
| Credit check and alerts | 9:00 am IST check, gap filling, once-a-day alert to admins, Retry. |
| Credit status screen | Data for `/leave/credit-status` (`creditStatus`). |

Out of scope (see other TRDs): the controls that change `yearly_leave_count` and holidays (TRD-06), adjustments and the payroll file (TRD-07), the people flows that call `creditJoiner` (TRD-08), who may see Credit status (`credit_alerts` rule, TRD-09).

Design principles visible in the code:

1. **One ledger line per person per key.** Every credit carries a `credit_key`; a unique partial index makes a second line impossible. Every job is therefore safe to run again and "only fills gaps" (comment in `lib/leave-credits.ts`).
2. **Never block on the clock.** Missed runs are repaired by the 9:00 am check, by a seven-day look-back for holidays, and by a manual Retry.
3. **All amounts are quarter days.** `quarter(n) = Math.round(n * 4) / 4` (`lib/leave.ts`); `floorQuarter` is local to the credit file.

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-credits.ts` | The whole engine: pure rules (`monthlyAmount`, `holidayAmount`, `payrollMonthOf`, `payrollLockAt`, `isPayrollLocked`, `monthLabel`, `planConversion`), settings readers (`yearlyLeaveCount`, private `negativeLimit`), runs (`runMonthly`, `creditJoiner`, `runJoiners`, `topUpMonthly`, `holidayDue`, `runHoliday`, `reverseHoliday`, `convertLop`, `creditCheck`, `retryCredits`, `runDaily`), and `creditStatus`. |
| `app/api/cron/leave-credits/route.ts` | Cron entry. Authenticates, validates `step`, then runs `applyDue` and `freezeDue` (credit step only) before `runDaily`. `maxDuration = 120`. |
| `app/api/cron/leave-sweep/route.ts` | Separate per-minute cron for request decisions (not credits); listed here because it shares the `CRON_SECRET` pattern and `requestsReady` guard. |
| `app/api/leave/credit-status/route.ts` | `GET`: Credit status data (admin only, rule `credit_alerts`). |
| `app/api/leave/credit-status/retry/route.ts` | `POST`: Retry (admin only, rule `credit_alerts`); writes audit `credit_retry`. |
| `lib/leave-people.ts` | Calls `creditJoiner` from `addPerson`; `applyDue` runs in the cron before the credits. |
| `lib/leave-controls.ts` | Calls `topUpMonthly` (yearly count change), `runHoliday` (holiday added in the past), `reverseHoliday` (holiday deleted). |
| `lib/leave-adjust.ts` | `afterAdjustment` calls `convertLop` for one person after a positive adjustment. |
| `lib/leave-permissions.ts`, `lib/leave-permissions-rules.ts` | `credit_alerts` rule: gates the screen, the Retry route and who is alerted (`permOf(perms, 'admin', 'credit_alerts')`). |
| `components/hrms/leave/CreditStatusScreen.tsx` | The screen. |
| `components/hrms/leave/NotificationsScreen.tsx`, `HrmsBell.tsx` | Show the `credit_alert` notification with a Retry button. |
| `vercel.json` | Cron schedules. |

### Daily schedule

`vercel.json` crons (Vercel cron expressions are UTC):

| Path | UTC schedule | IST time | Purpose |
|---|---|---|---|
| `/api/cron/leave-credits?step=credit` | `30 18 * * *` | 00:00 | Holidays of the past 7 days, monthly credit on the 1st, joiners, LOP conversion (plus `applyDue` and `freezeDue` first). |
| `/api/cron/leave-credits?step=convert` | `35 18 * * *` | 00:05 | LOP conversion again, for balance that arrived after the first pass. |
| `/api/cron/leave-credits?step=check` | `30 3 * * *` | 09:00 | Check, gap fill, alert. |
| `/api/cron/leave-sweep` | `* * * * *` | every minute | Request decisions (not part of credits). |

Vercel sends `Authorization: Bearer $CRON_SECRET` on cron invocations when the `CRON_SECRET` environment variable is set [verify: variable set in every environment; per-minute cron needs a Vercel plan that allows it].

```mermaid
flowchart TD
  C["Vercel cron 00:00 IST step=credit"] --> A{"Bearer CRON_SECRET ok?"}
  A -- no --> U["401"]
  A -- yes --> R{"requestsReady?"}
  R -- no --> S["200 ok skipped"]
  R -- yes --> D["applyDue: exits and role changes"]
  D --> F["freezeDue: payroll months"]
  F --> H["runHoliday for holidays in last 7 days"]
  H --> M{"today is the 1st?"}
  M -- yes --> MM["runMonthly"]
  M -- no --> J
  MM --> J["runJoiners"]
  J --> L["convertLop"]
  L --> OK["200 JSON of results"]
  D -. throws .-> E["500, nothing credited this run"]
  F -. throws .-> E
```

---

## 3. Data model

### 3.1 `leave_ledger` (migration 038, extended in 049)

Append-only: trigger `leave_ledger_append_only` rejects `UPDATE` and `DELETE`. A balance is `SUM(amount)` per user.

| Column | Type | Notes |
|---|---|---|
| `id` | `BIGSERIAL` PK | |
| `user_id` | int, FK `users` | |
| `entry_type` | text | Credit types used by this engine: `Monthly credit`, `Holiday credit`, `Holiday deleted, credit reversed`, `LOP converted to leave`. (A part-month credit is also stored as `Monthly credit`.) |
| `amount` | `NUMERIC(6,2)` | Signed. Quarter-day steps. |
| `leave_id` | text, nullable | Set for `LOP converted to leave`. |
| `description` | text | Human-readable maths, shown on the statement. |
| `entry_at` | timestamptz default now | |
| `payroll_month` | date, nullable | Not set by this engine (see TRD-07). |
| `created_by_user_id` | int, nullable | `NULL` for cron work; the admin for retry/change runs. |
| `credit_key` | text, nullable (049) | Idempotency key. |
| `reason` | text, nullable (049) | Used by adjustments, not credits. |

Index: `uq_leave_ledger_credit` UNIQUE on `(user_id, credit_key) WHERE credit_key IS NOT NULL` (049). Index `(user_id, entry_at, id)` from 038.

### 3.2 Credit keys

| Key | Written by | Meaning |
|---|---|---|
| `monthly:YYYY-MM` | `runMonthly`; `creditJoiner` when the person joins on the 1st | Monthly credit for that month. |
| `join:YYYY-MM` | `creditJoiner` | Part-month credit for the joining month. |
| `monthly-top:YYYY-MM:N` | `topUpMonthly` | N-th correction after a yearly count change in that month. |
| `holiday:YYYY-MM-DD` | `runHoliday` | Holiday credit. |
| `holiday-rev:YYYY-MM-DD` | `reverseHoliday` | Reversal of a holiday credit. |
| `entry:<requestId>`, `rehire:<date>` | `saveAdjustment`, `addPerson` (not credits; same index) | See TRD-07 and TRD-08. |

### 3.3 `credit_runs` (migration 049)

One row per run, for the Credit status page.

| Column | Type | Notes |
|---|---|---|
| `id` | `BIGSERIAL` PK | |
| `kind` | `VARCHAR(12)` CHECK `monthly, holiday, conversion, check` | |
| `period` | text | `YYYY-MM` for monthly and check; `YYYY-MM-DD` (the holiday) for holiday; today's IST date for conversion. |
| `run_at` | timestamptz default now | |
| `due`, `done` | int | People due a credit and people who have it (conversion: people with LOP looked at). |
| `amount` | `NUMERIC(6,2)` nullable | Per-person amount for monthly runs. |
| `status` | `VARCHAR(8)` CHECK `ok, partial, failed` | |
| `note` | text | Shown to admins. |
| `detail` | JSONB | `{ missing: [names] }` by default; check runs store `{ problems }`; conversion stores `{ people, days, rechecked }`. |
| `triggered_by` | `VARCHAR(8)` CHECK `cron, retry, change` | |
| `triggered_by_user_id` | int FK `users` ON DELETE SET NULL | |

Index: `idx_credit_runs_kind (kind, run_at DESC)`.

### 3.4 Other tables touched

| Table | Use |
|---|---|
| `leave_settings` (038) | Reads `yearly_leave_count`, `negative_limit` (default `-2` if missing or not a number). |
| `holidays` (038) | `day` PK, `name`. |
| `users` | Eligibility and start date: `status`, `platform_domain`, `role`, `joined_on` and `created_at` (`joined_on` added in 052). |
| `roster_patterns`, `roster_assignments` (035/036) | Rostered / week-off decision in `holidayDue`. |
| `leave_requests`, `leave_days` (038) | Leave charge on the holiday; LOP lines that get converted. |
| `leave_events` (039) | Event `lop_converted` and `in_process`. |
| `notifications` (039, `kind` added in 049) | `credit_alert` messages with `acked_at`. |
| `hrms_audit` (035) | `credit_retry` written by the Retry route. |

---

## 4. Core logic and algorithms

### 4.1 Who earns credits

SQL fragment `ELIGIBLE` in `lib/leave-credits.ts`:

```
(u.status = 'active' OR (u.status = 'invited' AND u.joined_on IS NOT NULL))
AND u.platform_domain <> 'pcg' AND u.role IN ('agent','tl','quality')
```

- A person invited through People management earns from their joining date even before setting a password.
- Admins (HR, Sr TL, Manager) are outside the leave rules and are never credited. Disabled people are not credited.
- `SINCE = COALESCE(u.joined_on, u.created_at::date)` is the date a person starts earning; people from before joining dates were kept use their record creation date.

### 4.2 Monthly credit: `runMonthly(db, period, t)`

1. `yearlyLeaveCount(db)`: reads `leave_settings.yearly_leave_count`; null when missing, not finite, or `<= 0`.
2. If null: record a `failed` run with the note "The yearly leave count is not set in Controls, so nobody was credited." and return. Nothing is inserted.
3. `amount = monthlyAmount(yearly) = quarter(yearly / 12)`. Examples from `scripts/leave-credits.test.ts`: 30 a year gives `2.5`, 33 gives `2.75`, 36 gives `3`, 32 gives `2.75` (2.666... rounds to the nearest quarter).
4. One statement inserts all missing lines:
   `INSERT INTO leave_ledger (...) SELECT ... FROM users u WHERE ELIGIBLE AND SINCE <= '<period>-01' ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING`, with key `monthly:<period>`, entry type `Monthly credit`, description `Monthly credit for <Month YYYY>: <yearly> days a year ÷ 12`.
5. `monthlyMissing` recounts: `due` = eligible people with `SINCE <= first of month`; `missing` = those without a line keyed `monthly:<period>`.
6. Record a `credit_runs` row: `status = ok` when `done >= due`, else `partial`, with a note listing the names.

Who is not "due": people whose start date is after the 1st. They get a part-month credit when added (4.4).

### 4.3 Holiday credit: `holidayDue`, `runHoliday`, `reverseHoliday`

`holidayDue(db, day)` computes, from the roster and leave as they are now, one row per eligible person (with `SINCE <= day`):

| State | Condition | Amount |
|---|---|---|
| `no-roster` | `patternOn(...)` is null: no pattern assigned for that day | 0 |
| `week-off` | `isOff(patterns, type, day)` | 0 |
| `credit` | rostered and leave charge < 1 | `holidayAmount(charge) = quarter(max(0, 1 - charge))` |
| `leave` | rostered, leave charge is a full day | 0 |

Leave charge is `SUM(leave_days.charge)` for that day with `leave_days.state <> 'cancelled'` and request status in `LIVE_STATUSES` (`Approved`, `Auto-approved`, `Taken`) plus `In process` and `Pending for approval`. Both leave and LOP lines count (no filter on `kind`). A half-day leave gives a `0.5` holiday credit and the description gets "(half day)".

`runHoliday(db, day, t)`:

1. If the date is not in `holidays`: record a `failed` run "`<date>` is not in the holiday list." and stop.
2. Insert a `Holiday credit` line per `credit` person with key `holiday:<day>`, `ON CONFLICT DO NOTHING`.
3. Recount who has the key; record `ok`/`partial`; the note explains that week-offs and full-day leave get nothing.

**When it runs (past versus future holidays):**

| Case | What happens |
|---|---|
| Holiday is today or in the future | Nothing at once. The credit step at 00:00 IST the day after picks it up (`day < today AND day >= today - 7`). |
| Holiday is added with a date before today (IST) | `addHoliday` (TRD-06) calls `runHoliday(..., { by: 'change', userId })` immediately, with no 7-day limit. |
| Cron misses a night | The next night's run and the 9:00 check cover the last 7 days. A holiday older than a week with no credit is not repaired automatically. |

Because credit is computed at the time it runs, a person who applies for leave on the holiday after the credit ran keeps the credit; a person whose leave was approved before the run does not get it. [verify against PRD-07 intent].

`reverseHoliday(db, day, byUserId)` (called by `deleteHoliday`, TRD-06):

1. Selects every `holiday:<day>` line without a matching `holiday-rev:<day>` line for the same user.
2. For each: reads the balance, inserts `Holiday deleted, credit reversed` with `-amount` and key `holiday-rev:<day>` (`ON CONFLICT DO NOTHING`), and adds the name to `below` when `balance - amount < negative_limit`.
3. Reversal is always applied, even below the negative limit; the names in `below` are returned so the admin sees a warning.

If the holiday had not been credited yet, there are no lines and the reversal does nothing.

### 4.4 Joiner credit: `creditJoiner`, `runJoiners`

`partMonthCredit(joinedOn, monthly)` in `lib/leave-people-rules.ts`:

```
days   = days in the joining month
left   = days - dayOfMonth + 1        (the joining day counts)
raw    = monthly * left / days        (stored rounded to 2 decimals for display)
credit = full ? monthly : Math.ceil(raw - 1e-9)     (whole days, rounded up)
full   = (dayOfMonth === 1)
```

`creditJoiner(db, userId, joinedOn, yearly, byUserId)`:

- key is `monthly:<YYYY-MM>` when `full`, else `join:<YYYY-MM>`; entry type `Monthly credit`; the description shows the sum (for example "Part-month credit for December 2026: 1.75 × 22 ÷ 31 = 1.24, rounded up to a whole day").
- Inserted with `ON CONFLICT DO NOTHING ... RETURNING id`; returns `{ amount, key }` or `null` when the person already had it.

Callers:

| Caller | When |
|---|---|
| `addPerson` (`lib/leave-people.ts`) | Immediately when `joinedOn <= today` (IST). Returns the credit in the API response. |
| `runJoiners(db, today)` | In the 00:00 credit step: everyone eligible with `joined_on` between the 1st of this month and today. A joining date in the future is credited on the night its date arrives. |

Edge cases:

- If `yearly_leave_count` is not set, `runJoiners` credits nobody and returns `{ credited: 0 }`.
- A joiner whose joining month has already passed without a credit (cron failures across a month end) is not filled by `runJoiners` (it only looks at the current month) [verify: addPerson only allows joining dates from the 1st of the current month, so this needs a missed run across month end].
- Rounding up to a whole day can exceed the monthly credit when the monthly amount is under 1 (for example `monthly = 0.5`, joining on the last day gives `1`). See section 12.

### 4.5 Yearly count change: `topUpMonthly(db, period, yearly, byUserId)`

Called by `saveControls` (TRD-06) for the current IST month after `yearly_leave_count` changes. For every eligible person who already has this month's credit (`monthly:<period>` or `monthly-top:<period>:%`):

1. `diff = quarter(newMonthlyAmount - SUM(existing lines for the month))`.
2. If `diff !== 0`, insert a `Monthly credit` line with key `monthly-top:<period>:<N+1>` where N is the number of earlier top-ups.
3. People who only have a part-month `join:` line are not topped up (they are not in the `have` query).
4. If the month's credit has not run yet (change before the 1st run), nobody is topped up; `runMonthly` then uses the new count.

Earlier months never change.

### 4.6 LOP conversion: `convertLop(userIds | null, t)` and `planConversion`

Trigger points: cron credit step, cron convert step, 9:00 check, Retry, and `afterAdjustment` for one person after a positive adjustment.

1. Candidates (read in a short transaction): users with `leave_days.kind = 'lop'`, `state <> 'cancelled'`, request status in `Approved, Auto-approved, Taken, Pending for approval`, optionally limited to `userIds`.
2. For each candidate, its own transaction:
   - `pg_advisory_xact_lock(727001)` (the shared leave lock) and `SELECT ... FROM users ... FOR UPDATE`.
   - Lock the person's LOP `leave_days` and request rows `FOR UPDATE OF d, r`.
   - `bal = SUM(leave_ledger.amount)`; `held` = `leave` charge of requests in `In process`, `Pending for approval`, `Auto-rejected`; `room = bal - held - negative_limit`.
   - `planConversion(lines, room)`: sort by day then `leave_id`; `left = max(0, floorQuarter(room))`; skip lines where `locked` (the day's payroll month is locked per `isPayrollLocked(day, now)`); convert `min(charge, left)` rounded to a quarter.
3. Apply the plan per line: delete the LOP `leave_days` row (or reduce its `charge`), insert or increase the matching `kind = 'leave'` row, and for live requests (Approved, Auto-approved, Taken) insert a `LOP converted to leave` ledger line with `-amount` (the debit). Waiting requests only change kind. A `lop_converted` event is written for every converted line.
4. A request in `Pending for approval` that was sent to the TL only because of LOP, and has no LOP left (`with_level = 'tl'`, `sent_to_tl` false, an earlier `sent` event whose text mentions LOP), goes back to `In process` with `window_ends_at = NOW() - 1 second` and `holds_spot = TRUE`, so the next sweep re-decides it. Event `in_process` is written.
5. After the loop, a `conversion` run is recorded when there were candidates or the caller is not the cron (so manual retries always leave a trace).

LOP in a locked payroll month stays LOP. The payroll month rule (25th to 24th, locks at 23:59 IST on the 24th) is in `payrollMonthOf`, `payrollLockAt`, `isPayrollLocked`.

```mermaid
flowchart LR
  B["Balance arrives: credit, extra day, positive adjustment"] --> C["convertLop"]
  C --> P["planConversion: earliest day first, skip locked months"]
  P --> L["Convert leave_days lop to leave"]
  L --> G{"Request live?"}
  G -- yes --> D["Ledger: LOP converted to leave, minus amount"]
  G -- no --> W["Only kind changes"]
  L --> R{"Sent to TL only for LOP and none left?"}
  R -- yes --> I["Back to In process for a re-check"]
```

### 4.7 Credit check: `creditCheck(db, t)` (09:00 IST)

1. `today`, `period`, `yearly`. If `yearly` is null, add a problem "The yearly leave count is not set in Controls."
2. Monthly: `monthlyMissing`. If anyone is missing, run `runMonthly(..., { by: 'retry' })` and re-count. Missing after that is a problem.
3. Holidays: for each holiday in `[today - 7, today)`: compute people due, compare with `holiday:<day>` lines; if any are missing run `runHoliday(..., { by: 'retry' })`, then re-count. Still missing is a problem.
4. `convertLop(null, { by: 'retry' })` for anyone credited whose LOP should have converted.
5. Record a `check` run (`ok` when there are no problems, else `partial`; never `failed`).
6. If ok: acknowledge every open `credit_alert` notification (`acked_at`, `read_at`).
7. If not ok: unless an unacknowledged `credit_alert` already exists with `created_at::date = CURRENT_DATE`, and only when `permOf(await loadPerms(db), 'admin', 'credit_alerts')` is on, insert one `notifications` row (`kind = 'credit_alert'`, text = the run note) for every active admin (`role = 'admin' AND status = 'active' AND platform_domain <> 'pcg'`: HR, Sr TL, Manager).

Note that gap fills driven by the cron check are recorded with `triggered_by = 'retry'` (see section 12).

### 4.8 Retry: `retryCredits(db, userId)`

Runs `runMonthly` for the current month, `runHoliday` for each holiday in the last 7 days, `convertLop`, then `creditCheck`, all with `by: 'retry'` and the admin's id. Returns the check outcome. The route writes `hrms_audit` action `credit_retry` with `{ due, done, status }`.

### 4.9 Daily runner: `runDaily(db, step)`

| Step | Work |
|---|---|
| `credit` | `runHoliday` for each holiday with `day < today AND day >= today - 7` (ordered by day); if `today` ends with `-01`, `runMonthly(today's month)`; `runJoiners(today)`; `convertLop(null)`. Order: holiday, monthly, joiners, conversion, as the rules ask. |
| `convert` | `convertLop(null)`. |
| `check` | `creditCheck`. |

The route runs `applyDue` and `freezeDue` before `runDaily` for the `credit` step only:

- `applyDue` (`lib/leave-people.ts`): disables people whose last day in team has passed and applies due role changes (TRD-08).
- `freezeDue` (`lib/leave-payroll.ts`): freezes payroll months whose lock time has passed (TRD-07).

### 4.10 Credit status data: `creditStatus(db)`

Returns `{ yearly, period, check, runs: { monthly, conversion, holiday }, holiday, people[] }`:

- `latest(kind)`: newest `credit_runs` row per kind (`ORDER BY run_at DESC, id DESC LIMIT 1`).
- `period` = latest monthly run's period, or this month.
- `holiday` = the holiday of the latest holiday run, if it still exists.
- `people[]`: for each eligible person with `SINCE <= first of period`: name, role, TL name (latest `reporting_lines` row, not date-filtered), monthly state (`credited` with amount and first `entry_at`, or `missing`), and for the latest holiday: `credited`, `missing`, `week-off`, `leave` or `none`, from `holidayDue`.

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/cron/leave-credits?step=credit\|convert\|check` | GET | Daily credit jobs. `400` for any other `step`. | `Bearer $CRON_SECRET` |
| `/api/cron/leave-sweep` | GET | Per-minute request sweep (not credits). | `Bearer $CRON_SECRET` |
| `/api/leave/credit-status` | GET | `creditStatus` JSON. `503` with "Leave tables are missing. Run migrations 038 and 039 on this database." when `requestsReady` is false. | Admin with `credit_alerts` on |
| `/api/leave/credit-status/retry` | POST | `retryCredits`; response `{ ok, check }` (`ok` only when the check is `ok`). | Admin with `credit_alerts` on |
| `/api/notifications`, `/api/notifications/[id]` | GET/PATCH | Show and acknowledge the `credit_alert` message (outside `/leave`). | Signed-in user |

Cron responses:

- Success: `{ ok: true, step, people?, payroll?, ...runDaily result }`.
- Leave tables missing: `{ ok: true, skipped: 'leave tables not ready' }`.
- Failure: `500 { ok: false, step, error: 'The credit run failed. Check the logs; run it again from Credit status.' }`.

---

## 6. Security and permissions

| Control | Detail |
|---|---|
| Cron authentication | `process.env.CRON_SECRET` must be set and the `Authorization` header must equal `Bearer <secret>`. If the variable is missing the route returns `401` (fails closed). |
| Credit status and Retry | `leaveActor(['leave:use:access', 'leave:approve:access'])` (both skills), then `role === 'admin'` (403 otherwise), then `requireRule(role, 'credit_alerts')` (403 `NOT_ALLOWED` if the Permissions switch is off). `leaveActor` re-checks `users.status = 'active'` and the CX domain on every call. |
| Who is alerted | Only when `credit_alerts` is on for the admin role; recipients are all active admins. |
| Navigation | The Credit status menu entry is hidden when `credit_alerts` is off for the role (`components/hrms/nav.ts`, TRD-09). |
| Data exposure | Per-person monthly and holiday state (names, amounts) is visible to admins only. |
| SQL | All queries are parameterised; the only interpolated fragments (`ELIGIBLE`, `SINCE`) are module constants. |

---

## 7. Concurrency, consistency and idempotency

| Mechanism | Where | Effect |
|---|---|---|
| Unique partial index `uq_leave_ledger_credit` | every credit insert | Two runs, a cron plus a Retry, or two cron overlaps cannot credit twice. All credit inserts use `ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING`, except `topUpMonthly`, which inserts without `ON CONFLICT` (see below). |
| Advisory lock 727001 | `convertLop` (per person, per transaction) | Serialises conversion with decisions, balance changes, adjustments and the sweep. |
| `SELECT ... FOR UPDATE` on user and on the LOP rows | `convertLop` | No concurrent change to the same person's lines. |
| Per-person transactions | `convertLop` | One person failing does not undo the others, but an exception aborts the loop and the rest wait for the next run. |
| No transaction around the credit loops | `runHoliday`, `reverseHoliday`, `creditJoiner`, `topUpMonthly` run on the passed `db` | `runDaily` and the route pass `{ query }` (auto-commit), so a failure part-way leaves partial credits. That is safe because reruns fill gaps. `saveControls` and `addPerson` pass a transaction handle, so their credits are atomic with the change. |
| `topUpMonthly` keying | `monthly-top:<period>:<N+1>` where N counts existing top-ups | Two concurrent yearly-count changes cannot collide because `saveControls` holds advisory lock 727002. A collision would raise `23505` and fail the save [verify]. |
| Cron overlap | credit step and convert step 5 minutes apart | Safe: both end in `convertLop`, which is idempotent (it only converts what the current balance allows). |

Rounding: every amount goes through `quarter`; `planConversion` floors the room to a quarter and never converts more than a line's remaining charge.

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| `CRON_SECRET` not set | All cron calls `401` | Set the variable in Vercel. |
| Leave tables not migrated | Cron returns `ok, skipped`; screens return `503` | Apply 038, 039, 049 (`scripts/apply-migration.mjs`, `scripts/apply-049-leave-credits.mjs`). |
| `yearly_leave_count` unset | `runMonthly` records `failed`; `runJoiners` credits nobody; check reports the problem | Set it in Controls, then Retry. |
| `applyDue` or `freezeDue` throws | The whole credit step returns `500`; no holiday, monthly, joiner or conversion work runs that night | The 9:00 check fills monthly and last-7-day holidays; `runJoiners` is not part of the check, so a joiner is credited at the next 00:00 run [verify]. |
| One run throws mid-way | Lines already inserted stay; `500` | Rerun (Retry or next cron). |
| Cron did not run at all | Nothing credited | 9:00 check fills gaps and alerts; admin presses Retry. |
| Holiday older than 7 days uncredited | Not repaired automatically | Manual adjustment (TRD-07). |
| Holiday re-added after delete | The old `holiday:<day>` lines still exist (the reversal is a separate line), so `ON CONFLICT DO NOTHING` skips everyone and no credit is given again | Manual adjustment [verify with a test]. |
| Alert noise | At most one unacknowledged `credit_alert` per day per run of the check | Acknowledged automatically by the next clean check. |

---

## 9. Observability

- `credit_runs` is the operational log: every monthly, holiday, conversion and check run, with who triggered it (`triggered_by`, `triggered_by_user_id`), counts, status, note and `detail`. Use `SELECT ... FROM credit_runs ORDER BY run_at DESC` for history.
- Credit status screen shows the latest run per kind and per-person state.
- `hrms_audit` action `credit_retry` records manual retries; the audit log screen formats it (`lib/leave-audit.ts`: "`done` of `due` credited").
- Admin notifications (`credit_alert`) are the push signal.
- Route failures log `console.error('[leave-credits]', step, message)` to Vercel logs. The conversion and check functions do not log to the console.
- No metrics or tracing beyond this [verify].

---

## 10. Testing

Unit tests (run with `npx tsx --test`, part of the `test` script in `package.json`):

| File | Covers |
|---|---|
| `scripts/leave-credits.test.ts` | `monthlyAmount`, `holidayAmount`, `payrollMonthOf`, `payrollLockAt`, `isPayrollLocked`, `monthLabel`, `planConversion`. |
| `scripts/leave-people.test.ts` | `partMonthCredit`, `validateLastDays`, `isIso`. |
| `scripts/leave-rules.test.ts` | The rules engine that decides requests (context for LOP). |

Not covered by unit tests: any database path (`runMonthly`, `runHoliday`, `reverseHoliday`, `creditJoiner`, `runJoiners`, `topUpMonthly`, `convertLop` transactions, `creditCheck`, `creditStatus`) and the cron route. The external API and browser regression suites live outside this repository [verify the current status of those suites with the owners].

Suggested manual checks after a deploy: run each `step` with the bearer token against a copy of production and confirm a second call changes nothing.

---

## 11. Migration and rollout

| Migration | Adds |
|---|---|
| `db/migrations/038_leave_engine.sql` | `leave_ledger`, `leave_days`, `leave_requests`, `holidays`, `leave_settings` (`negative_limit = -2` seeded). |
| `db/migrations/039_leave_requests.sql` | `leave_events`, `notifications`, request columns. |
| `db/migrations/049_leave_credits.sql` | `credit_key`, `uq_leave_ledger_credit`, `credit_runs`, `notifications.kind`, `leave_ledger.reason`, `leave_requests.applied_by_user_id`. Additive and safe to run again. |
| `db/migrations/052_hrms_admin.sql` | `users.joined_on` used by eligibility. |

Applied by hand (Neon): `scripts/apply-049-leave-credits.mjs`, `scripts/apply-052-hrms-admin.mjs`, or `scripts/apply-migration.mjs <file>`. Order: 038, 039, 049, 052 before the cron routes are deployed, or the routes return `skipped`.

Rollout checklist: set `CRON_SECRET`; set `yearly_leave_count` in Controls before the first 1st-of-month; confirm the three crons appear in Vercel; confirm admins have `credit_alerts` on.

First-time backfill: no automatic backfill of past months exists. Earlier months' credits for existing staff must have been loaded another way [verify with the team].

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **Cron ordering couples credits to people and payroll jobs.** `applyDue` and `freezeDue` run before `runDaily` inside one `try`; an exception in either returns `500` and skips credits for the night (recovered only by the 9:00 check).
2. **Holiday on the 24th is credited after the freeze.** The 00:00 IST step on the 25th freezes the payroll month first, then credits the holiday of the 24th, so it appears as a reversal item in the next month's file (TRD-07).
3. **Holiday re-add does not re-credit** anyone credited and then reversed (unique key `holiday:<day>` still exists) [verify].
4. **Holiday older than 7 days** is never filled automatically.
5. **`runJoiners` only covers the current month**; a missed `join:` credit from an earlier month is not filled.
6. **`topUpMonthly` skips part-month (`join:`) people**, and has no `ON CONFLICT`, so a key collision would fail the whole save.
7. **Part-month credit is rounded up to a whole day**, which can exceed the full monthly credit when the monthly amount is under 1 day.
8. **`triggered_by = 'retry'` is recorded for gap fills inside the cron's own 9:00 check**, so `credit_runs` cannot distinguish a cron gap fill from a manual one except by `triggered_by_user_id`.
9. **Retry route does not call `requestsReady`** (the GET does). With tables missing it still ends as a 503 with the same message, because `withLeaveErrors` maps Postgres error `42P01`, but only after `retryCredits` has started running.
10. **Alert dedupe uses `CURRENT_DATE`** (database timezone, UTC on Neon [verify]) while everything else uses IST dates; around midnight IST an unacknowledged alert from the previous IST day may suppress a new one for a few hours.
11. **`creditCheck` only checks the current month** for the monthly credit; a missed credit for a previous month is not looked for.
12. **`convertLop` aborts at the first person who throws** (no per-person try/catch); later people wait for the next run.
13. **Time zone of `created_at::date` in `SINCE`** is the database's, not IST [verify], for people without `joined_on`.
14. **Stale comment:** migration 038 says `payroll_month` is "filled when payroll is built"; the credit engine never sets it (TRD-07 describes who does).
15. **Open:** no automated test for any database path; no metric or alert if the cron itself never fires (only the 9:00 check notices, and only if it fires).
