# TRD-06 Controls (leave settings, holidays, routing, daily limits)

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-08-controls](../prd/PRD-08-controls.md) (also [PRD-10-audit-log](../prd/PRD-10-audit-log.md) for the change log) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. Dates are IST strings. Anything not confirmed from code or config is marked **[verify]**.

---

## 1. Overview and scope

Controls is the single screen where admins change the numbers the leave engine runs on, the public holiday list, the approval routing for agents and the daily "how many may be off" limits. Every change needs a reason, is saved all or nothing, and leaves one row per changed value in the shared audit table `hrms_audit`.

In scope:

| Area | Where |
|---|---|
| Number settings (12 keys) and their validation | `lib/leave-controls.ts`: `NUMBER_SETTINGS`, `validateNumber`, `validateRelations` |
| Saving settings, routing and limits together | `saveControls` |
| Approval routing setting (JSON) | `approval_routing`, `parseRouting` in `lib/leave-rules.ts` |
| Daily limits per role, weekday and half | `limits_by_role`, `limitFor` in `lib/leave-requests.ts` |
| Holidays: preview, add, delete, with credit effects | `previewHoliday`, `addHoliday`, `deleteHoliday` |
| Change log | `controlsLog` over `hrms_audit` |
| How settings reach the rules engine | `loadRules` / `parseRules` |

Out of scope: how credits are computed (TRD-05), the Permissions grid (TRD-09), the audit feed screen (PRD-10; the feed code is `lib/leave-audit.ts`).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-controls.ts` | All Controls logic: validation, `loadControls`, `controlsLog`, `cleanReason`, `saveControls`, `previewHoliday`, `cleanHolidayName`, `addHoliday`, `deleteHoliday`. |
| `app/api/leave/controls/route.ts` | `GET` (everything for the screen), `PUT` (save). |
| `app/api/leave/controls/holidays/route.ts` | `GET` (preview), `POST` (add), `DELETE` (delete). |
| `lib/leave-admin.ts` | `adminActor(...rules)`: admin role check plus Permissions rules. |
| `lib/leave-rules.ts` | `parseRouting`, `parseRules`, `RULE_KEYS`, `Rules`; the engine that consumes the settings. |
| `lib/leave-requests.ts` | `loadRules` (settings + Permissions), `limitFor` (daily limits). |
| `lib/leave-server.ts` | `offCounts` (who is off), private `negativeLimit`. |
| `lib/leave-credits.ts` | `topUpMonthly`, `holidayDue`, `runHoliday`, `reverseHoliday`, `yearlyLeaveCount`. |
| `lib/roster-server.ts` | `audit(actorId, action, targetId, detail, db)` writes `hrms_audit`; `HttpError`. |
| `lib/roster.ts` | `reasonTooLong`, `REASON_MAX = 500`. |
| `components/hrms/leave/ControlsScreen.tsx` | UI: tabs Leave, Holidays, Notice and thresholds (`RulesTab`), Approval routing, Daily limits, Change log. Sends `base` with every save. |
| `components/hrms/nav.ts` | Menu entry, gated by the `controls` rule (view is open to every admin). |

```mermaid
flowchart LR
  UI["ControlsScreen"] -->|"PUT settings, routing, limits, base, reason"| R["/api/leave/controls"]
  R --> A["adminActor('controls')"]
  A --> T["withTransaction"]
  T --> S["saveControls: lock 727002"]
  S --> V["validate, compare base, upsert"]
  V --> TU["topUpMonthly if yearly count changed"]
  V --> AU["hrms_audit: one row per value"]
