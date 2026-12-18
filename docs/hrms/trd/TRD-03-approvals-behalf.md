# TRD-03 Approvals, routing and apply on behalf

- **Status:** Draft. Retrospective: describes the code as built and live, verified against the repository on 2026-12-17.
- **Owner:** [TBD]
- **Related PRD:** [PRD-03 Approvals and routing](../prd/PRD-03-approvals-routing.md), [PRD-04 Apply on behalf](../prd/PRD-04-apply-on-behalf.md)
- **API doc:** [../api/](../api/) (approvals and apply-on-behalf endpoints; file names [TBD])

Read [TRD-00](TRD-00-platform.md) for access layers and the lock order, and [TRD-02](TRD-02-leave-requests.md) for how a request reaches "Pending for approval" (the system decision `decide()`).

---

## 1. Overview and scope

When the system cannot decide a request itself, or the person sends a rejected one up, a **person** decides it. This document covers:

- who is allowed to approve, reject or forward a waiting request (`actionsFor`, `approverContext`) and how a decision is made and recorded (`decideRequest`);
- how a request is routed to a TL or an admin, driven by Controls (thresholds, approval routing) and Permissions (the switches) and what happens to waiting requests when those change (`rerouteWaiting`, `changeTl`, `applyRole`);
- forward to an admin, send to TL, "moved up", and the over-the-daily-limit confirmation;
- the Approvals queue (`approvalsList`);
- apply on behalf by a TL (own team) or an admin (anyone), including direct approval (`createOnBehalf`);
- concurrency: lock order and double decisions.

Not covered here: the system decision itself and the five-minute window (TRD-02), notification texts and audit rows (TRD-04, summarised in section 9), Controls and Permissions screens (own TRDs).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-rules.ts` | `Approver`, `WaitingRequest`, `Actions`, `actionsFor` (pure), `levelForStretch`, `decide`. |
| `lib/leave-requests.ts` | `approverContext`, `decideRequest`, `createOnBehalf`, `behalfTarget` / `checkBehalfTarget`, `computeRequest` (behalf modes), `sendToTl`, `finalizeOne` (routes), `notify`, `addEvent`, `adminIds`, `lockApplicant`. |
| `lib/leave-views.ts` | `approvalsList` (waiting and done tabs), `requestDetail` (approver block). |
| `lib/leave-permissions-admin.ts` | `changePermission`, `rerouteWaiting` (lock 727004 then 727001). |
| `lib/leave-people.ts` | `changeTl` (waiting TL-level requests follow the new TL), `applyRole` (TL-level requests move to an admin when the person stops being an agent). |
| `lib/leave-admin.ts` | `behalfActor()`. |
| `lib/leave-api.ts` | `leaveActor`. |
| `app/api/leave/approvals/route.ts`, `approvals/[id]/route.ts` | Queue and decision. |
| `app/api/leave/apply-on-behalf/{route,preview/route,calendar/route}.ts` | People list and create, preview, calendar. |
| `components/hrms/leave/ApprovalsScreen.tsx` | Queue UI; shows the action buttons from `actions`, parses `OVER_LIMIT:` 409s, shows `moved` messages. |
| `components/hrms/leave/ApplyBehalfScreen.tsx` | Person picker plus the shared `ApplyForm` in `behalf` mode. |

```mermaid
flowchart TD
  A["Window ends: decide()"] --> B{"Rule broken?"}
  B -- "short notice, full, too long" --> X["Auto-rejected"]
  B -- "no" --> C{"Level"}
  C -- "none" --> Y["Auto-approved"]
  C -- "tl" --> T["Pending, with the TL"]
  C -- "admin" --> M["Pending, with an admin"]
  X -- "person sends it up" --> S["Pending, TL or admin"]
  T -- "TL forwards" --> M
  T -- "TL tries to approve above threshold 2: moved up" --> M
  T --> Z1["TL approves or rejects"]
  M --> Z2["Admin approves or rejects"]
  S --> Z1
