# Leave requests: Home, Apply for leave, My requests and Statement

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the reason for a decision is not written down in code comments or the design prototype, it is marked **Inferred from the design — confirm**. Approvals are in PRD-03, applying for someone else is in PRD-04, and notifications are in PRD-05.

---

## 1. Problem Statement

### Summary

Every agent, team lead (TL) and QA analyst in the CX team applies for leave in the portal. They see what is left in their balance, pick dates on a calendar, and see the outcome before sending: days charged, leave versus loss of pay (LOP), days away in a row, whether notice is enough and who will decide. Every request waits five minutes, during which it can be edited or cancelled. After that the system approves it, rejects it, or hands it to a TL or an admin. Everything that changes the balance is written to an append-only statement, like a bank statement.

### Problem

**What is the problem?**

Leave rules are not simple: week-offs rotate and are free, a rostered holiday costs a day, half days count as 0.5, notice depends on how many days the person is away in a row (week-offs and approved leave next to the request count), the daily limit caps how many people of a role may be off, and leave beyond the balance becomes LOP. Inferred from the design — confirm: applying by chat or spreadsheet made these rules inconsistent, slow for TLs, and impossible to audit. People also could not see what a request would cost before asking.

**Why are we picking this?**

A self-service request with a visible preview lets the system decide the easy cases (short, early, within limits) and keeps humans for the rest. Inferred from the design — confirm: this removes TL work for the common case, makes the rules the same for everybody, and gives payroll a clean list of LOP days (the Home card "LOP this payroll month").

**Why are we prioritizing this now?**

The Roster starts on 1 Nov 2026 and leave depends on it. Inferred from the design — confirm: leave had to be live before the first payroll month that uses roster-based week-offs. Payroll months run from the 25th to the 24th and lock at 11:59 pm IST on the 24th, so balance accuracy has a hard monthly deadline.

---

## 2. Objective

Anyone in CX can apply for leave in under a minute, understand the outcome before they submit, and get a decision automatically or from the right person, with the balance, holds and LOP always correct and fully traceable in the statement.

### Non-goals

- Changing leave that is already approved, other than cancelling it before it starts. The prototype's Shorten, Move, Extend, Full to half and Swap half actions are not built (see Open questions).
- Cancelling leave that has started or passed. The server answers: "Leave that has started or passed needs an admin to approve the cancel. That isn’t available yet."
- Reminders and time-based move-up of waiting requests (the `reminder_days` control exists but nothing reads it).
- Slack or email delivery of any message (see PRD-05).
- Admin leave. Admins have no leave of their own in this portal.
- The monthly credit, holiday credit, cash-out and FnF flows. They write to the same statement but are separate features (TRD-05, TRD-07).
- "I worked on a week-off" self-claims (not built; see PRD-01).

---

## 3. Success Metrics

