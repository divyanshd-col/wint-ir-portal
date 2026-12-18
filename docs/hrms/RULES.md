# HRMS rules configuration reference

Every rule and setting that governs leave, roster, payroll, people and permissions in the HRMS part of the portal: what it means, how it is validated, its default, who can change it and where.

This document was written by reading the code only (nothing was run, no database was queried). So it describes what the code does and what the migrations seed. It cannot say what is stored in the live database today.

## How to read this document

| Convention | Meaning |
|---|---|
| IST | All dates are India calendar dates (`YYYY-MM-DD`). The server runs on UTC, so every "day" is converted to IST first. |
| Quarter day | Leave is counted in steps of 0.25 day. See section 3.6 for where numbers are rounded. |
| "No default" | The code and migrations contain no value for it. An admin must set it in Controls before the features that need it work. |
| Seeded | A migration inserts the value when the table is created. It can be changed afterwards. |
| Example | A number or date used only to explain a rule. It is never a production value. Example values are always labelled "example". |
| [verify] | Could not be confirmed from the code alone (for instance what is stored in the production database, or behaviour that looks unintended). Check before relying on it. |
| Quoted text | Messages and labels are copied as they appear in the code, including the curly apostrophe (’). |
| Admin | In the portal there is one admin role. HR, the Sr TL and the Manager are all admins. See section 1. |

Menu names used below: Home, My requests, Notifications, Statement (under "Me"); Approvals, Apply on behalf, Team calendar, Team and people, Roster (under "Team"); People management, Adjustments and cash-outs, Payroll report, Credit status, Audit log, Controls, Permissions (under "Admin").

---

## 1. Roles and how portal roles map

### 1.1 The four portal roles

The database allows exactly four values in `users.role`: `agent`, `quality`, `tl`, `admin`.

| Portal role | Label in screens | Own leave | Gets leave credits | Daily limit applies | Who decides their leave | Notes |
|---|---|---|---|---|---|---|
| `agent` | Agent | Yes | Yes | Yes (Agent limits) | Their TL, or an admin (see section 5) | The only role that has a TL (a row in `reporting_lines`). Can carry a label L1, L2 or L3 (label only, no rule depends on it, default L1). |
| `tl` | TL | Yes | Yes | Yes (TL limits) | An admin (a TL has no TL) | Approves, rejects or forwards the leave of the agents who report to them, if Permissions allow. |
| `quality` | Quality | Yes | Yes | No (limits are off for Quality) | An admin | Shown as "Quality" in the people screens. |
| `admin` | Admin | No (admins have no leave of their own in the portal) | No | No | Not applicable | Includes HR, the Sr TL and the Manager. Not on the roster. |

Who is "eligible" for credits (monthly, part-month, holiday): role is agent, tl or quality; status is `active`, or `invited` with a joining date set; the person is not in the `pcg` platform domain; and the credit date is on or after their joining date (or the day their record was created if no joining date).

### 1.2 Company titles and the portal role they use

| Title people use | Portal role in the code | Comment |
|---|---|---|
| Agent | `agent` | |
| Quality (QA) | `quality` | |
| TL | `tl` | |
| Sr TL | `tl` for the permission grid and the menu, but the Controls, Permissions, Audit log and "not allowed" texts treat the Sr TL as an admin | Inconsistent in the code. `lib/leave-permissions-rules.ts` and `components/hrms/nav.ts` say a Sr TL "counts as a TL for now". Screen text such as "Only the Sr TL and the Manager can change these" and the comment in `lib/leave-admin.ts` ("HR, the Sr TL and the Manager are all admins in the portal") treat the Sr TL as an admin. The legacy value `sr_tl` is mapped to `agent` by `asPortalRole`. [verify] which `users.role` the real Sr TL accounts have. |
| Manager | `admin` with `is_super_admin` set | The Manager is the super admin. Super admins are left out of People management, the payroll report and the leave rules ("The Manager’s leave rules don’t apply"). |
| HR | `admin` | |

### 1.3 Who the rules treat as having a TL

| Applicant | Has a TL? | What this means for their leave |
|---|---|---|
| Agent with a current reporting line to an active TL | Yes | TL-level decisions are possible (section 5). |
| Agent whose reporting line is missing or whose TL is not active | No | Everything that would go to the TL goes to an admin. |
| TL | No | Their own leave always goes to an admin. |
| Quality | No | Their own leave always goes to an admin. |

The reporting line used is the latest `reporting_lines` row with `effective_from` on or before today, and only for people with role `agent`.

### 1.4 Two layers of access

Access to the HRMS screens is gated twice.

1. Skills (set in Settings > Skills, with persona defaults in `lib/skills.ts`).
2. The 21 Permissions rules (section 11), which are checked after the skill.

| Skill | Admin | TL | Quality | Agent |
|---|---|---|---|---|
| `leave:use:access` (apply for own leave) | Yes | No by default | No by default | No by default |
| `leave:approve:access` (approvals) | Yes | Yes | No | No |
| `roster:view:access` | Yes | Yes | Yes | No (migration 037 removed it from the agent persona) |
| `roster:manage:access` | Yes | Yes | No | No |

The code comments say the leave pages are "off for everyone but admins (TLs to approve) until `leave:use:access` is granted in Settings > Skills". What is actually granted in production cannot be confirmed from the code. [verify] One account has a hard-coded skill override in `lib/api-guard.ts` (`requireSkillCheck`); it is not a setting and cannot be changed in the app. [verify] whether it is still needed.

---

## 2. Settings (Controls)

All numeric settings live in the table `leave_settings` (columns `key`, `value`, `updated_by_user_id`, `updated_at`). There are 12 numeric keys plus one JSON key (`approval_routing`). Only the last writer and time are stored in the row; the full history is in `hrms_audit` (section 12).

**Who can change them:** an admin who has the Permissions rule `controls` (On by default for Admin). The screen says "Changes are made by HR, the Sr TL and the Manager, need a reason, and go into the change log." Viewing Controls, the holiday preview and the Audit log are open to every admin with no Permissions check.
**Where:** Controls (`/leave/controls`), tabs "Leave", "Holidays", "Notice, thresholds, limits", "Approval routing", "Daily limits", "Change log".

### 2.1 Settings table

| Label (as shown) | Key | Type and unit | Allowed values | Default |
|---|---|---|---|---|
| Yearly leave count | `yearly_leave_count` | Number, days a year | 1 to 365, steps of 0.25 | **No default.** An admin must set it. |
| Negative balance limit | `negative_limit` | Number, days (zero or below) | -30 to 0, steps of 0.25 | **-2** (seeded by migration 038). The rules parser also falls back to -2 if the row is missing. |
| Notice band 1 length | `notice_band_1_length` | Whole number, days away in a row | 1 to 60, steps of 1 | **No default.** |
| Notice band 1 notice | `notice_band_1_days` | Whole number, calendar days of notice | 0 to 120, steps of 1 | **No default.** |
| Notice band 2 length | `notice_band_2_length` | Whole number, days away in a row | 1 to 60, steps of 1 | **No default.** |
| Notice band 2 notice | `notice_band_2_days` | Whole number, calendar days of notice | 0 to 120, steps of 1 | **No default.** |
| Notice band 3 notice | `notice_band_3_days` | Whole number, calendar days of notice | 0 to 120, steps of 1 | **No default.** |
| Threshold 1 | `threshold_1` | Whole number, days away in a row | 1 to 60, steps of 1 | **No default.** |
| Threshold 2 | `threshold_2` | Whole number, days away in a row | 1 to 60, steps of 1 | **No default.** |
| Threshold 3 | `threshold_3` | Whole number, days away in a row | 1 to 60, steps of 1 | **No default.** Stored but not used by any rule yet (see 2.3). |
| Maximum length | `max_length` | Whole number, days away in a row | 1 to 90, steps of 1 | **No default.** |
| Reminder days | `reminder_days` | Whole number, calendar days | 1 to 30, steps of 1 | **No default.** Stored but nothing reads it yet (see 2.3). |
| Approval routing (no label on the setting itself; the tab is "Approval routing") | `approval_routing` | JSON text, `{"agent":{"before":"tl"\|"admin","after":"admin"\|"tl"}}` | `before` is `tl` or `admin`; `after` is `admin` or `tl` | **Not seeded.** If the row is missing or unreadable the code uses before = `tl`, after = `admin`. |

Prototype values for orientation only (example, not seeded and not production): yearly 33 (2.75 a month), negative limit -2, band 1 up to 2 days with 3 days notice, band 2 up to 5 days with 7 days notice, band 3 with 14 days notice, threshold 1 = 3, threshold 2 = 6, threshold 3 = 10, maximum length 15, reminder days 2. The worked examples in section 13 use these same example numbers.

### 2.2 What each setting affects, and the help text on the screen

| Key | Required before people can apply? | What it affects | Help text shown in Controls |
|---|---|---|---|
| `yearly_leave_count` | No (but see below) | Monthly credit = yearly ÷ 12 (section 3). First credit for a new joiner. Changing it tops up or takes back the current month. | "Divided by 12 and credited on the 1st of every month. The same for every role." |
| `negative_limit` | No (falls back to -2) | How far below zero a balance may go. The room for leave in a request. The room when LOP is turned into leave. | "How far below zero a balance can go. Beyond it, extra days are LOP." |
| `notice_band_1_length` | **Yes** | Longest stretch that uses band 1. | Band 1: "A half day uses this band." Row reads "Up to [N] days away · [N] days notice". |
| `notice_band_1_days` | **Yes** | Notice needed for band 1. | same row |
| `notice_band_2_length` | **Yes** | Longest stretch that uses band 2. | Band 2 row, same pattern. |
| `notice_band_2_days` | **Yes** | Notice needed for band 2. | same row |
| `notice_band_3_days` | **Yes** | Notice needed for anything longer than band 2. | "More than {band 2 length} days away · [N] days notice" |
| `threshold_1` | **Yes** | Up to this many days away in a row the system approves by itself. Above it, a person decides. | "Above this many days away, the TL decides instead of the system." |
| `threshold_2` | **Yes** | Above this, an admin decides (not the TL, unless Permissions let the TL). | "Above this, only an admin (the Sr TL or Manager) can approve." |
| `threshold_3` | No | Nothing yet. Only shown in some Permissions titles. | "Above this, only the Manager can approve. Saved now; it starts to apply when the Sr TL and the Manager are separate roles." |
| `max_length` | **Yes** | Above this the request is auto-rejected ("too long"). | "Above this, the request is auto-rejected and can be sent up to the Manager." |
| `reminder_days` | No | Nothing yet. | "Calendar days a request can wait before a reminder, and before it moves up a level." |
| `approval_routing` | No (default applies) | Who decides before and after the leave date (section 5). | Tab text, see 2.6. |

The five-minute window is shown on the same tab as "5-minute window — Fixed. Not a setting." (it is a constant, `WINDOW_MINUTES = 5`).

