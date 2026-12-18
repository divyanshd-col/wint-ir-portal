# Audit log

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.
>
> Code: `components/hrms/leave/AuditLogScreen.tsx`, `lib/leave-audit.ts`, `app/api/leave/audit-log/route.ts`, the `hrms_audit` table (`db/migrations/035_roster.sql`) and the `leave_events` table (`db/migrations/039_leave_requests.sql`). Prototype: `page-ops.jsx` (AuditLog), `data-admin.jsx` (AUDIT sample rows), `work/screens.txt` (page 17).

---

## 1. Problem Statement

### Summary

The Audit log is one read-only admin screen that lists, newest first, every leave and HRMS action with who did it, when, the leave ID, a one-line detail and the reason. It reads two sources together: the history of each leave request (applied, decided, forwarded, cancelled, LOP converted) and a general log of everything else (roster, Controls, Permissions, holidays, adjustments, people, payroll reports, credit retries). Admins can filter by person, action, start date and leave ID.

### Problem

**What is the problem?**

Leave and the balances behind it affect pay, so someone must be able to answer "who did this, when, and why?" for any decision or change: an approval, a rejection, a changed daily limit, a hand-made balance entry, a role change. When actions are spread across request pages, roster pages and the database, an HR or compliance review means asking engineers to query tables. Reasons given for changes are lost unless they sit next to the action.

**Why are we picking this?**

The brief lists the Audit log as a required page: "Every action, with who did it, when, the leave ID and the reason" (`work/screens.txt`, page 17), and the rules say every sensitive change carries a reason and is logged (`work/rules.txt`). Each feature in the build already writes its own trail (`leave_events` for requests, `hrms_audit` for the rest); this screen is the single place that joins them.

**Why are we prioritizing this now?**

Inferred from the design — confirm: with money-moving screens live (Adjustments, cash-outs, Controls, Credits), a way to review who did what is a precondition for HR to trust and use them. The design's Audit log is also where payroll or finance would look first when a number is questioned.

---

## 2. Objective

An admin can find any leave or HRMS action in seconds, see who did it, when, on which person and leave ID and why, and trust that the list is complete for the actions the product records.

### Non-goals