```

---

## 3. Data model

### 3.1 `leave_settings` (migration 038)

| Column | Type | Notes |
|---|---|---|
| `key` | `VARCHAR(60)` PK | |
| `value` | text | Numbers stored as their text form (`String(v)`); routing as JSON text. |
| `updated_by_user_id` | int | Last admin who changed it. |
| `updated_at` | timestamptz | |

Seed: only `negative_limit = '-2'`. Migration 039 documents the rule keys in a comment but does not seed them. Until an admin saves the eight required rule keys, leave apply stays closed (section 4.6).

Keys in use:

| Key | Type | Range and step (`NUMBER_SETTINGS`) | Consumed by |
|---|---|---|---|
| `yearly_leave_count` | number | 1 to 365, step 0.25 | Credits (`yearlyLeaveCount`), `leaveMe` (next credit), People add (joiner credit) |
| `negative_limit` | number | -30 to 0, step 0.25 | `parseRules` (default -2 when absent), `splitLeaveLop`, credits (`negativeLimit`), `lib/leave-server.ts` (roster changes), Adjustments screen |
| `notice_band_1_length` | int | 1 to 60 | `noticeNeeded` |
| `notice_band_1_days` | int | 0 to 120 | `noticeNeeded` |
| `notice_band_2_length` | int | 1 to 60 | `noticeNeeded` |
| `notice_band_2_days` | int | 0 to 120 | `noticeNeeded` |
| `notice_band_3_days` | int | 0 to 120 | `noticeNeeded` |
| `threshold_1` | int | 1 to 60 | `levelForStretch`, `decide` |
| `threshold_2` | int | 1 to 60 | `levelForStretch`, `decide`; also the title text on the Permissions screen (`thresholds` in `lib/leave-permissions-admin.ts`) |
| `threshold_3` | int | 1 to 60 | Stored, validated and logged. Not read by the engine. Used only in Permissions title text. |
| `max_length` | int | 1 to 90 | `decide` (auto-reject when stretch is longer) |
| `reminder_days` | int | 1 to 30 | Stored, validated and logged. Not read by any code [verify: no reminder job found]. |
| `approval_routing` | JSON text | `{"agent":{"before":"tl"\|"admin","after":"admin"\|"tl"}}` | `parseRouting`; `loadPerms` (derives the `from_date` TL cell) |

### 3.2 `limits_by_role` (migration 035)

| Column | Type | Notes |
|---|---|---|
| `role` | `VARCHAR(10)` | Only `agent` and `tl` are edited or read. |
| `weekday` | `SMALLINT` 0 to 6 | 0 is Sunday. |
| `half` | `VARCHAR(6)` `first` or `second` | |
| `max_off` | int | The cap. Saved values 0 to 100. |

PK `(role, weekday, half)`. Seeded by 035: TL 1 everywhere; agent 3 on Sunday and Saturday, 5 on other days.

### 3.3 `holidays` (migration 038)

`day DATE PK`, `name VARCHAR(120)`, `created_by_user_id`. Related ledger keys `holiday:<day>` and `holiday-rev:<day>` are in TRD-05.

### 3.4 `hrms_audit` (migration 035)

`id BIGSERIAL`, `ts`, `actor_user_id`, `action VARCHAR(40)`, `target_user_id`, `detail JSONB`; index `(target_user_id, ts DESC)`. Rows written by Controls:

| `action` | `detail` shape |
|---|---|
| `control_changed` | `{ what, old, new, reason }` plus `toppedUp` on the "Yearly leave count" row |
| `holiday_added` | `{ what: 'Public holiday list', old: '–', new, reason, day, credited }` |
| `holiday_deleted` | `{ what: 'Public holiday list', old, new, reason, day, reversed }` |

`target_user_id` is `null` for all of these. There is no index on `action`; the log query filters on it with `ORDER BY ts DESC` [verify the volume is small enough].

---

## 4. Core logic and algorithms

### 4.1 Reading: `loadControls(db)`

1. `SELECT key, value FROM leave_settings`; for every `NUMBER_SETTINGS` key the value is a number or `null` (missing, blank or not finite).
2. `parseRouting(raw.approval_routing)` gives routing; anything unparseable falls back to `before = tl`, `after = admin`.
3. Daily limits for roles `agent` and `tl` from `limits_by_role`, returned as `{ role, weekday, half, value }`.
4. Holidays ordered by day; for each one `holidayDue(db, day)` (four queries per holiday, TRD-05) gives `rostered` (people in state `credit` or `leave`); `credited` and `creditedOn` come from one grouped query on `credit_key LIKE 'holiday:%'`.
5. `credit` = note and status of the latest `check` run in `credit_runs`.
6. `log` = `controlsLog(db)`.

### 4.2 Validation

| Function | Rule |
|---|---|
| `validateNumber(key, v)` | Key must be in `NUMBER_SETTINGS`; value must be a finite JSON number; within min and max; a multiple of `step` (tolerance `1e-9`). |
| `validateRelations(values)` | Applied to the merged result (existing plus changed values). Notice band 1 length must be below band 2 length; band 1 days not above band 2 days; band 2 days not above band 3 days; threshold 1 not above threshold 2; threshold 2 not above threshold 3; threshold 3 and threshold 2 not above `max_length`. Only pairs where both values are present are checked. |
| `cleanReason(v)` | Trimmed string, required ("A reason is required."), at most `REASON_MAX = 500` characters (`reasonTooLong`). |
| Routing | `routing.agent.before` and `.after` must each be `tl` or `admin`, else "Pick who approves before and after the date." |
| Limits | Array of cells; `role` in `agent, tl`; `weekday` integer 0 to 6; `half` `first` or `second`; `value` integer 0 to 100, else "A daily limit is a whole number from 0 to 100." |

### 4.3 Saving: `saveControls(tx, actor, input)`

Input: `{ settings?, routing?, limits?, base?, reason }`. Steps, in order:

1. `cleanReason` (400 if missing or too long). The reason is required even if nothing turns out to have changed.
2. `pg_advisory_xact_lock(727002)`: saves go one at a time, so the old values read next are the real ones.
3. `cur = loadControls(tx)` (inside the lock).
4. Numbers: for each key in `settings`: `validateNumber` (400); skip when equal to the current value; if `base` contains the key and `base[key] !== current`, throw 409 "This changed, please refresh."; otherwise queue an upsert and a log line. Remember a new `yearly_leave_count`.
5. `validateRelations` on current-plus-changed values (400).
6. Routing, when present: validate; compare with current; if different, check `base.routing` (`{before, after}`) against current (409 on mismatch); one log line per side that changed ("Approval routing · Agent, before the date" / "after the date"); queue an upsert of `approval_routing` with `JSON.stringify({ agent: next })`.
7. Limits, when present: validate each cell; skip equal values; check `base.limits["role|weekday|half"]` against current (409); queue write; log label `Agent daily limit · Mon, first half` style (`limitLabel`).
8. If nothing is queued: 400 "Nothing changed."
9. Write: upsert each setting (`INSERT ... ON CONFLICT (key) DO UPDATE` setting `updated_by_user_id`, `updated_at`), upsert each limit cell (`ON CONFLICT (role, weekday, half)`).
10. If `yearly_leave_count` changed: `topUpMonthly(tx, <current IST month>, newYearly, actor.userId)` (TRD-05, 4.5); the count of people topped up is returned and stored in the audit detail.
11. One `audit(actor.userId, 'control_changed', null, { what, old, new, reason, ... }, tx)` per queued log line.

Returns `{ changed, toppedUp }`. Everything runs in the caller's transaction (`withTransaction` in the route), so any throw rolls back settings, limits, top-ups and audit rows together.

The `base` check only guards keys the client sends. A client that omits `base` gets last-write-wins. A value that someone else already changed to the same target is not a conflict (the equality skip happens first).

```mermaid
sequenceDiagram
  participant UI
  participant API as PUT /api/leave/controls
  participant DB
  UI->>API: settings, base, reason
  API->>DB: BEGIN, advisory lock 727002
  API->>DB: read current values
  alt base differs from current
    API-->>UI: 409 This changed, please refresh
  else ok
    API->>DB: upsert settings and limits
    API->>DB: topUpMonthly (only if yearly count changed)
    API->>DB: hrms_audit rows
    API->>DB: COMMIT
    API-->>UI: ok, changed, toppedUp
  end
