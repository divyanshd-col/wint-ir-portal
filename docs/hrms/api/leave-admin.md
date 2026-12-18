# Leave HRMS API: admin and team endpoints

Conventions that apply to every endpoint (auth cookie, the `{ error }` body, status codes, access layers) are in [./README.md](./README.md) and are not repeated here. This file covers the **team**, **admin** (Controls, Adjustments, Payroll, People, Permissions, Credit status, Audit log) and **cron** routes under `app/api/leave/` and `app/api/cron/leave-*`. The employee-side routes (`me`, `requests`, `preview`, `calendar`, `statement`, `approvals`, `apply-on-behalf`) are out of scope.

Source of truth for this file: the route handlers in `app/api/leave/**` and `app/api/cron/leave-*`, and `lib/leave-api.ts`, `leave-admin.ts`, `leave-permissions.ts`, `leave-permissions-rules.ts`, `leave-permissions-admin.ts`, `leave-team.ts`, `leave-controls.ts`, `leave-adjust.ts`, `leave-payroll.ts`, `leave-people.ts`, `leave-people-rules.ts`, `leave-credits.ts`, `leave-audit.ts`, `leave-requests.ts` (sweep, `cancelForExit`, `notify`), `roster-server.ts` (`HttpError`, `audit`, `withRosterErrors`). Anything not confirmed in code is marked **[verify]**.

## 0. Reading this document