- Editing, deleting or annotating entries. The screen is read-only.
- Export or download. The design brief says no download in this version.
- Login and identity events (portal sign-ins, user management). Those sit in a separate `identity_audit` table that this screen does not read.
- A record of who *viewed* a screen or balance (see Open questions).
- Showing system jobs (monthly credit, holiday credit, payroll lock). The prototype's sample shows them; the build does not write them to this feed (see Prototype versus build).
- Tamper-proofing beyond the application. `hrms_audit` and `leave_events` are not append-only at database level (the leave ledger is, PRD-09).
- Alerting on specific actions.

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. No usage data exists for the screen.

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** audit coverage, share of money- or access-changing actions that have a row in the feed (adjustments, cash-outs, FnF, Controls changes, holiday changes, Permissions changes, role changes, last-day changes, decisions) | Not measured yet; by code reading, all of these write a row, system credit runs and payroll freezes do not | 100% of listed action types (Proposed — confirm with team) | Compare ledger rows with `created_by_user_id` against audit rows, and `leave_requests` status changes against `leave_events`. |
| Guardrail: actions that carry a reason where a reason is required (Controls, Permissions, Adjustments, rejects) | Not measured yet; by code 100% for Controls and Adjustments | 100% | Reason is stored in detail, not a column, for `hrms_audit`. |
| Guardrail: audit-feed API p95 latency with filters | Not measured yet | Under 2 seconds at 300 rows (Proposed — confirm with team) | The query unions two tables and counts all rows on every call. `hrms_audit` is indexed by target, not by time. |
| Guardrail: audit reads by non-admins | 0 by design | 0 | Admin role is checked server-side. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-ops.jsx`, `data-admin.jsx`).

### Entry point and access

- Menu: "Audit log" (`/leave/audit-log`), group Admin, shown to admins only. There is no Permissions rule on it: **any admin can read the whole log.**
- Sub-title: "Every action, with who did it, when, the leave ID and the reason. Open to the Sr TL, the Manager and HR."
- There is no deep link into the Audit log from other screens; leave IDs are copied from the table and pasted into the filter.

### Screen: Audit log (`/leave/audit-log`)

**Filters**

| Filter | Control | Behaviour |
|---|---|---|
| Person | Dropdown, "Everyone" plus every agent, TL and Quality person (not PCG) | Matches the person the action is about: the request owner for leave events, the target person for other actions |
| Action | Dropdown, "All actions" plus the labels that exist in the data | By label (for example "Approved", "Controls changed") |
| From | Date | Actions on or after this day, IST; there is no end date |
| Leave ID | Text, placeholder "LV-", search starts after 250 ms | Contains match, case-insensitive; letters, digits and dashes, up to 20 characters |
| Clear filters | Button | Resets all four |

**Table**

Columns: **When (IST)**, **Who**, **Action**, **Person**, **Leave ID** (copyable), **Detail**, **Reason**. Footer: "N of T actions · newest first" and "Times in IST".

- "Who" reads "Name (Admin)", "Name (Team lead)", "Name (QA analyst)", "Name (Agent)", or "System" when no person is recorded (automatic decisions, or an actor whose account was deleted).
- "Detail" is a one-line text. Leave events carry their own text. Other actions are rendered by code: for example "Yearly leave count: 30 → 36", "+1.00 · Dec payroll", "Added as agent · joins 2026-12-01 · +1.00 first credit", "4 of 5 credited", "Dec 2026 · month so far · 120 people". Actions with no renderer show up to four fields from the record.

**Actions shown (labels)**

| Source | Labels |
|---|---|
| Leave requests (`leave_events`) | Applied, In process, Edited, Sent for approval, Forwarded, Moved up, Moved to the TL, Approved, Auto-approved, Rejected, Auto-rejected, Cancelled, Auto-cancelled, LOP converted to leave, Reminder sent |
| Roster | Roster type scheduled, Roster change edited, Roster change cancelled, Extra day marked, Skills changed, Team lead changed |
| Controls and Permissions | Controls changed, Permission changed, Holiday added, Holiday deleted |
| Money | Adjustment, Cash-out, Paid in FnF, Credit retry |
| People | Person added, Role changed, Role change scheduled, Role change edited, Role change cancelled, Last days entered, Login stopped, Login turned on, Invite resent, Login stopped (last day passed) |
| Payroll | Payroll report pulled |

**States**

| State | What the user sees |
|---|---|
| Loading | Skeleton table. |
| Error | "Couldn’t load the audit log" with the message and a retry. |
| No rows | "No actions match these filters": "Try a different person, action, date or leave ID." with "Clear filters". |
| Filters invalid | 400 messages shown under the filters (see section 5). |

**Limits:** the screen shows the newest 300 actions; there is no paging or "load more". The footer shows "300 of T" when there are more.

### Prototype versus build

| Area | Prototype | Build |
|---|---|---|
| System entries | Sample rows for "Monthly credit", "Credit check failed", "Payroll month locked", "Go-live sheet loaded" | The nightly credit runs, failed checks and payroll freeze/lock are **not** in the feed (they live in `credit_runs` and `payroll_months`). Only a manual `Credit retry` appears. The go-live load writes `leave_go_live_load`, which shows with an automatic label and cannot be filtered. |
| Who | Names with role titles (Sr TL, Manager, HR) | "Admin" for all three; roles cannot be told apart. |
| Date filter | A range | From date only. |
| Reminders | "Reminder sent" rows | The label exists but nothing writes it (no reminder job; see PRD-08). |
| Read access | Sr TL, Manager and HR | Any admin; no rule. |
| Paging | Not specified | Newest 300 rows only (API allows up to 1000 but the screen never asks). |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Open the screen or call the API | Non-admin | The API uses `adminActor()`: skill check, then role must be admin. Others get 403 "Forbidden". | No Permissions rule applies, so every admin can read. |
| Leave tables missing | Admin | 503 "Leave tables are missing. Run migrations 038 and 039 on this database." | Same guard as other leave endpoints. |
| Feed sources | System | One query unions `leave_events` joined to `leave_requests` (person = the request's owner, leave ID, text, reason) and `hrms_audit` (person = target user, reason read from `detail.reason`). | A `leave_events` row cannot exist without its request (foreign key, cascade). |
| Order | Admin | Newest first by time, then ID. | |
| Row limit | Admin | `limit` defaults to 300, minimum 1, maximum 1000; anything invalid becomes 300. The screen never sends `limit`. | `total` counts all matching rows regardless of the limit. |
| Person filter | Admin | `person` must be a positive integer, else 400 "Pick a person from the list." Matches `person_id`. | Rows with no target person (Controls, Permissions, holidays, payroll pulls) never match a person filter. |
| Action filter | Admin | `action` is a label, cut to 60 characters, mapped to every code with that label. A label that maps to no code returns an empty list. | The dropdown can offer an auto-labelled action (for example "Leave go live load") that this filter cannot match. |
| From filter | Admin | `from` must be an ISO date, else 400 "Pick a date." Used as `<date>T00:00:00+05:30` (start of that IST day). | Lower bound only. |
| Leave ID filter | Admin | Letters, digits and dashes, 1 to 20 characters, else 400 "A leave ID has letters, numbers and dashes only." Applied as `ILIKE %x%`. | Hides all `hrms_audit` rows (they have no leave ID). |
| Filters combine | Admin | All filters are AND. | |
| Action dropdown contents | Admin | Distinct labels present in the data, sorted. | Built from the unfiltered data on each call; the screen keeps the first unfiltered list. |
| Person dropdown contents | Admin | Every agent, TL and Quality person who is not PCG, active or not. | Admins are not in the list; their actions show only in "Who". |
| Who column | Admin | Actor name and role label, or "System" when the actor is null. | Deleting a user sets the actor to null (foreign key `ON DELETE SET NULL`), so their history becomes "System". |
| Detail column | Admin | Leave events: stored text. Other actions: `detailOf` by code (Controls, Permissions, holidays, adjustments, people, payroll, credit retry), or a fallback of up to four simple fields. | Unknown new actions get an automatic label (underscores to spaces) and the fallback detail. |
| Reason column | Admin | Leave events: `leave_events.reason`. Others: `detail.reason`. | Free text; may hold sensitive personal detail. |
| Read-only | Everyone | The API has GET only; nothing writes through this screen. | |
| No analytics on reads | Admin | Opening or filtering the log is not itself logged. | See Open questions. |
| Writers: `hrms_audit` | System | Written by `audit()` in `lib/roster-server.ts` (roster, Controls, holidays, adjustments), `log()` in `lib/leave-people.ts` (people: added, role changes, last days, login on and off, invites, exits), `lib/leave-permissions-admin.ts` (Permissions), `lib/leave-payroll.ts` (`payroll_pulled`), `credit-status/retry` (`credit_retry`), and the go-live script (`leave_go_live_load`, no actor). | Most are in the same transaction as the change, so no change without a row. `payroll_pulled` and `credit_retry` are written outside a transaction. |
| Writers: `leave_events` | System | Written by `addEvent` in `lib/leave-requests.ts` for each state change of a request. | There is no event for "Taken" (the sweep job changes status without a row). "Cancelled (exit)" is logged as `cancelled` with text. |
| Action code length | System | `hrms_audit.action` is `VARCHAR(40)`. | New action codes must fit. |
| Indexes | System | `hrms_audit` is indexed on (target user, time); `leave_events` on (leave ID, time, ID). There is no index on time alone. | Fine at current volume; watch the unfiltered union and count. |
| Not append-only | DBA | Neither `hrms_audit` nor `leave_events` has an update or delete trigger. | Only the ledger does. |
| Retention | System | Kept indefinitely; no purge exists. | Deleting a request deletes its events (cascade). |

### Security and compliance callouts

- **Audit integrity:** the log is only as strong as the database permissions. Anyone with write access to the database can change it. Consider an append-only trigger, as on the ledger.
- **Completeness:** the feed is silent on nightly credit runs, failed checks and payroll locks, on screen views, and on a missing "Taken" event. State this when sharing the log with auditors.
- **PII:** the log names people and shows reasons and details (balances, role changes, last days). Reasons are free text and can contain medical or family information. Restrict to admins and review whether all admins should read everything.
- **Payroll and financial data:** shows each adjustment, cash-out and FnF amount with payroll month. Treat as financial records.
- **Access control:** admin role only, no Permissions rule to narrow it. Adding a rule would need a new key in the Permissions grid.
- **Actor attribution:** a deleted user becomes "System". Prefer deactivating over deleting users, or store the actor name in the row.

### Dependencies, flags, rollout

- Tables: `hrms_audit` (035), `leave_events` (039), `leave_requests`, `users`.
- Writers listed above; adding a new auditable action means adding a label in `lib/leave-audit.ts` and, ideally, a `detailOf` case.
- No feature flag, no Permissions rule.
- Rollout: none; the screen reads whatever exists. Past actions before each writer shipped are absent.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed**.

| Screen / click | ID (Proposed) | Properties (Proposed) |
|---|---|---|
| View Audit log | `audit_log.view` | row_count, total |
| Change a filter | `audit_log.filter_changed` | filter (person, action, from, leave_id), has_value |
| Clear filters | `audit_log.filters_cleared` | |
| Copy leave ID | `audit_log.leave_id_copied` | |
| Retry after error | `audit_log.retry_clicked` | |

### BE

This screen records nothing about itself. What it reads is written by other features:

| Where | Event | Written by |
|---|---|---|
| `leave_events` | applied, in_process, edited, sent, forwarded, moved_up, moved_down, approved, auto_approved, rejected, auto_rejected, cancelled, auto_cancelled, lop_converted | Leave request engine and sweep job |
| `hrms_audit` | roster_pattern_scheduled, roster_pattern_edited, roster_pattern_cancelled, roster_extra_marked, roster_channels_set, roster_team_lead_changed | Roster |
| `hrms_audit` | control_changed, holiday_added, holiday_deleted | Controls |
| `hrms_audit` | permission_changed | Permissions |
| `hrms_audit` | adjustment, cash_out, fnf_payout | Adjustments |
| `hrms_audit` | credit_retry | Credit status retry |
| `hrms_audit` | person_added, role_changed, role_change_scheduled, role_change_edited, role_change_cancelled, last_days_set, login_stopped, login_on, invite_resent, person_exited | People |
| `hrms_audit` | payroll_pulled | Payroll report |
| `hrms_audit` | leave_go_live_load (actor null) | Go-live import script |

New, **Proposed**:

| Event (Proposed) | Trigger | Properties |
|---|---|---|
| `audit_view.read` | Each audit feed call | actor_id, filters used, row_count |
| `credit.run_finished` and `credit.check_failed` rows in `hrms_audit` | Nightly credit runs and failed 9:00 am checks | kind, status, done, due (see PRD-07) |
| `payroll.month_locked` row in `hrms_audit` | `freezeDue` freezes a month | month, rows, reversals |
| `leave_events` row `taken` | Sweep marks approved leave Taken | leave_id |
| `leave_events` row `reminder` | Only if a reminder job is built | leave_id |

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 10 Audit log (10.1 `GET /api/leave/audit-log`); section 2.4 lists the audit rows each endpoint writes

### TRD

- [TRD-04 Notifications and audit](../trd/TRD-04-notifications-audit.md)
- Related: [TRD-00 Platform](../trd/TRD-00-platform.md), [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md) (does not exist yet)
- Related PRDs: [PRD-08 Controls](./PRD-08-controls.md), [PRD-09 Adjustments](./PRD-09-adjustments-cashouts.md), [PRD-11 People management](./PRD-11-people-management.md), [PRD-12 Payroll report](./PRD-12-payroll-report.md), [PRD-13 Permissions](./PRD-13-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: **none cover `lib/leave-audit.ts` or the audit-log route.** The features that write to the log have their own tests (for example `scripts/roster.test.ts`, `scripts/leave-permissions.test.ts`), but none assert that a row reaches the audit log. Every item below is a scenario to confirm in QA; the label mapping, filter and permission items should become automated tests.

### Access and content

- [ ] An admin sees "Audit log" in the menu and the table loads; a TL, Quality user and agent do not see the item and the API returns 403.
- [ ] Apply and approve a leave request: the log shows "Applied" and "Approved" with the same leave ID, the right "Who" and the reason on a rejection.
- [ ] Save a Controls change with a reason: a "Controls changed" row shows "Yearly leave count: 30 → 36" and the reason.
- [ ] Save an adjustment: an "Adjustment" row shows "+1.00 · Dec payroll", the person and the reason.
- [ ] Change a permission: a "Permission changed" row appears.
- [ ] Add a person and set last days: "Person added" and "Last days entered" rows appear, and the detail text reads correctly.
- [ ] An automatic decision (auto-approve) shows "System" under Who.
- [ ] Click Retry on Credit status: a "Credit retry" row shows "N of M credited".
- [ ] Pull the payroll report: a "Payroll report pulled" row shows the month and "month so far" or "after the lock".

### Filters

- [ ] Person filter: pick an agent; leave events for that agent and audit rows about that agent show, and Controls rows do not.
- [ ] Action filter "Approved" shows only approvals; "Controls changed" shows only those.
- [ ] From 1 Dec: nothing before 00:00 IST on 1 Dec shows; actions at 00:10 IST do.
- [ ] Leave ID "LV-12" matches any ID containing it; non-leave actions disappear.
- [ ] Leave ID with a space or 21 characters is refused with the message; the screen shows it.
- [ ] Person id `abc` or from `2026-13-01` (hand-made request) returns 400.
- [ ] Filters combine; Clear filters resets all four and reloads.
- [ ] Edge: no rows match: "No actions match these filters".
- [ ] Edge: more than 300 actions exist: the screen shows 300 and the footer shows "300 of T".
- [ ] Edge: choose "Leave go live load" in the dropdown (after the go-live import): the result is empty, though rows exist (known gap).
- [ ] Edge: an action whose actor was deleted shows "System".
- [ ] Edge: an action done at 11:50 pm IST on the 31st appears with the IST date, not the UTC date.

### Failure and integrity

- [ ] Failure: the database or API errors: "Couldn’t load the audit log" with Retry; Retry reloads.
- [ ] Failure: leave tables missing: 503 message in the error card.
- [ ] Failure / rollback: a Controls save that fails validation leaves no `control_changed` rows (audit rows are written in the same transaction).
- [ ] Failure / rollback: an adjustment that fails after the ledger insert rolls back both; no ledger line without an audit row.
- [ ] A rejection with a reason shows the reason; a cancellation without a reason shows an empty cell.
- [ ] Reads are not logged: opening the log twice adds no rows.

---

## Open questions / [TBD]

1. **System entries are missing.** The prototype shows nightly credits, failed checks and payroll locks in the log; the build records them only in `credit_runs` and `payroll_months`. Add them to the feed (see PRD-07)?
2. **Any admin reads everything,** including reasons. The prototype limits to Sr TL, Manager and HR, who are one role here. Do you want a Permissions rule (for example `audit_log`) so only some admins can read?
3. **Roles are not distinguishable.** "Who" says "Admin" for HR, Sr TL and Manager.
4. **Deleted users become "System".** Store the actor's name in the row, or never delete users.
5. **Not append-only.** `hrms_audit` and `leave_events` can be changed by anyone with database access, unlike the ledger. Add triggers?
6. **No "Taken" event** and no record of the sweep marking leave Taken; "Cancelled (exit)" is logged as a plain cancel with text.
7. **"Reminder sent" label has no writer.** Remove it, or build the reminder (PRD-08).
8. **"Leave go live load" cannot be filtered.** Add the label so it maps to its code.
9. **Person filter excludes actions with no target** (Controls, Permissions, holidays, payroll pulls). Intended?
10. **Leave ID filter hides all non-leave rows.** Intended, or show "related" rows?
11. **Date filter is lower bound only,** no end date and no time of day. Add a range?
12. **Cap of 300 rows, no paging, no export.** Is that enough for audits? A Finance request is likely.
13. **Reads are not logged.** Does compliance need a record of who viewed the log and balances?
14. **Retention:** no purge, and request deletion cascades to its events. Confirm the retention policy `[TBD — Compliance]`.
15. **Writes outside the transaction:** `payroll_pulled` and `credit_retry` can be missing if the process dies after the action. Confirm acceptable.
16. **Reasons may contain sensitive personal information.** Add guidance in each reason field and consider masking in this screen.
17. **Identity events** (sign-ins, user management) live in `identity_audit`, which is not shown here. Should the Audit log link to or include it?
18. **Metrics:** all targets are proposals; FE and BE analytics are not built.
19. **Design file and project tracker links:** TBD. `../trd/TRD-04-notifications-audit.md` and `../trd/TRD-09-permissions.md` are the names given but do not exist yet.