```

### 4.4 Holidays

`previewHoliday(db, day)` (read only, used by the dialogs): returns `{ day, rostered, past, credits, reversed, below, exists }`:

- `rostered` and `credits` from `holidayDue` (people in state `credit` or `leave`, and in state `credit`).
- `past = day < today (IST)`.
- `reversed` and `below`: for ledger lines `holiday:<day>` without a matching `holiday-rev:<day>`, how many would be taken back and who would end below the negative limit (reads `leave_settings.negative_limit`, default -2).

`addHoliday(tx, actor, { day, name, reason })`:

1. `cleanReason`, `cleanHolidayName` (trim, collapse spaces, required, at most 120 characters).
2. Date must be a real `YYYY-MM-DD` between `2026-01-01` and `2035-12-31` (400 otherwise).
3. `INSERT INTO holidays ... ON CONFLICT (day) DO NOTHING RETURNING day`; no row means 409 "`<date>` is already a holiday."
4. If `day < today (IST)`: `runHoliday(tx, day, { by: 'change', userId })`, so everyone rostered that day is credited now; `credited = run.done`. Today and future days are credited by the cron the day after.
5. Audit `holiday_added`.

`deleteHoliday(tx, actor, { day, reason })`:

1. `cleanReason`; valid date; `SELECT name FROM holidays WHERE day = $1 FOR UPDATE` (404 "That holiday isn't in the list." if absent).
2. `reverseHoliday(tx, day, actor.userId)`: reverses credits that exist, even below the negative limit, returning `{ reversed, below }`. If no credits were given yet it does nothing.
3. `DELETE FROM holidays`; audit `holiday_deleted`; returns `{ reversed, below }` so the screen can warn about people now below the limit.

Both run in one transaction with the ledger writes, so a holiday and its credits appear or disappear together.

### 4.5 Approval routing setting

Stored as JSON `{"agent":{"before":"tl"|"admin","after":"admin"|"tl"}}`. "Before" and "after" mean before the leave date and from the leave date (`startDate <= appliedDate`). `parseRouting` defaults to TL before the date and admin from the date. The engine (`decide` in `lib/leave-rules.ts`) uses it as:

| Setting | Effect |
|---|---|
| `before = admin` (and the applicant has a TL who may approve) | A request that would go to the TL goes to an admin instead (`adminBefore`). |
| `after = tl` | A request for today or an earlier date may be decided by the TL instead of only an admin (`tlAfter`). |
| Default (`tl` / `admin`) | TL before the date, admin only from the date. |

Only agents have a routing row; TL and QA applications always go to an admin (an applicant without a TL goes to an admin).

Changing routing does not move requests already waiting: no `rerouteWaiting` call is made from `saveControls`. The already-set `with_level` of a waiting request stays; only what each approver is allowed to do (`actionsFor`) follows the new setting when the request is next evaluated. The screen text says "Waiting requests follow the new routing from now" [verify: this overstates what happens; see section 12].

The Permissions engine reads the same key: `loadPerms` derives the TL cell of rule `from_date` as on when `routingAfter === 'tl'` (TRD-09).

### 4.6 Effect on the rules engine

`loadRules(db)` (`lib/leave-requests.ts`) reads every row of `leave_settings`, runs `parseRules`, and attaches `perms = rulePermsFrom(loadPerms(db))`.

`parseRules` is deliberately strict: if any of the eight `RULE_KEYS` (`threshold_1`, `threshold_2`, `max_length`, `notice_band_1_length`, `notice_band_1_days`, `notice_band_2_length`, `notice_band_2_days`, `notice_band_3_days`) is missing, blank, not a number or negative, `rules` is `null` and `missing` lists the keys. Callers then fail closed (`computeRequest` throws 409 "Leave rules aren't set up yet (...). Ask an admin."; Home shows "Leave rules aren't set up yet"). Values are never defaulted. Only `negative_limit` defaults (to -2).

Engine use:

| Rule | Function | Behaviour |
|---|---|---|
| Notice | `noticeNeeded(stretch, rules)` | `stretch <= b1Len` needs `b1Days`; `<= b2Len` needs `b2Days`; else `b3Days`. A request with leave (not only LOP) and `noticeGiven < needed` is rejected (`short_notice`). |
| Daily limit | `limitFor` + `offCounts` + `decide` | Any full half (`count >= limit`) rejects with code `full`. Applies to agents and TLs only (`limitFor` returns `null` for others); an admin applying on someone's behalf skips it. |
| Length | `decide` | `stretch > maxLength` rejects with `too_long` (can be sent up). |
| Who decides | `levelForStretch`, `decide` | Above `threshold_2`: admin (TL only if Permissions rule `above_t2` is on for TL); above `threshold_1`: TL (admin if no TL); otherwise auto-approve unless LOP or leave starts today. |
| Negative balance | `splitLeaveLop` | Balance can go down to `negative_limit`; the rest of the days become LOP. |

### 4.7 Daily limits

- A limit cell caps how many other people of that role may already be off in the same half of the same weekday. The count is `offCounts(db, role, days, excludeUserId, waiting = true)` (TRD-10): distinct people with live or waiting requests, active users only, a full day counting in both halves.
- Missing cell means no limit (`null`).
- Where used: `computeRequest` (apply and preview), request re-check in `lib/leave-requests.ts` (approvals), `approvalsList` warnings, team calendar full-day markers, apply-on-behalf calendar.
- QA and admin: no limits.

### 4.8 Change log: `controlsLog(db)`

`hrms_audit` rows with action in `control_changed`, `holiday_added`, `holiday_deleted`, newest first, `LIMIT 300`, joined to the actor's name and role. Returned as `{ at, who: "Name (Role)", what, old, new, reason }`. Rows without an actor show "System".

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/leave/controls` | GET | `loadControls` plus `numbers: NUMBER_SETTINGS` (limits and steps for the form). `503` if leave tables are missing. | Any admin (`adminActor()` with no rule) |
| `/api/leave/controls` | PUT | `saveControls`. Body `{ settings?, routing?, limits?, base?, reason }`. Response `{ ok, changed, toppedUp }`. | Admin with `controls` on (`adminActor('controls')`) |
| `/api/leave/controls/holidays?day=YYYY-MM-DD` | GET | `previewHoliday`. `400 "Pick a date."` on a bad date. | Any admin |
| `/api/leave/controls/holidays` | POST | `addHoliday`. Body `{ day, name, reason }`. Response `{ ok, credited }`. | Admin with `controls` on |
| `/api/leave/controls/holidays` | DELETE | `deleteHoliday`. Body `{ day, reason }`. Response `{ ok, reversed, below }`. | Admin with `controls` on |

