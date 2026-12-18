# TRD-04 Notifications and audit

- **Status:** Draft. Retrospective: describes the code as built and live, verified against the repository on 2026-12-17.
- **Owner:** [TBD]
- **Related PRD:** [PRD-05 Notifications](../prd/PRD-05-notifications.md), [PRD-10 Audit log](../prd/PRD-10-audit-log.md)
- **API doc:** [../api/](../api/) (notifications and audit-log endpoints; file names [TBD])

Read [TRD-00](TRD-00-platform.md) first. This document has two halves: in-app notifications (the bell and the Notifications page) and the audit trail (`leave_events`, `hrms_audit` and the Audit log screen).

---

## 1. Overview and scope

**Notifications.** Every state change that someone needs to act on or know about writes a row to `notifications` for each recipient, in the same transaction as the change. The recipient sees it in the bell (top bar of the HRMS shell) and on `/leave/notifications`. One kind of message (a team member cancelled approved leave) must be acknowledged ("Okay") by the TL. One kind (`credit_alert`) carries a Retry action. Delivery is in-app only.

**Audit.** Two histories are kept. `leave_events` is the timeline of each leave request. `hrms_audit` records everything else (roster, Controls, Permissions, holidays, adjustments, people, payroll pulls). The Audit log screen reads both together, newest first, for admins.

In scope: tables `notifications`, `leave_events`, `hrms_audit`; `notify`, `addEvent`, `audit`, `listNotifications`, `ackNotification`, `auditFeed`, `labelOf`, `detailOf`; `/api/notifications/**`, `/api/leave/audit-log`; `HrmsBell`, `NotificationsScreen`, `AuditLogScreen`. Out of scope: the credit-status screen itself (other TRD), `identity_audit` (portal-wide login and role audit in `lib/users.ts`, separate and not shown in the Audit log).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-requests.ts` | `notify(db, userIds, text, leaveId, needsAck)`, `addEvent(db, leaveId, actorUserId, event, text, reason)`, `adminIds(db, exceptUserId)`; most notification and event writes. |
| `lib/leave-people.ts` | Local `log(...)` into `hrms_audit`; `notify` calls for role change, TL change, exit; `addEvent` for moved requests. |
| `lib/leave-permissions-admin.ts` | `rerouteWaiting` events and notifications; `permission_changed` audit. |
| `lib/leave-credits.ts` | `creditCheck` inserts `credit_alert` notifications directly; `convertLop` writes `lop_converted` and `in_process` events. |
| `lib/roster-server.ts` | `audit(actorId, action, targetId, detail, db)` used by roster, Controls, adjustments, credit retry. |
| `lib/leave-views.ts` | `listNotifications`, `ackNotification`. |
| `lib/leave-audit.ts` | `LEAVE_LABELS`, `AUDIT_LABELS`, `labelOf`, `detailOf`, `auditFeed`. |
| `app/api/notifications/route.ts` | GET list (runs `sweepDue`), POST `read_all`. |
| `app/api/notifications/[id]/route.ts` | POST acknowledge. |
| `app/api/leave/audit-log/route.ts` | GET the feed (`adminActor()`). |
| `components/hrms/HrmsBell.tsx` | Bell with unread count and panel (50 items), polls every 60 seconds and on `hrms:changed`. |
| `components/hrms/leave/NotificationsScreen.tsx` | Full page (200 items), All and Unread tabs, Okay, Retry, Mark all as read. |
| `components/hrms/leave/AuditLogScreen.tsx` | Filters and table. |

```mermaid
sequenceDiagram
  participant A as Action, one transaction
  participant DB as notifications
  participant Bell as HrmsBell, every 60 s
  participant API as GET notifications
  A->>DB: INSERT per recipient, needs_ack for a cancel
  Bell->>API: poll
  API->>API: sweepDue then listNotifications
  API-->>Bell: items and unread count
  Bell->>API: POST read_all (Mark all as read)
  Bell->>API: POST notifications id (Okay on a needs_ack row)
  API->>DB: acked_at and read_at set
```

```mermaid
flowchart LR
  E["leave_events: one request timeline"] --> F["feed CTE UNION ALL"]
  H["hrms_audit: everything else"] --> F
  F --> W["filters: person, action label, from date, leave id"]
  W --> R["rows, newest first, limit up to 1000"]
  W --> C["COUNT for the total"]