**What "required" means.** Leave can only be applied for when all eight of these keys are set: `threshold_1`, `threshold_2`, `max_length`, `notice_band_1_length`, `notice_band_1_days`, `notice_band_2_length`, `notice_band_2_days`, `notice_band_3_days`. A key that is missing, blank, not a number or negative is reported and never replaced by a made-up value. Until all eight are set, applying fails with:

> Leave rules aren’t set up yet (<the missing keys, comma separated>). Ask an admin.

(HTTP 409.) `yearly_leave_count`, `threshold_3` and `reminder_days` are not in this list, so they can be empty while people apply. But with no yearly count:

| Where | Message |
|---|---|
| Monthly credit run | "The yearly leave count is not set in Controls, so nobody was credited." |
| Adding a person | "Set the yearly leave count in Controls first, so the first credit can be worked out." (409) |
| Credit status screen | Banner "The yearly leave count isn’t set. Nobody can be credited until it is. Set it in Controls." |

### 2.3 Settings that are stored but not used

| Setting | What the screen promises | What the code does |
|---|---|---|
| `reminder_days` | "Calendar days a request can wait before a reminder, and before it moves up a level." | Validated and saved, but no job or screen reads it. There is no reminder or move-up job (migration 039 calls this "release 2b"). The event labels `reminder` and `moved_down` exist but nothing writes a reminder. [verify] with the owner whether a job is planned. |
| `threshold_3` | "Above this, only the Manager can approve." | Validated and saved, and shown in the titles of Permissions rules 4 and 9. The decision engine never reads it. In the portal an admin already decides everything above threshold 2. |

### 2.4 Validation messages

| Check | Message | HTTP |
|---|---|---|
| Value is not a finite number | `<Label> must be a number.` e.g. "Yearly leave count must be a number." | 400 |
| Outside the range | `<Label> must be between <min> and <max>.` e.g. "Negative balance limit must be between -30 and 0." | 400 |
| Not a multiple of the step | `<Label> must be in steps of <step>.` e.g. "Threshold 1 must be in steps of 1." or "Yearly leave count must be in steps of 0.25." | 400 |
| Unknown key | `Unknown setting <key>.` | 400 |

Checks between values. These run only between values that are actually set (after applying the change on top of what is stored).

| Rule | Message |
|---|---|
| Band 1 length must be below band 2 length | "Notice band 1 must be shorter than band 2." |
| Band 2 notice at least band 1 notice | "Band 2 can’t need less notice than band 1." |
| Band 3 notice at least band 2 notice | "Band 3 can’t need less notice than band 2." |
| Threshold 1 at most threshold 2 | "Threshold 1 can’t be above threshold 2." |
| Threshold 2 at most threshold 3 | "Threshold 2 can’t be above threshold 3." |
| Threshold 3 at most the maximum length | "Threshold 3 can’t be above the maximum length." |
| Threshold 2 at most the maximum length | "Threshold 2 can’t be above the maximum length." |

Not checked: band 2 length against the thresholds or the maximum length; threshold 1 against the maximum length directly (it is covered through threshold 2).

### 2.5 How a save works

| Rule | Detail |
|---|---|
| Who | Admin with Permissions rule `controls`. |
| Reason | Required: "A reason is required." Longer than 500 characters: "Keep the reason under 500 characters." |
| Stale screen | If the stored values changed since the screen loaded: "This changed, please refresh." (409) |
| No change | "Nothing changed." (400) |
| Routing invalid | "Pick who approves before and after the date." |
| Limit cell invalid | "A daily limit is a whole number from 0 to 100." Only roles `agent` and `tl`, weekdays 0 to 6, halves `first` and `second`. |
| All or nothing | One transaction. Controls saves are serialised with advisory lock 727002. |
| Log | One `hrms_audit` row (action `control_changed`) for each value that changed, with old value, new value and reason. |

Warnings shown in the save dialog:

| Setting changed | Warning text |
|---|---|
| Yearly leave count | "The new yearly count applies from this month (<Month Year>). Earlier months stay as they were. Monthly credit becomes Y ÷ 12 = M." |
| Negative balance limit | "The new negative limit applies to new requests only. Existing balances aren’t touched." |
| Notice, thresholds, maximum length | "These apply to requests decided from now. Requests already decided don’t change." |
| Approval routing | "Waiting requests follow the new routing from now." |
| A daily limit lowered | "A lower daily limit doesn’t touch leave already applied. Approved leave stays. New requests are rejected until the count drops below the new limit." |

Footer on the rules tab: "Thresholds and limits apply as they stand when a request is decided." Toast after a save: "Saved and logged."

Changing `yearly_leave_count` also runs a top-up for the current IST month (section 3.2).

### 2.6 Other Controls fields (not in `leave_settings`)

| Field (as shown) | Stored in | Values | Default |
|---|---|---|---|
| Approval routing, Agent, "Before the leave date" | `leave_settings.approval_routing` | "TL, or an admin" (`tl`) or "Admin only" (`admin`) | "TL, or an admin" |
| Approval routing, Agent, "After the leave date" | same | "Admin only" (`admin`) or "TL, or an admin" (`tl`) | "Admin only" |
| Approval routing, TL and Quality | not stored | fixed "Admin only" (they report to an admin) | fixed |
| Approval routing, Admin | not stored | "Leave policy doesn’t apply. The Manager is the super admin." | fixed |
| Daily limits, Agents and TLs, per weekday, per half (first, second) | `limits_by_role` | whole number 0 to 100 | Seeded by migration 035: see section 6.1 |
| Daily limits, Sr TL, Quality, HR | not stored | toggles shown disabled: "Off for now" | fixed |
| Holidays | `holidays` (day, name 120 characters, created by) | see section 7 | none (empty list: "No holidays yet") |
| Credit status | link only | opens the Credit status screen | |

Routing tab footers: "“After the leave date” includes the leave day itself. When two rules apply, the stricter one wins." and "Nobody acts on their own request". Daily limits tab footers: "Per half day, whole CX team. A public holiday uses that weekday’s limit." and "Counts waiting and approved leave, LOP included".

---

## 3. Leave balance and credits

### 3.1 How the balance is kept

The balance is the sum of the `leave_ledger` table. It is append-only: nothing is edited, corrections are new rows. Entry types written by the code:

| Entry type | When |
|---|---|
| Monthly credit | Monthly credit. The joiner part-month credit may use the same entry type [verify] |
| Holiday credit | Holiday credit run |
| Holiday deleted, credit reversed | A holiday is deleted after its credits ran |
| Leave approved | A request with leave days is approved (amount is minus the leave days) |
| Leave days given back | An approved request is cancelled, or cancelled because of an exit |
| LOP converted to leave | Approved LOP is turned into leave |
| Pattern change recalculation | A roster pattern change changes the charge of live leave |
| Extra day worked | An extra-day mark (section 10.4) |
| Adjustment, Cash-out, Paid in FnF | Section 3.8 |

LOP days never touch the balance. Days of waiting requests are "held": `available = balance - held days`. The statuses whose leave days are held are In process, Pending for approval and Auto-rejected.

### 3.2 Yearly count to monthly credit

| Item | Rule |
|---|---|
| Monthly credit | `quarter(yearly ÷ 12)`, the same for every role. Example: yearly 33 gives 2.75. Example: yearly 34 gives 2.75 (2.833 rounded to the nearest quarter). Example: yearly 40 gives 3.25 (3.333 rounded). |
| When | At 12:00 am IST on the 1st of every month (cron "credit" step). |
| Who | Everyone eligible (section 1.1) whose joining date is on or before the 1st. People who join later in the month get the part-month credit instead. |
| Entry | Ledger line "Monthly credit", description "Monthly credit for <Month Year>: <yearly> days a year ÷ 12", key `monthly:<YYYY-MM>`. |
| Run twice | Safe. A unique index on (user, credit key) makes a second run do nothing ("ON CONFLICT DO NOTHING"). |
| Missed | The 9:00 am IST check fills gaps. The Credit status screen has a Retry button (section 3.7). |
| Yearly count changed | The change runs a top-up for the current IST month: the difference between the new and old monthly amount is added (or taken back) for everyone who has a monthly line for that month. Key `monthly-top:<period>:<n>`. People who only have a part-month line are not topped up. Take-backs are not checked against the negative limit, so they can push a balance below it. The change is logged as `toppedUp`. Earlier months are not touched. |

### 3.3 Joiner part-month credit

| Item | Rule |
|---|---|
| Joined on the 1st | Full monthly credit, key `monthly:<period>`. |
| Joined later in the month | `left = days in the month - joining day + 1` (the joining day counts). `raw = monthly × left ÷ days in the month`. Credit = `raw` rounded **up to a whole day** (not to a quarter). Key `join:<period>`, description "Part-month credit for <Month Year>: <monthly> × <left> ÷ <days> = <raw>, rounded up to a whole day". |
| When | At once if the joining date is today or earlier when the person is added. Otherwise the daily job credits them on the joining date. |
| Example | Monthly 2.75 (example), joins Wed 16 Dec 2026: left = 31 - 16 + 1 = 16; raw = 2.75 × 16 ÷ 31 = 1.419; credit = 2. Joins Thu 31 Dec: raw = 0.089; credit = 1. |

### 3.4 Holiday credit

| Item | Rule |
|---|---|
| Amount | `quarter(max(0, 1 - the person’s leave charge that day))`. So +1 for a normal working day, +0.5 if they are on a half day of leave, 0 if they are on full-day leave. The leave charge counts LOP days as well as leave days. |
| Who | Eligible people with a roster type that day. A week-off earns nothing ("Week-off, none"). No roster type earns nothing ("No roster, none"). A person on leave shows "On leave, none". |
| Which requests count | Approved, Auto-approved, Taken, In process and Pending for approval. Auto-rejected does not count. |
| When | At 12:00 am IST the day after the holiday (the cron credits holidays that are before today and no more than 7 days back). A holiday added after its date has passed is credited at once. |
| Entry | Ledger line "Holiday credit", description "Holiday credit: <name>, <date>" (and " (half day)" when the amount is below 1), key `holiday:<day>`. |
| Deleted later | The credits are reversed, even if that takes someone below the negative limit (section 7). |

### 3.5 Negative balance limit and the LOP split

The balance may go below zero down to `negative_limit` (-2 seeded). When a request is worked out:

1. `available = balance - held days` (other waiting requests’ leave days are held).
2. `room = max(0, round down to a quarter of (available - negative_limit))`.
3. The days are taken in date order. Each day uses leave until `room` runs out. The rest of that day, and every later day, is LOP.

| Example (all numbers are examples) | Balance | Limit | Room | Request | Result |
|---|---|---|---|---|---|
| Normal | 10 | -2 | 12 | 5.5 days | 5.5 leave, 0 LOP |
| Near the limit | -1.75 | -2 | 0.25 | 1 day | 0.25 leave, 0.75 LOP |
| At the limit | -2 | -2 | 0 | 1 day | 0 leave, 1 LOP |
| Split across days | 0.75 | -2 | 2.75 | 3 days | day 1: 1 leave, day 2: 1 leave, day 3: 0.75 leave and 0.25 LOP |

