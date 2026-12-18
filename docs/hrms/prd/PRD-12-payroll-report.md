# HRMS Payroll report: one .xlsx per payroll month

> Retrospective PRD. The feature is built and shipped (commit `cead704`, 17 Dec 2026, "People management and Payroll report"; permissions enforcement in `8478b5d`). This document describes what the code does today. Where the reason for a decision is not written down anywhere, it says "Inferred from the design — confirm".
> Part of the HRMS PRD set. Start at [PRD-00 HRMS overview](./PRD-00-hrms-overview.md).

---

## 1. Problem Statement

### Summary

Each month someone has to tell payroll, for every person in the CX team, how many LOP days, leaves, extra days, holiday credits, cash-outs, FnF payments and balance adjustments fall in that payroll month, and how many days each person worked. The Payroll report builds that as one Excel file per payroll month (25th to the 24th), one row per person. It locks the month at 11:59 pm IST on the 24th so the file for a month never changes afterwards, carries any later change as reversal items in the next file, and records every pull so HR can see which file was sent.

### Problem:

**What is the problem?**

- Leave, LOP, extra days, holiday credits and balance entries live in different tables and fall on different dates. Putting them together by hand for a payroll cut-off is slow and easy to get wrong.
- Leave data keeps changing (a request is decided late, an adjustment is made, someone leaves). If the file for a month can change after it was sent, payroll and HRMS disagree and nobody can say which is right.
- A late change to an already-paid month needs to reach payroll once, and only once, as a correction.
- HR needs to know whether the file for a month was ever pulled after the lock, and who pulled what, when.

**Why are we picking this?**

- Inferred from the design — confirm: the prototype (`page-ops.jsx`, `data-admin.jsx`) makes the Payroll report a single-purpose screen with a fixed "11:59 pm IST on the 24th" lock that is not a setting, a month list with Open, Locked and "Not pulled" states, and a pull history. The intent is a fixed, auditable monthly hand-off to payroll instead of ad hoc exports.

**Why are we prioritizing this now?**

- Inferred from the design — confirm: the credit engine, adjustments and cash-outs (8 Dec) and People management (last days, joiners) all produce payroll-relevant numbers, and the first full payroll cycle after go-live depends on them. It shipped on 17 Dec 2026, a week before the Dec 2026 payroll month locks (24 Dec).

---

## 2. Objective

**Goal:** after each payroll month locks, HR can pull one Excel file with one row per person, send it to payroll, and be sure that (a) the file for that month never changes, (b) anything that changes later reaches payroll once as a reversal item, and (c) the system shows who pulled which file and flags any month never pulled after the lock.

**Non-goals**

- Not a payroll system. It does not calculate pay, taxes, deductions or salary. It reports leave-related counts only.
- Not a delivery channel. The file is downloaded; sending it to payroll is done by HR outside HRMS.
- Not configurable. The 25th to 24th month and the 11:59 pm IST lock are fixed in code, not a Controls setting.
- Not a way to re-open or re-freeze a locked month.
- Not for admins. Admins (HR, Manager) are not rows in the file: only agents, TLs and Quality.
- Not a report of money. Quantities are days in quarter-day steps.
- Not merged into the next month if missed: an un-pulled locked month stays its own file.

---

## 3. Success Metrics