```

---

## 3. Data model

### 3.1 `notifications` (039, 049)

| Column | Type and constraint |
|---|---|
| `id` | BIGSERIAL PRIMARY KEY |
| `user_id` | INTEGER NOT NULL REFERENCES users ON DELETE CASCADE |
| `created_at` | TIMESTAMPTZ NOT NULL DEFAULT NOW() |
| `text` | TEXT NOT NULL |
| `leave_id` | VARCHAR(20) REFERENCES `leave_requests` ON DELETE SET NULL |
| `read_at` | TIMESTAMPTZ (null means unread) |
| `needs_ack` | BOOLEAN NOT NULL DEFAULT FALSE ("a team member cancelled: the TL clicks Okay") |
| `acked_at` | TIMESTAMPTZ |
| `kind` | TEXT (049); `credit_alert` shows a Retry action |

Indexes: `idx_notifications_user (user_id, created_at DESC)`; partial `idx_notifications_unread (user_id) WHERE read_at IS NULL`.

### 3.2 `leave_events` (039)

`id` BIGSERIAL PK; `leave_id` VARCHAR(20) NOT NULL FK `leave_requests` ON DELETE CASCADE; `at` TIMESTAMPTZ DEFAULT NOW(); `actor_user_id` FK users ON DELETE SET NULL (NULL means the system); `event` VARCHAR(30); `text` TEXT NOT NULL; `reason` TEXT. Index `idx_leave_events_leave (leave_id, at, id)`.

### 3.3 `hrms_audit` (035)

`id` BIGSERIAL PK; `ts` TIMESTAMPTZ DEFAULT NOW(); `actor_user_id` FK users ON DELETE SET NULL (NULL means the system); `action` VARCHAR(40) NOT NULL; `target_user_id` FK users ON DELETE SET NULL; `detail` JSONB. Index `idx_hrms_audit_target (target_user_id, ts DESC)`. There is no index on `ts` or on `action`.

### 3.4 Related, not part of the Audit log

`credit_runs` (049) records every credit, holiday, conversion and check run with counts and notes (Credit status screen). `identity_audit` (`lib/users.ts`) records logins, invites, status and role changes portal-wide; People actions write both `identity_audit` and `hrms_audit`.

---

## 4. Core logic and algorithms

### 4.1 Writing notifications

`notify(db, userIds, text, leaveId, needsAck = false)`: de-duplicates `userIds` within the call and inserts one row per user (`INSERT INTO notifications (user_id, text, leave_id, needs_ack)`). Duplicates across calls are not prevented. Always called with the caller's `db` (the transaction), so a notification and its action commit or roll back together; a failing insert rolls the whole action back.

Recipient helper `adminIds(db, exceptUserId?)`: `role = 'admin' AND status = 'active' AND platform_domain <> 'pcg'` minus the excepted user. It exists as three copies (`lib/leave-requests.ts`, `lib/leave-people.ts`, `lib/leave-credits.ts`, the last without the exception argument). `tlOfPerson` gives the TL recipient (active TL on the reporting line as of `CURRENT_DATE`).

### 4.2 Who is notified, when (complete inventory)

| # | Trigger | Code | Recipients | Text (abridged, `<dates>` is the long form of start or `start to end`) | `leave_id` | `needs_ack` |
|---|---|---|---|---|---|---|
| 1 | Admin applies for someone: approved directly | `createOnBehalf` | the person | `<admin> applied leave <dates> for you (<id>) and it was approved` | yes | no |
| 2 | TL applies for someone, needs an admin at once | `createOnBehalf` (`slow`) | active admins except the person; the person | `<TL> applied leave <dates> for <person> (<id>), waiting for you`; `<TL> applied leave <dates> for you (<id>). It is with an admin.` | yes | no |
| 3 | TL applies for someone, normal | `createOnBehalf` | the person | `... for you (<id>). It is in process for 5 minutes.` | yes | no |
| 4 | Window ends, system approves | `finalizeOne` | the person | `Your leave <dates> (<id>) was approved` | yes | no |
| 5 | Window ends, a person must decide | `finalizeOne` | the TL (level `tl` and a TL exists), else admins except the applicant | `<person> applied for leave <dates> (<id>), waiting for you`; on behalf: `<applier> applied leave <dates> for <person> (<id>), waiting for you` | yes | no |
| 6 | Window ends, system rejects | `finalizeOne` | the person | `Your leave <dates> (<id>) was rejected: <note>. Cancel it or send it to your TL before 11:59 pm.` | yes | no |
| 7 | Window ends, request can no longer be processed | `finalizeOne` | the person | `Your leave request <id> was cancelled: <message>` | yes | no |
| 8 | Auto-rejected request passes 11:59 pm IST | `sweepDue` | the person | `Your leave request <id> was cancelled automatically. The days are back in your balance.` | yes | no |
| 9 | Person sends an auto-rejected request up | `sendToTl` | the person's TL when the person is an agent with a TL **and** Permissions lets TLs approve leave (`rulePermsFrom(...).tlApprove`), else admins except the person | `<person> sent <id> for a decision: <reject note>` | yes | no |
| 10 | Person cancels **approved** leave | `cancelRequest` | the person's TL, else admins except the person | `<person> cancelled leave <dates> (<id>)` | yes | **yes** |
| 11 | Last days entered cancel leave | `cancelForExit` | the person; if it had been approved, also the TL or admins except the actor | `Your leave request <id> (<dates>) was cancelled because your last day in the team is <date>.`; `<person>’s approved leave <dates> (<id>) was cancelled: their last day in the team is <date>.` | yes | no |
| 12 | TL forwards | `decideRequest` | admins except the applicant | `<person>'s leave <dates> (<id>) was forwarded to you` | yes | no |
| 13 | Approver rejects | `decideRequest` | the person | `Your leave <dates> (<id>) was rejected by <approver>: <reason>` | yes | no |
| 14 | Approver approves | `decideRequest` | the person | `Your leave <dates> (<id>) was approved by <approver>` | yes | no |
| 15 | TL approval attempt above their level | `decideRequest` | admins except the applicant | `Moved to an admin: <person> is now away N days in a row (<id>)` | yes | no |
| 16 | Permissions change moves a waiting request | `rerouteWaiting` | admins except the applicant, or the TL | `Moved to an admin: the TL can no longer decide this under Permissions (<id>)`; `Moved to the TL: an admin can no longer decide this under Permissions (<id>)` | yes | no |
| 17 | Person stops being an agent | `applyRole` (`lib/leave-people.ts`) | admins except the person | `<person>’s request <id> is now with you: their role changed to <role>.` | yes | no |
| 18 | TL changed in People | `changeTl` | the new TL | `<person> now reports to you.` plus ` N waiting request(s) is/are with you now.` | first waiting request or none | no |
| 19 | Last day has passed, login stopped | `applyDue` | admins except the person | `<person>’s login has stopped: their last day in the team was <date>. They now show under Paid in FnF.` | none | no |
| 20 | Credit check at 9 am IST found gaps | `creditCheck` | every active non-PCG admin (no exception), if Permissions `credit_alerts` is on for the admin role and no unacknowledged `credit_alert` row (any user) was created today | the run note (`Credit check, 9:00 am IST: <day>, N of M credited. <problems> Retry only fills the gaps, so nobody is credited twice.`) | none | no; `kind = 'credit_alert'` (inserted with `INSERT ... (user_id, text, kind)`, not through `notify`) |