The screen shows: "Out of X day(s), Y day(s) will be LOP since you don’t have enough leave" (for example "Out of 3 days, 0.25 days will be LOP since you don’t have enough leave"). A request with any LOP always needs a person to approve it (section 5).

**LOP turns into leave when balance arrives.** Whenever a new balance appears (a monthly or holiday credit, an extra day, a positive adjustment), the conversion step looks at LOP lines of Approved, Auto-approved, Taken and Pending for approval requests. For each person:

- `room = balance - held leave days - negative_limit`;
- LOP is converted earliest date first, as far as the room goes, in quarter days;
- LOP in a payroll month that is already locked stays LOP;
- LOP on an approved request is debited from the balance ("LOP converted to leave"); LOP on a waiting request just changes kind;
- a request that is waiting with the TL only because of LOP, and has no LOP left, goes back to In process and is checked again (event: "All of the LOP turned into leave, so the system checks the request again.").

The conversion runs at 12:05 am IST every day and again after the 9:00 am check and after a Retry.

### 3.6 Rounding to quarter days

| Where | Rounding |
|---|---|
| Monthly credit | Nearest quarter (`quarter()`), 0.125 and similar halves go up |
| Holiday credit | Nearest quarter |
| Joiner part-month credit | Up to a **whole day** (the exception) |
| Charge of a day, balance, held days | Nearest quarter; a day weighs 1, a half day 0.5 |
| Room for leave (LOP split, conversion) | Rounded **down** to a quarter |
| Adjustments, cash-outs | Must be typed in quarter days; not rounded (rejected otherwise) |
| Stretch, notice, thresholds, maximum | Whole days |

### 3.7 Credit status, the 9:00 am check and alerts

| Item | Rule |
|---|---|
| Screen | Credit status (`/leave/credit-status`). Sub line: "Monthly credit runs at 12:00 am IST on the 1st. Holiday credit runs at 12:00 am IST the day after each holiday. A check runs at 9:00 am IST." |
| 9:00 am IST check | Fills any missing monthly credit and the last 7 days of holidays, then converts LOP, and records the run (`credit_runs`, kind `check`). |
| Retry button | Same work on demand ("Retrying. Adding any missing credits, then checking for LOP that should convert."). Needs Permissions rule `credit_alerts`. Logged as `credit_retry`. |
| Alerts | If something is still short, every active admin gets a `credit_alert` notification once a day, as long as Permissions rule `credit_alerts` is On for Admin. The notification is cleared when the check is ok. |
| Banner when never run | "The 9:00 am check hasn’t run yet." with "Run the check now": "it only fills gaps, so nobody is credited twice." |
| Cards | "Monthly credit", "LOP conversion check", "Holiday credit". Table foot: "<N> people due a credit. The Manager isn’t on leave rules." and "One credit per person per month or holiday". |

### 3.8 Adjustments, cash-outs and Paid in FnF

| Kind | Entry type | Rules |
|---|---|---|
| Adjustment | Adjustment | Positive or negative, in quarter days. May take a balance below the negative limit. A positive adjustment triggers LOP conversion. Needs Permissions rule `adjust`. |
| Cash-out | Cash-out | A positive number of days, only up to the balance. Needs rule `cash_out`. The screen says "Normally in December. Other months are exceptions." This is a note, not enforced. |
| Paid in FnF | Paid in FnF | Only for people whose login has stopped (status `disabled`). Takes the whole positive balance. Needs rule `cash_out`. |

| Message | When |
|---|---|
| "Enter an amount in quarter days." | Amount is not a number |
| "Amounts are in quarter days: 0.25, 0.5, 0.75…" | Not a multiple of 0.25 |
| "The amount can’t be zero." | Zero |
| "The amount can’t be more than 365 days." | Above the limit (`MAX_ADJUST` = 365) |
| "A cash-out is a positive number of days." | Cash-out of zero or less |
| "Only X is available to cash out." | More than the balance |
| "Nobody can change their own balance." (403) | Own record |
| "<name> has left, so their balance can’t be changed here. Use Paid in FnF." (409) | Adjustment or cash-out for a person who has left |
| "Paid in FnF is for people whose login has stopped." | FnF for anyone else |
| "…days held for waiting requests. Cancel or decide them first." | FnF while days are held |
| "A negative balance at exit is left as it is and recovered in FnF. There’s nothing to record here." | FnF with a zero or negative balance |

Each entry is dated by the day it is entered, so it lands in the payroll month of that day (section 8), never in a month that is already locked. A repeated click is harmless (the request id is the credit key `entry:<id>`).

---

## 4. Leave requests

### 4.1 Who can apply and what is asked

| Item | Rule |
|---|---|
| Who | Agents, TLs and Quality. Anyone else: "Leave is for agents, team leads and QA." (403) |
| After last days are entered | "Your last days are entered, so you can’t apply for new leave." (403) |
| Fields | Start date, end date, start half (full day, or second half), end half (full day, or first half), reason. |
| Reason | Required: "A reason is required." |
| Id | `LV-` and a number counting up from 10001. |
| Roster type | The person must have a roster type (an assignment). Otherwise "You have no roster type yet. Ask your TL." (for someone else: "<name> has no roster type yet. Set one in Roster first.") |

Input checks:

| Message | When |
|---|---|
| "Pick a start and an end date." | A date is missing |
| "The end date can’t be before the start date." | End before start |
| "You can’t apply for past dates. If you were absent, your TL adds it." | Start before today (for yourself) |
| "Choose a full day, the first half or the second half." | Unclear half choice |
| "For one day, pick full day, first half or second half." | One-day request with a bad half |
| "A longer leave can start on the second half of its first day and end on the first half of its last day." | Bad halves on a multi-day request |
| "You already have a request on those dates (LV-…)." / "<name> already has a request on those dates (LV-…)." (409) | Overlaps a request that is In process, Pending for approval, Auto-rejected, Approved, Auto-approved or Taken |
| "Those days are all week-offs, so there is nothing to apply for." | Nothing chargeable in the range |

### 4.2 Charging: what a day costs

| Day | Charge |
|---|---|
| Working day | 1 |
| Week-off (roster type says off that weekday) | 0 (free) |
| Day with no roster type known | 0 |
| Public holiday on a rostered working day | **1** (a rostered holiday is a working day; the person is not credited for it that day, see 3.4) |
| Half day (one-day request) | 0.5 |
| First day of a longer request starting on the second half | 0.5 |
| Last day of a longer request ending on the first half | 0.5 |
| Public holiday on a week-off | 0 |

### 4.3 Days away in a row ("stretch")

The stretch is the number of consecutive calendar days that the person is away because of this request, counted like this:

- the request’s own **full** working days;
- plus week-offs touching them, on either side, as far as week-offs continue;
- plus days next to them that already have approved (Approved, Auto-approved, Taken) leave worth a full day (waiting requests do not count);
- half days break a stretch;
- a rostered working day, including a holiday, ends a stretch.

If the request has only half days, the stretch is 0 and it is judged as 1 day. When several runs exist, the longest counts. Notice is measured in calendar days, week-offs included.

### 4.4 The checks, in order

For a request made by the person for themselves. The first check that fails stops the rest.

| Order | Check | Result | Note shown (exact) |
|---|---|---|---|
| 1 | Leave days (not counting LOP) greater than zero, and notice given is less than notice needed | Auto-rejected, code `short_notice` | "Being away N days in a row needs X day(s) notice and you gave Y" when the stretch is more than 1, otherwise "This leave needs X day(s) notice and you gave Y" |
| 2 | Any chargeable day and half is at the daily limit | Auto-rejected, code `full` | "N person is already off on <Day, D Mon YYYY>, <first/second> half" or "N people are already off on …" |
| 3 | Stretch greater than `max_length` | Auto-rejected, code `too_long` | "N days away in a row is longer than the maximum of M" |
| 4 | Work out who decides (section 5) | Route to TL or admin, or auto-approve | see 5.1 |

The notice check is skipped for a request that is all LOP (no leave days).

### 4.5 Notice bands

| Stretch (days away in a row) | Band | Notice needed (calendar days) |
|---|---|---|
| 1 up to `notice_band_1_length` (a half day, and a stretch of 0, count as 1) | Band 1 | `notice_band_1_days` |
| above band 1, up to `notice_band_2_length` | Band 2 | `notice_band_2_days` |
| above `notice_band_2_length` | Band 3 | `notice_band_3_days` |

Notice given = calendar days from the day the request was applied (IST) to its first day. A request applied on Monday for the next Monday gives 7.

### 4.6 Thresholds and the maximum

| Stretch | Outcome (before routing rules in section 5) |
|---|---|
| up to `threshold_1` | The system can approve it by itself, "N day(s) away in a row, up to T1: the system approves it" |
| above `threshold_1` up to `threshold_2` | The TL decides ("N days away in a row is above T1: needs your TL"); an admin if the person has no TL or TL approvals are Off |
| above `threshold_2` | An admin decides ("N days away in a row is above T2: needs an admin"), unless the TL has Permissions rules `approve_reports` and `above_t2` both On, then the TL |
| above `threshold_3` | Nothing different (not used) |
| above `max_length` | Auto-rejected, `too_long` |

### 4.7 When the system rejects (and what the person can do next)

| Code | Reason | Holds a spot on the daily limit? | Holds balance days? |
|---|---|---|---|
| `short_notice` | Not enough notice | Yes | Yes |
| `full` | A daily limit is reached | **No** (until someone approves it) | Yes |
| `too_long` | Longer than the maximum | Yes | Yes |

Event text: "Auto-rejected: <note>. Cancel it or send it to your TL before 11:59 pm IST, or it is cancelled automatically."

What the person can do before 11:59 pm IST (the cancel deadline, the day the request was checked):

| Choice | Effect |
|---|---|
| Cancel | Status "Cancelled". Days released. |
| Send it to the TL ("Sent") | The request goes to the person’s TL if they have one and Permissions rule `approve_reports` is On for TL, otherwise to an admin. It is marked as sent up after a rejection. The TL may then only **reject or forward** it. Only an admin can approve it ("The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it."). |
| Do nothing | At the deadline: status "Auto-cancelled", event "Auto-cancelled: nothing was chosen by 11:59 pm IST. The days are back in the balance." |

A request that cannot be recomputed when the five minutes end (for instance the rules changed so it now fails) is set to "Auto-cancelled" with "Cancelled by the system: <message>". A 403 raised at that moment is re-thrown and can stop the whole sweep (see section 14, point 7). [verify]

### 4.8 The 5-minute window

