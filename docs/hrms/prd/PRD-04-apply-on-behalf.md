# Apply on behalf: a TL for their own team, an admin for anyone

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the reason for a decision is not written down in code comments or the design prototype, it is marked **Inferred from the design — confirm**. Applying for yourself is in PRD-02, deciding requests in PRD-03, and the messages sent in PRD-05.

---

## 1. Problem Statement

### Summary

Sometimes leave has to be recorded by someone other than the person: an agent did not show up or called in sick, cannot reach the portal, or leave was agreed outside the system. "Apply on behalf" lets a team lead (TL) record leave for an agent in their own team, including past dates, and lets an admin record leave for anyone in CX with direct approval. The request is stamped with who applied, the person is told, and the balance, LOP and payroll rules still apply.

### Problem

**What is the problem?**

The normal Apply form only allows today or later dates, applies the person's own notice and daily-limit rules, and is done by the person. That leaves no way to record a no-show, a sick call that came in by phone, or leave approved before the person had portal access. Inferred from the design — confirm: without this, TLs and HR would edit balances by hand with "adjustments", which hides the cause and cannot be tied to a request or an approver.

**Why are we picking this?**

The prototype's apply-on-behalf page says "For your own team, including past dates for no-shows" (TL) and "For anyone in CX. Approved directly" (admin), and the form's example reason is "called in sick this morning". Recording these as real requests keeps one trail per absence (request, day lines, ledger, events) and keeps the daily limit and balance honest.

**Why are we prioritizing this now?**

Past-dated absence must be recorded before its payroll month locks (11:59 pm IST on the 24th), so a way to do it inside the system had to exist at go-live. Inferred from the design — confirm.

---

## 2. Objective

A TL or admin can record any real absence or agreed leave for the right people, on past or future dates, in one step, with a clear record of who did it and why, without bypassing balance checks or reopening locked payroll months, and without a TL being able to approve their own entry.

### Non-goals

- Applying for yourself (use Apply for leave, PRD-02). Nobody can apply on their own behalf here.
- A TL applying for a TL, QA, or someone outside their own team.
- Bypassing the balance: LOP beyond the negative limit still applies, even for admin direct approval.
- Reopening a locked payroll month. A past date inside a locked month is refused.
- Editing a recorded request. The person can edit or cancel within the five-minute window (PRD-02); after that it is the normal change flow.
- A maximum-length cap for admin direct approval (threshold 3 is not applied; see Open questions).
- Slack delivery. The person is told on the HRMS only (see PRD-05).

---

## 3. Success Metrics