Not notified: roster type changes (scheduled, edited, cancelled), extra-day marks, adjustments, cash-outs, LOP conversion, Controls or Permissions changes (other than row 16), a TL being told the outcome of a request they applied for someone, rejection by the system for the TL.

### 4.3 Reading, reading state and acknowledging

- `GET /api/notifications?limit=N`: after the sweep, `listNotifications(db, userId, limit)` selects `id, created_at, text, leave_id, read_at, needs_ack, acked_at, kind` for the caller ordered `created_at DESC, id DESC` with `LIMIT` (the route takes `limit`: a whole number of 1 or more is capped at 200; anything else, including a missing value, is 50; the bell asks for 50, the page for 200) and `unread = COUNT(*) WHERE read_at IS NULL`. If the leave tables are not ready it returns `{ items: [], unread: 0 }`. The sweep runs on every call, so each open tab triggers `sweepDue` every 60 seconds.
- `POST /api/notifications` with `{ action: 'read_all' }`: `UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`. There is no per-item "mark read" and **opening or clicking a notification does not mark it read**; only Mark all as read, or Okay on an acknowledgement row, sets `read_at`.
- `POST /api/notifications/[id]`: `ackNotification` runs `UPDATE ... SET acked_at = NOW(), read_at = COALESCE(read_at, NOW()) WHERE id = $1 AND user_id = $2 AND needs_ack RETURNING id`; no row gives 404 `Notification not found.` One statement, so it is atomic and idempotent (a second Okay is a 404 only if the row was not `needs_ack`; on an already acknowledged row it simply updates `acked_at` again).
- Credit alerts: `needs_ack` is false, so `ackNotification` cannot acknowledge them. `creditCheck` sets `acked_at` and `read_at` on all unacknowledged `credit_alert` rows when a later check passes; the Notifications page then shows "Resolved."

