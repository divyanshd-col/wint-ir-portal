# TRD-07 Adjustments, cash-outs, FnF and the payroll report

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-09-adjustments-cashouts](../prd/PRD-09-adjustments-cashouts.md) and [PRD-12-payroll-report](../prd/PRD-12-payroll-report.md) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. Dates are IST strings. A "payroll month" is named by the month it ends in. Anything not confirmed from code or config is marked **[verify]**.

---

## 1. Overview and scope

Two related features share one definition of the payroll month (25th to 24th, locks at 23:59 IST on the 24th):

| Feature | What it does |
|---|---|
| Adjustments, cash-outs and Paid in FnF | An admin changes a person's balance by hand. Each is one append-only ledger line carrying a reason, the admin, and the payroll month it lands in. |
| Payroll report | One row per person per payroll month (LOP, leaves, extra days, holiday credits, cash-outs, FnF, adjustments, last days, days worked) as an `.xlsx`. A month is frozen when it locks, so the file never changes; later changes to it appear as "reversal items" in a later month's file. Every pull is recorded. |

In scope: `lib/leave-adjust.ts`, `lib/leave-payroll.ts`, the payroll month functions in `lib/leave-credits.ts` (`payrollMonthOf`, `payrollLockAt`, `isPayrollLocked`), the routes `/api/leave/adjustments` and `/api/leave/payroll`, tables `payroll_months`, `payroll_pulls`, the payroll columns of `leave_ledger`, and the statement's payroll tag.

Out of scope: how credits, extra days and requests produce ledger lines (TRD-05, PRD-02), last days and exits (TRD-08), the Permissions rules `adjust`, `cash_out` and `payroll` (TRD-09).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-adjust.ts` | `AdjustKind`, `payrollRange`, `validateAmount`, `peopleWithBalances`, `recentEntries`, `saveAdjustment`, `afterAdjustment`, `MAX_ADJUST = 365`. |
| `lib/leave-payroll.ts` | Month maths (`monthRange`, `priorMonths`, `isLocked`, `monthName`, `rangeLong`, `lockedAtText`, `pulledAtText`), `paidNotRostered`, `diffMonths`, `buildRows`, `floorMonth`, `frozenMonths`, `reversalsFor`, `freezeDue`, `payrollMonths`, `monthDetail`, `pullMonth`, `workbook`, `fileName`, `SHEET_COLUMNS`, `FIELD_LABEL`. Uses the `xlsx` package. Advisory lock constant `ADVISORY = 727003`. |
| `lib/leave-credits.ts` | `payrollMonthOf`, `payrollLockAt`, `isPayrollLocked` (shared with credits and LOP conversion). |
| `lib/leave-controls.ts` | `cleanReason` (reason required, at most 500 characters), reused by `saveAdjustment`. |
| `app/api/leave/adjustments/route.ts` | `GET` (people with balances, recent entries), `POST` (save, then `afterAdjustment`). |
| `app/api/leave/payroll/route.ts` | `GET` (month list and one month's detail), `POST` (build and download the file). |
| `app/api/cron/leave-credits/route.ts` | Calls `freezeDue` in the 00:00 IST credit step (TRD-05). |
| `components/hrms/leave/AdjustmentsScreen.tsx` | Tabs for adjustment, cash-out, Paid in FnF, Recent. Creates a `requestId` with `crypto.randomUUID()` per form. Hides tabs using `can.adjust` and `can.cashOut`. |
| `components/hrms/leave/PayrollScreen.tsx` | Month list, sample rows, pulls, download. |
| `components/hrms/leave/StatementScreen.tsx`, `format.ts` | Statement table with a payroll tag per entry (`payrollOf`, `payrollSpan`). |
| `lib/leave-views.ts` | `payrollWindow(today)` for the Home LOP card; `statementFor` (TRD-10). |

```mermaid
flowchart LR
  OPEN["Month opens on the 25th"] --> PULL["Open: a pull shows the month so far"]
  PULL --> LOCK["24th 23:59 IST: locked. LOP in it stays LOP, backdated leave refused"]
  LOCK --> FREEZE["00:00 IST cron or first look: freezeDue saves payroll_months.rows"]
  FREEZE --> FILE["File never changes. Pulls after the lock use the frozen copy"]
  FILE --> CHG["A later change to that month's data"]
  CHG --> REV["Next unfrozen month's file carries it as a reversal item"]