Errors use `withLeaveErrors`: `HttpError` becomes its status and message (400 validation, 404, 409 conflict).

---

## 6. Security and permissions

| Control | Detail |
|---|---|
| Authentication | `adminActor` (`lib/leave-admin.ts`) wraps `leaveActor`: skill check, DB user must be `active` and on the CX domain, then `role === 'admin'`. |
| View versus change | Viewing (GET controls, holiday preview, change log) is open to every admin. Changing needs the Permissions rule `controls` on for admin (`adminActor('controls')` checks `anyRule`). If `controls` is off, the screen is still visible but the save routes return 403 `NOT_ALLOWED`. |
| Reason | Required on every change, stored in the audit row. |
| Input handling | JSON body must be an object (400 otherwise); every value validated before any write; SQL is parameterised. |
| Data exposure | Holiday list, settings and limits are not sensitive. The change log shows admin names. Holiday `below` lists names of people whose balance goes under the limit (admins only). |
| Menu | `components/hrms/nav.ts` shows the entry by role; the server check above is the real gate. |

---

## 7. Concurrency, consistency and idempotency

| Concern | Mechanism |
|---|---|
| Two admins saving at once | Advisory lock 727002 in `saveControls`, plus the `base` comparison (409 "This changed, please refresh."). |
| Atomicity | Settings, limits, top-ups and audit rows are one transaction. Holiday add or delete includes its credits or reversals in the same transaction. |
| Idempotency of credits | Credit keys and `ON CONFLICT DO NOTHING` (TRD-05). Replaying an add is a 409 (day is the primary key). |
| Concurrent holiday add and delete | `INSERT ... ON CONFLICT DO NOTHING` and `SELECT ... FOR UPDATE` on the holiday row. `addHoliday` and `deleteHoliday` take neither lock 727002 nor 727001. |
| Reading balances in `reverseHoliday` | No lock 727001, so the `below` list can be slightly stale if a decision lands at the same moment (advisory only; the reversal itself is not blocked). |
| `loadControls` inside the lock | `saveControls` runs the full `loadControls` (including `holidayDue` per holiday) while holding the lock, which lengthens the critical section as the holiday list grows. |
| Cache | None. Every request reads settings fresh (`loadRules` per request). |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Rule keys not set | Apply closed; Home says rules are not set up; `parseRules` lists missing keys | Admin saves the missing numbers in Controls. |
| `yearly_leave_count` not set | Credit runs fail with a note (TRD-05); People add refuses a leave role without it | Set it in Controls, then Retry on Credit status. |
| Save conflict | 409, nothing saved | Refresh the screen and redo. |
| Exception in `topUpMonthly` | Whole save rolls back (settings, limits, audit) | Fix and save again. |
| Adding a past holiday when credits partly fail | The run is recorded as `partial` in `credit_runs`; the transaction still commits | Credit status Retry; the 9:00 check also covers the last 7 days. |
| Holiday deleted | Credits taken back even below the limit; names shown | Admin decides on manual adjustment. |
| Leave tables missing | `503` with the message "Leave tables are missing. Run migrations 038 and 039 on this database." (GET checks `requestsReady`; other routes reach it through the `42P01` mapping in `withRosterErrors`) | Run migrations 038, 039. |