All targets are **Proposed — confirm with team**. No product analytics exist for the HRMS yet, so every current value is "Not measured yet" (most can be computed from `leave_requests.applied_by_user_id` and `leave_events`).

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** days between the first day of a past-dated absence and the day it is recorded on behalf | Not measured yet | Median 2 days or less; none recorded after the payroll lock (Proposed — confirm with team) | Query: `applied_at::date - start_date` for requests with `applied_by_user_id` not null and start before the apply date. |
| Guardrail: share of all leave that is recorded on behalf by an admin with direct approval | Not measured yet | Under 10% of leave days (Proposed — confirm with team) | A rise means the normal approval flow is being bypassed. Direct approval skips notice and the daily limit. |
| Guardrail: on-behalf attempts blocked by the payroll lock or by "last day" | Not measured yet | Tracked, no target (Proposed — confirm with team) | Shows how often people try to fix a locked month. Needs a BE counter (new work). |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-team.jsx` "ApplyBehalf", `cmp-apply.jsx`).

### Entry points

Menu group "Team" > "Apply on behalf" (`/leave/apply-on-behalf`). Shown to TLs ("Own team") and admins ("Everyone"), only when the Permissions rule is on (`behalf_approval` for TL, `behalf_direct` for admin) and the person has `leave:approve:access`. Agents and QA do not see it.

### Screen: Apply on behalf

Header "Apply on behalf". Sub for a TL: "For your own team, including past dates for no-shows. It never comes back to you for approval." Sub for an admin: "For anyone in CX. Approved directly, whatever the length."

Left card:

1. **Person** (required): a list of "<Name> · <Role> · <TL>’s team". Help: "Your team only. You can’t apply for yourself." (TL) or "You can’t apply for yourself." (admin). Empty: "No one reports to you yet." (TL) or "There is no one to apply for yet." (admin).
2. The standard apply form for that person: month calendar, start and end with full or half days, **Reason** (required, 500 characters, placeholder "For example: called in sick this morning"), live preview, and a submit button **Submit for <first name>**. Note beside the button: "<first name> is told on the HRMS."

Differences from the self form: past dates can be picked; the calendar goes back two months and forward eleven; the preview talks about the person ("given" notice, "<first>’s balance"); admins see Notice as "Skipped"; for a TL, when the request will go straight to an admin the preview shows "It goes straight to an admin." with the reason (for example "Past date, applied on behalf: needs an admin"); an existing request on those dates shows "<first> already has a request on these dates."

Right column:

- **Person** card: avatar, name, role and roster type ("Type 2 · Thu, Fri off" or "No roster type"), Available, Pending, Next leave.
- **Where it goes** card. For a TL: "Enough notice: Normal 5-minute check. If it can’t be auto-approved, to an admin." and "Today, past or short notice: An admin". For an admin: "Any length: Approved directly. Notice and the daily limit are skipped, the balance is still checked, and anything beyond the negative limit is LOP."

After submit a toast shows one of: "Approved. <first> is told on the HRMS." (admin), "Submitted for <first>. It’s In process for 5 minutes." (TL, normal), "Submitted for <first>. Sent to an admin." (TL, today, past or short notice), then the page opens that person on the Team page (`/leave/team?person=<id>`) after under a second.

### States

| State | What the user sees |
|---|---|
| Loading | Loading state. |
| Load error | "Couldn’t load" with retry. |
| No people | The empty text above in place of the list. |
| Server refusal | Message from the server in the form, for example "That date is in a payroll month that is already locked, so it can’t be added now." |

### Outcome by applicant

| Who applies | Case | Result |
|---|---|---|
| Admin | Any dates, any length | Approved at once. Ledger "Leave approved", events `applied` and `approved`, person told. |
| TL | Future date, enough notice, system can approve | In process for 5 minutes, then Auto-approved. |
| TL | Today, a past date, short notice (and some leave days), or the system would not approve | Pending for approval with an admin. |
| TL | System would reject (full day, too long, short notice) | Never rejected by the system: goes to an admin. |

### Prototype versus build

Matches the prototype's two copy lines and "It never comes back to you for approval". Differences: the prototype let the Sr TL and Manager approve directly except above threshold 3 (10 days), which the build does not apply; the prototype said the person is told "on the HRMS and Slack", the build tells on the HRMS only. See Open questions.

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Who can open | TL, admin | Needs skill `leave:approve:access`, role tl or admin, and Permissions `behalf_approval` (TL) or `behalf_direct` (admin) on. | Else 403 "Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions." or 403 Forbidden. |
| People list | TL, admin | `GET /api/leave/apply-on-behalf` returns today, the caller's role, people and roster types. TL: agents who report to them now. Admin: all active CX agents, TLs and QA. The caller is never in the list. | Reporting line is read live. Tables missing: 503. |
| Person check | TL, admin | Every call (preview, calendar, submit) re-checks the target: not the caller (403 "You can’t apply on your own behalf here. Use Apply for yourself."), active, CX, role agent/tl/quality (403 "Leave is for agents, team leads and QA."). | The UI list is not trusted. |
| TL scope | TL | Target must be an agent (403 "A TL can apply for the agents in their own team.") who reports to this TL today (403 "You can apply only for people in your own team."). | Moving a person to another TL removes the ability at once. |
| Preview | TL, admin | `POST /api/leave/apply-on-behalf/preview` runs the same engine as submit with `behalf` set, and returns days, leave, LOP, stretch, notice, outcome, `direct`, `slow`, the person's name and balances. | No data saved. |
| Calendar | TL, admin | `GET /api/leave/apply-on-behalf/calendar?userId&month` returns the person's week-offs, holidays, own leave and full halves. | Bad month: 400 "Pick a month, like 2026-12." |
| Dates | TL, admin | Past dates allowed. End not before start; same half-day rules as self apply. Calendar goes back two months in the UI. | Server rule is the payroll lock, not "two months". |
| Payroll lock | TL, admin | A start date before today inside a payroll month that has locked is refused: 400 "That date is in a payroll month that is already locked, so it can’t be added now." | Payroll month = 25th to 24th; locks 11:59 pm IST on the 24th. The check is on the start date only. |
| Last day | TL, admin | If the person's last day in the team is set, leave can only be added up to it: 400 "<Name>’s last day in the team is <date>. Leave can only be added up to then." | The person themself is blocked entirely. |
| Overlap | TL, admin | Overlap with a live, In process, Pending or Auto-rejected request: 409 "<Name> already has a request on those dates (<id>)." | Cancelled and rejected do not block. |
| No roster type | TL, admin | 409 "<Name> has no roster type yet. Set one in Roster first." | |
| Reason | TL, admin | Required, at most 500 characters. | 400 "A reason is required." Stored on the request. |
| Admin: direct approval | Admin | Inserts the request as Approved, `applied_by_user_id` = admin, `decided_by` = admin, `holds_spot` true, then writes the day lines, the ledger line "Leave approved" (leave days only, actor = admin) and events `applied` ("Applied for <name> by <admin>") and `approved` ("Approved directly by <admin>"). | Notice and daily limit skipped. Balance is checked; days beyond the negative limit (default -2) become LOP. No maximum length. Advisory lock 727001 held, plus the person's `users` row. |
| Admin: person told | Admin | Notification to the person: "<admin> applied leave <dates> for you (<id>) and it was approved". | No notification to other admins, none to the TL. |
| TL: normal path | TL | Inserts In process with a five-minute window, events `applied` ("Applied for <name> by their TL, <TL>") and `in_process`; notifies the person "... It is in process for 5 minutes." After the window the engine decides with `behalf` = TL. | The person can edit or cancel within the window (PRD-02). |
| TL: slow path | TL | If the start is today or earlier, or there is any leave (not all LOP) with less notice than needed: inserts Pending for approval with the admin, events `applied` and `sent`, notifies all active admins (except the person) "<TL> applied leave <dates> for <Name> (<id>), waiting for you" and the person "... It is with an admin." | `slow`. Reasons shown: "Past date, applied on behalf: needs an admin", "For today: needs an admin", "Short notice: needs an admin". |
| TL: decision mapping | System | After the window, auto-approve stays auto-approve; any "route" goes to an admin (never to a TL); any system "reject" (short notice, full day, too long) becomes "route to an admin". | "It never comes back to you for approval." Applied in `computeRequest` and again in `finalizeOne`. |
| Who may decide | Admin | Only an admin who did not apply can decide a TL-applied request. The TL who applied and the person's own TL get no buttons; the request is not in a TL's Approvals list. | See PRD-03. The applier is never told the outcome (see Open questions). |
| Marking | System | `applied_by_user_id` is stored. Approvals shows "applied by <name>". Request events record the applier as actor. | Used by `actionsFor` and the TL list filter. |
| Sweep | System | The submit call first runs `sweepDue`. | |
| Response | TL, admin | JSON `{ id, status, person, decider }` (HTTP 200). The UI maps `status` (Approved, In process, Pending for approval) to the toast. | |
| Permissions off | System | If an admin switches `behalf_approval` off for TL, the menu item goes and the API returns 403; waiting TL-applied requests are unaffected (they are with an admin). | |
| Missing tables or rules | System | 503 if tables are missing; 409 "Leave rules aren’t set up yet (<keys>). Ask an admin." | Fails closed. |

### Security and compliance callouts

- **Financial and payroll impact:** an admin direct approval debits the person's balance and can create LOP with no second person involved; a past-dated entry can add LOP days to a payroll month that has not locked yet. The payroll lock is the only guard on back-dating. Review with finance.
- **Segregation of duties:** the TL can create but never approve their own entry; an admin both creates and approves in one step. There is no second approver for admin entries. Consider a periodic review report (see metrics).
- **PII:** a TL or admin writes a reason about another person's absence (for example sickness). It is visible to the person, their approvers and admins.
- **Access control:** server checks the target on every call; TL scope is by live reporting line. Permissions rules `behalf_approval` and `behalf_direct` must remain separate.
- **Audit:** `leave_events` records the applier as the actor of `applied`; the request carries `applied_by_user_id`. There is no `hrms_audit` row for on-behalf entries (see Open questions).

### Dependencies, flags, rollout

- Depends on PRD-02 (engine, preview, window), PRD-03 (admin decision of slow requests), PRD-01 (reporting line, roster type), TRD-05 (`isPayrollLocked`), TRD-09 (Permissions).
- Skills: `leave:approve:access` (TL default on). Permissions rules `behalf_approval` (TL, default on) and `behalf_direct` (admin, default on).
- No feature flag.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed** and would be new work.

| Screen / action | ID (Proposed) |
|---|---|
| Apply on behalf view | `apply_behalf.view` |
| Person selected | `apply_behalf.person_selected` |
| Past date picked | `apply_behalf.past_date_picked` |
| Preview shown, "goes straight to an admin" banner shown | `apply_behalf.preview_shown`, `apply_behalf.admin_route_banner_shown` |
| Submit clicked, succeeded, failed (with error type) | `apply_behalf.submit_clicked`, `apply_behalf.submit_succeeded`, `apply_behalf.submit_failed` |

### BE

Already logged:

| Where | Event | Notes |
|---|---|---|
| `leave_requests` | `applied_by_user_id`, `source` = `app` | Distinguishes on-behalf from self-applied. |
| `leave_events` | `applied`, `in_process`, `sent`, `approved` with the applier as actor | Text names both people. |
| `leave_ledger` | "Leave approved" with `created_by_user_id` = admin (direct) | |
| `notifications` | Person (always), admins (slow path) | See PRD-05. |

Proposed new: an `hrms_audit` row (for example `leave_applied_on_behalf`) with actor, target, dates, outcome; counters for 400/403/409 refusals by type (payroll lock, last day, overlap, scope); report of admin direct approvals per month.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Apply on behalf area: `../api/apply-on-behalf.md`

### TRD

- [TRD-03 Approvals and apply on behalf](../trd/TRD-03-approvals-behalf.md)
- Related: [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md), [TRD-05 Credits](../trd/TRD-05-credits.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md), [TRD-10 Team views](../trd/TRD-10-team-views.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: `scripts/leave-rules.test.ts` ("applied on behalf: only an admin decides"), `scripts/leave-permissions.test.ts`, `scripts/leave.test.ts`, `scripts/leave-credits.test.ts` (payroll lock). Unchecked items are scenarios to confirm in QA.

- [ ] Admin applies for an agent for tomorrow: status Approved at once, "Leave approved" ledger entry, person notified, no five-minute wait.
- [ ] Admin applies on a day that is already full and with short notice: still approved (notice and limit skipped).
- [ ] Admin applies for more days than the balance: leave up to the negative limit, the rest LOP; request approved.
- [ ] TL applies for an agent in their team with enough notice: In process for five minutes, then Auto-approved if the system can.
- [ ] TL applies for a past date (no-show): goes straight to an admin as Pending for approval, with the "Past date, applied on behalf" reason.
- [ ] TL applies for today: goes to an admin.
- [ ] TL applies with short notice: goes to an admin; never auto-rejected.
- [ ] TL applies for a request the system would reject for a full day: goes to an admin, not rejected.
- [ ] The TL who applied cannot approve or reject it; the person's own TL cannot either; an admin who did not apply can.
- [ ] Edge: TL tries to apply for an agent from another team: 403 "You can apply only for people in your own team."
- [ ] Edge: TL tries to apply for a TL or QA person: 403 "A TL can apply for the agents in their own team."
- [ ] Edge: nobody can apply on their own behalf: 403 "You can’t apply on your own behalf here. Use Apply for yourself."
- [ ] Edge: person already has a request on those dates: 409 naming the person and the existing leave id.
- [ ] Edge: person's last day is 10 Jan and the request ends 12 Jan: 400 with the last-day message.
- [ ] Edge: person with no roster type: 409 "<Name> has no roster type yet. Set one in Roster first."
- [ ] Edge: past date in the current payroll month (before the 24th lock) is accepted; one in a month that locked yesterday is refused.
- [ ] Edge: reason blank or over 500 characters is refused.
- [ ] Failure / rollback: error while writing the ledger on an admin direct approval: no request row, no day lines, no events, no notification remain.
- [ ] Failure / rollback: payroll-locked date: 400 and nothing is saved.
- [ ] Failure: Permissions `behalf_approval` off for TL: menu item hidden and API returns 403.
- [ ] Failure: an agent or QA calls the apply-on-behalf API: 403.
- [ ] The person can cancel a TL-applied request within the five minutes; days are back in balance.
- [ ] Approvals for an admin shows "applied by <TL name>" on a TL-applied request.
- [ ] After submit the page opens the person on the Team page and the toast matches the status.

---

## Open questions / [TBD]

1. **Threshold 3:** the prototype said the Sr TL and Manager approve directly "except above 10 days away in a row (threshold 3), which still needs the Manager". The build approves any length directly for an admin. Is a cap needed? The Permissions note says it will apply once Sr TL and Manager are separate roles.
2. **No second approver for admin entries:** an admin both creates and approves in one step, including back-dated LOP. Is a periodic review or a second approver needed for fintech and audit?
3. **Slack:** the prototype said the person "is told on the HRMS and Slack". The build tells on the HRMS only, and the screen copy was already changed to "is told on the HRMS". PRD-05 lists the Slack copy that remains on the Notifications page.
4. **Applier is not told the outcome:** when an admin decides a TL's request, only the person is notified. Should the TL who applied be told?
5. **No `hrms_audit` row for on-behalf entries:** the trail is `leave_events` plus `applied_by_user_id`. Does Audit log (TRD-04) show the applier clearly enough for compliance?
6. **Past-date window:** the UI allows two months back but the server only checks the payroll lock (up to about the 24th of the following month). Confirm the intended maximum back-dating.
7. **Payroll lock is checked on the start date only:** a request that starts in a locked month and runs into an open month is refused as a whole, so the TL or admin has to enter the open-month days as a separate request. Confirm this is understood and acceptable.
8. **Person can edit a TL-applied request in the five minutes** and the edit is re-validated as a self request (for example, a past date would fail). Confirm intended.
9. **A TL cannot see what happened** to a request they applied (it is not in their Approvals list). Is the Team page enough?
10. **Prototype navigation:** the prototype went to the person's Team page after submit; the build does after a short delay. Confirm the delay and toast duration.
11. **Roles:** Permissions text names "the Sr TL or the Manager" while only `admin` exists (see PRD-03).
12. **Metrics:** all targets are proposals; no baseline and no analytics tooling.
13. **Design file, project tracker, API and TRD documents** are TBD or to be produced with these PRDs.