| Step | What happens |
|---|---|
| Applying | Status "In process" for exactly 5 minutes (fixed, `WINDOW_MINUTES = 5`, not a setting). The person can edit or cancel during this time. |
| After 5 minutes | The sweep checks the request again with the balance, daily counts and rules **as they are then**, in order of `applied_at`. Result: auto-approve, route to a person, or reject. |
| Auto-approve | Status "Auto-approved". Ledger "Leave approved" (minus the leave days). LOP never touches the balance. |
| Route | Status "Pending for approval", `with_level` = tl or admin. |
| Reject | Status "Auto-rejected", see 4.7. |
| Who runs the sweep | The `leave-sweep` cron every minute, and screens that open also sweep what is due. |
| Daily-limit order | Because requests are checked in order of `applied_at`, earlier requests take the spots first. |

### 4.9 Editing and cancelling

| Action | Allowed when | What happens | Refusal text |
|---|---|---|---|
| Edit | Status In process or Pending for approval | Goes back to In process with a new 5-minute window, loses its place in the queue, `with_level` cleared, "sent up" flag reset. | "This request can’t be edited any more." (409) |
| Cancel (by the person) | In process or Auto-rejected at any time; Pending for approval only while its first day is still after today | Status "Cancelled"; held days released. | "This request can’t be cancelled." (409) for other statuses |
| Cancel an approved request | Approved or Auto-approved, **before** its first day (start date after today) | Status "Cancelled". The leave days are given back ("Leave days given back"). The TL is told (the admins if the person has no TL; needs acknowledging). | |
| Cancel approved leave that has started or passed | Not possible | | "Leave that has started or passed needs an admin to approve the cancel. That isn’t available yet." (409) |
| Cancel a waiting request whose date has come | Not possible for the person | | "The leave date has come, so only an admin can decide this request." (409) |
| Past days | Nobody applies for past days for themselves | The TL adds them on behalf (admin approves) | "You can’t apply for past dates. If you were absent, your TL adds it." |

Cancelling cancels the whole request. No day-by-day cancel exists in the code. [verify]

### 4.10 Statuses

| Status | Meaning | Holds balance days | Counts toward daily limit |
|---|---|---|---|
| In process | Inside the 5-minute window | Yes | Yes |
| Pending for approval | Waiting for the TL or an admin | Yes | Yes |
| Auto-rejected | Rejected by the system, person may still send or cancel | Yes | Yes, except code `full` |
| Approved | A person approved it | No (already debited) | Yes |
| Auto-approved | The system approved it | No (already debited) | Yes |
| Taken | An approved request whose end date has passed (set by the sweep) | No | Yes |
| Rejected | A person rejected it | Released | No |
| Cancelled | The person cancelled | Released | No |
| Cancelled (exit) | Cancelled because the last day in the team is earlier than the request’s end | Released | No |
| Auto-cancelled | Deadline passed with no choice, or the system could not re-check it | Released | No |
| Applied | In the database check list but **never set by the code** | n/a | n/a |

`leave_days` lines carry the kind (leave or lop), the state (upcoming, taken, cancelled) and a charge of at most 1 per line. Every change is written as a `leave_events` row (labels: applied, in_process, edited, sent, forwarded, moved_up, moved_down, approved, auto_approved, rejected, auto_rejected, cancelled, auto_cancelled, lop_converted, reminder).

### 4.11 Cancelled for exit

When last days are saved for a person (section 9.1), requests that are In process, Pending, Approved or Auto-approved and end after the last day in the team become "Cancelled (exit)". Only the upcoming days are cancelled, and if approved they are given back. Days already taken stay.

### 4.12 Balance holds

A waiting request holds its leave days. The hold reduces `available` for the same person’s next request. It does not change the ledger. The hold is released when the request ends (rejected, cancelled, auto-cancelled) and replaced by a real debit when it is approved.

---

## 5. Approval routing

### 5.1 How the level is decided (self-made requests)

Evaluate the steps in order. The stricter level wins.

| Step | Rule | Level so far |
|---|---|---|
| 1 | Stretch up to `threshold_1` | none (system) |
| 1 | Stretch above `threshold_1`, up to `threshold_2` | TL, or admin when the person has no TL (or TL approvals are Off) |
| 1 | Stretch above `threshold_2` | admin (TL only if the person has a TL **and** Permissions `approve_reports` and `above_t2` are On for TL) |
| 2 | Routing "Before the leave date" is "Admin only", the person has a TL and TL approvals are On | a TL level becomes admin |
| 3 | The request has any LOP | at least a person: TL if the person has a TL and routing before is not "Admin only", otherwise admin. "Part of it is LOP, which always needs a person to approve" |
| 4a | The leave starts on or after the day of applying, routing "After the leave date" is "Admin only" (default) | admin. "The leave starts today, so only an admin can decide it" |
| 4b | Same, but routing after is "TL, or an admin" and the person has a TL | keeps the level from steps 1 to 3 if there is one; otherwise TL (admin if routing before is "Admin only"). "The leave starts today, so a person has to decide it" |
| 5 | No level | **auto-approve** |

Because of the notice check (4.4), a request with leave days that starts today is auto-rejected first, unless the notice it needs is 0. Step 4 therefore mostly governs all-LOP requests, requests where the notice needed is 0, and requests made on someone’s behalf.

### 5.2 Decision table (default settings)

Defaults here are: routing before = TL, after = admin; Permissions as seeded (TL approve On, TL above threshold 2 Off, TL over limit Off, TL forward On). Notice and daily limits are assumed to pass.

| Starts | Stretch | Any LOP? | Applicant has a TL? | Goes to |
|---|---|---|---|---|
| after the day of applying | up to T1 | No | either | Auto-approved |
| after the day of applying | up to T1 | Yes | Yes | TL |
| after the day of applying | up to T1 | Yes | No | Admin |
| after the day of applying | above T1, up to T2 | either | Yes | TL |
| after the day of applying | above T1, up to T2 | either | No | Admin |
| after the day of applying | above T2 | either | either | Admin |
| after the day of applying | above T1, routing before = "Admin only" | either | Yes | Admin |
| the day of applying (or earlier) | any | either | either | Admin |
| the day of applying, routing after = "TL, or an admin" | up to T2 | either | Yes | TL |
| the day of applying, routing after = "TL, or an admin" | above T2 | either | Yes | Admin |
| any | above `max_length` | | | Auto-rejected (never reaches routing) |

### 5.3 Who can do what with a waiting request (`actionsFor`)

An admin can do anything first; the TL’s power is limited.

| Who | Approve | Reject | Forward | Messages when blocked |
|---|---|---|---|---|
| The applicant | Never | Never | Never | "Nobody can use any of these on their own request." |
| The person who applied on their behalf | Never | Never | Never | Only an admin who is not the applier can decide on-behalf requests |
| Admin | If Permissions allow (see below) | If the start date has come, or `approve_reports` is On for Admin | No | "Your role isn’t allowed to approve leave before the date. The Sr TL or the Manager can change that in Permissions." / "…approve above threshold 2. …" / "…approve over the daily limit. …" |
| The applicant’s current TL, with `approve_reports` On | Only if the request is at the TL level and none of the blocks below apply | Yes | Yes, if `forward` is On | see below |
| A TL with `approve_reports` Off | No | No | Yes (forward only) | "Your role isn’t allowed to approve or reject leave…" |
| Any other TL | No | No | No | not the applicant’s TL |

Blocks on a TL approving:

| Block | Message |
|---|---|
| At the moment of deciding, at least one day or half of the request is at the daily limit (counting only people whose requests were applied earlier), and Permissions `over_limit` is Off for TL | "Limit crossed for this day. Please reach out to your Sr TL." (checked first, before the next two blocks) |
| The request was sent up by the person after a system rejection | "The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it." |
| The request is at the admin level, or it starts today and "After the leave date" is Admin | "This needs an admin. You can forward it or reject it." (without "forward it" when forwarding is Off: "This needs an admin. You can reject it.") |

Over the limit, an admin must confirm: approving without confirmation returns 409 "OVER_LIMIT: …Approving puts the day over the limit."

### 5.4 Moves between levels

| Event | What happens | Event text |
|---|---|---|
| TL forwards | `with_level` becomes admin, admins are notified | "Forwarded to an admin by <name>" |
| Stretch grew above `threshold_2` while the request waits with the TL (checked when the TL approves) | Moved to an admin instead of approved | "Moved to an admin: <name> is now away N days in a row" |
| The applicant’s TL changes | Waiting requests follow the new TL automatically | "Now with <TL>: <name>’s TL changed." |
| The applicant’s role changes to a non-agent | Waiting TL-level requests move to an admin | "Now with an admin: <name> is now <Role>." |
| A Permissions switch changes (rules `approve_reports`, `above_t2`, `over_limit`, `forward`) | Waiting requests whose holder is blocked "by Permissions" move to the other level if that level can act | "Moved to an admin: the TL can no longer decide this under Permissions" / "Moved to the TL: an admin can no longer decide this under Permissions" |
| Person sends an auto-rejected request up | Goes to the TL (or admin), marked "sent" | see 4.7 |

### 5.5 Requests made on someone’s behalf

| Who applies | For whom | Outcome |
|---|---|---|
| Admin (Permissions `behalf_direct`) | Any eligible person, back up to 2 months in the screen | **"Approved directly".** Notice and the daily limit are skipped; the balance is still checked (excess becomes LOP). The maximum length and thresholds are not applied. The person’s last day in the team still caps the end date. Cannot apply for oneself ("You can’t apply on your own behalf here. Use Apply for yourself."). |
| TL (Permissions `behalf_approval`) | Agents in their own team only | If the start date is today or earlier: goes straight to an admin ("Past date, applied on behalf: needs an admin" / "For today: needs an admin"). If there is leave and the notice is short: straight to an admin ("Short notice: needs an admin"). Otherwise the normal 5-minute window and check, but any route or reject result becomes an **admin** route, never back to the TL. |
| Anyone else | | "Only a TL or an admin can apply on someone’s behalf." (403) |

Other messages: "A TL can apply for the agents in their own team." and "You can apply only for people in your own team." (403); for a person whose last day in the team has passed: "<name>’s last day in the team is <date>. Leave can only be added up to then." (400); backdating into a locked payroll month: "That date is in a payroll month that is already locked, so it can’t be added now." (400).

### 5.6 What approving, rejecting and forwarding do

| Action | Needs | Result |
|---|---|---|
| Approve | A reason; status must be "Pending for approval" | Status "Approved"; ledger "Leave approved". The stretch is counted again at this moment. Over the limit needs the confirmation above. |
| Reject | A reason | Status "Rejected"; held days released |
| Forward | A reason; only a TL, only while `forward` is On | `with_level` becomes admin |
| Any of them on a request that already changed | | "This request changed, please refresh." (409) |

Decisions, balance changes and people changes are serialised with advisory lock 727001. Lock order is: advisory lock, then the applicant’s `users` row, then the request row.

---

