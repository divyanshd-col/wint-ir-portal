# HRMS overview: Roster and Leave inside the IR portal

> Retrospective, programme-level PRD for the Wint IR Portal HRMS. Everything described here is built and shipped (4 Nov to 17 Dec 2026). It describes what the code does today. Where the reason for a decision is not written down anywhere, it says "Inferred from the design — confirm".
> This is the entry point for the HRMS PRD set. The document map is in Section 7.

---

## 1. Problem Statement

### Summary

The Wint CX team (IR agents, quality analysts, team leads, and the admins who run HR and the team) needed one place to see who works when, to apply for and approve leave, to keep every person's leave balance, and to hand payroll a clean monthly file. HRMS does that as two areas, Roster (`/roster`) and Leave (`/leave`), inside the existing IR portal. It uses the portal's users, roles, skills and sign-in, so there is no second system, second login or second list of people to keep in step.

### Problem:

**What is the problem?**

- Rosters, leave requests, approvals and balances were handled outside the system the team already works in. A rota in one place and leave in another means nobody can tell, when someone applies, whether the team can spare them.
- Leave rules (notice, how many days off at once, how many people can be off on a day, what a TL may approve, what turns into unpaid leave) were applied by hand, differently by different people, with no record of why a request was decided the way it was.
- Balances, monthly credits, holiday credits, cash-outs and LOP (loss of pay) are money-adjacent. Mistakes have to be traceable, and payroll needs a number it can trust for a closed month.
- People joined, moved TL, changed role and left, and each change affected leave, approvals and payroll.

**Why are we picking this?**

- Inferred from the design — confirm. What the code shows: HRMS is built into the portal's app and database and uses the portal's own `users` table, roles, skills (`leave:*`, `roster:*`), sign-in, invites and mailer. It is limited to the CX domain (`isCxDomain`; PCG-mode users are redirected away). The same people already use the portal every day, and the roster started as an area of the portal's Quality work (4 Nov 2026) before it became its own area. Building in the portal means no new login, no sync of people, one deployment, one database and one place for cron jobs.
- Roster and leave belong together: leave days come off the roster, holidays show on the roster, daily limits are counted by roster role, and a roster type decides which days are working days.

**Why are we prioritizing this now?**

- Inferred from the design — confirm. The design prototype ("Roster and Leave in the HRMS prototype design", 26 Nov 2026) fixed the screens, and the build followed in four steps (Section 4). The Roster start date is 1 Nov 2026 (`ROSTER_START`), so go-live is tied to the start of the November roster. People management, Payroll report and Permissions were shipped last (17 Dec 2026), a week before the first payroll month under the new system locks (24 Dec 2026).

---

## 2. Objective

**Goal:** the whole CX team runs rosters, leave, approvals, balances, credits, people changes and the monthly payroll hand-off inside the IR portal. Every decision follows rules an admin can see and change, every change is logged with a reason, and every balance and payroll number can be traced to an entry that cannot be altered later.

**In scope (what this set of PRDs covers)**

- Roster: weekly patterns, scheduled changes, extra-day marks, work channels (Chats, Calls, Emails, ORM), daily limits, reporting lines.
- Leave: apply, edit, cancel, the 5-minute "In process" window, decisions (automatic and by a TL or admin), forwarding, LOP, balances, Statement.
- Team views: Team calendar and Team and people.
- Apply on behalf, Approvals, Notifications (in the portal).
- Credits: monthly, holiday, LOP conversion, joiner credits, the 9 am check and Credit status.
- Controls (leave rules, thresholds, routing, holidays), Adjustments and cash-outs, Audit log.
- People management, Payroll report, Permissions.

**Non-goals**