### 4.4 UI behaviour

- **Bell** (`HrmsBell`, prop `allPage` = the menu has the Notifications page): badge with the unread count (`99+` above 99); panel with Mark all as read (disabled at zero unread) and up to 50 items in a scroll area; each item: an unread or read dot, the text, relative time (`ago`), the leave id as a link to `/leave/requests?req=<leave_id>` (always the request, never Approvals), and for `credit_alert` a "Credit status" link; Okay button for an unacknowledged `needs_ack` item; "You acknowledged this." afterwards; empty state "You're all caught up"; "View all notifications" link only when the menu has the Notifications page. No Retry button in the bell. Polls every 60 seconds and on `hrms:changed`, and reloads when opened.
- **Page** (`NotificationsScreen`, route `/leave/notifications`): loads 200; tabs All and Unread with a count; Mark all as read; per row the time in IST (`whenIst ... IST`), a copy-able leave id, Okay for an unacknowledged `needs_ack` row, a **Retry** button on an unacknowledged `credit_alert` (POST `/api/leave/credit-status/retry`; toast says only the missing credits were added), "Resolved." (credit alert) or "You acknowledged this." once `acked_at` is set; the link on the right is chosen by `link()`: `credit_alert` goes to `/leave/credit-status` ("Credit status"), else if the text matches `/waiting for you|waiting for a decision|sent .* for a decision/i` it goes to `/leave/approvals` ("Open in Approvals"), else "View request" to `/leave/requests?req=<id>`; no link when there is no `leave_id`.
- Screens fire `window` event `hrms:changed` after reading or acknowledging so the bell and the Approvals count refresh.
- The page subtitle says "The same messages also come to you on Slack from the HRMS bot." There is no Slack delivery in the HRMS notify path (section 12).

### 4.5 The `leave_events` timeline

`addEvent(db, leaveId, actorUserId, event, text, reason?)` inserts one row. The same code appears in the request detail (`requestDetail` orders `at, id`) and the Audit log. Events (code, label shown in the Audit log, who, where):

| Code | Label | Actor | Written by |
|---|---|---|---|
| `applied` | Applied | the person, or the TL or admin applying | `createRequest`, `createOnBehalf` |
| `in_process` | In process | system | `createRequest`, `createOnBehalf`, `convertLop` (recheck) |
| `edited` | Edited | the person | `editRequest` |
| `sent` | Sent for approval | system (end of window, TL on behalf slow) or the person (`sendToTl`) | `finalizeOne`, `createOnBehalf`, `sendToTl` |
| `forwarded` | Forwarded | the TL | `decideRequest` |
| `moved_up` | Moved up | system (TL approval attempt) or the admin or actor who caused it | `decideRequest`, `rerouteWaiting`, `applyRole`, `changeTl` |
| `moved_down` | Moved to the TL | the admin who changed Permissions | `rerouteWaiting` |
| `approved` | Approved | approver, or admin applying directly | `decideRequest`, `createOnBehalf` |
| `auto_approved` | Auto-approved | system | `finalizeOne` |
| `rejected` | Rejected | approver | `decideRequest` |
| `auto_rejected` | Auto-rejected | system | `finalizeOne` |
| `cancelled` | Cancelled | the person, or the admin who entered the last day | `cancelRequest`, `cancelForExit` |
| `auto_cancelled` | Auto-cancelled | system | `finalizeOne`, `sweepDue` |
| `lop_converted` | LOP converted to leave | system | `convertLop` |
| `reminder` | Reminder sent | never emitted | label only |

### 4.6 `hrms_audit` actions

Written with `audit(actorId, action, targetId, detail, db)` (`lib/roster-server.ts`) or the equivalent local inserts. Target is the person affected (NULL for global changes).