## 6. Daily limits

### 6.1 What a limit is

A daily limit is the most people of the same role who may be off at once, counted per half day, for the whole CX team. A full day counts in both halves.

| Item | Rule |
|---|---|
| Roles with limits | `agent` and `tl` only. Quality and admins have no limit (the Sr TL, Quality and HR toggles in Controls are disabled "Off for now"). |
| Axes | Role × weekday (Sun=0 to Sat=6) × half (`first`, `second`). 28 cells for agents and 28 for TLs. |
| Allowed value | A whole number 0 to 100: "A daily limit is a whole number from 0 to 100." |
| Who changes | An admin with Permissions rule `controls`, in Controls > Daily limits, with a reason. |
| Public holidays | A holiday uses that weekday’s limit. |

Seeded values (migration 035). Production may differ because admins can change them. [verify]

| Role | Sun | Mon | Tue | Wed | Thu | Fri | Sat |
|---|---|---|---|---|---|---|---|
| Agent, both halves | 3 | 5 | 5 | 5 | 5 | 5 | 3 |
| TL, both halves | 1 | 1 | 1 | 1 | 1 | 1 | 1 |

### 6.2 How the count and the check work

| Rule | Detail |
|---|---|
| Who is counted | **Other** people of the same role, not the applicant. |
| What is counted | Approved, Auto-approved, Taken, In process, Pending for approval and Auto-rejected requests, LOP included. A full-day auto-rejection (`full`) holds no spot until someone approves it. |
| Check | For each chargeable day and each half it touches: if the count of others is already **at or above** the limit, the request is rejected `full`. So with a limit of 5, five other people off makes the sixth request fail. |
| Week-offs | Not checked (nothing is charged). |
| When it is checked | In the 5-minute check, and again at decision time. At decision time only requests applied earlier count. |
| Skipped for | Admin direct approval on behalf (5.5). Quality and admin applicants (no limit). |
| Message | "N person is already off on <Day, D Mon YYYY>, <first/second> half" (or "N people are") with the largest count, then the earliest day, shown. |

### 6.3 Over the limit

When a waiting request is decided, the code asks whether any day or half of it is at the limit (the input is called `fullDay` in `actionsFor`, but it is true whenever any day or half is at the limit, half days included). If so:

| Approver | Rule |
|---|---|
| TL | Cannot approve unless Permissions rule `over_limit` is On for TL (default Off): "Limit crossed for this day. Please reach out to your Sr TL." The TL can still reject or forward. |
| Admin | Cannot approve if `over_limit` is Off for Admin: "Your role isn’t allowed to approve over the daily limit. The Sr TL or the Manager can change that in Permissions." With it On (default), the admin must confirm. Without the confirmation the server answers 409 "OVER_LIMIT: …Approving puts the day over the limit." |

Lowering a limit does not touch leave already applied: "Approved leave stays. New requests are rejected until the count drops below the new limit."

---

## 7. Holidays

Where: Controls > Holidays. Who: an admin with Permissions rule `controls`. A reason is required.

| Field | Rule |
|---|---|
| Date | Between 2026-01-01 and 2035-12-31: "Pick a date." / "Pick a date between 2026 and 2035." |
| Name | Required, up to 120 characters: "A name is required." / "Keep the name under 120 characters." |
| Duplicate date | "<Day, D Mon YYYY> is already a holiday." (409) |
| Delete a missing one | "That holiday isn’t in the list." (404) |

| When | Credit effect |
|---|---|
| Added for a date still to come (today or later) | Nothing yet. The cron credits it at 12:00 am IST the next day (dialog: "+1 each (+0.5 on a half day) added at 12:00 am IST on <next day>"). |
| Added for a date that has already passed | Credited immediately, when you save (dialog: "+1 each (+0.5 on a half day) added when you save, as the date has passed"). |
| Deleted before its credits ran | Nothing to reverse. |
| Deleted after its credits ran | The credits are reversed, even if that takes someone below the negative limit ("Reversed anyway, even if it takes someone below the limit."). Ledger "Holiday deleted, credit reversed", key `holiday-rev:<day>`. |
| Added again after a delete that followed the credit run | The original `holiday:<day>` credit line still exists, and the key is unique, so **nobody is credited again** (inferred from the unique key). [verify] |

The holiday screen columns: Date, Holiday, "Rostered that day", Credit ("Credited <next day>, 12:00 am IST", "Not credited yet", or "Runs <next day>, 12:00 am IST"). Footers: "A holiday uses that weekday’s daily limit" and "On a week-off, it isn’t credited automatically". Dialog lines: "Credits it will add", "Full-day leave or week-off: Nothing", banner "This date is already a holiday.", for delete "Credits it will take back…". Toasts: "Holiday added and logged." and "Holiday deleted and logged."

Logged: `holiday_added` ("Added <day> · <name>. N holiday credits added") and `holiday_deleted` ("Deleted. N holiday credits reversed").

Effects on requests: a holiday on a rostered working day still costs 1 day of leave (4.2) and uses the weekday’s daily limit. It does not shorten a stretch.

---

## 8. Payroll months and locks

| Item | Rule |
|---|---|
| Payroll month | Runs from the **25th to the 24th**, and is **named for the month it ends in**. Any day from the 25th on belongs to next month. Example: 24 Dec 2026 is in "Dec 2026" (25 Nov to 24 Dec); 25 Dec 2026 is in "Jan 2027" (25 Dec to 24 Jan). |
| Credits | Monthly credits follow the **calendar** month (the 1st), not the payroll month. |
| Lock time | 11:59 pm IST on the 24th (`<month>-24T23:59:00+05:30`). From then the month is "Locked". |
| Freeze | A locked month is frozen once, by the 12:00 am IST credit job or on the first look at the screen after the lock. The frozen copy is stored in `payroll_months`. A freeze that happens late captures current data, not data as it stood at the lock. [verify] Serialised with advisory lock 727003. |
| Later changes | Changes affecting a frozen month never change its file. They appear in the **next** month’s file on the sheet "Reversal items". |
| Months shown | The current month and 11 earlier months, not before the first month with any ledger entry or request. |
| Pulls | Every pull is recorded in `payroll_pulls` with a flag "after lock" and logged as `payroll_pulled`. A locked month with no pull after the lock is "Not pulled". |
| Who | An admin with Permissions rule `payroll` (Admin On by default). Super admins (the Manager) are not listed as people in the report. |
| File name | `CX-payroll-<Mon>-<Year>.xlsx` |

What the lock stops:

| Thing | Effect of a locked month |
|---|---|
| Backdated leave on behalf into it | "That date is in a payroll month that is already locked, so it can’t be added now." |
| LOP conversion | LOP in a locked month stays LOP. |
| Adjustments, cash-outs, FnF | Dated by the day entered, so they land in the month of that day, never in a locked one. |

Screen text: sub "Payroll months run from the 25th to the 24th. Each month locks at 11:59 pm IST on the 24th."; open month banner "Open. It locks at 11:59 pm IST on <date>. A pull now shows the month so far. The file to send is the one you pull after the lock."; locked "Locked on <date>. Every item in it is marked “Sent in <Mon> payroll”. Send the file pulled after the lock. You can pull it again any time."; missed "This month was locked on <date> but never pulled… It isn’t merged into a later month. Pull it now as its own file and send it." Tags: Open, Locked, Not pulled. The button is "Get payroll report".

What is on the report (sheet `Payroll <Mon Year>`):

| Column | Meaning |
|---|---|
| Person, Email, Role | Who |
| LOP days | LOP lines in the month on approved or taken requests |
| Leaves taken | Leave days (statuses Approved, Auto-approved, Taken, Cancelled (exit); line not cancelled) dated within the month and no later than today |
| Extra days | Extra-day marks not reversed (full = 1, half = 0.5) |
| Holiday credits | Holiday credits and reversals, by the date of the holiday |
| Cash-outs | Cash-out entries of the month |
| Paid in FnF | FnF entries of the month |
| Balance adjustments | Adjustments of the month |
| Team last day, Org last day | Shown only in the month of the exit |
| Paid, not rostered (days) | Days between the last day in the team and the last day in the org, in the exit month |
| Days worked | Rostered working days from the later of month start and joining date to the earlier of the month end (or today) and the last day in the team, minus leave and LOP; blank if no roster type is known |

People with any recorded item are included even if their login has stopped or they have not joined. Other sheets: "Reversal items" (columns Earlier month, Person, Item, Was, Now, Change) for the seven numeric items (LOP days, Leaves taken, Extra days, Holiday credits, Cash-outs, Paid in FnF, Balance adjustments) where the rebuilt number differs from the frozen one by 0.01 or more and was not carried before; and "About this file". The screen shows a shorter table (Person, Role, LOP days, Leaves taken, Extra days, Holiday credits, Cash-outs, Balance adjustments, Exits, Days worked) with the note "Days worked = rostered working days minus leave and LOP." and "Days between the two last days show separately as paid, not rostered".

---

## 9. People

Who: an admin with Permissions rule `people_manage` (add, login, last days) or `role_change` (role and reporting line). Nobody edits their own record ("Nobody can edit their own record." 403). Super admins and PCG-only people are not found ("Person not found." 404). Where: People management (`/leave/people`).

### 9.1 Last day in the team and last day in the org

| Item | Rule |
|---|---|
| Last day in the team | The last day the person is on the roster and can take leave. |
| Last day in the org | The last paid day. Same as the team day, or later. |
| Between the two | Paid, not rostered. No new leave ("Your last days are entered, so you can’t apply for new leave."). |
| Validation | "Pick the last day in the team." / "Pick the last day in the org." / "A last day can’t be in the past." (team day) / "The last day in the org must be the same as the last day in the team, or later." / "That last day is too far away." (org day more than 2 years ahead) |
| Saving | Cancels requests that run past the team day (4.11). |
| Auto-exit | The daily job (12:00 am IST, and whenever the People list opens) stops the login of anyone whose last day in the team is **before today**: status `disabled`, agent status `inactive`, log `person_exited`, and admins are told "<name>’s login has stopped: their last day in the team was <date>. They now show under Paid in FnF." |

Monthly credits keep running until the login actually stops. [verify]

### 9.2 Adding a person

| Field | Rule and message |
|---|---|
| Name | "Enter the full name." / "That name is too long." (over 100) / "Someone named X already exists. Add a middle name or initial so the two can be told apart." (409) |
| Work email | "Enter a work email that ends in @wintwealth.com." / "<name> already has an active record with this email." (409) / when the login is stopped: "…login is stopped. Turn their login on from the list instead." |
| Role | "Pick a role." |
| Joining date | "Pick the joining date." Not before the 1st of this month ("The joining date can’t be before the 1st of this month."), not more than 90 days ahead ("The joining date can’t be more than 90 days away."). |
| Roster pattern | "Pick a roster pattern." (not for admins) |
| TL | Agents need an active TL: "Pick the TL this person reports to." |
| Yearly count | Must be set in Controls first (409, message in 2.2). |
| Admins | Get no TL, pattern or credits. |
| First credit | At once if joined today or earlier, otherwise on the joining date by the daily job (3.3). |
| Level | L1, L2 or L3 label for agents (default L1). Not used by any rule. |