```

---

## 3. Data model

No tables of their own. Columns and rows used (definitions in TRD-02 3.1 and TRD-04 3):

| Item | Use here |
|---|---|
| `leave_requests.status = 'Pending for approval'` | the waiting state |
| `leave_requests.with_level` (`tl` or `admin`), `with_since` | who the request is with, since when; set by `finalizeOne`, `sendToTl`, forward, moved up, `rerouteWaiting`, `applyRole`. Index `idx_leave_requests_waiting (with_level, with_since) WHERE status = 'Pending for approval'`. |
| `leave_requests.sent_to_tl` | the system rejected it and the person sent it up |
| `leave_requests.applied_by_user_id` (049) | request was applied for the person by a TL or an admin |
| `leave_requests.stretch_days`, `holds_spot`, `decided_by_user_id`, `decided_at` | written on approve (`holds_spot = TRUE`), reject and decisions |
| `leave_events.event` | `sent`, `forwarded`, `moved_up`, `moved_down`, `approved`, `rejected`, `applied` |
| `leave_settings`: `approval_routing`, `threshold_1`, `threshold_2`, `max_length`, notice bands | routing and thresholds (Controls) |
| `hrms_permissions` | the switches `approve_reports`, `above_t2`, `over_limit`, `forward`, `behalf_approval`, `behalf_direct`, `from_date` (TL cell follows `approval_routing`) |
| `reporting_lines` | the TL of an agent (`tlOfPerson`, latest `effective_from <= CURRENT_DATE`, active TL) |
| `leave_ledger` | one `Leave approved` line on approval |

Approval routing value: `{"agent":{"before":"tl"|"admin","after":"admin"|"tl"}}`; anything unparseable means the default `before: tl`, `after: admin` (`parseRouting`).

---

## 4. Core logic and algorithms

### 4.1 Routing: who a request is with

`decide()` (TRD-02 4.5) returns a `level`, `tl` or `admin`, that `finalizeOne` stores as `with_level`:

| Case (applicant is an agent with an active TL, defaults) | Level |
|---|---|
| Stretch at or below threshold 1, no LOP, enough notice, not full, start after the applied date | none: auto-approved |
| Threshold 1 below stretch, at or below threshold 2 | TL |
| Stretch above threshold 2 | admin (TL only if Permissions `above_t2` is on for TLs) |
| Any LOP part | TL (admin if routing before is `admin`) |
| The leave starts today or earlier (judged on the IST applied date) | admin; if routing after the date is `tl`, a level already chosen by stretch or LOP stays, otherwise TL (admin if routing before the date is also `admin`) |
| Routing before the date is `admin` | admin instead of TL |
| TLs may not approve (`approve_reports` off for TL) | admin instead of TL |
| Applicant is a TL, QA, or an agent without an active TL | admin whenever a person must decide |

Reject outcomes (`short_notice`, `full`, `too_long`) are not routed: the request is `Auto-rejected` and only the person can send it up (`sendToTl`, level `tl` when the person is an agent with a TL and TLs may approve, else `admin`).

**`with_level` is a label, not the authority.** `actionsFor` is given `withLevel` but never reads it (it is built from `r.with_level ?? 'admin'` in `approverContext`). What a person may do is computed from the rules at the moment they act, so a stale `with_level` never grants or removes rights; it affects only the queue text and the "moved" events.

### 4.2 What an approver may do (`approverContext`, `actionsFor`)

`approverContext(db, r, who)` (`lib/leave-requests.ts`) recomputes the facts from the stored lines and current data:

1. `loadRules` (settings plus `rulePermsFrom(loadPerms())`); person and their TL (`tlOfPerson`, agents only); roster; approved full days excluding this request.
2. From the request's non-cancelled `leave_days`: per-day totals, full days (total at least 1), `stretch = stretchDays(...) || 1`, LOP total.
3. `fullHalves`: for agents and TLs, `offCounts(db, role, days, userId, waiting = true)` against `limitFor`, listing each day and half where `count >= limit`. This count has **no `before` cut-off**, so it includes requests made later than this one (unlike the decision-time check in `finalizeOne`).
4. `isTl = who.role === 'tl' && tl?.userId === who.userId`.
5. `actionsFor(who, waiting, rules, applicantHasTl)` where `waiting.fullDay = fullHalves.length > 0` and `today = toIstDate(now)`.

`actionsFor` (pure, `lib/leave-rules.ts`). With `p = rulePermsOf(rules)`:

| Condition | Result |
|---|---|
| `who.userId === applicantUserId` | nothing (never your own request) |
| `appliedByUserId` is set and (`who` is the applier, or `who.role !== 'admin'`) | nothing: an application made for the person goes to an admin who is not the applier; never back to a TL (not the one who applied, not the person's own TL) |
| `who.role === 'admin'` | `fromDate = start <= today`, `aboveT2 = stretch > threshold2`. Blocked reason (first match): not `fromDate` and `adminApprove` off; `aboveT2` and `adminAboveT2` off; `fullDay` and `adminOverLimit` off. `approve = no blocked reason`; `reject = fromDate || adminApprove`; `forward = false`; `needsOverLimitOk = fullDay` |
| role other than `tl`, or not this person's TL | nothing |
| TL and `tlApprove` off | `approve false`, `reject false`, `forward = tlForward`, with the Permissions message |
| TL otherwise | `level = routingBefore === 'admin' && applicantHasTl ? 'admin' : levelForStretch(...)`; blocked reason (first match): `fullDay` and `tlOverLimit` off ("Limit crossed for this day. Please reach out to your Sr TL."); `sentToTl` ("The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it."); `level === 'admin'` or (start on or before today and routing after is not `tl`) ("This needs an admin. You can forward it or reject it."). `approve = no reason`; `reject = true`; `forward = tlForward`; `needsOverLimitOk` only when approving a full day |

An admin can approve **before** the TL has acted ("admin can decide anything first"), subject to the switches.

### 4.3 Deciding (`decideRequest`)

```mermaid
sequenceDiagram
  participant UI as ApprovalsScreen
  participant R as POST approvals id
  participant D as decideRequest
  participant DB as Postgres
  UI->>R: action, reason, overLimitOk
  R->>D: transaction, who, action
  D->>DB: advisory lock 727001
  D->>DB: lock applicant users row
  D->>DB: SELECT request FOR UPDATE
  D->>D: approverContext and actionsFor
  alt approve over the limit and overLimitOk is false
    D-->>UI: 409 OVER_LIMIT text, nothing written
    UI->>R: again with overLimitOk true
  end
  D->>DB: update request, ledger, event, notifications
  D-->>UI: ok, or moved text
