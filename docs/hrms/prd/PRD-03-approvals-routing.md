# Approvals and routing: approve, reject, forward, thresholds and who decides

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the reason for a decision is not written down in code comments or the design prototype, it is marked **Inferred from the design — confirm**. Applying for leave is in PRD-02, applying for someone else in PRD-04, and the messages sent in PRD-05.

---

## 1. Problem Statement

### Summary

Most leave is decided by the system after five minutes. The rest needs a person: long stretches, leave that includes LOP, leave that starts today, requests the system rejected and the person sent up, and days that are already full. Approvals is the screen where a team lead (TL) or an admin decides those requests. Which person gets a request depends on the number of days away in a row (two thresholds), on Controls (whether a TL or an admin decides before and after the leave date), and on the Permissions grid (what each role is allowed to do). Every decision needs a written reason that the person sees.

### Problem

**What is the problem?**

The right approver depends on several rules at once, and a wrong approval has real cost: the balance is debited, a day can go over the daily limit, and payroll uses the result. Inferred from the design — confirm: asking TLs to remember "who can approve what" led to inconsistent decisions, requests stuck with someone who could not act, and no record of why. TLs also needed to see who else is off before deciding.

**Why are we picking this?**

Routing by rules removes guesswork: each request lands with the one level that may decide it, the approver sees only the buttons they may use, and the decision, reason and actor are stored. Inferred from the design — confirm: it also lets the business change policy (for example "TLs may not approve above threshold 2", "only admins approve over the daily limit") in a settings screen instead of in code.

**Why are we prioritizing this now?**

The portal collapses the prototype's Sr TL, Manager and HR roles into one `admin` role, so the routing had to be simplified and made configurable at the same time as the leave engine went live. Inferred from the design — confirm: without Approvals the requests that the system cannot decide have nowhere to go.

---

## 2. Objective

Every leave request that needs a person reaches exactly the person who is allowed to decide it, with enough context to decide quickly (days in a row, notice, balance, who else is off, daily limit), the decision is final and recorded with a reason, and a change in policy never leaves a request waiting on someone who can no longer act.

### Non-goals

- Three approval levels (TL, Sr TL, Manager). The build has two: TL and admin. Threshold 3 is saved in Controls but not applied.
- Reminders and automatic move-up of requests that wait too long. `reminder_days` exists in Controls, nothing uses it.
- Approval of cancellations, extra days, "withdraw", "remove past days" and "Did they work?" (prototype tabs Over the limit, After the date, Extra days, Cancellations). Cancels of approved leave are a notice with an Okay, not an approval (PRD-05).
- Bulk approve, search or filters inside Approvals.
- Approving requests applied on someone's behalf by a TL, if you are a TL (only an admin decides those; see PRD-04).
- Slack or email notification of approvers (see PRD-05).

---

## 3. Success Metrics