| Term | Meaning |
|---|---|
| **Admin** | A signed-in user whose active `users` row has `role = 'admin'` on a non-PCG account. HR, the Sr TL and the Manager are all admins. |
| **TL** | A user with `role = 'tl'`. |
| Skill layer for admin routes | The session needs `leave:use:access` or `leave:approve:access`. An admin who holds `settings:manage:access`, or whose session carries no skills, passes this layer automatically (`hasSkill` in `lib/skills.ts`). |
| Dates | `YYYY-MM-DD`, IST calendar dates. "Today" is today in IST. |
| Timestamps | ISO 8601 strings in UTC (`…Z`), because the database driver returns `timestamptz` as JS dates [verify: no type parser is configured in `lib/cx/db.ts`]. |
| Amounts | Days, always in quarter days (`0.25` steps). Messages and audit details formatted with `fmtQ` write a negative number with the real minus sign `−` (U+2212). The Controls change log writes whole numbers with a plain `-` (for example `-2`). |
| Apostrophes | Messages use the typographic apostrophe `’` (U+2019). Compare strings exactly. |
| Payroll month | Named after the month it ends in: `2026-12` is 25 Nov to 24 Dec 2026. It locks at 11:59 pm IST on the 24th. |
| Rule key | A key of the Permissions screen (`lib/leave-permissions-rules.ts`). See [section 1.2](#12-permissions-rule-keys-and-which-endpoints-they-gate). |
| G1 to G7 | The shared guard errors in [section 2.1](#21-shared-guard-errors). Every endpoint can return G1, G2, G3 and G6, so they are only listed per endpoint when something specific applies. |

## 1. Endpoint index and gating

### 1.1 Index

| # | Method and path | Purpose | Role | Rule key (Permissions) |
|---|---|---|---|---|
| 3.1 | `GET /api/leave/team` | People with balance, TL, pattern, skills, next leave | TL, Admin | `see_team` (TL), `see_everyone` (Admin) |
| 3.2 | `GET /api/leave/team/{userId}` | One person: balances, requests, two-week roster strip | TL, Admin | `see_team` (TL), `see_everyone` (Admin) |
| 3.3 | `GET /api/leave/team-calendar` | Who is off per day and half, with daily limits | TL, Admin | `see_team` (TL), `see_everyone` (Admin) |
| 4.1 | `GET /api/leave/controls` | Every setting, routing, daily limits, holidays, change log | Admin | none (any admin) |
| 4.2 | `PUT /api/leave/controls` | Change settings, routing and daily limits, all or nothing | Admin | `controls` |
| 4.3 | `GET /api/leave/controls/holidays` | Preview what adding or deleting a holiday does | Admin | none (any admin) |
| 4.4 | `POST /api/leave/controls/holidays` | Add a public holiday | Admin | `controls` |
| 4.5 | `DELETE /api/leave/controls/holidays` | Delete a public holiday, reversing its credits | Admin | `controls` |
| 5.1 | `GET /api/leave/adjustments` | Balances, left-person list, recent entries | Admin | `adjust` or `cash_out` (either) |
| 5.2 | `POST /api/leave/adjustments` | One adjustment, cash-out or Paid in FnF ledger line | Admin | `adjust` (kind `adjustment`), `cash_out` (every other kind) |
| 6.1 | `GET /api/leave/payroll` | Payroll months and one month in detail | Admin | `payroll` |
| 6.2 | `POST /api/leave/payroll` | Pull the month as an `.xlsx` and record the pull | Admin | `payroll` |
| 7.1 | `GET /api/leave/people` | Everyone on the CX side with role, TL, dates, login | Admin | `role_change` or `people_manage` (either) |
| 7.2 | `POST /api/leave/people` | Add a person or rehire, first credit, invite email | Admin | `people_manage` |
| 7.3 | `GET /api/leave/people/{id}` | Preview what a last day would cancel | Admin | `people_manage` |
| 7.4 | `PATCH /api/leave/people/{id}` `action: role` | Change role now or on a date | Admin | `role_change` |
| 7.5 | `PATCH /api/leave/people/{id}` `action: cancel-role` | Cancel a scheduled role change | Admin | `role_change` |
| 7.6 | `PATCH /api/leave/people/{id}` `action: tl` | Change an agent's TL | Admin | `role_change` |
| 7.7 | `PATCH /api/leave/people/{id}` `action: last-days` | Enter last days, cancel leave that runs past them | Admin | `people_manage` |
| 7.8 | `PATCH /api/leave/people/{id}` `action: login` | Stop or turn on a login | Admin | `people_manage` |
| 7.9 | `PATCH /api/leave/people/{id}` `action: resend` | Resend the invite email | Admin | `people_manage` |
| 8.1 | `GET /api/leave/permissions` | Every rule with its cells per role, and the change log | Admin | `permissions` |
| 8.2 | `PUT /api/leave/permissions` | Switch one cell | Admin | `permissions` |
| 9.1 | `GET /api/leave/credit-status` | Last credit runs, the 9 am check, who has their credit | Admin | `credit_alerts` |
| 9.2 | `POST /api/leave/credit-status/retry` | Fill missing credits, convert LOP, check again | Admin | `credit_alerts` |
| 10.1 | `GET /api/leave/audit-log` | Audit log, newest first, with filters | Admin | none (any admin) |
| 11.1 | `GET /api/cron/leave-credits?step=…` | Daily credit jobs | Cron secret | none (Bearer `CRON_SECRET`) |
| 11.2 | `GET /api/cron/leave-sweep` | Decide waiting requests, auto-cancel, mark Taken | Cron secret | none (Bearer `CRON_SECRET`) |

Rows with "none (any admin)" call `adminActor()` with no rule argument, so any admin passes. `adminActor(...rules)` lets an admin through when **at least one** of the listed rules is on for `admin`. For `PATCH /people/{id}` the first gate is `adminActor('role_change', 'people_manage')`, then `requireRule('admin', …)` narrows it to one rule per action (see 7.4 to 7.9).

### 1.2 Permissions rule keys and which endpoints they gate

Defaults, switchable roles and the "at least one must stay on" pairs for all 21 keys are in [README section 3.4](./README.md#34-the-permissions-grid-layer-6). This table only says where each key is read in the endpoints of this file.

| Rule key | Gates in this doc |
|---|---|
| `see_team` | 3.1, 3.2, 3.3 for a TL |
| `see_everyone` | 3.1, 3.2, 3.3 for an Admin |
| `controls` | 4.2, 4.4, 4.5 (4.1 and 4.3 need no rule) |
| `adjust` | 5.1 (with `cash_out`, either is enough), 5.2 for `kind: adjustment` |
| `cash_out` | 5.1 (with `adjust`), 5.2 for `kind: cash-out`, `fnf` and any other `kind` |
| `payroll` | 6.1, 6.2 |
| `role_change` | 7.1 (with `people_manage`, either is enough), 7.4, 7.5, 7.6 |
| `people_manage` | 7.1 (with `role_change`), 7.2, 7.3, 7.7, 7.8, 7.9 |
| `permissions` | 8.1, 8.2 |
| `credit_alerts` | 9.1, 9.2. The 9 am check also reads it: with it off, no `credit_alert` notifications are created (9.2, 11.1) |
| `own` | Not an endpoint gate here. `leaveActor` reads it, so a role with it off can get G4 on the team routes (see 2.1) |
| `approve_reports`, `above_t2`, `over_limit`, `forward` | Not gated here. Changing one with 8.2 re-routes waiting requests |
| `above_t3`, `from_date`, `behalf_approval`, `behalf_direct`, `extra_days`, `roster_set` | Not read by any endpoint in this file |

Stored values only apply to switchable cells (`loadPerms` ignores a stored row for a fixed cell). The `from_date:tl` cell is never read from storage: it is computed from the `approval_routing` setting (`routingAfter === 'tl'`). The `permissions` cell for `admin` is fixed On, so `adminActor('permissions')` always passes for an admin.

## 2. Shared pieces

### 2.1 Shared guard errors

The generic guard errors of [README section 4.4](./README.md#44-the-status-codes-by-trigger-cross-cutting), given IDs so the endpoint tables below can point at them. Produced by `requireSkillCheck`, `leaveActor`, `adminActor`, `requireRule` and `withLeaveErrors`.

| ID | Status | Trigger | Message |
|---|---|---|---|
| G1 | 401 | No valid session | `Unauthorized` |
| G2 | 403 | Session lacks the skill layer. The message lists the skills the route accepts: team routes `leave:approve:access or leave:use:access`; admin routes (`adminActor`, credit-status) `leave:use:access or leave:approve:access` | `Forbidden. Missing skill: <skills>` |
| G3 | 403 | No active `users` row for the session email, a PCG-only account, or a role the route does not allow (team routes: not TL or Admin; admin routes: not Admin) | `Forbidden` |
| G4 | 403 | The Permissions cell for the role is off (`requireRule`, `adminActor(...rules)`). On team routes `leaveActor` can also return it when the role's `own` cell is off and the user holds `leave:use:access` without a usable approve skill | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| G5 | 503 | `requestsReady` is false (tables from migrations 038 and 039 missing), or Postgres raised `42P01` (undefined table) anywhere in the handler | `Leave tables are missing. Run migrations 038 and 039 on this database.` |
| G6 | 500 | Any exception that is not an `HttpError`, on reads and writes alike | `Something went wrong loading the roster.` |
| G7 | 400 | Body is not a JSON object (unparseable, an array or a scalar). Only on routes that check it (4.2, 5.2, 7.2, 7.4 to 7.9, 8.2, 6.2 as `Pick a payroll month.`) | `Invalid request.` |

Notes:

- G5 is also what a database without migration 052 (payroll, people, permissions tables) can surface when a 052 table is queried, with the same 038/039 text [verify]. Permissions alone is tolerant: without `hrms_permissions` the defaults apply.
- Routes marked "no readiness check" below skip the `requestsReady` pre-check and only return G5 through `42P01`.

### 2.2 The `reason` field

Every write in this doc except `PATCH … cancel-role`, `PATCH … resend`, `POST /credit-status/retry`, `POST /payroll` and the cron routes takes `reason` and validates it with `cleanReason`:

| Check | Status | Message |
|---|---|---|
| Not a string, or empty after trim | 400 | `A reason is required.` |
| Longer than 500 characters (500 is accepted) | 400 | `Keep the reason under 500 characters.` |

The trimmed text is stored. Where the order of checks matters it is stated per endpoint.

### 2.3 Advisory locks

All are transaction-scoped (`pg_advisory_xact_lock`), released at commit or rollback.

| Key | Taken by | What it serialises |
|---|---|---|
| `727001` | 5.2, 7.2, 7.4, 7.6, 7.7, 7.8, `applyDue` (7.1 and cron), `rerouteWaiting` (8.2), `convertLop`, `sweepDue` (11.2) | Balance changes and request decisions, one at a time and in order |
| `727002` | 4.2 | One Controls save at a time |
| `727003` | `freezeDue` (6.1, 6.2, 11.1) | Freezing one payroll month at a time |
| `727004` | 8.2 | One permission change at a time |

Writes that do not take `727001`: 4.4 and 4.5 (protected by unique credit keys and a row lock on the holiday), the `topUpMonthly` ledger lines of 4.2 (only `727002`), 7.5, 7.9 and 9.2 (protected by unique credit keys).

### 2.4 Audit rows written by these endpoints

`hrms_audit(actor_user_id, action, target_user_id, detail)`. The audit log (10.1) shows each `action` under a label. `detail.reason` is shown as the row's reason.

| `action` | Label in 10.1 | Written by | `detail` keys |
|---|---|---|---|
| `control_changed` | Controls changed | 4.2 (one row per changed value) | `what`, `old`, `new`, `reason`, and `toppedUp` on the `Yearly leave count` row |
| `holiday_added` | Holiday added | 4.4 | `what`, `old`, `new`, `reason`, `day`, `credited` |
| `holiday_deleted` | Holiday deleted | 4.5 | `what`, `old`, `new`, `reason`, `day`, `reversed` |
| `adjustment` | Adjustment | 5.2 | `amount`, `reason`, `balanceBefore`, `balanceAfter`, `payrollMonth` |
| `cash_out` | Cash-out | 5.2 | same as `adjustment` |
| `fnf_payout` | Paid in FnF | 5.2 | same as `adjustment` |
| `payroll_pulled` | Payroll report pulled | 6.2 | `month`, `afterLock`, `people`, `reversals` |
| `person_added` | Person added | 7.2 | `role`, `level`, `tlId`, `patternId`, `joinedOn`, `rehire`, `credit`, `reason` |
| `role_changed` | Role changed | 7.4 (date today or past); the daily job when a scheduled change starts (actor null, `scheduled: true`, `reason` as given when it was scheduled) | `from`, `to`, `on`, `reason` |
| `role_change_scheduled` | Role change scheduled | 7.4 (future date, none pending) | `from`, `to`, `on`, `reason` |
| `role_change_edited` | Role change edited | 7.4 (future date, one already pending) | `from`, `to`, `on`, `reason` |
| `role_change_cancelled` | Role change cancelled | 7.5 | `to`, `on` (no reason) |
| `roster_team_lead_changed` | Team lead changed | 7.6 (the roster screen writes the same code) | `from`, `to`, `reason` |
| `last_days_set` | Last days entered | 7.7 | `team`, `org`, `cancelled` (leave IDs), `reason` |
| `login_stopped` | Login stopped | 7.8 `on: false` | `reason` |
| `login_on` | Login turned on | 7.8 `on: true` | `reason` |
| `invite_resent` | Invite resent | 7.9 | `{}` |
| `person_exited` | Login stopped (last day passed) | `applyDue` (7.1, cron 11.1), actor null | `lastDayTeam` |
| `permission_changed` | Permission changed | 8.2 | `what`, `old`, `new`, `reason`, `rule`, `role` |
| `credit_retry` | Credit retry | 9.2 | `due`, `done`, `status` |

People actions also write to a second log, `identity_audit` (actions `invite`, `role_change`, `status_change`, `resend_invite`). That log is not part of 10.1.

### 2.5 Ledger entries and credit keys

One line per person per `credit_key` is enforced by the unique index `uq_leave_ledger_credit (user_id, credit_key) WHERE credit_key IS NOT NULL`. Re-running a credit only fills gaps.

| `entry_type` | `credit_key` | Written by |
|---|---|---|
| `Monthly credit` | `monthly:YYYY-MM` | 11.1 (1st of the month), 9.2, the 9 am check |
| `Monthly credit` | `join:YYYY-MM` (part month) or `monthly:YYYY-MM` (joined on the 1st) | 7.2, 11.1 (`joiners`) |
| `Monthly credit` | `monthly-top:YYYY-MM:n` | 4.2 when `yearly_leave_count` changes |
| `Holiday credit` | `holiday:YYYY-MM-DD` | 4.4 (past date), 11.1, 9.2 |
| `Holiday deleted, credit reversed` | `holiday-rev:YYYY-MM-DD` | 4.5 |
| `Adjustment`, `Cash-out`, `Paid in FnF` | `entry:<requestId>` (only when a valid `requestId` was sent) | 5.2 |
| `Adjustment` | `rehire:YYYY-MM-DD` | 7.2 rehire with a negative old balance |
| `LOP converted to leave` | none | `convertLop` (5.2 positive amounts, 9.2, 11.1) |
| `Leave days given back` | none | 7.7 (approved leave cancelled by a last day) |

---

## 3. Team

All three are read-only, take no locks and write nothing. A TL sees the people whose current reporting-line TL is them; an Admin sees every active `agent`, `tl` and `quality` person on a non-PCG account. People who are `invited` or `disabled` are not listed.

### 3.1 `GET /api/leave/team`

**Purpose.** Team and people page: each person with balance, held days, pattern, skills, TL and next leave.

**Who may call it.** TL or Admin. Skill: `leave:approve:access` or `leave:use:access`. Rule: `see_team` for a TL, `see_everyone` for an Admin.

**Query.** None.

**Request body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `scope` | `"team"` or `"all"` | `"all"` for an Admin |
| `skills` | string[] | The channel list: `["Chats","Calls","Emails","ORM"]` |
| `teams` | `{ userId, name }[]` | Every active TL, **not** limited to the viewer's scope |
| `people[]` | object | See below |

`people[]` fields: `userId` (number), `name`, `role` (`agent`, `tl` or `quality`), `tlUserId` (number or null), `tlName` (string or null), `pattern` (roster pattern id on today, or null), `skills` (string[] of channels), `balance` (quarter days), `held` (days held by requests that are In process, Pending for approval or Auto-rejected), `available` (`balance - held`), `nextLeave` (null, or `{ start, end, startHalf, endHalf }` of the first Approved or Auto-approved request that ends today or later). Halves are `full`, `first` or `second`. A TL does not appear in their own list.

```json
{
  "scope": "team",
  "skills": ["Chats", "Calls", "Emails", "ORM"],
  "teams": [{ "userId": 12, "name": "Meera Sample" }],
  "people": [
    {
      "userId": 101, "name": "Asha Example", "role": "agent",
      "tlUserId": 12, "tlName": "Meera Sample", "pattern": 2,
      "skills": ["Chats", "Emails"],
      "balance": 4.5, "held": 1, "available": 3.5,
      "nextLeave": { "start": "2026-12-22", "end": "2026-12-23", "startHalf": "full", "endHalf": "first" }
    }
  ]
}
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Role is neither TL nor Admin | `Forbidden` (G3) |
| 403 | `see_team` (TL) or `see_everyone` (Admin) is off | G4 |
| 503 | Leave tables missing (checked before reading) | G5 |

**Side effects.** None.

**Idempotency and concurrency.** Safe to repeat. No locks. The TL lookup uses `reporting_lines.effective_from <= CURRENT_DATE` (database date) while other code uses the IST date, so a TL change made between 00:00 and 05:30 IST may not show until later if the database runs in UTC [verify: DB `TimeZone` setting].

### 3.2 `GET /api/leave/team/{userId}`

**Purpose.** One person: balances, roster pattern, skills, their requests of roughly the last three months, and a 14-day roster strip.

**Who may call it.** Same as 3.1.

**Path.** `userId`: a positive whole number as digits (parsed with `asId`: up to 15 digits).

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `today` | string | IST date |
| `canMark`, `canApplyBehalf` | boolean | Always `true` in this route (not derived from Permissions) |
| `person` | object | `userId`, `name`, `role`, `email`, `tlUserId`, `tlName`, `addedOn` (IST date the record was created), `pattern` (id or null), `patternLabel`, `offWeekdays` (number[], 0 = Sunday), `skills` |
| `balance`, `held`, `available` | number | As in 3.1 |
| `requests[]` | object | `leave_id`, `status`, `start_date`, `end_date`, `start_half`, `end_half`, `days` (charged days, or all lines for a cancelled or rejected request), `lop` (true if any LOP days). Requests that end on or after today minus 92 days, newest start first, at most 100 |
| `roster` | `{ days, cells }` | 14 dates starting at today minus 6, with one cell kind each. Kinds: `work`, `off`, `extra`, `none`, `leave`, `leave-half`, `lop`, `lop-half`, `hol`. Dates before `2026-11-01` are `none` |
| `patterns[]` | object | `id`, `label`, `off_weekdays`, `rotates` for every roster pattern |

```json
{
  "today": "2026-12-17",
  "canMark": true,
  "canApplyBehalf": true,
  "person": {
    "userId": 101, "name": "Asha Example", "role": "agent", "email": "asha.example@wintwealth.com",
    "tlUserId": 12, "tlName": "Meera Sample", "addedOn": "2026-11-03",
    "pattern": 2, "patternLabel": "Thursday and Friday off", "offWeekdays": [4, 5],
    "skills": ["Chats", "Emails"]
  },
  "balance": 4.5, "held": 1, "available": 3.5,
  "requests": [
    { "leave_id": "LV-10452", "status": "Approved", "start_date": "2026-12-22", "end_date": "2026-12-23", "start_half": "full", "end_half": "first", "days": 1.5, "lop": false }
  ],
  "roster": {
    "days": ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"],
    "cells": ["work", "work", "work", "work", "work", "work", "off", "off", "work", "work", "work", "leave", "leave-half", "work"]
  },
  "patterns": [{ "id": 2, "label": "Thursday and Friday off", "off_weekdays": [4, 5], "rotates": true }]
}
```

(Leave ids look like `LV-10452`.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Role is neither TL nor Admin | `Forbidden` (G3) |
| 403 | `see_team` or `see_everyone` is off | G4 |
| 404 | `userId` is not a valid id; or the person is outside the viewer's scope (a TL asking for someone who does not report to them, including themselves; an Admin asking for an admin, an invited or disabled person, or a PCG account) | `Person not found.` |

No readiness check: a database without the leave tables answers G5 through `42P01`.

**Side effects.** None.

**Idempotency and concurrency.** Safe to repeat. No locks.

### 3.3 `GET /api/leave/team-calendar`

**Purpose.** Month or week view: who is off on each day and half, week-offs, daily counts against the daily limits.

**Who may call it.** Same as 3.1.

**Query.**

| Param | Required | Rule |
|---|---|---|
| `from` | yes | A real calendar date `YYYY-MM-DD` |
| `to` | yes | A real calendar date, on or after `from`. The range may cover at most 45 days (both ends included) |
| `cells` | no | `1` adds per-person, per-day cell states (the week view). Any other value, or absent, leaves them out |

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `from`, `to`, `today` | string | |
| `scope` | `"team"` or `"all"` | |
| `days[]` | object | `day`, `holiday` (name or null), `first` and `second`: `{ agents, agentLimit, tls, tlLimit }`. The counts are **always for the whole CX team** (everyone active, waiting requests included), not just the viewer's scope. A limit is null when none is set |
| `people[]` | object | In-scope people (a TL sees their reports **and themselves**): `userId`, `name`, `role`, `tlUserId`, `tlName`, `pattern` (id at `from`), `skills`, and `cells` only when `cells=1`: `{ "<day>": [firstHalf, secondHalf] }` with states `off`, `hol`, `leave`, `taken`, `pend`, `lop`, `work`, `none` |
| `offs` | `{ "<day>": [...] }` | In-scope people off that day: `userId`, `name`, `role`, `tlName`, `half` (`full`, `first`, `second`), `status` (request status; the highest rank wins when a person has several), `lop` |
| `weekoffs` | `{ "<day>": number[] }` | User ids of in-scope people on a week-off |
| `hidden` | `{ "<day>": number }` | How many people **outside** the viewer's scope are off that day |
| `teams` | `{ userId, name }[]` | Every active TL (not scoped) |
| `skills` | string[] | The channel list |

```json
{
  "from": "2026-12-21", "to": "2026-12-22", "today": "2026-12-17", "scope": "team",
  "days": [
    { "day": "2026-12-21", "holiday": null,
      "first":  { "agents": 2, "agentLimit": 3, "tls": 0, "tlLimit": 1 },
      "second": { "agents": 2, "agentLimit": 3, "tls": 0, "tlLimit": 1 } },
    { "day": "2026-12-22", "holiday": null,
      "first":  { "agents": 3, "agentLimit": 3, "tls": 0, "tlLimit": 1 },
      "second": { "agents": 3, "agentLimit": 3, "tls": 0, "tlLimit": 1 } }
  ],
  "people": [
    { "userId": 101, "name": "Asha Example", "role": "agent", "tlUserId": 12, "tlName": "Meera Sample", "pattern": 2, "skills": ["Chats", "Emails"],
      "cells": { "2026-12-21": ["work", "work"], "2026-12-22": ["leave", "leave"] } },
    { "userId": 102, "name": "Ravi Sample", "role": "agent", "tlUserId": 12, "tlName": "Meera Sample", "pattern": 4, "skills": ["Calls"],
      "cells": { "2026-12-21": ["off", "off"], "2026-12-22": ["work", "work"] } }
  ],
  "offs": {
    "2026-12-22": [{ "userId": 101, "name": "Asha Example", "role": "agent", "tlName": "Meera Sample", "half": "full", "status": "Approved", "lop": false }]
  },
  "weekoffs": { "2026-12-21": [102] },
  "hidden": { "2026-12-22": 1 },
  "teams": [{ "userId": 12, "name": "Meera Sample" }],
  "skills": ["Chats", "Calls", "Emails", "ORM"]
}
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `from` or `to` missing or not a real date, or `to` is before `from` | `Pick a start and an end date.` |
| 400 | The range is longer than 45 days | `Pick up to 45 days.` |
| 403 | Role is neither TL nor Admin | `Forbidden` (G3) |
| 403 | `see_team` or `see_everyone` is off | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** None.

**Idempotency and concurrency.** Safe to repeat. No locks. Same `CURRENT_DATE` caveat for TL assignment as 3.1.

---

## 4. Controls

### 4.1 `GET /api/leave/controls`

**Purpose.** Everything the Controls screen needs: the numeric settings, approval routing, daily limits, the holiday list with credit status, the last credit check, and the change log.

**Who may call it.** Admin, any admin (no rule). Skill: `leave:use:access` or `leave:approve:access`.

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `settings` | `{ [key]: number or null }` | One entry per key in `numbers`. `null` when the setting is missing or not a number |
| `routing` | `{ agent: { before, after } }` | Each `"tl"` or `"admin"`: who decides an agent's request before and after the leave date. Defaults when unset: `before: "tl"`, `after: "admin"` |
| `limits[]` | `{ role, weekday, half, value }` | Daily limits: `role` `agent` or `tl`, `weekday` 0 (Sunday) to 6, `half` `first` or `second`, `value` max people off |
| `holidays[]` | object | `day`, `name`, `rostered` (people who are rostered that day, whether credited or on leave), `credited` (any holiday credit line exists), `creditedOn` (IST date of the earliest credit line, or null) |
| `credit` | `{ note, status }` | The latest `check` run: `note` and `status` (`ok`, `partial`, `failed`), both null when there is none |
| `log[]` | object | Newest first, at most 300: `at`, `who` (`"Name (Admin)"`, or `System`), `what`, `old`, `new`, `reason`. Only actions `control_changed`, `holiday_added`, `holiday_deleted` |
| `numbers[]` | object | The definition of each numeric setting: `key`, `label`, `min`, `max`, `step` (table below) |

| `key` | Label | Min | Max | Step |
|---|---|---|---|---|
| `yearly_leave_count` | Yearly leave count | 1 | 365 | 0.25 |
| `negative_limit` | Negative balance limit | -30 | 0 | 0.25 |
| `notice_band_1_length` | Notice band 1 length | 1 | 60 | 1 |
| `notice_band_1_days` | Notice band 1 notice | 0 | 120 | 1 |
| `notice_band_2_length` | Notice band 2 length | 1 | 60 | 1 |
| `notice_band_2_days` | Notice band 2 notice | 0 | 120 | 1 |
| `notice_band_3_days` | Notice band 3 notice | 0 | 120 | 1 |
| `threshold_1` | Threshold 1 | 1 | 60 | 1 |
| `threshold_2` | Threshold 2 | 1 | 60 | 1 |
| `threshold_3` | Threshold 3 | 1 | 60 | 1 |
| `max_length` | Maximum length | 1 | 90 | 1 |
| `reminder_days` | Reminder days | 1 | 30 | 1 |

```json
{
  "settings": {
    "yearly_leave_count": 24, "negative_limit": -2,
    "notice_band_1_length": 2, "notice_band_1_days": 1, "notice_band_2_length": 5, "notice_band_2_days": 7, "notice_band_3_days": 15,
    "threshold_1": 2, "threshold_2": 4, "threshold_3": 6, "max_length": 10, "reminder_days": 2
  },
  "routing": { "agent": { "before": "tl", "after": "admin" } },
  "limits": [{ "role": "agent", "weekday": 1, "half": "first", "value": 3 }],
  "holidays": [{ "day": "2026-12-12", "name": "Founders Day", "rostered": 41, "credited": true, "creditedOn": "2026-12-13" }],
  "credit": { "note": "Credit check, 9:00 am IST: 17 Dec, 52 of 52 credited. Everyone due a credit got one.", "status": "ok" },
  "log": [
    { "at": "2026-12-10T08:22:41.000Z", "who": "Hema Admin (Admin)", "what": "Negative balance limit", "old": "-1", "new": "-2", "reason": "Winter staffing review" }
  ],
  "numbers": [{ "key": "yearly_leave_count", "label": "Yearly leave count", "min": 1, "max": 365, "step": 0.25 }]
}
```

(`numbers` truncated to one element. The values above are illustrative.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 503 | Leave tables missing | G5 |

**Side effects.** None.

**Idempotency and concurrency.** Safe to repeat. No locks.

### 4.2 `PUT /api/leave/controls`

**Purpose.** Change numeric settings, approval routing and daily limits in one request. All or nothing: everything is validated and written in one transaction.

**Who may call it.** Admin. Rule `controls` (viewing is open to every admin; changing is not).

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `reason` | string | yes | 2.2 |
| `settings` | object `{ [key]: number }` | no | Keys from the table in 4.1. Each value must be a finite JSON number within min and max and a multiple of `step`. A value equal to the current one is skipped |
| `routing` | `{ agent: { before, after } }` | no | `before` and `after` each `"tl"` or `"admin"` |
| `limits` | array of `{ role, weekday, half, value }` | no | `role` `"agent"` or `"tl"`; `weekday` integer 0 to 6; `half` `"first"` or `"second"`; `value` integer 0 to 100. A cell equal to the current one is skipped; a cell with no current value is inserted |
| `base` | object | no | What the screen was showing, for the stale check (below). Without it the save is last-write-wins |

`base` shape: `{ "<settingKey>": number|null, "routing": { "before", "after" }, "limits": { "<role>|<weekday>|<half>": number } }`. It is compared with strict equality, and **only for values this request actually changes** (a value that equals the current one is skipped before the check).

```json
{
  "settings": { "negative_limit": -3, "yearly_leave_count": 26 },
  "routing": { "agent": { "before": "tl", "after": "admin" } },
  "limits": [{ "role": "agent", "weekday": 1, "half": "first", "value": 4 }],
  "base": {
    "negative_limit": -2, "yearly_leave_count": 24,
    "routing": { "before": "tl", "after": "admin" },
    "limits": { "agent|1|first": 3 }
  },
  "reason": "Winter staffing review"
}
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `changed` | number | Count of changed values: one per setting, one per side of the routing that changed (so up to 2), one per limit cell |
| `toppedUp` | number | People whose current-month credit was adjusted because `yearly_leave_count` changed (0 otherwise) |

```json
{ "ok": true, "changed": 3, "toppedUp": 52 }
```

**Errors.** Checks run in this order: reason, then each setting (validate, then stale check), then relations, routing, limits, then "nothing changed".

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not a JSON object | `Invalid request.` (G7) |
| 400 | `reason` missing, blank or too long | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | A key in `settings` is not in the table | `Unknown setting <key, first 40 characters>.` |
| 400 | A value is not a finite number | `<label> must be a number.` |
| 400 | A value is outside min to max | `<label> must be between <min> and <max>.` (for example `Negative balance limit must be between -30 and 0.`) |
| 400 | A value is not a multiple of `step` | `<label> must be in steps of <step>.` |
| 400 | Band 1 length is not below band 2 length | `Notice band 1 must be shorter than band 2.` |
| 400 | Band 1 notice days above band 2 | `Band 2 can’t need less notice than band 1.` |
| 400 | Band 2 notice days above band 3 | `Band 3 can’t need less notice than band 2.` |
| 400 | `threshold_1` above `threshold_2` | `Threshold 1 can’t be above threshold 2.` |
| 400 | `threshold_2` above `threshold_3` | `Threshold 2 can’t be above threshold 3.` |
| 400 | `threshold_3` above `max_length` | `Threshold 3 can’t be above the maximum length.` |
| 400 | `threshold_2` above `max_length` | `Threshold 2 can’t be above the maximum length.` |
| 400 | `routing` present but `agent`, `before` or `after` is missing or not `tl`/`admin` | `Pick who approves before and after the date.` |
| 400 | `limits` present but not an array | `Invalid request.` |
| 400 | A limit cell has a bad role, weekday, half or value | `A daily limit is a whole number from 0 to 100.` |
| 400 | Nothing differs from the current values | `Nothing changed.` |
| 409 | A changed setting, the routing or a limit cell no longer matches `base` | `This changed, please refresh.` |
| 403 | `controls` is off | G4 |

The relation checks run against the merged result (current values plus this request), so changing one value can be refused because of a value that was not in the request.

**Side effects.**

- Upserts `leave_settings` (`updated_by_user_id`, `updated_at`); routing is stored in the `approval_routing` setting as `{"agent":{"before":…,"after":…}}`; limits are upserted in `limits_by_role`.
- If `yearly_leave_count` changed: `topUpMonthly` adds (or takes back) the difference for the **current IST month** for every eligible person who has that month's `monthly:` credit: ledger lines `Monthly credit`, key `monthly-top:YYYY-MM:n`, `created_by_user_id` = the actor. People without that month's credit line (for example part-month joiners with a `join:` key) are not touched.
- One `hrms_audit` row `control_changed` per changed value (`what` is the setting label, the routing side `Approval routing · Agent, before the date` or `… after the date`, or `Agent daily limit · Mon, first half`, with `old` and `new` shown as text and `–` for none).
- No notifications, no `leave_events`.

**Idempotency and concurrency.** Takes advisory lock `727002`, so saves go one at a time and the "current" values read inside the lock are the real ones. Repeating the same request returns `400 Nothing changed.` (the first run already applied it). `base` gives optimistic concurrency per value. Ledger top-up lines are written without `727001` [verify the interaction with a decision running at the same moment].

### 4.3 `GET /api/leave/controls/holidays`

**Purpose.** Preview what adding or deleting a holiday on a date would do, before saving.

**Who may call it.** Admin, any admin (no rule).

**Query.**

| Param | Required | Rule |
|---|---|---|
| `day` | yes | `YYYY-MM-DD`, a real calendar date. The 2026 to 2035 range is **not** enforced here |

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `day` | string | Echo |
| `rostered` | number | People who would count: rostered that day (credit due or on leave) |
| `past` | boolean | `day` is before today (adding it would credit now) |
| `credits` | number | People who would get a credit if it ran now (rostered, not on full leave) |
| `reversed` | number | Credit lines that deleting it would take back (lines that have no reversal yet) |
| `below` | string[] | Names whose balance would end below the negative limit after those reversals |
| `exists` | boolean | `day` is already in the holiday list |

```json
{ "day": "2026-12-25", "rostered": 41, "past": false, "credits": 37, "reversed": 0, "below": [], "exists": false }
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `day` missing, not `YYYY-MM-DD`, or a date that rolls over (for example `2026-02-30`) | `Pick a date.` |
| 500 | `day` matches the pattern but is not a date at all (for example `2026-13-45`): the route's date check calls `toISOString()` on an invalid date and throws | `Something went wrong loading the roster.` (G6) [verify against a running server] |

No readiness check (G5 only through `42P01`).

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat; the numbers are a point-in-time estimate.

### 4.4 `POST /api/leave/controls/holidays`

**Purpose.** Add a public holiday. If its date has already passed, everyone rostered that day is credited now.

**Who may call it.** Admin. Rule `controls`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `reason` | string | yes | 2.2 |
| `name` | string | yes | Trimmed with inner whitespace collapsed; not empty; at most 120 characters |
| `day` | string | yes | Real `YYYY-MM-DD` date from `2026-01-01` to `2035-12-31` |

Unparseable JSON is treated as `{}` (so it fails on `reason`). Validation order: `reason`, `name`, `day` format, `day` range.

```json
{ "day": "2026-12-12", "name": "Founders Day", "reason": "Company holiday announced by HR" }
```

**Success response (200).**

```json
{ "ok": true, "credited": 37 }
```

`credited` is the number of people credited now: 0 when `day` is today or in the future (the nightly job credits it on the next day).

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `reason` missing, blank or too long | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | `name` empty | `A name is required.` |
| 400 | `name` longer than 120 characters | `Keep the name under 120 characters.` |
| 400 | `day` not a real date string | `Pick a date.` |
| 400 | `day` outside 2026-01-01 to 2035-12-31 | `Pick a date between 2026 and 2035.` |
| 409 | `day` is already a holiday | `<Day, D Mon YYYY> is already a holiday.` (for example `Fri, 25 Dec 2026 is already a holiday.`) |
| 403 | `controls` is off | G4 |

A JSON body that is literally `null` is not guarded and ends as G6 [verify].

**Side effects.**

- Inserts the `holidays` row (`created_by_user_id`).
- Past date only: `runHoliday` writes `Holiday credit` ledger lines (key `holiday:<day>`; 1 day, or less when part of the day is leave, nothing for week-offs and full-day leave) and one `credit_runs` row (`kind: holiday`, `triggered_by: change`, `triggered_by_user_id` = actor). LOP is **not** converted at this point; the 12:05 am conversion job does it.
- `hrms_audit` row `holiday_added` (`new` reads `Added Sat, 12 Dec 2026 · Founders Day. 37 holiday credits added`).
- No notifications.

**Idempotency and concurrency.** One transaction. The insert is `ON CONFLICT (day) DO NOTHING`, so a second add of the same date is a 409 and cannot double-credit; credit lines are unique per person per `holiday:<day>`. No advisory lock.

### 4.5 `DELETE /api/leave/controls/holidays`

**Purpose.** Delete a holiday. Credits that already ran are taken back, even if that drops a balance below the negative limit.

**Who may call it.** Admin. Rule `controls`.

**Request body** (JSON body on a DELETE; some proxies and clients drop DELETE bodies [verify]).

| Field | Type | Required | Rules |
|---|---|---|---|
| `reason` | string | yes | 2.2 |
| `day` | string | yes | Real `YYYY-MM-DD` date. No 2026 to 2035 check on delete |

```json
{ "day": "2026-12-12", "reason": "Holiday moved to the 14th" }
```

**Success response (200).**

```json
{ "ok": true, "reversed": 37, "below": ["Ravi Sample"] }
```

`reversed` is the number of credit lines taken back; `below` lists names whose balance ended below the negative limit (the reversal is applied anyway).

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `reason` missing, blank or too long | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | `day` not a real date string | `Pick a date.` |
| 404 | `day` is not in the holiday list | `That holiday isn’t in the list.` |
| 403 | `controls` is off | G4 |

**Side effects.** `Holiday deleted, credit reversed` ledger lines (key `holiday-rev:<day>`, `created_by_user_id` = actor) for every person who has the credit and no reversal; the `holidays` row is deleted; `hrms_audit` row `holiday_deleted` (`new` reads `Deleted. 37 holiday credits reversed`). No `credit_runs` row, no notifications.

**Idempotency and concurrency.** The holiday row is locked `FOR UPDATE`, so a concurrent second delete waits and then gets `404`. Reversal lines are unique per person per `holiday-rev:<day>`. Note: deleting and re-adding a past date does not re-credit anyone, because the original `holiday:<day>` lines still exist (`ON CONFLICT DO NOTHING`) while the reversal lines stay [verify].

---

## 5. Adjustments, cash-outs and Paid in FnF

### 5.1 `GET /api/leave/adjustments`

**Purpose.** Everyone with their balance (active and stopped logins), plus the 200 most recent hand-made entries.

**Who may call it.** Admin. Rule: `adjust` **or** `cash_out` (either one on is enough).

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `me` | number | Caller's user id (the form refuses entries for yourself) |
| `can` | `{ adjust, cashOut }` | Current Permissions cells for `admin`, so the page can hide the unavailable kinds |
| `today` | string | IST date |
| `payrollMonth` | string | Payroll month an entry made now lands in |
| `payrollRange` | string | `25 Nov – 24 Dec 2026` style |
| `negativeLimit` | number | From `leave_settings.negative_limit`, `-2` if unset |
| `people[]` | object | Users on a non-PCG account with role `agent`, `tl` or `quality` and status `active` or `disabled` (invited people are not listed): `userId`, `name`, `role`, `status`, `tlName` (latest reporting line, or null), `balance`, `held`, `available` |
| `recent[]` | object | Newest first, at most 200 ledger lines of type Adjustment, Cash-out or Paid in FnF: `id`, `at`, `type`, `person`, `amount` (signed), `payrollMonth` (or null), `by` (or `System`), `reason` |

```json
{
  "me": 3,
  "can": { "adjust": true, "cashOut": true },
  "today": "2026-12-17",
  "payrollMonth": "2026-12",
  "payrollRange": "25 Nov – 24 Dec 2026",
  "negativeLimit": -2,
  "people": [{ "userId": 101, "name": "Asha Example", "role": "agent", "status": "active", "tlName": "Meera Sample", "balance": 4.5, "held": 1, "available": 3.5 }],
  "recent": [{ "id": 9021, "at": "2026-12-16T11:05:44.000Z", "type": "Cash-out", "person": "Asha Example", "amount": -2, "payrollMonth": "2026-12", "by": "Hema Admin", "reason": "Encashment approved by HR" }]
}
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Both `adjust` and `cash_out` are off for admins | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat. No locks.

### 5.2 `POST /api/leave/adjustments`

**Purpose.** Record one balance change as a single ledger line. Nothing is ever edited or deleted. Never for yourself.

**Who may call it.** Admin. First `adminActor('adjust', 'cash_out')` (either on), then `requireRule('admin', …)` on the kind: `adjust` for `adjustment`; `cash_out` for `cash-out`, `fnf` and for any other or missing `kind` (so a bad `kind` with `cash_out` off is G4, not the 400 below).

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `kind` | string | yes | `adjustment`, `cash-out` or `fnf` |
| `userId` | number | yes | Safe positive integer (a JSON number, not a string). Not the caller |
| `amount` | number | yes, except `fnf` | Quarter days. `adjustment`: any non-zero multiple of 0.25 from −365 to 365 (negative allowed). `cash-out`: positive, at most 365, at most the person's available days. `fnf`: ignored, the whole balance is paid out |
| `reason` | string | yes | 2.2 |
| `requestId` | string | no | `^[A-Za-z0-9-]{8,64}$`. Makes the request idempotent per person (below). A value that does not match is **silently ignored** |

```json
{ "kind": "cash-out", "userId": 101, "amount": 2, "reason": "Encashment approved by HR", "requestId": "3f6c1a52-9b0e-4c7e-8a64-0d2f5e9a1b77" }
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `amount` | number | The signed ledger amount: as entered for `adjustment`, negative for `cash-out`, `−balance` for `fnf` |
| `balanceAfter` | number | |
| `payrollMonth` | string | Payroll month of today |
| `payrollRange` | string | For that month |
| `duplicate` | boolean | `true` when the `requestId` was already used for this person (nothing new was written) |
| `name` | string | The person's name |

```json
{ "ok": true, "amount": -2, "balanceAfter": 2.5, "payrollMonth": "2026-12", "payrollRange": "25 Nov – 24 Dec 2026", "duplicate": false, "name": "Asha Example" }
```

**Errors.** Order of checks: kind, userId, self, reason, then (inside the lock) the person, status, then the amount.

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not a JSON object | `Invalid request.` (G7) |
| 400 | `kind` not one of the three | `Pick adjustment, cash-out or Paid in FnF.` |
| 400 | `userId` not a safe positive integer number | `Pick a person.` |
| 403 | `userId` is the caller | `Nobody can change their own balance.` |
| 400 | `reason` missing, blank or too long | `A reason is required.` / `Keep the reason under 500 characters.` |
| 404 | No such user, a PCG account, or a role other than agent, tl, quality | `Person not found.` |
| 409 | `adjustment` or `cash-out` and the person is not `active` | `<name> has left, so their balance can’t be changed here. Use Paid in FnF.` (also shown for an `invited` person) |
| 409 | `fnf` and the person is not `disabled` | `Paid in FnF is for people whose login has stopped.` |
| 409 | `fnf` and the person has days held by waiting requests | `<name> has <held> days held for waiting requests. Cancel or decide them first.` |
| 409 | `fnf` and the balance is negative | `<name>’s balance is <balance>. A negative balance at exit is left as it is and recovered in FnF. There’s nothing to record here.` |
| 409 | `fnf` and the balance is zero | `<name> has no balance to pay out.` |
| 400 | `amount` not a finite number | `Enter an amount in quarter days.` |
| 400 | `amount` not a multiple of 0.25 | `Amounts are in quarter days: 0.25, 0.5, 0.75…` |
| 400 | `amount` is 0 | `The amount can’t be zero.` |
| 400 | `abs(amount)` above 365 | `The amount can’t be more than 365 days.` |
| 400 | `cash-out` with a negative amount | `A cash-out is a positive number of days.` |
| 400 | `cash-out` above the available days | `Only <available> is available to cash out.` |
| 403 | The rule for the kind is off | G4 |

`available` is balance minus days held by In process, Pending for approval and Auto-rejected requests. The `fnf` "held" message prints the held amount with `fmtQ` and the word `days` as written, even for 1.

**Side effects.**

- One `leave_ledger` line: `entry_type` `Adjustment`, `Cash-out` or `Paid in FnF`; `description` `"<Type> by <actor name>: <reason>"` (for FnF `Paid in FnF by <name>: remaining balance paid at exit. <reason>`); `reason`; `payroll_month` of today's payroll month; `created_by_user_id`; `credit_key` `entry:<requestId>` when a valid `requestId` was sent.
- One `hrms_audit` row: `adjustment`, `cash_out` or `fnf_payout`, `target_user_id` = the person.
- After the transaction commits, for a **positive** `amount` and `duplicate: false`: `convertLop([userId], { by: 'change', userId })` turns LOP into leave where the new balance allows (ledger `LOP converted to leave`, `leave_days` changes, `leave_events` `lop_converted`, possibly `in_process`, plus a `credit_runs` row of kind `conversion`). This runs **outside** the transaction. Its result is not in the response.
- No notification to the person.

**Idempotency and concurrency.** Advisory lock `727001` plus a row lock on the person. With a valid `requestId`, the insert is `ON CONFLICT (user_id, credit_key) DO NOTHING`; a conflict returns `200` with `duplicate: true`, `amount` as computed for **this** request and `balanceAfter` equal to the **current** balance. The checks above run before that insert, so repeating a `cash-out` or `fnf` that already succeeded can fail validation instead of returning `duplicate: true` (the balance has already dropped) [verify with a test]. Without a valid `requestId` nothing de-duplicates.

---

## 6. Payroll report

### 6.1 `GET /api/leave/payroll`

**Purpose.** The payroll months (current plus up to 11 earlier, never before the first month with any ledger line or leave) and one month in detail.

**Who may call it.** Admin. Rule `payroll`.

**Query.**

| Param | Required | Rule |
|---|---|---|
| `month` | no | `YYYY-MM` with month 01 to 12. Defaults to the current payroll month. An empty value (`?month=`) is rejected |

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `today` | string | IST date |
| `now` | string | ISO instant |
| `current` | string | Current payroll month key |
| `months[]` | object | Newest first: `key`, `label` (`Nov 2026`), `range` (`Sun, 25 Oct 2026 – Tue, 24 Nov 2026`), `state` (`open` or `locked`), `lockedAt` (ISO instant of 11:59 pm IST on the 24th), `lockedAtText`, `pulled` (a pull **after the lock** exists), `missed` (locked and no pull after the lock) |
| `detail` | object | The month's item fields plus `pulls[]` (`at`, `atText`, `afterLock`, `by`; newest first), `total` (people on the file), `sample` (the first 10 rows), `reversals` (count of reversal items), `sampleLimit` (10). A locked month is read from its frozen copy |

`sample[]` row (`PayRow`): `userId`, `name`, `email`, `role` (for example `Agent L1`), `lop`, `leaves`, `extra`, `holiday`, `cashOuts`, `fnf`, `adjustments` (numbers), `teamLast`, `orgLast` (dates, only when a last day falls in the month), `paidNotRostered`, `daysWorked` (number or null when no roster type is known).

`GET /api/leave/payroll?month=2026-11`

```json
{
  "today": "2026-12-17",
  "now": "2026-12-17T10:42:11.000Z",
  "current": "2026-12",
  "months": [
    { "key": "2026-12", "label": "Dec 2026", "range": "Wed, 25 Nov 2026 – Thu, 24 Dec 2026", "state": "open", "lockedAt": "2026-12-24T18:29:00.000Z", "lockedAtText": "Thu, 24 Dec 2026 · 11:59 pm IST", "pulled": false, "missed": false },
    { "key": "2026-11", "label": "Nov 2026", "range": "Sun, 25 Oct 2026 – Tue, 24 Nov 2026", "state": "locked", "lockedAt": "2026-11-24T18:29:00.000Z", "lockedAtText": "Tue, 24 Nov 2026 · 11:59 pm IST", "pulled": true, "missed": false }
  ],
  "detail": {
    "key": "2026-11", "label": "Nov 2026", "range": "Sun, 25 Oct 2026 – Tue, 24 Nov 2026", "state": "locked",
    "lockedAt": "2026-11-24T18:29:00.000Z", "lockedAtText": "Tue, 24 Nov 2026 · 11:59 pm IST", "pulled": true, "missed": false,
    "pulls": [{ "at": "2026-11-25T04:10:00.000Z", "atText": "Wed, 25 Nov 2026 · 9:40 am IST", "afterLock": true, "by": "Hema Admin" }],
    "total": 52,
    "sample": [{ "userId": 101, "name": "Asha Example", "email": "asha.example@wintwealth.com", "role": "Agent L1", "lop": 0, "leaves": 1.5, "extra": 0, "holiday": 1, "cashOuts": 0, "fnf": 0, "adjustments": 0, "teamLast": null, "orgLast": null, "paidNotRostered": 0, "daysWorked": 15.5 }],
    "reversals": 0,
    "sampleLimit": 10
  }
}
```

(`sample` truncated to one row.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `month` present and not `YYYY-MM` with a valid month | `Pick a payroll month.` |
| 404 | `month` is well-formed but not in the list (in the future, older than 11 months back, or before the first month with data) | `That payroll month isn’t in the list.` |
| 403 | `payroll` is off | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** Although it is a GET, it calls `freezeDue`: any month that has locked and is not yet frozen is built and stored in `payroll_months` (rows and reversal items as they stand), the first time anyone looks if the nightly job missed it. The route builds the list twice (once itself, once inside the detail), so `freezeDue` runs twice per request (the second run finds nothing to do).

**Idempotency and concurrency.** Repeatable. The freeze takes advisory lock `727003` and re-checks inside it, and `payroll_months` is `ON CONFLICT (month) DO NOTHING`, so concurrent looks freeze a month once. An open month is computed live and can change between calls; a locked month never changes.

### 6.2 `POST /api/leave/payroll`

**Purpose.** Pull the payroll report for a month as an Excel file. A locked month comes from its frozen copy and never changes; an open month is "the month so far". Every pull is recorded.

**Who may call it.** Admin. Rule `payroll`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `month` | string | yes | `YYYY-MM`, month 01 to 12, and in the list from 6.1 |

```json
{ "month": "2026-11" }
```

**Success response (200).** Not JSON: the body is the `.xlsx` bytes.

| Header | Value |
|---|---|
| `Content-Type` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` |
| `Content-Disposition` | `attachment; filename="CX-payroll-Nov-2026.xlsx"` |
| `Cache-Control` | `no-store` |
| `X-Pulled-At` | ISO instant of the pull (the `payroll_pulls.pulled_at`) |
| `X-File-Name` | `CX-payroll-Nov-2026.xlsx` |
| `X-People` | Number of rows on the first sheet |
| `X-Reversals` | Number of reversal items |
| `X-After-Lock` | `true` or `false`: whether the month was locked when pulled |
| `Access-Control-Expose-Headers` | `Content-Disposition, X-Pulled-At, X-File-Name, X-People, X-Reversals, X-After-Lock` |

The workbook has three sheets:

1. `Payroll <Mon YYYY>` (for example `Payroll Nov 2026`), columns: `Person`, `Email`, `Role`, `LOP days`, `Leaves taken`, `Extra days`, `Holiday credits`, `Cash-outs`, `Paid in FnF`, `Balance adjustments`, `Team last day`, `Org last day`, `Paid, not rostered (days)`, `Days worked`. Last days are written like `Tue, 24 Nov 2026`; `Days worked` is blank when unknown.
2. `Reversal items`, columns: `Earlier month`, `Person`, `Item`, `Was`, `Now`, `Change`: changes to earlier frozen months that no file has carried yet.
3. `About this file`: two-column notes: `Payroll month`, `Period`, `Status` (open: `Open: the month so far, up to <date>. Send the file pulled after the lock.`; locked: `Locked on <lock time>. This file never changes.`), `Pulled`, `Pulled by`, `People`, `Reversal items`, `Days worked`, `Paid, not rostered`.

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not an object, `month` missing, not a string, or not `YYYY-MM` | `Pick a payroll month.` |
| 404 | `month` is well-formed but not in the list | `That payroll month isn’t in the list.` |
| 403 | `payroll` is off | G4 |

No readiness check (G5 only through `42P01`).

**Side effects.**

- Inserts a `payroll_pulls` row (`month`, `pulled_by_user_id`, `after_lock`, `people`, `reversals`). A pull with `after_lock` true is what flips `pulled` and clears `missed` in 6.1.
- Inserts `hrms_audit` `payroll_pulled` (`month`, `afterLock`, `people`, `reversals`).
- Also freezes any due month (as in 6.1).
- These are separate statements, not one transaction.

**Idempotency and concurrency.** **Not idempotent**: every call records a new pull, so a retry shows twice under `pulls`. The file content for a locked month is identical every time.

---

## 7. People management

Admins only, never on their own record. A target must be on a non-PCG account and not a super admin. Every change is one transaction.

### 7.1 `GET /api/leave/people`

**Purpose.** Everyone on the CX side with role, level, TL, joining date, last days and login status, plus what the dialogs need.

**Who may call it.** Admin. Rule: `role_change` **or** `people_manage`.

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `me` | number | Caller's user id |
| `mailer` | boolean | Whether outgoing email is configured (`EMAIL_USER` and `EMAIL_APP_PASSWORD` present) |
| `can` | `{ roleChange, peopleManage }` | The two Permissions cells for `admin` |
| `today` | string | IST date |
| `monthly` | number or null | The monthly credit (`yearly_leave_count ÷ 12`, in quarter days); null when the yearly count is not set |
| `people[]` | object | Sorted active/invited first, stopped logins last, then by name: `userId`, `name`, `email`, `role`, `level` (agents only, else null), `status` (`invited`, `active` or `disabled`), `left` (stopped and the team last day has passed), `joined`, `tlId`, `tlName` (the TL on today's date), `lastTeam`, `lastOrg`, `scheduled` (null, or `{ id, to, on, reason }` for the one pending role change), `waiting` (the person's requests waiting with their TL), `reports` (active or invited agents whose TL is this person), `balance`, `isMe` |
| `tls[]` | `{ id, name }` | Active TLs |
| `patterns[]` | `{ id, label, off }` | Roster patterns; `off` is the off weekdays (0 = Sunday) |
| `roles` | string[] | `["agent","tl","quality","admin"]` |
| `maxAhead` | number | `90`: how far ahead a joining date may be set |

```json
{
  "me": 3, "mailer": true,
  "can": { "roleChange": true, "peopleManage": true },
  "today": "2026-12-17", "monthly": 2,
  "people": [{
    "userId": 101, "name": "Asha Example", "email": "asha.example@wintwealth.com", "role": "agent", "level": "L1",
    "status": "active", "left": false, "joined": "2026-11-03", "tlId": 12, "tlName": "Meera Sample",
    "lastTeam": null, "lastOrg": null,
    "scheduled": { "id": 7, "to": "tl", "on": "2027-01-01", "reason": "Promotion cycle" },
    "waiting": 0, "reports": 0, "balance": 3.5, "isMe": false
  }],
  "tls": [{ "id": 12, "name": "Meera Sample" }],
  "patterns": [{ "id": 1, "label": "Saturday and Sunday off", "off": [6, 0] }],
  "roles": ["agent", "tl", "quality", "admin"],
  "maxAhead": 90
}
```

(`people`, `tls` and `patterns` truncated to one element.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Both `role_change` and `people_manage` are off | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** Although it is a GET, it first runs `applyDue`, which writes:

- For every active or invited person with a `last_day_team` before today: `users.status = 'disabled'`, `agents.status = 'inactive'`, `identity_audit` `status_change`, `hrms_audit` `person_exited` (actor null), and a notification to every other active admin (`<name>’s login has stopped: their last day in the team was <date>. They now show under Paid in FnF.`).
- For every pending role change whose date has come: the role is applied (`role_changed`, `scheduled: true`, actor null). A pending change is cancelled if the person is `disabled`, marked applied if they already hold the role, and skipped (retried daily, silently) while a TL still has reports. Requests waiting with the TL move to an admin (see 7.4).

**Idempotency and concurrency.** Repeatable; each person is handled in its own transaction under lock `727001`, re-checked inside the lock.

### 7.2 `POST /api/leave/people`

**Purpose.** Add a person (or rehire someone who has left): the record, TL and roster pattern, first credit, then the invite email.

**Who may call it.** Admin. Rule `people_manage`. (An `admin` role can be created with this rule alone; `role_change` is not required.)

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | NFC-normalised, whitespace collapsed and trimmed. Max 100 characters |
| `email` | string | yes | Trimmed and lower-cased. Exactly one `@`, a non-empty local part and the domain `wintwealth.com` |
| `role` | string | yes | `agent`, `tl`, `quality` or `admin` |
| `level` | string | no | `L1`, `L2` or `L3`, agents only. Missing or invalid becomes `L1` (no error); stored as null for other roles |
| `tlId` | number | agents only | A number (not a string): an active TL, non-PCG, not a super admin. Ignored for other roles |
| `patternId` | number | agent, tl, quality | A number: an existing roster pattern id. Not used for `admin` |
| `joinedOn` | string | yes | Real `YYYY-MM-DD`, from the 1st of the current month to today plus 90 days |
| `reason` | string | yes | 2.2 |

```json
{
  "name": "Ravi Sample", "email": "ravi.sample@wintwealth.com", "role": "agent", "level": "L1",
  "tlId": 12, "patternId": 1, "joinedOn": "2026-12-17", "reason": "New joiner, batch 14"
}
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `userId`, `name`, `email`, `role` | | The saved record (name and email normalised) |
| `rehire` | boolean | An earlier record with this email was reused |
| `joinedOn` | string | |
| `credit` | `{ amount, key }` or null | The first credit written now. Null when the joining date is in the future, or for `admin` |
| `creditAt` | string or null | The joining date, when the credit will be given by the nightly job (future joiner of a leave role) |
| `emailed` | boolean | The invite email was sent. `false` when email is not configured, token creation failed, or sending failed (the person stays invited; use 7.9) |

```json
{
  "ok": true, "userId": 140, "name": "Ravi Sample", "email": "ravi.sample@wintwealth.com", "role": "agent",
  "rehire": false, "joinedOn": "2026-12-17",
  "credit": { "amount": 1, "key": "join:2026-12" }, "creditAt": null, "emailed": true
}
```

(With a yearly count of 24 the monthly credit is 2; joining on the 17th of a 31-day month gives `2 × 15 ÷ 31 = 0.97`, rounded up to 1. Joining on the 1st gives the full monthly credit under key `monthly:YYYY-MM`.)

**Errors.** Order of checks: name, email, role, `joinedOn`, reason, pattern, TL, yearly count, then (inside the lock) the existing record.

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not a JSON object | `Invalid request.` (G7) |
| 400 | `name` empty after normalising | `Enter the full name.` |
| 400 | `name` over 100 characters | `That name is too long.` |
| 400 | `email` empty or not a single-`@` address on `wintwealth.com` | `Enter a work email that ends in @wintwealth.com.` |
| 400 | `role` not one of the four | `Pick a role.` |
| 400 | `joinedOn` not a real date string | `Pick the joining date.` |
| 400 | `joinedOn` before the 1st of this month | `The joining date can’t be before the 1st of this month.` |
| 400 | `joinedOn` more than 90 days ahead | `The joining date can’t be more than 90 days away.` |
| 400 | `reason` missing, blank or too long | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | Leave role and `patternId` not an integer or not an existing pattern | `Pick a roster pattern.` |
| 400 | Agent and `tlId` not a number, or not an active TL | `Pick the TL this person reports to.` |
| 409 | Leave role and `yearly_leave_count` is not set | `Set the yearly leave count in Controls first, so the first credit can be worked out.` |
| 409 | Another person already has this name (case-insensitive; the record being rehired is excluded) | `Someone named <name> already exists. Add a middle name or initial so the two can be told apart.` |
| 409 | The email belongs to a PCG or super-admin account | `That email already belongs to another account.` |
| 409 | The email belongs to a record that is not `disabled` | `<name> already has an active record with this email.` |
| 409 | The record is `disabled` but has not left (no team last day in the past) | `<name> has a record with this email and their login is stopped. Turn their login on from the list instead.` |
| 409 | A rehire whose old balance is positive | `<name> still has <balance> day[s] in their old balance. Record it as Paid in FnF first, then add them again.` |
| 403 | `people_manage` is off | G4 |

**Side effects.**

- New person: a `users` row (`status: invited`, `platform_domain: cx`, `joined_on`, `created_by` = actor email). **Rehire** (a record that has left and has a zero or negative balance): the same `user_id` is reused, name, role, level and joining date are replaced, `password_hash`, `last_day_team` and `last_day_org` are cleared, status becomes `invited`, any pending role change is cancelled and the `agents` row is reactivated. A negative old balance is cleared with an `Adjustment` ledger line (key `rehire:<joinedOn>`).
- Agents: a `reporting_lines` row (effective from the joining date, or today if the joining date is in the future). Leave roles: a `roster_assignments` row effective from `joinedOn`.
- Leave roles with `joinedOn` on or before today: the first `Monthly credit` ledger line now (`credit`). Future joiners are credited by the daily job on their date (11.1 `joiners`).
- `identity_audit` `invite`; `hrms_audit` `person_added`.
- **After** the transaction commits: if email is configured, a signup token is created (older unused tokens for the person are expired; a token lives 15 days) and the invite email is sent. A failure here is logged and reported only as `emailed: false`; the person stays saved.
- No notifications.

**Idempotency and concurrency.** Lock `727001`, then the record with that email is read `FOR UPDATE`. **Not idempotent**: a repeat finds the invited record and returns `409 … already has an active record with this email.` Two simultaneous adds of the same email are serialised the same way.

### 7.3 `GET /api/leave/people/{id}`

**Purpose.** Preview which leave a team last day would cancel, and how many people still report to this person.

**Who may call it.** Admin. Rule `people_manage`.

**Path.** `id`: parsed with `Number()` and must be a safe positive integer.

**Query.**

| Param | Required | Rule |
|---|---|---|
| `team` | yes | The last day in the team. Validated like `last-days` (7.7) with the org date set equal to it |

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `cancel[]` | object | Requests that would be cancelled: `leaveId`, `start`, `end`, `status` (those In process, Pending for approval, Approved or Auto-approved whose end date is after `team`) |
| `reports` | number | Active or invited agents whose TL today is this person |

```json
{ "cancel": [{ "leaveId": "LV-10452", "start": "2026-12-22", "end": "2026-12-23", "status": "Approved" }], "reports": 0 }
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 404 | `id` is not a valid id, or equals the caller | `Person not found.` |
| 400 | `team` missing or not a real date | `Pick the last day in the team.` |
| 400 | `team` is before today | `A last day can’t be in the past.` |
| 400 | `team` more than two years ahead | `That last day is too far away.` |
| 403 | `people_manage` is off | G4 |

An unknown but well-formed `id` is not looked up: the answer is `200` with `{ "cancel": [], "reports": 0 }`.

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat. No locks.

### 7.4 `PATCH /api/leave/people/{id}` with `action: "role"`

Common to all PATCH actions (7.4 to 7.9): the body must be a JSON object; the gate is `adminActor('role_change', 'people_manage')`; then the action's own rule is required (`role`, `cancel-role` and `tl` need `role_change`; everything else, including an unknown action, needs `people_manage`); then `id` is read (a safe positive integer, via `Number()`); then the action runs. Common errors:

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not a JSON object | `Invalid request.` (G7) |
| 403 | The action's rule is off | G4 |
| 404 | `id` not a valid id | `Person not found.` |
| 400 | `action` is not one of the six | `Unknown action.` |
| 403 | `id` is the caller | `Nobody can edit their own record.` |
| 404 | No such user, a PCG account, or a super admin | `Person not found.` |

**Purpose.** Change a person's role now, or on a date. Today or a past date applies at once (a past date is for the record only; nothing before today is recalculated). A future date is scheduled and can be edited or cancelled.

**Who may call it.** Admin. Rule `role_change`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `action` | `"role"` | yes | |
| `to` | string | yes | `agent`, `tl`, `quality` or `admin` |
| `on` | string | yes | Real date from `2020-01-01` to today plus 365 days |
| `reason` | string | yes | 2.2 |

```json
{ "action": "role", "to": "tl", "on": "2027-01-01", "reason": "Promotion cycle" }
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `applied` | boolean | `true` when `on` is today or earlier and the role changed now |
| `on`, `to`, `name` | | Echo |

```json
{ "ok": true, "applied": false, "on": "2027-01-01", "to": "tl", "name": "Asha Example" }
```

**Errors** (in addition to the common ones). Order: `to`, `on`, reason, then the person.

| Status | Trigger | Message |
|---|---|---|
| 400 | `to` not one of the four roles | `Pick the new role.` |
| 400 | `on` not a real date | `Pick the promotion date.` |
| 400 | `on` after today plus 365 days | `That date is too far away.` |
| 400 | `on` before 2020-01-01 | `That date is too far in the past.` |
| 400 | reason | `A reason is required.` / `Keep the reason under 500 characters.` |
| 409 | The person is `disabled` | `<name> has left or their login is stopped, so their role can’t be changed.` |
| 409 | `to` equals the current role | `<name> is already <Role label>.` (labels `Agent`, `TL`, `Quality`, `Admin`) |
| 409 | The person is a TL with reports | `<n> person reports to <name>. Change their TL first.` or `<n> people report to <name>. Change their TL first.` |

**Side effects.**

- Immediate (`on` today or earlier): a `role_changes` row with `applied_at` set; `users.role` updated; any pending scheduled change is cancelled (without its own audit row); `identity_audit` `role_change`; `hrms_audit` `role_changed`. If the new role is not `agent`, the person's requests waiting with their TL move to an admin: `leave_requests.with_level = 'admin'`, a `leave_events` row `moved_up` (`Now with an admin: <name> is now <Role>.`), and a notification to every other active admin (`<name>’s request <leaveId> is now with you: their role changed to <Role>.`).
- Future: a new pending `role_changes` row (`hrms_audit` `role_change_scheduled`), or an existing pending row is edited in place (`role_change_edited`). The role changes when the daily job or the People list runs `applyDue` on or after that date. No notification.

**Idempotency and concurrency.** Lock `727001`, row lock on the person. One pending change per person (unique index). Repeating a scheduled change succeeds and is logged as `role_change_edited`; repeating an immediate one returns the "is already" 409.

### 7.5 `PATCH /api/leave/people/{id}` with `action: "cancel-role"`

**Purpose.** Cancel the person's scheduled (not yet started) role change.

**Who may call it.** Admin. Rule `role_change`.

**Request body.** `{ "action": "cancel-role" }`. No `reason` is read.

**Success response (200).**

```json
{ "ok": true, "name": "Asha Example" }
```

**Errors.** Common errors from 7.4 plus:

| Status | Trigger | Message |
|---|---|---|
| 409 | No pending role change | `There is no scheduled role change to cancel.` |

**Side effects.** `role_changes.cancelled_at` set; `hrms_audit` `role_change_cancelled` (`to`, `on`). No notification.

**Idempotency and concurrency.** Row lock on the person only (no `727001`). A second cancel returns the 409.

### 7.6 `PATCH /api/leave/people/{id}` with `action: "tl"`

**Purpose.** Move an agent to a different TL, effective today.

**Who may call it.** Admin. Rule `role_change`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `action` | `"tl"` | yes | |
| `tlId` | number | yes | A number (not a string): an active TL, non-PCG, not a super admin |
| `reason` | string | yes | 2.2 (checked first, before the person is looked up) |

```json
{ "action": "tl", "tlId": 12, "reason": "Team rebalancing" }
```

**Success response (200).**

```json
{ "ok": true, "name": "Asha Example", "tlName": "Meera Sample", "moved": 1 }
```

`moved` is the number of the person's requests that were waiting with their TL (they follow the new TL automatically).

**Errors.** Common errors from 7.4 plus:

| Status | Trigger | Message |
|---|---|---|
| 400 | reason | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | The person is not an agent | `Only agents report to a TL.` |
| 409 | The person is `disabled` | `<name> has left or their login is stopped.` |
| 400 | `tlId` not a number, or not an active TL | `Pick a TL.` |
| 409 | Already reporting to that TL today | `<name> already reports to <TL name>.` |

**Side effects.** A `reporting_lines` row dated today (upsert on `(user_id, effective_from)`); a `leave_events` row per waiting request, event `moved_up` (`Now with <TL name>: <name>’s TL changed.`, with the reason; the audit log labels it "Moved up"); a notification to the **new** TL only (`<name> now reports to you.` plus a count of waiting requests); `hrms_audit` `roster_team_lead_changed` (`from`, `to`, `reason`). The old TL is not notified.

**Idempotency and concurrency.** Lock `727001`, row lock on the person. A repeat returns `409 … already reports to …`.

### 7.7 `PATCH /api/leave/people/{id}` with `action: "last-days"`

**Purpose.** Enter the last day in the team and in the org. Leave that runs past the team last day is cancelled. The login stops the day after the team last day.

**Who may call it.** Admin. Rule `people_manage`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `action` | `"last-days"` | yes | |
| `team` | string | yes | Real date, today or later |
| `org` | string | yes | Real date, the same as `team` or later, at most two years from today |
| `reason` | string | yes | 2.2 |

```json
{ "action": "last-days", "team": "2026-12-31", "org": "2027-01-31", "reason": "Resignation accepted" }
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `name`, `team`, `org` | | Echo |
| `cancelled[]` | `{ id, given }` | Requests cancelled (`id` is the leave id here; the preview in 7.3 calls it `leaveId`) and the days given back (0 unless the request had been approved) |

```json
{ "ok": true, "name": "Asha Example", "cancelled": [{ "id": "LV-10452", "given": 1.5 }], "team": "2026-12-31", "org": "2027-01-31" }
```

**Errors.** Common errors from 7.4 plus (order: `team`, `org`, past, relation, range, reason, then the person):

| Status | Trigger | Message |
|---|---|---|
| 400 | `team` not a real date string | `Pick the last day in the team.` |
| 400 | `org` not a real date string | `Pick the last day in the org.` |
| 400 | `team` before today | `A last day can’t be in the past.` |
| 400 | `org` before `team` | `The last day in the org must be the same as the last day in the team, or later.` |
| 400 | `org` more than two years ahead | `That last day is too far away.` |
| 400 | reason | `A reason is required.` / `Keep the reason under 500 characters.` |
| 409 | The person is `disabled` | `<name> has left or their login is stopped.` |

**Side effects.**

- Each request of the person that is In process, Pending for approval, Approved or Auto-approved and ends after `team` becomes `Cancelled (exit)` (`cancelForExit`): upcoming `leave_days` are cancelled (days already taken stay taken); if it was approved, a `Leave days given back` ledger line (+`given`, `created_by_user_id` = actor); a `leave_events` row `cancelled` (with the reason); a notification to the person; for approved leave, also a notification to their TL (or the other admins if they have none).
- `users.last_day_team` and `last_day_org` are set. The login is **not** stopped now: `applyDue` stops it on the first run after `team` has passed (`person_exited`).
- `hrms_audit` `last_days_set` (`team`, `org`, `cancelled` leave ids, `reason`).

**Idempotency and concurrency.** Lock `727001`, row lock on the person. Repeatable: it overwrites the two dates; requests already cancelled are not touched again. There is no action to clear a last day, and a new one cannot be in the past.

### 7.8 `PATCH /api/leave/people/{id}` with `action: "login"`

**Purpose.** Stop a login, or turn it back on.

**Who may call it.** Admin. Rule `people_manage`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `action` | `"login"` | yes | |
| `on` | boolean | yes | `true` turns the login on, `false` stops it |
| `reason` | string | yes | 2.2 (checked after `on`) |

```json
{ "action": "login", "on": false, "reason": "Long absence, access paused" }
```

**Success response (200).**

```json
{ "ok": true, "name": "Asha Example", "on": false }
```

**Errors.** Common errors from 7.4 plus:

| Status | Trigger | Message |
|---|---|---|
| 400 | `on` is not a boolean | `Say whether to stop or turn on the login.` |
| 400 | reason | `A reason is required.` / `Keep the reason under 500 characters.` |
| 409 | `on: true` and the login is not stopped | `<name>’s login is already on.` |
| 409 | `on: true` and the person has already left (stopped, team last day in the past) | `<name> left on <Day, D Mon YYYY>. To bring them back, add them as a new person. A rehire gets a new record.` |
| 409 | `on: false` and already stopped | `<name>’s login is already stopped.` |

**Side effects.** `users.status` becomes `disabled` when stopping, or `active` (if the person has a password) or `invited` (if not) when turning on; `status_changed_at` and `status_changed_by` (actor email) are set; the matching `agents` row is set `active` or `inactive`; `identity_audit` `status_change`; `hrms_audit` `login_stopped` or `login_on`. Turning a login on does not send an invite (use 7.9 for an `invited` person). Stopping a login does not cancel the person's leave requests.

**Idempotency and concurrency.** Lock `727001`, row lock on the person. A repeat returns the "already" 409.

### 7.9 `PATCH /api/leave/people/{id}` with `action: "resend"`

**Purpose.** Send the invite email again to someone who has not set their password.

**Who may call it.** Admin. Rule `people_manage`.

**Request body.** `{ "action": "resend" }`. No `reason` is read.

**Success response (200).**

```json
{ "ok": true, "name": "Ravi Sample", "emailed": true }
```

`emailed` is `false` if the mail server refused the message; the call still returns 200.

**Errors.** Common errors from 7.4 plus:

| Status | Trigger | Message |
|---|---|---|
| 409 | Email is not configured (checked before the person is looked up) | `Email isn’t set up on this server, so the invite can’t be sent.` |
| 409 | The person's status is not `invited` | `<name> has already set up their login.` |

**Side effects.** `hrms_audit` `invite_resent` and `identity_audit` `resend_invite` are written (and committed) **before** the email is attempted, so they exist even when `emailed` is `false`. Creating the new signup token expires every earlier unused token for that person; the new one lives 15 days.

**Idempotency and concurrency.** No locks. Each call sends another email and invalidates the link in the previous one.

---

## 8. Permissions

### 8.1 `GET /api/leave/permissions`

**Purpose.** Every rule with its four cells (Agent, TL, Quality, Admin) and the change log.

**Who may call it.** Admin. Rule `permissions` (always on for admins; its cell cannot be switched).

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `roles[]` | `{ key, label }` | `agent` Agent, `tl` TL, `quality` Quality, `admin` Admin |
| `rules[]` | object | `key`, `title` (with `{t2}` and `{t3}` replaced, for example `Approve above threshold 2 (4 days)`), `note`, `cells[]` |
| `rules[].cells[]` | object | `role`, `on` (effective value), `live` (can be switched), `why` (null for a live cell; otherwise the reason it is fixed) |
| `log[]` | object | Newest first, at most 300 `permission_changed` rows: `at`, `who`, `what`, `old`, `new`, `reason` |

```json
{
  "roles": [{ "key": "agent", "label": "Agent" }, { "key": "tl", "label": "TL" }, { "key": "quality", "label": "Quality" }, { "key": "admin", "label": "Admin" }],
  "rules": [
    {
      "key": "payroll", "title": "Get the payroll report", "note": "",
      "cells": [
        { "role": "agent", "on": false, "live": false, "why": "Only admins get the payroll report" },
        { "role": "tl", "on": false, "live": false, "why": "Only admins get the payroll report" },
        { "role": "quality", "on": false, "live": false, "why": "Only admins get the payroll report" },
        { "role": "admin", "on": true, "live": true, "why": null }
      ]
    }
  ],
  "log": [
    { "at": "2026-12-09T07:00:12.000Z", "who": "Hema Admin (Admin)", "what": "Forward a request upwards · TL", "old": "On", "new": "Off", "reason": "Admins decide everything this quarter" }
  ]
}
```

(`rules` truncated to one rule.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | `permissions` is off (cannot normally happen) | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat. A database without `hrms_permissions` shows the defaults.

### 8.2 `PUT /api/leave/permissions`

**Purpose.** Switch one cell of one rule for one role.

**Who may call it.** Admin. Rule `permissions`.

**Request body.**

| Field | Type | Required | Rules |
|---|---|---|---|
| `rule` | string | yes | One of the 21 keys in 1.2 |
| `role` | string | yes | `agent`, `tl`, `quality` or `admin` |
| `on` | boolean | yes | The new value |
| `from` | boolean | no | The value the screen showed. If the live cell has a different value now, nothing is saved. Omitted: the stale check is skipped. For a non-live cell it is ignored |
| `reason` | string | yes | 2.2 (checked first) |

```json
{ "rule": "forward", "role": "tl", "on": false, "from": true, "reason": "Admins decide everything this quarter" }
```

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `what` | string | `<rule title> · <role label>` |
| `role`, `on` | | Echo |
| `moved` | number | Waiting requests that were moved to the other level (only for `approve_reports`, `above_t2`, `over_limit`, `forward`; otherwise 0) |

```json
{ "ok": true, "what": "Forward a request upwards · TL", "role": "tl", "on": false, "moved": 2 }
```

**Errors.** Order: reason, rule, role, `on`, `from`, then (inside the lock) the stale check, then the cell checks.

| Status | Trigger | Message |
|---|---|---|
| 400 | Body not a JSON object | `Invalid request.` (G7) |
| 400 | reason | `A reason is required.` / `Keep the reason under 500 characters.` |
| 400 | `rule` not a known key | `Pick a permission.` |
| 400 | `role` not one of the four | `Pick a role.` |
| 400 | `on` not a boolean | `Say whether it is on or off.` |
| 400 | `from` present and not a boolean (including `null`) | `Invalid request.` |
| 409 | `from` given, the cell is switchable and its current value differs | `This changed since you opened the page. Refresh to see the latest.` |
| 400 | The cell is not switchable | `<Role label> can’t be changed for this permission: <why>.` (for example `TL can’t be changed for this permission: Set in Controls › Approval routing.`, `Admin can’t be changed for this permission: Always on, so nobody can lock themselves out.`) |
| 409 | The cell already has that value | `This is already On. Refresh to see the latest.` or `This is already Off. Refresh to see the latest.` |
| 400 | Switching off would leave a `keepOne` rule with nobody | `At least one of TL and Admin must keep this, or no one could decide these requests.` |
| 403 | `permissions` is off | G4 |

The rules that refuse to lose their last holder (`keepOne`) are `approve_reports` and `above_t2`, both over TL and Admin. Which cells are switchable is in README section 3.4.

`<why>` comes from the rule's `fixedWhy` or `offWhy` text (`fixedReason` in `leave-permissions-rules.ts`), or `This role doesn’t have this in the portal` when the rule has none.

**Side effects.**

- Upserts `hrms_permissions` (`allowed`, `updated_by_user_id`).
- `hrms_audit` `permission_changed` with `detail` `{ what, old, new, reason, rule, role }` (`old` and `new` are `On` or `Off`).
- For `approve_reports`, `above_t2`, `over_limit` and `forward`, `rerouteWaiting` runs in the same transaction: a request that is Pending for approval with a TL or admin who can no longer decide it because of Permissions is moved to the other level, if that level can act. Each move updates `leave_requests.with_level`, writes a `leave_events` row (`moved_up`: `Moved to an admin: the TL can no longer decide this under Permissions`, or `moved_down`: `Moved to the TL: an admin can no longer decide this under Permissions`) and notifies the new holder (every other active admin, or the TL).

**Idempotency and concurrency.** Lock `727004` serialises changes; `from` gives optimistic concurrency. A repeat returns `409 This is already …`. A change that re-routes also takes `727001` and the applicant and request rows, in that order.

---

## 9. Credit status

### 9.1 `GET /api/leave/credit-status`

**Purpose.** The last monthly, holiday and conversion runs, the 9 am check, and who has their credit.

**Who may call it.** Admin only (`Forbidden` for a TL). Skill: `leave:use:access` or `leave:approve:access`. Rule `credit_alerts`.

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `yearly` | number or null | `yearly_leave_count`, null if unset |
| `period` | string | The period of the **latest monthly run** (not necessarily this calendar month); today's month if there has been none |
| `check` | object or null | The latest `check` run |
| `runs` | `{ monthly, conversion, holiday }` | Each the latest run of that kind or null. `holiday` also carries `holidayName` |
| `holiday` | `{ day, name }` or null | The holiday of the latest holiday run, if it is still in the list |
| `people[]` | object | Eligible people (active, or invited with a joining date; roles agent, tl, quality; joined on or before the 1st of `period`): `userId`, `name`, `role`, `tlName`, `monthly` (`{ state: "credited" or "missing", amount, at }`), `holiday` (null when there is no holiday run, else `{ state: "credited" or "missing" or "week-off" or "leave" or "none", amount }`) |

A run object: `id`, `kind`, `period` (a month, or the holiday date), `run_at`, `due`, `done`, `amount` (number or null), `status` (`ok`, `partial` or `failed`), `note`, `missing` (always `[]` here).

```json
{
  "yearly": 24,
  "period": "2026-12",
  "check": { "id": 311, "kind": "check", "period": "2026-12", "run_at": "2026-12-17T03:30:04.512Z", "due": 52, "done": 52, "amount": null, "status": "ok", "note": "Credit check, 9:00 am IST: 17 Dec, 52 of 52 credited. Everyone due a credit got one.", "missing": [] },
  "runs": {
    "monthly": { "id": 290, "kind": "monthly", "period": "2026-12", "run_at": "2026-11-30T18:30:02.100Z", "due": 52, "done": 52, "amount": 2, "status": "ok", "note": null, "missing": [] },
    "conversion": { "id": 305, "kind": "conversion", "period": "2026-12-17", "run_at": "2026-12-16T18:35:01.020Z", "due": 3, "done": 3, "amount": null, "status": "ok", "note": "4.5 days of LOP turned into leave for 3 people, earliest date first.", "missing": [] },
    "holiday": { "id": 301, "kind": "holiday", "period": "2026-12-12", "run_at": "2026-12-12T18:30:03.300Z", "due": 37, "done": 37, "amount": null, "status": "ok", "note": "For people rostered on Sat, 12 Dec 2026. Week-offs and full-day leave get nothing.", "missing": [], "holidayName": "Founders Day" }
  },
  "holiday": { "day": "2026-12-12", "name": "Founders Day" },
  "people": [{ "userId": 101, "name": "Asha Example", "role": "agent", "tlName": "Meera Sample", "monthly": { "state": "credited", "amount": 2, "at": "2026-11-30T18:30:02.100Z" }, "holiday": { "state": "credited", "amount": 1 } }]
}
```

(`people` truncated to one element.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Caller is not an Admin | `Forbidden` (G3) |
| 403 | `credit_alerts` is off | G4 |
| 503 | Leave tables missing | G5 |

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat. No locks.

### 9.2 `POST /api/leave/credit-status/retry`

**Purpose.** The Retry button: add any missing credits (nobody is credited twice), turn LOP into leave where the balance allows, then check again.

**Who may call it.** Admin only. Rule `credit_alerts`.

**Request body.** None is read.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | `true` only when the check status is `ok`. **Still HTTP 200 when `false`** |
| `check` | object | The new `check` run: `id`, `kind` (`check`), `period`, `due`, `done`, `amount` (null), `status` (`ok` or `partial`), `note`, `missing` (`[]`). There is no `run_at` here |

```json
{
  "ok": false,
  "check": { "id": 318, "kind": "check", "period": "2026-12", "due": 52, "done": 51, "amount": null, "status": "partial", "note": "Credit check, 9:00 am IST: 17 Dec, 51 of 52 credited. 1 person didn’t get their monthly credit. Retry only fills the gaps, so nobody is credited twice.", "missing": [] }
}
```

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 403 | Caller is not an Admin | `Forbidden` (G3) |
| 403 | `credit_alerts` is off | G4 |

No readiness check and no custom 5xx: failures are G5 or G6.

**Side effects.** In this order, outside one transaction:

1. `runMonthly` for the current IST month (fills missing `monthly:` credits) and one `credit_runs` row `monthly` (`triggered_by: retry`, `triggered_by_user_id` = actor).
2. `runHoliday` for every holiday in the last 7 days (before today), with a `credit_runs` row each.
3. `convertLop` for everyone: LOP becomes leave (ledger `LOP converted to leave`, `leave_events` `lop_converted`, maybe `in_process`), and always a `credit_runs` row `conversion`.
4. `creditCheck`: fills any gap still left (a further `monthly` or `holiday` row only if something was missing), runs `convertLop` again (another `conversion` row, always), then writes a `credit_runs` row `check`. If everything is credited it acknowledges every open `credit_alert` notification; if not, and no unacknowledged `credit_alert` was created today (database `CURRENT_DATE`) and `credit_alerts` is on for admins, it notifies every active admin with the check note (`kind: credit_alert`).
5. `hrms_audit` `credit_retry` (`due`, `done`, `status`).

**Idempotency and concurrency.** Safe to press repeatedly: credits are unique per person per key, so it only fills gaps. No advisory lock of its own (`convertLop` takes `727001` per person). Each press writes several `credit_runs` rows and one audit row.

---

## 10. Audit log

### 10.1 `GET /api/leave/audit-log`

**Purpose.** One feed of everything: each leave request's history (`leave_events`) and every logged HR action (`hrms_audit`), newest first.

**Who may call it.** Admin, any admin (no rule).

**Query.**

| Param | Required | Rules |
|---|---|---|
| `person` | no | A positive whole number (digits, up to 15). Matches the person a leave request belongs to, or the `target_user_id` of an audit row. Audit rows with no target (Controls, Permissions, payroll, credit retry) are excluded when it is set |
| `action` | no | A **label** as listed in the response's `actions` (for example `Cash-out`, `Approved`), trimmed and cut to 60 characters. An unknown label returns no rows |
| `from` | no | A real date. Rows at or after 00:00 IST of that day. There is no `to` |
| `leaveId` | no | 1 to 20 characters of `A-Z`, `a-z`, `0-9` and `-`. A case-insensitive **substring** match on the leave id. Audit rows (no leave id) never match |
| `limit` | no | Positive integer, default 300, capped at 1000. Anything else (0, negative, decimal, text) falls back to 300 |

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `rows[]` | object | `at`, `who` (`Name (Role)` with roles `Admin`, `Team lead`, `QA analyst`, `Agent`; or `System`), `action` (label), `person` (name or null), `leaveId` (or null), `detail` (one line), `reason` |
| `total` | number | Rows matching the filters, before `limit` |
| `actions` | string[] | Sorted labels of every action present in the data, for the filter |
| `people` | `{ id, name }[]` | Agents, TLs and QA on non-PCG accounts, for the person filter |

```json
{
  "rows": [
    { "at": "2026-12-16T11:05:44.000Z", "who": "Hema Admin (Admin)", "action": "Cash-out", "person": "Asha Example", "leaveId": null, "detail": "−2 · Dec payroll", "reason": "Encashment approved by HR" },
    { "at": "2026-12-16T09:00:02.000Z", "who": "System", "action": "Auto-approved", "person": "Ravi Sample", "leaveId": "LV-10461", "detail": "Auto-approved. Within notice and balance.", "reason": "" }
  ],
  "total": 2,
  "actions": ["Auto-approved", "Cash-out"],
  "people": [{ "id": 101, "name": "Asha Example" }]
}
```

(`actions` and `people` truncated. The `leave_events` text shown in the second row is illustrative.)

**Errors.**

| Status | Trigger | Message |
|---|---|---|
| 400 | `person` present and not a valid id | `Pick a person from the list.` |
| 400 | `from` present and not a real date | `Pick a date.` |
| 400 | `leaveId` present and not matching `^[A-Za-z0-9-]{1,20}$` after trim | `A leave ID has letters, numbers and dashes only.` |
| 503 | Leave tables missing | G5 |

**Side effects.** None. **Idempotency and concurrency.** Safe to repeat. No locks. `total` and `rows` are separate queries, so they can differ slightly under concurrent writes.

Label to code mapping (and the filter) is in `lib/leave-audit.ts`. Request events: `applied` Applied, `in_process` In process, `edited` Edited, `sent` Sent for approval, `forwarded` Forwarded, `moved_up` Moved up, `moved_down` Moved to the TL, `approved` Approved, `auto_approved` Auto-approved, `rejected` Rejected, `auto_rejected` Auto-rejected, `cancelled` Cancelled, `auto_cancelled` Auto-cancelled, `lop_converted` LOP converted to leave, `reminder` Reminder sent. HR actions: see 2.4 plus the roster codes `roster_pattern_scheduled`, `roster_pattern_edited`, `roster_pattern_cancelled`, `roster_extra_marked`, `roster_channels_set`.

---

## 11. Cron routes

Both routes are **GET**, take no session and are protected only by a shared secret. They fail closed: if `CRON_SECRET` is not set in the environment, every call is a 401.

Auth for both: header `Authorization: Bearer <CRON_SECRET>` (exact string match).

Schedules in `vercel.json` (UTC, with IST):

| Path | Cron (UTC) | IST |
|---|---|---|
| `/api/cron/leave-credits?step=credit` | `30 18 * * *` | 12:00 am daily |
| `/api/cron/leave-credits?step=convert` | `35 18 * * *` | 12:05 am daily |
| `/api/cron/leave-credits?step=check` | `30 3 * * *` | 9:00 am daily |
| `/api/cron/leave-sweep` | `* * * * *` | every minute |

### 11.1 `GET /api/cron/leave-credits?step=credit|convert|check`

**Purpose.** The daily credit jobs. `maxDuration` is 120 seconds.

**Who may call it.** The scheduler (or anyone holding the secret). No role, skill or Permissions rule.

**Query.**

| Param | Required | Values |
|---|---|---|
| `step` | yes | `credit`, `convert` or `check` |

**What each step does.**

| Step | Work, in order |
|---|---|
| `credit` | 1. `applyDue`: stop logins whose team last day has passed, start role changes whose date has come (as in 7.1). 2. `freezeDue`: freeze every payroll month that has locked and is not frozen. 3. `runDaily`: holiday credits for every holiday from the last 7 days up to yesterday (a rerun only fills gaps); the monthly credit **only when today is the 1st**; `runJoiners` (first credit for people whose joining date has come this month); `convertLop` for everyone |
| `convert` | `convertLop` for everyone (anyone whose balance arrived after the 12:00 am step) |
| `check` | `creditCheck`: fills monthly and holiday gaps, runs `convertLop`, records a `check` run, acknowledges or raises `credit_alert` notifications (see 9.2 step 4) |

**Success response (200).** Always `ok: true`, even when a check finds a shortfall (read `check.status`).

| Step | Shape |
|---|---|
| `credit` | `{ ok, step, people: { exited, roles }, payroll: string[], holidays: RunOutcome[], monthly?: RunOutcome, joiners: { credited }, converted: ConversionSummary }` |
| `convert` | `{ ok, step, converted: ConversionSummary }` |
| `check` | `{ ok, step, check: RunOutcome }` |

`RunOutcome`: `id`, `kind`, `period`, `due`, `done`, `amount`, `status` (`ok`, `partial`, `failed`), `note`, `missing`. `ConversionSummary`: `people`, `days`, `requestsRechecked`. `payroll` lists the payroll month keys frozen in this run.

`GET /api/cron/leave-credits?step=credit` at 12:00 am IST on 25 Dec 2026 (no holiday in the last 7 days, not the 1st, so no `monthly`):

```json
{
  "ok": true, "step": "credit",
  "people": { "exited": 0, "roles": 1 },
  "payroll": ["2026-12"],
  "holidays": [],
  "joiners": { "credited": 0 },
  "converted": { "people": 3, "days": 4.5, "requestsRechecked": 1 }
}
```

Other 200 body: `{ "ok": true, "skipped": "leave tables not ready" }` when the leave tables are missing (no work is done).

**Errors.**

| Status | Trigger | Body |
|---|---|---|
| 401 | `CRON_SECRET` unset, or the `Authorization` header is not `Bearer <CRON_SECRET>` | `{ "error": "Unauthorized" }` |
| 400 | `step` missing or not one of the three | `{ "error": "step must be credit, convert or check" }` |
| 500 | Any exception in the step | `{ "ok": false, "step": "<step>", "error": "The credit run failed. Check the logs; run it again from Credit status." }` |

The 500 body is the only error here that carries `ok` and `step`.

**Side effects.** Ledger credit lines (2.5), `credit_runs` rows, `payroll_months` freezes, logins stopped (`person_exited`, with notifications to admins), role changes applied, LOP conversions (`leave_events`, ledger), `credit_alert` notifications. The `conversion` run row is written by the cron only when there were candidates; for any non-cron trigger it is always written.

**Idempotency and concurrency.** Safe to run again: each credit is one line per person per key. Steps `applyDue` and `freezeDue` run first inside the same `try`, so if either throws, the credits of that step are not attempted and the response is the 500. Per-person work takes `727001`; freezing takes `727003`.

### 11.2 `GET /api/cron/leave-sweep`

**Purpose.** Moves everything that is due: decides requests whose 5-minute window is up (in the order they were made), cancels auto-rejected requests past 11:59 pm IST, and marks past approved leave as Taken. `maxDuration` is 60 seconds. The leave pages also run the same sweep when opened.

**Who may call it.** The scheduler (or anyone holding the secret). No role, skill or Permissions rule.

**Query / body.** None.

**Success response (200).**

| Field | Type | Notes |
|---|---|---|
| `ok` | `true` | |
| `decided` | number | Requests whose status changed from `In process` |
| `cancelled` | number | Auto-rejected requests past their deadline, now `Auto-cancelled` |
| `taken` | number | Approved or Auto-approved requests that ended before today, now `Taken` |

```json
{ "ok": true, "decided": 2, "cancelled": 0, "taken": 5 }
```

Other 200 body: `{ "ok": true, "skipped": "leave tables not ready" }`.

**Errors.**

| Status | Trigger | Body |
|---|---|---|
| 401 | `CRON_SECRET` unset, or the header is not `Bearer <CRON_SECRET>` | `{ "error": "Unauthorized" }` |

A failure inside the sweep is not caught here: it surfaces as the framework's 500, not as a JSON `{ error }` from this route [verify].

**Side effects.**

- A due `In process` request is re-evaluated and becomes `Auto-approved` (ledger `Leave approved`, `leave_events` `auto_approved`, notification to the person), `Pending for approval` (`leave_events` `sent`, notification to the TL or admins) or `Auto-rejected` (`leave_events` `auto_rejected`, 11:59 pm IST cancel deadline, notification to the person). A request that can no longer be processed is `Auto-cancelled` (`auto_cancelled` event, notification with the reason).
- Past-deadline `Auto-rejected` requests become `Auto-cancelled` (days returned to the balance, `leave_events` `auto_cancelled`, notification).
- `Approved` or `Auto-approved` requests with an end date before today become `Taken`, and their upcoming day lines become `taken`.

**Idempotency and concurrency.** Safe to call as often as you like. Each request is decided in its own transaction under lock `727001`, then re-checked under the applicant and request row locks, so overlapping runs cannot decide a request twice. The `Taken` updates are plain statements and are naturally repeatable.