```

Steps (`lib/leave-requests.ts`):

1. Reason required and at most 500 characters (400).
2. `pg_advisory_xact_lock(727001)`; `lockApplicant`; `getRequest(..., lock = true)`.
3. 404 if missing; 409 `This request changed, please refresh.` unless status is still `Pending for approval`.
4. `approverContext`; if no action is possible at all, 403 `You can’t act on this request.`
5. **Forward** (TL only in practice): needs `a.forward` else 403; `with_level = 'admin'`, `with_since = NOW()`; event `forwarded` (`Forwarded to an admin by <name>`, with the reason); notify every active admin except the applicant: `<person>'s leave <dates> (<id>) was forwarded to you`.
6. **Reject:** needs `a.reject`; lines to `cancelled`; status `Rejected`, `with_level NULL`, `decided_by_user_id`, `decided_at`; event `rejected` with reason; notify the person `Your leave <dates> (<id>) was rejected by <name>: <reason>`. No ledger line.
7. **Approve:** if `!a.approve`:
   - **Moved up:** a TL whose request has `with_level = 'tl'` and whose stretch is now above threshold 2 (it grew, for example because adjacent leave was approved): set `with_level = 'admin'`, `with_since`, `stretch_days`; event `moved_up` (system actor) with text `Moved to an admin: <person> is now away N days in a row`; notify admins; return `{ moved: text }` (HTTP 200, **nothing approved**).
   - Otherwise 403 with `approveBlockedWhy` or `You can’t approve this request.`
   If `a.needsOverLimitOk && !overLimitOk`: 409 `OVER_LIMIT: <Day half: count of limit off; ...>. Approving puts the day over the limit.` (the UI strips the `OVER_LIMIT: ` prefix, shows the text and resends with `overLimitOk: true`). Otherwise: `amount` = sum of the request's non-cancelled `leave` lines; status `Approved`, `with_level NULL`, `holds_spot = TRUE`, `stretch_days`, `decided_by_user_id`, `decided_at`; `postApproval` (one `Leave approved` ledger line, `-amount`, skipped if 0); event `approved` (`Approved by <name>` or `... over the daily limit` if `fullHalves` is not empty); notify the person `Your leave <dates> (<id>) was approved by <name>`.

The approval posts the lines as they stand (the leave and LOP split decided at the end of the five minutes). Balance only rises while a request waits (held days are reserved), so the split stays valid; a later balance increase is handled by LOP conversion (credits TRD).