```

---

## 3. Data model

### 3.1 `leave_ledger` columns used here (038, 049)

| Column | Use |
|---|---|
| `entry_type` | `Adjustment`, `Cash-out`, `Paid in FnF` are the three types written by `saveAdjustment`. |
| `amount NUMERIC(6,2)` | Adjustment: signed as entered. Cash-out: negative (`-amount entered`). FnF: `-balance`. |
| `description` | `<Type> by <admin name>: <reason>`; FnF: `Paid in FnF by <name>: remaining balance paid at exit. <reason>`. |
| `reason` (049) | The typed reason alone, shown in the Recent table (`COALESCE(reason, description)`). |
| `payroll_month DATE` | First day of the payroll month (`YYYY-MM-01`), set at write time for the three types only. |
| `created_by_user_id` | The admin. |
| `credit_key` | `entry:<requestId>` when a valid `requestId` was sent, else `NULL`. Unique with `user_id` (`uq_leave_ledger_credit`). |

The ledger is append-only (`leave_ledger_append_only` trigger): a mistake is fixed with a new opposite line.

### 3.2 `payroll_months` (052)

| Column | Type | Notes |
|---|---|---|
| `month` | `DATE` PK | First day of the month it is named after: `2026-12-01` is 25 Nov to 24 Dec 2026. |
| `locked_at` | timestamptz not null | `payrollLockAt(key)` at freeze time. |
| `frozen_at` | timestamptz default now | When the copy was made. |
| `rows` | JSONB not null | `PayRow[]`, the file as it was. |
| `reversals` | JSONB default `'[]'` | `Reversal[]` this month's file carries. |

### 3.3 `payroll_pulls` (052)

`id BIGSERIAL PK`, `month DATE`, `pulled_at timestamptz default now`, `pulled_by_user_id` (FK `users`, `ON DELETE SET NULL`), `after_lock BOOLEAN`, `people INT`, `reversals INT`. Index `idx_payroll_pulls_month (month, pulled_at DESC)`.

### 3.4 Other sources read by the report

| Source | Columns | Used for |
|---|---|---|
| `users` | `user_id, name, email, role, level, status, joined_on, created_at, last_day_team, last_day_org, platform_domain, is_super_admin` | Who is on the file, role label, last days. |
| `leave_requests`, `leave_days` | status, `kind`, `state`, `charge`, `day` | LOP and leaves. |
| `roster_extra_marks` | `half`, `reversed_at`, `day` | Extra days. |
| `leave_ledger` | `credit_key`, `entry_type`, `payroll_month` | Holiday credits and adjustment types. |
| `roster_patterns`, `roster_assignments` | | Days worked. |
| `hrms_audit` | `action = 'payroll_pulled'` etc. | Audit trail. |

`hrms_audit` actions written by this feature: `adjustment`, `cash_out`, `fnf_payout` (target = the person; detail `{ amount, reason, balanceBefore, balanceAfter, payrollMonth }`), `payroll_pulled` (detail `{ month, afterLock, people, reversals }`).

---

## 4. Core logic and algorithms

### 4.1 Payroll month maths

| Function | File | Rule |
|---|---|---|
| `payrollMonthOf(day)` | `lib/leave-credits.ts` | Day of month `>= 25` counts toward next month; December wraps to January of the next year. `2026-11-25` is `2026-12`; `2026-12-24` is `2026-12`. |
| `payrollLockAt(key)` | same | `new Date(`${key}-24T23:59:00+05:30`)`. |
| `isPayrollLocked(day, now)` | same | `now >= payrollLockAt(payrollMonthOf(day))`. Used by LOP conversion (TRD-05) and backdated apply-on-behalf (`computeRequest`). |
| `isLocked(key, now)` | `lib/leave-payroll.ts` | Same test on a month key. |
| `monthRange(key)` | `lib/leave-payroll.ts` | `{ from: 25th of previous month, to: 24th of key }`. |
| `payrollRange(key)` | `lib/leave-adjust.ts` | Text such as `25 Nov – 24 Dec 2026` for the Adjustments screen. |
| `payrollWindow(today)` | `lib/leave-views.ts` | `{ from, to, label }` for Home. |
| `payrollOf(day)`, `payrollSpan(key)` | `components/hrms/leave/format.ts` | The same rule for the browser (statement, filters). |
| `priorMonths(key, floor, n = 11)` | `lib/leave-payroll.ts` | Month keys before `key`, newest first, never before `floor`. |
| `floorMonth(db, current)` | same | Month of the earliest ledger entry (IST date) or leave request start, never later than `current`. |

The rule exists in five implementations (section 12).

### 4.2 `saveAdjustment(tx, actor, input)`

Input `{ kind, userId, amount, reason, requestId }`, `kind` one of `adjustment`, `cash-out`, `fnf`.

1. `kind` must be one of the three (400).
2. `userId` must be a positive safe integer (400 "Pick a person.").
3. `userId === actor.userId` is refused: 403 "Nobody can change their own balance."
4. `cleanReason(reason)`: required, at most 500 characters (400).
5. `requestId` is accepted only if it is a string matching `^[A-Za-z0-9-]{8,64}$`; anything else becomes `null`, with no error and no idempotency.
6. `pg_advisory_xact_lock(727001)`: one balance change at a time, in order with decisions.
7. `SELECT ... FROM users WHERE user_id = $1 FOR UPDATE`; not found, `platform_domain = 'pcg'`, or role not in `agent, tl, quality` gives 404 "Person not found."
8. Status rule: FnF needs `status = 'disabled'` ("Paid in FnF is for people whose login has stopped."); adjustment and cash-out need `status = 'active'` ("`<name>` has left, so their balance can't be changed here. Use Paid in FnF.") (409).
9. `p = peopleWithBalances(tx)` entry for the person: `balance = SUM(leave_ledger.amount)`; `held = SUM(leave_days.charge)` of `kind = 'leave'`, `state <> 'cancelled'`, requests in `In process, Pending for approval, Auto-rejected`; `available = quarter(balance - held)`.
10. Amount:
    - FnF: `held` must be 0 (409 "has `<n>` days held for waiting requests. Cancel or decide them first."); `balance` must be positive (409; a negative balance at exit is left as it is, recovered in FnF outside the system); `amount = -balance`.
    - Others: `validateAmount(kind, amount, available)`: a finite number in quarter steps, not zero, `|amount| <= 365`; a cash-out must be positive and `<= available`. An adjustment can be positive or negative and is not limited by balance or by the negative limit. Cash-out is stored as `-amount`.
11. `pm = payrollMonthOf(today IST)`; insert one `leave_ledger` row with `payroll_month = pm-01`, `credit_key = entry:<requestId>` or `NULL`, `ON CONFLICT (user_id, credit_key) WHERE credit_key IS NOT NULL DO NOTHING RETURNING id`.
12. No row returned: return `{ duplicate: true, balanceAfter: current balance }` (nothing audited).
13. Otherwise audit (`adjustment`, `cash_out` or `fnf_payout`) in the same transaction and return `{ amount, balanceAfter, payrollMonth, duplicate: false, name }`.

After commit, the route calls `afterAdjustment(userId, amount)`: if `amount > 0`, `convertLop([userId], { by: 'change', userId })`, so LOP that can now turn into leave does (TRD-05, 4.6). It is skipped for duplicates and negative amounts.

### 4.3 Listing: `peopleWithBalances`, `recentEntries`

- `peopleWithBalances`: every non-PCG user with role `agent`, `tl` or `quality` and status `active` or `disabled`, with TL name (latest `reporting_lines` row), balance, held, available. Disabled people are returned so FnF can be recorded.
- `recentEntries`: last 200 lines of the three types, newest first, with person, admin, payroll month (`YYYY-MM`) and reason.

### 4.4 Building the report: `buildRows(db, key, today)`

Window: `from = 25th of previous month`, `to = 24th of key`, `upTo = min(to, today)` (an open month stops at today). Seven queries run in parallel:

| Column in the file | Source and rule |
|---|---|
| Person, Email, Role | `users` where `platform_domain <> 'pcg'`, `is_super_admin = FALSE`, role in `agent, tl, quality`. Role label from `ROLE_LABEL`, plus level for agents (`Agent L1`). |
| LOP days | `SUM(leave_days.charge)` where `kind = 'lop'`, `d.state <> 'cancelled'`, request status in `Approved, Auto-approved, Taken, Cancelled (exit)`, day between `from` and `upTo`. |
| Leaves taken | Same, `kind = 'leave'`. |
| Extra days | `roster_extra_marks` with `reversed_at IS NULL`, day in range; full = 1, half = 0.5. |
| Holiday credits | `leave_ledger` rows whose `credit_key` matches `^holiday(-rev)?:YYYY-MM-DD$`, grouped by user, where the holiday date in the key (not the entry date) is in range; reversals subtract. |
| Cash-outs | `-SUM(amount)` of `Cash-out` rows with `payroll_month = <key>-01` (shown as positive days). |
| Paid in FnF | `-SUM(amount)` of `Paid in FnF` rows with that `payroll_month`. |
| Balance adjustments | `SUM(amount)` of `Adjustment` rows with that `payroll_month`, signed. |
| Team last day, Org last day | `users.last_day_team`, `last_day_org`, shown only when either falls inside the month. |
| Paid, not rostered (days) | `paidNotRostered(teamLast, orgLast, from, to)`: days after the team last day up to and including the org last day, inside the month; `0` when either is missing or org is not after team. |
| Days worked | Rostered working days from `max(from, joined)` to `min(upTo, team last day)` using `patternOn`/`isOff`, minus leave and LOP charge in that span, floored at 0. `null` (blank cell) when no roster type is known on any day; `0` when only the paid-not-rostered days fall in the month. |

Who is on the file: joined by `upTo`, and either still not disabled (no last day) or last day (the later of team and org) not before `from`; plus anyone with any ledger line, leave, extra mark or holiday amount recorded for the month, "nothing recorded is dropped". All values are rounded to two decimals (`r2`).

### 4.5 Freezing: `freezeDue(db, now)`

1. `today`, `current = payrollMonthOf(today)`, `floor = floorMonth`.
2. Candidate months: `current` and up to 11 earlier months from `priorMonths`, excluding months already in `payroll_months`, keeping those where `isLocked(k, now)` (the current month counts only in its last minute, 23:59 to midnight on the 24th), oldest first.
3. For each month, in its own transaction: `pg_advisory_xact_lock(727003)`; skip if a row now exists; `rows = buildRows(tx, k, today)`; `reversals = reversalsFor(tx, k, today)`; `INSERT INTO payroll_months (...) ON CONFLICT (month) DO NOTHING`.
4. Returns the keys frozen.

Called from the 00:00 IST credit cron (before `runDaily`) and lazily by `payrollMonths` (so every GET and pull of the payroll screen catches a missed run).

The frozen content is "the data as it is when the freeze runs", not as it was at 23:59:00. With the cron on time the gap is about one minute.

### 4.6 Reversal items: `reversalsFor`, `diffMonths`

For a month `key`, `reversalsFor` takes every frozen month before it, rebuilds that month's rows now (`buildRows`), and compares with the frozen rows:

```
change = round2(now - was - alreadyCarried)       per person, per field in NUMBER_FIELDS
keep when |change| >= 0.01
alreadyCarried = sum of 'change' for the same month, person and field in the reversals of frozen months between that month and key
```

`NUMBER_FIELDS = lop, leaves, extra, holiday, cashOuts, fnf, adjustments`. Output sorted by name then field order. A person who disappears from the rebuilt file produces negative changes. So one change is carried once, by the first file after it was noticed.

An open month's reversals are computed live on each view and pull; a locked month uses the reversals stored at freeze time.

### 4.7 Month list and detail: `payrollMonths`, `monthDetail`

- `payrollMonths(db, now)` freezes anything due, then lists `current` and prior months back to the floor (at most 12). For each: `state` `open` or `locked`; `pulled` is true if any pull with `after_lock` exists; `missed = locked && !pulled`.
- `monthDetail(db, key)`: rows from the frozen copy when locked, else `buildRows` live; returns `total` (people), the first 10 rows (`SAMPLE`), number of reversal items and the list of pulls (`pullsOf`: time, by whom, after lock or not).

### 4.8 Pulling the file: `pullMonth(actor, key)`

1. `payrollMonths` (freezes if due); 404 "That payroll month isn't in the list." if the key is not in the list.
2. `afterLock = state === 'locked'`; rows and reversals from the frozen copy when locked, else live.
3. `INSERT INTO payroll_pulls (...) RETURNING pulled_at`, then `INSERT INTO hrms_audit (... 'payroll_pulled' ...)`. Both use the pool (`query`), not a transaction.
4. `workbook(key, item, rows, reversals, pulledAt, actor.name)` builds an xlsx with three sheets: `Payroll <Mon YYYY>` (columns `SHEET_COLUMNS`), `Reversal items` (Earlier month, Person, Item, Was, Now, Change) and `About this file` (month, period, status, pulled time, pulled by, counts, notes). Last days are written as long dates (`Wed, 30 Sep 2026`). File name `CX-payroll-Mon-YYYY.xlsx`.

The sheet from a pull before the lock says "Open: the month so far ... Send the file pulled after the lock." The file to send to payroll is the one pulled after the lock.

### 4.9 Statement tag

`StatementScreen.tsx` computes a tag per entry from the entry's IST date: `payrollOf(dayOf(entry))`; "Sent in `<Mon>` payroll" once `now >= <key>-24T23:59 IST`, else "`<Mon>` payroll". It does not read `leave_ledger.payroll_month`. It is an indication, and can differ from the report for entries that the report attributes by holiday date or leave date (section 12).

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md) and [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/leave/adjustments` | GET | `{ me, can: { adjust, cashOut }, today, payrollMonth, payrollRange, negativeLimit, people, recent }`. `503` if leave tables are missing. | Admin with `adjust` or `cash_out` on (`adminActor('adjust','cash_out')`) |
| `/api/leave/adjustments` | POST | Body `{ kind, userId, amount, reason, requestId }`. Response `{ ok, amount, balanceAfter, payrollMonth, duplicate, name, payrollRange }`. | Admin; plus `requireRule('admin', kind === 'adjustment' ? 'adjust' : 'cash_out')` |
| `/api/leave/payroll` | GET | `payrollMonths` plus `detail` for `?month=YYYY-MM` (default current). `400 "Pick a payroll month."` for a key that is not four digits, a dash and a month 01 to 12. | Admin with `payroll` on |
| `/api/leave/payroll` | POST | Body `{ month }`. Returns the `.xlsx` with headers `Content-Disposition`, `Cache-Control: no-store`, `X-Pulled-At`, `X-File-Name`, `X-People`, `X-Reversals`, `X-After-Lock` (exposed through `Access-Control-Expose-Headers`). | Admin with `payroll` on |

