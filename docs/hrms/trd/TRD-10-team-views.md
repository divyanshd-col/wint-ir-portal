# TRD-10 Team views, Home and Statement

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-06-team-views](../prd/PRD-06-team-views.md) (Home and Statement also belong to [PRD-02-leave-requests](../prd/PRD-02-leave-requests.md) [verify which PRD owns them]) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. Dates are IST strings. Anything not confirmed from code or config is marked **[verify]**.

---

## 1. Overview and scope

These are the read models of the leave system: pages that show leave, balances and who is off, built from queries over the tables owned by other features. They write nothing, with two exceptions that sit beside them: the bell (`read_all`, acknowledge) and the lazy `sweepDue` call that several read routes make first.

| View | Screen | API | Function |
|---|---|---|---|
| Home | `/leave` (`HomeScreen.tsx`) | `GET /api/leave/me` | `leaveMe` |
| Statement | `/leave/statement` (`StatementScreen.tsx`) | `GET /api/leave/statement[?userId=]` | `statementFor` |
| Apply calendar (own) | inside `ApplyForm.tsx` / `MonthCal.tsx` | `GET /api/leave/calendar?month=` | `calendarFor` |
| Apply calendar (for someone) | same, behalf mode | `GET /api/leave/apply-on-behalf/calendar?userId=&month=` | `calendarFor` |
| Team calendar | `/leave/team-calendar` (`TeamCalendarScreen.tsx`) | `GET /api/leave/team-calendar?from=&to=[&cells=1]` | `teamCalendar` |
| Team and people (list) | `/leave/team` (`TeamScreen.tsx`) | `GET /api/leave/team` | `teamList` |
| Team and people (one person) | detail panel in `TeamScreen.tsx` | `GET /api/leave/team/[userId]` | `personDetail` |
| Approvals (data only) | `/leave/approvals` (`ApprovalsScreen.tsx`) | `GET /api/leave/approvals` | `approvalsList` |
| Request detail | `/leave/requests?req=` | `GET /api/leave/requests/[id]` | `requestDetail` |
| Bell and Notifications | `HrmsBell.tsx`, `NotificationsScreen.tsx` | `GET/POST /api/notifications`, `PATCH /api/notifications/[id]` | `listNotifications`, `ackNotification` |
| Apply on behalf: people list | `ApplyBehalfScreen.tsx` | `GET /api/leave/apply-on-behalf` | `teamList` |

Scoping rule in one line: an admin sees everyone on the leave rules; a TL sees their own reports (and, on the calendar, themselves); the Permissions rules `see_team` and `see_everyone` switch the screens on or off; the daily-limit counts always cover the whole CX team.

