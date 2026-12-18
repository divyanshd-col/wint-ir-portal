# Roster: week-off types, assignments, extra days, skills and team leads

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.

---

## 1. Problem Statement

### Summary

The Roster is the single place where the CX team's weekly off days are set and seen. Every person is on one of four week-off "types" that rotate by themselves every Monday. Team leads and admins change a person's type from a future Monday, mark week-offs that someone actually worked, tag work channels ("Skills") and (admins only) change who a person reports to. Leave, LOP, holidays and extra days appear on the same grid, and any type change recalculates leave that was already booked.

### Problem

**What is the problem?**

Leave is charged in days, and which days cost a leave day depends on each person's week-offs (a week-off is free, a rostered public holiday costs 1 day). Without one source of truth for week-offs, balances, notice, "days away in a row" and the daily limit cannot be worked out correctly. Week-offs also rotate, so a static weekday list per person is not enough. Inferred from the design — confirm: before the Roster, week-offs were kept outside the portal, so TLs could not see who is off on a given day and leave balances could not be trusted.

**Why are we picking this?**

The leave engine (PRD-02, PRD-03, PRD-04) reads the Roster on every request: charged days, stretch length, daily limits per role and the leave preview all call `patternOn`. Roster is therefore a hard dependency of leave, not a nice-to-have. Inferred from the design — confirm: giving TLs a grid of team week-offs and leave in one view replaces separate spreadsheets.

**Why are we prioritizing this now?**

The roster is defined to start on 1 Nov 2026 (`ROSTER_START`); days before that show as "no type" and cannot be marked. The leave engine cannot go live without it. Inferred from the design — confirm: the rotation data was to be loaded once (see `scripts/import-roster.mjs`) and then carry on by itself, so correctness of the first load and of later changes matters most.

---

## 2. Objective

Everyone in the CX team has a correct week-off type for every day from 1 Nov 2026, the rotation moves by itself every Monday, and the right people (admins for anyone, TLs for their own team) can change it safely, with leave and balances recalculated in the same step and a full audit trail.

### Non-goals

