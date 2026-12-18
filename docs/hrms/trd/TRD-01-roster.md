# TRD-01 Roster

- **Status:** Draft. Retrospective: describes the code as built and live, verified against the repository on 2026-12-17.
- **Owner:** [TBD]
- **Related PRD:** [PRD-01 Roster](../prd/PRD-01-roster.md)
- **API doc:** [../api/](../api/) (roster endpoints; file name [TBD])

Read [TRD-00](TRD-00-platform.md) first for the access layers, locks, error handling and IST rules this document relies on.

---

## 1. Overview and scope

The Roster decides which two weekdays each CX person has off, and shows leave, LOP, holidays and extra days on the same grid. There are four week-off **types** that rotate by themselves every Monday. Team leads (own team) and admins (everyone) can schedule a change of type from a future Monday; any change recalculates leave that was already booked. They can also mark a week-off that someone actually worked (an extra day, credited at once), tag work channels ("Skills") and, for admins only, change who a person reports to.

In scope: migrations 035, 036, 037; the roster page and its API; `lib/roster.ts`, `lib/roster-server.ts`, the roster half of `lib/leave-server.ts` (`planMutation`, `applyReconciled`, `scheduledRow`) and `lib/leave.ts` (`reconcileLeave`, `limitWarnings`, `cellKind` inputs); `reporting_lines` and `limits_by_role` as data the roster owns and leave reads.

Out of scope: how leave requests are charged and decided (TRD-02, TRD-03), the People page flow `changeTl` (other TRD), Controls editing of the daily limits.

Phase note: the header comment of `035_roster.sql` says "Phase A: mark only; approval/credit is Phase B". That is stale: the code credits an extra day immediately (section 4.5).

---

## 2. Architecture and components

```mermaid
flowchart TD
  UI["RosterScreen, RosterDialogs, RosterFilters"] -->|"GET"| G["/api/roster"]
  UI -->|"preview"| PV["/api/roster/assignments/preview"]
  UI -->|"save"| AS["/api/roster/assignments, /assignments/[id]"]
  UI --> EX["/api/roster/extra-marks"]
  UI --> CH["/api/roster/channels"]
  UI --> RL["/api/roster/reporting-lines"]
  UI --> ST["/api/roster/statement"]
  AS --> PM["planMutation, applyReconciled (lib/leave-server.ts)"]
  PV --> PM
  PM --> RC["reconcileLeave (lib/leave.ts)"]
  PM --> RT["patternOn, validateNewChange (lib/roster.ts)"]
```

| File | Responsibility |
|---|---|
| `lib/roster.ts` | Pure rules: `patternOn`, `isOff`, `cellKind`, `cycleOf`, `ROTATION_TYPES` (4), `MAX_AHEAD_DAYS` (365), `ROSTER_START` (`2026-11-01`), `REASON_MAX` (500), `asId`, `cleanText`, `reasonTooLong`, `CHANNELS`, `canSeeBalance`, `canEditTarget`, `validateNewChange`, `validateExtraDay`, `extraDayNote`, `validateReportingLine`, `isCxDomain`, calendar helpers (`mondayOf`, `gridDays`, `periodDays`, `shiftAnchor`, `clampAnchor`, `canGoPrev`), filters (`filterPeople`, `NO_FILTER`, `STATUS_FILTERS`). |
| `lib/roster-server.ts` | `rosterActor(skill)`, `tlOf(userId, today)`, `assertCanEdit`, `audit`, `HttpError`, `isMissingTable`, `withRosterErrors`. |
| `lib/leave-server.ts` | `planMutation` (validate, recompute leave, fingerprint), `applyReconciled` (write lines and ledger), `scheduledRow`, `dailyLimitWarnings`, `offCounts`. |
| `lib/leave.ts` | `reconcileLeave`, `limitWarnings`, `leaveByDay`, `dayWeight`, `dayHalf`, `quarter`, `fmtQ`. |
| `app/api/roster/**/route.ts` | The routes in section 5. |
| `components/hrms/roster/RosterScreen.tsx` | Grid, day/week/month views, filters (client side: the page already holds everyone). |
| `components/hrms/roster/RosterDialogs.tsx` | Change type dialog (preview then save), edit and cancel a scheduled change, mark extra day, channels, change team lead. Calls preview with a key of the inputs, then sends `expectedFingerprint` (and `expectedUpdatedAt` for edit). |
| `components/hrms/roster/RosterFilters.tsx` | Search, team, type, role and status filters. |
| `scripts/import-roster.mjs` | Loads the starting roster from CSV. |