| Action | Label | Written by | Target | `detail` keys | Detail text shown |
|---|---|---|---|---|---|
| `roster_pattern_scheduled` | Roster type scheduled | POST roster assignments | person | `toPattern, start, reason, leaveChanges, net` | generic |
| `roster_pattern_edited` | Roster change edited | PATCH roster assignments | person | `id, toPattern, start, reason, leaveChanges, net` | generic |
| `roster_pattern_cancelled` | Roster change cancelled | DELETE roster assignments | person | `id, reason, leaveChanges, net` | generic |
| `roster_extra_marked` | Extra day marked | POST extra-marks | person | `day, half, reason, credited` | generic |
| `roster_channels_set` | Skills changed | PUT channels | person | `channels` | empty (array dropped) |
| `roster_team_lead_changed` | Team lead changed | reporting-lines route; `changeTl` | person | `from, to, reason` | generic (ids) |
| `control_changed` | Controls changed | `saveControls` (one row per value) | none | `what, old, new, reason[, toppedUp]` | `what: old → new` |
| `holiday_added`, `holiday_deleted` | Holiday added, Holiday deleted | `addHoliday`, `deleteHoliday` | none | `what, old, new, reason, day, credited \| reversed` | `what: old → new` |
| `permission_changed` | Permission changed | `changePermission` | none | `what, old, new, reason, rule, role` | `what: old → new` |
| `adjustment`, `cash_out`, `fnf_payout` | Adjustment, Cash-out, Paid in FnF | `saveAdjustment` | person | `amount, reason, balanceBefore, balanceAfter, payrollMonth` | `+/-amount · <Mon> payroll` |
| `credit_retry` | Credit retry | credit-status retry route | none | `due, done, status` | `done of due credited` |
| `person_added` | Person added | `addPerson` | person | `role, level, tlId, patternId, joinedOn, rehire, credit, reason` | `Added/Rehired as <role> · joins <date> · +x first credit` |
| `role_changed` | Role changed | `changeRole` (immediate), `applyDue` (scheduled, actor NULL) | person | `from, to, on, reason[, scheduled]` | `from → to · from <date>` |
| `role_change_scheduled`, `role_change_edited`, `role_change_cancelled` | Role change scheduled, edited, cancelled | `changeRole`, `cancelRoleChange` | person | `from, to, on, reason` (cancel: `to, on`) | same |
| `last_days_set` | Last days entered | `saveLastDays` | person | `team, org, cancelled (ids), reason` | `Team <d> · Org <d> · N cancelled (exit)` |
| `login_stopped`, `login_on` | Login stopped, Login turned on | `setLogin` | person | `reason` | none |
| `invite_resent` | Invite resent | `inviteTarget` | person | `{}` | none |
| `person_exited` | Login stopped (last day passed) | `applyDue` (actor NULL) | person | `lastDayTeam` | `Last day in the team was <date>` |
| `payroll_pulled` | Payroll report pulled | payroll route | none | `month, afterLock, people, reversals` | `<Mon YYYY> · after the lock \| month so far · N people` |

Not in `hrms_audit`: credit runs (in `credit_runs` and the ledger), roster extra-day credit beyond the audit line, leave decisions (in `leave_events`).

Atomicity: all the above are written inside the action's transaction **except** `roster_team_lead_changed` from `/api/roster/reporting-lines` (separate statements), `payroll_pulled` (plain `query` after the pull row) and `credit_retry` (after the retry completes).

### 4.7 `auditFeed(db, filter)`

1. `codes` = for a chosen action **label**, every code whose label matches (`codesFor`; several codes can share a label); an unknown label becomes `['__none__']` so nothing matches.
2. `feed` CTE: `leave_events e JOIN leave_requests r` giving `(at, actor, code = event, person_id = r.user_id, leave_id, detail = text, reason, j NULL, id)`, `UNION ALL` `hrms_audit` giving `(ts, actor, action, target_user_id, NULL, NULL, detail->>'reason', detail, id)`.
3. Filters: person (`f.person_id`), codes, `from` (`at >= '<from>T00:00:00+05:30'`), leave id (`f.leave_id ILIKE '%<id>%'`; audit rows have no leave id, so they drop out when this is set).
4. Rows: join `users` for the actor (name, role) and the person; `ORDER BY f.at DESC, f.id DESC LIMIT n` (the `id` values of the two tables are mixed, so ties are arbitrary but stable enough).
5. Also a `COUNT(*)` over the same filter (`total`), the `DISTINCT` codes present (`actions`, mapped to labels, de-duplicated, sorted, for the dropdown) and the list of people (`platform_domain <> 'pcg'`, roles agent, tl, quality, by name).
6. Output row: `at`, `who` = `Name (Admin | Team lead | QA analyst | Agent)` or `System`, `action` = `labelOf(code)`, `person`, `leaveId`, `detail` = the event text, or `detailOf(code, j)`, and `reason`.

