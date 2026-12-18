# Leave credits engine and Credit status

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.
>
> Code: `lib/leave-credits.ts`, `components/hrms/leave/CreditStatusScreen.tsx`, `app/api/cron/leave-credits/route.ts`, `app/api/cron/leave-sweep/route.ts`, `app/api/leave/credit-status/route.ts`, `app/api/leave/credit-status/retry/route.ts`, `db/migrations/049_leave_credits.sql`, `vercel.json`, `scripts/apply-049-leave-credits.mjs`. Prototype: `page-ops.jsx` (CreditStatus), `data-admin.jsx`, `work/rules.txt` (credits and "credit safety"), `work/screens.txt` (page 16).

---

## 1. Problem Statement

### Summary

Every person on leave rules earns leave days automatically: a monthly credit on the 1st, a credit for each public holiday they do not work, and a part-month credit for people who join mid-month. A nightly job at 12:00 am IST posts these credits to the append-only leave ledger; a 9:00 am check finds and fills anything missed, converts LOP to leave when the balance allows, and raises an in-app alert if something is still wrong. **Credit status** is the admin screen that shows, per person, whether this month's and the latest holiday's credit landed, and lets an admin retry.

### Problem

**What is the problem?**

Leave balances drive approvals, LOP decisions and payroll. If a credit is missed, someone is wrongly put on LOP and loses pay; if it is posted twice, the company over-pays leave. A manual monthly credit run across the whole team is error-prone and invisible. A job that fails quietly leaves nobody knowing until an agent complains.

**Why are we picking this?**

The design rules state the safety requirements directly: "One credit per person per month or holiday", a retry that "adds only what is missing", a 9 am check, and alerts when something fails (`work/rules.txt`, credits and credit safety). The brief adds a Credit status page so HR can see the state without reading the ledger (`work/screens.txt`, page 16). The build enforces "once" in the database, not in application code: the ledger has a unique index on (user_id, credit_key), and every credit inserts with `ON CONFLICT DO NOTHING`. So a job can be re-run any number of times without double-credit.

**Why are we prioritizing this now?**

Inferred from the design — confirm: credits are the base of the whole leave engine. Requests, approvals, LOP conversion, Statement and payroll all read the ledger. Nothing downstream works if credits are missing or doubled, and the 1 Nov 2026 roster start means the first real monthly credits and holiday credits are due now.

---

## 2. Objective

Every eligible person gets exactly one monthly credit per month and exactly one credit per public holiday they would have worked, on time and without anyone running a job by hand. When anything is missing, an admin finds out the same morning, can see who and why, and can fix it with one click, without risk of double-crediting.

### Non-goals

