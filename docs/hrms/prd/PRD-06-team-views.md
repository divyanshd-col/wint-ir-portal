# Team views: Team calendar and Team and people

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the original reason for a decision is not written down in the code or the design prototype, it is marked **Inferred from the design — confirm**.
>
> Code: `components/hrms/leave/TeamCalendarScreen.tsx`, `components/hrms/leave/TeamScreen.tsx`, `lib/leave-team.ts`, `app/api/leave/team-calendar/route.ts`, `app/api/leave/team/route.ts`, `app/api/leave/team/[userId]/route.ts`. Prototype: `page-calendar.jsx`, `page-team.jsx`, `data-team.jsx`, `work/screens.txt` (pages 6 and 7), `work/rules.txt`.

---

## 1. Problem Statement

### Summary

Team views give team leads (TLs) and admins two read-only screens over the CX team's leave. **Team calendar** shows, for every day and every half of the day, how many agents and TLs are off against the daily limit, and who they are. **Team and people** lists each person with their available and pending leave days, roster type, skills and next leave, and opens a person page with their requests and a two-week roster strip. A TL sees their own team; an admin sees everyone. Counts on the calendar are always for the whole CX team.

### Problem

**What is the problem?**

Whoever approves leave has to decide with context: how many people are already off that day (per half), who they are, whether the day is full, and whether the person asking has balance. Without a team-wide view, a TL deciding a request sees only that request. A TL also needs to look at their own people (balance, pending days, next leave, week-off type) without opening every statement one by one. Admins need the same across all teams.

**Why are we picking this?**

The design brief lists the Team calendar under "What's missing" and calls it "The most useful page for approvers, and not in your list" (`work/screens.txt`, Part 2, item 6). The leave rules say "Approvers see who else is off on those dates before they decide" and that agents are counted "across the whole CX team, not per TL team" (`work/rules.txt`). The Team page (item 7) gives TLs one list of their people with balance, pending days, pattern, skills, TL and next leave, and a way into each person's statement, requests and roster. Both screens read the same numbers the leave engine uses (`offCounts`, `limitFor`), so what a TL sees is what the engine will enforce.

**Why are we prioritizing this now?**

Inferred from the design — confirm: Approvals, Apply on behalf and the Roster were built first and give approvers the decision buttons, but not the picture around the decision. With the roster starting on 1 Nov 2026 and daily limits in force, approvers need the calendar and team list to explain why a request is "over the limit" and who to ask to move.

---

## 2. Objective

A TL can see, in one place and without asking anyone, who in their team is off on any day and what each person's leave position is. An admin can see the same for everyone. Both always see the true whole-team count against the daily limit, without TLs being shown the names of people outside their team.

### Non-goals

- Editing anything from these screens. They launch other flows only: Mark extra day (Roster), Apply on behalf, Open statement.
- Agents and Quality. They have no access to either screen.
- Names of people from other teams. A TL sees only a count ("and N from other teams").
- Download or export of the calendar or list. The design brief says no download in this version.
- Approving, rejecting or forwarding. That is Approvals (PRD-03).
- Separate Sr TL, Manager and HR views. The portal has four roles; the prototype's Sr TL, Manager and HR are all `admin` here (see Open questions).
- Phone-first layouts. The brief asks for phone-first only on Home, My requests, Notifications and Approvals.
- Roster editing and pattern changes. That is the Roster (PRD-01).

---

## 3. Success Metrics