`labelOf(code)` = `LEAVE_LABELS[code] ?? AUDIT_LABELS[code] ?? Title-cased code with underscores as spaces`. `detailOf` for codes without a special case prints the first four keys whose values are strings or numbers (not `reason`), as `key with spaces: value · ...`.

The same source feeds two smaller views: the Permissions change log (`permissionsLog`: `hrms_audit` where `action = 'permission_changed'`, newest 300) and the Controls change log.

---

## 5. API surface

| Endpoint | Method | Purpose | Guard |
|---|---|---|---|
| `/api/notifications?limit=` | GET | The caller's notifications, newest first, plus unread count; runs `sweepDue` | `leaveActor(['leave:use:access','leave:approve:access'])` |
| `/api/notifications` | POST | `{ action: 'read_all' }` (any other body is a no-op that still returns `{ ok: true }`) | same |
| `/api/notifications/[id]` | POST | Acknowledge a `needs_ack` notification | same |
| `/api/leave/audit-log` | GET | Filters `person` (user id), `action` (label), `from` (date), `leaveId`, `limit` (1 to 1000, default 300); returns `{ rows, total, actions, people }` | `adminActor()` (any admin, no Permissions rule) |
| `/api/leave/credit-status/retry` | POST | Retry (used by the credit alert) | `leaveActor` with either leave skill, role must be `admin` (else 403), then Permissions rule `credit_alerts`; writes the `credit_retry` audit row after the retry (not in a transaction) |

Errors: 400 for bad filters (`Pick a person from the list.`, `Pick a date.`, `A leave ID has letters, numbers and dashes only.`), 404 for a missing or non-acknowledgeable notification, 503 when the tables are missing (audit log), 403 for non-admins.

---

## 6. Security and permissions

- A notification is visible and acknowledgeable only by its `user_id`. `read_all` is scoped to the caller. All three notification routes accept either leave skill, so a TL with only the approve skill gets a bell.
- Notification text can contain names, dates and rejection reasons of other people; recipients are chosen server-side from the data model, not from client input.
- The Audit log is open to every admin (HR, the Sr TL, the Manager) with **no** Permissions rule; non-admins get 403. The page itself has no role check, only the API does. The log exposes who did what and the reasons for every HRMS action including people changes and payroll pulls.
- Audit filters are validated (`asId`, `isIsoDate`, leave id regex `^[A-Za-z0-9-]{1,20}$`, action text capped at 60 characters) and bound as parameters; `limit` is capped at 1000.
- Audit rows cannot be edited or deleted through the product. There is no database-level append-only guard on `hrms_audit` or `leave_events` (only `leave_ledger` has the trigger) [verify].

---

## 7. Concurrency, consistency and idempotency

- Notifications and events are inserted inside the transaction of the action, after the state change, in the same lock scope (TRD-00 4.6); they cannot appear for an action that rolled back.
- `ackNotification` and `read_all` are single statements.
- The credit alert is not atomic: `creditCheck` selects "an unacknowledged `credit_alert` created today" (`created_at::date = CURRENT_DATE`, UTC) and then inserts one row per admin. Two simultaneous checks (cron plus a manual retry) could insert twice; the once-a-day rule uses the UTC date, not IST.
- The sweep runs on every notifications GET; it is idempotent (TRD-02 7).
- `notify` de-duplicates within a call only. An action that notifies the same person from two code paths (for example both a forward and a reroute) produces two rows.

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| `notifications` table missing | `requestsReady` false: notifications GET returns empty; actions fail with 503 or 500 until 038 and 039 are applied | Apply the migrations. |
| `notifications.kind` column missing (049 not applied) | `listNotifications` selects `kind`: generic 500 | Apply 049. |
| A notification insert fails | The action rolls back with it (strict coupling) | Retry the action. |
| Audit insert fails inside a transaction | The action rolls back | Retry. |
| Audit insert fails after the action (reporting-lines route, payroll pull, credit retry) | The action stands without its audit row | Re-run is possible for reporting lines (returns `unchanged`, no audit row) [verify]; otherwise manual note. |
| Audit feed slow | `UNION ALL` scanned three times, no `ts` index | Narrow the filters; add an index on `hrms_audit (ts)` and on `leave_events (at)` if needed. |
| Notification flood | None expected; no retention | None. |