Out of scope: how requests are created and decided (PRD-02/03), the rules engine (TRD-06 for settings), Permissions (TRD-09), the roster grid itself (`/roster`, `lib/roster*.ts`).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-team.ts` | `teamCalendar`, `teamList`, `personDetail`, `MAX_CAL_DAYS = 45`, private `basePeople`, `inScope`, `assertViewer`, `rosterBits`, `skillsOf`, `balances`. |
| `lib/leave-views.ts` | `requestDetail`, `payrollWindow`, `nextCreditDate`, `leaveMe`, `approvalsList`, `statementFor`, `listNotifications`, `ackNotification`, `calendarFor`. |
| `lib/leave-server.ts` | `offCounts` (the daily-limit count), `balanceOf`, `HELD`. |
| `lib/leave-requests.ts` | `limitFor` (limit lookup), `HELD_STATUSES`, `loadRules`, `loadPerson`, `tlOfPerson`, `roster`, `approverContext`, `sweepDue`, `checkBehalfTarget`. |
| `lib/leave.ts` | `LIVE_STATUSES`, `quarter`, `daysBetween`, `leaveByDay`, `limitWarnings`. |
| `lib/roster.ts`, `lib/roster-server.ts` | `patternOn`, `isOff`, `cycleOf`, `cellKind`, `CHANNELS`, `ROSTER_START`, `canSeeBalance`, `tlOf`. |
| `lib/ist.ts` | `toIstDate`, `addDays`, `isIsoDate`. |
| `app/api/leave/{me,statement,calendar,team,team/[userId],team-calendar,approvals,requests/[id]}/route.ts`, `app/api/leave/apply-on-behalf/**`, `app/api/notifications/**` | Thin routes: guard, call the function. |
| `components/hrms/leave/*.tsx` | Screens listed in section 1; `useMe.ts` shares `/api/leave/me`; `format.ts` payroll and date helpers. |

```mermaid
flowchart LR
  S["Screen"] --> R["Route: leaveActor + requireRule"]
  R --> V{"Viewer role"}
  V -- admin --> A["All active agent, tl, quality"]
  V -- tl --> T["Reports only, plus self on the calendar"]
  A --> Q["basePeople, rosterBits, skillsOf, holidays, leave lines"]
  T --> Q
  Q --> O["offCounts: whole CX team, per day and half"]
  O --> J["JSON"]
```

---

## 3. Data model

No tables of their own. Read models over:

| Table | Columns used | Notes |
|---|---|---|
| `users` | `user_id, name, role, email, status, platform_domain, created_at` | `basePeople`: `status = 'active'`, not PCG, role in `agent, tl, quality`. |
| `reporting_lines` | `user_id, tl_user_id, effective_from` | TL as of `CURRENT_DATE` (database date, UTC). PK `(user_id, effective_from)`. |
| `roster_patterns`, `roster_assignments` | pattern, `effective_from`, `cancelled_at` | Week-offs per day. |
| `work_channels` | `user_id, channel` | Skills shown on the calendar and list. |
| `roster_extra_marks` | `day, half, reversed_at` | Person detail strip. |
| `holidays` | `day, name` | |
| `leave_requests` | status, dates, `holds_spot`, `applied_by_user_id`, `with_level`, `with_since`, `window_ends_at`, `cancel_deadline` | Index `idx_leave_requests_user (user_id, start_date)`, `idx_leave_requests_waiting`, `idx_leave_requests_due`. |
| `leave_days` | `day, kind, state, charge, half` | Partial index on `day WHERE state <> 'cancelled'`. |
| `leave_ledger` | `amount, entry_at, entry_type, description, leave_id` | Index `(user_id, entry_at, id)`. |
| `leave_events`, `notifications` | | History and the bell. |
| `leave_settings`, `limits_by_role` | | Yearly count, routing, limits. |

Key response shapes (from the TypeScript types):

| Function | Returns |
|---|---|
| `teamCalendar` | `{ from, to, today, scope: 'team'\|'all', days[{ day, holiday, first, second }], people[...cells?], offs{day: [...]}, weekoffs{day: [userIds]}, hidden{day: n}, teams[], skills[] }` where `first`/`second` are `{ agents, agentLimit, tls, tlLimit }`. |
| `teamList` | `{ people[{ userId, name, role, tlUserId, tlName, pattern, skills, balance, held, available, nextLeave }], teams, scope, skills }` |
| `personDetail` | `{ today, canMark, canApplyBehalf, person{...}, balance, held, available, requests[<=100], roster{ days[14], cells }, patterns }` |
| `leaveMe` | `{ userId, ready, rulesReady, rulesMissing, negativeLimit, person, roster, today, balance, held, available, upcoming[<=5], inProcess[<=3], needsAction, lopMonth, nextCredit, holidays[<=3], scheduled }` plus `can` from the route |
| `statementFor` | `{ balance, held, heldRequests[], entries[<=300 newest first: id, at, type, description, leaveId, amount, balance] }` |
| `calendarFor` | `{ month, days[{ day, off, hasType, holiday, mine, full:[bool,bool] }] }` |

---

## 4. Core logic and algorithms

### 4.1 Scoping: `basePeople`, `inScope`, `assertViewer`

- `assertViewer`: only roles `admin` and `tl`; otherwise `HttpError(403, 'Forbidden')`.
- `basePeople(db)`: every active, non-PCG user with role `agent`, `tl` or `quality`, with their TL by the latest `reporting_lines` row with `effective_from <= CURRENT_DATE`.
- `inScope(viewer, person, withSelf)`: admin sees everyone; a TL sees `person.tlUserId === viewer.userId`, plus themselves when `withSelf` (the calendar). So a TL sees their agents; QA analysts and other TLs only appear if they have a reporting line to this TL.
- Invited or disabled people are not in these views.

Route-level scoping is in section 6.

### 4.2 The daily-limit count: `offCounts(db, role, days, excludeUserId, waiting, before?)`

Purpose: how many OTHER people of `role` are off per `YYYY-MM-DD|first|second`. A full day counts in both halves.

1. Rows are `DISTINCT (user_id, day, half)` from `leave_days` joined to `leave_requests` and `users`.
2. Day filter: `d.day = ANY(days)` and `d.state <> 'cancelled'`. LOP and leave days both count (no filter on `kind`).
3. Status filter: `Approved, Auto-approved, Taken`; with `waiting = true` also `In process, Pending for approval, Auto-rejected`. An `Auto-rejected` request counts only if `holds_spot` is true (the code comment: "a full-day rejection holds no spot until someone approves it"). `holds_spot` is written when the system rejects a request (`lib/leave-requests.ts`, the `Auto-rejected` update takes it as a parameter [verify the exact condition]), and set to TRUE on approval, on a re-queue in `lib/leave-requests.ts` and when `convertLop` re-queues a request.
4. User filter: `r.user_id <> excludeUserId`, `u.status = 'active'`, `u.role = role` (the person's current role, not the role at the time).
5. `before` (used when deciding a waiting request): non-live requests count only if `(applied_at, leave_id) < (before.appliedAt, before.leaveId)`; live ones always count. Requests are decided in the order they were applied, so a later one does not count yet.
6. Each distinct person is counted once per half-day key.

`limitFor(db, role)` returns a function `(day, half) => max_off | null`: `null` (no limit) for any role other than `agent` and `tl`, and when the weekday and half have no `limits_by_role` row. A limit of 0 means nobody may be off (`count >= 0`).

A day-half is **full** when `count >= limit`. Consumers: `computeRequest` (apply, preview), `approverContext` (approvals), `calendarFor`, `teamCalendar`, `approvalsList`.

### 4.3 Team calendar: `teamCalendar(db, viewer, from, to, cells)`

1. `assertViewer`; `days = daysBetween(from, to)`; empty or more than 45 days: 400 "Pick up to 45 days."
2. `all = basePeople`; `mine = all.filter(inScope(..., withSelf = true))`.
3. `rosterBits` (patterns, assignments by user, cycle), `skillsOf`, holidays in range.
4. Counts: `offCounts(db, 'agent', days, 0, true)` and `offCounts(db, 'tl', days, 0, true)` (nobody excluded; whole CX team, waiting requests included) and `limitFor` for both roles.
5. Leave lines for the days: `leave_days` (not cancelled) of requests in `LIVE_STATUSES` or `In process` / `Pending for approval`, or `Auto-rejected` with `holds_spot`.
6. Merge lines per `userId|day` into `{ halves[2], lop, status }`, keeping the highest-ranked status (`Taken` 4, `Approved/Auto-approved` 3, `Pending for approval` 2, else 1).
7. For each person/day with leave: if the person is not in `mine`, add 1 to `hidden[day]`; else add to `offs[day]` (`half` full, first or second; status; `lop`).
8. For each person in `mine` and each day: `weekoffs[day]` gets the user id when the roster says week-off; with `cells = true` also the cell state per half: `none` (no roster type), `off`, `lop`, `taken`, `leave` (approved), `pend`, `hol`, `work`.
9. Result also carries per-day `first`/`second` `{ agents, agentLimit, tls, tlLimit }`, the list of TLs (`teams`), `skills: CHANNELS`, and `scope` `all` (admin) or `team`.

The month view calls without `cells` (about 10 queries); the week view passes `cells=1`.

### 4.4 Team and people: `teamList`, `personDetail`

`teamList(db, viewer)`: `mine = basePeople` filtered with `inScope(withSelf = false)` (a TL sees reports only). Balances in one query: `balance = SUM(leave_ledger.amount)` and `held` (leave charge of requests in `In process, Pending for approval, Auto-rejected`) via correlated subqueries; pattern as of today; skills; and the next approved leave per person (`DISTINCT ON (user_id)`, status `Approved` or `Auto-approved`, `end_date >= today`). `available = quarter(balance - held)`. About six queries.

`personDetail(db, viewer, userId)`: loads `basePeople` and finds the person (404 "Person not found." if out of scope), then roster pieces, skills, balance, a 14-day strip (6 days back to 7 days ahead) using `cellKind` with extra marks and leave, and the last 100 requests from the previous 92 days (`end_date >= today - 92`) with day totals and an LOP flag. It returns `canMark: true` and `canApplyBehalf: true` as constants; the screen does not read them. `addedOn` is `created_at` (not `joined_on`).

### 4.5 Home: `leaveMe(db, userId)`

About fifteen queries: readiness (`requestsReady`), `loadRules` (rules missing are reported, never defaulted), patterns and the person's assignments, `balanceOf`, held days, up to 5 upcoming requests (`LIVE_STATUSES` plus waiting, `end_date >= today`), up to 3 `In process` with `window_ends_at` for the countdown, LOP in the current payroll window (`payrollWindow(today)`, approved versus waiting), the yearly count for the next-credit card, next holidays (up to 3 that fall on a working day), the next scheduled roster change, and `Auto-rejected` requests that need action (`cancel_deadline`).

- `payrollWindow(today)`: 25th to 24th containing `today` (label such as `25 Nov – 24 Dec 2026`).
- `nextCreditDate(today)`: first of the next month.
- `nextCredit.amount = yearly / 12` unrounded, whereas the real credit is `quarter(yearly / 12)` (TRD-05).
- The route runs `sweepDue` first (so a due request is decided before the page shows it) and adds `can` (`{ use, approve }`).

### 4.6 Statement: `statementFor(db, userId)`

- Entries: `SELECT ... SUM(amount) OVER (ORDER BY entry_at, id) AS running ... ORDER BY entry_at DESC, id DESC LIMIT 300`. The window runs over the person's whole ledger before the limit, so the running balance is correct for the 300 newest rows. `at` is the entry time converted to IST text (`YYYY-MM-DDTHH:MI`).
- `held`, and `heldRequests` (which requests hold the days).
- `balance = balanceOf` (sum of all ledger rows).
- The screen filters client-side by date, payroll month tag and entry type (`StatementScreen.tsx`); the payroll tag is computed from the entry's IST date, not read from `leave_ledger.payroll_month` (TRD-07).

### 4.7 Apply calendar: `calendarFor(db, userId, month)`

For each day of the month: week-off (`roster.hasType && roster.isOff`), holiday name, the person's own leave (kind `taken` / `lop` / `leave`, or `pend` for waiting and held statuses) with halves, and `full: [first, second]` from `offCounts(db, role, days, userId, true)` against `limitFor` (the person themselves excluded). Nobody is named. Roles other than agent and TL get no counts.

### 4.8 Approvals list: `approvalsList(db, viewer, tab)`

- `waiting`: `Pending for approval`, excluding the viewer's own requests; admin sees all; a TL sees those of people whose latest reporting line (as of `CURRENT_DATE`) points at them and that were not applied on behalf (`applied_by_user_id IS NULL`). No filter on `with_level`.
- `done`: requests where the viewer wrote an `approved`, `rejected` or `forwarded` event, newest 100.
- For each request (N+1 pattern): request, person, TL, leave and LOP totals, who applied on behalf. For `waiting` also `approverContext` (actions for this viewer), last routing note from `leave_events`, notice needed and given, others off on the same days (names for admin; own team for a TL), the "already off" table for up to 7 working days with counts versus limits, balance.

### 4.9 Request detail: `requestDetail(db, leaveId, viewer)`

Visible to the owner, the applicant's TL (agents only), and admins; otherwise `null` (the route answers 404). Returns request, lines, a per-day breakdown (leave, LOP, week-off, cancelled), events with actor names, and `ownerActions` (`edit`, `cancel`, `sendToTl`) or, for an approver of a waiting request, `approverContext` actions.

### 4.10 Notifications

`listNotifications(db, userId, limit)`: newest first (bell 50, page up to 200), plus the unread count. `ackNotification` sets `acked_at` and `read_at` for `needs_ack` rows of the user. The route's `POST { action: 'read_all' }` marks all read. `GET /api/notifications` also runs `sweepDue`. The bell polls every 60 seconds per open tab (`HrmsBell.tsx`) [verify interval].

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/leave/me` | GET | Home data and `can`; runs `sweepDue` first when tables exist. | Either leave skill; role gates in `leaveActor` |
| `/api/leave/statement` | GET | Own statement, or `?userId=` for another person. Empty result when tables are missing. | Own: `can.use` (admins always); other: `see_team` (TL, own team via `canSeeBalance`) or `see_everyone` (admin) |
| `/api/leave/calendar?month=YYYY-MM` | GET | Apply calendar. | `leave:use:access` |
| `/api/leave/apply-on-behalf/calendar?userId=&month=` | GET | Same for the person being applied for; `checkBehalfTarget` limits who. | `behalfActor` |
| `/api/leave/team-calendar?from=&to=[&cells=1]` | GET | `teamCalendar`; `400` for bad or reversed dates or more than 45 days. | Role admin or tl; `see_everyone` or `see_team` |
| `/api/leave/team` | GET | `teamList`. | Role admin or tl; `see_everyone` or `see_team` |
| `/api/leave/team/[userId]` | GET | `personDetail`; 404 when out of scope. | Role admin or tl; `see_everyone` or `see_team` |
| `/api/leave/apply-on-behalf` | GET | People list for the apply-on-behalf picker (`teamList` filtered: not self, agents only for a TL). | `behalfActor` |
| `/api/leave/approvals?tab=waiting\|done` | GET | `approvalsList`; runs `sweepDue`. | Approve skill; role tl or admin |
| `/api/leave/requests/[id]` | GET | `requestDetail`. | Either skill |
| `/api/notifications`, `/api/notifications/[id]` | GET, POST, PATCH | Bell. | Either skill |

---

## 6. Security and permissions

| View | Who sees what | Enforcement |
|---|---|---|
| Home, Calendar (own), Statement (own) | Only the signed-in person. | `leaveActor` (skill, active user, CX domain, `own` rule for agent, tl, quality). |
| Statement (other) | Admin: anyone; TL: people whose TL is them (`canSeeBalance`, `tlOf(userId, todayIST())`). | `requireRule` `see_everyone` / `see_team`, then `canSeeBalance`. |
| Team calendar | Admin: all people and all leave. TL: their reports and themselves; leave of others is only counted (`hidden`) and in the limit counts. | Route rule plus `inScope`. |
| Team and people, person detail | Admin: everyone on the leave rules; TL: reports only (a TL cannot open their own detail: `withSelf = false`). | Route rule plus `inScope`. |
| Limit counts and "full" markers | Whole CX team for the role, no names. | `offCounts`. |
| Approvals | Admin: all waiting. TL: own team's waiting requests not applied on behalf. | Role check; actions computed by the rules engine (TRD-09). |
| Request detail | Owner, applicant's TL (agents), admins. | In `requestDetail`. |
| Names of others off (approvals) | Admin: names; TL: own team only. | SQL condition on `reporting_lines`. |

Notes:

- The `see_team` / `see_everyone` rules guard the team pages and others' statements. They do not guard `/api/leave/apply-on-behalf` GET (it returns balances for the same scope after `behalfActor` only) (section 12).
- The TL scope uses the TL as of `CURRENT_DATE` (UTC date) in two places and as of IST today in the statement route (`tlOf(userId, todayIST())`).
- Admins (HR, Sr TL, Manager) all see all balances; there is no finer split.
- Responses never include other people's emails except `personDetail.person.email` (admin or the TL of that person).

---

## 7. Concurrency, consistency and idempotency

| Concern | Detail |
|---|---|
| Read only | The functions take no locks and run their queries one after another on the pool (no transaction or snapshot), so a calendar or list can mix states from a few milliseconds apart (for example a request approved between the lines query and the counts query). |
| `sweepDue` on read | `/api/leave/me`, `/api/leave/approvals`, `/api/notifications` and apply-on-behalf POST first call `sweepDue(withTransaction, ...)`, which decides due requests under advisory lock 727001 (decisions happen in `applied_at` order). Every page view and every bell poll can therefore do write work. |
| Notification writes | `read_all` is one `UPDATE`; `ackNotification` is an idempotent `UPDATE ... WHERE needs_ack`. |
| Counts consistency | `offCounts` counts distinct people, so retries or two requests for the same half-day do not double count. |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Leave tables missing | Most routes: `503` with the migrations message; `statement`, `calendar` and the bell return empty data | Run migrations 038 and 039. |
| Rules not set | Home shows "Leave rules aren't set up yet"; counts and limits still work | Set rules in Controls (TRD-06). |
| `sweepDue` throws | The calling read route fails (500 or 403) because it is awaited first | See TRD-05/PRD-02 limitations; a request stuck for an inactive applicant can fail all callers [verify]. |
| Range over 45 days | `400 "Pick up to 45 days."` | Use month or week. |
| Person out of scope | `404 "Person not found."` | n/a |
| Slow approvals | N+1 per waiting request | See limitations. |

---

## 9. Observability

- No logging in these functions; failures surface as HTTP errors through `withLeaveErrors`.
- The views are themselves the observability for other features: Credit status (TRD-05), Audit log (`auditFeed`) and Payroll (TRD-07) have their own screens.
- No timing or query-count metrics [verify].

---

## 10. Testing

| File | Covers |
|---|---|
| `scripts/hrms.test.ts` | Menu per role, `activeKey`, `isHrmsPath`, `payrollOf`, `payrollWindow`, `nextCreditDate` (agree with the same rule), wording helpers. |
| `scripts/leave.test.ts` | Pure helpers in `lib/leave.ts`: quarter-day weights, the daily-limit warning (only days already at the limit warn; a full day counts in both halves; `limitWarnings`), grid cell kinds (`cellKind`: week-off, leave, LOP, holiday, working), roster type change reconciliation. |
| `scripts/leave-rules.test.ts` | Engine behaviour that consumes counts and limits (`decide`, `actionsFor`). |
| `scripts/roster.test.ts` | Roster maths used by the views (`patternOn`, rotation, `isOff`, calendar ranges), `canEditTarget` (TL only for members reporting to them by id), roster filters. `canSeeBalance` is not covered by a named test. |

Not unit tested: `teamCalendar`, `teamList`, `personDetail`, `leaveMe`, `approvalsList`, `statementFor`, `calendarFor`, `requestDetail`, `offCounts`, `limitFor`, and the routes. The external API and browser regression suites live outside this repository and are the only coverage for scoping.

---

## 11. Migration and rollout

No migration of its own. Needs 035 (roster, `reporting_lines`, `limits_by_role`, `work_channels`), 036/037 (rotation, off), 038, 039 (leave tables, `holds_spot`, notifications), 049 (`applied_by_user_id`, `kind`), 052 (`joined_on`, `hrms_permissions`; defaults apply without it).

Performance note for rollout: the screens fetch whole-team data per request (no pagination); watch the Team and the Approvals pages as headcount and waiting requests grow.

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **`/api/leave/apply-on-behalf` GET ignores `see_team` and `see_everyone`.** It calls `teamList` (with balances, next leave) after `behalfActor()` only.
2. **`personDetail` returns hard-coded `canMark: true, canApplyBehalf: true`** (unused by the screen, ignores `extra_days`, `behalf_*`). It also derives `addedOn` from `created_at`, not `joined_on`, and loads the whole population, every roster assignment and every channel to show one person.
3. **`CURRENT_DATE` versus IST.** `basePeople` (TL lookup), `approvalsList` (TL scope) and `tlOfPerson` use the database's date (UTC on Neon [verify]), while TL changes are written with the IST date; after midnight IST a changed TL is not effective in these views for about five and a half hours.
4. **`approvalsList` is N+1**: roughly two dozen queries per waiting request (request, person, TL, lines, `approverContext` with its own rules and permissions loads, history, others off, roster, counts, limits, holidays, balance).
5. **`teamCalendar`** loads all active people, all roster assignments and all channels on every call even for a TL's small team; the month view is about ten queries; a TL's `hidden` count reveals how many others in the company are off (numbers only).
6. **`leaveMe`** is about fifteen sequential queries and `nextCredit.amount = yearly / 12` is unrounded (a real credit is rounded to a quarter day).
7. **`offCounts` uses the person's current role and status**, so a role change or exit shifts historical counts; LOP days take a spot like leave days; there is no index specifically for the `(day, status, role)` shape (it uses the `leave_days` partial index on `day`).
8. **`sweepDue` runs on reads.** Every Home load, Approvals load and bell poll (about once a minute per open tab) calls it, as does the per-minute cron. The due-request lookup uses `idx_leave_requests_due`, but each call also runs two unconditional `UPDATE`s (`leave_requests` where `status IN ('Approved','Auto-approved') AND end_date < today`, and `leave_days` where `state = 'upcoming' AND day < today`) whose predicates have no matching index (the partial index `idx_leave_days_day` has no lower bound on `day`), so the work grows with history [verify with `EXPLAIN`]. There is also no per-request error handling: an exception in `finalizeOne` aborts the sweep and the read route that called it.
9. **A TL appears on their own calendar but not in their own list or detail** (`inScope` is called with `withSelf` true only for the calendar), so a TL cannot open their own row in Team and people.
10. **`statementFor` computes a window function over the full ledger of the person** on every call, then returns only 300 rows; very old entries are never shown (no paging).
11. **Statement payroll tag** is derived in the browser and can differ from the payroll report (TRD-07); the entry type filter list contains names that are not written (TRD-07 item 2).
12. **`approvalsList` `done` tab** only shows requests where this viewer acted; system auto-decisions never appear.
13. **Four copies of the payroll month rule and the `HELD` status list exist** across `lib/leave-views.ts` (`payrollWindow`), `lib/leave-server.ts`, `lib/leave-requests.ts`, `lib/leave-team.ts` (TRD-07 item 7).