All targets below are **Proposed — confirm with team**. No page analytics exist for the HRMS (portal usage today counts logins only, from `identity_audit`), so every current value is "Not measured yet".

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** share of active TLs and admins who open Team calendar or Team and people at least once a week | Not measured yet | 80% of active TLs and admins (Proposed — confirm with team) | Needs the FE events in section 6 (`team_calendar.view`, `team_list.view`). Weekly, not daily: leave decisions are bursty. |
| Guardrail: responses to a TL that contain a name of someone outside their team | Not measured yet; by design 0 | 0 (Proposed — confirm with team) | `offs` is filtered by `inScope`; others only go into `hidden` counts. A contract test on `teamCalendar` would prove it (see section 8). Note the API does return all TL names in `teams` (see Open questions). |
| Guardrail: team-calendar API p95 latency for a 31-day month | Not measured yet | Under 2 seconds (Proposed — confirm with team) | The month call runs two `offCounts` queries, a leave-lines query and loads all roster assignments. Needs BE timing. |
| Guardrail: mismatches between the day count on the calendar and the count the apply or decide engine uses | Not measured yet; by design 0 | 0 (Proposed — confirm with team) | Both call `offCounts` and `limitFor`. A shared test fixture should keep it so. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-calendar.jsx`, `page-team.jsx`).

### Entry points

- Menu group "Team": **Team calendar** (`/leave/team-calendar`) and **Team and people** (`/leave/team`). Shown to TLs with the label suffix "(Own team)" and to admins with "(Everyone)". Hidden for agents and Quality.
- Each item only shows while the Permissions rule is on for that role: `see_team` for TL, `see_everyone` for admin (both default on).
- Person page: `/leave/team?person=<userId>`. Reached by clicking a row in the list. Back link "‹ Team".
- Links in: the Roster and Approvals screens link to a person's statement; the person page links out to Apply on behalf, Statement, Requests and Roster.

### Screen: Team calendar (`/leave/team-calendar`)

Header "Team calendar". Subtitle for a TL: "Your team’s leave. Day counts include the whole CX team." For an admin: "Everyone’s leave, split into first and second half."

Controls, top row: Previous and Next buttons, a label ("December 2026" in month view, "Mon, 7 Dec – Sun, 13 Dec 2026" in week view), and a Month / Week switch.

Controls, filter row: **TL team** (admin only; "All teams" or "<Name>’s team"), **Role** (All roles, Agent, TL, Quality), **Skill** (All skills, Chats, Calls, Emails, ORM), "Clear filters" once a filter is set, and the note "Counts are always for the whole CX team. Filters change the names shown."

**Month view**

- Seven columns Sunday to Saturday with blank leading cells. Each day shows the date number, then the holiday name in purple, or else the weekday.
- Each day has two lines, "1st" and "2nd": agents off over the agent limit (`3/5`), then " · TL 1" when a TL is off.
- A half is styled "Full" (red) when agents off reach the agent limit, or TLs off reach a TL limit above zero. Otherwise "Someone off" when agents are off, else "Under the limit". Hover text: "First half: 3 of 5 agents, 1 of 1 TLs off".
- Legend: Under the limit, Someone off, Full (agents or TLs at the limit), Holiday. Note: "Each half shows agents off of the agent limit, then “TL 1” when a TL spot is taken."
- Clicking a day opens the **Day detail** panel on the right.

**Week view**

- Monday to Sunday. One row per person (name, "Agent · Type 2") and, per day, two stacked half cells with short text: Off, Hol, Leave (approved or taken), Wait, LOP, blank when working. Hover text: "First half: Approved leave". A person with no roster type shows a plain working cell with the hover text "No roster type set".
- Day headers show "Mon 9 Dec", the agent count per half against the limit (red when full) and the holiday name.
- Legend: Week-off, Holiday, Approved, Taken, Waiting, LOP. Clicking a day header opens Day detail below the grid.

**Day detail panel**

"Day detail", the date, and for a holiday "Public holiday · <name>. Uses the <Weekday> limit." Two boxes (First half, Second half) with "N of L agents" (and a red "Full" tag at the limit) and "N of L TLs off". Then the people off, each with avatar, name, "Full day / First half / Second half · Role · <First name>’s team", an LOP tag when any day is LOP, and the status badge. For a TL: "and N from other teams. Counts are for the whole CX team." Footer: "On week-off this day: N of M people in this view."

**States**

| State | What the user sees |
|---|---|
| Loading | Skeleton table (8 rows). Month and week start from today's IST date, read from `/api/leave/me`. |
| Error | Card "Couldn’t load the team calendar" with the message and a retry button. |
| No day chosen | "Click a day to see who’s off." |
| Day not on screen | "That day isn’t on screen." |
| Nobody off | "No one is off on this day." |
| Filters match nobody | Week view: "No one matches these filters" with "Clear filters". Day panel: "No one matches these filters." |

### Screen: Team and people (`/leave/team`)

Header "Team", subtitle "Click a person to see their statement, requests and roster."

Filters: Search (placeholder "Name", 60 characters, every word must appear in the name), TL team (admin only), Role, Skill, "Clear filters".

Table columns: **Person** (avatar, name, role; sortable), **TL**, **Available** (quarter days, red when negative; sortable), **Pending** (days held, or "–"), **Roster type** ("Type 2" or "Not set"), **Skills** (chips or "–"), **Next leave** ("Mon, 7 Dec – Wed, 9 Dec 2026", or the single day with "First half"/"Second half"). Footer: "N of M people · click a row to open" and "Balances in quarter days".

| State | What the user sees |
|---|---|
| Loading | Skeleton table. |
| Error | "Couldn’t load the team" with retry. |
| No people | "No one in your team yet": "People show here once HR, the Sr TL or the Manager adds them with you as their TL." |
| Filters match nobody | "No one matches these filters": "Try a different name, team, role or skill." with "Clear filters". |

### Screen: Person page (`/leave/team?person=<id>`)

- Header: avatar, name, "<Role> · <TL>’s team · added <date> · <email>". Buttons: **Mark extra day** (secondary), **Apply on behalf** (secondary, opens `/leave/apply-on-behalf?person=<id>`), **Open statement** (primary, opens `/leave/statement?userId=<id>`).
- Four cards: **Available** (note "Held days are not included"; red when negative), **Pending** ("Held for requests waiting for a decision"), **Roster type** (number and label, for example "Saturday and Sunday off"; "Not set"), **Skills** ("Information only"; "None set").
- **Requests** table: Leave ID (copyable), Dates (link to `/leave/requests?req=<id>`), Full or half, Days, Status with an LOP tag. Last three months. Empty: "No requests in the last three months."
- **Roster** strip: 14 days (six before today, today, seven after) with cells Off, Extra, Leave, Leave ½, LOP, LOP ½, Hol; today outlined, past days dimmed. Link "Open Roster ›".
- Mark extra day opens the Roster's dialog; a toast confirms ("Marked. +1.00 added to <First>’s balance.") and the page reloads.
- Error: "Person not found": "There’s no one with that ID in the people you can see."

### Prototype versus build

| Area | Prototype | Build |
|---|---|---|
| Roles | Agent, TL, Sr TL, Manager, HR, Quality | Agent, TL, Quality, Admin. A Sr TL counts as a TL for now; Manager and HR are admins. Role filter offers Agent, TL, Quality only. |
| Week-off naming | "Pattern 1 to 3", with "Sat, Sun off" shown in the list | "Roster type" Type 1 to 4 (rotating weekly). The list shows only "Type N"; the label shows on the person page. |
| TL daily limit | Hard-coded "of 1" | Read from `limits_by_role` per weekday and half. |
| Joining date | Header says "joined <date>" | Header says "added <date>" and uses the record's `created_at`, not `joined_on` (migration 052). |
| Last day banner | Person page shows "Last day in the team: … They can’t apply for new leave." | Not built. People whose login has stopped drop off the list (only `status = active`). |
| Available card note | "Can go to −2.00" | "Held days are not included". |
| Statement link | Opens a sample statement | Opens the real Statement for that person. |
| Scope text | Sr TL, Manager and HR see everyone | Only admins see everyone; a TL sees their own team (and, on the calendar, themselves). |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Open any Team views page | Any signed-in user | The HRMS layout needs the skill `leave:use:access` or `leave:approve:access`, else redirect to `/`. | Admin always passes. TL has `leave:approve:access` by default (migration 039). |
| Call any Team views API | Agent, Quality | 403 `Forbidden` (role must be `admin` or `tl`). | Checked after the skill check, so a Quality user with the skill is still refused. |
| Call any Team views API | TL, admin | After the role check, `requireRule`: `see_team` for TL, `see_everyone` for admin. Off gives 403 "Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions." | `see_team` is switchable for TL only; `see_everyone` for admin only. |
| Show menu items | TL, admin | "Team calendar" and "Team and people" only when `see_team` (TL) or `see_everyone` (admin) is on. | Same Permissions grid as the API, so menu and API agree. |
| Choose who is in scope | Admin | Everyone returned by `basePeople`: active users, not PCG-domain, role agent, tl or quality. | Admins and super admins are never listed. People with login stopped or not yet invited are not listed. |
| Choose who is in scope | TL | People whose current reporting line points to the viewer (latest `reporting_lines` row with `effective_from` ≤ today). On the calendar the TL is also included; on the list and person page they are not. | A person re-assigned to another TL leaves the old TL's view immediately. |
| Calendar: date range | TL, admin | `from` and `to` must be real ISO dates with `to` ≥ `from`, else 400 "Pick a start and an end date." More than 45 days or none: 400 "Pick up to 45 days." | `MAX_CAL_DAYS = 45`; month view asks for 28 to 31 days, week view 7. |
| Calendar: leave tables missing | Any | 503 "Leave tables are missing. Run migrations 038 and 039 on this database." | `requestsReady` guard (calendar and list). The person route relies on the generic missing-table handler. |
| Calendar: per-half counts | TL, admin | `agents` and `tls` per day and half come from `offCounts` for role agent and role tl, counting everyone of that role in the CX team (not only the viewer's scope), distinct people, a full day in both halves. | Counts only active users. A half-day leave counts in its own half only. |
| Calendar: what counts | TL, admin | Lines count when the request is Approved, Auto-approved, Taken, In process or Pending for approval, or Auto-rejected **and** still holding a spot (`holds_spot`). Cancelled lines never count. | Matches the engine: an auto-rejected full-day request holds no spot until someone approves it. |
| Calendar: limits | TL, admin | `agentLimit` and `tlLimit` per day and half from `limits_by_role` by weekday. A holiday uses its weekday's limit. `null` when there is no row. | Quality and admin have no limit; only agent and tl are ever counted. |
| Calendar: limit of 0 | Admin (Controls) | A limit of 0 is allowed by Controls. The agent cell shows Full (0 ≥ 0). The TL cell does not turn red, because the screen only marks TL as full when the limit is above 0. | The engine treats a TL limit of 0 as full (`count >= limit`). See Open questions. |
| Calendar: who is off | TL, admin | `offs[day]` lists people in the viewer's scope with half (full, first, second), highest status of their lines (Taken, then Approved or Auto-approved, then Pending, then anything else), and an LOP flag if any line is LOP. Sorted by name. | A person with a full-day line and a half-day line on one day is shown as "Full day". |
| Calendar: people outside scope | TL | Leave of people not in the TL's scope is counted in `hidden[day]` and never named. | The panel shows "and N from other teams. Counts are for the whole CX team." Admin always has `hidden` empty. |
| Calendar: week-offs | TL, admin | `weekoffs[day]` lists the user IDs in scope whose roster type makes that day a week-off. | The panel shows "On week-off this day: N of M people in this view", where M is the filtered list. |
| Calendar: per-person cells | TL, admin | `cells=1` (week view only) adds `cells[day] = [first, second]` per person. State order: none (no roster type), off (week-off), then leave states, then hol, then work. Leave states: LOP gives `lop`, Taken gives `taken`, Approved or Auto-approved gives `leave`, anything else gives `pend`. | A week-off wins over a leave line on the same day, as in the Roster grid. Month view does not request cells. |
| Calendar: `teams` list | TL, admin | Returns every active TL (id and name) for the TL filter. | Returned to TLs too, though the dropdown is hidden for them. Names only, no balances. |
| Calendar: filters | TL, admin | Team, Role and Skill filters run in the browser. They change names shown and the "in this view" total, never the counts. | A TL filter matches the TL's reports and the TL themself. |
| Calendar: first load | TL, admin | The screen reads today (IST) from `/api/leave/me`, then loads the current month and the Monday of the current week. If `/me` fails it falls back to the browser's UTC date. | Near midnight IST the UTC fallback can show yesterday's month or week. |
| Calendar: switch month, week or view | TL, admin | Each change refetches and clears the selected day. | No caching; each navigation is one API call. |
| Team list: balances | TL, admin | `balance` = sum of `leave_ledger.amount`; `held` = sum of leave-kind `leave_days.charge` not cancelled on requests In process, Pending for approval or Auto-rejected; `available` = balance − held. All rounded to quarter days. | LOP days are not held. Matches the Statement "Held" box. |
| Team list: next leave | TL, admin | The earliest Approved or Auto-approved request that has not ended (end date ≥ today IST), with its start, end and halves. | A leave already running shows as next leave. Taken leave is excluded. Pending requests are not shown. |
| Team list: roster type | TL, admin | The type in effect today (`patternOn`) or null, shown as "Type N" or "Not set". | Weekly rotation is resolved by the roster library (PRD-01). |
| Team list: skills | TL, admin | Work channels sorted Chats, Calls, Emails, ORM. | Information only; nothing reads them for a decision. |
| Team list: search | TL, admin | Case-insensitive, every typed word must appear in the name, 60 characters max. | Same behaviour as the Roster search. |
| Team list: sort | TL, admin | Client-side sort on Person (name) and Available. Default order is name. | Pending, TL, type, skills and next leave are not sortable. |
| Person page: unknown or out-of-scope ID | TL, admin | Non-numeric ID or an ID outside the viewer's scope returns 404 "Person not found." (same text, no hint whether the person exists). | A TL opening their own ID gets 404 (their own row is not in the list scope). |
| Person page: requests | TL, admin | Up to 100 requests with end date ≥ today − 92 days, newest start first. Days = charged days not cancelled, plus the cancelled lines for requests that are Cancelled, Auto-cancelled, Cancelled (exit) or Rejected. | The LOP tag shows when any LOP is charged. |
| Person page: roster strip | TL, admin | 14 days from today − 6. Cells come from the shared `cellKind` (extra marks, leave lines in live or waiting states, holidays). Days before the roster start (1 Nov 2026) are "none". | Past days are dimmed in the UI. |
| Person page: header | TL, admin | Shows name, role, TL, email and the date the record was added (`created_at` in IST). | The prototype showed the joining date; `joined_on` exists but is not used here. |
| Person page: action buttons | TL, admin | Mark extra day, Apply on behalf and Open statement are always rendered. The API response carries `canMark` and `canApplyBehalf`, both fixed to `true` and unused. | The real checks are on the target endpoints (next three rows). A TL with the right switched off sees the button and gets a 403 after the click. |
| Mark extra day | TL, admin | Opens the Roster dialog; the save posts to `/api/roster/extra-marks`, which needs `roster:manage:access`, Permissions rule `extra_days` and a per-target edit check. | See PRD-01 for the rules. A successful mark adds +1 or +0.5 to the balance in the same transaction. |
| Apply on behalf | TL, admin | Link to `/leave/apply-on-behalf?person=<id>`; the endpoints use `behalfActor` (rule `behalf_approval` for TL, `behalf_direct` for admin). | A TL can only apply for their own team. |
| Open statement | TL, admin | Link to `/leave/statement?userId=<id>`; that API needs `see_team` or `see_everyone` and a per-person balance check. | A TL opening someone outside their team gets 403. |
| Read-only guarantee | All | No Team views endpoint writes to the database. | Mark extra day and Apply on behalf write through their own endpoints and are audited there. |

### Security and compliance callouts

- **Payroll and financial data:** available and pending days are leave balances that feed payroll (cash-outs, adjustments, FnF; see PRD-09). Exposure is limited to the TL's reports and to admins. Both layers must stay: role check and `see_team` or `see_everyone`.
- **PII and absence data:** the screens show names, work email, role, reporting TL, skills, and who is on leave on which day, including LOP. Leave **reasons are not shown**. Keep it that way: reasons can hold medical or family detail.
- **Cross-team privacy:** a TL must never receive the names of people outside their team. Today this holds for leave (`hidden` counts only). It is not enforced for the list of TL names in `teams`.
- **Access control:** skill (`leave:*`), role (admin or tl), Permissions rule (`see_team` or `see_everyone`) and scope (`inScope`) are four separate checks. A refactor that drops one opens other teams' balances.
- **Audit:** reads are not logged anywhere. If viewing balances must be provable, new logging is needed (see section 6).

### Dependencies, flags, rollout

- Tables: `users`, `reporting_lines`, `roster_patterns`, `roster_assignments`, `roster_extra_marks`, `work_channels`, `limits_by_role`, `holidays`, `leave_requests`, `leave_days`, `leave_ledger` (migrations 035, 036, 038, 039).
- Libraries: `offCounts` (`lib/leave-server.ts`), `limitFor` (`lib/leave-requests.ts`), roster helpers (`lib/roster.ts`), `cellKind`, `leaveByDay`, `quarter` (`lib/leave.ts`).
- Permissions rules `see_team`, `see_everyone` (see TRD-09). Skills `leave:use:access`, `leave:approve:access`.
- No feature flag. Visible to TL and admin as soon as their skills and rules allow.
- Rollout notes: `ROSTER_START` is 1 Nov 2026; earlier days show "none" in the roster strip and "none" cells in the calendar for people without a type.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed** and would be new work.

| Screen / click | ID (Proposed) | Properties (Proposed) |
|---|---|---|
| View Team calendar | `team_calendar.view` | role, scope (team or all), view (month or week) |
| Switch Month or Week | `team_calendar.view_changed` | view |
| Previous or Next | `team_calendar.period_changed` | direction, view |
| Pick a day | `team_calendar.day_clicked` | day, half_full_agents (bool), half_full_tls (bool) |
| Change a filter | `team_calendar.filter_changed` | filter (team, role, skill), value |
| Clear filters | `team_calendar.filters_cleared` | |
| View Team and people | `team_list.view` | role, row_count |
| Search or filter | `team_list.filter_changed` | filter, value |
| Sort | `team_list.sort_clicked` | column |
| Open a person | `team_list.row_clicked` | person_id |
| View person page | `team_person.view` | person_id |
| Click Mark extra day, Apply on behalf, Open statement, Roster link | `team_person.mark_clicked`, `team_person.apply_behalf_clicked`, `team_person.statement_clicked`, `team_person.roster_clicked` | person_id |
| Request link | `team_person.request_clicked` | leave_id |

### BE

Already logged: **nothing for these screens**. They only read. Actions launched from the person page log in their own areas:

| Where | Event | Detail |
|---|---|---|
| `hrms_audit` | `roster_extra_marked` (Mark extra day) | day, half, reason, credited |
| `leave_ledger` | "Extra day worked" | amount, description, created_by_user_id |
| `leave_events`, `notifications` | Apply on behalf events (see PRD-04) | leave_id, actor |

Proposed new BE work:

| Event (Proposed) | Trigger | Properties |
|---|---|---|
| `hrms_view.team_calendar` | API call served | actor_id, role, from, to, cells, row_count |
| `hrms_view.team_list` | API call served | actor_id, role, row_count |
| `hrms_view.team_person` | API call served | actor_id, person_id |
| `hrms_view.denied` | 403 or 404 on a team endpoint | actor_id, endpoint, reason |

These are needed only if viewing balances must be provable. Use the `hrms_audit` pattern or a separate access log; confirm with compliance.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 3 Team (3.1 `GET /api/leave/team`, 3.2 `GET /api/leave/team/{userId}`, 3.3 `GET /api/leave/team-calendar`)

### TRD

- [TRD-10 Team views](../trd/TRD-10-team-views.md)
- Related: [TRD-00 Platform](../trd/TRD-00-platform.md), [TRD-01 Roster](../trd/TRD-01-roster.md), [TRD-09 Permissions](../trd/TRD-09-permissions.md) (TRD-09 and TRD-10 do not exist yet)
- Related PRDs: [PRD-01 Roster](./PRD-01-roster.md), [PRD-03 Approvals and routing](./PRD-03-approvals-routing.md), [PRD-04 Apply on behalf](./PRD-04-apply-on-behalf.md), [PRD-13 Permissions](./PRD-13-permissions.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

Shipped tests that touch this area: `scripts/hrms.test.ts` (menu per role: a TL sees Approvals, Apply on behalf, Team calendar, Team and people and their own team on Roster; an admin sees everyone; an agent with only the leave skill gets just the four Me screens), `scripts/leave-permissions.test.ts` (menu follows the Permissions switches), `scripts/leave.test.ts` (daily limit: only days at the limit warn, a full day counts in both halves; grid cells: week-off wins, then leave or LOP (full or half), then a holiday, then working), `scripts/roster.test.ts` (search matches every word; filters combine with AND). **No shipped test covers `lib/leave-team.ts` or the three API routes**; unchecked items below are scenarios to confirm in QA, and the first group should become automated tests.

### Access and scope

- [ ] An admin sees both menu items "(Everyone)"; a TL sees both "(Own team)"; agent and Quality see neither. (TL, admin and agent are covered by `hrms.test.ts`; Quality is not.)
- [ ] With `see_team` switched off for TL in Permissions, the TL loses both menu items and every team API returns 403 with the Permissions message. (Menu part covered by `leave-permissions.test.ts`.)
- [ ] An agent or Quality user who calls `/api/leave/team`, `/api/leave/team-calendar` or `/api/leave/team/<id>` directly gets 403.
- [ ] A TL's list has only their current reports; an admin's list has every active agent, TL and Quality person, and no admins.
- [ ] A TL opens `/leave/team?person=<id>` for someone in another team: "Person not found", and the API returns 404 with the same text as for an ID that does not exist.
- [ ] Re-assign an agent to another TL: the old TL no longer sees them on the list, calendar names or person page.
- [ ] A person whose login has stopped no longer appears on the list or calendar names.

### Team calendar

- [ ] Month view for Nov 2026 shows 30 day cells starting under the right weekday, two half lines per day, and the holiday name in place of the weekday.
- [ ] A day where agents off equals the agent limit shows "Full" styling and the Day detail shows a red count and the "Full" tag.
- [ ] A day with TLs off at a TL limit of 1 shows " · TL 1" and the cell is Full, but the Day detail has no "Full" tag for TLs. (Known inconsistency, see Open questions.)
- [ ] A half-day leave in the first half counts only in "1st"; a full-day leave counts in both halves.
- [ ] A request In process or Pending counts toward the day; an Auto-rejected full-day request does not count until approved over the limit.
- [ ] Edge: a holiday on a Saturday uses the Saturday limit and the panel says "Uses the Sat limit."
- [ ] Edge: a day with no row in `limits_by_role` shows counts without "/limit" and is never Full.
- [ ] Edge: a TL's calendar counts leave of other teams in the numbers and only shows "and N from other teams" in the panel, with no names.
- [ ] Edge: a person with no roster type shows plain working cells in week view with the hover text "No roster type set".
- [ ] Edge: leave on a person's week-off day (no leave line exists) shows "Off", not "Leave".
- [ ] Week view: LOP shows "LOP", an approved leave "Leave", a taken leave "Leave" in the Taken colour, a waiting one "Wait".
- [ ] Filters: Role = Quality leaves day counts unchanged but removes agents from the week grid; "No one matches these filters" appears with Clear filters when empty.
- [ ] API range: `from`=1 Dec, `to`=15 Jan (46 days) returns 400 "Pick up to 45 days."; `to` before `from` returns 400 "Pick a start and an end date."
- [ ] Failure: API returns 500 or network drops: the card "Couldn’t load the team calendar" appears and Retry reloads.
- [ ] Failure: migrations 038 and 039 not applied: 503 with the migration message, shown in the error card.

### Team and people

- [ ] Available, Pending and Next leave match the person's Statement: available = balance − held; held includes In process, Pending and Auto-rejected requests.
- [ ] Next leave for a leave in progress today is shown; Taken and Pending leave are not.
- [ ] Next leave on a single half day shows the date plus "First half" or "Second half".
- [ ] Search "ra sh" finds "Riya Sharma" (every word must match, any order); a 61-character query is not possible (field limit 60).
- [ ] Sort by Available toggles ascending and descending; negative balances render red with a minus.
- [ ] Edge: a TL with no reports sees "No one in your team yet".
- [ ] Edge: a person with no roster type shows "Not set".
- [ ] Failure: list API fails: "Couldn’t load the team" with Retry.

### Person page

- [ ] Requests show only the last three months, newest first, with the LOP tag when any LOP day exists.
- [ ] A Rejected or Cancelled request still shows its day count (the days it would have taken).
- [ ] Roster strip shows 14 days, today outlined, past dimmed, "Extra" on a week-off marked as worked, "Leave ½" for a half-day leave.
- [ ] Mark extra day for a week-off in the past adds +1 and the page refreshes with the toast.
- [ ] Edge: a TL with `extra_days` switched off clicks Mark extra day and gets a clear refusal (the button is still shown).
- [ ] Edge: person ID `abc` or `0` in the URL shows the "Person not found" page.
- [ ] Failure / rollback: Mark extra day where the ledger write fails leaves no extra mark and no audit row (single transaction, see PRD-01).

---

## Open questions / [TBD]

1. **Roles:** the prototype has Sr TL, Manager and HR with different access; the portal has one `admin` role. Do Sr TL and HR need different views (for example HR read-only)? Today every admin sees everyone with the same buttons.
2. **Joining date vs added date:** the person header uses `created_at`, not `joined_on`. Should it show the joining date, as the prototype does?
3. **Last-day banner (prototype):** not built. Should the person page show "Last day in the team: …" for people who have an exit date but are still active?
4. **People who left:** their login stops after the last day, so they drop out of the list and calendar names. Their past leave is still counted in history but they cannot be opened. Is that intended? (Payroll, Statement and Paid in FnF still reach them.)
5. **Buttons shown without permission:** `canMark` and `canApplyBehalf` are always true; the buttons show even when the rule is off. Should the API return the real answer and the UI hide the buttons, as the design brief asks ("Hide what people can't do")?
6. **TL limit of 0:** allowed by Controls; the engine treats it as full, the calendar does not mark it. Fix the calendar, or forbid 0 for TLs?
7. **"Full" tag in Day detail:** only the agent limit sets the tag; TL limit reached colours the month cell but not the panel or the week header. Intended?
8. **Month grid starts on Sunday, week view on Monday**, while the Roster grid is Monday-aligned. Intended?
9. **Month legend has a "Holiday" swatch** but month cells never use it (the holiday shows as purple text). Remove the swatch or fill the cell?
10. **TL names in `teams`:** the API returns every TL's name to a TL. Confirm acceptable, or filter by scope.
11. **Pattern wording:** "Roster type" with four rotating types replaces the prototype's three fixed "Patterns". The list shows no week-off days. Add a hover or column?
12. **Next leave** includes a leave already running, and ignores waiting requests. The prototype's rule is not written down; confirm.
13. **No pagination:** the list returns everyone in scope in one call; the person page caps requests at 100. Fine at current headcount? Confirm expected team size.
14. **Read access is not logged.** Does compliance need a record of who viewed balances?
15. **Metrics:** all targets are proposals; no baselines exist. FE and BE analytics are not built; choose a tool before any click ID is added.
16. **Design file and project tracker links:** TBD.
17. **TRD file:** `../trd/TRD-10-team-views.md` is the name given for this PRD but does not exist yet (the `trd` folder holds TRD-00, 01, 02, 05, 06, 07, 08). Confirm the name or write it. Sibling PRD-01 links `../trd/TRD-01-roster.md`, which also differs from the existing file name `TRD-01-roster.md`.
