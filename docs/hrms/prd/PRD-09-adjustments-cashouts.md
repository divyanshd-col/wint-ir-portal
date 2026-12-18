# Adjustments, cash-outs and Paid in FnF

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.
>
> Code: `components/hrms/leave/AdjustmentsScreen.tsx`, `lib/leave-adjust.ts`, `app/api/leave/adjustments/route.ts`, the ledger trigger in `db/migrations/038_leave_engine.sql`, and the payroll side in `lib/leave-payroll.ts`. Prototype: `page-adjust.jsx`, `work/screens.txt` (page 12), `work/rules.txt` (cash-outs and FnF).

---

## 1. Problem Statement

### Summary

Adjustments is the one admin screen that changes a person's leave balance by hand. It records three kinds of ledger entry: an **adjustment** (a plus or minus correction), a **cash-out** (leave days paid as money instead of taken) and **Paid in FnF** (the whole remaining balance paid when someone has left). Each entry carries a written reason and is tagged to a payroll month, so payroll pays it once. Nothing is ever edited or deleted: a mistake is fixed with a new entry.

### Problem

**What is the problem?**

Balances sometimes need a hand correction (a missed credit, a go-live error, a one-off grant), HR pays out leave for cash, and at exit the remaining balance must be paid. If these changes are made in the database or in a spreadsheet, nobody can say who changed a balance or why, payroll can pay a cash-out twice or miss it, and a retry or a double-click can post the same entry twice.

**Why are we picking this?**

The brief lists Adjustments as a required page (`work/screens.txt`, page 12) and states the rules: every change needs a reason, "Nothing is edited or deleted. Mistakes are fixed with a new entry", an entry is tagged to a payroll month so it lands in the right payroll, and "Nobody can change their own balance" (`work/rules.txt`). The build adds a stronger guarantee than the design: the ledger table refuses updates and deletes at the database level (trigger `leave_ledger_append_only`), and each save can carry a request ID so a repeat is recognised and ignored.

**Why are we prioritizing this now?**

Inferred from the design — confirm: the leave engine is live from the 1 Nov 2026 roster start with go-live balances loaded by script. The first corrections and the first exits (people reaching their last day) need a controlled way to change balances, or the team will go to the database.

---

## 2. Objective

An admin with the right permission can correct a balance, pay out leave or settle an exit balance in under a minute, with a reason, an exact preview of the effect, and a guarantee that the entry is saved once, is tagged to the right payroll month, cannot be changed afterwards, and can be traced to the person who made it.

### Non-goals