### 9.3 Rehire

A person who has left (login `disabled`) and is added again with the same email:

| Rule | Detail |
|---|---|
| Old balance positive | 409 "<name> still has N day(s) in their old balance. Record it as Paid in FnF first, then add them again." |
| Old balance negative | Cleared with an Adjustment (key `rehire:<joinedOn>`). |
| Record | The **same** user record is reused (history kept, status `invited`, password cleared). The balance does not carry over. The message in `setLogin` says "A rehire gets a new record." but the code reuses the old one. |

### 9.4 Role change dates

| Item | Rule |
|---|---|
| Fields | New role, promotion date, reason. |
| Messages | "Pick the new role." / "Pick the promotion date." / "That date is too far away." (after today + 365 days) / "That date is too far in the past." (before 2020-01-01) / 409 "<name> has left or their login is stopped, so their role can’t be changed." / 409 "<name> is already <Role>." / 409 "N person reports / N people report to <name>. Change their TL first." / 409 "There is no scheduled role change to cancel." |
| Date today or past | Applied at once. It is a record only: nothing is recalculated. |
| Future date | Scheduled. One pending change per person, can be edited or cancelled. It is applied by the daily job (12:00 am IST), and also whenever the People list is opened once its date has come. A TL who still has reports waits. |
| Waiting requests | When someone becomes a non-agent, waiting TL-level requests move to an admin (5.4). |
| Logged | `role_changed`, `role_change_scheduled`, `role_change_edited`, `role_change_cancelled`. |

### 9.5 TL changes

Two ways exist and they differ. [verify] which one is meant to stay.

| | People management | Roster, reporting line |
|---|---|---|
| Who | Admin with `role_change` | Admin with `role_change` |
| Applies | Today | Today |
| Needs | Only agents; "Pick a TL." / "Only agents report to a TL." / 409 "<name> already reports to <TL>." | Both people active: 404 "Both people must be active on the CX roster."; "A reason is required." / "Nobody changes their own team lead." / "Only agents report to a team lead." / "Pick a team lead." / "Nobody can be their own team lead." |
| Waiting requests | Follow the new TL with an event ("Now with <TL>: <name>’s TL changed.") | No event or notice is created |
| Logged | `roster_team_lead_changed` | `roster_team_lead_changed` |

### 9.6 Login stop and start

| Action | Effect |
|---|---|
| Stop login | Status `disabled`. Logged `login_stopped`. |
| Turn login on | `active` if a password exists, otherwise `invited`. Logged `login_on`. |
| Resend invite | Logged `invite_resent`. |
| Someone who has left | 409 "<name> left on <date>. To bring them back, add them as a new person. A rehire gets a new record." |
| Password reset | Not in the app. "Reset passwords: Not in the app. The developer does it." |

---

## 10. Roster

### 10.1 Types and rotation

| Type | Name shown | Week-offs (weekday numbers) |
|---|---|---|
| Type 1 | Saturday and Sunday off | Sat 6, Sun 0 |
| Type 2 | Thursday and Friday off | Thu 4, Fri 5 |
| Type 3 | Tuesday and Wednesday off | Tue 2, Wed 3 |
| Type 4 | Monday and Sunday off | Mon 1, Sun 0 |

(Migration 036 retired the original patterns of migration 035.)

| Rule | Detail |
|---|---|
| Rotation | Everyone moves to the next type every **Monday**: 1 to 2 to 3 to 4 and back to 1. Weeks run Monday to Sunday. |
| Anchor | A person’s assignment is an anchor: "on type N in the week of <effective_from>". The latest anchor that is not cancelled and starts on or before the date wins. |
| No anchor | No roster type is known, so no leave is charged for those days and no credit is given. |
| Fixed types | The schema allows types that do not rotate, none are used. A type number above the cycle is fixed. |
| Roster start | 2026-11-01. The calendar shows 12 months ahead (365 days); views Day, Week, Month. |
| Roster screen lists | Active, non-PCG agents and TLs, plus anyone with an assignment. |

### 10.2 Scheduling a type change

| Message | When |
|---|---|
| "A reason is required." / "Keep the reason under 500 characters." | Reason |
| "The change must start tomorrow or later. Past days never change." | Start date |
| "A change can be scheduled up to 12 months ahead." | Too far ahead |
| "The rotation moves on Mondays, so a change must start on a Monday." | Not a Monday |
| "That’s already the type they’ll be on that week. Pick a different one." | Same type |
| "This person already has a scheduled change. Edit or cancel it first." | A change is waiting |
| "Unknown roster type." / "This change has already started or was cancelled." / "Reload the page and try again." | Other checks |
| 409 "This change was edited by someone else. Reload and try again." / 409 "Leave changed since you previewed, review again." / 409 "A change already exists for that date." / "Preview the change first." | Conflicts |

A change recalculates leave that is already booked: give-backs are applied before deductions; a deduction beyond balance plus the negative limit becomes LOP; live requests get a ledger line "Pattern change recalculation"; waiting requests only move held days. Daily-limit warnings on the preview never block the change. Logged: `roster_pattern_scheduled`, `roster_pattern_edited`, `roster_pattern_cancelled`.

### 10.3 Channel skills

Channels: Chats, Calls, Emails, ORM. "Skills are for information only. They aren’t used in any leave decision." Saving replaces the person’s list (invalid input: "Invalid request."). Logged `roster_channels_set`.

### 10.4 Extra-day marks

An extra day is a week-off that the person worked.

| Rule | Detail |
|---|---|
| Effect | Full day +1, half day +0.5, as one ledger line "Extra day worked", at once, **no approval**. A positive balance triggers LOP conversion. |
| Messages | "A reason is required." / "Only today or past week-offs can be marked." / "The roster starts on 1 Nov 2026, so earlier days can’t be marked." / "That day is not a week-off for this person." / "This person already has an extra day on that date." (also 409) |
| Earlier month | Note "Worked on <day>, added in <Month Year>". Payroll shows it under the month of the work date. |
| Logged | `roster_extra_marked` |

### 10.5 Who can edit what

| Action | Admin | TL | Needs |
|---|---|---|---|
| Set roster type, channel skills | Anyone | Only people who report to them now, never themselves | Skill `roster:manage:access` and Permissions rule `roster_set` |
| Mark extra days | Anyone | Same | Skill and Permissions rule `extra_days` |
| Change reporting line | Yes | No | Admin with `role_change` |
| See balances on the roster | Everyone | Own team | Own balance for anyone |

Refusals: "Forbidden. You can only change people who report to you." (403) and "That person isn’t on the CX roster." (404). Agents have no roster access by default (migration 037).

---

## 11. Permissions

Screen: Permissions (`/leave/permissions`). Sub line: "Who can do what, per role. Only the Sr TL and the Manager can change these. Every change is logged." Foot: "Nobody can use any of these on their own request." and "The Manager’s leave rules don’t apply". It needs the `permissions` rule (always On for Admin, so nobody can lock themselves out).

### 11.1 Summary

There are 21 rules and 4 roles, so 84 cells: **25 are switchable**, **1 follows Controls**, and **58 are fixed**. Only changes from the defaults are stored in `hrms_permissions`. A fixed cell never follows a stored value. If the table is missing (migration 052 not applied) the defaults apply.

Legend: **On/Off (switch)** can be turned on or off; **On/Off (fixed)** cannot be changed (the screen shows the reason on hover, default "This role doesn’t have this in the portal"); **Follows Controls** is set in Controls > Approval routing.

### 11.2 The 21 rules

| # | Key | Rule (as shown) | Agent | TL | Quality | Admin |
|---|---|---|---|---|---|---|
| 1 | `own` | Apply for own leave, and see own leaves, balance statement and roster | On (switch) | On (switch) | On (switch) | Off (fixed): "Admins have no leave of their own in the portal" |
| 2 | `approve_reports` | Approve or reject their reports’ leave and LOP, before the date | Off (fixed) | On (switch) | Off (fixed) | On (switch) |
| 3 | `above_t2` | Approve above {t2} | Off (fixed) | Off (switch) | Off (fixed) | On (switch) |
| 4 | `above_t3` | Approve above {t3} | Off (fixed) | Off (fixed) | Off (fixed) | On (fixed) |
| 5 | `from_date` | Decide anything from the leave date onwards | Off (fixed) | Follows Controls (On only when "After the leave date" is "TL, or an admin"; default Off) | Off (fixed) | On (fixed): "Admins always decide from the leave date onwards" |
| 6 | `over_limit` | Approve over the daily limit | Off (fixed) | Off (switch) | Off (fixed) | On (switch) |
| 7 | `forward` | Forward a request upwards (TL to an admin) | Off (fixed) | On (switch) | Off (fixed) | Off (fixed): "Only a TL forwards: nobody is above an admin" |
| 8 | `behalf_approval` | Apply on someone’s behalf, needing approval (Own team only) | Off (fixed) | On (switch) | Off (fixed) | Off (fixed): "Admins apply on behalf with direct approval (next row)" |
| 9 | `behalf_direct` | Apply on someone’s behalf, approved directly, except above {t3} | Off (fixed) | Off (fixed): "A TL’s requests for others are approved by an admin" | Off (fixed) | On (switch) |
| 10 | `extra_days` | Approve extra days, or mark a week-off as extra day worked (TL: own team) | Off (fixed) | On (switch) | Off (fixed) | On (switch) |
| 11 | `roster_set` | Set roster pattern and skills (TL: own team) | Off (fixed) | On (switch) | Off (fixed) | On (switch) |
| 12 | `see_team` | See their team’s leaves, balances and roster | Off (fixed) | On (switch) | Off (fixed) | On (fixed): "Admins see everyone (next row)" |
| 13 | `see_everyone` | See everyone’s leaves, balances and roster | Off (fixed) | Off (fixed): "A TL sees their own team only (row above)" | Off (fixed) | On (switch) |
| 14 | `adjust` | Make balance adjustments (Never for themselves) | Off (fixed) | Off (fixed) | Off (fixed) | On (switch): "Only admins change balances" |
| 15 | `cash_out` | Make cash-out entries (Never for themselves. Includes Paid in FnF) | Off (fixed) | Off (fixed) | Off (fixed) | On (switch) |
| 16 | `payroll` | Get the payroll report | Off (fixed) | Off (fixed) | Off (fixed) | On (switch): "Only admins get the payroll report" |
| 17 | `role_change` | Change someone’s role or reporting line | Off (fixed) | Off (fixed) | Off (fixed) | On (switch) |
| 18 | `people_manage` | Add people, create logins, deactivate, enter last days (Never for themselves) | Off (fixed) | Off (fixed) | Off (fixed) | On (switch) |
| 19 | `credit_alerts` | Get credit-failure alerts and press Retry | Off (fixed) | Off (fixed) | Off (fixed) | On (switch) |
| 20 | `controls` | Change Controls | Off (fixed) | Off (fixed) | Off (fixed) | On (switch) |
| 21 | `permissions` | Change permissions | Off (fixed) | Off (fixed): "Only admins change permissions" | Off (fixed) | On (fixed): "Always on, so nobody can lock themselves out" |