- Not a full HRIS. No hiring, onboarding documents, appraisals, salary, payslips, tax or attendance clocking.
- Not a payroll system. It reports leave-related quantities to payroll (see [PRD-12](./PRD-12-payroll-report.md)).
- Reset passwords are not in the app. The developer does it. The People screen and the Permissions grid both say so.
- Sr TL and Manager are not separate roles yet. A Sr TL is a TL. The Manager and HR are both Admin.
- A Manager home (an admin's own Home) is not built. An admin who opens `/leave` goes to Approvals. Admins have no leave of their own in the portal.
- Not for the PCG domain. PCG-mode users are redirected away, and PCG users are not listed as people.
- Not for Slack delivery. Notifications are in the portal (bell and Notifications page). The Notifications page text mentions Slack, but no Slack delivery code exists (see Open questions).
- Not a profile page. The prototype's Profile (with "Slack linked") is not built.
- Not a mobile app or a separate product. It is two areas of the portal with their own top bar and menu.

---

## 3. Success Metrics

All numbers below are **Proposed — confirm with team**. Nothing has been measured yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| Primary: median time from "Pending for approval" to a decision | Not measured yet | Under 1 working day (Proposed — confirm with team) | From `leave_requests.with_since` and `decided_at`, or the `leave_events` timeline |
| Guardrail: requests "Auto-cancelled" because the applicant did not choose before 11:59 pm IST | Not measured yet | Under 5% of Auto-rejected requests (Proposed — confirm with team) | A high number means the Auto-rejected screen and banner are not clear enough |
| Guardrail: credit runs that failed and stayed failed after the 9:00 am IST check and retry | Not measured yet. Admins are alerted (Credit status) | 0 (Proposed — confirm with team) | `credit_runs`, `notifications.kind = 'credit_alert'` |
| Guardrail: locked payroll months not pulled after the lock | Not measured yet. The screen shows "Not pulled" | 0 (Proposed — confirm with team) | See [PRD-12](./PRD-12-payroll-report.md) |
| Coverage: active CX people with a roster pattern and a TL | Not measured yet | 100% (Proposed — confirm with team) | A person without a roster type cannot apply for leave |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]`. Prototype source: `shell.jsx`, `data.jsx`, `page-*.jsx` (see the list at the end of this section).

### 4.1 Roles

The portal has four roles. The prototype has six. The build maps them like this:

| Prototype role | Portal role | What it means today |
|---|---|---|
| Agent | `agent` (label "IR Agent") | Applies for own leave, sees own balance and statement, sees the roster |
| Quality | `quality` (label "QA Analyst") | Same as an agent for leave and roster |
| TL | `tl` (label "Team Lead") | Own leave, plus decides and forwards leave for their team, applies on behalf, sets the roster for their team |
| Sr TL | `tl` | Counts as a TL for now |
| Manager | `admin` (label "Admin") | An admin |
| HR | `admin` | An admin. No difference between HR and Manager in the portal |

An unknown role falls back to `agent` in the menu. Admins have no leave of their own in the portal. What each role may do inside HRMS is the Permissions grid ([PRD-13](./PRD-13-permissions.md)).

### 4.2 Getting in

- Leave and Roster are two areas of the portal (`/leave` and `/roster`) that share one HRMS shell: a black top bar (brand "HRMS" which goes back to the portal, the notification bell, a profile menu with **Back to portal** and **Sign out**) and a left menu in three groups: **Me**, **Team**, **Admin**.
- A person needs the right skill (Settings › Skills): `leave:use:access` (apply, own requests, own statement), `leave:approve:access` (TL screens), `roster:view:access` (view the roster) and `roster:manage:access` (change the roster). In the menu admins always pass; on the API the admin role still needs one of the two leave skills, which it holds by default. By default admins have both leave skills and TLs have `leave:approve:access`; agents, quality analysts (and a TL’s own `leave:use:access`) are off until an admin switches them on in Settings › Skills (migration 039, commit `875aa62`). Skills are re-read on every session read (cached up to 30 seconds), so a switch works without signing in again. They follow the role the person signed in with, which is fixed for up to 8 hours (the session length); the role used for permission decisions is re-read from the database on every call.
- CX only: the PCG domain is excluded.
- A stopped login cannot sign in ("Your account has been disabled. Please contact an admin.") and every HRMS API call re-checks that the person is active.

### 4.3 Screen map per role

Source: `components/hrms/nav.ts` (`SCREENS`). "Yes" = the full screen for that person. A dash means it is not in that role's menu. The menu also follows Permissions: a screen disappears when none of the rules it needs is On for that role.

| Group | Screen | Path | Agent | Quality | TL | Admin | Skill needed (non-admin) | PRD |
|---|---|---|---|---|---|---|---|---|
| Me | Home | `/leave` | Yes | Yes | Yes | – (Manager home not built; `/leave` goes to Approvals) | `leave:use:access` or `leave:approve:access` | [PRD-02](./PRD-02-leave-requests.md) |
| Me | My requests | `/leave/requests` | Yes | Yes | Yes | – | `leave:use:access` | PRD-02 |
| Me | Notifications | `/leave/notifications` | Yes | Yes | Yes | Yes | either leave skill | [PRD-05](./PRD-05-notifications.md) |
| Me | Statement | `/leave/statement` | Yes | Yes | Yes | – | `leave:use:access` | PRD-02, [PRD-06](./PRD-06-team-views.md) |
| Team | Approvals | `/leave/approvals` | – | – | Yes | Yes | `leave:approve:access` | [PRD-03](./PRD-03-approvals-routing.md) |
| Team | Apply on behalf | `/leave/apply-on-behalf` | – | – | Own team | Everyone | `leave:approve:access` | [PRD-04](./PRD-04-apply-on-behalf.md) |
| Team | Team calendar | `/leave/team-calendar` | – | – | Own team | Everyone | `leave:approve:access` | PRD-06 |
| Team | Team and people | `/leave/team` | – | – | Own team | Everyone | `leave:approve:access` | PRD-06 |
| Team | Roster | `/roster` | View | View | Own team | Everyone | `roster:view:access` | [PRD-01](./PRD-01-roster.md) |
| Admin | People management | `/leave/people` | – | – | – | Yes | none | [PRD-11](./PRD-11-people-management.md) |
| Admin | Adjustments and cash-outs | `/leave/adjustments` | – | – | – | Yes | none | [PRD-09](./PRD-09-adjustments-cashouts.md) |
| Admin | Payroll report | `/leave/payroll` | – | – | – | Yes | none | [PRD-12](./PRD-12-payroll-report.md) |
| Admin | Credit status | `/leave/credit-status` | – | – | – | Yes | none | [PRD-07](./PRD-07-leave-credits.md) |
| Admin | Audit log | `/leave/audit-log` | – | – | – | Yes | none | [PRD-10](./PRD-10-audit-log.md) |
| Admin | Controls | `/leave/controls` | – | – | – | Yes | none | [PRD-08](./PRD-08-controls.md) |
| Admin | Permissions | `/leave/permissions` | – | – | – | Yes | none | [PRD-13](./PRD-13-permissions.md) |

Notes on the map:

- A default admin menu is: Notifications; Approvals, Apply on behalf (Everyone), Team calendar (Everyone), Team and people (Everyone), Roster (Everyone); People management, Adjustments and cash-outs, Payroll report, Credit status, Audit log, Controls, Permissions.
- A default agent with the leave skill sees Home, My requests, Notifications, Statement (and Roster if given `roster:view:access`).
- The Approvals item shows a count badge (waiting requests), refreshed every 60 seconds and whenever something changes.
- A TL sees Approvals only while at least one of the deciding rules is On for TL; admins always see it.

### 4.4 The leave lifecycle in one page

1. A person applies (full or half days, from and to, reason). The system works out how many days are leave and how many are LOP from the balance and the negative limit (default minus 2 days).
2. For 5 minutes the request is **In process**. The person can edit or cancel it freely. The Home screen shows a countdown.
3. When the window ends the system decides, by the rules in Controls (notice bands, threshold 1, threshold 2, maximum length, the daily limit per role, approval routing):
   - up to threshold 1 and inside the rules: **Auto-approved**;
   - otherwise **Pending for approval**, held by the TL or an admin as routing and Permissions say;
   - not allowed (not enough notice, the day is already full for their role, or longer than the maximum length): **Auto-rejected**. The person must cancel it or send it to their TL before 11:59 pm IST, or it is **Auto-cancelled** and the days come back.
4. A TL or admin approves, rejects (with a reason), or forwards a TL's request to an admin. **Approved** leave becomes **Taken** after the days pass. A person can cancel before it starts (cancelling leave that has already started needs an admin and is not available yet). If a person leaves, requests after their last day become **Cancelled (exit)**.
5. Everything is a line in the ledger: monthly credit, holiday credit, leave taken, LOP converted to leave, adjustment, cash-out, paid in FnF.

The 11 statuses are: Applied, In process, Pending for approval, Approved, Auto-approved, Rejected, Auto-rejected, Auto-cancelled, Cancelled, Cancelled (exit), Taken.

### 4.5 Words used everywhere

| Term | Meaning |
|---|---|
| Quarter days | All amounts are in steps of 0.25 of a day and shown that way |
| LOP | Loss of pay: days that cannot be covered by balance. Converted to leave, earliest first, when balance is credited, unless the payroll month has locked |
| Payroll month | 25th to 24th, named after the month it ends in. Locks at 11:59 pm IST on the 24th |
| Ledger | Append-only list of every balance change |
| IST | Every date and time in HRMS is Indian Standard Time |
| Held | Days reserved by a waiting request (In process, Pending for approval, Auto-rejected) |

### 4.6 Common states

Every screen follows the same pattern: a loading state, an error state with a retry ("Couldn’t load …"), an empty state that says what will appear and when, and a toast after each action. Dialogs that change data ask for a **Reason** (required, at most 500 characters, "The button stays off until it's filled.") and have a **Go back** button.

### 4.7 Prototype files (source of intent)

`shell.jsx` (shell, menu), `data.jsx` (roles, PAGES, PERMS), `data-admin.jsx` (admin data), `page-people.jsx`, `page-ops.jsx` (Payroll, Adjustments and others), `page-controls.jsx` (Controls, Permissions). Prototype location: `/tmp/claude-0/-home-user-wint-ir-portal/fcb35e82-85bd-5553-8f2e-6ebc3af3ab52/scratchpad/proto/project/` (a working copy; the shared link is `[Figma/prototype link — TBD]`).

---

## 5. Tech Requirements

### Platform behaviours that every PRD in the set relies on

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Stack | System | Next.js (App Router), Postgres (Neon) through `lib/cx/db` (`query`, `withTransaction`), next-auth JWT sessions | HRMS adds no new service |
| Layouts | System | `app/leave/layout.tsx` and `app/roster/layout.tsx` wrap `HrmsLayout`, which reads live skills and permissions and passes them to `HrmsShell` | The portal top bar steps aside on `/leave` and `/roster` (`isHrmsPath`) |
| Gate | Everyone | Middleware leaves `/leave` and `/roster` to the layouts. PCG-mode users are redirected away. Roster and leave are CX-only | |
| Skills | Non-admin | Menu and routes need the skill for the screen (Section 4.3). Admins always pass | Fallback skills stay closed for agents and QA |
| Roles | System | Four roles. `asPortalRole` falls back to `agent` | `permOf` returns false for any role outside the four |
| Permissions | Everyone | The 21-rule grid decides what each role may do, in engines, API routes and the menu | See [PRD-13](./PRD-13-permissions.md) |
| Self actions | Everyone | Nobody decides their own request. A request applied on someone’s behalf can only be decided by an admin other than the one who applied. Nobody edits their own People record, or adjusts or cashes out their own balance | Enforced on the server (`actionsFor`, People and Adjustments rules) |
| Time | System | All dates and times are IST (`lib/ist.ts`: `toIstDate`, `addDays`, `endOfDayIST`) | Cron runs in UTC and is written to match IST |
| Amounts | System | Quarter-day arithmetic everywhere (`quarter`, `fmtQ`) | No floating drift in balances |
| Ledger | System | `leave_ledger` is append-only: a database trigger (`leave_ledger_append_only`) refuses UPDATE and DELETE. Balance is the sum of amounts | Corrections are new lines. A unique `(user_id, credit_key)` makes credits idempotent (a credit cannot be given twice) |
| Audit | System | Three records: `leave_events` (timeline of each request; empty actor means the system), `hrms_audit` (everything else: roster, Controls, permissions, people, adjustments, credits, payroll) and `identity_audit` (portal-wide account events) | The Audit log screen unions the first two ([PRD-10](./PRD-10-audit-log.md)) |
| Reasons | Admin, TL | Admin changes (Controls, Permissions, People, adjustments and cash-outs) need a reason of at most 500 characters (`cleanReason`). Rejections also carry a reason | |
| Stale screens | Admin | Controls saves send the value the screen was loaded with (`base`); Permissions changes send `from`. A mismatch is 409 "…Refresh to see the latest." | Nothing is saved on a mismatch |
| Concurrency | System | Postgres advisory locks: 727001 decisions, balances, people and credits; 727002 Controls saves; 727003 payroll freeze; 727004 permission changes. Lock order: advisory, then the applicant's `users` row, then the request row | Prevents two decisions or two credits at once |
| Errors | System | `HttpError(status, message)` thrown inside a transaction rolls everything back. `withLeaveErrors` turns it into JSON | Missing tables: 503 "Leave tables are missing. Run migrations 038 and 039 on this database." |
| Leave rules not set | Everyone | If any leave rule in Controls is missing or not a number, apply stays closed: "Leave rules aren’t set up yet. Ask an admin. You can apply once they are." | No hidden defaults except the negative limit (minus 2) |
| No roster type | Agent | Cannot apply: "You have no roster type yet. Ask your TL." | |
| The 5-minute window | System | A request stays In process for 5 minutes (`WINDOW_MINUTES`). The sweep decides it afterwards, in order of application | |
| Sweep | System | `/api/cron/leave-sweep` every minute: decide requests past the window, auto-cancel Auto-rejected requests past 11:59 pm IST, mark past Approved leave as Taken | |
| Credits | System | `/api/cron/leave-credits?step=credit` at 12:00 am IST (18:30 UTC): exits and due role changes, payroll freeze, holiday credit, monthly credit (1st), joiner credit, LOP conversion planning. `step=convert` at 12:05 am IST (18:35 UTC). `step=check` at 9:00 am IST (03:30 UTC) with retry | `credit_runs` records each step. Failures alert admins (Credit status) |
| Cron security | System | All cron routes need `Authorization: Bearer $CRON_SECRET` | |
| Notifications | System | In-portal only (`notifications` table, bell and Notifications page). Some need an "Okay" (`needs_ack`). Credit alerts have Retry | No Slack code exists |
| Email | System | Only for login invites (`lib/mailer.ts`). If email is not set up on a server, the person stays Invited and the admin is told | |
| Menu | Everyone | `hrmsMenu(role, skills, perms)` builds the menu: group, scope label ("Own team", "Everyone", "View") and rule-based hiding | Unit-tested |
| Payroll | System | Payroll months lock at 11:59 pm IST on the 24th and are frozen once | See [PRD-12](./PRD-12-payroll-report.md) |

### Security and compliance weight

- **Personal data (PII).** Names, work emails, roles, TLs, joining and last dates, leave reasons and balances are stored and shown to admins, TLs (own team) and the person. Leave reasons may contain health or family details. Confirm retention and who may read reasons.
- **Payroll data.** The payroll file and the ledger feed pay. The ledger is append-only, a locked month is frozen, and every pull is logged.
- **Access control.** Four layers: sign-in and active status, skills, role, and the Permissions grid. The grid itself is changeable by every admin.
- **Audit.** Every change is attributable (who, when, what, from, to, why). Logs are readable only by admins and cannot be edited from the app.
- **Cron endpoints.** Powerful (credit money-like balances, stop logins). Protected by a shared secret only.
- **Secrets and mail.** Invite tokens are single-use and last 15 days.

### Dependencies

- Migrations: 035 (roster, `hrms_audit`), 036 and 037 (roster changes), 038 (leave requests, days, ledger, holidays, settings), 039 (window, levels, events, notifications, skills), 049 (credit keys, runs, credit alerts), 052 (people, payroll, permissions). The repository also has 050 and 051, outside this document's scope.
- Vercel cron (`vercel.json`), `CRON_SECRET`, Postgres on Neon, mailer settings, the `xlsx` package.

### Rollout (what shipped and when)

| Phase | Dates (2026) | What shipped | Key commits |
|---|---|---|---|
| 1. Roster | 4 to 18 Nov | Roster Phase A: dated weekly patterns, scheduled changes, extra-day marks, work channels; Day/Week/Month views; CX-only; start 1 Nov 2026; rotating 4-type roster (everyone moves to the next type every Monday) plus a fixed type, later dropped; QA and admins with a roster type included | `e6b50eb`, `f1120f9`, `9b4921a`, `11f52f0`, `92909a8`, `fbc383a`, `55f02c4` |
| 2. Leave engine | 19 to 27 Nov | Release 1: leave, LOP and holidays on the roster, balances, recalculation. Release 2 (core): apply, 5-minute window, decisions, Approvals, bell. Gating by skills; deadlock fix; live skills; the sweep every minute; fallback skills closed for agents and QA | `b6961bc`, `7df889b`, `893ce6f`, `c4732f0`, `38c3dd6`, `573ccf7`, `40572ea`, `ef74ff5`, `875aa62` |
| 3. HRMS design | 26 to 27 Nov, 3 Dec | Roster and Leave rebuilt in the HRMS prototype design with the screens added on top; pages included in the main branch; roster and leave hidden from the portal home pages and admin top bar; Space Grotesk self-hosted | `459e876`, `040f161`, `30e7385`, `5f37dfa`, `0450057` |
| 4. Credits and admin core | 8 to 9 Dec | Credit engine (monthly, holiday, LOP conversion, 9 am check); Controls; Team calendar and Team and people; Apply on behalf; Adjustments and cash-outs (adjustment, cash-out, Paid in FnF as ledger lines); Audit log and the full Notifications page; fixes from testing the eight screens; merge into main on 9 Dec | `95ce0fc`, `edb7025`, `1354ca9`, `686aed2`, `af017e2`, `d8a1083`, `072123c`, `1fa68b8` |
| 5. People, payroll, permissions | 17 Dec | People management; Payroll report; Permissions screen with the 21 rules enforced; admin migration renumbered to 052 | `cead704`, `8478b5d`, `722b128` |

Rollout rule: database changes are migrations applied by scripts (for example `scripts/apply-052-hrms-admin.mjs`); a missing migration shows a clear 503 and leaves the portal's other areas working.

---

## 6. Analytics

### FE

No front-end analytics are wired in any HRMS screen today. Everything below is **Proposed**. Naming: `screen_name.action`, one `screen_name` per menu item (`home`, `my_requests`, `notifications`, `statement`, `approvals`, `apply_on_behalf`, `team_calendar`, `team`, `roster`, `people`, `adjustments`, `payroll`, `credit_status`, `audit_log`, `controls`, `permissions`).

| Event | Status |
|---|---|
| `{screen_name}.view` on every screen | Proposed |
| `home.apply_submit`, `my_requests.cancel`, `my_requests.edit` | Proposed |
| `approvals.approve`, `approvals.reject`, `approvals.forward` | Proposed |
| `shell.back_to_portal`, `shell.sign_out`, `shell.bell_open` | Proposed |
| `{screen_name}.load_error_retry` | Proposed |

Each area PRD lists its own proposed events.

### BE

What the code logs today:

| Where | What |
|---|---|
| `leave_events` | Per request: applied, in_process, edited, sent, forwarded, moved_up, moved_down, approved, auto_approved, rejected, auto_rejected, cancelled, auto_cancelled, lop_converted (the label "Reminder sent" exists but nothing creates it) |
| `hrms_audit` | roster_pattern_scheduled / edited / cancelled, roster_extra_marked, roster_channels_set, roster_team_lead_changed, control_changed, holiday_added, holiday_deleted, permission_changed, adjustment, cash_out, fnf_payout, credit_retry, person_added, role_changed, role_change_scheduled / edited / cancelled, last_days_set, login_stopped, login_on, invite_resent, person_exited, payroll_pulled |
| `identity_audit` | invite, role_change, status_change, resend_invite, signup_completed (portal-wide) |
| `leave_ledger` | Every balance change, with entry type, reason, actor and payroll month |
| `credit_runs`, `notifications` (`credit_alert`) | Credit run results and alerts |
| `notifications` | Messages to applicants, TLs and admins; some need "Okay" |

Proposed, not built: volumes per day (requests, decisions, credits), time-to-decision, share of auto-decided requests, credit-run duration and failures.

---

## 7. Other Documents

### Document map (PRD set)

| Doc | Area | Screens | Status |
|---|---|---|---|
| [PRD-00 HRMS overview](./PRD-00-hrms-overview.md) | Programme | All | This document |
| [PRD-01 Roster](./PRD-01-roster.md) | Roster | Roster | Written (sibling PRD) |
| [PRD-02 Leave requests](./PRD-02-leave-requests.md) | Leave | Home, My requests, Statement | Written (sibling PRD) |
| [PRD-03 Approvals and routing](./PRD-03-approvals-routing.md) | Leave | Approvals | Written (sibling PRD) |
| [PRD-04 Apply on behalf](./PRD-04-apply-on-behalf.md) | Leave | Apply on behalf | Written (sibling PRD) |
| [PRD-05 Notifications](./PRD-05-notifications.md) | Leave | Notifications, bell | Written (sibling PRD) |
| [PRD-06 Team views](./PRD-06-team-views.md) | Leave | Team calendar, Team and people | Written (sibling PRD) |
| [PRD-07 Leave credits](./PRD-07-leave-credits.md) | Leave | Credit status, credit engine | Written (sibling PRD) |
| [PRD-08 Controls](./PRD-08-controls.md) | Admin | Controls | Written |
| [PRD-09 Adjustments and cash-outs](./PRD-09-adjustments-cashouts.md) | Admin | Adjustments and cash-outs | Written |
| [PRD-10 Audit log](./PRD-10-audit-log.md) | Admin | Audit log | Written |
| [PRD-11 People management](./PRD-11-people-management.md) | Admin | People management | Written |
| [PRD-12 Payroll report](./PRD-12-payroll-report.md) | Admin | Payroll report | Written |
| [PRD-13 Permissions](./PRD-13-permissions.md) | Admin | Permissions | Written |

### API docs:

- [API overview and conventions](../api/README.md)
- [Leave requests](../api/leave-requests.md): `me`, `requests`, `preview`, `calendar`, `statement`
- [Approvals and apply on behalf](../api/leave-approvals.md) (listed in the API README; not present at the last check)
- [Notifications](../api/notifications.md) (listed in the API README; not present at the last check)
- [Admin and team endpoints](../api/leave-admin.md): `team`, `team-calendar`, `controls`, `adjustments`, `payroll`, `people`, `permissions`, `credit-status`, `audit-log`, `cron`
- [Roster](../api/roster.md)

### TRD:

| TRD | Covers |
|---|---|
| [TRD-00-platform](../trd/TRD-00-platform.md) | Stack, shell, gating, cron, locks, errors, migrations |
| [TRD-01-roster](../trd/TRD-01-roster.md) | Roster |
| [TRD-02-leave-requests](../trd/TRD-02-leave-requests.md) | Leave requests and rules |
| [TRD-03-approvals-behalf](../trd/TRD-03-approvals-behalf.md) | Approvals, routing and apply on behalf |
| [TRD-04-notifications-audit](../trd/TRD-04-notifications-audit.md) | Notifications and the audit log |
| [TRD-05-credits](../trd/TRD-05-credits.md) | Credit engine |
| [TRD-06-controls](../trd/TRD-06-controls.md) | Controls |
| [TRD-07-payroll-adjustments](../trd/TRD-07-payroll-adjustments.md) | Payroll report, adjustments and cash-outs |
| [TRD-08-people](../trd/TRD-08-people.md) | People management |
| [TRD-09-permissions](../trd/TRD-09-permissions.md) | Permissions |
| [TRD-10-team-views](../trd/TRD-10-team-views.md) | Team calendar and Team and people |

### Project tracker:

`[link — TBD]`


---

## 8. Test Cases

Shipped automated tests: `scripts/hrms.test.ts` (menus, `activeKey`, `isHrmsPath`, payroll month helpers), `scripts/leave-rules.test.ts`, `scripts/leave-credits.test.ts`, `scripts/leave-people.test.ts`, `scripts/leave-payroll.test.ts`, `scripts/leave-permissions.test.ts`, `scripts/roster.test.ts`, `scripts/leave.test.ts`. Run all with `npx tsx --test` (the `test` script in `package.json`). Screen, database and cron behaviour have no automated end-to-end tests.

### Menus and access (shipped)

- [ ] An agent with the leave skill sees Home, My requests, Notifications, Statement.
- [ ] An admin sees Notifications; Approvals, Apply on behalf (Everyone), Team calendar (Everyone), Team and people (Everyone), Roster (Everyone); People management, Adjustments and cash-outs, Payroll report, Credit status, Audit log, Controls, Permissions. There is no Home.
- [ ] An unknown role is treated as an agent.
- [ ] `activeKey` picks the longest matching address; `/leave` is only Home.
- [ ] `isHrmsPath` is true for `/leave`, `/leave/...`, `/roster`, `/roster/...` only.
- [ ] With default permissions the menu equals the menu without permissions; switching a rule off hides the screens that need it (see [PRD-13](./PRD-13-permissions.md)).

### Platform behaviour

- [ ] A person without the leave skill cannot open `/leave` or call its APIs.
- [ ] A PCG-mode user is redirected away from `/leave` and `/roster`.
- [ ] A stopped person cannot sign in, and a session already open gets refused on the next API call.
- [ ] The five-minute window: a request applied now is In process; edit and cancel are free; after 5 minutes the sweep decides it.
- [ ] Auto-rejected request with no choice by 11:59 pm IST becomes Auto-cancelled; days return to the balance.
- [ ] The ledger refuses UPDATE and DELETE (trigger).
- [ ] The same credit key posted twice gives one ledger line.
- [ ] Edge: leave rules missing in Controls: apply is closed with "Leave rules aren’t set up yet…".
- [ ] Edge: agent with no roster type cannot apply.
- [ ] Edge: payroll month boundary (24th at 11:59 pm IST vs the 25th): see [PRD-12](./PRD-12-payroll-report.md).
- [ ] Failure: a database error mid-transaction (for example a decision) rolls back; no half-applied change, no audit line.
- [ ] Failure: a cron route called without the bearer secret is refused.
- [ ] Failure: migrations missing: leave APIs answer 503 with the migration message, and the rest of the portal works.
- [ ] Rollback: a failed credit run shows a credit alert, can be retried from Credit status and is not double-posted.

---

## Open questions / [TBD]

Differences between the prototype (design) and the build, found while writing the four PRDs:

1. **Six roles vs four.** Prototype has Agent, TL, Sr TL, Manager, HR, Quality. Build has agent, tl, quality, admin. Anything that needs Sr TL vs Manager (Approve above threshold 3, "TL to Sr TL, Sr TL to Manager" forwarding) is not enforced. When are they split?
2. **Access narrowing lost.** The prototype limits Payroll report to HR, Change permissions to Sr TL and Manager, and cash-outs to Sr TL and Manager. In the build every admin gets all of these. Permissions text still says "Only the Sr TL and the Manager can change these".
3. **Rehire wording.** Prototype and one server message say "a rehire gets a new record"; the build reuses the old record (same user id). See [PRD-11](./PRD-11-people-management.md).
4. **First password.** Prototype: "the developer sets the first password". Build: an invite email; the person sets their own.
5. **Payroll differences.** Combined versus separate "Extra days" and "Holiday credits"; statement tag computed from the entry date while the file counts by leave day, holiday date and `payroll_month`; a pull is recorded before the file is built. See [PRD-12](./PRD-12-payroll-report.md).
6. **Slack.** The Notifications page says messages also come "on Slack from the HRMS bot", but no Slack delivery exists in HRMS. The prototype's Profile page (Slack linked) is not built.
7. **Reminders.** `reminder_days` exists in Controls, and the audit log has a "Reminder sent" label, but nothing reads the setting or creates reminders.
8. **Manager home.** Not built. Admin `/leave` goes to Approvals.
9. **Login "access ended" state.** Prototype shows "Your access has ended…". The build shows the generic "Your account has been disabled. Please contact an admin."
10. **Controls and Audit log gating.** Any admin can view Controls and the Audit log; the `controls` rule only gates saving. Confirm.
11. **Retention.** Leave reasons, audit lines, payroll pulls and the frozen payroll copies are kept indefinitely. Confirm a retention policy.
12. **Cron secret.** Single shared secret for all cron routes. Confirm rotation process.
13. **Not run here.** The "Current" column of every metric is "Not measured yet". Choose owners and add dashboards if wanted.
14. **Git was used read-only.** The history table in Section 5 comes from `git log` on this repository (read-only).
15. **Design file and tracker links.** `[Figma/prototype link — TBD]`, `[link — TBD]`.