---

## 6. Security and permissions

| Control | Detail |
|---|---|
| Authentication | `adminActor` (skill check, active user, CX domain, role `admin`) for both routes. |
| Rules | `adjust` covers adjustments; `cash_out` covers cash-outs and Paid in FnF; `payroll` covers the report. The GET for adjustments needs either rule; the POST enforces the one for the kind. The screen hides tabs for rules that are off (`can.adjust`, `can.cashOut`). |
| Self-service blocked | `userId === actor.userId` gives 403. |
| Reason | Mandatory, stored twice (`reason` and inside `description`) and in the audit row. |
| Scope of people | Not PCG; roles agent, TL, QA only; admins' balances cannot be changed. |
| Data sensitivity | The payroll file contains names, work emails, last days and balances effects; `Cache-Control: no-store`; every pull is recorded with the puller's name. Balances of everyone are visible to any admin who can open Adjustments. |
| Input | Amount type, step and range checked; `requestId` format checked; SQL parameterised. |

---

## 7. Concurrency, consistency and idempotency

| Concern | Mechanism |
|---|---|
| Balance changes in order | Advisory lock 727001 (shared with decisions, conversion, credits per person, sweep, rerouting, people changes) plus `FOR UPDATE` on the user row. |
| Double click / retry | Client `requestId` becomes `credit_key = entry:<id>`; the unique index makes the second insert do nothing and the API answers `duplicate: true` (no second audit row, no second LOP conversion). |
| Order of check and insert | Validation (available balance, FnF balance, held days) runs before the idempotent insert, so a repeat that would now fail validation gets 400 or 409, not `duplicate: true` (section 12). |
| Freezing | Lock 727003, per-month transaction, re-check inside the lock, `ON CONFLICT (month) DO NOTHING`. Two freezers (cron and a page view) cannot produce two copies. |
| Pulls | `payroll_pulls` insert and audit insert are two separate statements without a transaction; a failure between them leaves a pull without an audit row. Two pulls at once are two rows. |
| Reading while freezing | `reversalsFor` and `buildRows` only read; no lock. A pull during a change may mix states by milliseconds. |
| Append-only ledger | No update path; a correction is a new line. |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Cron missed at 00:00 on the 25th | Month not frozen yet; the next screen load or pull freezes it ("on the first look") from data as of that moment | Be aware later changes before that first look go into the file, not into reversals. |
| `freezeDue` throws in the cron | The whole credit step returns 500 (TRD-05 section 12) | The lazy freeze on the next payroll screen visit; credits recovered by the 9:00 check. |
| Adjustment fails validation | 400 or 409 with the message; nothing written | Fix the input. |
| Adjustment saved by mistake | Cannot be edited or deleted | Enter an opposite adjustment with a reason. |
| Pull succeeded but audit failed | A pull row without an audit row | None needed; the pull row is the record. |
| Wrong file sent before the lock | Pull is flagged `after_lock = false`; `missed` stays true until a pull after the lock exists | Pull again after the lock. |
| Large population | Each adjustment builds balances for everyone (section 12) | Acceptable at current scale [verify headcount]. |