Notes on the titles: {t2} and {t3} are replaced by the Threshold 2 and Threshold 3 numbers. Rule 4 carries the note "In the portal an admin decides above threshold 2 already. Saved in Controls; it starts to apply when the Sr TL and the Manager are separate roles". Rule 5, TL cell: "Set in Controls › Approval routing".

Of the 25 switchable cells, 23 default On and 2 default Off (TL on rules 3 and 6).

### 11.3 Where each rule is enforced

| Rule | Enforced by |
|---|---|
| `own` | Leave menu and own-leave actions (the roster part of the title is not enforced on the Roster screen) |
| `approve_reports`, `above_t2`, `over_limit`, `forward` | The decision engine (`RulePerms`): sections 4 to 6 |
| `behalf_approval`, `behalf_direct` | The on-behalf actor check (5.5) |
| `extra_days`, `roster_set`, `role_change` (reporting line) | Roster routes (`requireRule`) |
| `see_team`, `see_everyone` | Team, team calendar and statement views |
| `adjust`, `cash_out` | Adjustments and cash-outs routes |
| `payroll` | Payroll report |
| `role_change`, `people_manage` | People management routes |
| `credit_alerts` | Credit status Retry and the alert notifications |
| `controls` | Controls save and holidays add and delete |
| `permissions` | Permissions screen and changes |
| `above_t3`, and the "{t3}" part of `behalf_direct` | **Not read by any code** |

### 11.4 Changing a switch

| Rule | Detail |
|---|---|
| Who | Admin with `permissions`. |
| Input | Rule, role, new value, the value the screen showed (`from`), and a reason. |
| Reason | Required (same helper as the other screens, 500 characters). [verify] |
| Fixed cell | 400 "<Role> can’t be changed for this permission: <why>." |
| Already that value | 409 "This is already On. Refresh to see the latest." (or Off) |
| Stale screen | 409 "This changed since you opened the page. Refresh to see the latest." |
| "Keep at least one" guards | Rules 2 (`approve_reports`) and 3 (`above_t2`): at least one of TL and Admin must stay On. Otherwise 400 "At least one of TL and Admin must keep this, or no one could decide these requests." |
| Logged | `permission_changed`: what ("<rule title> · <Role>"), old, new, reason, rule, role. |
| Message when a role is blocked | "Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions." |

What happens to waiting requests when a switch changes:

| Rule changed | Effect |
|---|---|
| `approve_reports`, `above_t2`, `over_limit`, `forward` | Waiting requests whose current holder can no longer act **because of Permissions** (not because of the date or a daily limit) are moved to the other level, if that level can act. Events "Moved to an admin: the TL can no longer decide this under Permissions" or "Moved to the TL: an admin can no longer decide this under Permissions". The screen says how many were moved. |
| Everything else | Waiting requests are not touched. The new value applies the next time someone acts. |

The "keep at least one" guard has a gap: it does not cover applicants who have no TL (a TL’s or Quality’s own leave, or on-behalf requests). With `above_t2` Off for Admin and On for TL, a long leave by a TL would be routed to an admin who cannot approve it, and `rerouteWaiting` cannot move it because there is no TL level for that person. [verify] Rule 6 (`over_limit`) has no guard at all.

---

## 12. Where to change what, and what is logged

### 12.1 Screen to setting

| Screen | What you change there | Who (Permissions rule) |
|---|---|---|
| Controls > Leave | Yearly leave count, Negative balance limit | `controls` |
| Controls > Notice, thresholds, limits | Notice bands 1 to 3, Thresholds 1 to 3, Maximum length, Reminder days | `controls` |
| Controls > Approval routing | Agent before and after the leave date | `controls` |
| Controls > Daily limits | Agent and TL limits per weekday and half | `controls` |
| Controls > Holidays | Add and delete public holidays | `controls` |
| Controls > Change log | Read only (last 300 entries) | any admin |
| Permissions | The 25 switchable cells | `permissions` |
| People management | Add person, role, TL, last days, login, level | `people_manage`, `role_change` |
| Roster | Roster type, channel skills, extra-day marks, reporting line | `roster_set`, `extra_days`, `role_change` |
| Adjustments and cash-outs | Adjustment, Cash-out, Paid in FnF | `adjust`, `cash_out` |
| Payroll report | Pull a month | `payroll` |
| Credit status | Retry credits | `credit_alerts` |
| Apply, My requests | Apply, edit, cancel own requests | `own` |
| Approvals | Approve, reject, forward | `approve_reports` and the rules in section 5 |
| Apply on behalf | Apply for someone else | `behalf_approval`, `behalf_direct` |
| Audit log | Read only | any admin |
| (nowhere) | The 5-minute window, the quarter-day size, the 25th to 24th payroll month and the 11:59 pm lock, the four rotation types | Code only |

### 12.2 What is logged

`hrms_audit` holds one row per change (who, when, action, person, detail with old and new values and reason). Other records: `leave_events` (timeline of each request), `leave_ledger` (every balance change), `credit_runs` (credit job runs), `payroll_pulls`, `payroll_months` (frozen files), `notifications`.

| Action in `hrms_audit` | Written when |
|---|---|
| `control_changed` | A Controls value changed (one row per value, with reason) |
| `holiday_added`, `holiday_deleted` | Holiday list changed |
| `permission_changed` | A Permissions cell changed |
| `adjustment`, `cash_out`, `fnf_payout` | Balance entries |
| `credit_retry` | Retry pressed |
| `payroll_pulled` | A payroll file was pulled |
| `person_added`, `person_exited` | Person added, or login stopped automatically after the last day |
| `role_changed`, `role_change_scheduled`, `role_change_edited`, `role_change_cancelled` | Role changes |
| `last_days_set` | Last days saved |
| `login_stopped`, `login_on`, `invite_resent` | Login actions |
| `roster_pattern_scheduled`, `roster_pattern_edited`, `roster_pattern_cancelled` | Roster type changes |
| `roster_extra_marked` | Extra day |
| `roster_channels_set` | Channel skills |
| `roster_team_lead_changed` | TL changed (from People or from Roster) |

The Controls "Change log" reads only `control_changed`, `holiday_added` and `holiday_deleted`. Labels there: routing values "TL, or an admin" and "Admin only"; "Approval routing · Agent, before the date"; "Agent daily limit · Mon, first half".

### 12.3 Scheduled jobs (`vercel.json`, UTC to IST)

All need `Authorization: Bearer $CRON_SECRET`. [verify] that the secret and the schedules are configured in production.

| Job | UTC | IST | Does |
|---|---|---|---|
| `leave-sweep` | every minute | every minute | Finishes requests whose 5 minutes ended, cancels expired Auto-rejected requests, marks past approved requests Taken |
| `leave-credits?step=credit` | 18:30 | 12:00 am | Monthly credit (on the 1st), joiner credits, holiday credits, then applies due last days (auto-exit), role changes and the payroll freeze |
| `leave-credits?step=convert` | 18:35 | 12:05 am | LOP conversion |
| `leave-credits?step=check` | 03:30 | 9:00 am | The credit check and alerts |

---

## 13. Worked examples

All numbers, names and dates here are examples. The example rules are those in section 2.1: yearly 33 (monthly 2.75), negative limit -2, band 1 up to 2 days needs 3 days notice, band 2 up to 5 days needs 7, band 3 needs 14, threshold 1 = 3, threshold 2 = 6, maximum length 15. Routing is the default (before = TL, after = admin). Permissions are the defaults. Daily limits are assumed not to be reached unless said so. Each result was worked out from the rules in this document.

Weekdays: 17 Dec 2026 is a Thursday; 25 Dec 2026 is a Friday; 1 Jan 2027 is a Friday.

### Example 1: a long leave over a weekend, a holiday and a half day

Asha (example) is an agent with a TL. Her roster: Type 1 in the week of Mon 2 Nov 2026, rotating from there. So the week of Mon 21 Dec is Type 4 (Monday and Sunday off), the week of Mon 28 Dec is Type 1 (Saturday and Sunday off) and the week of Mon 4 Jan is Type 2 (Thursday and Friday off). Fri 1 Jan 2027 is a public holiday (example). Balance 10 (example), nothing held.

She asks for Mon 28 Dec 2026 to Mon 4 Jan 2027: a full first day, and the last day first half only.

| Date | Weekday | Type that week | Charge | Why |
|---|---|---|---|---|
| Mon 28 Dec | Mon | 1 | 1 | Working day |
| Tue 29 Dec | Tue | 1 | 1 | Working day |
| Wed 30 Dec | Wed | 1 | 1 | Working day |
| Thu 31 Dec | Thu | 1 | 1 | Working day |
| Fri 1 Jan | Fri | 1 | 1 | A rostered holiday is a working day |
| Sat 2 Jan | Sat | 1 | 0 | Week-off |
| Sun 3 Jan | Sun | 1 | 0 | Week-off |
| Mon 4 Jan | Mon | 2 | 0.5 | First half only |
| **Total** | | | **5.5 leave, 0 LOP** | Balance 10 covers it |

Stretch: the full days are 28 Dec to 1 Jan. Week-offs touching them add Sat 2 Jan and Sun 3 Jan. Going backwards, Sun 27 Dec is a week-off (that week is Type 4, Monday and Sunday off) so it joins, but Sat 26 Dec is a working day and stops it. The half day on 4 Jan breaks the stretch. Stretch = 27 Dec to 3 Jan = **8 days away in a row**.

Notice and thresholds: 8 is above band 2 (5), so band 3: **14 days notice**. 8 is not above the maximum (15). 8 is above threshold 2 (6), so the level is **admin** (the TL cannot decide above threshold 2 by default). Reason shown: "8 days away in a row is above 6: needs an admin".

| Applied on | Notice given | Result |
|---|---|---|
| Mon 7 Dec 2026 | 21 days (needs 14) | In process for 5 minutes, then **Pending for approval with an admin**. 5.5 days are held. The balance changes only when approved (ledger "Leave approved", -5.5, balance 4.5). |
| Thu 17 Dec 2026 | 11 days (needs 14) | After 5 minutes: **Auto-rejected, `short_notice`**: "Being away 8 days in a row needs 14 days notice and you gave 11". She may cancel or send it to her TL before 11:59 pm IST on 17 Dec. The TL could then only reject or forward it. Only an admin can approve. If she does nothing it becomes Auto-cancelled. |

