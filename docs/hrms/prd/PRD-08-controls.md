# Controls: leave settings, holidays, rules, routing and daily limits

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.
>
> Code: `components/hrms/leave/ControlsScreen.tsx`, `lib/leave-controls.ts`, `lib/leave-admin.ts`, `app/api/leave/controls/route.ts`, `app/api/leave/controls/holidays/route.ts`. Prototype: `page-controls.jsx`, `data-admin.jsx` (ROUTING, PERMS), `work/screens.txt` (page 13), `work/rules.txt` (Controls table, daily limits, credit effects).

---

## 1. Problem Statement

### Summary

Controls is the one admin screen where the leave policy is set: the yearly leave count and negative balance limit, the public holiday list (with the credit each holiday adds or takes back), the notice and length rules, who approves agent requests, and the daily off limits per weekday and half. Every change is validated, saved all together or not at all, needs a written reason, and is recorded in a change log that shows old and new values.

### Problem

**What is the problem?**

Leave rules drive approvals, LOP and pay. If thresholds, notice days or limits live in code or in a database an engineer must edit, HR cannot adapt policy and nobody can say who changed a number or why. Changes that do not hang together (a longer band before a shorter one, a threshold above the maximum length) produce requests the engine cannot decide. A change to the yearly count or to a holiday also moves balances, which has payroll consequences.

**Why are we picking this?**

The brief says "Controls: every setting here is a number or a switch HR can change… Each change asks for a reason and goes in the audit log" (`work/rules.txt`, Controls table; `work/screens.txt`, page 13). Nothing is defaulted in code: the rules engine reports a setting as missing and the apply form stays closed until it is set (`parseRules`). So Controls is not optional; the leave system cannot go live without it.

**Why are we prioritizing this now?**

Inferred from the design — confirm: migration 038 seeds only the negative limit (−2). Every other setting must be entered in Controls before an agent can apply, and the first monthly credit needs the yearly count. Controls therefore gates go-live of the whole leave module.

---

## 2. Objective

HR and admins with the Controls permission can change any leave policy value safely: the value must be valid and consistent with the others, the effect is shown before saving, the change needs a reason, it applies from now only, and it is in the log for good.

### Non-goals