All numbers below are **Proposed — confirm with team**. Nothing has been measured yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| Primary: locked months with at least one pull after the lock | Not measured yet. The screen shows "Not pulled" for any that are missing | 100% of locked months (Proposed — confirm with team), within 2 working days of the lock | `payroll_pulls.after_lock` |
| Guardrail: reversal items per file | Not measured yet | Falling month by month; alert when above a level set by HR (Proposed — confirm with team) | High numbers mean data is being changed after the lock |
| Guardrail: pulls recorded for a file that was never delivered | Not measured yet. Known gap: the pull is recorded before the file is built (see Open questions) | 0 (Proposed — confirm with team) | |
| Guardrail: people on the file with leave data but missing from payroll's list (or the reverse) | Not measured yet | 0 (Proposed — confirm with team) | Checked by HR against payroll's own list |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]`. Prototype source: `page-ops.jsx` (Payroll), `data-admin.jsx` (months, states).

### Where it lives

- Menu: Admin group › **Payroll report**, at `/leave/payroll`. Admins only, and only while the `payroll` permission is On for Admin (see [PRD-13](./PRD-13-permissions.md)).

### Payroll months

- A payroll month runs from the 25th to the 24th and is named after the month it ends in. Example: "Dec 2026" is Wed 25 Nov to Thu 24 Dec 2026.
- It locks at 11:59 pm IST on the 24th. From then the file for that month is frozen.
- A day belongs to the month `payrollMonthOf(day)`: the 25th or later is next month's.

### The screen

- Title **Payroll report**. Subtitle: "Payroll months run from the 25th to the 24th. Each month locks at 11:59 pm IST on the 24th."
- **Left: month list** (about 320 px wide). Up to 12 months, newest first, from the current month back to the earliest month that has any leave or balance entry. Each row shows the month, its date range and a tag: **Open**, **Locked**, or **Not pulled** (orange) for a locked month with no pull after the lock.
- **Right: the selected month.** Header "{Mon YYYY} payroll", the date range and the button **Get payroll report** ("Building the file…" while it works; a second click is ignored).
- A banner by state:

| State | Banner |
|---|---|
| Open | "Open. It locks at 11:59 pm IST on {date}. A pull now shows the month so far. The file to send is the one you pull after the lock." |
| Locked, pulled after the lock | "Locked on {date · 11:59 pm IST}. Every item in it is marked “Sent in {Mon} payroll”. Send the file pulled after the lock. You can pull it again any time." |
| Locked, never pulled after the lock | "This month was locked on … but never pulled[ after the lock]. [The pull before the lock only showed the month so far.] It isn’t merged into a later month. Pull it now as its own file and send it." |

- **Pulled** list: each pull with date and time in IST and who, marked "(before the lock, month so far)" or "(month so far)" when it was before the lock. "Not pulled yet" when there is none.
- **Later changes**: for a locked month, how many reversal items its file carries; for an open month, how many it would carry now.
- **Sample table** of the first 10 rows: Person, Role, LOP days, Leaves taken, Extra days, Holiday credits, Cash-outs (Paid in FnF shown inline, "(Paid in FnF)"), Balance adjustments, Exits, Days worked.
- Footer: "One row per person (showing N of M). Days worked = rostered working days minus leave and LOP." and "Days between the two last days show separately as paid, not rostered."
- Empty: "No one is in this month’s file yet." Load error: "Couldn’t build the payroll report". Loading rows while the list loads.
- Toasts: "Downloaded {file} (pulled … IST)"; "Nothing was downloaded. Try again in a moment."; "Couldn’t reach the server. Nothing was downloaded."

### The file

File name: `CX-payroll-{Mon}-{YYYY}.xlsx`, for example `CX-payroll-Dec-2026.xlsx`. Three sheets:

**Sheet 1: "Payroll {Mon YYYY}"** One row per person. Columns:

| Column | Meaning |
|---|---|
| Person, Email | Name and work email |
| Role | Role, with the level for agents (for example "Agent L1") |
| LOP days | LOP charged on days in the month |
| Leaves taken | Leave charged on days in the month |
| Extra days | Extra days worked marked on the roster (1 full, 0.5 half) |
| Holiday credits | Holiday credits whose holiday falls in the month (net of reversals) |
| Cash-outs | Days cashed out (shown as a positive number) |
| Paid in FnF | Days paid in the full and final settlement |
| Balance adjustments | Signed adjustments to the balance |
| Team last day, Org last day | Only for someone whose last day falls in the month |
| Paid, not rostered (days) | Days between the team last day and the org last day that fall in the month |
| Days worked | Rostered working days in the month (from joining or the 25th, to the last team day or the 24th) minus leave and LOP. Empty if no roster type is known for any day |

**Sheet 2: "Reversal items"** Earlier month, Person, Item, Was, Now, Change.

**Sheet 3: "About this file"** Payroll month, Period, Status (open: the month so far, or locked on the date with "This file never changes"), Pulled, Pulled by, People, Reversal items, plus the meaning of Days worked and Paid, not rostered.

### Statement tags

On the person's Statement, each ledger line has a **Payroll month** tag: "{Mon} payroll" while that month is open, or "Sent in {Mon} payroll" once it has locked. The Statement can be filtered by Payroll month. See [PRD-02](./PRD-02-leave-requests.md) (own Statement) and [PRD-06](./PRD-06-team-views.md) (a person’s Statement seen by a TL or admin).

### States

| State | What the person sees |
|---|---|
| Loading | Skeleton rows |
| Error building | "Couldn’t build the payroll report" with retry |
| Open month | Open tag and the open banner; pulls show "month so far" |
| Locked month | Locked tag, frozen sample and counts |
| Missed month | Orange "Not pulled" tag and banner |
| No rows | "No one is in this month’s file yet." |
| Download failed | Toast "Nothing was downloaded…" |

---

## 5. Tech Requirements

### Behaviour

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Month key | System | A payroll month is a key `YYYY-MM`. Range: the 25th of the previous month to the 24th of the key's month | Example `2026-12` is `2026-11-25` to `2026-12-24`. January looks back to December of the previous year |
| Lock time | System | A month is locked from `${key}-24T23:59:00+05:30` | Tested to the minute: 18:28 UTC is open, 18:29 UTC is locked |
| Who can open | Admin | `adminActor('payroll')`: admin role and the `payroll` rule On | Both routes |
| List and detail | Admin | `GET /api/leave/payroll?month=YYYY-MM` returns the month list and the detail. `month` must match `YYYY-MM`, else 400 "Pick a payroll month." | Unknown month: 404 "That payroll month isn’t in the list." |
| Month list | System | Current month plus up to 11 earlier months, never before the first month that has a ledger entry or leave | Newest first |
| Tags | System | Open until the lock. Locked after. "Not pulled" (`missed`) = locked and no pull flagged `after_lock` | A pull before the lock does not clear it |
| Freeze | System | When a month has locked, its rows and reversal items are saved once in `payroll_months` and never rewritten (`ON CONFLICT DO NOTHING`, advisory lock 727003) | Done by the 12:00 am IST job (`leave-credits?step=credit`, `freezeDue`) and, if that missed, on the first look at the screen |
| Locked month content | Admin | The file and the screen read the frozen copy, never the live data | The file "never changes" |
| Open month content | Admin | Built live from what is recorded now, up to today | Leave on days after today is not counted yet |
| Rows: who | System | Everyone with role agent, TL or Quality, not PCG, not a super admin, who is in the team in the month (joined by the 24th and not past their last day before the 25th), or who has anything recorded in it | Someone who stopped or joined later still appears if anything is recorded. Admins are never on the file |
| Rows: LOP, Leaves | System | Per leave day inside the month, from requests with status Approved, Auto-approved, Taken or Cancelled (exit), for days not cancelled | The day decides the month, not the date of approval |
| Rows: Extra days | System | `roster_extra_marks` not reversed, in the month. Full day 1, half day 0.5 | |
| Rows: Holiday credits | System | Ledger credits with key `holiday:{date}` (and `holiday-rev:{date}` reversals) whose holiday date is in the month | By holiday date |
| Rows: Cash-outs, FnF, Adjustments | System | Ledger entries of type Cash-out, Paid in FnF, Adjustment whose `payroll_month` is the month | `payroll_month` is set when the entry is made, from the entry date |
| Rows: exits | System | Team last day and org last day are shown only when one falls in the month | |
| Rows: paid, not rostered | System | Days after the team last day up to the org last day, inside the month | Tested: 7, 0, 0, 24, 3 for the cases in the test file |
| Rows: days worked | System | Rostered working days from the later of joining and the 25th, to the earlier of the team last day and the 24th (or today if open), minus leave and LOP on those days. Never below 0 | Null when no roster type is known. 0 when only days between the two last days fall in the month |
| Reversal items | System | For every frozen earlier month, compare its frozen rows with the rows built from today's data. Each difference of 0.01 or more in LOP days, Leaves taken, Extra days, Holiday credits, Cash-outs, Paid in FnF or Balance adjustments is one item (person, item, was, now, change) | Differences already carried by a file between that month and this one are subtracted, so a change is carried once |
| Someone drops off the file | System | Counted as a negative reversal of each of their numbers | For example a person later made an admin, or whose rows disappear |
| Pull | Admin | `POST /api/leave/payroll` with `{month}` returns the .xlsx (`Content-Disposition: attachment`, `Cache-Control: no-store`) with headers `X-Pulled-At`, `X-File-Name`, `X-People`, `X-Reversals`, `X-After-Lock` | Pulling again is always allowed and gives the same file for a locked month (only the "Pulled" lines differ) |
| Pull record | System | Each pull inserts a row in `payroll_pulls` (month, time, who, after lock, people, reversals) and an `hrms_audit` line `payroll_pulled` | Written before the file is built (see Open questions) |
| Double click | Client | Ignored while a pull is in progress | |
| Statement tag | System | "Sent in {Mon} payroll" when `${key}-24T23:59+05:30` has passed, else "{Mon} payroll", from the IST date of the ledger entry | Not from the same rule as the file (see Open questions) |
| Missing tables | System | Missing `payroll_*` tables: error state, no file | Migration 052 creates them |

### Security and compliance weight

- **Payroll data and PII (high).** The file carries names, work emails, roles, last days and leave, LOP, cash-out and FnF quantities for the whole CX team. It leaves the system as a plain, unprotected .xlsx on the admin's device. What happens after download (email, storage, retention) is outside HRMS control. Confirm handling with Finance and InfoSec.
- **Access control.** Only an admin with the `payroll` permission. The route re-checks on every call; the menu hides the screen when the permission is Off. The prototype limits this to HR; the build allows every admin (see Open questions).
- **Audit.** Every pull is recorded twice: `payroll_pulls` (for the "Pulled" list and the Not pulled flag) and `hrms_audit` `payroll_pulled` (month, after lock, number of people, reversals). The file contents are not stored in the log. The frozen copy in `payroll_months` is the record of what was in each month.
- **Integrity.** A locked month is frozen once and read from the frozen copy. Corrections only travel as reversal items. The underlying ledger is append-only (a database trigger refuses UPDATE and DELETE).
- **No money in the file.** Only quantities in days. Salary, amounts and bank details are never read.

### Dependencies

- Migration `052_hrms_admin.sql`: `payroll_months` (month, `locked_at`, `frozen_at`, `rows` JSONB, `reversals` JSONB), `payroll_pulls` (month, `pulled_at`, `pulled_by_user_id`, `after_lock`, `people`, `reversals`).
- `leave_ledger.payroll_month` (migration 038) and the ledger entry types Cash-out, Paid in FnF, Adjustment; holiday and monthly credits from the credit engine ([PRD-07](./PRD-07-leave-credits.md)).
- Leave requests and days, roster (extra-day marks, patterns, assignments), People management (joining and last days, [PRD-11](./PRD-11-people-management.md)), Permissions (`payroll`).
- Cron `leave-credits?step=credit` at 12:00 am IST (18:30 UTC) with `CRON_SECRET`; the `xlsx` package.

### Rollout

- Shipped 17 Dec 2026, before the first month to lock under it (Dec 2026 locks on 24 Dec 2026 at 11:59 pm IST).
- Months before it shipped are listed (up to 12 back from the earliest data) but were never frozen at their real lock time; they freeze on first look. Their frozen copy therefore reflects the data at that first look, not at their lock. Confirm with HR that those months are not to be re-sent.

---

## 6. Analytics

### FE

No front-end analytics are wired in the HRMS screens today. Everything below is **Proposed**.

| Screen name | Event (`screen_name.action`) | Status |
|---|---|---|
| `payroll` | `payroll.view` | Proposed |
| `payroll` | `payroll.select_month` (month, state) | Proposed |
| `payroll` | `payroll.pull_click` (month, state) | Proposed |
| `payroll` | `payroll.pull_success`, `payroll.pull_error` | Proposed |
| `payroll` | `payroll.load_error_retry` | Proposed |

### BE

What the code logs today:

| Where | Event |
|---|---|
| `payroll_pulls` | One row per pull: month, `pulled_at`, `pulled_by_user_id`, `after_lock`, `people`, `reversals` |
| `hrms_audit` | `payroll_pulled` {month, afterLock, people, reversals}. Shown in the Audit log as "Payroll report pulled" |
| `payroll_months` | One frozen row per locked month: rows, reversal items, `locked_at`, `frozen_at` |
| Response headers | `X-Pulled-At`, `X-File-Name`, `X-People`, `X-Reversals`, `X-After-Lock` |

Proposed, not built: freeze time versus lock time (lag), pulls per month, time from lock to first after-lock pull, reversal items per month and per field.

---

## 7. Other Documents

### API docs:

- [API overview](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 6 Payroll report (6.1 and 6.2)

### TRD:

- [TRD-07-payroll-adjustments](../trd/TRD-07-payroll-adjustments.md)
- Related: [TRD-00-platform](../trd/TRD-00-platform.md), [TRD-05-credits](../trd/TRD-05-credits.md), [TRD-08-people](../trd/TRD-08-people.md), [TRD-09-permissions](../trd/TRD-09-permissions.md)

### Project tracker:

`[link — TBD]`


---

## 8. Test Cases

Shipped automated tests are in `scripts/leave-payroll.test.ts` and `scripts/leave-credits.test.ts` (rules and the workbook only; database building and freezing have no automated tests). Run with `npx tsx --test`.

### Months and the lock (shipped)

- [ ] `2026-12` has the range 25 Nov 2026 to 24 Dec 2026; `2027-01` starts on 25 Dec 2026.
- [ ] Month names and long dates read like "Dec 2026" and "Sat, 24 Oct 2026 · 11:59 pm IST".
- [ ] Lock to the minute: 18:28 UTC on the 24th is open, 18:29 UTC (11:59 pm IST) is locked.
- [ ] `payrollMonthOf`: 24 Dec 2026 is Dec 2026; 25 Dec 2026 is Jan 2027; 25 Nov 2026 is Dec 2026; 1 Jan 2027 is Jan 2027.
- [ ] `priorMonths` lists earlier months newest first and stops at the floor.
- [ ] `pulledAtText` writes IST the way the prototype does, and `fileName` gives "CX-payroll-Nov-2026.xlsx".

### Numbers (shipped)

- [ ] Paid, not rostered: team last day 30 Sep, org last day 7 Oct gives 7; same day gives 0; no team last day gives 0; org last day 10 Nov in the month ending 24 Oct gives 24 (1 to 24 Oct); team 20 Sep, org 27 Sep in the month starting 25 Sep gives 3 (25, 26, 27 Sep).
- [ ] Reversal items: a change to a frozen month produces one item per person and field (a person added since, or leaves reduced by 1, for example); a later file that already carries it does not carry it again; only what is new since is carried (a further 0.5 gives a 0.5 item); another month's carried items do not count; nothing changed gives nothing.
- [ ] A person who is no longer on the file shows as a negative reversal of each number (cash-outs 1 to 0 gives minus 1).
- [ ] Workbook has one row per person, the Reversal items sheet and the About this file sheet, with the expected values.
- [ ] LOP in a locked payroll month never converts to leave (credit engine test in `leave-credits.test.ts`).

### Not covered by a shipped test yet

- [ ] A change smaller than 0.01 is ignored (in the code, no test).
- [ ] Building rows from the database, freezing a month and the routes (no automated test).

### Screen and pull

- [ ] Open month: banner explains the pull shows the month so far; pull gives a file with status "Open…" in "About this file".
- [ ] Open month tag "Open"; after 11:59 pm IST on the 24th the tag becomes "Locked" (or "Not pulled" if no after-lock pull).
- [ ] Locked month pulled after the lock: tag clears, pull appears in "Pulled" with the admin's name; a later pull is allowed and gives the same numbers.
- [ ] Edge: locked month with only a pull from before the lock: still "Not pulled", banner says the earlier pull only showed the month so far.
- [ ] Edge: change made to a locked month's data after the freeze (for example a new Adjustment dated into it): the locked file does not change; the next month's file shows one reversal item; the month after that does not repeat it.
- [ ] Edge: someone with a last day inside the month: shows Team last day, Org last day, paid not rostered, and fewer days worked.
- [ ] Edge: person with no roster pattern for the whole month: Days worked is empty, not 0.
- [ ] Edge: an admin is not on the file; a person made an admin after a locked month shows as a negative reversal.
- [ ] Failure: build error: "Couldn’t build the payroll report"; no file, no pull recorded.
- [ ] Failure: network drop on download: "Couldn’t reach the server. Nothing was downloaded." Check that no pull was recorded if the file was not produced (known gap).
- [ ] Failure: month not in the list (for example a typo in the API): 404; invalid format: 400 "Pick a payroll month."
- [ ] Permissions: admin with `payroll` Off does not see the menu item and gets 403 from both routes.
- [ ] Double click on Get payroll report records one pull, not two.

---

## Open questions / [TBD]

1. **HR-only access.** The prototype makes the Payroll report HR-only. The build lets every admin (HR and Manager) pull it, switchable only for the whole Admin role. Confirm whether the Manager should have it, and whether a finer split is needed.
2. **Column differences.** Prototype has 9 columns with "Extra days and holiday credits" combined; the build splits them (10 on screen: separate Extra days and Holiday credits, plus Exits) and the file has 14 columns (adds Email, Paid in FnF, Team last day, Org last day, Paid not rostered, Days worked). Confirm payroll's own template matches.
3. **Tag vs file mismatch.** The Statement tag "Sent in {Mon} payroll" and the banner promise "Every item in it is marked…" come from the IST date of the ledger entry. The file counts leave and LOP by the leave day, holiday credits by the holiday date, and only cash-outs, FnF and adjustments by `payroll_month`. A leave approved in one payroll month for a day in the next can be tagged one month and counted in another. Decide one rule and align the tag, the banner and the file.
4. **Pull recorded before the file exists.** `pullMonth` writes `payroll_pulls` and the audit line (two separate, non-transactional queries) before building the workbook, and the download can still fail on the network. A failed pull can clear "Not pulled" for a file nobody received. Proposed: build first, record after, or record and delivery confirmation separately.
5. **Frozen at first look, not at the lock.** The freeze takes the data as it is when the freeze runs (the 12:00 am IST job, or the first look if that missed), not as at 11:59 pm. Changes in that gap are baked into the "never changes" file instead of travelling as reversal items. For months that locked before this shipped, the gap can be long.
6. **Open month only counts up to today.** Approved leave for later days in the month is not in an open-month pull. Confirm that is what HR expects of "month so far".
7. **Reversal coverage.** Reversal items cover the seven number fields only. Changes to last days, joining dates, days worked or role do not produce items. A person made an admin, or whose role changes out of agent, TL and Quality, drops off the file and appears as a negative reversal. Confirm.
8. **Retention of unprotected files.** The .xlsx has no password and includes emails. Confirm handling and whether the file needs a password or a secure channel.
9. **GET has a side effect.** Opening the screen can freeze months. It is idempotent and locked, but is a write behind a GET. Confirm acceptable.
10. **No Slack or email prompt.** Nothing reminds HR when a month locks or is still not pulled; the only prompt is the orange tag. The prototype is silent too. Inferred from the design — confirm whether a reminder is wanted.
11. **Months older than 12 or before go-live.** Prototype shows a "golive" tag; the build has none and lists months from the earliest data. Confirm whether the first month needs special handling.
12. **Design file and tracker links.** `[Figma/prototype link — TBD]`, `[link — TBD]`.