---

## 9. Observability

- `hrms_audit` is the change log: one row per changed value (`control_changed`), per holiday (`holiday_added`, `holiday_deleted`). It is shown on the Change log tab (`controlsLog`, 300 rows) and in the merged audit feed (`auditFeed` in `lib/leave-audit.ts`).
- `leave_settings.updated_by_user_id` and `updated_at` show only the latest writer.
- Credit effects of holiday changes appear in `credit_runs` (`triggered_by = 'change'`) and in the ledger.
- No server logging on success; errors surface as HTTP responses via `withLeaveErrors` (a thin wrapper over `withRosterErrors`: `HttpError` becomes its status, `42P01` becomes 503, anything else 500) [verify what `withRosterErrors` writes to the console].

---

## 10. Testing

| File | Covers |
|---|---|
| `scripts/leave-rules.test.ts` | `parseRules` (missing, non-number and negative values produce `rules = null`; `negative_limit` default), notice bands, charging, `splitLeaveLop`, `stretchDays`, `decide`, `actionsFor`, routing before and after, skills and migration agreement. |
| `scripts/leave-credits.test.ts` | Pure credit maths used when settings change (`monthlyAmount`, `planConversion`, payroll month). |
| `scripts/leave-permissions.test.ts` | Engine switches (`rulePermsFrom`) that feed `loadRules`. |

