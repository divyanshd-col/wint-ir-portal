# Leave requests API (self-service)

The person's own side of leave: the Home summary, applying, the 5-minute window, editing, cancelling, sending an auto-rejected request to the TL, the preview, the apply calendar and the statement. Approvals and "apply on behalf" are in [leave-approvals.md](./leave-approvals.md). Auth, access layers, the error shape, date and amount formats and idempotency are in [README.md](./README.md); this file does not repeat them.

Read from: `app/api/leave/{me,requests,requests/[id],preview,calendar,statement}/route.ts`, `lib/leave-api.ts`, `lib/leave-requests.ts`, `lib/leave-views.ts`, `lib/leave-rules.ts`, `lib/leave.ts`, `lib/leave-server.ts`, and the callers in `components/hrms/leave/*`. **[verify]** marks anything not confirmed in code.

| Endpoint | Section |
| --- | --- |
| `GET /api/leave/me` | [Home summary](#get-leave-me) |
| `GET /api/leave/requests` | [My requests](#get-leave-requests) |
| `POST /api/leave/requests` | [Apply](#post-leave-requests) |
| `GET /api/leave/requests/{id}` | [One request](#get-leave-requests-id) |
| `PATCH /api/leave/requests/{id}` | [Edit](#patch-leave-requests-id) |
| `POST /api/leave/requests/{id}` | [Cancel or send to TL](#post-leave-requests-id) |
| `POST /api/leave/preview` | [Preview](#post-leave-preview) |
| `GET /api/leave/calendar` | [Apply calendar](#get-leave-calendar) |
| `GET /api/leave/statement` | [Statement](#get-leave-statement) |

Shared definitions used below: [apply input](#apply-input) · [apply errors](#apply-errors) · [preview object](#preview-object) · [request object](#request-object) · [statuses](#statuses) · [what happens after the 5 minutes](#decision-window).

> **Doc note.** The brief for this file listed "POST actions: cancel, edit, send-to-TL". In the code **edit is `PATCH`**, and `POST` accepts only `cancel` and `send_to_tl`. `GET /api/leave/requests/{id}` (detail) also exists. All are documented here.

---

## Shared definitions

<a id="apply-input"></a>

### Apply input

The body of apply, edit, preview and (with `userId`) the on-behalf calls. Built by `applyInputFrom` in `lib/leave-api.ts`, validated by `validateApplyInput` in `lib/leave-requests.ts`.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `start` | string `YYYY-MM-DD` | yes | A real calendar date, IST. A non-string (array, object, number) counts as `''`. Must be today or later, except on behalf (see leave-approvals.md). |
| `end` | string `YYYY-MM-DD` | no | Missing or `null`: the request is one day (`end = start`). Not before `start`. A non-string that is not null/undefined counts as `''` and fails. |
| `startHalf` | `'full' \| 'first' \| 'second'` | no, default `'full'` | See half-day table in [README 6.3](./README.md#63-half-day-encoding). |
| `endHalf` | `'full' \| 'first' \| 'second'` | no, default `'full'` | **Does not default to `startHalf`.** For one day it must equal `startHalf`. |
| `reason` | string | yes for apply and edit, not used by preview | Trimmed; 1 to 500 characters. On cancel and send-to-TL it is optional. |
| `excludeLeaveId` | string | preview only, optional | The request being edited, so it does not clash with itself. Ignored unless it is the caller's own request. |

Unknown fields are ignored. A body that is not JSON is read as `{}`.

<a id="apply-errors"></a>

### Apply errors (apply, edit, preview, on-behalf)

These come from `computeRequest` (`lib/leave-requests.ts`). The order below is the order the checks run, so it is also the precedence when several things are wrong. In `createRequest` and `editRequest` the **reason checks run first**, before any date check.

| # | Status | Message | Trigger |
| --- | --- | --- | --- |
| 0 | 400 | `A reason is required.` | apply, edit: reason empty after trimming. (Preview has no reason.) |
| 0 | 400 | `Keep the reason under 500 characters.` | apply, edit: more than 500 characters |
| 1 | 404 | `Person not found.` | the person's row is gone (not reachable in normal use) |
| 2 | 403 | `Leave is for agents, team leads and QA.` | the person is not active, or their role is not `agent`, `tl` or `quality`. **An admin calling these own-leave routes gets this**, because admins have no leave. |
| 3 | 403 | `Your last days are entered, so you can’t apply for new leave.` | the person has `last_day_team` set (own apply, edit, preview) |
| 4 | 409 | `Leave rules aren’t set up yet (<keys>). Ask an admin.` | one or more of `threshold_1, threshold_2, max_length, notice_band_1_length, notice_band_1_days, notice_band_2_length, notice_band_2_days, notice_band_3_days` is missing, not a number or negative in `leave_settings`. `<keys>` is a comma-separated list. |
| 5 | 400 | `Pick a start and an end date.` | `start` or `end` is not a real `YYYY-MM-DD` date |
| 5 | 400 | `The end date can’t be before the start date.` | `end < start` |
| 5 | 400 | `You can’t apply for past dates. If you were absent, your TL adds it.` | `start` is before today (IST) |
| 5 | 400 | `Choose a full day, the first half or the second half.` | a half is not one of the three values |
| 5 | 400 | `For one day, pick full day, first half or second half.` | one day and `startHalf !== endHalf` |
| 5 | 400 | `A longer leave can start on the second half of its first day and end on the first half of its last day.` | several days and `startHalf === 'first'` or `endHalf === 'second'` |
| 6 | 409 | `You already have a request on those dates (LV-10440).` | another request of the person overlaps these dates in status *Approved*, *Auto-approved*, *Taken*, *In process*, *Pending for approval* or *Auto-rejected* (any overlap, even a different half of the same day). The edited request itself is excluded. |
| 7 | 409 | `You have no roster type yet. Ask your TL.` | no roster assignment exists for the person |
| 8 | 400 | `Those days are all week-offs, so there is nothing to apply for.` | every day in the range is a week-off, or before the person's roster starts |

Plus the generic ones: `401`, `403 Forbidden. Missing skill: …`, `403` Permissions message for `own`, `503`, `500` ([README 4](./README.md#4-errors)).

<a id="preview-object"></a>

### Preview object

Returned by `POST /api/leave/preview` and (with four extra fields) `POST /api/leave/apply-on-behalf/preview`. Everything is computed by `computeRequest`; nothing is saved.

| Field | Type | Meaning |
| --- | --- | --- |
| `days` | `{ day, half, weight }[]` | The working days the request covers (week-offs and no-roster days are left out). `weight` is `1` or `0.5`, **the part of the day requested, not the charge** (the leave/LOP split is not in this list). |
| `leave` | number | Quarter days that will come from the balance |
| `lop` | number | Quarter days that will be loss of pay (balance exhausted down to the negative limit) |
| `stretch` | integer | Days away in a row: the full days of the request plus week-offs and approved full-day leave touching them. Half days break a stretch. A half-day-only request counts as `1`. |
| `run` | `{ from, to } \| null` | The same stretch as a date range. `null` when the request has no full days. |
| `runParts` | `{ from, to, label }[]` | What makes up `run`, in order. `label` is `This request`, `Week-off` or `Approved leave`. |
| `noticeNeeded` | integer | Days of notice the rules ask for this stretch (notice bands in Controls) |
| `noticeGiven` | integer | Calendar days from today (IST) to `start` (can be `0` or negative on behalf) |
| `outcome` | `'auto_approve' \| 'route' \| 'reject'` | What the system would do at the end of the 5 minutes |
| `deciderText` | string | `The system, after the 5 minutes`, `Your TL (<name>)`, `An admin`, `Rejected automatically (you can send it to your TL)`. On behalf: `Approved directly` or `An admin`. |
| `why` | string | The reason for the outcome (for a reject, the reject note) |
| `balance` | number | Ledger balance now |
| `held` | number | Days held by other waiting requests (the request being edited is excluded) |
| `available` | number | `balance - held` in quarters |
| `balanceAfter` | number | `available - leave` in quarters |
| `fullHalves` | `{ day, half, count, limit }[]` | Day-halves where the daily limit for the person's role is already reached. `half` is `first` or `second`. Empty on behalf by an admin. |
| `lopWarning` | string \| null | Ready-made sentence when `lop > 0` |
| `rejectCode` | `'short_notice' \| 'full' \| 'too_long' \| null` | Set only when `outcome` is `reject` |
| `tooLong` | boolean | `stretch > maxLength` |
| `maxLength` | integer | The `max_length` setting |
| *(on behalf only)* `behalf` | `'tl' \| 'admin' \| null` | Who is applying for the person |
| *(on behalf only)* `direct` | boolean | `true` when an admin applies: approved straight away |
| *(on behalf only)* `slow` | boolean | `true` when a TL applies for today, a past date or with short notice: goes straight to an admin |
| *(on behalf only)* `personName` | string | The person's name |

`outcome: "reject"` is still HTTP `200`. The preview never fails because the request *would* be rejected; it fails only for the [apply errors](#apply-errors).

<a id="request-object"></a>

### Request object

A row of `leave_requests` as returned in `request` by the detail endpoint and by approvals (`ReqRow` in `lib/leave-requests.ts`). Dates are `YYYY-MM-DD`, instants ISO-8601 UTC.

| Field | Type | Meaning |
| --- | --- | --- |
| `leave_id` | string | `LV-10453` |
| `user_id` | integer | Whose leave it is |
| `type` | `'leave' \| 'lop' \| 'extra'` | `lop` when no day comes from balance, else `leave`. `extra` is never written by these routes. |
| `status` | string | See [statuses](#statuses) |
| `applied_at` | instant | When it was applied. **Reset by an edit.** The queue order uses it. |
| `reason` | string \| null | The applicant's reason, trimmed |
| `start_date`, `end_date` | date | |
| `start_half`, `end_half` | half | |
| `with_level` | `'tl' \| 'admin' \| null` | Who it waits with while *Pending for approval* |
| `with_since` | instant \| null | When it reached that level |
| `reject_code` | `'short_notice' \| 'full' \| 'too_long' \| null` | Why the system rejected it |
| `reject_note` | string \| null | The sentence shown to the person |
| `cancel_deadline` | instant \| null | 11:59 pm IST on the day of an auto-rejection |
| `holds_spot` | boolean | Whether it counts towards the daily limit. `false` for a `full` auto-rejection until someone approves it. |
| `sent_to_tl` | boolean | The person sent an auto-rejected request to a human |
| `window_ends_at` | instant \| null | End of the 5-minute window; `null` for requests that skip it |
| `stretch_days` | integer \| null | Days away in a row, recorded when it was decided |
| `applied_by_user_id` | integer \| null | Set when a TL or an admin applied for the person |

<a id="statuses"></a>

### Statuses

| Status | Meaning | Days held (reduce available) | Moves on when |
| --- | --- | --- | --- |
| `In process` | The 5-minute window. The person can edit or cancel. | yes | `window_ends_at` passes: the sweep decides it |
| `Pending for approval` | With a TL (`with_level: tl`) or an admin | yes | an approver approves, rejects or forwards; the person edits or cancels |
| `Auto-rejected` | The system rejected it (`reject_code`). The person can cancel it or send it to their TL. | yes, until the deadline | person acts, or `cancel_deadline` passes (becomes *Auto-cancelled*) |
| `Approved` | A person approved. Ledger debit posted. | no (it is in the ledger) | `end_date` passes: *Taken* |
| `Auto-approved` | The system approved after the window. Ledger debit posted. | no | `end_date` passes: *Taken* |
| `Taken` | The leave has been taken (`end_date` before today IST) | no | final |
| `Rejected` | A person rejected it | no | final |
| `Cancelled` | The person cancelled it | no | final |
| `Auto-cancelled` | The system cancelled it: the rules changed or the dates became invalid during the window, or an auto-rejection reached its deadline | no | final |
| `Cancelled (exit)` | Cancelled because the person's last day in the team falls before it ends (People management, leave-admin.md) | no | final |

`Applied` is allowed by the database check but no endpoint here writes it. The statuses whose days are held (`HELD_STATUSES`) are exactly `In process`, `Pending for approval` and `Auto-rejected`. The `LIVE_STATUSES` (days already in the ledger) are `Approved`, `Auto-approved`, `Taken`.

<a id="decision-window"></a>

### What happens after the 5 minutes

Applying saves a request as *In process* with `window_ends_at = applied_at + 5 minutes` (`WINDOW_MINUTES`). Nothing is decided until the window ends. Then `sweepDue` (cron every minute, and every call listed in [README 7.4](./README.md#74-reads-that-write)) runs `finalizeOne`, in the order the requests were applied, one at a time under the decision lock. It **recomputes everything with the current balance, rules and daily counts**, rewrites the day lines (the leave/LOP split can change if the balance moved), then:

| Check, in order | Result |
| --- | --- |
| Part of the request comes from balance **and** notice given is below the notice needed for the stretch | **Auto-rejected**, `reject_code: short_notice`. Pure-LOP requests skip the notice rule. |
| Any covered day-half already has as many people off as the daily limit for the person's role (agents counted across the whole CX team; QA and admins have no limit) | **Auto-rejected**, `reject_code: full`, `holds_spot: false` |
| `stretch > max_length` | **Auto-rejected**, `reject_code: too_long` |
| Otherwise: `stretch > threshold_2` | needs an **admin** (or the TL if Permissions `above_t2` is on for TLs) |
| `stretch > threshold_1` | needs the **TL** (an admin if the person has no TL, the TL may not approve leave, or Approval routing sends leave before the date to an admin) |
| Part of it is LOP | needs a person: the TL (an admin if no TL) |
| It starts today or earlier | needs an **admin** (or the TL if Approval routing "from the date" is `tl`) |
| None of the above | **Auto-approved** |

*Auto-approved*: status set, one ledger line `Leave approved` (negative) if any leave days, event `auto_approved`, notification to the person. *Routed*: status *Pending for approval* with `with_level` and `with_since`, event `sent`, notification to the TL or every active CX admin. *Auto-rejected*: `cancel_deadline` is set to 11:59 pm IST today, event `auto_rejected`, notification to the person; the days stay held until then. If recomputing fails with a `400` or `409` (rules removed, dates now invalid) the request is **auto-cancelled** with the error text and the person is told.

---

<a id="get-leave-me"></a>

## GET /api/leave/me

The Home page summary. Also shared by the other Leave screens (`useMe`).

**Purpose.** Balance, held days, upcoming and in-process requests, what needs action, the current roster type, the next credit and which screens the caller may use.

**Who may call it.**

| Layer | Rule |
| --- | --- |
| Skill | `leave:use:access` **or** `leave:approve:access` (`leaveActor`) |
| Role | any; but an `agent`, `tl` or `quality` whose Permissions `own` is off gets `403` unless they `can.approve` |
| Permissions rule | `own` (as above) |

**Query.** None.

**Request body.** None.

**Success `200`.**

```json
{
  "userId": 1042,
  "ready": true,
  "rulesMissing": [],
  "rulesReady": true,
  "negativeLimit": -2,
  "person": { "name": "Demo Agent", "role": "agent" },
  "roster": { "type": 2, "label": "Type 2", "offWeekdays": [5, 6] },
  "today": "2026-12-17",
  "balance": 6.5,
  "held": 0.5,
  "available": 6,
  "upcoming": [
    { "leave_id": "LV-10452", "status": "Approved", "start_date": "2026-12-21", "end_date": "2026-12-22", "start_half": "full", "end_half": "full", "days": 2 }
  ],
  "inProcess": [
    { "leave_id": "LV-10453", "start_date": "2026-12-30", "end_date": "2026-12-30", "start_half": "second", "end_half": "second", "window_ends_at": "2026-12-17T09:46:12.345Z", "days": 0.5 }
  ],
  "needsAction": [],
  "lopMonth": { "label": "25 Nov – 24 Dec 2026", "approved": 0, "waiting": 0 },
  "nextCredit": { "date": "2027-01-01", "amount": 1.75 },
  "holidays": [{ "day": "2026-12-25", "name": "Christmas Day" }],
  "scheduled": null,
  "can": { "use": true, "approve": false }
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `userId` | integer | The caller |
| `ready` | boolean | `false` when migration 039 is missing: all lists are empty and the numbers are `0` |
| `rulesReady`, `rulesMissing` | boolean, string[] | `rulesReady` is `false` while any rule setting is missing; `rulesMissing` names them. The apply form is closed in that case (apply would answer `409`). |
| `negativeLimit` | number | The `negative_limit` setting, `-2` if unset |
| `person` | `{ name, role }` | |
| `roster` | `{ type, label, offWeekdays }` | The roster type today (`null`, `null`, `[]` if none) |
| `today` | date | IST |
| `balance`, `held`, `available` | number | Quarter days. `available = balance - held`. |
| `upcoming` | array, max 5 | Own requests in status *Approved, Auto-approved, Taken, In process, Pending for approval* whose `end_date >= today`, by `start_date`. `days` is the sum of all non-cancelled day lines, leave plus LOP. |
| `inProcess` | array, max 3 | *In process* requests, newest first, with `window_ends_at` (instant) |
| `needsAction` | array | *Auto-rejected* requests the person must settle: `leave_id, start_date, end_date, reject_note, reject_code, start_half, end_half, cancel_deadline` (instant) |
| `lopMonth` | `{ label, approved, waiting }` | LOP days dated inside the current payroll month (25th to 24th); `approved` counts live statuses, `waiting` counts *In process* and *Pending* |
| `nextCredit` | `{ date, amount }` | The next 1st of a month; `amount` is `yearly_leave_count / 12` or `null` if unset. **Not rounded to a quarter** here, whereas the credit that is posted is `quarter(yearly / 12)` (for a yearly count of 22, this field says `1.8333…`, the ledger gets `1.75`). |
| `holidays` | array, max 3 | The next holidays after today that fall on a working day for this person |
| `scheduled` | `{ type, label, starts_on, set_by } \| null` | The next scheduled roster change |
| `can` | `{ use, approve }` | The caller's actor flags ([README 3.2](./README.md#32-leaveactor-layers-3-and-4)) |

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 401 | `Unauthorized` | no session |
| 403 | `Forbidden. Missing skill: leave:use:access or leave:approve:access` | neither skill |
| 403 | `Forbidden` | no active CX `users` row |
| 403 | Permissions message | agent/tl/quality with `own` off and no approve ability |
| 503 / 500 | see README 4.3 | leave tables missing / other failure |

**Side effects.** When the tables are ready it first runs `sweepDue` ([README 7.4](./README.md#74-reads-that-write)). It writes nothing else.

**Idempotency and concurrency.** Read-only apart from the sweep.

---

<a id="get-leave-requests"></a>

## GET /api/leave/requests

**Purpose.** The caller's own requests, newest first (the "My requests" page).

**Who may call it.** Skill `leave:use:access` only (`leaveActor('leave:use:access')`). Permissions `own` must be on for an agent, TL or QA. A TL holds only `leave:approve:access` by default, so this answers `403 Forbidden. Missing skill: leave:use:access` until the skill is granted. An admin passes (admin bypass) and gets their own list, which is empty.

**Query.**

| Param | Type | Notes |
| --- | --- | --- |
| `status` | string, optional | Exact status text (`Approved`, `Pending for approval`, …). Not validated: an unknown value returns an empty list. An empty value (`?status=`) matches nothing. |

**Request body.** None.

**Success `200`.**

```json
{
  "requests": [
    {
      "leave_id": "LV-10453",
      "type": "leave",
      "status": "In process",
      "applied_at": "2026-12-17T09:41:12.345Z",
      "reason": "Appointment (demo)",
      "start_date": "2026-12-30",
      "end_date": "2026-12-30",
      "start_half": "second",
      "end_half": "second",
      "with_level": null,
      "reject_code": null,
      "reject_note": null,
      "cancel_deadline": null,
      "window_ends_at": "2026-12-17T09:46:12.345Z",
      "leave_days": 0.5,
      "lop_days": 0,
      "tl_name": "Demo TL"
    }
  ]
}
```

| Field | Notes |
| --- | --- |
| row fields | A subset of the [request object](#request-object): `leave_id, type, status, applied_at, reason, start_date, end_date, start_half, end_half, with_level, reject_code, reject_note, cancel_deadline, window_ends_at` |
| `leave_days`, `lop_days` | number. Sums of the day lines of that kind. For *Cancelled, Auto-cancelled, Cancelled (exit), Rejected* the **original** amounts are shown (cancelled lines are counted); for every other status cancelled lines are excluded. The detail endpoint, in contrast, reports `0` for a cancelled request. |
| `tl_name` | string \| null. The name on the person's **latest** reporting line, taken with `ORDER BY effective_from DESC` with no `effective_from <= today` or active-status filter, so a future-dated reporting line already shows here. |

At most **200** rows, ordered `applied_at DESC, leave_id DESC`.

**Errors.** `401`, `403` (skill, Forbidden, Permissions message), `503`/`500`. No endpoint-specific errors. (If only migration 038 is applied and 039 is not, the sweep's query fails on a missing column and the answer is `500`, not `503` **[verify]**.)

**Side effects.** Runs `sweepDue` first (no readiness check).

**Idempotency.** Read-only apart from the sweep.

---

<a id="post-leave-requests"></a>

## POST /api/leave/requests

**Purpose.** Apply for leave. The request waits 5 minutes (editable and cancellable) and is then decided by the system ([after the 5 minutes](#decision-window)).

**Who may call it.** Skill `leave:use:access`; Permissions `own` on for the role; the caller's role must be `agent`, `tl` or `quality` (an admin gets `403 Leave is for agents, team leads and QA.`).

**Query.** None.

**Request body.** The [apply input](#apply-input) with a required `reason`.

```json
{ "start": "2026-12-28", "end": "2026-12-29", "startHalf": "full", "endHalf": "full", "reason": "Family function (demo)" }
```

One half day (note `endHalf` equals `startHalf`):

```json
{ "start": "2026-12-30", "startHalf": "second", "endHalf": "second", "reason": "Appointment (demo)" }
```

**Success `200`.**

```json
{ "id": "LV-10453" }
```

Status `200`, not `201`. The id comes from `leave_id_seq`, so ids are increasing but not gapless (a rolled-back apply still consumes a number).

**Errors.** All the [apply errors](#apply-errors) (400, 403, 404, 409), plus the generic ones. Nothing else is specific to this endpoint.

**Side effects** (one transaction, all or nothing):

| What | Detail |
| --- | --- |
| `leave_requests` row | status `In process`, `type` = `leave` if any day comes from balance else `lop`, `source = 'app'`, `applied_at = now`, `window_ends_at = now + 5 min`, `reason` trimmed |
| `leave_days` rows | one line per charged day and kind (`leave` and/or `lop`), `state = 'upcoming'`, `charge` in quarters. These **hold** the days: `held` goes up, `available` goes down. |
| Ledger | **none yet**. The ledger moves only when the request is approved. |
| `leave_events` | `applied` (actor: the person, text `Applied`, `reason`) and `in_process` (system, `In process for 5 minutes. You can still edit or cancel it.`) |
| Notifications | none at this point |
| Audit (`hrms_audit`) | none. The events above are what the audit log shows. |

**Idempotency and concurrency.** No idempotency key. The applicant's `users` row is locked (`FOR UPDATE`) so two simultaneous applies by the same person run one after the other; the second fails the overlap check with `409 You already have a request on those dates (LV-10453).`. A rejected request does not block re-applying for the same dates (only live and waiting statuses clash).

---

<a id="get-leave-requests-id"></a>

## GET /api/leave/requests/{id}

**Purpose.** One request with its timeline, the day-by-day lines, and what the caller may do with it.

**Who may call it.** Skill `leave:use:access` **or** `leave:approve:access`. Then by scope (`requestDetail`): the **owner**, the **person's TL** (current reporting line, only for an `agent`'s requests), or any **admin**. Anyone else gets `404`, so ids cannot be probed.

**Path.** `id`: the leave id (`LV-10453`). Any string; no format check.

**Query / body.** None.

**Success `200`.**

```json
{
  "request": {
    "leave_id": "LV-10454", "user_id": 1042, "type": "leave", "status": "Pending for approval",
    "applied_at": "2026-12-17T09:41:12.345Z", "reason": "Family function (demo)",
    "start_date": "2026-12-28", "end_date": "2026-12-29", "start_half": "full", "end_half": "full",
    "with_level": "tl", "with_since": "2026-12-17T09:46:13.020Z",
    "reject_code": null, "reject_note": null, "cancel_deadline": null,
    "holds_spot": true, "sent_to_tl": false, "window_ends_at": "2026-12-17T09:46:12.345Z",
    "stretch_days": 4, "applied_by_user_id": null
  },
  "person": { "name": "Demo Agent", "role": "agent" },
  "tlName": "Demo TL",
  "owner": true,
  "leave": 2,
  "lop": 0,
  "days": [
    { "day": "2026-12-28", "kind": "leave", "charge": 1, "half": "full" },
    { "day": "2026-12-29", "kind": "leave", "charge": 1, "half": "full" }
  ],
  "events": [
    { "at": "2026-12-17T09:41:12.400Z", "event": "applied", "text": "Applied", "reason": "Family function (demo)", "actor": "Demo Agent" },
    { "at": "2026-12-17T09:41:12.401Z", "event": "in_process", "text": "In process for 5 minutes. You can still edit or cancel it.", "reason": null, "actor": null },
    { "at": "2026-12-17T09:46:13.050Z", "event": "sent", "text": "Sent to your TL (Demo TL). 4 days away in a row is above 2: needs your TL.", "reason": null, "actor": null }
  ],
  "ownerActions": { "edit": true, "cancel": true, "sendToTl": false },
  "approver": null
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `request` | [request object](#request-object) | |
| `person` | `{ name, role }` | The applicant |
| `tlName` | string \| null | Current TL, only looked up when the applicant's role is `agent` |
| `owner` | boolean | The caller is the applicant |
| `leave`, `lop` | number | Sum of the **non-cancelled** day lines. `0` and `0` for a cancelled, rejected or auto-cancelled request. |
| `days` | array | One entry for **every date from `start_date` to `end_date`**: `{ day, kind, charge, half }`. `kind` is `leave`, `lop`, `leave+lop`, `weekoff`, `cancelled` (had lines, all cancelled) or `none`. `charge` is the day's total in quarters. |
| `events` | array | Oldest first: `{ at, event, text, reason, actor }`. `actor` is the person's name, or `null` when the system acted. See [README 9](./README.md#9-side-effects-and-where-they-are-recorded) for the event codes. |
| `ownerActions` | `{ edit, cancel, sendToTl } \| null` | For the owner only (`null` otherwise). `edit`: status *In process* or *Pending for approval*. `cancel`: a held status, except *Pending* whose date has come, or an approved request starting after today. `sendToTl`: status *Auto-rejected*. |
| `approver` | object \| null | Present only when the caller is **not** the owner (TL of the person, or admin) **and** the request is *Pending for approval*: `{ actions, stretch, fullHalves, why }`. `actions` is `{ approve, reject, forward, approveBlockedWhy?, needsOverLimitOk? }` as `POST /api/leave/approvals/{id}` will enforce it (see leave-approvals.md). **`why` is always `""`** (unused). |

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 404 | `Request not found.` | no such id, **or** the caller is neither owner, the applicant's TL nor an admin |
| 401 / 403 / 503 / 500 | generic | see README |

**Side effects.** Runs `sweepDue` first.

**Idempotency.** Read-only apart from the sweep.

---

<a id="patch-leave-requests-id"></a>

## PATCH /api/leave/requests/{id}

**Purpose.** Edit a request that is still waiting. It goes back through the 5-minute check and **loses its place in the queue**.

**Who may call it.** Skill `leave:use:access`; `own` on; the caller must be the owner (`user_id`); someone else's id is `404`.

**Request body.** The [apply input](#apply-input) with a required `reason`. All fields are replaced (it is not a partial patch): send the full new dates and halves.

```json
{ "start": "2026-12-28", "end": "2026-12-30", "startHalf": "full", "endHalf": "full", "reason": "Extended by a day (demo)" }
```

**Success `200`.**

```json
{ "ok": true }
```

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 400 | `A reason is required.` | empty reason |
| 400 | `Keep the reason under 500 characters.` | reason too long |
| 404 | `Request not found.` | no such id, or not the caller's |
| 409 | `This request can’t be edited any more.` | status is not *In process* or *Pending for approval* |
| 400 / 403 / 409 | [apply errors](#apply-errors) | the new dates are checked like a new application (the edited request is excluded from the overlap check and from held days) |

The reason checks run first, then the owner lookup, then the status check, then the apply errors.

**Side effects.**

| What | Detail |
| --- | --- |
| `leave_requests` | status back to `In process`; new dates, halves, `reason`, `type`; `applied_at = now`; `window_ends_at = now + 5 min`; `with_level`, `with_since`, `reject_code`, `reject_note` cleared; `sent_to_tl = false`; `holds_spot = true`. `applied_by_user_id` is **kept**. |
| `leave_days` | all lines deleted and recreated for the new dates |
| Ledger | none |
| `leave_events` | `edited` (`Edited. In process again for 5 minutes.`, with the reason) |
| Notifications | **none**. A TL who had the request waiting is not told it was pulled back. |

**Idempotency.** Not idempotent: repeating the call restarts the window and adds another `edited` event. The applicant's `users` row and the request row are locked for the duration.

A request that a TL or admin applied on behalf (`applied_by_user_id` set) is also editable by the person it is for. At the end of the window it is still decided as an on-behalf request (see leave-approvals.md).

---

<a id="post-leave-requests-id"></a>

## POST /api/leave/requests/{id}

**Purpose.** Two actions on the caller's own request: cancel it, or send an auto-rejected request to a human.

**Who may call it.** Skill `leave:use:access`; `own` on; owner only.

**Request body.**

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `action` | `'cancel' \| 'send_to_tl'` | yes | Anything else: `400 Invalid request.` |
| `reason` | string | no | Trimmed, up to 500 characters. Recorded on the event. |

```json
{ "action": "cancel", "reason": "Plans changed (demo)" }
```

**Success `200`.** `{ "ok": true }`

### action `cancel`

Cancels an *In process*, *Pending for approval* or *Auto-rejected* request, or an *Approved* / *Auto-approved* one that has not started.

| Status | Message | Trigger |
| --- | --- | --- |
| 400 | `Keep the reason under 500 characters.` | reason too long |
| 404 | `Request not found.` | not found, or not the caller's |
| 409 | `This request can’t be cancelled.` | any other status (*Rejected, Cancelled, Auto-cancelled, Cancelled (exit), Taken*) |
| 409 | `Leave that has started or passed needs an admin to approve the cancel. That isn’t available yet.` | approved and `start_date <= today` (IST) |
| 409 | `The leave date has come, so only an admin can decide this request.` | *Pending for approval* and `start_date <= today` |

Side effects:

| What | Detail |
| --- | --- |
| `leave_days` | all lines set to `cancelled` (the days are released) |
| `leave_requests` | status `Cancelled`, `with_level = null`, `decided_at = now` |
| Ledger | **only if the request was approved and had leave days**: `Leave days given back`, amount `+days`, `created_by_user_id` = the person, description `Leave cancelled before it started: 2 days given back`. Cancelling a held (not yet approved) request writes no ledger line, because nothing had been debited. |
| `leave_events` | `cancelled` with the reason. Text: `Cancelled. The days are back in the balance.` or, for approved leave, `Cancelled before it started. The days are back in the balance.` |
| Notifications | only for approved leave: a message to the person's TL (every active CX admin except the person if there is none), `needs_ack = true`: `Demo Agent cancelled leave Mon, 21 Dec 2026 to Tue, 22 Dec 2026 (LV-10452)`. The TL clicks "Okay" (see [notifications.md](./notifications.md#post-notifications-id)). Cancelling a *Pending* request does **not** tell the TL it left their queue. |

### action `send_to_tl`

The person sends an *Auto-rejected* request to a human to decide anyway.

| Status | Message | Trigger |
| --- | --- | --- |
| 400 | `Keep the reason under 500 characters.` | reason too long |
| 404 | `Request not found.` | not found, or not the caller's |
| 409 | `Only an auto-rejected request can be sent to your TL.` | any other status (this is also the answer to a second identical call) |

Side effects:

| What | Detail |
| --- | --- |
| `leave_requests` | status `Pending for approval`, `sent_to_tl = true`, `with_since = now`, `cancel_deadline = null`; `with_level` is `tl` if the person is an `agent` with a current TL **and** Permissions `approve_reports` is on for TLs, otherwise `admin` (QA and TLs always go to an admin) |
| `leave_days` | unchanged: still held |
| Ledger | none |
| `leave_events` | `sent` with the reason: `Sent to your TL (Demo TL)` or `Sent to an admin` |
| Notifications | the TL, or every active CX admin except the person: `Demo Agent sent LV-10453 for a decision: 2 people are already off on Mon, 28 Dec 2026, first half` (the reject note, or `rejected by the system` if there is none) |

A request the system rejected and the person sent up **cannot be approved by the TL**, only rejected or forwarded (`sent_to_tl` rule in leave-approvals.md).

**Idempotency.** `cancel` and `send_to_tl` are state transitions: repeating them answers `409`, so a double click records once.

---

<a id="post-leave-preview"></a>

## POST /api/leave/preview

**Purpose.** What an application would do, before it is sent: days charged, leave/LOP split, stretch, notice, who would decide, balance after. Used by the apply form (debounced) and by the edit dialog.

**Who may call it.** Skill `leave:use:access`; `own` on; person role `agent`, `tl` or `quality`.

**Request body.** The [apply input](#apply-input), plus optional `excludeLeaveId`. `reason` is not needed.

```json
{ "start": "2026-12-28", "end": "2026-12-29", "startHalf": "full", "endHalf": "full" }
```

**Success `200`.** The [preview object](#preview-object), without the on-behalf fields.

```json
{
  "days": [
    { "day": "2026-12-28", "half": "full", "weight": 1 },
    { "day": "2026-12-29", "half": "full", "weight": 1 }
  ],
  "leave": 2,
  "lop": 0,
  "stretch": 4,
  "run": { "from": "2026-12-26", "to": "2026-12-29" },
  "runParts": [
    { "from": "2026-12-26", "to": "2026-12-27", "label": "Week-off" },
    { "from": "2026-12-28", "to": "2026-12-29", "label": "This request" }
  ],
  "noticeNeeded": 3,
  "noticeGiven": 11,
  "outcome": "route",
  "deciderText": "Your TL (Demo TL)",
  "why": "4 days away in a row is above 2: needs your TL",
  "balance": 6.5,
  "held": 0.5,
  "available": 6,
  "balanceAfter": 4,
  "fullHalves": [],
  "lopWarning": null,
  "rejectCode": null,
  "tooLong": false,
  "maxLength": 15
}
```

(Illustrative values. Thresholds, notice bands and `maxLength` come from Controls.)

**Errors.** The [apply errors](#apply-errors) except the two reason checks (a preview has no reason), plus the generic ones. A request that *would be rejected* is a `200` with `outcome: "reject"`.

**Side effects.** Runs `sweepDue` first, then writes nothing. `excludeLeaveId` is silently ignored if it is not a string or not the caller's own request.

**Idempotency.** Safe to repeat. The result changes as the balance, held days and daily counts change.

---

<a id="get-leave-calendar"></a>

## GET /api/leave/calendar

**Purpose.** One month for the apply calendar: week-offs, holidays, the person's own leave, and which day-halves are already full for their role. Nobody is named.

**Who may call it.** Skill `leave:use:access`; `own` on.

**Query.**

| Param | Type | Required | Rules |
| --- | --- | --- | --- |
| `month` | `YYYY-MM` | yes | Month `01` to `12`, any four-digit year. Anything else: `400 Pick a month, like 2026-12.` The server sets no lower or upper bound (the UI offers this month to 11 months ahead). |

**Success `200`.**

```json
{
  "month": "2026-12",
  "days": [
    { "day": "2026-12-25", "off": false, "hasType": true, "holiday": "Christmas Day", "mine": null, "full": [false, false] },
    { "day": "2026-12-26", "off": true, "hasType": true, "holiday": null, "mine": null, "full": [false, false] },
    { "day": "2026-12-30", "off": false, "hasType": true, "holiday": null,
      "mine": { "kind": "pend", "halves": [false, true], "leaveId": "LV-10453" }, "full": [true, false] }
  ]
}
```

One entry per day of the month.

| Field | Notes |
| --- | --- |
| `off` | the day is a week-off for the person (`false` when they have no roster type) |
| `hasType` | the person has a roster type for that day |
| `holiday` | holiday name or `null` |
| `mine` | the person's own non-cancelled lines that day, or `null`. `kind`: `taken` (leave already taken), `lop` (live with an LOP part), `leave` (live), `pend` (anything not yet approved: *In process*, *Pending*, *Auto-rejected*). `halves` is `[firstHalfCovered, secondHalfCovered]`. `leaveId` is the first line's request. |
| `full` | `[first, second]`: that half already has as many people of the person's role off as the daily limit allows (waiting requests count). Always `[false, false]` for QA and admins. |

When migration 039 is missing: `{ "month": "2026-12", "days": [] }` with `200`.

**Errors.** `400 Pick a month, like 2026-12.`; generic.

**Side effects.** None (no sweep). **Idempotency.** Read-only.

---

<a id="get-leave-statement"></a>

## GET /api/leave/statement

**Purpose.** A bank-statement style ledger for one person, newest first, with a running balance. Your own by default.

**Who may call it.**

| Case | Rule |
| --- | --- |
| Own statement (no `userId`, or your own id) | skill `leave:use:access` or `leave:approve:access`; then `actor.role` is `admin`, **or** `can.use` is true. A TL who has only the approve skill has `can.use = false` and gets the Permissions `403` message, which is misleading (the real reason is the missing use skill). |
| Someone else's | Permissions: `see_team` for a TL, `see_everyone` for an admin (`requireRule`). Other roles fail `requireRule` with the Permissions message. Then scope: an admin sees anyone, a TL only people whose current TL is them (`canSeeBalance`). |

**Query.**

| Param | Type | Notes |
| --- | --- | --- |
| `userId` | positive integer | Optional. Parsed with `asId`; anything invalid (`abc`, `-1`, `1.5`) is `400 Invalid request.`. Empty string means "me". |

**Success `200`.**

```json
{
  "name": "Demo Agent",
  "balance": 6.5,
  "held": 0.5,
  "heldRequests": [
    { "leave_id": "LV-10453", "start_date": "2026-12-30", "end_date": "2026-12-30", "status": "In process", "charge": 0.5 }
  ],
  "entries": [
    { "id": "5011", "at": "2026-12-17T15:11", "type": "Leave approved", "description": "Leave approved: 2 days", "leaveId": "LV-10452", "amount": -2, "balance": 6.5 },
    { "id": "4890", "at": "2026-12-01T00:00", "type": "Monthly credit", "description": "Monthly credit for December 2026: 21 days a year ÷ 12", "leaveId": null, "amount": 1.75, "balance": 8.5 }
  ]
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | The person |
| `balance` | number | Sum of the whole ledger (not only the 300 entries shown) |
| `held` | number | Days held by waiting requests |
| `heldRequests` | array | The requests the held days belong to: `leave_id, start_date, end_date, status, charge` (sum of leave-kind lines) |
| `entries[].id` | string (bigserial) or number | **[verify]** arrives as a string |
| `entries[].at` | string | **IST wall-clock `YYYY-MM-DDTHH:mm`, no offset** (not UTC) |
| `entries[].type` | string | The ledger `entry_type`, for example `Leave approved`, `Leave days given back`, `Monthly credit`, `Pattern change recalculation`, `Adjustment` |
| `entries[].leaveId` | string \| null | |
| `entries[].amount` | number | Signed quarter days |
| `entries[].balance` | number | Running balance after this entry |

At most **300** entries; newest first.

When migration 039 is missing: `{ "name", "balance": 0, "held": 0, "entries": [] }` (note: no `heldRequests` key).

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 400 | `Invalid request.` | `userId` present but not a valid id |
| 403 | Permissions message | someone else's statement and the role's `see_team` / `see_everyone` is off (or role is agent/quality); or own statement without `can.use` |
| 403 | `Forbidden. You can only see your own team’s statements.` | a TL asking for a person who is not on their team, **including an id that does not exist** (a TL never gets a `404` here) |
| 404 | `Person not found.` | admin asking for an id with no user |
| 401 / 403 / 503 / 500 | generic | |

The check order is: skill, `userId` format, Permissions rule, team scope, existence. So the existence of a user is revealed only to admins.

**Side effects.** None (no sweep). **Idempotency.** Read-only.

The Roster page has its own `GET /api/roster/statement`, with a different gate and a different not-ready shape (roster.md).
