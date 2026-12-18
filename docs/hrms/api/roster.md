# Roster API

Part of the HRMS API reference. Authentication, the `{ error }` response shape, generic status-code meanings and the access layers are described in [./README.md](./README.md) and are not repeated here. This page covers only what is specific to the roster routes under `app/api/roster/`.

Source of truth for everything below: `app/api/roster/**/route.ts`, `lib/roster.ts`, `lib/roster-server.ts`, `lib/leave-server.ts` (`planMutation`, `applyReconciled`, `scheduledRow`), `lib/leave-permissions.ts`, `lib/leave-permissions-rules.ts`, `lib/leave-views.ts` (`statementFor`) and migrations 035, 036 and 038. Anything that could not be confirmed from code is marked **[verify]**.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/roster` | The roster grid for a day, week or month, plus scheduled changes, holidays and the viewer's edit rights |
| POST | `/api/roster/assignments/preview` | Dry run: what a create, edit or cancel would do to the person's leave |
| POST | `/api/roster/assignments` | Schedule a roster type change |
| PATCH | `/api/roster/assignments/{id}` | Edit a scheduled (future) change |
| DELETE | `/api/roster/assignments/{id}` | Cancel a scheduled (future) change |
| PUT | `/api/roster/channels` | Replace one person's work channels |
| GET | `/api/roster/extra-marks?userId=` | List the week-offs a person can still be marked as having worked |
| POST | `/api/roster/extra-marks` | Mark a week-off as an extra day worked (credits leave balance immediately) |
| POST | `/api/roster/reporting-lines` | Change the team lead an agent reports to (admins only) |
| GET | `/api/roster/statement?userId=` | One person's leave balance statement |

Only the methods listed above are exported by the route files. Every success response is HTTP 200 (including the create in `POST /api/roster/assignments`, which does not return 201).

## Who can call what

Each route stacks up to four checks. The first three are the access layers from the README, shown here with the exact values this module uses.

| Endpoint | Skill (`roster:*:access`) | Permissions rule | Scope after the rule |
|---|---|---|---|
| `GET /api/roster` | `roster:view:access` | none | Everyone with the skill sees the whole CX grid. Only `canEdit` and `balance` are scoped (see the endpoint) |
| `POST /api/roster/assignments/preview` | `roster:manage:access` | `roster_set` | Admin: anyone. TL: own team |
| `POST /api/roster/assignments` | `roster:manage:access` | `roster_set` | Admin: anyone. TL: own team |
| `PATCH /api/roster/assignments/{id}` | `roster:manage:access` | `roster_set` | Admin: anyone. TL: own team |
| `DELETE /api/roster/assignments/{id}` | `roster:manage:access` | `roster_set` | Admin: anyone. TL: own team |
| `PUT /api/roster/channels` | `roster:manage:access` | `roster_set` | Admin: anyone. TL: own team |
| `GET /api/roster/extra-marks` | `roster:manage:access` | `extra_days` | Admin: anyone. TL: own team |
| `POST /api/roster/extra-marks` | `roster:manage:access` | `extra_days` | Admin: anyone. TL: own team |
| `POST /api/roster/reporting-lines` | `roster:manage:access` | `role_change` | Admin only |
| `GET /api/roster/statement` | `roster:view:access` | none | Admin: anyone. TL: self and own team. Everyone else: self |

### Skills

- `roster:view:access` and `roster:manage:access` are checked by `requireSkillCheck` against the session's skills (`lib/api-guard.ts`). An admin passes the check when their skills list is empty or contains `settings:manage:access` (`hasSkill` in `lib/skills.ts`).
- Seeded grants (migrations 035 and 037): admin has view and manage, TL has view and manage, quality has view only, **agent has neither** (migration 037 removed the agent grant). The database (`persona_skills`) is the source of truth. The in-code table in `lib/skills.ts` is only a fail-closed fallback when the database is unreachable.
- The skill check failing returns `401 { "error": "Unauthorized" }` (no session) or `403 { "error": "Forbidden. Missing skill: roster:view:access" }` (the message names the missing skill).
- `requireSkillCheck` contains a hard-coded exception that adds `roster:view:access` and `leave:use:access` to the skills of one named individual, matched by email **or by display name**, on every call. It does not grant `roster:manage:access`. See `lib/api-guard.ts`.

### The CX-domain actor check

After the skill check, `rosterActor` looks the caller up in `users` by lower-cased session email with `status = 'active'`. The roster is for the Wint CX team only: if there is no such active row, or the row's `platform_domain` is `pcg`, the response is `403 { "error": "Forbidden" }`. `platform_domain = 'both'` and `'cx'` pass. The caller's **role is read from this row at request time**, not from the session. The actor is `{ userId, role, canManage }`, where `canManage` is true for admins or anyone whose session skills include `roster:manage:access`.

### Permissions rules

Read per request by `loadPerms()` / `requireRule(role, rule)` (`lib/leave-permissions.ts`). Defaults live in `lib/leave-permissions-rules.ts`; only changed cells are stored in `hrms_permissions` (migration 052).

| Rule key | UI title | Default on | Can be switched | Used by |
|---|---|---|---|---|
| `roster_set` | Set roster pattern and skills (TL: own team) | TL, Admin | TL, Admin | preview, assignments (create, edit, cancel), channels |
| `extra_days` | Approve extra days, or mark a week-off as extra day worked (TL: own team) | TL, Admin | TL, Admin | extra-marks (GET and POST) |
| `role_change` | Change someone's role or reporting line | Admin | Admin | reporting-lines |

- A role that is not one of `agent`, `tl`, `quality`, `admin` has every cell off. Agent and quality cells for these three rules are fixed Off.
- When the rule is off for the caller's role, every endpoint answers `403` with the same message: `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.`
- Neither `roster_set` nor `extra_days` has a "keep at least one" guard, so an admin can switch off their own cell and lock themselves out of that action.
- The `see_team`, `see_everyone` and `own` rules are **not** evaluated by any roster route (see the endpoint notes for `GET /api/roster` and `GET /api/roster/statement`).

### Team scope for changes (`assertCanEdit`)

Used by every mutation and by `GET /api/roster/extra-marks`. Evaluated against the **target user** after the Permissions rule:

1. Target must exist and not be `platform_domain = 'pcg'`, otherwise `404 { "error": "That person isn’t on the CX roster." }`. The target's `status` is not checked (invited or inactive users pass).
2. Admin: allowed for any target, including themselves.
3. TL: allowed only if the target is **not the TL themselves** and the target's current team lead is the TL. "Current team lead" is the `reporting_lines` row with the latest `effective_from <= today (IST)`.
4. Any other role: not allowed.
5. Not allowed returns `403 { "error": "Forbidden. You can only change people who report to you." }`.

## Data concepts

### Dates

All roster dates are IST calendar dates in `YYYY-MM-DD`. "Today" is computed server-side in IST (`todayIST()`). Weekdays are numbered 0 = Sunday to 6 = Saturday. Weeks run Monday to Sunday. A valid date must be a real calendar date in exactly `YYYY-MM-DD` form (`2027-02-30` is rejected).

- `ROSTER_START` is `2026-11-01`. No roster cell before it is ever populated (`none`), and extra days before it cannot be marked.
- Scheduling and calendar navigation reach at most 365 days ahead of today.

### Patterns (roster types)

Patterns are data in `roster_patterns` (`id`, `label`, `off_weekdays`, `rotates`). After migration 036 the table holds four rotating types:

| `id` | `label` | `off_weekdays` | Off days |
|---|---|---|---|
| 1 | Saturday and Sunday off | `[6, 0]` | Sat, Sun |
| 2 | Thursday and Friday off | `[4, 5]` | Thu, Fri |
| 3 | Tuesday and Wednesday off | `[2, 3]` | Tue, Wed |
| 4 | Monday and Sunday off | `[1, 0]` | Mon, Sun |

`rotates: false` marks a fixed type that never moves. None exist today. The API accepts only rotating types as a target for a change (`Unknown roster type.` otherwise). Clients should always use the `patterns` array from `GET /api/roster` rather than hard-coding this table.

### Weekly rotation

A `roster_assignments` row is an **anchor**: "this person is on type N in the week of `effective_from`". Everyone moves to the next type every Monday, wrapping after the last rotating type (1, 2, 3, 4, 1, ...). For a date `d`:

```
type(d) = ((N - 1 + weeksBetween(monday(effective_from), monday(d))) mod cycle) + 1
```

where `cycle` is the number of rotating patterns (4). Example: an anchor of type 2 effective Monday 2026-12-07 gives type 3 in the week of 2026-12-14, type 4 in the week of 2026-12-21, and type 1 in the week of 2026-12-28.

The anchor in force for a date is the **non-cancelled row with the latest `effective_from` on or before that date**. No anchor means no type is known (`pattern: null`, cell `none`). A pattern id greater than `cycle` is treated as fixed and returned as is.

### Current versus scheduled assignments

- **Current** anchors have `effective_from <= today`. They come from the roster import script and the add-person flow (`lib/leave-people.ts`), not from these endpoints, and they cannot be edited or cancelled through this API.
- **Scheduled** changes have `effective_from > today` (strictly in the future, IST). These are the only rows the API creates, edits or cancels. When the start date arrives the row simply becomes a current anchor; there is no job. From that moment `PATCH` and `DELETE` answer `404`.
- Rules for a scheduled change: it must start on a **Monday**, no earlier than tomorrow, no later than today + 365 days, it must change the type they would otherwise be on that week, and a person may have **at most one** scheduled change at a time.
- Cancelling is a soft delete (`cancelled_at`, `cancelled_by_user_id`, `cancel_reason`). Cancelled rows are ignored everywhere.
- A person with no roster type at all can only be given one by scheduling a future Monday. Until it starts they show `none`.

### Grid cells

`people[].cells[i]` describes `days[i]`. One of:

| Value | Meaning | Precedence |
|---|---|---|
| `none` | No roster type for that person on that date, or the date is before `ROSTER_START` | Checked first |
| `extra` | A week-off with an active (not reversed) extra mark, full or half | Week-off outranks everything below |
| `off` | A week-off with no extra mark | |
| `leave` / `leave-half` | Approved leave on a working day with no LOP charge; `leave` when the day's charged leave is 1 or more, otherwise `leave-half` | After week-off |
| `lop` / `lop-half` | Any LOP charge that day; `lop` when leave plus LOP is 1 or more | Beats `leave` on the same day |
| `hol` | A holiday on a working day with no leave | After leave |
| `work` | Everything else | Default |

A leave or LOP line on a week-off is never shown (the week-off wins). The grid does not say which half an extra mark covers.

### Extra marks

A week-off the person worked. `half` is `full`, `first` or `second`. A full day credits `+1` to the leave balance, a half credits `+0.5`. There is at most one active mark per person per date, so a first-half mark blocks a second-half mark on the same day. A mark is allowed only on a day that is a week-off by the person's rotation, from `ROSTER_START` up to and including today. There is no approval step and no API to reverse a mark (see Side effects of `POST /api/roster/extra-marks`).

### Work channels ("skills" on the page)

Informational tags per person: `Chats`, `Calls`, `Emails`, `ORM` (case-sensitive; `lib/roster.ts` `CHANNELS`, enforced again by a database CHECK). The roster page labels this tab "Skills". They are unrelated to the RBAC skills such as `roster:view:access`.

### Leave overlays, holidays and balances

These come from the leave engine (migration 038) and are present only when `leaveReady` is true, meaning the tables `leave_ledger`, `leave_days` and `leave_requests` exist. When `leaveReady` is false the grid shows no leave, no holidays and every `balance` is `null`.

- Only days on requests with status `Approved`, `Auto-approved` or `Taken` are overlaid. Requests that are waiting (`In process`, `Pending for approval`, `Auto-rejected`) are not shown on the grid, although a pattern change does recalculate them (see the assignments endpoints).
- Cancelled day lines are ignored.
- Amounts are quarter days. Balances are the sum of `leave_ledger.amount`.

### Reporting lines

`reporting_lines (user_id, tl_user_id, effective_from)`. A person's team lead on a date is the row with the latest `effective_from` on or before that date. The grid, `canEdit` and every team-scope check use the current team lead as of today (IST).

## Shared behaviour

- **Request bodies** are read with `req.json()`. Malformed JSON is treated as `{}` and normally ends in a `400`. A JSON body that is literally `null` is **not** handled and produces `500` (see Gotchas).
- **IDs** (`userId`, `tlUserId`, `toPattern`, `id`) accept a positive safe integer or a string of 1 to 15 digits. Everything else (zero, negatives, decimals, `null`, booleans, arrays, `"abc"`) is rejected as invalid.
- **Free text** (`reason`) only counts if it is a JSON string; it is trimmed. Maximum **500 characters** after trimming, otherwise `400 Keep the reason under 500 characters.`
- **Database errors** are wrapped by `withRosterErrors`: Postgres `undefined_table` (code `42P01`) becomes `503 { "error": "Roster tables are missing. Run migration 035 on this database." }`; any other unexpected error becomes `500 { "error": "Something went wrong loading the roster." }` (the same wording is used for mutations).
- **Audit**: every mutation writes one row to `hrms_audit` (`actor_user_id`, `action`, `target_user_id`, `detail` JSON). See [Audit actions](#audit-actions).
- **Notifications**: none of these endpoints creates a notification, sends an email or messages the affected person. The only visible trace for the person is a `leave_ledger` line when leave balance moved.
- **Leave reconciliation** (assignments create, edit, cancel): see [How a pattern change recalculates leave](#how-a-pattern-change-recalculates-leave).

---

## GET /api/roster

The roster grid for one day, week or month, plus everything the page needs around it.

**Access.** Skill `roster:view:access`. No Permissions rule. Everyone with the skill (TL, quality, admin, and agents if granted the skill) receives **every** active CX agent and TL, with their types, cells and channels, and every scheduled change including its free-text `reason`. Edit rights and balances are scoped as described under `canEdit` and `balance`.

### Query parameters

| Param | Type | Default | Notes |
|---|---|---|---|
| `view` | `day`, `week` or `month` | `week` | Any other value silently falls back to `week` |
| `date` | `YYYY-MM-DD` | today (IST) | The date the view is anchored on. **The parameter is named `date`; the response field is `anchor`.** An invalid or missing value falls back to today. The value is then clamped into `2026-11-01` to today + 365 days. |

No filtering parameters exist. Search, team, type, role and status filters are applied client-side (`filterPeople` in `lib/roster.ts`), because the page already holds everyone:

| Client filter | Values |
|---|---|
| `q` | Every whitespace-separated word must appear in the name, case-insensitive |
| `team` | `all`, `none` (no team lead) or a team lead's user id |
| `type` | `all`, `unset`, or a type id |
| `role` | `all` or a role |
| `status` | `all`, `working`, `off`, `extra`, `leave` (any of leave, leave-half, lop, lop-half), `hol`. Matches if the person has that status on at least one shown day |

### Days returned

| `view` | `days` |
|---|---|
| `day` | `[anchor]` |
| `week` | The seven days Monday to Sunday of the week containing `anchor` |
| `month` | Whole Monday-aligned weeks covering the calendar month of `anchor` (28 to 42 days). Days outside the month are included |

### Response

| Field | Type | Notes |
|---|---|---|
| `today` | string | IST date |
| `view` | string | The view actually used |
| `anchor` | string | The clamped anchor date. Not normalised to a Monday or to the 1st |
| `days` | string[] | Dates shown, in order |
| `patterns` | object[] | `{ id: number, label: string, off_weekdays: number[], rotates: boolean }`, ordered by `id` |
| `people` | object[] | See below, ordered by name |
| `scheduled` | object[] | See below, ordered by `starts_on` |
| `holidays` | object[] | `{ day: string, name: string }` within `days`. Empty when `leaveReady` is false |
| `leaveReady` | boolean | Whether leave tables exist |
| `viewer` | object | `{ userId: number, role: string, canManage: boolean }` |
| `can` | object | `{ pattern: boolean, extra: boolean }`: the viewer's `roster_set` and `extra_days` Permissions cells |

**`people[]`** lists active users whose `platform_domain` is not `pcg` and who are either role `agent` or `tl`, or have at least one non-cancelled assignment (so an admin or quality user appears only if they have an assignment).

| Field | Type | Notes |
|---|---|---|
| `userId` | number | |
| `name` | string | |
| `role` | string | |
| `tlUserId` | number or null | Current team lead |
| `tlName` | string or null | Looked up among the listed people, so it can be `null` while `tlUserId` is set (team lead is inactive or not listed) |
| `pattern` | number or null | The type on `days[0]` for `day` and `week`, and on `anchor` for `month`. `null` when no type is known |
| `cells` | string[] | One per entry in `days`; see Grid cells |
| `channels` | string[] | Subset of `Chats`, `Calls`, `Emails`, `ORM`. Order is not defined (no `ORDER BY`) |
| `canEdit` | boolean | `(can.pattern or can.extra) and viewer.canManage and (viewer is admin, or viewer is a TL and the person is not the viewer and the person's current team lead is the viewer)`. It does not say *which* action is allowed; use `can.pattern` and `can.extra` for that |
| `balance` | number or null | Leave ledger sum in days. `null` when leave tables are missing, when the person has no ledger rows, or when the viewer is not allowed to see it (visible to admins, to the person themselves, and to the person's current TL) |

**`scheduled[]`** lists every non-cancelled assignment with `effective_from > today`, for all people.

| Field | Type | Notes |
|---|---|---|
| `id` | number | Use in `/api/roster/assignments/{id}` |
| `user_id` | number | |
| `to_pattern` | number | The type they move to |
| `starts_on` | string | Always after `today`. A Monday for rows created through this API (imported future rows are not constrained) |
| `reason` | string | Free text entered when it was last saved |
| `set_at` | string | ISO timestamp, never changes after creation |
| `updated_at` | string | ISO timestamp. Send it back as `expectedUpdatedAt` when editing |
| `set_by` | string or null | Name of the last person who created or edited it |
| `from_pattern` | number or null | The type they would be on that week without this change |
| `name` | string | The person's name; `""` if they are not among `people` (for example deactivated) |
| `canEdit` | boolean | Same rule as `people[].canEdit` |

### Example

```json
{
  "today": "2026-12-17",
  "view": "week",
  "anchor": "2026-12-17",
  "days": ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"],
  "patterns": [
    { "id": 1, "label": "Saturday and Sunday off", "off_weekdays": [6, 0], "rotates": true },
    { "id": 2, "label": "Thursday and Friday off", "off_weekdays": [4, 5], "rotates": true },
    { "id": 3, "label": "Tuesday and Wednesday off", "off_weekdays": [2, 3], "rotates": true },
    { "id": 4, "label": "Monday and Sunday off", "off_weekdays": [1, 0], "rotates": true }
  ],
  "people": [
    {
      "userId": 101, "name": "Asha Verma", "role": "agent", "tlUserId": 20, "tlName": "Ravi Menon",
      "pattern": 1, "cells": ["work", "work", "work", "work", "hol", "off", "off"],
      "channels": ["Chats", "Emails"], "canEdit": true, "balance": 6.5
    },
    {
      "userId": 102, "name": "Bilal Khan", "role": "agent", "tlUserId": 20, "tlName": "Ravi Menon",
      "pattern": 2, "cells": ["leave", "work", "work", "extra", "off", "work", "work"],
      "channels": ["Calls"], "canEdit": true, "balance": 2.25
    },
    {
      "userId": 20, "name": "Ravi Menon", "role": "tl", "tlUserId": null, "tlName": null,
      "pattern": 3, "cells": ["work", "off", "off", "work", "hol", "work", "work"],
      "channels": [], "canEdit": true, "balance": 11
    }
  ],
  "scheduled": [
    {
      "id": 57, "user_id": 101, "to_pattern": 3, "starts_on": "2027-01-04",
      "reason": "Shift swap agreed with team", "set_at": "2026-12-10T08:15:22.114Z",
      "updated_at": "2026-12-10T08:15:22.114Z", "set_by": "Ravi Menon",
      "from_pattern": 4, "name": "Asha Verma", "canEdit": true
    }
  ],
  "holidays": [{ "day": "2026-12-18", "name": "Sample Holiday" }],
  "leaveReady": true,
  "viewer": { "userId": 1, "role": "admin", "canManage": true },
  "can": { "pattern": true, "extra": true }
}
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401 | No session | `Unauthorized` |
| 403 | Missing `roster:view:access` | `Forbidden. Missing skill: roster:view:access` |
| 403 | No active user row for the session email, or `platform_domain` is `pcg` | `Forbidden` |
| 503 | A roster table is missing (`42P01`) | `Roster tables are missing. Run migration 035 on this database.` |
| 500 | Anything else unexpected | `Something went wrong loading the roster.` |

Invalid `view` and `date` never error; they fall back as described.

The code is written so the grid works before the leave migration (038) is applied (`leaveReady: false`). However `loadPerms()`, which this route calls, reads `leave_settings` without a guard, so with 038 missing the route would appear to answer `503` with the migration-035 message **[verify]**. The same applies to every route that calls `requireRule`.

### Side effects and concurrency

Read-only. The response is a snapshot assembled from several queries run in parallel, not in one transaction, so a concurrent write can leave `scheduled` and `people` very slightly out of step. There is no pagination.

---

## POST /api/roster/assignments/preview

What a roster type change would do to the person's leave, **without saving anything**. The `fingerprint` it returns is required by the save endpoints.

**Access.** Skill `roster:manage:access`, Permissions rule `roster_set`, then team scope (admin: anyone; TL: own team, not self). It needs the manage skill and the rule even though it writes nothing.

**Order of checks.** Actor (401, 403) → `roster_set` (403) → body shape (400, or 404 when the referenced scheduled row is gone) → team scope (404, 403) → business validation (400).

### Request body

`kind` selects the shape.

| Field | `create` | `edit` | `cancel` | Type | Notes |
|---|---|---|---|---|---|
| `kind` | required | required | required | `"create"`, `"edit"` or `"cancel"` | Anything else: `400 Invalid request.` |
| `userId` | required | not used | not used | id | The person the change is for |
| `id` | not used | required | required | id | The scheduled change's `id` |
| `toPattern` | required | required | not used | id | Must be an existing rotating type |
| `start` | required | required | not used | `YYYY-MM-DD` | Must satisfy the scheduling rules below |

Preview does not take or require `reason`, `expectedUpdatedAt` or `expectedFingerprint`.

Scheduling rules checked for `create` and `edit` (same as on save, except the reason check):

| Rule | Message (status 400) |
|---|---|
| Start after today | `The change must start tomorrow or later. Past days never change.` |
| Start at most today + 365 days | `A change can be scheduled up to 12 months ahead.` |
| Start is a Monday | `The rotation moves on Mondays, so a change must start on a Monday.` |
| `toPattern` differs from the type they would be on that week | `That’s already the type they’ll be on that week. Pick a different one.` |
| No other scheduled change exists for the person (for `edit` the edited row is excluded) | `This person already has a scheduled change. Edit or cancel it first.` |
| `toPattern` is an existing type with `rotates` not false | `Unknown roster type.` |

The rules are evaluated in this order: type exists, start after today, at most 12 months, Monday, differs from current type, no other scheduled change.

### Response

| Field | Type | Notes |
|---|---|---|
| `changes` | object[] | Per-day leave lines that would move. Sorted by `day`, then `leave_id` |
| `changes[].leave_id` | string | e.g. `LV-10452` |
| `changes[].day` | string | |
| `changes[].half` | `full`, `first` or `second` | Which part of the day the request covers |
| `changes[].action` | `give_back` or `deduct` | `give_back`: the day becomes a week-off, charge returned. `deduct`: the day becomes a working day, charge taken |
| `changes[].leave` | number | Quarter days that move the balance (always positive; direction comes from `action`) |
| `changes[].lop` | number | Quarter days that are (or stop being) LOP; never touches the balance |
| `changes[].text` | string | Human-readable line |
| `net` | number | Net balance movement of all changes (positive adds to the balance) |
| `lopDays` | number | Total quarter days that would become LOP |
| `warnings` | object[] | `{ day, half: "first" or "second", count, limit }`: days that already have `count` other people of the same role off against a daily `limit`. Informational, never blocks a save |
| `fingerprint` | string | 16 hex characters, to be echoed back on save |
| `balance` | number | Usable balance now: ledger sum minus days held by waiting requests |
| `balanceAfter` | number | `balance + net` |
| `net_text` | string | `net` formatted in quarter days with a real minus sign (U+2212) for negatives and no plus sign, e.g. `1`, `−1.5` |

When the leave tables do not exist, the response is `changes: []`, `net: 0`, `lopDays: 0`, `warnings: []`, `balance: 0`, `balanceAfter: 0`, `net_text: "0"` and the fingerprint `4f53cda18c2baa0c`.

### Example

Request (taken before scheduled change 57 from the `GET /api/roster` example existed; a second `create` for the same person is refused while one is pending):

```json
{ "kind": "create", "userId": 101, "toPattern": 3, "start": "2027-01-04" }
```

Response:

```json
{
  "changes": [
    { "leave_id": "LV-10452", "day": "2027-01-04", "half": "full", "action": "deduct", "leave": 1, "lop": 0, "text": "Mon, 4 Jan 2027 becomes a working day, deducted" },
    { "leave_id": "LV-10452", "day": "2027-01-05", "half": "full", "action": "give_back", "leave": 1, "lop": 0, "text": "Tue, 5 Jan 2027 becomes a week-off, given back" },
    { "leave_id": "LV-10452", "day": "2027-01-06", "half": "full", "action": "give_back", "leave": 1, "lop": 0, "text": "Wed, 6 Jan 2027 becomes a week-off, given back" }
  ],
  "net": 1,
  "lopDays": 0,
  "warnings": [{ "day": "2027-01-04", "half": "first", "count": 5, "limit": 5 }],
  "fingerprint": "9f2c41a7be03d58e",
  "balance": 5.5,
  "balanceAfter": 6.5,
  "net_text": "1"
}
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `roster_set` off for the caller's role | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 400 | `kind` missing or not one of the three; for `create`: bad `userId`, bad `toPattern` or invalid `start`; for `edit`: bad `toPattern` or invalid `start` | `Invalid request.` |
| 404 | `edit` or `cancel` with an `id` that is invalid, unknown, cancelled or already started (`effective_from <= today`) | `This change has already started or was cancelled.` |
| 404 | Target person does not exist or is PCG-only | `That person isn’t on the CX roster.` |
| 403 | TL acting on someone outside their team, or on themselves | `Forbidden. You can only change people who report to you.` |
| 400 | A scheduling rule above fails | The message in the table above |

For `edit` and `cancel`, the scheduled row is looked up before the team-scope check, so an unknown id answers `404` even for a caller who could not edit its owner.

### Side effects and concurrency

None: no writes. The fingerprint is a SHA-256 of the list of leave changes (`[leave_id, day, action, leave, lop]` per change), truncated to 16 hex characters. It depends **only on the leave changes**, not on the user, the target type or the date, so every change that affects no leave has the same fingerprint (`4f53cda18c2baa0c`). Its job is to detect that leave data moved between preview and save, not to authenticate the preview.

---

## POST /api/roster/assignments

Schedule a roster type change for one person.

**Access.** Skill `roster:manage:access`, rule `roster_set`, team scope (admin: anyone; TL: own team, not self).

**Order of checks.** Actor → `roster_set` → body shape (`Invalid request.`) → `expectedFingerprint` present (`Preview the change first.`) → team scope → transaction: row lock on the person, plan recomputed, business validation, fingerprint comparison, insert.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | The person |
| `toPattern` | id | yes | An existing type with `rotates` not false |
| `start` | `YYYY-MM-DD` | yes | A Monday, tomorrow or later, at most today + 365 days |
| `reason` | string | yes | Trimmed, 1 to 500 characters. Checked inside the transaction, so a missing reason answers `A reason is required.` |
| `expectedFingerprint` | string | yes | The `fingerprint` from the matching preview. Any string passes the presence check; the value is compared after the plan is recomputed |

```json
{ "userId": 101, "toPattern": 3, "start": "2027-01-04", "reason": "Shift swap agreed with team", "expectedFingerprint": "9f2c41a7be03d58e" }
```

### Response

```json
{ "id": 57 }
```

`id` is the new scheduled change's id (number), the same id later shown in `GET /api/roster` `scheduled[].id`.

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `roster_set` off for the role | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 400 | `userId` or `toPattern` is not an id, or `start` is not a real `YYYY-MM-DD` date | `Invalid request.` |
| 400 | `expectedFingerprint` is not a string | `Preview the change first.` |
| 404 | Target not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Target outside the caller's team (TL), or the TL themselves | `Forbidden. You can only change people who report to you.` |
| 400 | Reason longer than 500 characters | `Keep the reason under 500 characters.` |
| 400 | `toPattern` is not an existing rotating type | `Unknown roster type.` |
| 400 | Empty reason | `A reason is required.` |
| 400 | Start not after today | `The change must start tomorrow or later. Past days never change.` |
| 400 | Start more than 365 days ahead | `A change can be scheduled up to 12 months ahead.` |
| 400 | Start is not a Monday | `The rotation moves on Mondays, so a change must start on a Monday.` |
| 400 | `toPattern` equals the type they would already be on that week | `That’s already the type they’ll be on that week. Pick a different one.` |
| 400 | The person already has a scheduled change | `This person already has a scheduled change. Edit or cancel it first.` |
| 409 | The recomputed leave changes no longer match `expectedFingerprint` | `Leave changed since you previewed, review again.` |
| 409 | Unique index `uq_roster_assign_active_day` violated (defensive; the checks above normally catch it first) | `A change already exists for that date.` |

### Side effects

All in one transaction, serialised per person by `SELECT ... FOR UPDATE` on the `users` row:

1. Inserts one `roster_assignments` row: `user_id`, `pattern_id = toPattern`, `effective_from = start`, `reason`, `set_by_user_id = caller`. `set_at` and `updated_at` default to now.
2. Applies the leave recalculation (see [How a pattern change recalculates leave](#how-a-pattern-change-recalculates-leave)) with the label `Pattern change: Type {toPattern} from {Day, D Mon YYYY}`.
3. Writes audit action `roster_pattern_scheduled`.

No notification is created. Nothing changes on the grid until the start date arrives, except any leave lines and ledger entries from step 2, which take effect immediately.

### Idempotency and concurrency

Not idempotent. Repeating a successful request answers `400 That’s already the type they’ll be on that week. Pick a different one.` (the first call's row now makes that the type for the week), not a duplicate. Two concurrent requests for the same person are serialised; the loser fails the "already has a scheduled change" or "already the type" check. `409 Leave changed since you previewed` is the signal to call preview again and resubmit with the new fingerprint.

---

## PATCH /api/roster/assignments/{id}

Edit a scheduled change: its type, start date and reason. `{id}` is `scheduled[].id`.

**Access.** Skill `roster:manage:access`, rule `roster_set`, team scope against the row's owner.

**Order of checks.** Actor → `roster_set` → look up the scheduled row (`404`) → team scope → body shape and reason (`400`) → fingerprint present (`400`) → transaction: lock, plan, version and business checks, fingerprint comparison, update.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `toPattern` | id | yes | An existing rotating type |
| `start` | `YYYY-MM-DD` | yes | Same rules as create. May equal the current start |
| `reason` | string | yes | Replaces the previous reason. 1 to 500 characters |
| `expectedUpdatedAt` | string (ISO timestamp) | yes | The row's `updated_at` as last read. Compared by millisecond value |
| `expectedFingerprint` | string | yes | From a preview with `kind: "edit"` |

```json
{
  "toPattern": 2, "start": "2027-01-11", "reason": "Moved by a week at the agent's request",
  "expectedUpdatedAt": "2026-12-10T08:15:22.114Z", "expectedFingerprint": "4f53cda18c2baa0c"
}
```

### Response

```json
{ "ok": true }
```

The new `updated_at` is not returned. Re-read `GET /api/roster` before another edit.

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `roster_set` off | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 404 | `{id}` is not a valid id, does not exist, is cancelled, or `effective_from <= today` | `This change has already started or was cancelled.` |
| 404 | Row's owner is not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Row's owner is outside the caller's team (TL), or is the TL | `Forbidden. You can only change people who report to you.` |
| 400 | `start` not a real date, `toPattern` not an id, or empty `reason` | `Pick a roster type, a start date from tomorrow, and give a reason.` |
| 400 | `expectedFingerprint` is not a string | `Preview the change first.` |
| 400 | Reason longer than 500 characters | `Keep the reason under 500 characters.` |
| 400 | `toPattern` not an existing rotating type | `Unknown roster type.` |
| 400 | `expectedUpdatedAt` missing or empty | `Reload the page and try again.` |
| 409 | `expectedUpdatedAt` differs from the row's `updated_at` | `This change was edited by someone else. Reload and try again.` |
| 400 | A scheduling rule fails (start date, Monday, same type, another scheduled change) | Same messages as for create. The "already has a scheduled change" rule excludes the row being edited |
| 409 | Leave changes differ from `expectedFingerprint` | `Leave changed since you previewed, review again.` |
| 409 | Unique index violation (defensive) | `A change already exists for that date.` |

Inside the transaction the order is: reason length, unknown type, row still future (`404`), `expectedUpdatedAt` present, `expectedUpdatedAt` matches, scheduling rules, fingerprint.

### Side effects

One transaction, row-locked per person:

1. Updates the `roster_assignments` row: `pattern_id`, `effective_from`, `reason`, `set_by_user_id = caller`, `updated_at = NOW()`. `set_at` is unchanged. The previous type, date and reason are overwritten and are **not** copied into the audit detail.
2. Leave recalculation from the earlier of the old and new start dates, labelled `Scheduled change edited: Type {toPattern} from {Day, D Mon YYYY}`.
3. Audit action `roster_pattern_edited`.

No notification.

### Idempotency and concurrency

Optimistic locking on `updated_at`. Repeating a successful PATCH fails with the `409 This change was edited by someone else` message because `updated_at` has moved on. It is not safely retryable without a fresh read.

---

## DELETE /api/roster/assignments/{id}

Cancel a scheduled change. The rotation carries on as if it had never been scheduled and any leave it moved is put back.

**Access.** As for `PATCH`.

**Order of checks.** Actor → `roster_set` → look up the row (`404`) → team scope → reason (`400`) → fingerprint present (`400`) → transaction: lock, plan, fingerprint comparison, cancel.

### Request body

A JSON body is required even though the method is DELETE.

| Field | Type | Required | Notes |
|---|---|---|---|
| `reason` | string | yes | 1 to 500 characters |
| `expectedFingerprint` | string | yes | From a preview with `kind: "cancel"` |

```json
{ "reason": "Agent no longer needs the change", "expectedFingerprint": "4f53cda18c2baa0c" }
```

### Response

```json
{ "ok": true }
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `roster_set` off | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 404 | `{id}` invalid, unknown, already cancelled, or already started | `This change has already started or was cancelled.` |
| 404 | Owner not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Owner outside the caller's team, or the TL themselves | `Forbidden. You can only change people who report to you.` |
| 400 | Empty reason | `A reason is required.` |
| 400 | `expectedFingerprint` is not a string | `Preview the change first.` |
| 400 | Reason longer than 500 characters | `Keep the reason under 500 characters.` |
| 409 | Leave changes differ from `expectedFingerprint` | `Leave changed since you previewed, review again.` |

### Side effects

One transaction, row-locked per person:

1. `roster_assignments`: sets `cancelled_at = NOW()`, `cancelled_by_user_id = caller`, `cancel_reason = reason`. The row is kept.
2. Leave recalculation from the cancelled row's start date, labelled `Scheduled change cancelled (from {Day, D Mon YYYY})`.
3. Audit action `roster_pattern_cancelled`.

No notification.

### Idempotency and concurrency

Not idempotent: a second call answers `404 This change has already started or was cancelled.` There is no `expectedUpdatedAt` check on cancel, so a cancel applies to whatever version of the row exists; the fingerprint is what guards against stale leave data.

---

## PUT /api/roster/channels

Replace one person's work channels with exactly the list supplied.

**Access.** Skill `roster:manage:access`, rule `roster_set`, team scope (admin: anyone; TL: own team, not self).

**Order of checks.** Actor → `roster_set` → body shape → team scope → transaction.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | |
| `channels` | string[] | yes | Each entry must be exactly one of `Chats`, `Calls`, `Emails`, `ORM`. `[]` clears all channels. Duplicates are removed. No other length limit |

```json
{ "userId": 101, "channels": ["Chats", "Emails"] }
```

A missing or non-array `channels` is rejected rather than treated as empty, so a malformed request can never clear someone's channels.

### Response

```json
{ "ok": true }
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `roster_set` off | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 400 | `userId` not an id, `channels` not an array, or any entry not a string from the allowed list (including wrong case) | `Invalid request.` |
| 404 | Target not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Target outside the caller's team, or the TL themselves | `Forbidden. You can only change people who report to you.` |

### Side effects

One transaction, row-locked per person: deletes all `work_channels` rows for the person, inserts one row per distinct channel, writes audit action `roster_channels_set` with `{ channels }`. The audit row is written even when nothing changed. No notification.

### Idempotency and concurrency

Idempotent (replace semantics). There is no version check: two people saving different lists for the same person concurrently are serialised and the last one wins. The roster page sends the full list on every toggle.

---

## GET /api/roster/extra-marks

The dates a person can still be marked as having worked: week-offs from `ROSTER_START` up to and including today, newest first, that have no active mark.

**Access.** Skill `roster:manage:access`, rule `extra_days`, team scope (admin: anyone; TL: own team, not self).

**Order of checks.** Actor → `extra_days` → `userId` → team scope.

### Query parameters

| Param | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | |

### Response

| Field | Type | Notes |
|---|---|---|
| `days` | string[] | `YYYY-MM-DD`, newest first. A date is included when the person's type that day makes it a week-off and there is no non-reversed mark on it. Empty when the person has no roster type yet or no week-off qualifies. Leave is not considered (week-offs carry no leave lines) |

```json
{
  "days": ["2026-12-16", "2026-12-15", "2026-12-11", "2026-12-06", "2026-12-05", "2026-11-29", "2026-11-23", "2026-11-18", "2026-11-17", "2026-11-13", "2026-11-12", "2026-11-08", "2026-11-07"]
}
```

(2026-12-10 is absent in this example because it already carries a mark.)

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `extra_days` off for the role | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 400 | `userId` missing or not an id | `Invalid request.` |
| 404 | Target not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Target outside the caller's team, or the TL themselves | `Forbidden. You can only change people who report to you.` |

### Side effects

None (read-only). The list is computed from the current assignment anchors and the active marks at request time.

---

## POST /api/roster/extra-marks

Mark a week-off as an extra day worked. The balance is credited **immediately**; there is no approval step.

**Access.** Skill `roster:manage:access`, rule `extra_days`, team scope (admin: anyone; TL: own team, not self).

**Order of checks.** Actor → `extra_days` → body shape → team scope → business validation → insert.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | |
| `day` | `YYYY-MM-DD` | yes | Today or earlier, on or after `2026-11-01`, and a week-off for this person on that date |
| `half` | `full`, `first` or `second` | no | Defaults to `full` when absent or `null`. Case-sensitive. Any other value is `400 Invalid request.` |
| `reason` | string | yes | Trimmed, 1 to 500 characters |

```json
{ "userId": 102, "day": "2026-11-29", "half": "full", "reason": "Called in for the weekend backlog" }
```

### Response

```json
{ "ok": true }
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `extra_days` off | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 400 | `userId` not an id, `day` not a real date, or `half` not one of the three values | `Invalid request.` |
| 404 | Target not on the CX roster | `That person isn’t on the CX roster.` |
| 403 | Target outside the caller's team, or the TL themselves | `Forbidden. You can only change people who report to you.` |
| 400 | Empty reason | `A reason is required.` |
| 400 | Reason longer than 500 characters | `Keep the reason under 500 characters.` |
| 400 | `day` is after today | `Only today or past week-offs can be marked.` |
| 400 | `day` is before 2026-11-01 | `The roster starts on 1 Nov 2026, so earlier days can’t be marked.` |
| 400 | `day` is not a week-off for the person (including when they have no roster type) | `That day is not a week-off for this person.` |
| 400 | An active mark already exists for that person and day (any half) | `This person already has an extra day on that date.` |
| 409 | Unique index `uq_roster_extra_active` violated by a concurrent request | `This person already has an extra day on that date.` |

The validation checks run in the order listed (reason, length, future, before start, not a week-off, duplicate).

### Side effects

One transaction:

1. Inserts a `roster_extra_marks` row: `user_id`, `day`, `half`, `marked_by_user_id = caller`, `status` defaults to `marked`. The stored `reason` is the caller's reason; when `day` is in an earlier month than today, ` · Worked on {day}, added in {Month YYYY}` is appended.
2. If the leave tables exist, appends one `leave_ledger` row: `entry_type = 'Extra day worked'`, `amount = +1` (full) or `+0.5` (first or second half), `leave_id = NULL`, `created_by_user_id = caller`, and a description such as `Extra day worked: Sun, 29 Nov 2026. Worked on 2026-11-29, added in December 2026` (half-day form: `Extra day worked, first half: Sun, 6 Dec 2026`). If the leave tables do not exist the mark is still saved but **no credit is ever issued** (nothing backfills it later).
3. Audit action `roster_extra_marked` with `{ day, half, reason, credited }`. `credited` is the amount that would be credited (1 or 0.5) even when step 2 was skipped, and `reason` is the caller's text without the earlier-month note.

The grid then shows the day as `extra`. No notification. No endpoint reverses a mark: the `reversed_at` column is honoured by readers (grid, payroll, listing) but nothing in the API sets it.

### Idempotency and concurrency

Not idempotent: a repeat answers `400 This person already has an extra day on that date.` (or `409` with the same text if two requests race). The duplicate check and the week-off check read outside the transaction and there is no per-person row lock, so the unique index is the real guard.

---

## POST /api/roster/reporting-lines

Set the single team lead an agent reports to, effective today. Admins only.

**Access.** Skill `roster:manage:access`, rule `role_change`, and the caller's role must be `admin`. The in-handler admin check (`Only admins can change team leads.`) is effectively unreachable at present, because the only role for which `role_change` can be on is admin.

**Order of checks.** Actor → `role_change` → admin check → body shape → both users exist and are active on CX → business validation → no-op check → write.

### Request body

| Field | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | The agent. Must have role `agent`, status `active`, not PCG-only |
| `tlUserId` | id | yes | The new team lead. Must have role `tl`, status `active`, not PCG-only |
| `reason` | string | yes | Trimmed, 1 to 500 characters |

```json
{ "userId": 102, "tlUserId": 31, "reason": "Moving to the evening team" }
```

### Response

```json
{ "ok": true }
```

When the person already reports to that team lead as of today, nothing is written or logged and the response is:

```json
{ "ok": true, "unchanged": true }
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 403 | `role_change` off for the role | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| 403 | Caller is not an admin | `Only admins can change team leads.` |
| 400 | `userId` or `tlUserId` is not an id | `Invalid request.` |
| 404 | Either user is missing, not `active`, or PCG-only | `Both people must be active on the CX roster.` |
| 400 | Empty reason | `A reason is required.` |
| 400 | Reason longer than 500 characters | `Keep the reason under 500 characters.` |
| 400 | Caller is changing their own record (`userId` is the caller) | `Nobody changes their own team lead.` |
| 400 | `userId` is not an agent | `Only agents report to a team lead.` |
| 400 | `tlUserId` is not a `tl` | `Pick a team lead.` |
| 400 | `userId` equals `tlUserId` | `Nobody can be their own team lead.` (not reachable: an agent cannot also be a TL, so an earlier check fires) |

The validation messages are produced in the order shown from `Nobody changes their own team lead.` downwards, after the reason checks.

### Side effects

1. Upserts `reporting_lines (user_id, tl_user_id, effective_from = today)` with `ON CONFLICT (user_id, effective_from) DO UPDATE`. A second change on the same day overwrites that day's row; earlier-dated history is kept. Effect is immediate and forward-looking: from today the new team lead controls the person's roster, and the previous one loses edit rights.
2. Audit action `roster_team_lead_changed` with `{ from, to, reason }` (`from` is the previous team lead's user id as of today, or `null`).
3. The write and the audit row are **separate statements, not one transaction**.

Existing scheduled changes, extra marks and leave are not touched. No notification.

### Idempotency and concurrency

Idempotent for the same target team lead (returns `unchanged`). Validation, including the reason, still runs first, so an "unchanged" request without a reason answers `400`. There is no row lock or version check; concurrent changes for one person are last-writer-wins.

---

## GET /api/roster/statement

One person's leave balance statement: ledger entries, newest first, with the running balance after each.

**Access.** Skill `roster:view:access`. No Permissions rule is evaluated. Admin: anyone. TL: themselves and people whose current team lead they are. Everyone else (quality, and agents if granted the skill): themselves only.

**Order of checks.** Actor → `userId` → target exists and is on CX → scope.

### Query parameters

| Param | Type | Required | Notes |
|---|---|---|---|
| `userId` | id | yes | |

### Response

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `balance` | number | Sum of all ledger amounts, in days. **Does not subtract days held by waiting requests** |
| `held` | number | Leave days currently held by waiting requests (`In process`, `Pending for approval`, `Auto-rejected`) |
| `heldRequests` | object[] | `{ leave_id, start_date, end_date, status, charge }` for the held days, ordered by start date |
| `entries` | object[] | At most the **300 most recent** ledger lines, newest first |
| `entries[].id` | string | The ledger row id (bigserial, returned as text by the driver) **[verify]** |
| `entries[].at` | string | IST local time `YYYY-MM-DDTHH:MM`, no offset suffix |
| `entries[].type` | string | `entry_type`, e.g. `Opening balance`, `Extra day worked`, `Pattern change recalculation` |
| `entries[].description` | string | |
| `entries[].leaveId` | string or null | |
| `entries[].amount` | number | Signed, quarter days |
| `entries[].balance` | number | Running balance after this entry, computed over the person's whole ledger (not only the 300 returned) |

```json
{
  "name": "Asha Verma",
  "balance": 6.5,
  "held": 1,
  "heldRequests": [
    { "leave_id": "LV-10477", "start_date": "2026-12-28", "end_date": "2026-12-28", "status": "Pending for approval", "charge": 1 }
  ],
  "entries": [
    { "id": "1043", "at": "2026-12-10T14:32", "type": "Extra day worked", "description": "Extra day worked: Sun, 6 Dec 2026", "leaveId": null, "amount": 1, "balance": 6.5 },
    { "id": "1002", "at": "2026-11-01T09:00", "type": "Opening balance", "description": "Opening balance", "leaveId": null, "amount": 5.5, "balance": 5.5 }
  ]
}
```

When the leave tables do not exist the response has a different, shorter shape:

```json
{ "name": "Asha Verma", "balance": 0, "entries": [] }
```

### Errors

| Status | Trigger | `error` |
|---|---|---|
| 401, 403, 503, 500 | As for every route | See `GET /api/roster` |
| 400 | `userId` missing or not an id | `Invalid request.` |
| 404 | Target does not exist or is PCG-only | `That person isn’t on the CX roster.` |
| 403 | Caller is not allowed to see this person's balance | `Forbidden. You can only see your own team’s balances.` |

The target's `status` is not checked, so statements for inactive users can be read by anyone with scope. Existence is checked before scope, so a `404` versus `403` reveals whether a user id is on the CX roster to any holder of the view skill.

### Side effects

None (read-only).

---

## How a pattern change recalculates leave

Used by create, edit and cancel of a scheduled change, and previewed by `POST /api/roster/assignments/preview`.

1. Take the person's non-cancelled assignment rows, apply the proposed change (add, replace or remove the scheduled row), and compute their type for each date.
2. Look at the person's requests with `end_date >= from` (`from` is the change's start date, or the earlier of old and new start for an edit) whose status is `Approved`, `Auto-approved` or `Taken`, plus, when `leave_events` exists, the waiting statuses `In process`, `Pending for approval` and `Auto-rejected`.
3. For each day in those requests: a charged day that becomes a week-off is **given back**; a day that becomes a working day and is not fully charged is **deducted**. People with no roster type on that date are left alone.
4. Give-backs are applied first. Deductions then draw down the balance until it reaches the negative limit (`leave_settings.negative_limit`, default `-2`); the remainder becomes LOP. A `lop`-type request is always LOP.
5. Result: `changes[]`, `net` (give-backs minus deductions that hit the balance), `lopDays`, plus `warnings` (daily-limit warnings from `limits_by_role`, per role and half-day, counted across the whole CX team; QA and admins never warn).

On save (`applyReconciled`, inside the transaction):

| Change | `leave_days` | `leave_ledger` |
|---|---|---|
| `give_back` | Sets `state = 'cancelled'` on the day's non-cancelled lines (leave and LOP) | If `leave > 0` and the request is approved/taken: appends `Pattern change recalculation` with `amount = +leave` |
| `deduct` | Inserts or revives `leave` and `lop` lines as `upcoming` with the charged amounts (adds to an existing part-charged line) | If `leave > 0` and the request is approved/taken: appends `Pattern change recalculation` with `amount = -leave` |

Ledger descriptions read `{label}. {text}.` for example `Pattern change: Type 3 from Mon, 4 Jan 2027. Tue, 5 Jan 2027 becomes a week-off, given back.` Requests that are only waiting get their day lines updated (their held days move) but no ledger line, because the ledger moves when they are approved. `leave_ledger` is append-only, so corrections are new lines.

## Audit actions

Written to `hrms_audit (actor_user_id, action, target_user_id, detail)`.

| `action` | Written by | `target_user_id` | `detail` |
|---|---|---|---|
| `roster_pattern_scheduled` | POST assignments | `userId` | `{ toPattern, start, reason, leaveChanges, net }` |
| `roster_pattern_edited` | PATCH assignments | the row's user | `{ id, toPattern, start, reason, leaveChanges, net }` |
| `roster_pattern_cancelled` | DELETE assignments | the row's user | `{ id, reason, leaveChanges, net }` |
| `roster_channels_set` | PUT channels | `userId` | `{ channels }` |
| `roster_extra_marked` | POST extra-marks | `userId` | `{ day, half, reason, credited }` |
| `roster_team_lead_changed` | POST reporting-lines | `userId` | `{ from, to, reason }` |

`leaveChanges` is the number of per-day changes applied and `net` the net balance movement in days. The preview, `GET` endpoints and the statement write nothing.

## Gotchas for client authors

- The calendar anchor is the `date` query parameter, and it comes back as `anchor`.
- `people[].canEdit` is true if the viewer may use *either* pattern/channel changes *or* extra marks on that person. Gate individual buttons on `can.pattern` and `can.extra` as well.
- Save calls need the `fingerprint` from a preview for the same change. For a change that touches no leave, it is the constant `4f53cda18c2baa0c`.
- For `PATCH`, pass back the `scheduled[].updated_at` you last read, then refetch the roster before editing again.
- A request body of literal `null` returns `500`, not `400`. Always send an object.
- All mutating endpoints answer `{ "ok": true }` (or `{ "id": n }` for create) with HTTP 200; the page must re-fetch `GET /api/roster` to see the result.
- The statement endpoint returns a shorter object when the leave tables are missing; do not rely on `held` and `heldRequests` being present.