- Changing who can do what in the HRMS (roles and Permissions grid). That has its own screen (TRD-09); Controls only edits routing for agents.
- The 5-minute decision window. It is fixed in code and shown as "5-minute window: Fixed. Not a setting."
- Roster types and patterns (PRD-01).
- Per-person overrides of any rule.
- Rewriting history. A new rule applies to requests decided from now; a new limit does not touch leave already applied.
- Sr TL, Quality and HR daily limits. They are shown switched off ("Off for now").
- A setting for reminders or escalation. The value `reminder_days` is saved but nothing uses it (see Open questions).

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. There is no baseline because nobody has measured usage.

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** go-live readiness, all required settings set (yearly count, thresholds 1 and 2, maximum length and the five notice-band values) | Not measured yet | Complete before the first request is applied; then unchanged unless a reason is logged (Proposed — confirm with team) | The leave apply form stays closed until every required setting exists. Measurable as `loadRules` missing-list empty. |
| Guardrail: changes saved without a reason | 0 by construction | 0 | `cleanReason` rejects an empty reason; each changed value is one `control_changed` audit row. |
| Guardrail: save attempts rejected by validation or conflict (400 or 409) | Not measured yet | Under 20% of save attempts (Proposed — confirm with team) | A high share signals confusing limits or concurrent editing. Needs BE counts of rejected saves. |
| Guardrail: settings changed that have no effect on behaviour | 2 known (`reminder_days`, `threshold_3`) | 0 | See Open questions. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-controls.jsx`, `data-admin.jsx`).

### Entry point and access

- Menu: Controls (`/leave/controls`), under the admin group. The nav item has no permission condition, so every admin sees it.
- **View:** any admin. **Change:** admin with the Permissions rule `controls` on. The server enforces this on every write.

### Screen: Controls (`/leave/controls`)

Six tabs: **Leave**, **Holidays**, **Notice, thresholds, limits**, **Approval routing**, **Daily limits**, **Change log**.

**Leave tab**

| Row | Control | Range and step | Note |
|---|---|---|---|
| Yearly leave count | number | 1 to 365, steps of 0.25 | Help shows "Monthly credit = N ÷ 12 = x". |
| Negative balance limit | number | −30 to 0, steps of 0.25 | Seeded at −2. |
| Credit status | read-only | | Shows "N Mon, X of Y credited" from the last check and a link "Credit status ›". |

**Holidays tab**

- Table: Date, Holiday, "Rostered that day" (count of people), Credit, Delete.
- Credit column always reads "Credited <day after>, 12:00 am IST".
- **Add holiday** dialog: date and name; preview "Credits it will add" (people due and amount) before saving.
- **Delete holiday** dialog: preview "Credits it will take back".
- Empty: "No holidays yet".

**Notice, thresholds, limits tab**

| Group | Settings | Range |
|---|---|---|
| Notice bands | Band 1 length (days), Band 1 notice, Band 2 length, Band 2 notice, Band 3 notice | lengths 1 to 60; notice 0 to 120 days |
| Thresholds | Threshold 1, 2, 3 (days of leave that need a more senior approval) | 1 to 60 |
| Maximum length | Max length | 1 to 90 |
| Reminder days | Reminder days | 1 to 30 |
| Fixed | "5-minute window: Fixed. Not a setting." | |

Threshold 3 help: "Saved now; it starts to apply when the Sr TL and the Manager are separate roles."

**Approval routing tab**

Table by role. Only the **Agent** row is editable (options "TL, or an admin" and "Admin only"). TL and Quality rows show "Admin only" and are fixed. The Admin row reads "Leave policy doesn’t apply. The Manager is the super admin."

**Daily limits tab**

Grid for Agents and TLs: Monday to Sunday by First half and Second half, whole numbers 0 to 100. Sr TL, Quality and HR rows show disabled toggles "Off for now". Defaults seeded in migration 035: agents 5 on weekdays and 3 on Saturday and Sunday; TL 1.

**Change log tab**

Newest first, up to 300 rows: When (IST), Who ("Name (Admin)" or "System"), What, Old, New, Reason. Empty: "No changes yet". Covers settings, routing, limits, holiday adds and deletes.

**Saving**

- A bar "You have unsaved changes." with **Discard** and **Save changes** appears once something differs.
- The save dialog lists each change as old, then new, shows the warning for what changed, and needs a reason (button "Okay, save" or "Save"). Toast: "Saved and logged." For holidays: "Holiday added and logged." and "Holiday deleted and logged."

| Change | Warning shown in the dialog |
|---|---|
| Yearly count | "The new yearly count applies from this month (Month YYYY). Earlier months stay as they were. Monthly credit becomes N ÷ 12 = x." |
| Negative limit | "The new negative limit applies to new requests only. Existing balances aren’t touched." |
| Rules (thresholds, notice, max length) | "These apply to requests decided from now. Requests already decided don’t change." |
| Routing | "Waiting requests follow the new routing from now." |
| Daily limit lowered | "A lower daily limit doesn’t touch leave already applied. Approved leave stays. New requests are rejected until the count drops below the new limit." |

**States:** loading skeleton; error "Couldn’t load Controls" with retry; conflict toast "This changed, please refresh."; field errors shown under the field.

### Prototype versus build

| Area | Prototype | Build |
|---|---|---|
| Who can change | Sr TL and Manager (and HR, per role) | Any admin with the `controls` rule on; any admin can view. |
| Routing | Every role has an editable row | Only the Agent row is editable; TL, Quality and Admin are fixed. Options differ. |
| Reminders | A "reminder days" setting moves requests up | Saved only. No job reads it. |
| Threshold 3 | A third approval level | Saved, not applied yet (help text says so). |
| Save button | Hidden if the person cannot change | Shown to every admin; the server answers 403 if `controls` is off. |
| Holiday credit date | Computed by holiday | Column always prints "day after, 12:00 am IST"; the API's `creditedOn` is not used. |
| Daily limits | Agents and TLs plus Sr TL, Quality and HR | Same list; the last three are disabled. |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Read Controls | Admin | `GET /api/leave/controls` uses `adminActor()` (any admin, no rule). Returns settings with ranges, rules, routing, limits, holidays, change log, plus per-person counts for holiday previews. | Every admin can read every value and the reasons in the change log. |
| Save Controls | Admin with `controls` rule | `PUT /api/leave/controls` uses `adminActor('controls')`. Without the rule: 403 with the Permissions message. | A TL or agent never reaches the route (role admin required). |
| Save is all or nothing | Admin | All changes in one request run in one transaction; any failure rolls back everything and writes no audit rows. | |
| Serialise saves | Admin | `saveControls` takes advisory lock 727002 so two saves never interleave. | Balance work uses 727001; the two do not block each other. |
| Stale form | Admin | Optional `base` carries the old values. If the current value differs, 409 "This changed, please refresh." | `base` is optional; a client that omits it can overwrite a concurrent change. |
| Nothing changed | Admin | 400 "Nothing changed." | |
| Reason required | Admin | A reason is required: empty gives 400 "A reason is required."; over 500 characters gives "Keep the reason under 500 characters." | The one reason is stored on every audit row of that save. |
| Number validation | Admin | Each number setting is checked for type, range and step: "<Label> must be a number.", "must be between a and b.", "must be in steps of s.". Unknown key: "Unknown setting …". | Ranges in section 4. |
| Relation checks | Admin | Notice band 1 length must be shorter than band 2 ("Notice band 1 must be shorter than band 2."); notice days must not fall from band 1 to 2 or 2 to 3 ("Band 2 can’t need less notice than band 1.", "Band 3 …"); threshold 1 ≤ 2 ≤ 3 ≤ max length. | Checked against the merged result (new values over old). |
| Routing values | Admin | Agent routing must be `tl` or `admin`; the "after" value must be `admin` or `tl`. Anything else is rejected. | `loadPerms` sets the TL's `from_date` cell from the routing "after". |
| Daily limit values | Admin | Role must be agent or tl; weekday 0 to 6; half first or second; the value must be a whole number 0 to 100. | The client allows decimals; the server rejects them. |
| Limit of 0 | Admin | Accepted without a warning. The engine treats `count >= limit` as full, so every day is full. | The Team calendar's TL cell does not show a limit of 0 as Full. See PRD-06. |
| Audit per value | System | One `hrms_audit` row, action `control_changed`, per changed value, with what, old, new and reason. | The change log reads these rows. |
| Yearly count change | Admin | Triggers `topUpMonthly` for the current IST month: adds the difference to everyone credited under `monthly:` that month, with key `monthly-top:YYYY-MM:n`. The audit detail records `toppedUp`. | Earlier months are not touched. Joiners credited under `join:` are not topped up. |
| Negative limit change | Admin | Stored as a setting; applies to new requests and to conversion room; balances are not touched. | |
| Rule changes | Admin | Thresholds, bands and max length apply to requests decided from now (`loadRules` reads live). | Requests already decided stay as they were. |
| Routing change | Admin | Stored in the routing table the engine reads for new requests. | The dialog says waiting requests follow the new routing, but `saveControls` does not call `rerouteWaiting` (only Permissions changes do). See Open questions. |
| Add holiday | Admin with `controls` | `POST /api/leave/controls/holidays` with date and name. Date between 2026-01-01 and 2035-12-31; name up to 120 characters; duplicate gives 409 "<long date> is already a holiday." (the dialog also warns "This date is already a holiday." as you pick it). Audit `holiday_added`. | Date is unique. |
| Add holiday in the past | Admin | When the date is before today, `runHoliday` credits eligible people at once, keys `holiday:<day>`. | Same rules as the nightly credit (PRD-07). |
| Preview a holiday | Any admin | `GET /api/leave/controls/holidays?day=YYYY-MM-DD` returns who is rostered that day and the amount each gets or loses. | Read-only; any admin. |
| Delete holiday | Admin with `controls` | `DELETE` calls `reverseHoliday` (negative ledger lines "Holiday deleted, credit reversed", key `holiday-rev:<day>`) then removes the holiday row. Unknown date gives 404 "That holiday isn’t in the list.". Audit `holiday_deleted`. | Reversal goes below the negative limit if needed. |
| Re-add a deleted holiday | Admin | Not re-credited if it was credited before (the old key is still in the ledger). | By reading code; see PRD-07 open questions. |
| Missing settings | Employee | If any required rule setting is missing (thresholds 1 and 2, max length, five notice-band values), requests cannot be applied. | Nothing is defaulted in code. `threshold_3`, `reminder_days` and `yearly_leave_count` are not required by the rules loader. |
| Change log read | Admin | `controlsLog` returns up to 300 newest `control_changed`, `holiday_added` and `holiday_deleted` rows; "who" is "Name (Admin)" or "System". | A deleted actor shows as "System" (the foreign key sets null). |
| Who sees which tab | Admin without `controls` | The screen still shows Save and Discard (there is no `can` flag in the response). | The save fails with 403 and the Permissions message. |
| Rule `controls` default | Admin | On by default in the Permissions grid. | See TRD-09. |

### Security and compliance callouts

- **Payroll and financial data:** the yearly count, negative limit and holidays change balances and LOP, and so pay. Every value change is logged with a reason. Treat a change to these three as a payroll event.
- **Audit:** `control_changed`, `holiday_added`, `holiday_deleted` are in `hrms_audit` and shown in the Audit log (PRD-10). The table is not append-only at database level; only the application writes it.
- **Access control:** write access is admin role plus the `controls` rule. Read access is any admin. The change log shows reasons to every admin.
- **Concurrency:** lock 727002 and the optional `base` check protect against lost updates. Without `base`, a second admin's save overwrites.
- **Policy drift:** two settings are accepted but ignored (`reminder_days`, `threshold_3`). An admin may believe they have changed behaviour when they have not.

### Dependencies, flags, rollout

- Tables: `leave_settings`, `holidays`, `limits_by_role`, `hrms_permissions`, `hrms_audit`, `leave_ledger` (migrations 035, 038, 052).
- Libraries: `lib/leave-credits.ts` (`topUpMonthly`, `runHoliday`, `reverseHoliday`), `lib/leave-requests.ts` (`loadRules`, `parseRules`), `lib/leave-permissions-rules.ts`.
- Permissions rule `controls` (see TRD-09).
- No feature flag.
- Rollout: before the first request, an admin must fill every required setting and set the yearly count. Confirm "Credit status" shows a clean check after the first 1st-of-month.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed**.

| Screen / click | ID (Proposed) | Properties (Proposed) |
|---|---|---|
| View Controls | `controls.view` | tab, can_edit |
| Switch tab | `controls.tab_clicked` | tab |
| Edit a field | `controls.field_changed` | setting |
| Click Discard | `controls.discard_clicked` | |
| Click Save changes | `controls.save_clicked` | changed_count |
| Confirm in dialog | `controls.save_confirmed` | changed_count |
| Save result | `controls.save_result` | ok, error (validation, conflict, forbidden) |
| Add or delete holiday | `controls.holiday_add_clicked`, `controls.holiday_delete_clicked` | |
| Credit status link | `controls.credit_status_clicked` | |

### BE

Already logged:

| Where | Event | Detail |
|---|---|---|
| `hrms_audit` | `control_changed` (target user null) | what, old, new, reason, `toppedUp` (yearly count only) |
| `hrms_audit` | `holiday_added` (target user null) | what, old, new ("Added <date> · <name>. N holiday credits added"), reason, day, credited |
| `hrms_audit` | `holiday_deleted` (target user null) | what, old, new ("Deleted. N holiday credits reversed"), reason, day, reversed |
| `leave_ledger` | Monthly credit (top-up), Holiday credit and reversal | amount, key, description |
| `credit_runs` | `holiday` and `monthly` runs triggered by `change` | counts |

New, **Proposed**:

| Event (Proposed) | Trigger | Properties |
|---|---|---|
| `controls.save_rejected` | 400, 403 or 409 on a save | reason, setting |
| `controls.setting_unused` | A setting with no reader is changed | setting (for `reminder_days`, `threshold_3`) |

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 4 Controls (4.1 `GET /api/leave/controls`, 4.2 `PUT /api/leave/controls`, 4.3 to 4.5 holidays)

### TRD

- [TRD-06 Controls](../trd/TRD-06-controls.md)
- Related: [TRD-05 Credits](../trd/TRD-05-credits.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md) and [TRD-04 Notifications and audit](../trd/TRD-04-notifications-audit.md) (the last two do not exist yet)
- Related PRDs: [PRD-07 Leave credits](./PRD-07-leave-credits.md), [PRD-10 Audit log](./PRD-10-audit-log.md), [PRD-13 Permissions](./PRD-13-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests that touch this area: `scripts/leave-rules.test.ts` ("rules: every setting must exist, nothing is defaulted"; routing: who decides for an agent), `scripts/leave.test.ts` ("daily limit: only days already at the limit warn, a full day counts in both halves"), `scripts/leave-permissions.test.ts` (titles carry the live thresholds). **No shipped test covers `validateNumber`, `validateRelations`, `saveControls`, `addHoliday` or `deleteHoliday`**; unchecked items below are scenarios to confirm in QA, and the validation items should become automated tests.

### Settings and validation

- [ ] Set the yearly count to 36, give a reason, save: toast "Saved and logged.", the Change log shows old 30 and new 36 with the reason, and everyone credited this month gets the difference once.
- [ ] Save with an empty reason: 400 "A reason is required."; nothing changes.
- [ ] A 501-character reason is refused.
- [ ] Yearly count 400, or 30.1, is refused with the range or step message.
- [ ] Negative limit −31 is refused; −2.5 is accepted.
- [ ] Band 1 length 7 and band 2 length 7 is refused ("Notice band 1 must be shorter than band 2.").
- [ ] Band 2 notice lower than band 1 notice is refused.
- [ ] Threshold 3 below threshold 2, or max length below threshold 3, is refused.
- [ ] Edge: change two settings where one is invalid; neither is saved and no audit rows exist.
- [ ] Edge: two admins edit at once; the second save gets 409 "This changed, please refresh." (when `base` is sent).
- [ ] Edge: a save with nothing changed returns "Nothing changed."
- [ ] Edge: daily limit typed as 2.5 is refused by the server.
- [ ] Edge: lower a Monday limit from 5 to 2 where 4 people already have leave that day; approved leave stays and new requests for that day are refused.
- [ ] Edge: daily limit 0 makes every day full for that role (record the behaviour).
- [ ] Rule changes apply from now: a request decided before the change keeps its decision.

### Holidays

- [ ] Add a future holiday: no credit yet; "Rostered that day" shows a count; the preview lists "Credits it will add".
- [ ] Add a holiday dated yesterday: credits post at once; each eligible person has one `holiday:<day>` line.
- [ ] Add a date already in the list: the dialog warns "This date is already a holiday." and the API returns 409 "<long date> is already a holiday."
- [ ] Add a date outside 2026 to 2035: refused.
- [ ] Delete a credited holiday: reversal lines appear, the holiday is gone, the log shows `holiday_deleted`.
- [ ] Edge: the person's balance is below the negative limit after a reversal; the reversal still posts.
- [ ] Failure / rollback: delete a holiday that is not in the list: 404 "That holiday isn’t in the list."
- [ ] Failure / rollback: a credit failure while adding a past holiday should leave the holiday row and credits consistent (confirm; today the credit step records a run and the 9 am check fills the gap).

### Access

- [ ] An admin with `controls` off can open Controls and read every value, and a save returns 403 with the Permissions message even though Save is shown.
- [ ] A TL, Quality or agent cannot call the Controls API (403).
- [ ] Any admin can load the holiday preview.

### Routing

- [ ] Set the Agent row to "Admin only": new requests from agents go to an admin; the log records it.
- [ ] TL, Quality and Admin rows are not editable in the UI, and the API refuses values other than `tl` or `admin` for the agent row.
- [ ] A request already waiting when routing changes is not re-routed by Controls (see Open questions).

---

## Open questions / [TBD]

1. **`reminder_days` does nothing.** It is saved and logged, but no job reads it; there is no reminder or move-up job, and the audit label "Reminder sent" has no writer. Build the reminder, or hide the setting?
2. **`threshold_3` is saved but not applied** until Sr TL and Manager are separate roles. Confirm the plan, and the date the roles will split.
3. **Routing dialog text vs code:** the dialog says "Waiting requests follow the new routing from now", but Controls does not call `rerouteWaiting` (Permissions changes do). Fix the text or call it.
4. **Routing scope:** the prototype lets every role's routing change; the build allows only the Agent row. Confirm.
5. **Save shown without permission:** admins without `controls` see Save and get a 403. Return a `can` flag and hide Save, as the design brief asks for hidden actions.
6. **Nav shows Controls to every admin**, and every admin can read all values and reasons. Confirm that is intended.
7. **Limit of 0:** accepted without warning; the engine treats it as full; the calendar's TL cell ignores 0. Block 0, or warn.
8. **Client vs server on limits:** the client allows decimals; the server rejects them. Align.
9. **Holiday "Credit" column** always prints "Credited <day after>, 12:00 am IST" and ignores the API's `creditedOn`. For a past holiday this is wrong. Fix.
10. **Yearly-count top-up** only covers `monthly:` credits, not part-month `join:` credits. Confirm.
11. **`base` is optional**, so a client that omits it can overwrite. Make it required?
12. **Change log is capped at 300 rows** with no paging or filters (a full log is in the Audit log, PRD-10).
13. **Deleting a credited holiday then re-adding it** does not re-credit (see PRD-07). Decide.
14. **Daily limits for Sr TL, Quality and HR** are "Off for now". Confirm the plan.
15. **Seeded defaults:** migration 038 seeds only the negative limit. The go-live values for the yearly count and rules are not in the code; record them here when decided: `[TBD — HR]`.
16. **Tests:** validation, save, and holiday add and delete have no automated tests.
17. **Metrics:** all targets are proposals; FE and BE analytics not built.
18. **Design file and project tracker links:** TBD.