- Self-service for agents. Agents cannot change their own type or mark their own extra days (the Roster skill is switched off for agents by migration 037; see Open questions).
- Approval of extra days. Marks by a TL or admin credit the balance immediately (no approval step is built).
- Messaging the person affected. A type change shows in their Statement; no notification is sent (the dialog says so).
- Fixed (non-rotating) week-off types. The data model supports them (`rotates = false`) but none are used.
- PCG-domain staff. Roster covers the CX team only (`isCxDomain`).
- Shift timings, attendance or payroll export. The Roster only holds week-offs, extra days, skills and reporting lines.

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. No product analytics exist for the HRMS yet, so every current value is "Not measured yet".

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** share of active CX agents and TLs with a roster type for today | Not measured yet | 100% (Proposed — confirm with team) | Query: active non-PCG agents/TLs with a non-cancelled assignment starting on or before today. Grid shows "No type" otherwise. |
| Guardrail: scheduled-change saves rejected because leave changed since preview (409 "Leave changed since you previewed, review again.") | Not measured yet | Under 5% of saves (Proposed — confirm with team) | Signals concurrency with leave edits or approvals around a type change. Needs a BE counter (new work). |
| Guardrail: manual balance adjustments for the same person within 7 days of a roster change | Not measured yet | 0 per month (Proposed — confirm with team) | Computed from `hrms_audit` (`roster_pattern_*` against `adjustment`). Non-zero means the automatic recalculation missed a case. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-roster.jsx`, `page-team.jsx`, `cmp-apply.jsx` in the design prototype folder).

### Entry points

- Menu item "Roster" in the HRMS shell (`/roster`), shown to admin, TL and quality by default. Agents do not see it unless an admin switches the `roster:view:access` skill on in Settings > Skills.
- Home "Your roster" card (read-only summary for the person, see PRD-02).

### Screen: Roster (`/roster`)

Four tabs:

| Tab | Who sees it | What it shows |
|---|---|---|
| Grid | Everyone with view access | People down the side, days across. Day, Week and Month views (last choice remembered in the browser as `wint_roster_view`). Toolbar: Today, previous, next. |
| Scheduled changes (count) | Everyone with view access | Future type changes. Edit and Cancel on rows the viewer may change. |
| Skills | Everyone with view access | Work channels per person: Chats, Calls, Emails, ORM. |
| Team leads | Admin only | Who each agent reports to, with "Change team lead". |

Grid legend (real labels): Working, Week-off, Leave, LOP, Holiday, Extra day worked. Half days are shown as half cells.

Grid columns: person (grouped under "<TL name>’s team · n" or "No team lead assigned"), roster type, one cell per day, Balance (only if the viewer may see it; opens the Statement dialog), Actions ("Change type", "Mark") on rows the viewer may edit.

Filters: search, team, type, role, status.

### Dialogs

- **Change type** / **Edit scheduled change**: pick a type 1 to 4, a start Monday (tomorrow or later), a reason (required, 500 characters). A preview panel "Leave that will be recalculated" lists each leave request touched, days given back or deducted, and any LOP created. If a day would go over the daily limit, a warning dialog "A day will go over the limit" is shown; the save is still allowed. Footer note: "<first name> isn’t sent a message. The change shows in their Statement."
- **Cancel scheduled change**: reason required. The rotation carries on as before and any leave it moved is put back.
- **Mark extra day worked**: lists week-offs from 1 Nov 2026 to today not already marked (newest first), full day / first half / second half, reason required.
- **Change team lead** (admin only): pick an active TL, reason required, effective from today.
- **Statement dialog**: the person's leave statement (see PRD-02).

### States

| State | What the user sees |
|---|---|
| Loading | Skeleton grid while `/api/roster` loads. |
| Empty (no people) | "No one on the roster yet". |
| Empty (filters) | "No one matches these filters". |
| Error | "Couldn’t load the roster" with retry. |
| Before roster start / no type | Neutral "none" cells. |
| No permission to edit | No Actions column buttons for that row. |
| Leave tables missing | Roster still works; balances and leave cells are left out (`leaveReady`). |

### Prototype versus build

The prototype showed three fixed patterns ("Pattern 1 to 3", "Change pattern") over a two-week grid, an agent self-claim "I worked on a week-off" with TL approval, and Sr TL, Manager and HR roles. The build uses four weekly-rotating **types**, adds Day/Week/Month views, filters, Scheduled changes, Skills and Team leads tabs, and has TL/admin-only extra-day marking. See Open questions for the full list.

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Open Roster page | Admin, TL, quality; agent only if `roster:view:access` is on | Page and `GET /api/roster` require skill `roster:view:access`. | Migration 035 seeds admin and TL view+manage, quality view. Migration 037 removes agent view. Admin always has access. |
| Edit rights shown on grid | Admin, TL with `roster:manage:access` | `canEdit` per row is computed on the server: (`roster_set` or `extra_days` Permission on) and manage skill and (admin, or TL whose report it is). | UI hides buttons from this flag but the API re-checks every call (`assertCanEdit`). |
| Who a TL may edit | TL | A TL may edit only people who report to them by user id in `reporting_lines`, never themselves. | Matching is by id, not by the TL's name text. Migration 035 seeded lines by exact `tl_name` match; unmatched people appear under "No team lead assigned". |
| Who an admin may edit | Admin | Anyone on the roster. | Admin has no own leave (rule `own`), but can have a roster row. |
| People on grid | All viewers | Active, non-PCG users with role agent or TL, plus anyone with an active assignment. | `isCxDomain`: `platform_domain != 'pcg'`; "both" cross-workspace admins are in. |
| Week-off type of a day | System | Type for a date = latest non-cancelled anchor on or before the date, advanced one type for every Monday passed (1 to 2 to 3 to 4 to 1). | Types: 1 Sat+Sun off, 2 Thu+Fri off, 3 Tue+Wed off, 4 Mon+Sun off. No anchor, or date before 1 Nov 2026: no type ("none"). |
| Rotation cycle length | System | Cycle = number of patterns with `rotates` not false (4 today). | Types after the rotating ones would be fixed and never rotate. None exist. |
| Initial load | Operator | `scripts/import-roster.mjs file.csv --week <Monday> [--apply]` previews by default, writes only with `--apply`. | Re-running cancels (soft) earlier rows for listed people; type must be 1 to 4; week must be a Monday. Needs database URL in env. |
| Schedule a type change | Admin, TL (own team) | `POST /api/roster/assignments` with userId, toPattern, start, reason, expectedFingerprint. Requires Permissions rule `roster_set`. | Rule failures return 4xx with plain messages (see next rows). |
| Start date rule | Admin, TL | Start must be tomorrow or later, a Monday, and at most 365 days ahead. | "The change must start tomorrow or later. Past days never change." / "The rotation moves on Mondays, so a change must start on a Monday." / "A change can be scheduled up to 12 months ahead." |
| Same type | Admin, TL | Reject if the chosen type equals the type the person would already be on that week. | "That’s already the type they’ll be on that week. Pick a different one." |
| One future change per person | Admin, TL | Reject a second future change. | "This person already has a scheduled change. Edit or cancel it first." |
| Reason | Admin, TL | Reason is required and at most 500 characters on schedule, edit, cancel, extra mark and team-lead change. | `cleanText` rejects non-string bodies; `asId` rejects non-numeric ids. |
| Preview before save | Admin, TL | `POST /api/roster/assignments/preview` returns the leave that would change and a SHA-256 fingerprint of that plan. | Save sends `expectedFingerprint`; if leave changed since, 409 "Leave changed since you previewed, review again." Nothing is saved. |
| Leave recalculation | System | On create, edit or cancel, `planMutation` rebuilds charged days for that person's non-cancelled leave from the new roster, gives back or deducts days, and writes ledger lines "Pattern change recalculation". | Deduct beyond the negative limit (default -2) becomes LOP. A to B to A returns to the starting balance (tested). Everything in one transaction, with `SELECT ... FOR UPDATE` on the person's `users` row. |
| Daily limit on recalculation | System | Days that would go over the daily limit produce warnings (`limitWarnings`) only. | Warnings never block a save. Limits: `limits_by_role` (TL 1; agent 3 on Sat/Sun, 5 on weekdays, per half). |
| Edit a scheduled change | Admin, TL | `PATCH /api/roster/assignments/[id]` with toPattern, start, reason, expectedUpdatedAt, expectedFingerprint. | Stale `expectedUpdatedAt` is rejected (someone else edited). Same date rules as create. |
| Cancel a scheduled change | Admin, TL | `DELETE /api/roster/assignments/[id]` with reason. Soft cancel: `cancelled_at`, `cancelled_by_user_id`, `cancel_reason`. | Row is never deleted. Earlier type applies again and moved leave is put back. |
| Duplicate anchor | System | Unique index `uq_roster_assign_active_day` allows one active assignment per person per start date. | Second concurrent create fails at the database; surfaces as an error to retry. |
| Mark extra day: eligible days | Admin, TL (own team) | `GET /api/roster/extra-marks?userId=` returns week-offs from 1 Nov 2026 to today not already marked, newest first. Requires Permissions rule `extra_days`. | Today's week-off is included. Future days are never offered. |
| Mark extra day: save | Admin, TL (own team) | `POST /api/roster/extra-marks` with userId, day, half (full, first, second), reason. Inserts `roster_extra_marks` and a ledger line "Extra day worked" of +1 (full) or +0.5 (half) in the same transaction. No approval. | Day must be today or earlier, on or after 1 Nov 2026, a week-off for that person, and not already marked (also a unique index; 409 "This person already has an extra day on that date."). |
| Extra day from an earlier month | Admin, TL | The credit is booked in the current month with note "Worked on <date>, added in <Month Year>". | Inferred from the design — confirm: avoids reopening a month already sent to payroll. There is no payroll-lock check on marks (see Open questions). |
| Leave tables missing | System | Extra mark still records, but skips the ledger line when leave tables are not ready. | `leaveReady`. Only relevant on a database without migrations 038/039. |
| Work channels (Skills) | Admin, TL (own team) | `PUT /api/roster/channels` with userId and a channels list (any of Chats, Calls, Emails, ORM). The list replaces the old one, all or nothing, in one transaction with a lock on the person's `users` row. Requires `roster_set`. Audit `roster_channels_set` with the channels. | A missing or malformed list is rejected so it can never clear channels by accident. Informational only; nothing in leave or routing reads it. |
| Change reporting line | Admin only | `POST /api/roster/reporting-lines` with userId, tlUserId, reason. Requires Permissions rule `role_change`. Effective from today. | Person must be an agent; chosen person must be an active TL; not self; nobody changes their own TL. Both must be active and CX. Same TL again returns `unchanged` and writes nothing. Audit `roster_team_lead_changed` (from, to, reason). TL-level requests that are waiting follow the new TL because the decider is read from the current reporting line; this route writes no request event and sends no notice. The People page flow (`changeTl` in `lib/leave-people.ts`, TRD-08) does both and uses the same audit action name. |
| Balance column and Statement | Admin (everyone), TL (own team), person (self) | Balance is returned only if `canSeeBalance`; `GET /api/roster/statement` returns 403 "Forbidden. You can only see your own team’s balances." otherwise. | Balance null when the person has no ledger yet ("no balance loaded"). Quality sees roster but not others' balances. |
| Audit | System | Each write logs to `hrms_audit` in the same transaction as the change. | Actions listed in section 6. |

### Security and compliance callouts

- **Financial and payroll impact:** a type change or extra day writes to the append-only `leave_ledger` (a database trigger blocks update and delete). Leave balance feeds payroll adjustments (see TRD-07), so every roster write that touches balance must stay inside one transaction with its audit row.
- **PII:** the grid shows employee names, team lead, balance and leave status. Balance visibility is limited by `canSeeBalance`; Roster must never be exposed to non-CX roles.
- **Access control:** three layers must all hold: skill (`roster:view|manage:access`), Permissions rule (`roster_set`, `extra_days`, `role_change`) and per-target check (`canEditTarget`). Removing any one in a refactor opens editing of other teams.
- **Audit:** all roster writes are recorded with actor, target and detail JSON. The audit table is readable only from the Audit log page for admins.

### Dependencies, flags, rollout

- Depends on: `users`, `reporting_lines`, `roster_patterns`, `roster_assignments`, `roster_extra_marks`, `work_channels`, `limits_by_role`, `hrms_audit` (migration 035); rotation (036); agent view removal (037); leave engine tables for balances and reconciliation (038, 039).
- Permissions grid (21 rules by role): `roster_set`, `extra_days`, `role_change`, plus `see_team` and `see_everyone` for team views.
- Skills: `roster:view:access`, `roster:manage:access`.
- No feature flag. Rollout was a one-time CSV load, then self-maintaining rotation.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end today. Everything below is **Proposed** and would be new work.

| Screen / event | ID (Proposed) |
|---|---|
| Screen view: Roster grid | `roster_grid.view` |
| Screen view: Scheduled changes, Skills, Team leads tabs | `roster_scheduled.view`, `roster_skills.view`, `roster_team_leads.view` |
| Switch Day / Week / Month | `roster_grid.view_changed` |
| Click "Change type" | `roster_grid.change_type_clicked` |
| Preview loaded, warnings shown | `roster_change_dialog.preview_loaded`, `roster_change_dialog.limit_warning_shown` |
| Confirm change, 409 shown | `roster_change_dialog.save_clicked`, `roster_change_dialog.conflict_shown` |
| Click "Mark" and confirm | `roster_grid.mark_clicked`, `roster_mark_dialog.save_clicked` |
| Open Statement from Balance | `roster_grid.balance_clicked` |

### BE

Already logged (no new work):

| Where | Event | Detail |
|---|---|---|
| `hrms_audit` | `roster_pattern_scheduled` | toPattern, start, reason, leaveChanges, net |
| `hrms_audit` | `roster_pattern_edited` | id, toPattern, start, reason, leaveChanges, net |
| `hrms_audit` | `roster_pattern_cancelled` | id, reason, leaveChanges, net |
| `hrms_audit` | `roster_extra_marked` | day, half, reason, credited |
| `hrms_audit` | `roster_channels_set` | channels (the new full list) |
| `hrms_audit` | `roster_team_lead_changed` | from, to, reason |
| `leave_ledger` | "Pattern change recalculation", "Extra day worked" | amount, description, created_by_user_id |

New, **Proposed**: counters for preview 409 conflicts, preview-to-save rate, and time from schedule to effective date; a dashboard query for the primary metric.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Roster area: `../api/roster.md`

### TRD

- [TRD-01 Roster](../trd/TRD-01-roster.md)
- Related: [TRD-00 Platform](../trd/TRD-00-platform.md), [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md), [TRD-10 Team views](../trd/TRD-10-team-views.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: `scripts/roster.test.ts`, `scripts/leave.test.ts`, `scripts/leave-permissions.test.ts`. Unchecked items are scenarios to confirm in QA.

- [ ] Rotation: a person on type 1 in the week of 2 Nov 2026 is on type 2 the next Monday, and on type 1 again after four weeks.
- [ ] Four-week roster: each person's week-offs match the type table (Sat+Sun, Thu+Fri, Tue+Wed, Mon+Sun).
- [ ] Anchor reset: scheduling type 3 from a Monday changes that week and every week after, and nothing before.
- [ ] Cancel a scheduled change: the earlier type applies again and leave that had moved is restored.
- [ ] Start date today or in the past is rejected ("must start tomorrow or later").
- [ ] Start date that is not a Monday is rejected.
- [ ] Start date 366 days ahead is rejected; 365 days ahead is accepted.
- [ ] Choosing the type the person is already on that week is rejected.
- [ ] A second future change for the same person is rejected until the first is edited or cancelled.
- [ ] Reason empty, or 501 characters, is rejected for every roster write.
- [ ] Edge: a TL tries to change their own type, or someone from another team: 403.
- [ ] Edge: admin changes a type for a person with leave booked on a day that becomes a week-off: days are given back and a "Pattern change recalculation" ledger line is written.
- [ ] Edge: change that makes a week-off become a working day for a person with an approved leave: days are deducted; beyond the -2 limit the rest becomes LOP.
- [ ] Edge: type A to B to A returns balance to where it started.
- [ ] Edge: a change that pushes a day over the daily limit shows "A day will go over the limit" and still saves.
- [ ] Extra day: marking a Saturday week-off for a type 1 person credits +1 with a single "Extra day worked" ledger line.
- [ ] Extra day: half (first or second) credits +0.5.
- [ ] Extra day: day before 1 Nov 2026, a future day, a working day, or an already-marked day is rejected with the matching message.
- [ ] Extra day for an earlier month is credited this month with the "Worked on ... added in ..." note.
- [ ] Reporting line: admin sets agent to an active TL; the new TL sees the person's waiting TL-level requests in Approvals; non-admin gets 403; self and non-agent are rejected; choosing the same TL changes nothing and writes no audit row.
- [ ] Balance column and Statement dialog show only for admin, own TL and self; others get 403.
- [ ] PCG-only users never appear on the grid.
- [ ] Failure / rollback: preview, then someone approves or cancels leave for that person, then Save: 409 "Leave changed since you previewed, review again." and no roster row, ledger line or audit row is written.
- [ ] Failure / rollback: an error in ledger writing during a type change rolls back the roster row and the audit row (single transaction).
- [ ] Failure / rollback: two admins edit the same scheduled change; the second save is rejected on `expectedUpdatedAt`.
- [ ] Skills: with `roster:view:access` removed, `/roster` and `/api/roster` return forbidden; adding it in Settings > Skills restores access.
- [ ] Importer: running without `--apply` writes nothing; re-running with `--apply` cancels earlier rows instead of deleting them.

---

## Open questions / [TBD]

1. **Prototype versus build, patterns:** prototype had three fixed "Patterns" and "Change pattern"; build has four rotating "Types" and "Change type". Which is the intended product language? Confirm the rotation rule with operations.
2. **Prototype versus build, self-claim extra days:** the prototype let agents claim "I worked on a week-off" for TL approval, and had a "Did they work?" flow after a reject. The build only lets a TL or admin mark extra days and credits at once. The `roster_extra_marks.status` column (default `marked`) is unused and the migration comment says approval is "Phase B". Is Phase B still planned?
3. **Agent view:** the prototype let agents view the roster; migration 037 switches it off by default. Confirm this is intended and who should own turning it on.
4. **Roles:** Permissions rule titles refer to "the Sr TL or the Manager" while the portal has only `admin`. Plan for splitting roles?
5. **No payroll-month lock on extra-day marks:** marking a day from an earlier month credits the current month, but nothing stops a mark after the payroll window for the original month closed. Confirm finance is happy.
6. **No notification on a roster change** (by design in the dialog). Confirm that people learn of a changed week-off only via their Statement and Home "Scheduled change".
7. **Fixed types** (`rotates = false`) are supported in data but have no UI to create them. Needed?
8. **Reversal of extra marks:** `reversed_at` exists and is respected on reads, but there is no UI or API to reverse a mark. How are mistaken marks corrected today (manual ledger adjustment)?
9. **Prototype window text:** prototype mark dialog used "October 2026"; build uses roster start 1 Nov 2026. Confirm 1 Nov 2026 is the true go-live.
10. **Team lead matching:** initial `reporting_lines` were seeded by exact `tl_name` text match in migration 035; people that did not match show "No team lead assigned". Is there a clean-up list?
11. **Metrics:** all targets above are proposals. No baseline exists.
12. **Analytics:** no FE or BE product analytics exist; confirm tool choice before any click IDs are built.
13. **Design file and project tracker links:** TBD.
14. **API and TRD documents** linked above (`../api/roster.md`, `../trd/TRD-01-roster.md`) are to be produced alongside these PRDs; confirm names.