- Changing your own balance. Blocked for everyone.
- Editing or deleting an entry. The ledger is append-only.
- Approving or reviewing entries by a second person. There is no maker-checker step (see Open questions).
- Producing the payroll file. That is the Payroll report (PRD-12, `lib/leave-payroll.ts`); this screen only writes entries payroll reads.
- Sending a message to the person. The preview says "No message is sent."
- Bulk or file-based adjustments. One person per entry.
- Recovering a negative balance at exit. A negative balance at exit is "left as it is and recovered in FnF"; the screen records nothing for it.
- Cancelling leave on exit and stopping the login (the People flow, PRD-11, `lib/leave-people.ts`).

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. There is no baseline yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** share of hand-made balance changes made through this screen rather than directly in the database | Not measured yet | 100% (Proposed — confirm with team) | Compare ledger rows with `created_by_user_id` set and an `hrms_audit` row (`adjustment`, `cash_out`, `fnf_payout`) against ledger rows with neither. |
| Guardrail: duplicate entries from a retry or double-click (same request ID twice) | 0 by construction (unique index on user and credit key) | 0 | The second submit returns `duplicate: true` and writes nothing. |
| Guardrail: entries without a reason or payroll month | 0 by construction (reason required; month set at insert) | 0 | Check with a query on `entry_type IN ('Adjustment','Cash-out','Paid in FnF')`. |
| Guardrail: entries after the payroll lock that arrive as reversal items | Not measured yet | Track only (Proposed — confirm with team) | Shows how often HR changes a month already paid. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-adjust.jsx`).

### Entry point and access

- Menu: "Adjustments and cash-outs" (`/leave/adjustments`), group Admin, shown only to admins, and only while at least one of the Permissions rules `adjust` or `cash_out` is on.
- The tabs shown follow the rules: **Adjustment** needs `adjust`; **Cash-out** and **Paid in FnF** need `cash_out`. **Recent** is always shown to anyone who can open the page.
- The server checks on every write, not just on the menu.

### Screen: Adjustments (`/leave/adjustments`)

Tabs: **Adjustment** | **Cash-out** | **Paid in FnF** | **Recent**.

**Adjustment tab**

1. **Person**: searchable list of active agents, TLs and Quality people. Not yourself.
2. **Amount**: a field with − and + buttons in steps of 0.25. A typed value is rounded to the nearest quarter. Negative removes days; positive adds days.
3. **Reason**: required, up to 500 characters.
4. **Preview** (updates as you type):

| Row | Content |
|---|---|
| Balance now | Current balance (sum of the ledger) |
| line | The signed amount |
| Balance after | New balance; shown in orange when below the negative limit: "below −2.00. New leave will be LOP until it’s back above." |
| Payroll month tag | "<Mon> payroll" with the date range (25th to 24th), and ", after the 24th" when you are saving on a day after the 24th |
| Who sees it | The person sees the entry in their Statement. "No message is sent." |

5. Button **Save adjustment**. Toast: "<Kind> saved for <name>. Lands in <Mon> payroll."

**Cash-out tab**

Same layout. The amount must be positive and no more than the person's **available** days (balance minus held days). The preview says "Only X is available to cash out." when over. Button **Save cash-out**. The ledger line is negative.

**Paid in FnF tab**

- The list is people whose login has stopped (status disabled) in the roles above. The amount is not typed: it is the whole remaining balance, shown as a read-only line.
- Preview line: "Marked “Paid in FnF”, so payroll doesn’t pay it again."
- Button **Record FnF payout**.
- Empty: "No one is waiting for an FnF payout" (the body says "who still have a balance", but the list does not filter on balance; see Open questions).

**Recent tab**

The last 200 entries, newest first. Columns: Entered, Type, Person, Amount, Payroll month, By, Reason. Footer: "Nothing is edited or deleted. Mistakes are fixed with a new entry." Empty: "No adjustments or cash-outs yet".

**Other states:** loading skeleton; error card with retry; "No one to choose" when the person list is empty; the save button is disabled until person, amount and reason are valid.

### Prototype versus build

| Area | Prototype | Build |
|---|---|---|
| Who can do what | HR for adjustments; cash-out for Sr TL and Manager, not for yourself | Two Permissions toggles on the admin role, `adjust` and `cash_out`. HR, Sr TL and Manager are one role. Self-change is blocked for everyone. |
| FnF eligibility | People with last days entered | People whose login has stopped (status disabled), which happens after the last day passes. |
| FnF preview | Includes a line about leave cancelled on exit | Not shown. |
| FnF empty text | "Who still have a balance" | List includes disabled people with zero balance; their button stays disabled with no message. |
| Payroll tag | Filled "when payroll is built" (stale comment in migration 038) | Set at the moment of saving, because the ledger cannot be edited later. |
| Duplicate submit | Not specified | A repeat with the same request ID returns success and writes nothing; the toast looks like a normal save. |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Load the screen | Admin with `adjust` or `cash_out` | `GET /api/leave/adjustments` uses `adminActor('adjust','cash_out')` (any one of the rules). Returns me, `can {adjust, cashOut}`, today, payroll month and range, negative limit, people with balances, and the 200 most recent entries. | Roles other than admin get 403. |
| Save an entry | Admin | `POST` needs `adjust` for kind `adjustment`; `cash_out` for kinds `cash-out` and `fnf`. Otherwise 403 with the Permissions message. | An admin with only one rule can still open the page and see Recent. |
| Body check | Admin | A body that is not a JSON object gives 400 "Invalid request." `kind` must be `adjustment`, `cash-out` or `fnf`, else 400 "Pick adjustment, cash-out or Paid in FnF." | The rule check runs first: any kind other than `adjustment` is checked against `cash_out`. |
| Person check | Admin | A valid integer user ID, else 400 "Pick a person." The person must be agent, TL or Quality, not PCG-domain, else 404 "Person not found." | |
| No self-change | Admin | Target equals actor: 403 "Nobody can change their own balance." | Applies to cash-out and FnF as well. |
| Reason | Admin | Required, up to 500 characters; same cleaner as Controls ("A reason is required." / "Keep the reason under 500 characters."). | Stored in `leave_ledger.reason` and in the description. |
| Amount: quarter days | Admin | Adjustment and cash-out amounts must be multiples of 0.25: "Amounts are in quarter days: 0.25, 0.5, 0.75…". Zero is refused. Absolute value over 365 is refused. | `MAX_ADJUST = 365`. |
| Amount: cash-out | Admin | Must be positive and not more than the person's available days (balance minus held), else "Only X is available to cash out." | Held days are days kept for requests still waiting. |
| Status rule: adjustment, cash-out | Admin | The person must be active. Otherwise 409 "<name> has left, so their balance can’t be changed here. Use Paid in FnF." | An invited person who has not logged in also gets this message. |
| Status rule: FnF | Admin | The person must be disabled, else 409 "Paid in FnF is for people whose login has stopped." | The login stops after the last day, set by `applyDue`. |
| FnF with held days | Admin | If the person has held days, 409 "<name> has N days held for waiting requests. Cancel or decide them first." | |
| FnF with no positive balance | Admin | Balance 0 or negative: 409. A negative balance is "left as it is and recovered in FnF; there’s nothing to record here." | |
| FnF amount | Admin | The server takes the amount from the balance: entry = −balance. The client cannot choose it. | Entry type "Paid in FnF". |
| Serialise balance changes | System | Take advisory lock 727001 (shared with decisions and conversions) and lock the target user row `FOR UPDATE` before reading the balance. | Prevents a cash-out racing a decision. |
| Payroll month tag | System | `payroll_month` = first of the payroll month of today (IST), set in the same INSERT. The month runs 25th to 24th and is named for the month it ends in. | Cannot be filled later: the ledger is append-only. |
| After the 24th | Admin | A save on the 25th or later is tagged to the next month; the preview says ", after the 24th". | |
| Entry after the lock | Admin | No block. Between 11:59 pm and midnight on the 24th the entry is tagged to the month that has just locked. Payroll compares the frozen month with a rebuild and carries the change as a **reversal item** in the next file. | The screen still says "Lands in <that month> payroll". Confirm wording (see Open questions). |
| Idempotency | Admin client | An optional `requestId` (8 to 64 letters, digits, dashes) becomes credit key `entry:<requestId>`; the insert uses `ON CONFLICT (user_id, credit_key) DO NOTHING`. A repeat returns `duplicate: true`, no new row, no audit row. | Without a request ID there is no protection. The UI always sends one. |
| Ledger entry | System | One `leave_ledger` row: entry type "Adjustment", "Cash-out" or "Paid in FnF", signed amount, description "<Type> by <actor name>: <reason>" (FnF: "Paid in FnF by <actor>: remaining balance paid at exit. <reason>"), reason, payroll month, created_by_user_id, key. | |
| Append-only | Everyone | Trigger `leave_ledger_append_only` rejects UPDATE and DELETE on `leave_ledger`. | Migration 038. Also protects credits and conversions. |
| Audit | System | One `hrms_audit` row in the same transaction: `adjustment`, `cash_out` or `fnf_payout`, target = the person, detail `{amount, reason, balanceBefore, balanceAfter, payrollMonth}`. | A duplicate writes none. |
| Convert LOP after a plus | System | After commit, a positive adjustment runs `convertLop` for that person (source `change`). | Runs outside the transaction; see failure rows. |
| LOP conversion fails after save | Admin | The entry and audit row are already saved, but the response is an error. A retry with the same request ID returns `duplicate` and skips conversion; the 12:05 am and 9:00 am jobs catch up. | Confirm acceptable. |
| Balance below the limit | Admin | Allowed. The preview warns; new leave becomes LOP until the balance rises. | An adjustment can push a balance below −2.00. |
| People list | Admin | `peopleWithBalances`: agent, TL or Quality, status active or disabled, not PCG. Balance = sum of the ledger; held = leave days held; available = balance − held. | |
| Recent list | Admin | Last 200 entries of the three types, with person, amount, payroll month, actor ("System" if none) and reason. | Not paged. |
| Payroll file | System | The payroll builder sums `Cash-out`, `Adjustment` and `Paid in FnF` by `payroll_month` into the cash-out, adjustments and FnF columns. | A cash-out is paid as money; FnF is marked so it is not paid twice. |
| Frozen month changed | System | `freezeDue` snapshots the month at the lock. Any later ledger change to that month shows as a reversal item (`reversalsFor`). | See TRD-07. |

### Security and compliance callouts

- **Payroll and financial data:** every entry here is money. A cash-out and an FnF payout are paid in payroll. Treat the screen as a payroll-impacting control.
- **No second approver:** one admin with the right toggle can pay out and record it alone. Segregation of duties is by Permissions only (see Open questions).
- **Audit and immutability:** database trigger on the ledger plus an audit row for every save. `hrms_audit` itself is not append-only at database level.
- **Access control:** admin role plus the specific rule; self-change blocked; PCG-domain accounts excluded.
- **PII:** reasons are free text and appear in Recent, the person's Statement and the Audit log. Reasons must not contain medical or other sensitive detail.
- **Idempotency is a control:** the request ID prevents a double payout from a retry. A client that omits it gets no protection.

### Dependencies, flags, rollout

- Tables and trigger: `leave_ledger` (and its append-only trigger, migration 038), `leave_ledger.reason` and `credit_key` (049), `hrms_audit` (035), `payroll_months`.
- Libraries: `lib/leave-credits.ts` (`payrollMonthOf`, `convertLop`), `lib/leave-payroll.ts`, `lib/leave-people.ts` (`applyDue`).
- Permissions rules `adjust` and `cash_out` (see TRD-09).
- No feature flag.
- Rollout: run after the go-live balance load; confirm that an exit moves a person to disabled so they appear under Paid in FnF.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed**.

| Screen / click | ID (Proposed) | Properties (Proposed) |
|---|---|---|
| View Adjustments | `adjustments.view` | tab, can_adjust, can_cash_out |
| Switch tab | `adjustments.tab_clicked` | tab |
| Pick a person | `adjustments.person_selected` | tab |
| Step the amount | `adjustments.amount_stepped` | direction |
| Click Save adjustment, Save cash-out, Record FnF payout | `adjustments.save_clicked`, `cash_out.save_clicked`, `fnf.save_clicked` | |
| Save result | `adjustments.save_result` | kind, ok, error, duplicate |
| Open Recent | `adjustments.recent_viewed` | |

### BE

Already logged:

| Where | Event | Detail |
|---|---|---|
| `leave_ledger` | "Adjustment", "Cash-out", "Paid in FnF" | amount, reason, payroll_month, created_by_user_id, credit_key |
| `hrms_audit` | `adjustment` | target person, amount, reason, balanceBefore, balanceAfter, payrollMonth |
| `hrms_audit` | `cash_out` | same |
| `hrms_audit` | `fnf_payout` | same |
| `leave_events`, `leave_ledger` | `lop_converted` and "LOP converted to leave" after a plus | request, amount |
| `payroll_months` | Frozen month snapshot with reversals | rows, reversals |

New, **Proposed**:

| Event (Proposed) | Trigger | Properties |
|---|---|---|
| `adjustment.duplicate_ignored` | A save returns `duplicate: true` | actor, person, kind, request_id |
| `adjustment.rejected` | A save returns 403, 404, 409 or 400 | kind, reason |
| `adjustment.after_lock` | An entry is tagged to a month that has locked | actor, person, month |
| `adjustment.large` | Absolute amount at or above a limit | amount (threshold `[TBD — HR]`) |

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 5 Adjustments, cash-outs and Paid in FnF (5.1 `GET`, 5.2 `POST /api/leave/adjustments`)

### TRD

- [TRD-07 Payroll and adjustments](../trd/TRD-07-payroll-adjustments.md)
- Related: [TRD-05 Credits](../trd/TRD-05-credits.md), [TRD-08 People](../trd/TRD-08-people.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md) and [TRD-04 Notifications and audit](../trd/TRD-04-notifications-audit.md) (the last two do not exist yet)
- Related PRDs: [PRD-07 Leave credits](./PRD-07-leave-credits.md), [PRD-10 Audit log](./PRD-10-audit-log.md), [PRD-11 People management](./PRD-11-people-management.md), [PRD-12 Payroll report](./PRD-12-payroll-report.md), [PRD-13 Permissions](./PRD-13-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests that touch this area: `scripts/leave-payroll.test.ts` (the payroll workbook columns, and a change to a frozen month carried as a reversal item), `scripts/leave-credits.test.ts` (payroll month and lock boundaries), `scripts/leave.test.ts` (go-live load). **No shipped test covers `validateAmount`, `saveAdjustment`, the request-ID duplicate guard or the ledger trigger.** Unchecked items below are scenarios to confirm in QA; the validation, idempotency and trigger items should become automated tests.

### Adjustment

- [ ] Add +1.00 for an active agent with a reason: one ledger row "Adjustment", balance +1.00, one `adjustment` audit row, toast "Adjustment saved for <name>. Lands in <Mon> payroll."
- [ ] Remove 0.50 with a reason: the line is −0.50.
- [ ] Amount 0.30 is refused ("Amounts are in quarter days…"); 0 is refused; 366 is refused.
- [ ] Empty reason is refused; 501 characters is refused.
- [ ] An adjustment that takes a balance below −2.00 is allowed; the preview warns first.
- [ ] A positive adjustment on a person with LOP converts LOP to leave afterwards and writes "LOP converted to leave".
- [ ] Edge: save on 24 Dec before 11:59 pm: tag "Dec payroll". Save on 25 Dec: tag "Jan payroll" and the preview says ", after the 24th".
- [ ] Edge: save between 11:59 pm and midnight on the 24th: the entry is tagged to the locked month and shows up as a reversal item in the next file.
- [ ] Edge: an invited person who has not logged in is refused with the "has left" message (wording to confirm).

### Cash-out

- [ ] Cash-out 2.00 for a person with 3.00 available: ledger line −2.00, payroll file shows 2.00 in cash-outs.
- [ ] Cash-out more than available is refused with "Only X is available to cash out."
- [ ] Held days reduce what can be cashed out.
- [ ] Negative amount typed in the cash-out tab is refused.

### Paid in FnF

- [ ] Person whose last day has passed (login stopped), balance 4.50, no held days: entry −4.50, type "Paid in FnF", payroll FnF column 4.50.
- [ ] A person still active cannot be paid in FnF: 409 "Paid in FnF is for people whose login has stopped."
- [ ] A person with held days: 409 with the held message; after the requests are decided, FnF works.
- [ ] A disabled person with zero balance: no entry; the button is disabled (silent).
- [ ] A disabled person with negative balance: 409 (left as it is).
- [ ] Edge: after FnF, the same person can no longer be adjusted or cashed out ("has left").

### Access and integrity

- [ ] Own ID in a request: 403 "Nobody can change their own balance."
- [ ] Admin with `adjust` on and `cash_out` off: no Cash-out or FnF tabs; a hand-made POST for `cash-out` returns 403.
- [ ] Admin with both off: no menu item; the API returns 403.
- [ ] TL, Quality or agent calls the API: 403.
- [ ] Same request ID sent twice (double-click or retry): one ledger row, one audit row; the second response has `duplicate: true` (the screen shows the normal toast).
- [ ] Failure / rollback: a failure after the ledger insert but before the audit insert rolls back both, so there is no entry without an audit row.
- [ ] Failure / rollback: LOP conversion throws after commit: the entry exists, the screen shows an error, a retry with the same ID reports duplicate and the 12:05 am job converts LOP.
- [ ] Try `UPDATE leave_ledger` or `DELETE FROM leave_ledger` on any row: the database refuses.
- [ ] Concurrency: a cash-out and an approval for the same person at the same moment are serialised by lock 727001; the balance never goes below what was available at the check.

---

## Open questions / [TBD]

1. **No second approver:** one admin can adjust or pay out alone. Is that acceptable for money? Consider maker-checker above an amount `[TBD — HR]`.
2. **Roles collapsed:** the prototype gives adjustments to HR and cash-outs to Sr TL and Manager. Here both are admin toggles. Confirm who gets which toggle.
3. **FnF eligibility:** the build uses status disabled (login stopped); the prototype uses "last days entered". Between the last day and login stop, a person cannot be paid. Confirm the timing.
4. **FnF empty text** says "who still have a balance", but zero-balance people are listed and the button stays disabled silently. Fix text or filter.
5. **FnF preview omits** the line about leave cancelled at exit that the prototype shows.
6. **Duplicate submit** looks like a success. Show "Already saved" instead?
7. **Request ID is optional** on the API. Make it required?
8. **After-commit LOP conversion:** a failure shows an error although the entry is saved. Move it inside the transaction, or return success with a warning.
9. **Entries after the lock:** between 11:59 pm and midnight on the 24th an entry is tagged to the month that has just locked, and is carried as a reversal item in the next file, but the screen says "Lands in <that month> payroll". Confirm the wording, or tag to the next month once the month is locked.
10. **Negative at exit:** the screen records nothing and relies on FnF recovery. Confirm who records that recovery and where.
11. **Invited people** receive the "has left" message from the API. Confirm wording.
12. **Large amounts:** the cap is 365 days per entry; there is no alert or approval threshold.
13. **Migration 038 comment** ("payroll_month filled when payroll is built") is stale; the code sets it at insert.
14. **Reasons are free text** and shown widely (Statement, Recent, Audit log). Add guidance or a maximum visibility rule.
15. **Tests:** validation, idempotency and the ledger trigger have no automated tests.
16. **Metrics:** all targets are proposals; analytics (FE and BE) is not built.
17. **Design file and project tracker links:** TBD.