---

## 3. Data model

### 3.1 `roster_patterns` (035, 036)

| Column | Type and constraint |
|---|---|
| `id` | SMALLINT PRIMARY KEY |
| `label` | VARCHAR(60) NOT NULL |
| `off_weekdays` | SMALLINT[] NOT NULL (0 = Sunday ... 6 = Saturday) |
| `rotates` | BOOLEAN NOT NULL DEFAULT TRUE (036) |

Migration 035 seeded three old fixed patterns (ids 1 to 3). Migration 036 overwrites ids 1 to 4 with the real types (`ON CONFLICT (id) DO UPDATE`), and deletes a type 5 if nothing used it:

| Type | Label | `off_weekdays` |
|---|---|---|
| 1 | Saturday and Sunday off | `{6,0}` |
| 2 | Thursday and Friday off | `{4,5}` |
| 3 | Tuesday and Wednesday off | `{2,3}` |
| 4 | Monday and Sunday off | `{1,0}` |

`rotates = false` marks a fixed type that never moves. None exist today; the column and the code path (`patternOn`: `pattern_id > cycle` is fixed) remain so one can be added.

### 3.2 `roster_assignments` (035)

| Column | Type and constraint |
|---|---|
| `id` | BIGSERIAL PRIMARY KEY (arrives from `pg` as text; the routes convert with `Number`) |
| `user_id` | INTEGER NOT NULL REFERENCES users ON DELETE CASCADE |
| `pattern_id` | SMALLINT NOT NULL REFERENCES `roster_patterns(id)` |
| `effective_from` | DATE NOT NULL |
| `reason` | TEXT NOT NULL |
| `set_by_user_id` | INTEGER REFERENCES users ON DELETE SET NULL |
| `set_at`, `updated_at` | TIMESTAMPTZ NOT NULL DEFAULT NOW() |
| `cancelled_at`, `cancelled_by_user_id`, `cancel_reason` | soft cancel |

Indexes: `idx_roster_assign_user (user_id, effective_from DESC)`; **unique partial** `uq_roster_assign_active_day (user_id, effective_from) WHERE cancelled_at IS NULL`.

A row is an **anchor**: "this person is on type N in the week of `effective_from`". Later weeks follow the rotation. A scheduled change is simply an anchor dated in the future. Rows are never deleted.

### 3.3 `reporting_lines` (035)

`user_id` and `tl_user_id` INTEGER NOT NULL REFERENCES users ON DELETE CASCADE; `effective_from` DATE NOT NULL DEFAULT `CURRENT_DATE`; PRIMARY KEY `(user_id, effective_from)`; index `idx_reporting_lines_tl (tl_user_id)`. The TL of a person on a date is the row with the latest `effective_from <= date`. By user id, never by name. Migration 035 seeds rows (effective `2026-01-01`) by **exact** name match of `agents.tl_name` to a `users` row with role `tl`, only when column `agents.tl_name` exists.

### 3.4 `roster_extra_marks` (035)

`id` BIGSERIAL PK; `user_id` FK CASCADE; `day` DATE NOT NULL; `half` VARCHAR(6) CHECK `full`,`first`,`second` DEFAULT `full`; `reason` TEXT NOT NULL; `status` VARCHAR(12) DEFAULT `marked`; `marked_by_user_id` FK SET NULL; `marked_at`; `reversed_at`. Unique partial index `uq_roster_extra_active (user_id, day) WHERE reversed_at IS NULL`. No code ever writes `reversed_at` or changes `status`; reading code filters `reversed_at IS NULL` anyway (section 12).