Payroll month: every day from 28 Dec to 4 Jan is on or after the 25th of December, so all of them belong to the **Jan 2027** payroll month (25 Dec 2026 to 24 Jan 2027, locking on Sun 24 Jan 2027 at 11:59 pm IST). A payroll report pulled on 30 Dec shows only the days up to that day (3 days from 28 to 30 Dec) under "Leaves taken", if the request is approved.

### Example 2: a Friday to Monday, where two paid days become four days away

Ben (example) is an agent with a TL. He is on Type 1 (Saturday and Sunday off) in the week of Mon 11 Jan 2027 and Type 2 (Thursday and Friday off) in the week of Mon 18 Jan. He asks for Fri 15 Jan to Mon 18 Jan 2027, full days.

| Date | Charge |
|---|---|
| Fri 15 Jan | 1 |
| Sat 16 Jan | 0 (week-off) |
| Sun 17 Jan | 0 (week-off) |
| Mon 18 Jan | 1 |
| **Charged** | **2 days** |

Stretch = Fri to Mon = **4 days away in a row** (Thursday 14 Jan and Tuesday 19 Jan are working days, so they stop it). Band 2 applies (4 is above 2, up to 5): **7 days notice**. 4 is above threshold 1 (3) and not above threshold 2 (6): the level is **TL** ("4 days away in a row is above 3: needs your TL").

| Applied on | Notice given | Result |
|---|---|---|
| Fri 8 Jan 2027 | 7 (needs 7) | Passes. Goes to the TL as Pending for approval. |
| Sat 9 Jan 2027 | 6 (needs 7) | Auto-rejected: "Being away 4 days in a row needs 7 days notice and you gave 6" |
| Fri 8 Jan, with routing before the date set to "Admin only" | 7 | Goes to an admin instead of the TL |
| Fri 8 Jan, with Permissions `approve_reports` Off for TL | 7 | Goes to an admin |

Compare: if Ben asked only for Fri 15 Jan (one day), the stretch would be Fri, Sat, Sun = 3, which is not above threshold 1, so it would be **Auto-approved** after the 5 minutes (needing 7 days notice, as 3 falls in band 2). Payroll month: all of these days are in "Jan 2027" (25 Dec to 24 Jan).

### Example 3: running low on balance, LOP and conversion

Cara (example) is an agent with a TL on Type 1 in the week of Mon 11 Jan 2027. Her balance is 0.75 and she has no waiting requests. She applies on Thu 17 Dec 2026 for Tue 12 Jan to Thu 14 Jan 2027 (all working days; Monday 11 and Friday 15 are working days too, so the stretch is exactly 3).

| Step | Result |
|---|---|
| Available | 0.75 (nothing held) |
| Room | round down to a quarter of (0.75 - (-2)) = 2.75 |
| Tue 12 Jan | 1 leave |
| Wed 13 Jan | 1 leave (room left 0.75) |
| Thu 14 Jan | 0.75 leave and **0.25 LOP** |
| Screen | "Out of 3 days, 0.25 days will be LOP since you don’t have enough leave" |
| Notice | Stretch 3 is in band 2: 7 days needed; 26 given. Passes. |
| Routing | 3 is not above threshold 1, but the request has LOP, which always needs a person: **TL** ("Part of it is LOP, which always needs a person to approve") |
| If approved | Ledger "Leave approved" -2.75. Balance becomes -2.00 (at the limit). The 0.25 LOP never touches the balance. |

If the request is still waiting with the TL on 1 Jan 2027, the monthly credit of +2.75 arrives at 12:00 am IST and conversion runs at 12:05 am IST. Balance 3.5, held 2.75, so room = 3.5 - 2.75 - (-2) = 2.75, which is enough: the 0.25 LOP on 14 Jan turns into leave (14 Jan is in the Jan 2027 payroll month, not locked). Since the request was with the TL only because of the LOP, it goes back to In process and is checked again. With no LOP and a stretch of 3 (not above threshold 1) it is then **Auto-approved**. If it had already been approved, the 0.25 is debited with the entry "LOP converted to leave".

### Example 4: leave for today, and a full day

Part A, leave for today. Today is Thu 17 Dec 2026. Ben (example, balance 5) applies for today only. Assume today and the days next to it are working days, so the stretch is 1.

| Case | Result |
|---|---|
| Normal | Stretch 1, band 1 needs 3 days notice, given 0. After 5 minutes: **Auto-rejected, `short_notice`**: "This leave needs 3 days notice and you gave 0". |
| Balance already at the limit (-2), so the whole day is LOP | The notice check is skipped (no leave days). It is not above threshold 1, but it has LOP and it starts today, and "After the leave date" is "Admin only": **admin**, "The leave starts today, so only an admin can decide it". With "After the leave date" set to "TL, or an admin" it would go to the TL. |
| His TL adds it for him on behalf | Goes straight to an admin: "For today: needs an admin". |
| An admin adds it for him | "Approved directly". Notice and the daily limit are skipped. |

Part B, the daily limit. The Agent limit for Monday is 5 (the seeded value; check the live value in Controls). Five other agents already have leave on Mon 11 Jan 2027 (approved or waiting). Ben applies on Thu 17 Dec for Mon 11 Jan, a full day. Notice is fine (25 days).

| Step | Result |
|---|---|
| Count | 5 others in both halves, which is at the limit (5) |
| Result | **Auto-rejected, `full`**: "5 people are already off on Mon, 11 Jan 2027, first half". It holds no spot. |
| Ben can | Cancel, or send it to his TL, before 11:59 pm IST on 17 Dec. |
| TL (after Ben sends it up) | Can only reject or forward. The block shown is "Limit crossed for this day. Please reach out to your Sr TL." because the limit check comes before the "sent to you" check. (A request sent up after a short-notice or too-long rejection shows "The system rejected this and it was sent to you. Only an admin can approve it. You can reject it or forward it.") |
| Admin | Can approve only with Permissions `over_limit` On for Admin (default On) and by confirming. Without the confirmation: "OVER_LIMIT: …Approving puts the day over the limit." |
| If four others were off | The count 4 is below 5, so Ben passes, and he becomes the fifth. |

### Example 5: payroll months, locks, a joiner and a holiday credit

Example dates around the 24th and 25th of December 2026. Fri 25 Dec 2026 is a public holiday (example). The monthly credit amount is 2.75 (example).

| Date and time (IST) | What happens | Payroll month |
|---|---|---|
| Wed 23 Dec 2026 | An admin enters a +1 adjustment (dated 23 Dec). A TL adds a past leave day (Mon 21 Dec) for an agent on their behalf (it goes to an admin: "Past date, applied on behalf: needs an admin"). Both are accepted because the month is still open. | Dec 2026 (25 Nov to 24 Dec) |
| Thu 24 Dec, 11:59 pm | **Dec 2026 locks.** Leave on 24 Dec is in Dec 2026. | Dec 2026 |
| Fri 25 Dec, 12:00 am | The credit job freezes Dec 2026 and its file. Leave on 25 Dec is in Jan 2027. The holiday has not been credited yet. | Jan 2027 (25 Dec to 24 Jan) |
| Sat 26 Dec, 12:00 am | Holiday credit for 25 Dec: +1 to each eligible person who is on a working day and not on leave (+0.5 with a half day of leave, 0 on full-day leave or a week-off). It shows in the Jan 2027 file under "Holiday credits", by the holiday date. | Jan 2027 |
| Tue 29 Dec | The TL tries to add leave for Mon 21 Dec on behalf: refused, "That date is in a payroll month that is already locked, so it can’t be added now." An admin entering +0.5 as an adjustment is accepted but lands in Jan 2027 (the day entered). | Jan 2027 |
| Wed 30 Dec | A holiday on Wed 23 Dec (example) is deleted after its credits ran. The credits are reversed. The frozen Dec 2026 file is not changed. The Jan 2027 file gets a row in "Reversal items": Earlier month Dec 2026, Item Holiday credits, Was 1, Now 0, Change -1 (per person). | Jan 2027 |

Joiners in December 2026 (monthly 2.75, example):

| Joins on | left days | raw | Credit |
|---|---|---|---|
| Tue 1 Dec 2026 | 31 | full monthly | 2.75 (key `monthly:2026-12`) |
| Wed 16 Dec 2026 | 31 - 16 + 1 = 16 | 2.75 × 16 ÷ 31 = 1.419 | **2** (rounded up to a whole day) |
| Thu 31 Dec 2026 | 1 | 2.75 × 1 ÷ 31 = 0.089 | **1** |

The January monthly credit (calendar month) is paid at 12:00 am IST on Fri 1 Jan 2027, even though its leave days belong to the payroll month that started on 25 Dec.

---

## 14. Open points, surprises and inconsistencies found in the code

| # | Finding | Where |
|---|---|---|
| 1 | `reminder_days` is stored and validated but nothing reads it; there is no reminder or move-up job although the help text promises both. `threshold_3` is stored and shown in Permissions titles but the engine never reads it. The title of rule 9 says "except above {t3}" but admin on-behalf approval ignores maximum length and all thresholds. | 2.3, 5.5, 11.3 |
| 2 | Only `negative_limit` (-2) is seeded. All other leave settings have no default, and apply stays closed until the eight required keys are set. `yearly_leave_count`, `threshold_3` and `reminder_days` are not in that gate, so credits and adding people fail separately. | 2.1, 2.2 |
| 3 | The Sr TL is treated as a TL in the permission and menu code, and as an admin in the Controls, Permissions and "not allowed" texts. | 1.2 |
| 4 | The "keep at least one" guard does not cover applicants without a TL, so some requests could get stuck; `over_limit` has no guard at all. | 11.4 |
| 5 | Re-adding a deleted holiday whose credits already ran credits nobody again (unique credit key). | 7 |
| 6 | The monthly top-up after a yearly-count change can take a balance below the negative limit; people with only a part-month credit are not topped up. Holiday deletion can also go below the limit (stated in the screen). | 2.5, 3.2 |
| 7 | A 403 raised while the sweep re-checks a request (for instance the applicant became an admin inside the five minutes) is re-thrown and can stop the sweep. [verify] Rare. | 4.7 |
| 8 | A late payroll freeze (job missed and screen not opened) captures current data instead of data at the lock. The lock is 11:59 pm and the freeze runs at 12:00 am. [verify] | 8 |
| 9 | The cash-out note "Normally in December" is not enforced. The holiday credit subtracts LOP charge as well as leave charge. Credits are not recalculated when leave is added later for a past day. | 3.4, 3.8 |
| 10 | The text "A rehire gets a new record" is wrong (the old record is reused). The two TL-change paths differ (events, notifications, status checks) but share one log action. The status "Applied" exists in the database check but is never set. The Roster agent access is off by default, and the "own" rule title mentions roster but the Roster screen does not use that rule. There is no check of band 2 length against the thresholds or the maximum. | 9.3, 9.5, 4.10, 11.3, 2.4 |