---

## 9. Observability

- The two histories and the ledger are the product's observability: a request's full path is its `leave_events`; balance effects are `leave_ledger` lines with the same `leave_id`; global changes are `hrms_audit`.
- Counts: the Audit log shows "N of total actions" so a truncated list is visible.
- Cron health: `credit_runs` and the credit alert notification (row 20).
- No metrics on notification volume or read rates [verify].

---

## 10. Testing

- No repository unit test targets `lib/leave-audit.ts`, `notify`, `listNotifications` or `ackNotification` (a search of `scripts/*.test.ts` finds none). `scripts/hrms.test.ts` checks that the Notifications menu item appears for each role and Permissions state. `scripts/leave-rules.test.ts` covers the decisions whose notifications are listed in 4.2 but not the notifications themselves.
- Coverage of notification creation, acknowledgement, the Audit log filters and labels, the bell and the pages is by the **external API and browser regression suites** kept outside the repo (TRD-00 10.2). [verify scenarios included]
- Gaps worth adding as pure unit tests: `labelOf` and `codesFor` round trips (every code in `LEAVE_LABELS` and `AUDIT_LABELS`), `detailOf` for each code, and the Notifications page link-selection regex.

---

## 11. Migration and rollout

- Tables: `notifications` and `leave_events` arrive with 039 (after 038), `notifications.kind` with 049, `hrms_audit` with 035.
- The bell appears with the HRMS shell for any user with a leave skill; the Notifications menu item needs Permissions `own` for agent and QA, and `own` or an approving rule for TL (`nav.ts` `needs`); admins always see it.
- Existing rows: none are back-filled. There is no retention job; purging would need a manual or scheduled delete (note `leave_events` rows delete with their request through `ON DELETE CASCADE`, and requests are never deleted).
- The Audit log is available to admins as soon as 038 and 039 exist (`requestsReady`); roster-only deployments have `hrms_audit` but no screen.

---

## 12. Known limitations and open items

1. The Notifications page says messages "also come to you on Slack from the HRMS bot", but no HRMS code sends Slack (or email) for these notifications [verify whether a separate bot exists].
2. Opening a notification does not mark it read; only Mark all as read or Okay does. Unread counts can stay high.
3. The page's link target is chosen by a regex on the notification text; wording changes would silently change links. The bell always links to the request.
4. `needs_ack` is used by one message type only (cancel of approved leave). The TL who applied on behalf, and the TL of a person whose request the system rejected, are not told anything.
5. No notification for roster type changes, extra days, adjustments or cash-outs, LOP conversion, and no notification to the TL when an application they made for someone is decided.
6. No reminders or escalation (`reminder_days` unused, `reminder` label never emitted).
7. `moved_up` is reused for several movements (approval attempt, role change, TL change, Permissions), including cases where the request moves to a TL; the label "Moved up" can then be misleading. `changeTl` does not reset `with_since`.
8. `Audit log` detail for roster actions is raw (`toPattern: 2 · start: ...`, team lead ids, channels dropped); credit runs and the monthly credit itself are not in `hrms_audit`.
9. `hrms_audit` has no index on `ts` or `action`; `auditFeed` scans the union three times; `leaveId` filter is an unindexed `ILIKE`.
10. Credit alert once-a-day uses the UTC date and a non-atomic check.
11. `notifications` has no retention; `adminIds` is duplicated in three files.
12. `payroll_pulled`, `credit_retry` and the reporting-lines audit are written outside the action's transaction.
13. `identity_audit` events for People actions are not shown in the Audit log.
14. The Audit log's Person filter lists only agents, TLs and QA (`role IN ('agent','tl','quality')`, non-PCG), so actions about an admin (for example a role change of an admin) cannot be filtered by person; they still appear unfiltered. Actions with no person (Controls, holidays, Permissions, payroll pulls, credit retries) drop out whenever a person is chosen, and every `hrms_audit` row drops out when a leave ID is entered.
15. The `from` filter and all times use IST (`+05:30`); the audit tie-break `ORDER BY at DESC, id DESC` compares ids from two different tables.
16. Owner [TBD]; API doc file names [TBD].