- Carry-forward, expiry or caps on balances. Balances only change by credit, request, adjustment, cash-out or conversion.
- Hand-made corrections. Those are Adjustments (PRD-09).
- Changing the yearly leave count, negative limit or holidays. Those are in Controls (PRD-08), which calls into this engine.
- Slack or email delivery. The prototype promises Slack as well; the build is in-app only (see Open questions).
- Credits for admins ("The Manager isn’t on leave rules"), disabled accounts and PCG-domain accounts.
- Backfilling gaps older than the current month and the last seven days of holidays.
- Paying out leave at exit. That is Paid in FnF (PRD-09).

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. The engine records every run in `credit_runs`, so "Current" can be measured from existing data; no one has reported it yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** credit completeness, people credited divided by people due, at the 9:00 am IST check, per month | Not measured yet (the data exists in `credit_runs`, kind `check`, with a "N Mon, X of Y credited" note) | 100% by 9:00 am IST on the 1st (Proposed — confirm with team) | Computed per check run. The screen already shows this as "N of M credited". |
| Guardrail: duplicate credits (same person and credit key twice) | 0 by construction (unique index `uq_leave_ledger_credit`) | 0 | Cannot happen unless the index is dropped. Worth one scheduled query in monitoring. |
| Guardrail: time from a failed or partial check to a clean check | Not measured yet | Same day (Proposed — confirm with team) | An open `credit_alert` notification stays until a check passes. |
| Guardrail: LOP days created because a credit was missing | Not measured yet | 0 (Proposed — confirm with team) | Needs a join between LOP lines and credit gaps; not built. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-ops.jsx`, `data-admin.jsx`).

### Credit rules (what the engine does)

| Credit | When | Amount | Ledger entry type | Credit key |
|---|---|---|---|---|
| Monthly | 12:00 am IST on the 1st | Yearly leave count ÷ 12, rounded to the nearest quarter day (30 gives 2.50, 33 gives 2.75, 36 gives 3.00) | "Monthly credit" | `monthly:YYYY-MM` |
| Part-month (joiner) | The night the person is added, or the night of their joining date | Share of the monthly credit for the days left in the month, rounded **up** to a whole day, once | "Monthly credit" | `join:YYYY-MM` |
| Holiday | 12:00 am IST the day after the holiday | 1 day minus any leave already charged on that day (rounded to a quarter), never below 0. Nothing for people on week-off, no roster type, or with a full day of leave | "Holiday credit" | `holiday:YYYY-MM-DD` |
| Holiday reversed | When a credited holiday is deleted in Controls | Minus what was credited | "Holiday credit" (negative) | `holiday-rev:YYYY-MM-DD` |
| Yearly count top-up | When the yearly count is changed in Controls | The difference between the new and old monthly amounts, for this month | "Monthly credit" | `monthly-top:YYYY-MM:n` |
| LOP converted | After any credit | Moves LOP days into leave, earliest first, up to the room in the balance | "LOP converted to leave" | none |

People who are due credits: role agent, TL or Quality; account active (or invited with a joining date); not a PCG-domain account. Credits count from the joining date (or the date the record was added if none).

### Daily schedule (UTC in `vercel.json`, IST shown)

| Job | IST | What it does |
|---|---|---|
| `/api/cron/leave-credits?step=credit` | 12:00 am | Applies due exits and role changes, freezes payroll months that are due, then credits holidays of the last 7 days, the monthly credit on the 1st, joiners, then converts LOP |
| `/api/cron/leave-credits?step=convert` | 12:05 am | Converts LOP to leave again (catches anything the first step left) |
| `/api/cron/leave-credits?step=check` | 9:00 am | Fills any gap for this month and the last 7 days of holidays, converts LOP, records a `check` run, raises or clears the alert |
| `/api/cron/leave-sweep` | Every minute | Not credits. Decides requests whose 5-minute window ended, auto-cancels Auto-rejected requests past their deadline, marks past approved leave as Taken |

### Screen: Credit status (`/leave/credit-status`)

Admin only, and only when the Permissions rule `credit_alerts` is on. Sub-title: "Monthly credit runs at 12:00 am IST on the 1st. Holiday credit runs at 12:00 am IST the day after each holiday. A check runs at 9:00 am IST."

**Banner (one at a time)**

| Situation | Banner |
|---|---|
| Yearly leave count not set | Warning: "The yearly leave count isn’t set. No monthly credit can run until it is." with a link to Controls. |
| Last check not run yet | Info: "The 9:00 am check hasn’t run yet." with the button "Run the check now". |
| Last check clean | Success banner with the check's note, which reads "Credit check, 9:00 am IST: 1 Dec, X of Y credited. Everyone due a credit got one." |
| Last check found a problem | Error banner with the note and a **Retry** button. |
| Retry in progress | "Retrying. Adding any missing credits, then checking for LOP that should convert." |

**Cards (three)**

- **Monthly credit**: month label, "N of M credited" or "Hasn’t run yet."
- **LOP conversion check**: last result and time.
- **Holiday credit · <name>**: latest holiday that has passed, "N of M credited" or "Hasn’t run yet."

**Table.** Columns: Person, Role, TL, "Monthly credit, 1 Mon", "Holiday credit, d Mon". Rows with something missing come first with a **Missing** tag. A done cell reads "+2.75 · 12:00 am IST"; a missing one reads "retry, <day>". Holiday cell may also read "Week-off, none", "On leave, none" or "No roster, none". Footer: "N people due a credit. The Manager isn’t on leave rules." and "One credit per person per month or holiday".

**States**

| State | What the user sees |
|---|---|
| Loading | Skeleton cards and table. |
| Error | "Couldn’t load credit status" with the message and a retry. |
| Leave tables missing | 503 message "Leave tables are missing…" shown in the error card. |
| No one due | Table with the footer "0 people due a credit." |

### Alert in Notifications

When a check ends not clean, every active admin whose `credit_alerts` rule is on gets one in-app notification of kind `credit_alert` per day. It shows a **Retry** button (same endpoint as the screen), the text of the check, and a link "Credit status ›". After a clean check the alert is acknowledged and shows "Resolved."

### Prototype versus build

| Area | Prototype | Build |
|---|---|---|
| Alert channels | In-app and Slack, to HR, Sr TL and Manager | In-app only, to every active admin with `credit_alerts` on. No Slack code exists in HRMS. The Notifications sub-title still mentions Slack. |
| Alert audience | HR, Sr TL, Manager named | All admins (these roles are one role in the build). |
| Audit log | Sample shows "Monthly credit", "Credit check failed", "Payroll month locked" entries | These are not written to the audit feed; they are only in `credit_runs` and `payroll_months`. See PRD-10. |
| Statement filter | Includes "Part-month credit" | Joiner credits are stored as "Monthly credit", so that filter returns nothing. |
| Holiday half-credit | Prototype rules also mention half-days rostered | The build derives the half from leave charged on that day only. |
| Roles on page | HR, Sr TL, Manager | Admin with `credit_alerts` on. |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Cron request without a valid secret | Caller (Vercel) | Every cron route requires `Authorization: Bearer $CRON_SECRET`. A missing or wrong secret, or an unset `CRON_SECRET`, returns 401 and does nothing. | Fails closed. |
| Cron `step` missing or unknown | Caller | Only `credit`, `convert` and `check` are valid; anything else returns 400. | Default step is `credit`. |
| Leave tables not ready | Caller | The credit job returns `{ok: true, skipped: 'leave tables not ready'}` with status 200 and does nothing. | Protects a database where migrations 038 and 039 are not applied. A skip is silent: no alert is raised. |
| Cron throws | Caller | 500 with a generic error. The detail is logged, not returned. | The next night, and the 9 am check, try again. |
| Step `credit` runs | System | In order: `applyDue` (exits, role changes), `freezeDue` (payroll), then `runDaily('credit')`: holidays of the last 7 days, monthly credit if today is the 1st (IST), joiners, convert LOP. | `maxDuration` is 120 seconds. |
| Monthly credit amount | Person due | `monthlyAmount = quarter(yearly ÷ 12)`. | 32 gives 2.75 (not 2.67). Confirm rounding. |
| Yearly leave count unset | Admin | `runMonthly` records a `failed` run with the reason and credits nobody. | The screen shows the warning banner; the 9 am check alerts. |
| Monthly credit, once per month | Person due | Insert with key `monthly:YYYY-MM` and `ON CONFLICT DO NOTHING` against the unique index (user, credit key). A second insert is silently skipped. | Re-running the job, a retry or an overlapping run cannot double-credit. |
| Monthly credit for a person added after the 1st | New joiner | `creditJoiner` posts a part-month credit once, key `join:YYYY-MM`. Joining on the 1st gets the full `monthly:` credit instead. | Amount `partMonthCredit` rounds **up** to a whole day: 26 Oct with 2.75 gives 1; 10 Dec with 2.5 gives 2. |
| Joiner credit trigger | Admin adds a person | `addPerson` calls `creditJoiner` immediately when the joining date is today or past. `runJoiners` handles people whose joining date arrives later. | Invited people with a joining date count as eligible. |
| Holiday credit rule | Person due | `holidayDue` returns one of: credit (amount = max(0, 1 − leave charged that day), to a quarter), week-off (none), leave (none), no-roster (none). | A person with half a day of leave gets 0.50. |
| Holiday credit timing | System | The credit step looks at holidays of the last 7 days, so a missed night is retried automatically. | Each night re-attempts the same 7 days; completed ones skip on the key. |
| Holiday credit key | Person due | Key `holiday:YYYY-MM-DD`, same once-only insert. | |
| Holiday added in the past | Admin (Controls) | `addHoliday` credits at once when the date is before today. | See PRD-08. |
| Holiday deleted after credit | Admin (Controls) | `reverseHoliday` posts a negative entry "Holiday deleted, credit reversed" under key `holiday-rev:<day>`, even if the balance goes below the negative limit. | Then deletes the holiday. Re-adding the same past date does **not** re-credit, because the original `holiday:<day>` key still exists (by reading code; untested). |
| Yearly count changed | Admin (Controls) | `topUpMonthly` adds the difference for the current IST month under `monthly-top:YYYY-MM:n`. It only touches people who got a `monthly:` credit that month. | People credited by `join:` are not topped up. |
| LOP to leave | System | `convertLop` runs under the balance advisory lock (727001), earliest LOP day first, only into the room above the negative limit floored to a quarter day, and never inside a locked payroll month. Writes a ledger line "LOP converted to leave" and a `lop_converted` event. | A request that went to the TL only for LOP goes back to "In process" with its window ended a second ago, so the sweep decides it. |
| Payroll lock | System | A day is locked from 11:59 pm IST on the 24th. Payroll month is 25th to 24th, named for the month it ends in. LOP in a locked month is never converted. | `freezeDue` snapshots locked months. Later changes become reversal items (PRD-09). |
| Conversion run logging | System | A `conversion` run row is written only if there were candidates, or if the trigger was not the cron. | On quiet nights the Credit status LOP card shows an older run. |
| Step `check` (9:00 am) | System | `creditCheck`: fill gaps for the current month and holidays of the last 7 days, run `convertLop`, record a `check` run with a note "N Mon, X of Y credited". | Older gaps are not backfilled. |
| Check found a problem | Admin with `credit_alerts` on | One `credit_alert` notification per active admin per day. The dedupe is global: if any unacknowledged `credit_alert` was created today (`created_at::date = CURRENT_DATE`, database date), no new set is sent. The text is the check note, which ends "Retry only fills the gaps, so nobody is credited twice." | If `credit_alerts` is off for the admin role, nobody is alerted. The yearly-count-unset case is a `failed` monthly run, which the check reports as a problem. |
| Check clean | Admin | Open `credit_alert` notifications are acknowledged. | The screen shows "Resolved." |
| Credit run record | System | Each run writes `credit_runs` (kind monthly, holiday, conversion or check; status ok, partial or failed; counts; note; triggered_by cron, retry or change). | The table is the only evidence of run history. It is not in the audit feed. |
| Credit status read | Admin with `credit_alerts` | `GET /api/leave/credit-status` returns the latest run per kind plus, per person, the monthly and holiday state. 403 if not admin or the rule is off; 503 if tables are missing. | TL name shown is the person's current line. |
| Missing-first order | Admin | People with a missing monthly or holiday credit sort first. | Done cells show the amount and "12:00 am IST". |
| Retry | Admin with `credit_alerts` | `POST /api/leave/credit-status/retry` runs `retryCredits`: monthly for the current month, holidays of the last 7 days, convert LOP, then a fresh check. Returns `{ok: status === 'ok', check}`. | Safe to repeat. Adds only what is missing. |
| Retry audit | System | Each retry writes `hrms_audit` action `credit_retry` with detail `{due, done, status}`. | Written outside the credit transaction. |
| Run check now | Admin | The same retry call when no check has run yet. | |
| Not eligible | Admin, disabled, PCG, invited without a joining date | No credit and not shown in the table. | The footer says "The Manager isn’t on leave rules." |
| Ledger integrity | Everyone | `leave_ledger` blocks UPDATE and DELETE by trigger. A wrong credit is fixed only with a new entry. | Migration 038. Applies to the credit, reversal and conversion lines. |
| Sweep job | System | `leave-sweep` runs every minute under lock 727001, deciding up to 20 requests per run whose 5-minute window ended, auto-cancelling Auto-rejected requests past `cancel_deadline`, and setting approved leave to Taken when its end date has passed (IST). | Not credit work, but it shares the schedule. `/api/leave/me` also calls it. |

### Security and compliance callouts

- **Payroll and financial data:** credits move leave balances that payroll uses (cash-outs, FnF, LOP deduction). Every credit is an append-only ledger row. Any change to the credit rules changes pay.
- **Idempotency is a control:** the unique index `uq_leave_ledger_credit` (user_id, credit_key) is the safeguard against double-pay. Do not drop it or reuse a key with a different meaning.
- **Cron endpoints are internet-reachable:** protection is `CRON_SECRET` alone. Rotate it if it leaks. Never log it.
- **Access control:** Credit status and retry need role admin **and** the `credit_alerts` rule. The cron routes need the secret and no user.
- **Audit gap:** monthly and holiday runs, failed checks and payroll freezes are not written to the audit feed. Only `credit_retry` is.
- **PII:** the table names every person with their balance movements; keep it admin only.

### Dependencies, flags, rollout

- Migrations: 038 (ledger, holidays, settings), 039 (requests, events), 049 (`credit_runs`, `credit_key`, `leave_ledger.reason`, `notifications.kind = credit_alert`, `leave_requests.applied_by_user_id`). Apply script: `scripts/apply-049-leave-credits.mjs`.
- Environment: `CRON_SECRET` must be set in Vercel, or every cron returns 401.
- Settings: `yearly_leave_count` (Controls) must be set, or no monthly credit runs. `negative_limit` seeded at −2.
- Permissions rule `credit_alerts` (see TRD-09).
- Cron entries in `vercel.json`: credit `30 18 * * *`, convert `35 18 * * *`, check `30 3 * * *` (UTC), sweep `* * * * *`.
- No feature flag. Rollout: run the 049 script, set the yearly count, confirm the first 9 am check is clean.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed**.

| Screen / click | ID (Proposed) | Properties (Proposed) |
|---|---|---|
| View Credit status | `credit_status.view` | check_status, missing_count |
| Click Retry | `credit_status.retry_clicked` | source (screen or notification) |
| Click Run the check now | `credit_status.run_check_clicked` | |
| Click link to Controls | `credit_status.controls_clicked` | |
| Retry result shown | `credit_status.retry_result` | ok (bool), missing_after |
| Notification Retry or Credit status link | `notifications.credit_alert_retry_clicked`, `notifications.credit_alert_link_clicked` | |

### BE

Already logged:

| Where | Event | Detail |
|---|---|---|
| `leave_ledger` | Monthly credit, Holiday credit, LOP converted to leave, Adjustment (rehire) | amount, entry_at, credit_key, description |
| `credit_runs` | Every monthly, holiday, conversion and check run | kind, status, counts, note, triggered_by, time |
| `hrms_audit` | `credit_retry` | actor, `{due, done, status}` |
| `leave_events` | `lop_converted` | request id, text |
| `notifications` | `credit_alert` | one per admin per day while a check is failing |

New, **Proposed**:

| Event (Proposed) | Trigger | Properties |
|---|---|---|
| `credit.run_finished` in the audit feed | Each monthly or holiday run | kind, status, done, due |
| `credit.check_failed` in the audit feed | A check that ends partial or failed | missing, note |
| `credit.cron_unauthorized` | 401 from a cron route | route, time |
| `credit.cron_error` | 500 from a cron route | step, error class |
| Monitoring query on duplicate credit keys | Daily | count (expected 0) |

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 9 Credit status (9.1 `GET /api/leave/credit-status`, 9.2 `POST /api/leave/credit-status/retry`) and section 11 Cron routes (11.1 `GET /api/cron/leave-credits`, 11.2 `GET /api/cron/leave-sweep`)

### TRD

- [TRD-05 Credits](../trd/TRD-05-credits.md)
- Related: [TRD-00 Platform](../trd/TRD-00-platform.md), [TRD-06 Controls](../trd/TRD-06-controls.md), [TRD-07 Payroll and adjustments](../trd/TRD-07-payroll-adjustments.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md) (TRD-09 does not exist yet)
- Related PRDs: [PRD-05 Notifications](./PRD-05-notifications.md) (the credit alert), [PRD-08 Controls](./PRD-08-controls.md), [PRD-09 Adjustments](./PRD-09-adjustments-cashouts.md), [PRD-12 Payroll report](./PRD-12-payroll-report.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests: `scripts/leave-credits.test.ts` (monthly amount: 30 gives 2.5, 33 gives 2.75, 36 gives 3, 32 gives 2.75; holiday amount: 0 leave gives 1, 0.5 gives 0.5, 0.75 gives 0.25, 1 gives 0, 1.25 gives 0; payroll month boundaries 24 and 25 Dec; lock at 2026-12-24T18:29:00Z; `planConversion`: earliest first, room floored to a quarter, locked months never convert, no room means nothing), `scripts/leave-people.test.ts` (`partMonthCredit`: 26 Oct at 2.75 gives 1; 10 Dec at 2.5 gives 2; 31 Dec gives 1; Feb of 28 and 29 days; a joining date of the 1st gets the full monthly), `scripts/hrms.test.ts` (payroll window and next credit date agree). **No shipped test covers the database parts**: `runMonthly`, `creditCheck`, `reverseHoliday`, `topUpMonthly`, `convertLop`, the retry route, or cron authentication. Unchecked items below are scenarios to confirm in QA; the first block should become automated tests.

### Credit rules

- [ ] On the 1st, every eligible person gets one "Monthly credit" of yearly ÷ 12 (to a quarter day); admins, disabled and PCG accounts get nothing.
- [ ] Run the credit step twice on the 1st: the second run adds no rows (`ON CONFLICT DO NOTHING`) and the balance is unchanged.
- [ ] Two retries clicked at once produce one credit per person.
- [ ] A holiday on a weekday: the next 12:00 am credits 1.00 to people who would have worked; the person on week-off, with no roster type, or on full-day leave gets none and shows "Week-off, none", "No roster, none" or "On leave, none".
- [ ] A person with half-day leave on a holiday gets 0.50.
- [ ] Edge: a joiner added on 10 Dec with a yearly count of 30 gets 2 days (part-month, rounded up) once; the 1 Jan run gives them the full month.
- [ ] Edge: a joiner whose date is the 1st gets the full monthly credit, not a part-month one.
- [ ] Edge: yearly count is 32; the credit is 2.75 (rounded to a quarter), not 2.67.
- [ ] Edge: the yearly count is changed from 30 to 36 mid-month; people credited on the 1st get +0.50 once under `monthly-top`; a mid-month joiner gets nothing extra.
- [ ] Edge: a holiday falls on the 24th; the credit posts on the night of the 25th, and the payroll workbook attributes it to the payroll month of the holiday date (read from the credit key), not the posting night. Confirm in QA.
- [ ] LOP conversion: a person at −1.00 with 1.50 LOP and a +2.75 credit has LOP converted earliest day first up to the room; the request returns to In process if it went to the TL only for LOP.
- [ ] LOP in a locked payroll month is never converted, however large the balance.

### Cron and check

- [ ] A cron call with no header, a wrong secret, or `CRON_SECRET` unset returns 401 and makes no changes.
- [ ] `step=other` returns 400.
- [ ] A 9:00 am check with all credits in records a `check` run with status ok and no alert.
- [ ] A 9:00 am check with one person missing fills the gap, records the result and, if a problem remains, sends one `credit_alert` per active admin.
- [ ] Running the check a second time on the same day sends no second notification.
- [ ] After a clean check, open credit alerts show "Resolved."
- [ ] With the `credit_alerts` rule off for admin, a failing check sends no notification (screen and API return 403).
- [ ] Failure / rollback: yearly count unset; the monthly step records a `failed` run, credits nobody, the Credit status screen shows the warning banner, and setting the count then clicking Retry adds the credits.
- [ ] Failure / rollback: the database drops mid-run; the credit rows are written in transactions, so a partly run job leaves either all or none for a person, and the 9 am check fills the rest.
- [ ] Failure: a cron raises an exception; the route returns 500 with no detail in the body and the next run recovers.

### Credit status screen

- [ ] A non-admin or an admin with `credit_alerts` off cannot load the screen or call the API (403).
- [ ] Missing rows sort first with the Missing tag; after Retry they fall into place and the banner turns green.
- [ ] Retry shows "Retrying. Adding any missing credits, then checking for LOP that should convert." while it runs, and an audit row `credit_retry` appears in the Audit log.
- [ ] Failure: Retry returns an error; the banner shows it and the button stays available.
- [ ] Edge: before the first check ever runs, "The 9:00 am check hasn’t run yet." and Run the check now work.

---

## Open questions / [TBD]

1. **Slack:** the design says alerts also go to Slack. No Slack code exists in HRMS, but the Notifications sub-title still promises it. Build Slack, or remove the text?
2. **Alert audience:** all active admins with `credit_alerts` on get the alert. The prototype names HR, Sr TL and Manager. Confirm one audience.
3. **Rounding of the monthly credit:** yearly ÷ 12 is rounded to the nearest quarter (32 gives 2.75 instead of 2.67, 12 × 2.75 = 33 a year). Is that intended, and who absorbs the extra? Inferred from the design — confirm.
4. **Part-month rounds up** to a whole day (26 Oct gives 1). Confirm that rounding up is policy.
5. **Holiday half-credit:** the build uses leave charged that day. The prototype also mentions half-days rostered. Confirm which rule applies.
6. **Re-adding a deleted, credited holiday** (same past date) is blocked by the old key; the reversal stays. Needs a decision and a test.
7. **Gaps older than the current month** (and older than 7 days for holidays) are not backfilled by the retry or the check. How should a missed month be fixed? Today: an Adjustment.
8. **No audit rows for system credit runs, failed checks or payroll locks**, unlike the prototype sample. Add them to the feed (PRD-10)?
9. **Cron-wide failure:** if all crons fail (for example `CRON_SECRET` unset), nothing alerts, because the check is itself a cron. Add an external monitor?
10. **Conversion card staleness:** a `conversion` run is written only when there were candidates, so the LOP card can look old on quiet nights.
11. **Holiday runs recorded for seven nights** per holiday; the card shows only the latest. Confirm that is acceptable.
12. **TL name** on Credit status ignores the line's effective date (uses the latest). Confirm.
13. **Statement filter "Part-month credit"** matches no entries, because joiner credits are stored as "Monthly credit". Add a distinct entry type or remove the filter.
14. **Yearly-count top-up** ignores people credited by `join:`. Confirm.
15. **Alert de-dupe uses `CURRENT_DATE`** (database time zone, probably UTC) and is global, not per admin. Around midnight IST the "once a day" rule may shift by a day. Confirm the database time zone, or use the IST date.
16. **Check window for holidays** is the seven days before today (`day < today`). A holiday that passed more than seven days ago is never re-checked.
17. **Tests:** database-level behaviour (idempotency, check, reversal, conversion, cron auth) has no automated test.
18. **Metrics:** all targets are proposals; analytics (FE and BE) is not built.
19. **Design file and project tracker links:** TBD.