---

## 9. Observability

- `hrms_audit`: `adjustment`, `cash_out`, `fnf_payout`, `payroll_pulled`. These appear in the audit log screen (labels in `lib/leave-audit.ts`: `Adjustment`, `Cash-out`, `Paid in FnF`, `Credit retry`).
- `payroll_pulls` shows who pulled what and whether it was after the lock; the month list flags `missed` (locked, never pulled after lock).
- `payroll_months.frozen_at` and `locked_at` show how late the freeze ran.
- Recent table on the Adjustments screen (200 rows).
- No application logging in these libs [verify].

---

## 10. Testing

| File | Covers |
|---|---|
| `scripts/leave-payroll.test.ts` | `monthRange`, `monthName`, `rangeLong`, `lockedAtText`, `isLocked` (to the minute), `priorMonths`, `pulledAtText`, `fileName`, `paidNotRostered`, `diffMonths` (carry once, carried items per month, person who left the file), `workbook` (sheet names, columns, values, reversal sheet, about sheet). |
| `scripts/leave-credits.test.ts` | `payrollMonthOf`, `payrollLockAt`, `isPayrollLocked`, `planConversion` with locked months. |
| `scripts/hrms.test.ts` | `payrollOf`, `payrollWindow`, `nextCreditDate`, format helpers. |