All targets are **Proposed — confirm with team**. No product analytics exist for the HRMS yet, so every current value is "Not measured yet" (the data to compute most of them is already in `leave_requests`, `leave_events` and `leave_ledger`).

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** time from Submit to a final first outcome for requests the system can decide on its own (Auto-approved or Auto-rejected) | Not measured yet | 95% within 6 minutes (Proposed — confirm with team) | `decided_at - applied_at` on `leave_requests`. The design is 5 minutes plus up to one minute for the cron. Depends on `/api/cron/leave-sweep` running every minute. |
| Guardrail: statement integrity. Requests whose ledger lines do not match their `leave_days` (for approved and cancelled requests) | Not measured yet | 0 (Proposed — confirm with team) | Reconciliation query. The ledger is append-only, so any mismatch needs a correcting entry, never an edit. |
| Guardrail: requests cancelled by the system (Auto-cancelled at 11:59 pm because no one acted on an auto-rejection, or because rules changed during the 5 minutes) | Not measured yet | Under 5% of requests (Proposed — confirm with team) | High values mean the auto-rejection message is unclear or people miss the "Needs your action" card. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-home.jsx`, `page-requests.jsx`, `page-statement.jsx`, `cmp-apply.jsx`, `data.jsx`).

### Entry points

HRMS menu (by role, further gated by the Permissions grid rule `own`): Home (`/leave`), Apply for leave (a tab on Home), My requests (`/leave/requests`), Statement (`/leave/statement`). Admins are redirected from Home to Approvals because they have no own leave.

### Screen: Home

- Header: "Hi, <first name>", sub "<date> · All times in IST".
- Cards: **Available** (balance minus days held for waiting requests), **Pending** (days held), **LOP this payroll month** (Approved and Waiting, payroll month runs 25th to 24th), **Next credit** (date and amount = yearly count / 12).
- **Just submitted** card: shows the request in its five-minute window with a countdown, Edit and Cancel buttons and "View request ›".
- **Needs your action**: auto-rejected requests that can still be cancelled or sent up. Banner: "<n> request(s) need your action by 11:59 pm IST today." Buttons: Cancel, Send to TL.
- **Upcoming leave** list.
- **Your roster**: type, week-off days, "Holidays you’re rostered on" (next three; note "Working one adds 1 day to your balance."), and any "Scheduled change".
- Tab **Apply for leave** next to the overview.

### Screen: Apply for leave

1. Month calendar (starts at the current month) showing week-offs, holidays, the person's own leave, and halves already full for their role (counts only, no names).
2. Pick start and end, each as full day, first half or second half. A one-day request is full, first half or second half. A longer request may start on the second half of its first day and end on the first half of its last day.
3. Reason (required, 500 characters).
4. Live preview (updates as dates change): **Days charged**, **Days away in a row**, **Notice** (Enough or Too short; "Not checked for LOP" when everything is LOP), **Who will decide**, **Balance after this leave**. Banners: "This will be rejected." with the reason, and a LOP warning such as "Out of 3 days, 1 day will be LOP since you don’t have enough leave".
5. Button "Submit request". Note under the button: "Every request waits 5 minutes before anything happens."

### Screen: My requests

Table columns: Leave ID, Dates, Days, Type (Leave, LOP, Leave + LOP), Status, With now, Applied. Filters: Status, Type, From, To. Detail panel: **What you can do**, **Day by day**, **Timeline**, **With now**, **Details**. Empty state: "No requests yet".

### Dialogs

- **Edit request**: change dates (halves kept) and reason. Saves with "Saved. The 5 minutes start again."
- **Cancel request**: optional reason. "Cancelled. Your days are back in your balance."
- **Send to TL**: only for auto-rejected requests. "Sent to your TL."

### Screen: Statement

Cards: **Balance on statement**, **Held for pending requests** (with the requests that hold days), **Available**. Filters: From, To, Payroll month, Entry type. Table: Date and time (IST), Entry type, Description, Leave ID, Credit (+), Debit (-), Balance, Payroll month (tag "Sent in <Mon> payroll" once locked, else "<Mon> payroll"). Footer: "<n> of <total> entries · newest first · nothing is ever edited or deleted".

### Request life cycle (statuses)

| Status | Meaning | Holds days? |
|---|---|---|
| In process | First five minutes. Can be edited or cancelled. | Yes (balance and daily-limit spot) |
| Pending for approval | With a TL or an admin. | Yes (balance and daily-limit spot) |
| Auto-rejected | System said no. Person can Cancel or Send to TL before 11:59 pm IST today. | Balance days yes. Daily-limit spot yes, except when it was rejected because the day was full (`holds_spot` false). |
| Approved | A person approved. | Debited in ledger |
| Auto-approved | System approved after five minutes. | Debited in ledger |
| Rejected | A person rejected. | Days released |
| Auto-cancelled | Nothing chosen by 11:59 pm IST, or could not be processed after rules changed. | Days released |
| Cancelled | Person cancelled. | Days given back if it was approved |
| Cancelled (exit) | Cancelled because the last day in the team is before the end date. | Upcoming days given back |
| Taken | Approved and the end date has passed. | Final |

### States

| Screen | Empty | Loading | Error |
|---|---|---|---|
| Home | Pending card note "Nothing held right now"; "Nothing needs your action." | Loading state | "Couldn’t load" with retry |
| My requests | "No requests yet" (body: "Leave and extra days you apply for show here, with their status and who they’re with."); with filters: "No requests match these filters" | Loading rows | "Couldn’t load your requests" with retry |
| Statement | "No entries yet" (body: "Your first entry appears on your joining date, when your part-month credit is added."); with filters: "No entries match these filters" and a Clear filters action | Loading state | "Couldn’t load the statement" (or "Couldn’t open this statement" for someone else's) |
| Apply | Calendar without leave | Preview recalculates as dates change | Inline message from the server, or "Couldn’t reach the server. Try again." |

### Prototype versus build

Built as designed: Home cards, Apply preview rows, five-minute window, auto-reject cancel-or-send-up, Statement layout. Not built: approved-leave change actions (Shorten, Move, Extend, Full to half, Swap half, Remove past days), "I worked on a week-off" tab, approver tiles on Home, first-login welcome banner, "leaving" banner. See Open questions.

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Who can use leave pages | Agent, TL, QA | Needs skill `leave:use:access`, role in agent/tl/quality, active, CX domain, and Permissions rule `own` on for the role. | Admin has no own leave. If `own` is off the API returns 403 "Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions." Agents and QA have no leave skills until an admin switches them on in Settings > Skills; TLs get `leave:approve:access` by default. |
| Leave tables not ready | All | If migrations 038/039 are missing, APIs return 503 "Leave tables are missing. Run migrations 038 and 039 on this database."; bell, statement and calendar return empty data. | `requestsReady`. |
| Rules not configured | All | If any of threshold_1, threshold_2, max_length, notice bands is missing or not a number, applying fails with 409 "Leave rules aren’t set up yet (<keys>). Ask an admin." | Fails closed: no silent defaults. `negative_limit` alone defaults to -2. |
| Last days entered | Person leaving | Applying for self returns 403 "Your last days are entered, so you can’t apply for new leave." | Home shows no banner for this yet. |
| Home data | Person | `GET /api/leave/me` returns balance, held, available, upcoming, in-process, needs-action, LOP this payroll month (approved, waiting), next credit, next three rostered holidays and any scheduled roster change. | Runs `sweepDue` first so statuses are current. Amounts are quarter days. |
| Available vs Pending | Person | Available = ledger balance minus days held by In process, Pending for approval and Auto-rejected requests. | Held days come from `leave_days` where kind is leave and state is not cancelled. |
| Dates (self) | Person | Start and end must be valid IST dates, end not before start, start not in the past. | "You can’t apply for past dates. If you were absent, your TL adds it." Past dates are only for apply on behalf (PRD-04). |
| Half days | Person | Valid combos only. Same-day request: full, first or second half. Multi-day: first day full or second half, last day full or first half. | Messages: "For one day, pick full day, first half or second half." / "A longer leave can start on the second half of its first day and end on the first half of its last day." |
| Overlap | Person | A new request that overlaps a request that is live, In process, Pending or Auto-rejected is rejected. | 409 "You already have a request on those dates (<id>)." Cancelled and rejected requests do not block. |
| No roster type | Person | Apply fails if the person has no roster assignment. | 409 "You have no roster type yet. Ask your TL." |
| Charged days | System | Only working days are charged. Week-offs are free. A rostered holiday is a working day and costs 1. Half day costs 0.5. | If every day is a week-off: 400 "Those days are all week-offs, so there is nothing to apply for." |
| Leave vs LOP split | System | Earliest days use available balance, down to the negative limit (default -2). The rest is LOP. Quarter-day precision. | Example in code: available -1.75 with limit -2: one day = 0.25 leave + 0.75 LOP. |
| Days away in a row | System | Counts the request's full days plus adjacent week-offs and approved full-day leave. Half days break a run. Half-only request counts as 1. | Used for notice, thresholds and who decides. |
| Notice | System | Needed notice depends on days in a row (band 1, band 2, band 3 from `leave_settings`). Given = calendar days from apply day to first leave day. | Notice is not checked when the whole request is LOP. |
| Daily limit | Agent, TL | Per role, weekday and half, from `limits_by_role` (TL 1; agent 3 on Sat/Sun, 5 on weekdays). A half already at the limit makes the request "full". | Not applied to QA or admins. Counts the whole CX team for the role, requests still waiting included. |
| Decision order | System | Short notice, then full day, then too long (reject), then who decides (see PRD-03 for routing). | Rejection codes: `short_notice`, `full`, `too_long`. LOP always needs a person. Starting today or earlier needs an admin (unless Controls routing "after the date" is set to TL). |
| Reason | Person | Reason is required (and at most 500 characters) on apply and edit; optional on cancel and send to TL. | 400 "A reason is required." |
| Live preview | Person | `POST /api/leave/preview` returns days, leave, LOP, stretch, notice, outcome, decider text, balances and daily-limit warnings without saving. | Same engine as save and decide (`computeRequest`), so preview matches outcome. |
| Calendar | Person | `GET /api/leave/calendar?month=YYYY-MM` returns each day's week-off, holiday, own leave kind (leave, LOP, pending, taken) and which halves are full. | Bad month: 400 "Pick a month, like 2026-12." |
| Submit | Person | `POST /api/leave/requests` saves status In process with `window_ends_at` = now + 5 minutes, writes the day lines, events `applied` and `in_process`. Returns the leave id "LV-n". | One transaction; the person's `users` row is locked so two submits cannot both take the last spot. No notification is sent at submit. |
| Edit | Person | `PATCH /api/leave/requests/[id]` allowed in In process or Pending for approval. Recomputes everything, resets to In process with a new five minutes, clears the TL or admin it was with, loses its place in the queue. Event `edited`. | 409 "This request can’t be edited any more." for other statuses. A request a TL applied on the person's behalf can also be edited by the person while it waits (see Open questions). |
| Cancel | Person | `POST /api/leave/requests/[id]` with action `cancel`: allowed for In process, Pending, Auto-rejected, and Approved or Auto-approved leave that has not started. Lines cancelled, status Cancelled. | Approved leave: ledger entry "Leave days given back" (+days). TL (or admins if no TL) get a notice that needs an Okay. Pending on or after the start date: 409 "The leave date has come, so only an admin can decide this request." Started or passed approved leave: 409 "Leave that has started or passed needs an admin to approve the cancel. That isn’t available yet." |
| Send to TL | Person | Only for Auto-rejected. Moves to Pending for approval, cancels the 11:59 pm deadline, flagged `sent_to_tl`. Goes to the TL; to an admin if no TL or if Permissions says TLs may not approve. | 409 "Only an auto-rejected request can be sent to your TL." An admin must decide it (a TL can only reject or forward). |
| End of five minutes | System | `finalizeOne` re-computes the request with current balance, roster, rules and daily counts, then: Auto-approved (ledger "Leave approved"), routed to TL or admin (Pending for approval), or Auto-rejected. | Requests are decided one at a time in applied order under advisory lock 727001. Lock order: advisory lock, then the person's `users` row, then the request row. |
| Auto-rejected deadline | System | An Auto-rejected request is cancelled (Auto-cancelled) after 11:59 pm IST on the day it was rejected, unless cancelled or sent up. | Event `auto_cancelled`; notice "Your leave request <id> was cancelled automatically. The days are back in your balance." |
| Cannot be processed | System | If during the five minutes the request becomes invalid (rules changed, last day entered, dates now past), it is Auto-cancelled with the reason. | Notice "Your leave request <id> was cancelled: <reason>". |
| Taken | System | Approved or Auto-approved leave whose end date is before today becomes Taken and its upcoming days become taken. | Runs inside the same sweep. |
| Who runs the sweep | System | Cron `/api/cron/leave-sweep` every minute (`CRON_SECRET`) and on every leave API read (me, requests, detail, approvals, notifications, preview). | Safe to run from several places. If the cron stops, pages still advance on next load. |
| My requests list | Person | `GET /api/leave/requests` returns the person's last 200 requests, newest first, with leave days, LOP days and TL name. Optional `status` filter. | Type and date filters are applied in the browser. |
| Request detail | Person, their TL, admins | `GET /api/leave/requests/[id]` returns day lines, timeline events, who it is with, and the buttons the viewer may use. | Anyone else gets 404. `ownerActions`: edit, cancel, sendToTl computed on the server. |
| Statement | Person | `GET /api/leave/statement` returns up to 300 entries newest first, each with a running balance, plus held requests. | The running total is computed over the whole ledger before the 300 limit. Admin may open anyone's; a TL their team's (Permissions `see_everyone` / `see_team`); others get 403. |
| Ledger | System | `leave_ledger` is append-only; a database trigger blocks update and delete. Every balance change is a row with type, amount, description, leave id and actor. | Corrections are new rows ("Reversal", "Adjustment"). |
| Time zone | System | All dates are IST. Payroll month = 25th to 24th, named for the month it ends in; locks at 11:59 pm IST on the 24th. | Statement tags a locked month "Sent in <Mon> payroll". |
| Concurrency | System | Cancel, edit, send to TL and apply lock the person's `users` row first. | Prevents lost updates and deadlocks with the sweep (documented in `lockApplicant`). |

### Security and compliance callouts

- **Financial and payroll impact:** leave and LOP days feed payroll (LOP this payroll month, "Sent in <Mon> payroll"). The ledger is append-only; never add code paths that update or delete ledger rows.
- **PII and sensitivity:** leave reasons may contain health or family information. Reasons are visible to the person, their TL and admins (Approvals and request detail). No masking exists. Confirm retention and access policy.
- **Access control:** a person only ever sees their own requests (detail returns 404 to others); TLs see only their own team's; calendar returns counts, not names, for other people.
- **Audit:** every request has a `leave_events` timeline with actor, text and reason. There is no per-field edit history beyond the `edited` event text.
- **Integrity:** reasons and ids are sanitised (`cleanText`, `asId`); transactions wrap every write.

### Dependencies, flags, rollout

- Depends on Roster (PRD-01), Controls and Permissions (TRD-06, TRD-09), Credits and payroll (TRD-05, TRD-07), notifications (PRD-05).
- Skills `leave:use:access` and `leave:approve:access`. Leave pages stay off for non-admin roles until the skills are switched on (migration 039 note).
- Settings in `leave_settings`: thresholds, max length, notice bands, negative limit, yearly leave count.
- Cron: `vercel.json` runs leave-sweep every minute.
- Rollout: switched on by role in Settings > Skills. Go-live data (balances, existing leave, holidays) is loaded once from an Excel template by `scripts/import-leave.ts` (preview by default, `--apply` to write; run after the roster load; refuses anyone who already has a balance). Rules for that load are covered in `scripts/leave.test.ts`.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed** and would be new work.

| Screen / action | ID (Proposed) |
|---|---|
| Home view | `leave_home.view` |
| Apply form view, dates changed, preview shown | `leave_apply.view`, `leave_apply.dates_changed`, `leave_apply.preview_shown` |
| Preview shows "This will be rejected." | `leave_apply.reject_warning_shown` |
| Submit clicked | `leave_apply.submit_clicked` |
| My requests view, filter used, row opened | `leave_requests.view`, `leave_requests.filter_used`, `leave_requests.row_opened` |
| Edit, Cancel, Send to TL clicked and confirmed | `leave_request.edit_clicked`, `leave_request.cancel_confirmed`, `leave_request.send_to_tl_confirmed` |
| "Needs your action" card clicked | `leave_home.needs_action_clicked` |
| Statement view, filter used | `leave_statement.view`, `leave_statement.filter_used` |

### BE

Already logged:

| Where | Event | Notes |
|---|---|---|
| `leave_events` | `applied`, `in_process`, `edited`, `sent`, `auto_approved`, `auto_rejected`, `auto_cancelled`, `cancelled`, `approved`, `rejected`, `forwarded`, `moved_up`, `moved_down` | One row per step with actor (null for system), text and reason. |
| `leave_ledger` | "Leave approved", "Leave days given back", plus other types from other features | Append-only; includes `created_by_user_id`. |
| `leave_requests` | `applied_at`, `decided_at`, `decided_by_user_id`, `source` | Enough to compute decision time and who decided. |
| `notifications` | One row per message | See PRD-05. |

Proposed new: counts of preview calls per submit, rejected-preview-then-submit rate, requests edited after preview, sweep lag (due time to decided time), and a counter for 409s returned to users.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Leave requests area: `../api/leave-requests.md`

### TRD

- [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md)
- Related: [TRD-00 Platform](../trd/TRD-00-platform.md), [TRD-01 Roster](../trd/TRD-01-roster.md), [TRD-05 Credits](../trd/TRD-05-credits.md), [TRD-06 Controls](../trd/TRD-06-controls.md), [TRD-07 Payroll adjustments](../trd/TRD-07-payroll-adjustments.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: `scripts/leave.test.ts`, `scripts/leave-rules.test.ts`, `scripts/hrms.test.ts`, `scripts/leave-credits.test.ts`, `scripts/leave-payroll.test.ts`. Unchecked items are scenarios to confirm in QA.

- [ ] Parse rules: missing or non-numeric setting returns the list of missing keys and no rules (apply stays closed).
- [ ] Charged days: week-offs are free; a rostered holiday costs 1; a half day costs 0.5.
- [ ] Split: available -1.75 with limit -2 gives 0.25 leave and 0.75 LOP; earliest days take balance first.
- [ ] Days away in a row: adjacent week-offs and approved leave join the run; a half day breaks it.
- [ ] Notice: needed days come from the band that matches the days away in a row; given notice is counted in calendar days from the apply day to the first leave day; below the needed days the request is Auto-rejected as `short_notice`, and an all-LOP request skips the notice check.
- [ ] Decision order: short notice beats full day beats too long; LOP part always routes to a person; start today routes to an admin.
- [ ] Submit valid single day: status In process, five-minute countdown on Home, no notification created.
- [ ] After five minutes, a 1-day request with enough notice and balance becomes Auto-approved with a "Leave approved" ledger entry; Available drops by the days.
- [ ] Edge: edit during the five minutes restarts the clock; two requests applied in order are decided in applied order.
- [ ] Edge: two people take the last spot on a limited day at nearly the same time; only the first is approved, the second is Auto-rejected as full.
- [ ] Edge: request partly beyond the negative limit is saved as leave plus LOP and routed to a person.
- [ ] Edge: request overlapping an existing In process, Pending, Auto-rejected or approved request is refused with the existing leave id.
- [ ] Edge: Auto-rejected request shows on Home under "Needs your action"; after 11:59 pm IST it becomes Auto-cancelled and the days are free again.
- [ ] Send to TL on an Auto-rejected request moves it to the TL (or an admin if none) and clears the deadline.
- [ ] Cancel approved leave before it starts: status Cancelled, "Leave days given back" ledger entry, TL gets an Okay notice.
- [ ] Failure: cancel leave that has started: 409 with the "isn’t available yet" message and no data changed.
- [ ] Failure: edit a request that is already Approved: 409 "This request can’t be edited any more."
- [ ] Failure: rules deleted during the five minutes: request becomes Auto-cancelled with the reason; days released.
- [ ] Failure / rollback: an error while writing day lines on submit leaves no request row, no event (single transaction).
- [ ] Failure: person with last days entered applies: 403 and no row.
- [ ] Failure: DB without migrations 038/039: 503 on requests, empty bell and statement.
- [ ] Permissions: with rule `own` off for agents, leave pages and APIs return 403 "Your role isn’t allowed to do this...".
- [ ] Statement: running balance is correct when filtered; entries are newest first; no edit or delete is possible (trigger test).
- [ ] Payroll month: 24 Dec is in the "2026-12" month; 25 Dec starts "2027-01"; month locks at 11:59 pm IST on the 24th.
- [ ] Statement filter "Leave given back" shows cancellation give-backs (currently fails; see Open questions, item 2).

---

## Open questions / [TBD]

1. **Approved-leave changes not built:** the prototype allowed Shorten, Move, Extend, Full to half, Swap half, and, for started leave, Remove future or past days, Extend, and Withdraw or Cancel with approval. The build allows only edit-while-waiting, cancel-before-start and send-to-TL. `RequestsScreen` still says "You’ll see a warning before any change, and you’ll need to click Okay." Is this planned? Reword the copy?
2. **Statement filter mismatch (defect):** the filter option is "Leave given back" but the ledger entry type written on cancellation is "Leave days given back" (`lib/leave-requests.ts`), so the filter never matches those entries. The filter list also has types written by other modules.
3. **Reminders and move-up not built:** `reminder_days` setting exists, Audit has a "Reminder sent" label, and the prototype showed "Reminder ... moves up to the Sr TL on <date>". Nothing sends reminders or moves requests up by time (migration comment: "release 2b").
4. **Prototype Home extras not built:** "I worked on a week-off" tab, "Waiting for you" tile and "Today’s who’s off" card for approvers, first-login welcome banner, "leaving" banner ("Applying is switched off"), Manager Home. For people with last days entered the server blocks applying but Home gives no explanation.
5. **Edit scope:** the Edit dialog changes dates (halves are kept) and reason; it cannot change half-day settings. Confirm.
6. **Request detail** lacks the prototype's "Moved up" banner and the Details rows "Days away in a row" and "Notice".
7. **Edit of a TL-applied request:** the person can edit or cancel a request a TL applied for them during the five minutes; the edit keeps the `applied_by_user_id` but is re-checked as a self request. Intended?
8. **Reason privacy:** leave reasons are shown to approvers and admins in clear text; confirm whether health-related reasons need masking or a retention rule.
9. **Edit while Pending:** editing a Pending request resets it to In process and loses queue position. Confirm this is wanted for requests already seen by a TL.
10. **Apply calendar start:** it starts at the current month; the prototype allowed earlier months. Past dates for self are blocked by design (TL adds them).
11. **No notification on submit, edit or on the "Just submitted" to the person** (by design?). Approvers are only told after the five minutes.
12. **Metrics:** all targets are proposals. No baseline and no analytics tooling.
13. **Design file, project tracker, API and TRD documents:** TBD or to be produced with these PRDs.