### 3.5 `work_channels` (035)

`(user_id, channel)` PRIMARY KEY, `user_id` FK CASCADE, `channel` VARCHAR(10) CHECK `Chats`,`Calls`,`Emails`,`ORM`. Informational: nothing in leave or routing reads it.

### 3.6 `limits_by_role` (035)

`(role, weekday 0-6, half first/second)` PRIMARY KEY, `max_off` INTEGER. Seeded for roles `tl` and `agent`: TL 1 on every day and half; agent 3 on Sunday (0) and Saturday (6), 5 on other days. Written by Controls (`saveControls`), read by the leave engine (`limitFor`) and `dailyLimitWarnings`. Limits are off for quality and admins.

### 3.7 `hrms_audit` (035)

Shared with all HRMS features (TRD-04). Roster actions written: `roster_pattern_scheduled`, `roster_pattern_edited`, `roster_pattern_cancelled`, `roster_extra_marked`, `roster_channels_set`, `roster_team_lead_changed`.

### 3.8 Skills (035, 037)

`roster:view:access`, `roster:manage:access` in `skills`. `persona_skills`: admin both; TL both; quality view. Migration 037 deletes `('agent','roster:view:access')`, so agents have no roster until the grant is added again in Settings > Skills.

---

## 4. Core logic and algorithms

### 4.1 Rotation (`patternOn` in `lib/roster.ts`)

Inputs: the person's non-cancelled assignments, a date, and `cycle` (`cycleOf(patterns)` = number of patterns with `rotates !== false`, falling back to `ROTATION_TYPES` = 4).

1. Choose the anchor: among assignments with `effective_from <= date` and not cancelled, the one with the greatest `effective_from`. None: return `null` (no type known; the grid shows `none`).
2. If `anchor.pattern_id > cycle` the type is fixed: return it.
3. `weeks = weeksBetween(anchor.effective_from, date)`, the whole number of weeks between the **Mondays** (`mondayOf`) of the two dates (`Math.round(ms / (7 * 86400000))`).
4. Return `(((pattern_id - 1 + weeks) % cycle) + cycle) % cycle + 1` (the double modulo keeps it correct for negative weeks).

So everyone moves to the next type every Monday and type 4 wraps to type 1. Worked example from `scripts/roster.test.ts`: anchor type 1 in the week of Monday 2 Nov 2026 gives type 2 on 9 Nov, 3 on 16 Nov, 4 on 23 Nov, 1 on 30 Nov. Anchor type 3 on 2 Nov gives type 2 on 23 Nov (3, 4, 1, 2).

`isOff(patterns, patternId, date)` is true when `off_weekdays` contains `weekday(date)` (`lib/ist.ts`, 0 = Sunday). Properties asserted in tests: two offs a week, eight per four-week cycle, never more than five working days in a row, Saturday and Sunday off together once per four weeks.

Because a new anchor re-sets the type from its Monday and earlier weeks keep the old anchor, "type for week W" is always computed from one anchor; weeks before a new anchor are unchanged, which is what makes cancel exact (A to B to A nets to the original).

### 4.2 Cell kinds (`cellKind`)

For one person and day: no type, or day before `ROSTER_START` (`2026-11-01`) gives `none`; a week-off gives `extra` if an unreversed mark exists on that day, else `off`; otherwise leave lines for that day give `leave`/`leave-half` (or `lop`/`lop-half` if any LOP part exists; whole day when the total is at least 1); otherwise a holiday gives `hol`; else `work`. Precedence: week-off or extra, then leave or LOP, then holiday, then work. Leave lines come only from requests in `LIVE_STATUSES` (Approved, Auto-approved, Taken); waiting requests do not show on the roster grid.

### 4.3 Scheduling, editing and cancelling a change

Validation is in `planMutation` (`lib/leave-server.ts`) calling `validateNewChange` (`lib/roster.ts`). Rules and messages:

| Rule | Message |
|---|---|
| Reason required | `A reason is required.` |
| Reason at most 500 characters | `Keep the reason under 500 characters.` |
| `start > today` (IST) | `The change must start tomorrow or later. Past days never change.` |
| `start <= today + 365` | `A change can be scheduled up to 12 months ahead.` |
| `start` is a Monday (weekday 1) | `The rotation moves on Mondays, so a change must start on a Monday.` |
| `toPattern` differs from the type they would be on that week without this change (`patternOn(others, start, cycle)`) | `That’s already the type they’ll be on that week. Pick a different one.` |
| No other future change exists (`others.some(effective_from > today)`) | `This person already has a scheduled change. Edit or cancel it first.` |
| `toPattern` exists and `rotates !== false` | `Unknown roster type.` |

A person therefore has at most **one pending change**. Edit replaces that single pending row (type, date, reason, `set_by_user_id`, `updated_at`); it is allowed only while `effective_from > today`, else 404 `This change has already started or was cancelled.` For an edit the recalculation window starts at `min(old date, new start)`. Cancel sets `cancelled_at`, `cancelled_by_user_id`, `cancel_reason`; the rotation then carries on from the person's other anchors and any leave the change moved is put back.

### 4.4 Preview and recalculation (`planMutation`, `reconcileLeave`, `applyReconciled`)

```mermaid
sequenceDiagram
  participant UI as RosterDialogs
  participant PV as POST assignments/preview
  participant SV as POST assignments
  participant DB as Postgres
  UI->>PV: kind, userId or id, toPattern, start
  PV->>DB: planMutation(read only, forSave false)
  PV-->>UI: changes, net, lopDays, warnings, fingerprint
  UI->>SV: same plus reason and expectedFingerprint
  SV->>DB: BEGIN, users row FOR UPDATE
  SV->>DB: planMutation(forSave true), compare fingerprint
  SV->>DB: INSERT assignment, applyReconciled, audit
  SV-->>UI: id, or 409 if the plan changed
```

`planMutation(db, userId, mutation, today, forSave)`:

1. Load patterns and the person's non-cancelled assignments; build `next` = the assignments after the change (create adds a row with id -1; edit swaps the pending row; cancel removes it) and `from` = the first affected day.
2. If the leave tables do not exist (`leaveReady` false) return an empty plan with a hash of `[]`: the roster works without leave data.
3. Load the person's requests with status in `LIVE_STATUSES` plus, when `waitingSupported`, the held statuses (`In process`, `Pending for approval`, `Auto-rejected`) and `end_date >= from`, and their `leave_days` lines (including cancelled ones, which can be revived).
4. `balance = ledger sum - held leave days` (what can still be used).
5. `reconcileLeave({ requests, lines, assignments: next, patterns, from, balance, negativeLimit, fmtDay })`.
6. `dailyLimitWarnings`: for each deducted day, how many other people of the same role are off in each half against `limits_by_role` (agents counted across the whole CX team, waiting requests included). Warnings never block the save.
7. Fingerprint = first 16 hex characters of `sha256(reconciled.key)`, where `key` is the JSON of `[leave_id, day, action, leave, lop]` for every change.

`reconcileLeave` (`lib/leave.ts`), step by step:

