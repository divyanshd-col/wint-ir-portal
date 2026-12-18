# Leave approvals and apply-on-behalf API

The approver's side of leave: the Approvals list (waiting and decided), approving, rejecting and forwarding a request, and applying for someone else (a TL for their own team, an admin for anyone). Applying for yourself is in [leave-requests.md](./leave-requests.md). Auth, access layers, the error shape, formats and idempotency are in [README.md](./README.md); this file does not repeat them. The [request object](./leave-requests.md#request-object), [statuses](./leave-requests.md#statuses), [preview object](./leave-requests.md#preview-object), [apply input](./leave-requests.md#apply-input) and [apply errors](./leave-requests.md#apply-errors) are defined in leave-requests.md.

Read from: `app/api/leave/approvals/route.ts`, `approvals/[id]/route.ts`, `apply-on-behalf/{route,preview/route,calendar/route}.ts`, `lib/leave-requests.ts` (`decideRequest`, `approverContext`, `createOnBehalf`, `behalfTarget`, `computeRequest`), `lib/leave-rules.ts` (`actionsFor`, `decide`), `lib/leave-views.ts` (`approvalsList`, `calendarFor`), `lib/leave-team.ts` (`teamList`), `lib/leave-admin.ts` (`behalfActor`), and the callers in `components/hrms/leave/{ApprovalsScreen,ApplyBehalfScreen,ApplyForm}.tsx`. **[verify]** marks anything not confirmed in code.