The reason is required for all three actions; it is stored on the event and, for a rejection, included in the notification text.

### 4.4 Forward, send to TL and moved up, summarised

| Path | Who | Effect |
|---|---|---|
| Forward | TL (needs Permissions `forward`) | `with_level = admin`; event `forwarded`; admins notified. |
| Send to TL | The person, for an `Auto-rejected` request (TRD-02 4.10) | `Pending for approval`; level `tl` (agent with TL and TL may approve) or `admin`; `sent_to_tl = TRUE`; a TL then may only reject or forward it (`sentToTl` blocks approve). |
| Moved up | A TL approving something that has grown past threshold 2 | `with_level = admin`; event `moved_up`; admins notified; nothing approved. |
| Rerouted by Permissions | An admin changing `approve_reports`, `above_t2`, `over_limit` or `forward` | `rerouteWaiting` (4.6). |
| LOP conversion | New balance turns all LOP of a TL-level request into leave | `convertLop` (`lib/leave-credits.ts`) sets the request back to `In process` so the system checks it again (TRD-02 4.9); it may auto-approve. |
| Role change | An agent stops being an agent | `applyRole` moves `with_level = 'tl'` requests to `admin`; event `moved_up`; admins notified. |
| TL change | An agent gets a new TL | `changeTl` writes event `moved_up` ("Now with <TL>: ... TL changed") for each waiting TL-level request and notifies the new TL; `with_level` stays `tl` because the decider is read from the reporting line. |

### 4.5 The Approvals queue (`approvalsList`)

- **Waiting tab:** `Pending for approval`, never the viewer's own request, ordered by `with_since, leave_id`. **Admin:** every waiting request regardless of `with_level`. **TL:** only requests where `applied_by_user_id IS NULL` and the viewer is the person's TL on `CURRENT_DATE` (latest `reporting_lines` row, `effective_from <= CURRENT_DATE`). There is **no `with_level` filter**, so a TL still sees (and may reject or forward, per `actionsFor`) a request that is with an admin.
- **Done tab:** the last 100 requests on which the viewer recorded an `approved`, `rejected` or `forwarded` event, by latest event.
- **Per item (waiting):** the request, person and TL name, who applied (`appliedBy`), leave and LOP totals; from `approverContext`: `actions`, `stretch`, `fullHalves`; `noticeNeeded` and `noticeGiven` (applied IST date); `whyHere` (text of the latest `sent`, `forwarded`, `moved_up` or `moved_down` event); `offByDay` (first seven working days: people off per half against the limit, with holiday name); `othersOff` (named people of the same role off on those days; admin sees everyone, a TL only their own team); the person's `balance`; `waitingSince`.
- Cost: about 25 queries per waiting request, run sequentially (N+1). `HrmsShell` calls this endpoint every 60 seconds to show a count.

### 4.6 Rerouting after Permissions change (`rerouteWaiting`)

`changePermission` (TRD-00 4.6 for locks): takes `727004`, loads the grid, checks `from` against the current value (409 if someone changed it), `checkChange` (live cell, not unchanged, `keepOne`), upserts `hrms_permissions`, writes `hrms_audit` `permission_changed`, and, for rules `approve_reports`, `above_t2`, `over_limit`, `forward`, calls `rerouteWaiting(tx, actorId)`:

1. Take `727001`. Select all waiting requests with `with_level` `tl` or `admin`.
2. For each: `lockApplicant`, request `FOR UPDATE`, recheck status; `tl = tlOfPerson`; evaluate `actionsFor` for the person's TL (if any) and for the **acting admin** (`byUserId`).
3. "Stuck" means the holder cannot approve **because of Permissions** (the blocked text matches `/Permissions/`) while the other level can: a TL-level request whose TL is blocked and the admin can approve moves to `admin`; an admin-level request whose admin is blocked and whose TL can approve moves to `tl`.
4. Moved requests get `with_level`, `with_since = NOW()`, event `moved_up` ("Moved to an admin: the TL can no longer decide this under Permissions") or `moved_down` ("Moved to the TL: an admin can no longer decide this under Permissions") by the acting admin, and a notification to the admins (except the applicant) or the TL.

Controls changes (thresholds, approval routing, max length) do **not** call `rerouteWaiting`; a waiting request keeps its `with_level`, and `actionsFor` simply evaluates the new rules (a TL may then find "This needs an admin" and can forward or reject).