1. Sort requests by start date then `leave_id`. For each request, for each day from `max(start, from)` to its end with weight > 0 (`dayWeight`: 1 full day, 0.5 half, by the block's start and end halves):
   - `type = patternOn(next, day)`; if `null` skip (people with no roster type are left alone).
   - Sum the active (non-cancelled) lines for that day. If the day is now a week-off and the total is > 0: record a **give-back** (leave part and LOP part). If the day is a working day and the total is below the weight: record a **need** for the shortfall.
2. `balance` starts as the input balance plus all give-backs of leave (give-backs are applied first, so freed days cover as much as possible before anything becomes LOP).
3. Needs are sorted by day then `leave_id`. For each: `available = max(0, floorQuarter(balance - negativeLimit))`; `leave = request.type === 'lop' ? 0 : min(needed, available)`; `lop = quarter(needed - leave)`; balance reduces by `leave`.
4. Result: `changes` sorted by day and `leave_id`, `net` (give-backs minus deductions of leave), `lopDays`, and `key`.

Rounding: every amount passes through `quarter`; `floorQuarter` adds `1e-9` before flooring so 0.75 is never read as 0.7499999. Half days stay half days.

`applyReconciled(tx, actorId, userId, plan, label)` runs inside the save transaction:

- **Give-back:** `UPDATE leave_days SET state='cancelled'` for that `(leave_id, day)` where not already cancelled.
- **Deduct:** for each of `leave` and `lop` with a non-zero amount, `INSERT ... ON CONFLICT (leave_id, day, kind) DO UPDATE`: revive a line this process cancelled earlier (charge becomes the new amount), or add to a part-charged day, state back to `upcoming`.
- **Ledger:** only when `c.leave > 0` **and** the request is live (`plan.liveIds`): one `leave_ledger` line of type `Pattern change recalculation`, `+leave` for a give-back and `-leave` for a deduction, description `<label>. <change text>.`, `created_by_user_id = actor`. A waiting request moves only held days; its ledger line is written when it is approved.

### 4.5 Extra day worked (`/api/roster/extra-marks`)

Eligibility (`validateExtraDay`): reason required and at most 500 characters; day is today or earlier (IST); day is on or after `ROSTER_START`; the day is a week-off for that person (`isOff(patterns, patternOn(assigns, day, cycle), day)`); no active mark on that day.

Save, in one transaction: insert `roster_extra_marks` (reason stored as `reason` plus ` · ` plus the note, where `extraDayNote(day, today)` is `Worked on <day>, added in <Month YYYY>` when the day is from an earlier month, else null), then if leave is ready insert one ledger line `Extra day worked` of `+1` (half `full`) or `+0.5` (half `first` or `second`) with `leave_id NULL`, description `Extra day worked[, <half> half]: <long date>[. note]`, then audit `roster_extra_marked` `{ day, half, reason, credited }`. A day marked in an earlier month is credited in the current one (the ledger line's `entry_at` is now). There is no approval step.

`GET` returns the eligible days: from today back to `ROSTER_START`, week-offs without an active mark, newest first. The ledger line has no `credit_key`, so duplicates are prevented only by the unique index on the mark (23505 becomes 409 `This person already has an extra day on that date.`). The route does not call `convertLop`; LOP waiting to be turned into leave by the new balance is converted by the nightly `convert` and `check` steps (TRD-00 section 4.10).

### 4.6 Work channels (`PUT /api/roster/channels`)

Body `{ userId, channels: string[] }`. A missing, non-array or invalid list is 400 so a bad body can never clear channels by accident. In one transaction: lock the person's `users` row, `DELETE FROM work_channels WHERE user_id`, insert the de-duplicated list with `UNNEST`, audit `roster_channels_set` `{ channels }`. Requires Permissions `roster_set`.

### 4.7 Reporting lines (`POST /api/roster/reporting-lines`)

Admins only (and Permissions `role_change`). Checks: both people active and on the CX side (404 `Both people must be active on the CX roster.`); `validateReportingLine`: reason, not your own record, the person is an agent, the chosen person has role `tl`, not self. Effective **today (IST)**. If the latest row at or before today already names that TL: respond `{ ok: true, unchanged: true }` and write nothing. Otherwise `INSERT ... ON CONFLICT (user_id, effective_from) DO UPDATE SET tl_user_id` and audit `roster_team_lead_changed` `{ from, to, reason }`. This route uses plain queries (no transaction), takes no lock, writes no request event and sends no notification. The other write path is `changeTl` in `lib/leave-people.ts` (transactional, takes `727001`, logs a request event for waiting TL-level requests, notifies the new TL, same audit action name). Waiting TL-level requests follow the new TL in both cases because the decider is read from the current reporting line.

### 4.8 The grid (`GET /api/roster`)

Parameters: `view` (`day`, `week`, `month`; default week), `date` (clamped by `clampAnchor` to `ROSTER_START` .. today + 365). `periodDays` gives one day, a Monday-to-Sunday week, or the month's whole Monday-aligned weeks. Seven queries run in parallel (patterns, people, assignments, marks in range, current reporting lines, scheduled changes, channels), then leave lines in the range for `LIVE_STATUSES`, holidays in range and balances (only if `leaveReady`).

People shown: active, `platform_domain <> 'pcg'`, role `agent` or `tl`, or anyone with an active assignment. Each row carries `pattern` (type for the first day, or for the anchor date in month view), `cells` (one `CellKind` per day), `channels`, `tlUserId` and `tlName`, `canEdit`, and `balance`. `canEdit(uid)` = (Permissions `roster_set` or `extra_days` on for the actor's role) and `actor.canManage` and (admin, or TL for a different person whose current TL is that TL). `balance` is returned only when `canSeeBalance` (admin, self, or the TL of the person) and a ledger exists. `scheduled` lists every future assignment with `from_pattern` (the type they would otherwise be on) and `canEdit`.

### 4.9 Filters and calendar (client)

`filterPeople(people, filter)` applies AND of: search (every word anywhere in the name, case and spacing ignored), team (`none` or a TL id), type (`unset` or id), role, status (`working`, `off`, `extra`, `leave` including LOP and half days, `hol`; any of the days on screen). `shiftAnchor` steps one day, one week, or to the 1st of the previous or next month; `canGoPrev` stops at `ROSTER_START`.

---

## 5. API surface

| Endpoint | Method | Purpose | Guard |
|---|---|---|---|
| `/api/roster` | GET | The grid, scheduled changes, holidays, viewer and `can` flags | `roster:view:access` |
| `/api/roster/statement?userId=` | GET | One person's balance statement (`statementFor`) | view; `canSeeBalance` |
| `/api/roster/assignments/preview` | POST | Recalculation preview and fingerprint for create, edit or cancel | manage; rule `roster_set`; `assertCanEdit` |
| `/api/roster/assignments` | POST | Schedule a type change | same; fingerprint required |
| `/api/roster/assignments/[id]` | PATCH | Edit a scheduled change | same; `expectedUpdatedAt` and fingerprint |
| `/api/roster/assignments/[id]` | DELETE | Cancel a scheduled change (reason) | same; fingerprint |
| `/api/roster/extra-marks?userId=` | GET | Days that can be marked | manage; rule `extra_days` |
| `/api/roster/extra-marks` | POST | Mark an extra day and credit it | manage; rule `extra_days` |
| `/api/roster/channels` | PUT | Replace a person's work channels | manage; rule `roster_set` |
| `/api/roster/reporting-lines` | POST | Change a person's team lead (admin) | manage; rule `role_change`; admin |

Common responses: 400 invalid input or rule message, 401, 403, 404 (out of scope or not on the CX roster, or already started), 409 (stale fingerprint, stale `expectedUpdatedAt`, duplicate date), 503 (migration missing).

---

## 6. Security and permissions

- **Skills:** view for the grid and statement, manage for every write. Admins pass. TLs hold both by default; quality holds view; agents hold neither (037).
- **Permissions (TRD-00 4.2):** `roster_set` (type, scheduled change, channels), `extra_days` (marks), `role_change` (reporting lines), all defaulting to TL and admin except `role_change` (admin).
- **Who may change whom:** `assertCanEdit(actor, targetId, today)`: target must exist and be CX (404 `That person isn’t on the CX roster.`); `canEditTarget`: admin anyone; TL only people whose current TL (by user id, `tlOf(target, today)`) is that TL and never themselves; others 403 `Forbidden. You can only change people who report to you.`
- **Visibility:** anyone with `roster:view:access` sees every row on the grid. Balance and statement: `canSeeBalance` only (admin, self, the person's TL). `GET /api/roster` and `/api/roster/statement` do **not** apply the Permissions rules `see_team` and `see_everyone` that `/api/leave/statement` does (section 12).
- **Input hygiene:** ids by `asId`, dates by `isIsoDate`, reasons by `cleanText` and the 500-character cap, `half` checked against `full`, `first`, `second`, channels against `CHANNELS`.

---

## 7. Concurrency, consistency and idempotency

- Assignment POST, PATCH and DELETE, and channels PUT, take `SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE` before computing, so one person's changes apply one after another. They do **not** take `727001`; the lock order in TRD-00 4.6 is respected because a roster mutation never goes on to take an advisory lock.
- The plan is recomputed inside the transaction and its fingerprint is compared with the previewed one. If an approval, cancel or other leave change landed in between, the save fails with 409 `Leave changed since you previewed, review again.` and nothing is written. The dialog refreshes the preview when the message contains "previewed".
- Edit adds `expectedUpdatedAt` (compared as instants with `roster_assignments.updated_at`): 409 `This change was edited by someone else. Reload and try again.`
- A second change on the same date is stopped by `uq_roster_assign_active_day`; 23505 becomes 409 `A change already exists for that date.`
- Extra-day marks: the validation reads (`dup` check) are outside the transaction; the unique partial index is the real guard.
- Reporting-line upsert is idempotent on `(user_id, effective_from)`.
- A decision (`decideRequest`) for the same person takes the same `users` row lock, so it serialises with a roster change for that person.

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Migration 035 missing | 503 `Roster tables are missing. Run migration 035 on this database.` | Apply 035. |
| Migration 038 missing | Roster works; `leaveReady` false gives empty leave, no balances; plans are empty | Apply 038 and 039. |
| Stale preview | 409, nothing saved | Review again. |
| Another admin saved first | 409 on edit | Reload. |
| Ledger line fails in `applyReconciled` | Whole transaction rolls back (assignment, lines, ledger, audit) | Retry. |
| Extra day: insert succeeds, ledger fails | Rolled back together | Retry. |
| Reporting line | Not transactional: the upsert and the audit are separate statements; a failure between them leaves a change without an audit row | Re-submit; the second call returns `unchanged` and the audit row is not written [verify]. |
| Change of type after approved leave overlaps | Handled by `reconcileLeave` (give back or deduct, LOP at the limit) | None needed. |

---

## 9. Observability

- `hrms_audit` rows (detail JSON):
  - `roster_pattern_scheduled` `{ toPattern, start, reason, leaveChanges, net }`
  - `roster_pattern_edited` `{ id, toPattern, start, reason, leaveChanges, net }`
  - `roster_pattern_cancelled` `{ id, reason, leaveChanges, net }`
  - `roster_extra_marked` `{ day, half, reason, credited }`
  - `roster_channels_set` `{ channels }`
  - `roster_team_lead_changed` `{ from, to, reason }`
- Ledger lines `Pattern change recalculation` and `Extra day worked` appear on the person's Statement with the description text.
- The Audit log screen shows these with the labels `Roster type scheduled`, `Roster change edited`, `Roster change cancelled`, `Extra day marked`, `Skills changed`, `Team lead changed`; the generic detail renderer (`detailOf` in `lib/leave-audit.ts`) prints the first four string or number keys of the JSON other than `reason`, for example `toPattern: 2 · start: 2026-11-09 · leaveChanges: 0 · net: 0` (the reason has its own column), team lead ids as plain numbers, and drops the `channels` array.
- Errors are logged as `[roster] <message>`.

---

## 10. Testing

| Test file | Covers |
|---|---|
| `scripts/roster.test.ts` (33 tests) | Rotation: four-week order and wrap, matches the mailed roster, offs per cycle, anchor re-set, fixed type, the sheet's groups, no type is `none`; `todayIST` at 00:30 IST; cancel restores exactly and A to B to A nets to original; extra-day cell and duplicate rules; `validateNewChange`; `canEditTarget` by id; calendar helpers (day, week, month, stepping, nothing before 1 Nov 2026, at most 12 months ahead, `isIsoDate`); skills agree across `RoleShell`, `middleware`, `skills`, `nav` and migrations 035 and 037; `isMissingTable`; CX only; `extraDayNote`; `validateReportingLine`; filters (search, team, type, role, status, AND); `asId`, `cleanText`, reason cap. |
| `scripts/leave.test.ts` (12 tests) | `reconcileLeave` for pattern changes: give-back and deduct, fewer or more working days, LOP at the limit, give-backs used first, untouched days before the start and people with no type, A to B to A, half days; `limitWarnings`; `cellKind` precedence; go-live load. |
| `scripts/hrms.test.ts` | Roster menu item follows the roster skill and scope text. |

Not covered by repository tests: the routes, transactions, fingerprint check, unique indexes, `planMutation` and `applyReconciled` SQL, and the screens. The external API and browser regression suites (TRD-00 10.2) are the coverage for those. [verify scenarios included]

---

## 11. Migration and rollout

1. Apply 035 (`scripts/apply-035-roster.mjs`), then 036 (`scripts/apply-036-roster-rotation.mjs`), then 037 (by hand or `scripts/apply-migration.mjs db/migrations/037_roster_agents_off.sql`; note `apply-037-compliance-alerted-at.mjs` is a different migration).
2. Migration 036 cancels every active assignment on its first run. Run it before loading the real roster.
3. Load the roster: `node scripts/import-roster.mjs roster.csv --week 2026-11-02` previews; add `--apply` to write. CSV: `email-or-name,type[,week]`, type 1 to 4, week a Monday. Re-running cancels each listed person's earlier rows. It resolves by email or exact name among active agents and TLs not in PCG, and reports problems before writing.
4. Agents see the roster only when `roster:view:access` is granted to the agent persona (Settings > Skills). The session callback re-reads persona skills on every session read (30 second cache), so a grant shows without a new login; the comment in migration 037 that people must sign out and in is out of date [verify].
5. `ROSTER_START` (`2026-11-01`) and the 365 day horizon are constants in `lib/roster.ts`.

---

## 12. Known limitations and open items

1. `roster_extra_marks.reversed_at` and `status` are never written, so an extra day cannot be reversed from the product; the unique index and readers are already shaped for a reversal. The header comment of 035 ("Phase A") is stale. Extra-day credit has no `credit_key` and does not trigger LOP conversion.
2. Two team-lead change paths with different guarantees (section 4.7): `/api/roster/reporting-lines` is non-transactional, takes no lock, writes no request event and sends no notice.
3. `reporting_lines.effective_from` defaults to `CURRENT_DATE` (UTC), `tlOfPerson` in leave uses `CURRENT_DATE`, while `tlOf`, the reporting-lines route and `changeTl` use IST today. For a change made between 00:00 and 05:30 IST the leave side sees the old TL until the UTC date catches up [verify database time zone].
4. Balances are visible through the roster API by `canSeeBalance` only, without the Permissions rules `see_team` and `see_everyone` applied elsewhere.
5. `GET /api/roster` returns every active CX person to anyone holding view, and sums the whole ledger on each call.
6. Edit overwrites `reason` and `set_by_user_id` of the pending row (the earlier values survive only in `hrms_audit`).
7. Roster changes do not notify the person; no notification is written for type changes, edits, cancels or extra-day marks.
8. The Audit log detail for roster actions shows raw keys and ids.
9. Migration numbering collisions and missing apply scripts for 037 (TRD-00 3.4).
10. Fixed (non-rotating) types cannot be scheduled through the product: `planMutation` rejects any `toPattern` whose pattern has `rotates = false` with `Unknown roster type.` The fixed-type path in `patternOn` is therefore reachable only through data loaded by SQL, and is covered by a unit test only. The import script accepts types 1 to 4 only.
11. Owner [TBD]; API doc file name [TBD].