Not unit tested: `saveAdjustment`, `validateAmount`, `peopleWithBalances`, `buildRows`, `freezeDue`, `reversalsFor`, `pullMonth`, the routes. The external API and browser regression suites live outside this repository.

---

## 11. Migration and rollout

| Migration | Adds |
|---|---|
| `db/migrations/038_leave_engine.sql` | `leave_ledger` (with `payroll_month`), append-only trigger. |
| `db/migrations/049_leave_credits.sql` | `leave_ledger.credit_key`, unique index, `leave_ledger.reason`. |
| `db/migrations/052_hrms_admin.sql` | `payroll_months`, `payroll_pulls`, `users.joined_on`, `last_day_team`, `last_day_org`, `level`, `hrms_permissions`. Applied with `scripts/apply-052-hrms-admin.mjs`. |

Rollout: apply 049 and 052 before deploying the screens; set Permissions `adjust`, `cash_out`, `payroll` as wanted (defaults on for admin). `freezeDue` starts freezing from the floor month on first load, so the first visit freezes any already-locked months in the last 11 using current data [verify the intended handling of historic months at go-live].

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **Idempotency check order.** `saveAdjustment` validates before inserting. A repeated cash-out that took all available days, or a repeated FnF (balance now 0), returns 400 or 409 instead of `duplicate: true`. A malformed or missing `requestId` silently turns idempotency off.
2. **Statement tag versus report.** The statement tags by the entry's IST date; the report attributes holiday credits by the holiday date, leave by the leave day, and adjustments by `leave_ledger.payroll_month`. They can disagree around the 24th/25th. The statement's `ENTRY_TYPES` filter also lists names that are never written (`Part-month credit`, `Leave given back`, `LOP`, `Reversal`) and misses `Leave days given back`; part-month credits are stored as `Monthly credit`.
3. **Holiday on the 24th.** The holiday credit runs at 00:00 IST on the 25th, after `freezeDue` froze the month, so it is always a reversal item in the next file.
4. **Freeze is not at the lock time.** The month locks at 23:59 but is frozen by the 00:00 cron (or a later first look); changes in between, or before a missed freeze is noticed, land in the frozen file instead of becoming reversals.
5. **No lock check on adjustments.** `saveAdjustment` uses `payrollMonthOf(today)`; between 23:59 and 00:00 on the 24th the month is locked but an adjustment still lands in it (and in the freeze that follows) [verify intended].
6. **Stale comment.** Migration 038 says `payroll_month` is "filled when payroll is built"; it is filled at write time by `saveAdjustment` and only for the three entry types. The rehire "Adjustment" line created by `addPerson` has `payroll_month = NULL`, so the report ignores it while the Recent table shows it (TRD-08).
7. **Payroll rule duplicated five times**: `payrollMonthOf` (`lib/leave-credits.ts`), `payrollWindow` (`lib/leave-views.ts`), `monthRange` (`lib/leave-payroll.ts`), `payrollRange` (`lib/leave-adjust.ts`), `payrollOf`/`payrollSpan` (`components/hrms/leave/format.ts`). The `HELD` status list is also repeated (`lib/leave-server.ts`, `lib/leave-requests.ts`, `lib/leave-credits.ts`, `lib/leave-adjust.ts`, `lib/leave-team.ts`).
8. **Cost of `reversalsFor`.** It rebuilds every earlier frozen month (up to 11, seven queries each) on every payroll GET, detail and pull of an open month and at each freeze.
9. **Cost of `saveAdjustment`.** `peopleWithBalances(tx)` computes balance and held for every person and then picks one.
10. **`pullMonth` is not transactional** (pull row and audit row are separate statements).
11. **`payrollMonths` writes on GET** (lazy freeze), so a read-only replica or a read-only role would break it [verify].
12. **Negative balance at exit** is explicitly left to FnF recovery outside the system; FnF cannot record it (409). `Cancelled (exit)` requests still count in the file.
13. **Adjustments can push below the negative limit** and are not capped by balance.
14. **First-run freeze uses current data** for months that were already locked when the feature went live, so they never have reversal history before that point.