### 4.7 Apply on behalf (`createOnBehalf`)

Gate: `behalfActor()` (skill `leave:approve:access`; role `admin` with Permissions `behalf_direct`, or `tl` with `behalf_approval`). Target (`behalfTarget`, also used by preview and calendar through `checkBehalfTarget`): not yourself (403 `You can’t apply on your own behalf here. Use Apply for yourself.`), active, CX, role agent, tl or quality (403 `Leave is for agents, team leads and QA.`); a TL may apply only for **agents whose current TL is that TL** (403 `A TL can apply for the agents in their own team.` / `You can apply only for people in your own team.`); an admin for anyone.

`computeRequest(..., behalf)` changes: past start dates are allowed (`allowPast`), but a past date in a locked payroll month is 400; if the person has a last day entered, leave must end on or before it; the daily limit is skipped when `behalf = 'admin'`; the notice message and warnings name the person.

| | Admin applies | TL applies |
|---|---|---|
| Decision | forced `auto_approve`: "Applied by an admin: approved directly. Notice and the daily limit are skipped, the balance is still checked" | System `decide()`, then rewritten: if `slow` (start today or earlier, or short notice with leave above 0) a `route` to **admin**; if the system would `route` it goes to **admin** (never back to the TL); if it would `reject` it becomes a `route` to admin with the reject note; if it would `auto_approve` it stays `auto_approve` |
| Lock | `727001`, then the target's `users` row | target's `users` row only |
| Row written | status `Approved`, `applied_by_user_id`, `decided_by_user_id` = actor, `decided_at = NOW()`, `with_level NULL`, `holds_spot TRUE`, `stretch_days`, `source 'app'` | `slow`: `Pending for approval`, `with_level 'admin'`, `with_since NOW()`; else `In process` with a five-minute window |
| Ledger | `Leave approved` line for the leave part, `created_by_user_id` = admin | none until approved |
| Events | `applied` ("Applied for <person> by <admin>"), `approved` ("Approved directly by <admin>") | `applied` ("... by their TL, <name>"); `sent` ("Sent to an admin. <why>.") or `in_process` |
| Notifications | the person: "<admin> applied leave <dates> for you (<id>) and it was approved" | `slow`: admins except the person ("... waiting for you") and the person ("It is with an admin."); else the person ("It is in process for 5 minutes.") |
| Result | `{ id, status, person, decider }` | same |

When a TL-applied request in `In process` reaches the end of the window, `finalizeOne` recomputes it with `behalf: 'tl'` (because `applied_by_user_id` is set), so the same rewriting applies, and the `sent` event reads "Sent to an admin". The decider for such requests is always an admin who is not the applier (`actionsFor`).

The person can edit or cancel an on-behalf request that is still In process or Pending (owner-only actions); the TL who applied cannot.

---

## 5. API surface

| Endpoint | Method | Purpose | Guard |
|---|---|---|---|
| `/api/leave/approvals?tab=waiting\|done` | GET | Queue (runs `sweepDue` first) | `leave:approve:access`, role `admin` or `tl` |
| `/api/leave/approvals/[id]` | POST | `{ action: 'approve' \| 'reject' \| 'forward', reason, overLimitOk? }`; returns `{ ok, moved? }` | `leave:approve:access`; then `actionsFor` |
| `/api/leave/apply-on-behalf` | GET | People the caller may apply for (TL: own agents; admin: everyone on leave rules; never self), patterns, today | `behalfActor` |
| `/api/leave/apply-on-behalf` | POST | `{ userId, start, startHalf, end, endHalf, reason }` (runs sweep first) | `behalfActor`; `behalfTarget` |
| `/api/leave/apply-on-behalf/preview` | POST | What it would do, with `behalf`, `direct`, `slow`, `personName` | `behalfActor`; `checkBehalfTarget` |
| `/api/leave/apply-on-behalf/calendar?userId=&month=` | GET | Month calendar of the person | `behalfActor`; `checkBehalfTarget` |
| `/api/leave/requests/[id]` | GET | Includes the `approver` block for a TL or admin viewing a Pending request | either skill |

Status codes: 400 invalid input or reason, 403 not allowed (message from `actionsFor` or `NOT_ALLOWED`), 404 request not found, 409 request changed or `OVER_LIMIT:` text, 503 migration missing.