| Endpoint | Section |
| --- | --- |
| `GET /api/leave/approvals` | [Waiting and decided lists](#get-leave-approvals) |
| `POST /api/leave/approvals/{id}` | [Approve, reject, forward](#post-leave-approvals-id) |
| `GET /api/leave/apply-on-behalf` | [People the caller can apply for](#get-leave-apply-on-behalf) |
| `POST /api/leave/apply-on-behalf` | [Apply for someone](#post-leave-apply-on-behalf) |
| `POST /api/leave/apply-on-behalf/preview` | [Preview for someone](#post-leave-apply-on-behalf-preview) |
| `GET /api/leave/apply-on-behalf/calendar` | [Apply calendar of someone](#get-leave-apply-on-behalf-calendar) |

---

<a id="get-leave-approvals"></a>

## GET /api/leave/approvals

**Purpose.** The Approvals page. The `waiting` tab lists requests that need a decision from the caller (and shows everything needed to decide); the `done` tab lists requests the caller has acted on. The HRMS shell also calls it every 60 seconds only to count `items` for the badge on the Approvals menu item.

**Who may call it.**

| Layer | Rule |
| --- | --- |
| Skill | `leave:approve:access` (`leaveActor('leave:approve:access')`) |
| Role | `tl` or `admin`; any other role gets `403 Forbidden` |
| Permissions rule | **none is checked here.** The Approvals menu item is hidden for a TL who has none of `approve_reports`, `forward`, `from_date`, `above_t2`, `over_limit` on, but the endpoint itself answers them. |
| Scope | an admin sees all waiting requests; a TL only the requests of people whose **current** TL they are (see below) |

**Query.**

| Param | Type | Notes |
| --- | --- | --- |
| `tab` | `'waiting' \| 'done'` | `done` selects the decided tab. **Any other value, or none, means `waiting`.** The response echoes the tab used. |

**Request body.** None.

**Which requests appear.**

* `waiting`: status *Pending for approval*, not the caller's own, and either the caller is an admin (every waiting request, whatever `with_level`), or the caller is the TL of the applicant on today's reporting line **and** the request was **not applied on behalf** (`applied_by_user_id IS NULL`). Order: `with_since`, then `leave_id` (oldest waiting first). **No pagination or limit.** A TL therefore also sees requests that are with an admin (forwarded or above their level), where `actions` shows what they can still do.
* `done`: requests on which the caller has an `approved`, `rejected` or `forwarded` event (so a request the caller forwarded is listed while it is still pending), most recent action first, **max 100**.

**Success `200`.**

```json
{
  "tab": "waiting",
  "items": [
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
      "appliedBy": null,
      "leave": 2,
      "lop": 0,
      "offByDay": [
        { "day": "2026-12-28", "holiday": null, "first": { "count": 1, "limit": 3 }, "second": { "count": 1, "limit": 3 } },
        { "day": "2026-12-29", "holiday": null, "first": { "count": 0, "limit": 3 }, "second": { "count": 0, "limit": 3 } }
      ],
      "stretch": 4,
      "fullHalves": [],
      "actions": { "approve": true, "reject": true, "forward": true },
      "noticeNeeded": 3,
      "noticeGiven": 11,
      "whyHere": "Sent to your TL (Demo TL). 4 days away in a row is above 2: needs your TL.",
      "othersOff": [
        { "name": "Demo Agent Two", "day": "2026-12-28", "half": "full", "status": "Approved" }
      ],
      "balance": 6.5,
      "waitingSince": "2026-12-17T09:46:13.020Z"
    }
  ]
}
```

Fields on **every** item (both tabs):

| Field | Type | Notes |
| --- | --- | --- |
| `request` | [request object](./leave-requests.md#request-object) | Current state of the request |
| `person` | `{ name, role }` | The applicant |
| `tlName` | string \| null | The applicant's current TL (looked up only when the applicant is an `agent`) |
| `appliedBy` | string \| null | Name of the TL or admin who applied on behalf, else `null` |
| `leave`, `lop` | number | Sum of the non-cancelled day lines of each kind |

Extra fields, **`waiting` tab only, and only while all leave rules are set** (if a rule setting is missing the items carry the base fields only):

| Field | Type | Notes |
| --- | --- | --- |
| `offByDay` | array, max 7 | For each working day of the request (first 7): `{ day, holiday, first: { count, limit }, second: { count, limit } }`. `count` is how many other people of the same role are off in that half (waiting requests count); `limit` is the daily limit or `null` (QA and admins have none). |
| `stretch` | integer | Days away in a row, recomputed now |
| `fullHalves` | `{ day, half, count, limit }[]` | Day-halves already at the limit |
| `actions` | object | What **this caller** may do now. See [who can do what](#who-can-do-what). Keys: `approve`, `reject`, `forward` (booleans); `approveBlockedWhy` (string, only when approving is blocked); `needsOverLimitOk` (boolean; for an admin always present, for a TL present only as `true`). Omitted keys were `undefined`. |
| `noticeNeeded`, `noticeGiven` | integer | Notice rule vs. notice given, counted from the date the request was applied |
| `whyHere` | string | Text of the latest `sent`, `forwarded`, `moved_up` or `moved_down` event, or `""` |
| `othersOff` | `{ name, day, half, status }[]` | Other people of the same role off on any of the request's days (statuses live, *In process*, *Pending*). An admin sees names across the whole team; a TL only people who have ever reported to them (the filter has no date bound **[verify]**). |
| `balance` | number | The **applicant's** ledger balance now |
| `waitingSince` | instant | `request.with_since` |

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 401 | `Unauthorized` | no session |
| 403 | `Forbidden. Missing skill: leave:approve:access` | skill missing |
| 403 | `Forbidden` | role is not `tl` or `admin`; no active CX user row |
| 503 | `Leave tables are missing. Run migrations 038 and 039 on this database.` | tables missing (this list does **not** degrade to an empty `200`; compare notifications) |
| 500 | `Something went wrong loading the roster.` | other failure |

**Side effects.** Runs `sweepDue` first ([README 7.4](./README.md#74-reads-that-write)). Each item costs about ten queries (no batching), and the waiting tab is unbounded, so the cost grows with the queue.

**Idempotency.** Read-only apart from the sweep.

---

<a id="post-leave-approvals-id"></a>

## POST /api/leave/approvals/{id}

**Purpose.** Decide a request that is *Pending for approval*: approve it, reject it, or forward it from a TL to an admin. **Every action needs a reason.**

**Who may call it.** Skill `leave:approve:access`. There is **no role gate or Permissions check at the door**: `decideRequest` computes what the caller may do from the rules and refuses with `403` if the answer is nothing. In practice only the applicant's TL and admins can ever act, see [who can do what](#who-can-do-what).

**Path.** `id`: the leave id, for example `LV-10454`. Not format-checked.

**Request body.**

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `action` | `'approve' \| 'reject' \| 'forward'` | yes | Anything else: `400 Invalid request.` (checked before the reason) |
| `reason` | string | yes, **for all three actions** | Trimmed; 1 to 500 characters. Non-strings count as empty. Stored on the event; for a rejection it is also sent to the person. |
| `overLimitOk` | boolean | no | Only the literal `true` counts. Required when approving puts a day over the daily limit (see 409 below). Ignored by `reject` and `forward`. |

```json
{ "action": "approve", "reason": "Cover is arranged (demo)", "overLimitOk": false }
```

**Success `200`.**

```json
{ "ok": true }
```

One special success: a TL who tries to approve a request that has **grown past the TL's level** while it waited gets `200` but **nothing is approved**; the request is moved up instead:

```json
{ "ok": true, "moved": "Moved to an admin: Demo Agent is now away 7 days in a row" }
```

The client must check for `moved`: it means "not approved, now with an admin".

**Errors**, in the order the checks run:

| # | Status | Message | Trigger |
| --- | --- | --- | --- |
| 1 | 400 | `Invalid request.` | `action` is not one of the three |
| 2 | 400 | `A reason is required.` | reason empty after trimming. **This runs before the request is looked up**, so an unknown id with no reason answers `400`, not `404`. |
| 2 | 400 | `Keep the reason under 500 characters.` | over 500 characters |
| 3 | 404 | `Request not found.` | no request with that id (not hidden by role) |
| 4 | 409 | `This request changed, please refresh.` | status is not *Pending for approval* (decided, cancelled, edited back into the window, or lost the race to someone else) |
| 5 | 409 | `Leave rules aren’t set up yet.` | one or more rule settings missing |
| 6 | 403 | `You can’t act on this request.` | `actions` is all false for the caller: not their team, their own request, an on-behalf request they applied or are not an admin for, a non-TL non-admin, a TL with approve off and forward off |
| 7 | 403 | `You can’t forward this request.` | `action: forward` but `actions.forward` is false (always the case for an admin) |
| 7 | 403 | `You can’t reject this request.` | `action: reject` but `actions.reject` is false |
| 8 | 403 | the `approveBlockedWhy` text, else `You can’t approve this request.` | `action: approve` but `actions.approve` is false. Texts are in [who can do what](#who-can-do-what). |
| 9 | 409 | `OVER_LIMIT: Mon, 28 Dec 2026 first half: 3 of 3 off; Mon, 28 Dec 2026 second half: 3 of 3 off. Approving puts the day over the limit.` | approving a request on a day-half that is already at the daily limit, without `overLimitOk: true`. The text after `OVER_LIMIT: ` lists each full half as `<day> <first\|second> half: <count> of <limit> off`. The UI strips the prefix, shows the rest, and resends with `overLimitOk: true` after the approver confirms. |

(The `moved` outcome replaces step 8 for a TL whose stretch now exceeds `threshold_2` while `with_level` is `tl`.)

<a id="who-can-do-what"></a>

### Who can do what

`actionsFor` (`lib/leave-rules.ts`), recomputed on every call from the current rules, Permissions and the request. `actions` in the approvals list and in the request detail is the same function.

**Nobody** can act (all three false) when: the caller is the applicant; or the request was applied on behalf and the caller is the one who applied **or is not an admin** (so a TL never decides an on-behalf request, not even the person's own TL); or the caller is neither an admin nor the applicant's current TL.

| Caller | `approve` | `reject` | `forward` |
| --- | --- | --- | --- |
| **Admin** | yes, unless blocked by Permissions (below) | yes if the leave starts today or earlier, otherwise only if Permissions `approve_reports` is on for admins | never (`false`) |
| **The applicant's TL**, Permissions `approve_reports` **on** for TLs | only when no rule keeps it above the TL (below) | yes | if Permissions `forward` is on for TLs |
| **The applicant's TL**, `approve_reports` **off** | no, `approveBlockedWhy`: `Your role isn’t allowed to approve or reject leave. The Sr TL or the Manager can change that in Permissions.` | no | if `forward` is on |
| Anyone else | no | no | no |

*Admin approve is blocked* (`approveBlockedWhy`, with `Your role isn’t allowed to <x>. The Sr TL or the Manager can change that in Permissions.`), checked in this order: `approve leave before the date` (leave starts after today and `approve_reports` is off for admins); `approve above threshold 2` (stretch above `threshold_2` and `above_t2` off for admins); `approve over the daily limit` (a day is full and `over_limit` off for admins). For an admin `needsOverLimitOk` is `true` whenever a day is full.

*TL approve is blocked* (`approveBlockedWhy`), in this order:

| `approveBlockedWhy` | When |
| --- | --- |
| `Limit crossed for this day. Please reach out to your Sr TL.` | a day is full and Permissions `over_limit` is off for TLs |
| `The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it.` | `sent_to_tl` is true (the person sent an auto-rejected request up) |
| `This needs an admin. You can forward it or reject it.` (or `… You can reject it.` when `forward` is off) | routing puts it at admin level: stretch above `threshold_2` (without `above_t2` for TLs), Approval routing "before the date" is `admin`, or it starts today or earlier and routing "from the date" is not `tl` |

If a TL's approval is not blocked and a day is full (with `over_limit` on), `needsOverLimitOk` is `true`.

If a TL calls `approve` while `actions.approve` is false **and** the request is with the TL (`with_level = 'tl'`) **and** its stretch (recomputed now) is above `threshold_2`, the request is moved to an admin instead of failing (`moved` response, below).

### Side effects

All in one transaction. A global advisory lock (`727001`), then the applicant's `users` row, then the request row are locked, so decisions and sweeps run strictly one at a time.

| Action | Request | Day lines | Ledger | Event | Notification |
| --- | --- | --- | --- | --- | --- |
| `approve` | status `Approved`, `with_level = null`, `holds_spot = true`, `stretch_days` recomputed, `decided_by_user_id`, `decided_at` | unchanged (`upcoming`) | if the request has leave days: `Leave approved`, amount `−leave`, description `Leave approved: 2 days`, `created_by_user_id` = the approver. LOP days never touch the ledger. | `approved`, text `Approved by <name>` or `Approved by <name> over the daily limit`, with the reason | the applicant: `Your leave Mon, 28 Dec 2026 to Tue, 29 Dec 2026 (LV-10454) was approved by Demo TL` |
| `reject` | status `Rejected`, `with_level = null`, `decided_by_user_id`, `decided_at` | all set to `cancelled` | none (held days were never debited) | `rejected`, `Rejected by <name>`, with the reason | the applicant: `Your leave <dates> (LV-10454) was rejected by <name>: <reason>` |
| `forward` | `with_level = 'admin'`, `with_since = now`; status unchanged | unchanged | none | `forwarded`, `Forwarded to an admin by <name>`, with the reason | every active CX admin except the applicant: `<person>'s leave <dates> (LV-10454) was forwarded to you` |
| `approve` by a TL, moved up | `with_level = 'admin'`, `with_since = now`, `stretch_days` | unchanged | none | `moved_up` (system), `Moved to an admin: <person> is now away <n> days in a row`. **The TL's reason is not stored.** | every active CX admin except the applicant: `<that text> (LV-10454)` |

`<dates>` is `Mon, 28 Dec 2026` or `Mon, 28 Dec 2026 to Tue, 29 Dec 2026`. No `hrms_audit` row is written; the `leave_events` row is what the audit log shows.

The approver does **not** re-check the balance: the leave/LOP split was fixed when the request left the 5-minute window, and the held days kept that balance reserved.

### Idempotency and concurrency

* `approve` and `reject`: serialised by the locks above. If two approvers act at once, the second reads the status after the first commits and gets `409 This request changed, please refresh.`. Exactly one decision exists.
* `forward` is **not** idempotent. After a forward the request stays *Pending for approval*, and a TL's `actions.forward` is still `true`, so a repeat is accepted and records another `forwarded` event and another notification.
* A reason is required even for approve, so a decision is always attributable in the timeline.

---

<a id="get-leave-apply-on-behalf"></a>

## GET /api/leave/apply-on-behalf

**Purpose.** The pick-list for "Apply on behalf": the people the caller may apply for, with balances, and the roster patterns (for the screen's labels).

**Who may call it.** `behalfActor()`:

| Layer | Rule |
| --- | --- |
| Skill | `leave:approve:access` |
| Role | `tl` or `admin`, else `403 Forbidden` |
| Permissions rule | `behalf_approval` for a TL, `behalf_direct` for an admin; off gives the Permissions `403` message |

**Query / body.** None.

**Success `200`.**

```json
{
  "today": "2026-12-17",
  "role": "tl",
  "people": [
    {
      "userId": 1042, "name": "Demo Agent", "role": "agent",
      "tlUserId": 1007, "tlName": "Demo TL", "pattern": 2, "skills": ["Chats", "Calls"],
      "balance": 6.5, "held": 0.5, "available": 6,
      "nextLeave": { "start": "2026-12-21", "end": "2026-12-22", "startHalf": "full", "endHalf": "full" }
    }
  ],
  "patterns": [
    { "id": 1, "label": "Type 1", "off_weekdays": [0, 6] },
    { "id": 2, "label": "Type 2", "off_weekdays": [5, 6] }
  ]
}
```

| Field | Notes |
| --- | --- |
| `today` | IST date |
| `role` | the caller's role (`tl` or `admin`) |
| `people` | `TeamPerson` rows, never including the caller. **Admin**: every active, non-PCG agent, TL and QA person. **TL**: only `agent`s whose current TL is the caller. Sorted by name. `pattern` is today's roster type or `null`; `skills` are work channels (`Chats`, `Calls`, `Emails`, `ORM`); `nextLeave` is the next approved leave (`Approved` or `Auto-approved`) that has not ended, or `null`. |
| `patterns` | all roster patterns: `id`, `label`, `off_weekdays` (0 = Sunday) |

**Errors.** `401`, `403` (skill, `Forbidden`, Permissions message), and:

| Status | Message | Trigger |
| --- | --- | --- |
| 503 | `Leave tables are missing. Run migrations 038 and 039 on this database.` | migration 039 not applied (this endpoint answers `503` itself rather than an empty `200`) |

**Side effects.** None. **Idempotency.** Read-only.

---

<a id="post-leave-apply-on-behalf"></a>

## POST /api/leave/apply-on-behalf

**Purpose.** Apply for leave for someone else. **An admin's request is approved immediately; a TL's request (own team's agents only) waits the usual 5 minutes** and is then decided by the system, or goes straight to an admin if it is for today, a past date or short notice.

**Who may call it.** Same as the [people list](#get-leave-apply-on-behalf) (`behalfActor()`), then [scope](#who-can-be-applied-for).

<a id="who-can-be-applied-for"></a>

*Who can be applied for* (`behalfTarget`): never yourself; an active person on the CX side whose role is `agent`, `tl` or `quality`. A **TL** may apply only for an `agent` whose current TL is them. An **admin** may apply for any such person.

**Request body.** The [apply input](./leave-requests.md#apply-input) plus `userId`.

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `userId` | integer | yes | Read with `Number(b.userId)`: must be a positive integer after that conversion. Note this also accepts `"1042"`, `true` (1) and `[1042]`. Otherwise `400 Pick a person.` |
| `start`, `end`, `startHalf`, `endHalf` | | | As in leave-requests.md. **Past dates are allowed** here (for people who were absent), subject to the payroll lock below. |
| `reason` | string | yes | Must be a string; trimmed; 1 to 500 characters |

```json
{ "userId": 1042, "start": "2026-12-28", "end": "2026-12-29", "startHalf": "full", "endHalf": "full", "reason": "Asked by the person (demo)" }
```

**Success `200`.**

```json
{ "id": "LV-10455", "status": "In process", "person": "Demo Agent", "decider": "The system, after the 5 minutes" }
```

| Field | Notes |
| --- | --- |
| `id` | the new leave id |
| `status` | `Approved` (admin), `Pending for approval` (TL, "slow" case) or `In process` (TL, normal) |
| `person` | the person's name |
| `decider` | `Approved directly`; `An admin`; or, for a TL's normal case, the preview's `deciderText` (`The system, after the 5 minutes`, or `An admin` when the system cannot approve it) |

**Errors.** In the order they run:

| # | Status | Message | Trigger |
| --- | --- | --- | --- |
| 1 | 400 | `Pick a person.` | `userId` is not a positive integer |
| 2 | 400 | `A reason is required.` / `Keep the reason under 500 characters.` | reason empty or too long |
| 3 | 403 | `You can’t apply on your own behalf here. Use Apply for yourself.` | `userId` is the caller |
| 3 | 404 | `Person not found.` | no such user |
| 3 | 403 | `Leave is for agents, team leads and QA.` | target inactive, PCG-only, or an admin |
| 3 | 403 | `A TL can apply for the agents in their own team.` | a TL targeting a TL or QA person |
| 3 | 403 | `You can apply only for people in your own team.` | a TL targeting an agent who is not on their team (or has no TL) |
| 4 | 400 | `<Name>’s last day in the team is Mon, 28 Dec 2026. Leave can only be added up to then.` | the person's last day is entered and `end` is after it |
| 4 | 409 | `Leave rules aren’t set up yet (<keys>). Ask an admin.` | rules incomplete |
| 4 | 400 | the date messages of the [apply errors](./leave-requests.md#apply-errors), **except** the past-date one (past is allowed here) | dates and halves invalid |
| 4 | 400 | `That date is in a payroll month that is already locked, so it can’t be added now.` | `start` is before today and its payroll month (25th to 24th) has locked (11:59 pm IST on the 24th) |
| 4 | 409 | `<Name> already has a request on those dates (LV-10440).` | overlap with a live or waiting request of the person |
| 4 | 409 | `<Name> has no roster type yet. Set one in Roster first.` | no roster assignment |
| 4 | 400 | `Those days are all week-offs, so there is nothing to apply for.` | |
| any | 401 / 403 / 503 / 500 | generic | |

The 403 "Your last days are entered…" of own-apply does **not** apply here: leave can be added up to the last day.

**What gets decided, by caller.**

| Caller | Status after the call | Rules |
| --- | --- | --- |
| **Admin** | `Approved` at once | Notice and the daily limit are skipped; the balance is still checked (the leave/LOP split still applies). `with_level` null, `window_ends_at` null. |
| **TL**, enough notice and start after today | `In process` (5-minute window) | At the end the system decides as for own leave, with this difference: a request that would need a person, **or would be auto-rejected, goes to an admin**, never back to the TL; a request the system can approve is auto-approved. |
| **TL**, start today or earlier, **or** part of it is from balance and notice given is below notice needed | `Pending for approval`, `with_level = 'admin'` at once | "slow": no 5-minute window. Reason text: `Past date, applied on behalf: needs an admin` / `For today: needs an admin` / `Short notice: needs an admin`. |

**Side effects** (one transaction).

| Path | `leave_requests` | Day lines | Ledger | Events | Notifications |
| --- | --- | --- | --- | --- | --- |
| Admin, direct | status `Approved`, `applied_by_user_id` = admin, `decided_by_user_id` = admin, `decided_at`, `holds_spot = true`, `stretch_days` | created | `Leave approved` (`−leave`), `created_by_user_id` = the admin | `applied` (`Applied for <person> by <admin>`, with the reason), `approved` (`Approved directly by <admin>`) | the person: `<admin> applied leave Mon, 28 Dec 2026 to Tue, 29 Dec 2026 for you (LV-10455) and it was approved` |
| TL, slow | status `Pending for approval`, `with_level = 'admin'`, `with_since`, `applied_by_user_id` = TL | created | none | `applied` (`Applied for <person> by their TL, <TL>`), `sent` (`Sent to an admin. <why>.`) | every active CX admin except the person: `<TL> applied leave <dates> for <person> (LV-10455), waiting for you`; the person: `<TL> applied leave <dates> for you (LV-10455). It is with an admin.` |
| TL, normal | status `In process`, `window_ends_at` = now + 5 min, `applied_by_user_id` = TL | created | none until decided | `applied`, `in_process` (`In process for 5 minutes.`) | the person: `<TL> applied leave <dates> for you (LV-10455). It is in process for 5 minutes.` |

No `hrms_audit` row is written.

**Idempotency and concurrency.** No idempotency key. The person's `users` row is locked, and for an admin the global decision lock (`727001`) is taken first, so two attempts for the same person run one after the other and the second answers `409 <Name> already has a request on those dates (…)`. Before saving it runs `sweepDue`.

Two limits of what exists to manage these requests afterwards: the request belongs to the person, so only **the person** can edit or cancel it through `PATCH` / `POST /api/leave/requests/{id}`. **There is no endpoint for the TL or admin who applied to withdraw it** (an admin can reject a pending one through approvals). While it is waiting, only an admin (not the applying TL, not the person's TL) can decide it.

---

<a id="post-leave-apply-on-behalf-preview"></a>

## POST /api/leave/apply-on-behalf/preview

**Purpose.** What an on-behalf request would do for that person, before sending.

**Who may call it.** `behalfActor()` as above, then `behalfTarget` scope.

**Request body.** The [apply input](./leave-requests.md#apply-input) plus `userId` (required, `Number(b.userId)` positive integer, else `400 Pick a person.`). `reason` is not needed.

**Success `200`.** The [preview object](./leave-requests.md#preview-object) **with** the on-behalf fields:

```json
{
  "days": [{ "day": "2026-12-28", "half": "full", "weight": 1 }, { "day": "2026-12-29", "half": "full", "weight": 1 }],
  "leave": 2, "lop": 0, "stretch": 4,
  "run": { "from": "2026-12-26", "to": "2026-12-29" },
  "runParts": [
    { "from": "2026-12-26", "to": "2026-12-27", "label": "Week-off" },
    { "from": "2026-12-28", "to": "2026-12-29", "label": "This request" }
  ],
  "noticeNeeded": 3, "noticeGiven": 11,
  "outcome": "auto_approve", "deciderText": "Approved directly",
  "why": "Applied by an admin: approved directly. Notice and the daily limit are skipped, the balance is still checked",
  "balance": 6.5, "held": 0.5, "available": 6, "balanceAfter": 4,
  "fullHalves": [], "lopWarning": null, "rejectCode": null, "tooLong": false, "maxLength": 15,
  "behalf": "admin", "direct": true, "slow": false, "personName": "Demo Agent"
}
```

For an admin, `outcome` is always `auto_approve` and `fullHalves` is `[]` (the daily limit is skipped). For a TL, `outcome` is `route` to an admin whenever the system could not approve it, a `slow` request shows `deciderText: "An admin"`.

**Errors.** `400 Pick a person.`, the `behalfTarget` 403/404 messages and the apply errors listed under [POST apply-on-behalf](#post-leave-apply-on-behalf) (no reason checks), generic.

**Side effects.** None, **and no `sweepDue`** (unlike `POST /api/leave/preview`). **Idempotency.** Read-only.

---

<a id="get-leave-apply-on-behalf-calendar"></a>

## GET /api/leave/apply-on-behalf/calendar

**Purpose.** One month of the apply calendar for the person being applied for.

**Who may call it.** `behalfActor()` as above, then `behalfTarget` scope.

**Query.**

| Param | Type | Required | Rules |
| --- | --- | --- | --- |
| `month` | `YYYY-MM` | yes | `400 Pick a month, like 2026-12.` if it does not match |
| `userId` | positive integer | yes | `Number(...)`; missing or invalid: `400 Pick a person.` |

The month is validated **before** the person, and the person is validated before the readiness check.

**Success `200`.** The same shape as `GET /api/leave/calendar` ([leave-requests.md](./leave-requests.md#get-leave-calendar)), for the other person: `{ "month": "2026-12", "days": [ { day, off, hasType, holiday, mine, full } ] }`. The UI offers this month back two months (so that no-shows can be entered) and forward 11 months. The server sets no bounds.

When migration 039 is missing the answer is `{ "month": "…", "days": [] }` with `200`, **before** the person-scope check runs.

**Errors.** `400 Pick a month, like 2026-12.`, `400 Pick a person.`, then the `behalfTarget` messages (`403`/`404`), generic.

**Side effects.** None. **Idempotency.** Read-only.