No unit test calls `validateNumber`, `validateRelations`, `saveControls`, `addHoliday`, `deleteHoliday`, `previewHoliday` or `controlsLog`: a search of `scripts/*.ts` finds no reference to `lib/leave-controls`. The external API and browser regression suites live outside this repository; they are the only automated coverage of the routes.

---

## 11. Migration and rollout

| Migration | Adds |
|---|---|
| `db/migrations/035_roster.sql` | `limits_by_role` with seed, `hrms_audit`. |
| `db/migrations/038_leave_engine.sql` | `holidays`, `leave_settings` (seed `negative_limit`). |
| `db/migrations/039_leave_requests.sql` | The comment listing the rule keys (no seed). |
| `db/migrations/049_leave_credits.sql` | `credit_key`, `credit_runs` used by holiday credit and top-up. |

Rollout steps for a new database: apply 035, 038, 039, 049 (and 052 for permissions); open Controls as an admin; set `yearly_leave_count`, the eight rule values, optionally review limits and routing; add holidays. No code change is needed to add a setting key that is already in `NUMBER_SETTINGS`; adding a new key needs a code change in `NUMBER_SETTINGS`, `RULE_KEYS` if the engine needs it, `parseRules` and the screen.

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **`threshold_3` and `reminder_days` do nothing.** They are validated, stored, logged and shown, but no engine code reads them. The help text for Reminder days ("before a reminder, and before it moves up a level") describes behaviour that does not exist [verify there is no job elsewhere]. Threshold 3 text says it applies when the Sr TL and Manager are separate roles.
2. **Routing change does not reroute waiting requests.** `saveControls` never calls `rerouteWaiting` (it exists in `lib/leave-permissions-admin.ts` and is used for Permissions changes). `with_level` on waiting requests is unchanged, so the screen note "Waiting requests follow the new routing from now" is only partly true.
3. **Holiday delete then add again does not re-credit** anyone who already had a credit line (key `holiday:<day>` is kept; reversal is a separate line) [verify].
4. **`loadControls` is heavy.** `holidayDue` (four queries including all roster assignments) runs for every holiday on each GET and again inside the 727002 lock on each PUT. It grows with the holiday list.
5. **Relations are validated on the merged set**, so an old inconsistent pair can block an unrelated save, and a partially configured database (only some keys present) skips relation checks for missing keys.
6. **`base` is optional.** A client that omits it gets last-write-wins; the screen always sends it.
7. **`negative_limit` has two readers with a default of -2** (`parseRules` and local helpers in `lib/leave-credits.ts`, `lib/leave-server.ts`, `app/api/leave/adjustments/route.ts`), and `previewHoliday` has a fourth. A change to the default must be made in each place.
8. **Holiday dates are limited to 2026 to 2035** by a constant in `addHoliday`.
9. **`hrms_audit.action` is `VARCHAR(40)` and has no index on `action`**; the change log filters by action and sorts by time [verify performance at volume].
10. **`PUT` and the holiday routes do not call `requestsReady`**; only `GET /api/leave/controls` does. A missing table still ends as the same 503 message, because `withLeaveErrors` is `withRosterErrors(fn, MISSING)` and maps Postgres error `42P01` to 503. A missing `credit_runs` or `leave_events` on a partly migrated database could therefore fail late, inside the transaction.
11. **Past holiday credit is immediate, but today's holiday waits for the next night's cron**; the screen shows "Not credited yet" for dates before today until the cron runs [verify the exact screen wording at line ~130 of `ControlsScreen.tsx`].
12. **Stale migration comment:** 038 describes `leave_ledger.payroll_month` as "filled when payroll is built" (not related to Controls, noted for completeness; see TRD-07).