---

## 6. Security and permissions

- **Entry:** `leaveActor('leave:approve:access')` (TL or admin with the skill); the TL's scope is enforced **per request** in `approverContext` by comparing the person's current TL with the caller, not by the queue filter.
- **Switches** (Permissions): `approve_reports`, `above_t2`, `over_limit`, `forward`, `behalf_approval`, `behalf_direct`, and the TL cell of `from_date` that follows Controls (TRD-00 4.2). `keepOne` prevents switching off the last of TL and admin on `approve_reports` and `above_t2`.
- **Segregation:** nobody decides their own request; nobody who applied for a person decides it; a TL never decides an on-behalf application (including the person's own TL); an admin who applied does not decide it.
- **On-behalf scope:** TL to own agents only; admin to anyone; never self; PCG excluded.
- **Reason capture:** every decision carries a reason (max 500 characters) written to the event row and shown to the person on rejection.
- **Info exposure:** `othersOff` names colleagues; a TL sees only their own team's names, admins all.
- All checks run again server-side regardless of what the screen shows.

---

## 7. Concurrency, consistency and idempotency

- **Lock order** (TRD-00 4.6): `727001`, then applicant `users` row (`lockApplicant`), then the request row `FOR UPDATE`. `decideRequest`, `sweepDue`/`finalizeOne` and `rerouteWaiting` all follow it. `createOnBehalf` (admin) takes `727001` then the target's `users` row. TL `createOnBehalf`, `createRequest`, `editRequest`, `cancelRequest` and `sendToTl` take only the `users` row (later in the order), so they cannot deadlock with the decision paths. The comment on `lockApplicant` records the earlier deadlock between a cancel and a decision/sweep.
- **Double decisions:** two approvers (or an approver and a person's cancel) race for the same request: the first to commit changes the status; the second, after taking the same locks, sees status not `Pending for approval` and gets 409 `This request changed, please refresh.` (or the cancel's own 409). Only one `Leave approved` line is possible.
- **Approve versus sweep:** the sweep decides `In process` requests only; a request cannot be both. Edit versus decide: an edit moves a Pending request back to `In process`; a decision that was waiting on the lock then sees the status change and 409s.
- **Serialisation scope:** `727001` is global, so all decisions in the system run one after another; a `rerouteWaiting` pass holds it (and `727004`) while it iterates every waiting request, locking each applicant.
- **Idempotency:** posting approval is tied to the status transition inside one transaction; the ledger line is written in the same transaction as the status change and event, so a retry after a timeout either finds the request already decided (409) or runs once.
- **Over-limit confirmation is advisory:** `overLimitOk` is a client-supplied boolean; the server ignores it unless `needsOverLimitOk` is true, so it cannot widen rights.
- **Counts used at decision time:** `approverContext.fullHalves` counts all other waiting and live requests (no `before` cut-off); `finalizeOne` (system decision) counts only earlier ones. The two can disagree about whether a day is "full".

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Request changed under the approver | 409 `This request changed, please refresh.` | Refresh the queue. |
| Approver lost rights (Permissions changed, TL changed) | `actionsFor` returns nothing: 403 `You can’t act on this request.` or the Permissions text | Admin decides; `rerouteWaiting` may already have moved it. |
| TL approves something above their level | 200 with `moved` text; the request goes to an admin | Admin decides. |
| Over the daily limit | 409 `OVER_LIMIT: ...`; nothing written until confirmed | Confirm in the dialog or reject. |
| A request stuck with a holder who cannot act because of Controls (not Permissions) | Not rerouted; the TL can forward or reject; admins can always act first (subject to switches) | Admin acts. |
| `rerouteWaiting` when the changing admin applied a waiting request on behalf | That admin's `actionsFor` is empty, so requests are not moved to the admin level [verify] | Another admin decides. |
| Notification insert fails | Whole decision rolls back (same transaction) | Retry. |
| Person left or login stopped while waiting | Decision still posts; last-days flow (`cancelForExit`) cancels leave beyond the last day | None. |

---

## 9. Observability

- `leave_events`: `sent` (system, at the end of the window or by the person), `forwarded` (actor TL), `moved_up` (system for approval attempts, actor admin for Permissions, actor admin for TL or role change), `moved_down`, `approved`, `rejected`, `applied` (with the on-behalf wording). Reasons are stored in `leave_events.reason`.
- `decided_by_user_id` and `decided_at` on the request.
- Notifications written per transition (summary; full list in TRD-04): forward to admins; reject and approve to the person; moved up to admins; Permissions reroute to admins or the TL; route at the end of the window to the TL or admins; on-behalf notices to the person and admins.
- Audit log shows these events with the approver as "who"; `permission_changed` rows record switch changes with reasons.
- The Approvals count in the shell is a poll of the queue (no separate counter).

---

## 10. Testing

| Test file | Covers |
|---|---|
| `scripts/leave-rules.test.ts` | `decide` levels (threshold bands, TL or QA to admin, LOP needs a person, the leave day counts as after the date), `levelForStretch`, `actionsFor` (TL approves only what stays at TL level, full day, sent to TL, above level, start today; admin anything; nobody their own), routing parsing and routing before/after the date, applied on behalf (only an admin decides, never the applying TL, the person's TL or the person; an admin who applied does not decide). |
| `scripts/leave-permissions.test.ts` | Engine reading the switches: TL cannot approve gives admin level and TL-only forward; forward off; over limit on and off for TL and admin (with confirmation flag); admin before the date off; rule definitions (`keepOne`, fixed cells). |
| `scripts/hrms.test.ts` | Approvals and Apply on behalf menu items by role and Permissions. |

Not in repository tests: `decideRequest`, `approverContext`, `approvalsList`, `createOnBehalf`, `rerouteWaiting` (all SQL and locking), the over-limit 409 protocol, and the screens. These are exercised by the external API and browser regression suites (TRD-00 10.2). [verify scenarios included]

---

## 11. Migration and rollout

- Depends on 038, 039 (`with_level`, `leave_events`, `notifications`), 049 (`applied_by_user_id`) and 052 (`hrms_permissions`, `users.last_day_team`). Without 052 `loadPerms` falls back to code defaults (it probes for the table), but `computeRequest` fails on `last_day_team`.
- Defaults after install: TL approves, forwards, applies on behalf with approval; admin approves, approves above threshold 2 and over the limit, applies directly (TRD-00 4.2).
- To change routing, an admin edits Controls (approval routing, thresholds) or Permissions; existing waiting requests are re-evaluated on the next action (Permissions also triggers `rerouteWaiting`).
- Grant `leave:approve:access` to the TL persona (039 does) and to any other persona that should approve; admins have it by default.

---

## 12. Known limitations and open items

1. `actionsFor` never reads `withLevel`, and the TL queue has no `with_level` filter, so TLs still see and can reject or forward requests already with an admin [verify intent].
2. `rerouteWaiting` finds "stuck" holders by matching `/Permissions/` against the blocked message text, which breaks silently if that wording changes. It evaluates the admin side as the acting admin only; that admin being the applicant or the on-behalf applier yields no admin actions.
3. Controls changes do not reroute waiting requests.
4. `OVER_LIMIT: ` is a stringly-typed 409 protocol parsed by the UI.
5. `approverContext` counts later-made requests when deciding "full", unlike the system decision.
6. `approvalsList` is N+1 and also polled every 60 seconds only for a count.
7. Using `CURRENT_DATE` (UTC) for the TL scope in `tlOfPerson` and the queue filter, versus IST dates elsewhere: a TL change made between 00:00 and 05:30 IST is not visible to approvals until the UTC date turns [verify database time zone].
8. Two team-lead change paths (`/api/roster/reporting-lines` and `changeTl`): only the latter writes events and notifies (TRD-01 4.7). `changeTl` logs its event as `moved_up` even though the request moves to a TL, and does not reset `with_since`.
9. `reminder_days` exists but nothing escalates a request that waits too long; a stale `Pending for approval` request stays until someone acts.
10. `threshold_3` and the `above_t3` rule are stored but not read; admins decide everything above threshold 2.
11. A TL who applied on behalf cannot cancel or edit the request (owner-only); only the person or, for Pending, an admin (reject) can end it.
12. `approvalsList` excludes on-behalf requests for TLs entirely; a TL sees no trace of an application they made once it is with an admin except through the person's request detail [verify].
13. Edit by the person of a TL-applied request keeps `applied_by_user_id`, so the system decision still behaves as behalf `tl` (TRD-02 12.4).
14. Owner [TBD]; API doc file names [TBD].