All targets are **Proposed — confirm with team**. No product analytics exist for the HRMS yet, so every current value is "Not measured yet" (most can be computed from `leave_events` and `leave_requests`).

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** time a request waits with an approver (`with_since` to the decision event) | Not measured yet | Median under 1 working day; 90% decided before the leave start date (Proposed — confirm with team) | Needs a query over `leave_events` (`sent`, `moved_up`, `forwarded`, then `approved` or `rejected`). No reminders exist, so waiting time is entirely driven by approver habit. |
| Guardrail: requests still Pending for approval on or after their start date | Not measured yet | 0 (Proposed — confirm with team) | From that date only an admin can decide (unless Controls says otherwise). Signals approvals backlog. |
| Guardrail: approvals "over the daily limit" per month | Not measured yet | Tracked, no target until a baseline exists (Proposed — confirm with team) | `approved` events whose text says "over the daily limit". Policy exposure: a rise means the limit or policy needs review. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-approvals.jsx`, `cmp-approval.jsx`, `data.jsx`).

### Entry points

- Menu item "Approvals" (`/leave/approvals`) for TLs and admins who have the `leave:approve:access` skill. The menu item shows a count badge (refreshed every 60 seconds and after any decision).
- Notification links "Open in Approvals ›" (PRD-05).
- For admins, Home redirects to Approvals.

### Screen: Approvals

Header "Approvals", sub: "Requests waiting at your level, oldest first. Only the buttons you can use are shown."

Tabs: **Waiting for me** (with a live count) and **Done**.

**Waiting for me** is a two-pane layout.

- Left list, oldest first: avatar, person name, leave ID, dates (with First or Second half for one-day requests), tags "LOP" and "Day full", "Waiting since <date, time>", and a "Decided" chip for items just acted on. Footer "<n> requests · oldest first".
- Right detail for the selected request:
  - Person, role, "<TL>’s team", "applied by <name>" when a TL applied for them; dates; copyable leave ID; type (Leave, LOP, Leave + LOP), half-day label and days.
  - Status badge, LOP tag, "Moved up" tag, a chip with why it is here (for example "5 days away in a row is above 3: needs your TL"), and "With <TL> (TL) or an admin since <date>".
  - Action panel: buttons **Approve** (or **Approve over the limit**), **Reject**, **Forward to an admin**. Only allowed ones appear. If approving is blocked, a banner explains why (red when the day is full, otherwise info). If nothing is allowed: "You can’t act on this one."
  - Choosing a button reveals a required **Reason** (500 characters, placeholder "Write your reason", help "Required. The button stays off until it’s filled." / "<first> sees this reason.") with **Go back** and the confirm button.
  - Facts: Reason (the applicant's), Days away in a row, Notice ("Needs N days · gave N days" with Enough or Too short; "No notice check for LOP"), Balance now with this request's leave and LOP.
  - **Already off on these dates**: for up to seven working days, per half, how many of the same role are off against the limit, holiday names, and **Who else is off** (names and halves, first four). Admins see names for everyone; a TL sees their own team's names.
  - Link "Open the full request and timeline".
- Warning dialog **This day is full** (only for approving over the limit): "<day>, <half> half: n of m are already off. Approving puts it at n+1 of m." with confirm.
- Success toasts: "Approved. <first> is told.", "Rejected. <first> is told.", "Forwarded."; or the "Moved to an admin: ..." text.

**Done** is a read-only table of the viewer's own last 100 decisions: Leave ID (links to the request), Person, Dates, Status now, Their reason. Footer "<n> decisions · For reference only".

### States

| State | What the user sees |
|---|---|
| Loading | Loading rows. |
| Nothing waiting | "Nothing waiting for you" with "New requests show here, oldest first. You’ll also get a message on the HRMS." |
| Nothing decided | "Nothing decided yet" with "Requests you approve, reject or forward show here." |
| Error | "Couldn’t load approvals" with retry. |
| Server refusals | Red banner above the buttons (for example "This request changed, please refresh."). |

### Routing summary (as built)

| Situation | Who decides |
|---|---|
| System can decide (days in a row up to threshold 1, notice enough, balance enough, day not full, starts after today) | Nobody. Auto-approved after five minutes. |
| Days in a row above threshold 1, up to threshold 2 | The person's TL, or an admin if they have no TL. |
| Days in a row above threshold 2 | An admin, unless Permissions lets TLs approve above threshold 2. |
| Any LOP | A person. TL if they have one and the stretch allows, otherwise an admin. |
| Controls "before the date" = Admin only | An admin, even for short stretches. |
| Leave starts today or earlier | An admin only, unless Controls "after the date" = TL. |
| Person sent an auto-rejected request up | The TL (admin if none). A TL cannot approve it: only reject or forward. |
| Day is full when a person looks at it (the person sent up a system rejection for a full day, or other people took the day while it waited) | An admin with over-the-limit permission; a TL only if Permissions allows. A new request for a full day is auto-rejected, never routed. |
| TLs not allowed to approve at all | Admin. |
| Applied on someone's behalf by a TL | An admin who did not apply (PRD-04). |
| Person is a TL or QA (no TL) | An admin. |

### Prototype versus build

The prototype had three levels with tabs Waiting for me, Over the limit, After the date, Extra days, Cancellations and Done, a reminder followed by an automatic move-up, "Whoever acts first decides", and "Forward to Sr TL or Manager". The build has two levels, tabs Waiting for me and Done only, "Forward to an admin", no timed move-up, and adds two things the prototype page did not have: routing from Controls and Permissions, and automatic re-routing when those change. See Open questions.

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Who can open Approvals | TL, admin | `GET /api/leave/approvals?tab=waiting\|done` needs skill `leave:approve:access` and role tl or admin. | Others: 403. TLs have the skill by default; admins always. The call first runs `sweepDue`. |
| Waiting list: admin | Admin | All requests in Pending for approval except the admin's own, ordered by `with_since`, then leave id. | Includes requests a TL applied on someone's behalf. |
| Waiting list: TL | TL | Pending requests of people whose current reporting line is this TL, excluding requests applied on someone's behalf. | The list holds requests at both TL and admin level; at admin level the TL can only reject or forward. Reporting line is read live, so a TL change moves the request. |
| Done list | TL, admin | Last 100 requests where the viewer has an `approved`, `rejected` or `forwarded` event, newest first. | Shows only the viewer's own decisions. An admin cannot see a TL's decisions here (see the Audit log, TRD-04). |
| Request context | Approver | Per request the API computes days away in a row, daily-limit overflow (`fullHalves`), notice needed and given, balance, who else is off, per-day off counts against limit, and the allowed actions (`actionsFor`). | Recomputed from current data on every list load, and again at decision time. |
| Level by stretch | System | Stretch above threshold 2: admin (or TL only if Permissions `above_t2` is on for TL). Above threshold 1: TL if the person has one and TLs may approve, else admin. | `levelForStretch`. Thresholds from Controls (threshold_1, threshold_2). Threshold 3 is saved but not read. |
| Routing before the date | System | Controls "Approval routing, Agent, before the date": "TL, or an admin" (default) or "Admin only". Admin only sends every request that would go to the TL to an admin. | Applies to people who have a TL (agents). |
| Routing from the date | System | If the leave starts on or before the day of applying: admin only by default. If Controls "after the date" = TL: the TL decides (or an admin if routing before is admin). | Default is admin. The Permissions cell "Decide anything from the leave date onwards" shows this as a read-only setting for TL. |
| LOP | System | Any request with LOP days always needs a person, at the level the stretch allows (TL if they have one and the TL may approve). | Notice is not checked when everything is LOP. |
| No TL | System | A person with no TL (TL, QA, or an agent without an active TL) goes to an admin. | `tlOfPerson` needs an active TL with a reporting line effective today or earlier. |
| Nobody acts on their own | All | The applicant gets no buttons on their own request. | An admin's own request cannot exist (no own leave). |
| Applied on behalf | All | If `applied_by_user_id` is set, only an admin who is not the one who applied may act; a TL, including the person's own TL, may not. | See PRD-04. |
| Admin actions | Admin | Approve is blocked, with a Permissions message, if: before the date and `approve_reports` is off for admin; above threshold 2 and `above_t2` off; day full and `over_limit` off. Reject allowed from the leave date always, and before it only if `approve_reports` is on. No Forward. | Default: all on. Message: "Your role isn’t allowed to <what>. The Sr TL or the Manager can change that in Permissions." |
| TL actions | TL of the applicant | If `approve_reports` is off for TL: no approve, no reject, only forward (if `forward` is on). Otherwise Reject always; Forward if `forward` is on; Approve only when none of the blocks below apply. | Blocks, in order: day full and TL `over_limit` off ("Limit crossed for this day. Please reach out to your Sr TL."); request was sent up by the person after a system rejection ("The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it."); level is admin or leave starts today and routing after is admin ("This needs an admin. You can forward it or reject it."). |
| Reason required | Approver | Every action needs a reason, at most 500 characters. The button stays off until it is filled. | 400 "A reason is required." The reason is shown to the person in the timeline; the rejection message also quotes it (the approval message does not). |
| Approve | Approver | Request becomes Approved with `decided_by` and `decided_at`; leave days are debited with a ledger entry "Leave approved" (LOP days never touch the balance); event `approved`; the person is notified "Your leave <dates> (<id>) was approved by <name>". | Event text adds "over the daily limit" when applicable. |
| Approve over the limit | Admin, or TL with `over_limit` on | When the day is full the button reads "Approve over the limit" and the API requires `overLimitOk: true`. | Without it: 409 starting `OVER_LIMIT:` with each full half ("... half: n of m off"). The screen shows the "This day is full" dialog and re-sends with the confirmation. |
| Reject | Approver | Request becomes Rejected, day lines cancelled (days released), event `rejected`, person notified with the reason. | Rejected is final; the person must apply again. |
| Forward | TL | Sets the level to admin and resets `with_since`; event `forwarded`; all active CX admins notified "<name>'s leave <dates> (<id>) was forwarded to you". | Only when Permissions `forward` is on for TL. Admins cannot forward. |
| TL approve after growth | TL | If a TL tries to approve a request that now has more days in a row than threshold 2 (for example, newly approved leave next to it), the request moves up to an admin instead and the TL sees "Moved to an admin: <name> is now away N days in a row". | Event `moved_up`; admins notified. Returns `{ moved }`, not an error. |
| Stale request | Approver | Deciding a request that is no longer Pending for approval returns 409 "This request changed, please refresh." | Happens when the person cancels or another approver decides first. The list then refreshes. |
| Not allowed | Approver | If no action is allowed, 403 "You can’t act on this request." For a single blocked action: "You can’t approve this request.", "You can’t reject this request.", "You can’t forward this request." or the Permissions text. | The UI hides blocked buttons; the API is the real gate. |
| Concurrency | System | A decision takes advisory lock 727001, then the applicant's `users` row, then the request row. Stretch, daily counts and actions are recomputed under the lock. | Two approvers cannot both approve the last place on a day; the second sees the "This day is full" or stale message. |
| Permissions change re-routing | System | After any change to `approve_reports`, `above_t2`, `over_limit` or `forward`, waiting requests whose holder is blocked by Permissions move to the other level if that level can act (`rerouteWaiting`). Event `moved_up` or `moved_down`, with the new holder notified. | Only blocks due to Permissions move requests, not blocks because the day is full or the date. All inside the permission change transaction. |
| Controls change | System | Changing thresholds or routing affects decisions made from then on. Requests already waiting are not moved. | Gap: a request waiting with a TL when routing becomes "Admin only" stays in the TL's list, with only Reject and Forward available. See Open questions. |
| TL or role change | System | A change of a person's TL (People page) or role moves their waiting requests to the new holder, adds an event and notifies the new TL or admins. | `leave-people.ts`. The Roster "Change team lead" dialog writes the line only; waiting TL-level requests follow because the holder is read from the line. |
| Request owner changes mind | Person | While Pending the person can edit (back to In process) or cancel. An edit takes it out of the approver's list. | The approver sees "This request changed, please refresh." if they act on a stale view. |
| Badge and list refresh | Approver | Menu badge polls `/api/leave/approvals` every 60 seconds and after each decision (`hrms:changed`). | Each poll runs `sweepDue`. |
| Missing tables or rules | All | 503 when leave tables are missing. 409 "Leave rules aren’t set up yet." when rules are missing at decision time. | Rules fail closed. |

### Security and compliance callouts

- **Financial and payroll impact:** an approval writes the ledger entry that debits leave. A wrong approval changes balances and, for LOP, payroll deductions. All decisions run inside one transaction with the ledger write and the event.
- **Access control:** three gates must hold together: skill, role-and-relationship (TL only for their own reports, never themselves), and Permissions cells. The API recomputes actions on every call; never trust the buttons.
- **Segregation of duties:** nobody decides their own request; the person who applied for someone cannot approve it; a TL cannot approve what they applied. Preserve these in any refactor.
- **PII:** the detail shows the applicant's reason, balance, and names of who else is off (admin: everyone; TL: own team).
- **Audit:** every decision is a `leave_events` row with actor, text and reason. Changes to Permissions and Controls are logged in `hrms_audit` (`permission_changed`, `control_changed`) with a required reason. See the Audit log (TRD-04).
- **Policy risk:** with defaults, an admin may approve over the daily limit and above threshold 2. Switching these in Permissions changes live routing immediately and moves waiting requests.

### Dependencies, flags, rollout

- Depends on the leave engine (PRD-02), Controls (TRD-06: thresholds, routing, limits), Permissions (TRD-09: 21 rules by role; the four read here are `approve_reports`, `above_t2`, `over_limit`, `forward`), People (TRD-08) and notifications (PRD-05).
- Skills: `leave:approve:access` (TL default on, admin always).
- No feature flag. Default Permissions: TL approve and forward on; TL above threshold 2 and over the limit off; admin all on.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed** and would be new work.

| Screen / action | ID (Proposed) |
|---|---|
| Approvals view, tab switched | `approvals.view`, `approvals.tab_changed` |
| Request selected from list | `approvals.request_selected` |
| Approve, Reject, Forward chosen | `approvals.approve_clicked`, `approvals.reject_clicked`, `approvals.forward_clicked` |
| Decision confirmed | `approvals.decision_confirmed` (with action, wait time bucket) |
| "This day is full" dialog shown, confirmed | `approvals.day_full_dialog_shown`, `approvals.day_full_confirmed` |
| Blocked banner shown | `approvals.blocked_banner_shown` |
| "Open the full request and timeline" clicked | `approvals.open_request_clicked` |

### BE

Already logged:

| Where | Event | Notes |
|---|---|---|
| `leave_events` | `sent` (routed to TL or admin), `forwarded`, `moved_up`, `moved_down`, `approved`, `rejected` | Actor, text and the approver's reason. |
| `leave_ledger` | "Leave approved" | Debit with `created_by_user_id` = the approver. |
| `leave_requests` | `decided_by_user_id`, `decided_at`, `with_level`, `with_since`, `stretch_days`, `sent_to_tl` | Enough for waiting-time reports. |
| `hrms_audit` | `permission_changed`, `control_changed` | Policy changes that affect routing; reason required. |
| `notifications` | Rows for the person, TL and admins | See PRD-05. |

Proposed new: counter of "moved up on TL approve" (shows unclear routing), counter of stale 409s, approval backlog gauge by age, and waiting-time dashboard.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Approvals area: `../api/approvals.md`

### TRD

- [TRD-03 Approvals and apply on behalf](../trd/TRD-03-approvals-behalf.md)
- Related: [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md), [TRD-04 Notifications and audit](../trd/TRD-04-notifications-audit.md), [TRD-06 Controls](../trd/TRD-06-controls.md), [TRD-08 People](../trd/TRD-08-people.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: `scripts/leave-rules.test.ts` (decide, levelForStretch, actionsFor, parseRouting, routing before and after, "applied on behalf: only an admin decides"), `scripts/leave-permissions.test.ts` (engine follows the switches), `scripts/leave-people.test.ts`. Unchecked items are scenarios to confirm in QA.

- [ ] Stretch above threshold 1 and up to threshold 2 goes to the person's TL; above threshold 2 goes to an admin.
- [ ] With TL `approve_reports` off, a request a TL would have decided goes to an admin; with TL `above_t2` on, a TL may decide above threshold 2.
- [ ] Routing before the date set to "Admin only": every request that would go to a TL goes to an admin.
- [ ] Start date today: goes to an admin; with routing after set to TL, goes to the TL.
- [ ] Any LOP: never auto-approved; goes to a person.
- [ ] Person with no TL: goes to an admin.
- [ ] TL, default Permissions: Approve, Reject and Forward are all available on a normal TL-level request.
- [ ] TL with `approve_reports` off: only Forward, with the Permissions message.
- [ ] TL with `forward` off: Approve and Reject, no Forward.
- [ ] Day full, TL default: Approve blocked ("Limit crossed for this day. Please reach out to your Sr TL."); with `over_limit` on for TL, Approve needs confirmation.
- [ ] Day full, admin: button reads "Approve over the limit" and the "This day is full" dialog shows n of m and n+1 of m; confirming approves and the event says "over the daily limit".
- [ ] Admin with `over_limit` off: cannot approve a full day, can still reject.
- [ ] Admin with `approve_reports` off: before the leave date neither approve nor reject; from the leave date both work.
- [ ] Admin with `above_t2` off: cannot approve above threshold 2 (message mentions threshold 2).
- [ ] Request sent up by the person after a system rejection: TL can only Reject or Forward; admin can approve.
- [ ] Applied on behalf by a TL: the TL, and the person's own TL, have no buttons; an admin who did not apply can decide.
- [ ] Approve writes one "Leave approved" ledger entry for the leave days only; the person's Available drops and Pending falls by the same days.
- [ ] Reject releases the days; person is told with the reason.
- [ ] Edge: TL approves a request that has since grown past threshold 2: the request moves to an admin, event `moved_up`, admins notified, the TL sees the moved message and no approval is recorded.
- [ ] Edge: two approvers act at nearly the same time: the first wins, the second gets "This request changed, please refresh."
- [ ] Edge: the person cancels while the approver has the request open; approver gets the stale message and the list refreshes.
- [ ] Edge: reporting line changed while a request waits at TL level: it appears for the new TL and not for the old one.
- [ ] Edge: reason empty or over 500 characters is rejected; the button stays off in the UI.
- [ ] Failure / rollback: approve fails while writing the ledger (for example database error): status stays Pending for approval, no ledger line, no event, no notification.
- [ ] Failure / rollback: change Permissions `approve_reports` for TL to off: waiting TL-level requests move to an admin in the same transaction, or the change is not saved.
- [ ] Failure: a person without the approve skill, or an agent, calls the approvals API: 403.
- [ ] Failure: Controls routing changed to "Admin only" while a request waits with a TL: TL sees only Reject and Forward (documents the current gap).
- [ ] Done tab lists only the viewer's decisions, newest first, at most 100.

---

## Open questions / [TBD]

1. **Two levels instead of three:** the prototype's TL, Sr TL, Manager chain is two levels (TL, admin) in the build; the Permissions screen still uses the prototype wording ("the Sr TL or the Manager can change that in Permissions") although only `admin` exists. Code comment says the Sr TL counts as a TL "for now" and the Manager and HR are admins. Confirm the future role split and update the copy.
2. **Threshold 3 is saved but not applied.** The prototype said Sr TL and Manager approve directly "except above 10 days away in a row, which still needs the Manager". Confirm admins are meant to approve any length.
3. **Reminders and move-up by time are not built:** `reminder_days` is stored, Audit has a "Reminder sent" label, the prototype showed a reminder then "moves up to the Sr TL on <date>". Needed before launch? Without it, requests wait indefinitely.
4. **Prototype tabs not built:** Over the limit, After the date, Extra days, Cancellations. The build shows "Day full" tags and a one-line reason chip instead. Cancellations of approved leave appear only as a notice with Okay (PRD-05). Extra days are not approved at all (PRD-01).
5. **"Whoever acts first decides"** (prototype copy) is not stated in the UI; the build enforces it through the stale-request message.
6. **Controls changes do not re-route waiting requests** (only Permissions changes do). A request waiting with a TL stays there when routing flips to Admin only. Intended, or should Controls changes re-route too?
7. **TLs see requests that are at admin level** for their team (with only Reject and Forward). Is that wanted, or should they be hidden until the TL is the holder?
8. **No search, filter, bulk action or SLA indicator** in Approvals. Needed as volume grows?
9. **Done tab shows only your own decisions** (max 100). Admins cannot see a TL's decisions there. Is a team-level decision history needed outside the Audit log?
10. **Over-limit approval exposure:** default allows admins to approve above the daily limit without a second check beyond the confirmation dialog. Confirm this is acceptable for staffing and payroll risk, and whether to report these approvals.
11. **Role-gated Permissions text** appears to TLs and admins when blocked; the Permissions page itself requires an admin. Confirm who can actually change it in practice.
12. **Prototype "Did they work?" flow** (reject after the date, then convert to LOP if they were absent) is not built; today a reject releases the days.
13. **Performance:** every list, badge poll and notification poll runs the sweep. Consider moving it fully to cron once volume is known.
14. **Metrics:** all targets are proposals; no baseline.
15. **Design file, project tracker, API and TRD documents** are TBD or to be produced with these PRDs.
