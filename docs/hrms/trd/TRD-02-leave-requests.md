# TRD-02 Leave requests

- **Status:** Draft. Retrospective: describes the code as built and live, verified against the repository on 2026-12-17.
- **Owner:** [TBD]
- **Related PRD:** [PRD-02 Leave requests](../prd/PRD-02-leave-requests.md)
- **API doc:** [../api/](../api/) (leave request endpoints; file name [TBD])

Read [TRD-00](TRD-00-platform.md) first for access layers, locks, error handling and IST rules. Human decisions (approve, reject, forward), routing by Permissions and apply on behalf are in [TRD-03](TRD-03-approvals-behalf.md); notifications and audit are in [TRD-04](TRD-04-notifications-audit.md).

---

## 1. Overview and scope

A person (agent, TL or QA; never an admin) applies for leave for a range of dates, with first-half and second-half options at the ends. The request then waits **five minutes** ("In process") during which the person can edit or cancel it. When the five minutes are up, the system checks it against the rules (notice, daily limit, maximum length, who decides) and either approves it, sends it to a person, or rejects it. Days that come from the balance are **held** while a request waits and are taken from the ledger when it is approved. Whatever the balance cannot cover (down to a negative limit) is charged as **LOP** (loss of pay).

In scope: the request state machine, the five-minute window and the sweep, charging (`chargedDays`, `splitLeaveLop`), days away in a row (`stretchDays`), notice, the system decision `decide()`, balance holds, ledger lines written by the lifecycle, cancel and edit, send to TL, cancel for exit, the sweep to Taken, and the personal read models (home, request detail, calendar, statement).

Out of scope: who may act and how a person decides (TRD-03), notification texts and audit rows (TRD-04), credits and LOP conversion, payroll, controls.

Settings the engine reads (`leave_settings`, edited in Controls): `threshold_1`, `threshold_2`, `max_length`, `notice_band_1_length`, `notice_band_1_days`, `notice_band_2_length`, `notice_band_2_days`, `notice_band_3_days` (all eight **required**: if any is missing, empty, not a number or negative, apply stays closed), `negative_limit` (default `-2` if absent), `approval_routing` (JSON `{"agent":{"before":"tl"|"admin","after":"admin"|"tl"}}`), plus `yearly_leave_count` (home page next credit). `threshold_3` and `reminder_days` are stored but not read by the engine.

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave.ts` | `LIVE_STATUSES`, `quarter`, `fmtQ`, `daysBetween`, `dayWeight`, `dayHalf`, `fmtDayLong`. |
| `lib/leave-rules.ts` | Pure engine: `parseRules`, `parseRouting`, `chargedDays`, `splitLeaveLop`, `stretchDays`, `noticeNeeded`, `noticeGiven`, `levelForStretch`, `decide`. (`actionsFor` is TRD-03.) |
| `lib/leave-server.ts` | `leaveReady`, `waitingSupported`, `HELD`, `offCounts`, `balanceOf`. |
| `lib/leave-requests.ts` | `loadRules`, `requestsReady`, `heldOf`, `approvedFullDays`, `limitFor`, `loadPerson`, `tlOfPerson`, `roster`, `validateApplyInput`, `computeRequest`, `addEvent`, `notify`, `getRequest`, `lockApplicant`, `replaceLines`, `createRequest`, `editRequest`, `cancelRequest`, `cancelForExit`, `sendToTl`, `finalizeOne`, `postApproval`, `sweepDue`. |
| `lib/leave-views.ts` | `leaveMe`, `requestDetail`, `calendarFor`, `statementFor`, `payrollWindow`, `nextCreditDate`. |
| `lib/leave-api.ts` | `leaveActor`, `applyInputFrom`, `withLeaveErrors`. |
| `app/api/leave/{me,requests,requests/[id],preview,calendar,statement}/route.ts` | The routes in section 5. |
| `app/api/cron/leave-sweep/route.ts` | Calls `sweepDue` every minute. |
| `components/hrms/leave/{HomeScreen,RequestsScreen,ApplyForm,StatementScreen,MonthCal}.tsx` | The screens (apply form calls preview as the person types). |

State machine overview:

```mermaid
stateDiagram-v2
  direction LR
  state "In process" as InProcess
  state "Pending for approval" as Pending
  state "Auto-approved" as AutoApproved
  state "Auto-rejected" as AutoRejected
  state "Auto-cancelled" as AutoCancelled
  state "Cancelled (exit)" as CancelledExit
  [*] --> InProcess: apply
  InProcess --> InProcess: edit, timer restarts
  InProcess --> Cancelled: person cancels
  InProcess --> AutoApproved: window ends, rules allow
  InProcess --> Pending: window ends, a person must decide
  InProcess --> AutoRejected: window ends, rule broken
  InProcess --> AutoCancelled: window ends, cannot be processed
  Pending --> Approved: approver approves
  Pending --> Rejected: approver rejects
  Pending --> InProcess: person edits
  Pending --> InProcess: all LOP converted, system checks again
  Pending --> Cancelled: person cancels
  AutoRejected --> Pending: person sends it up
  AutoRejected --> Cancelled: person cancels
  AutoRejected --> AutoCancelled: 11:59 pm IST passes
  Approved --> Cancelled: person cancels before start
  AutoApproved --> Cancelled: person cancels before start
  Approved --> Taken: end date has passed
  AutoApproved --> Taken: end date has passed
  InProcess --> CancelledExit: last day entered
  Pending --> CancelledExit: last day entered
  Approved --> CancelledExit: last day entered
  AutoApproved --> CancelledExit: last day entered
```

---

## 3. Data model

### 3.1 `leave_requests` (038, 039, 049)

| Column | Type and constraint | From |
|---|---|---|
| `leave_id` | VARCHAR(20) PRIMARY KEY, `'LV-' \|\| nextval('leave_id_seq')`; sequence `leave_id_seq` starts at 10001 | 038 |
| `user_id` | INTEGER NOT NULL REFERENCES users (no cascade) | 038 |
| `type` | VARCHAR(8) CHECK `leave`,`lop`,`extra`. Code writes `leave` if the leave part is above 0, else `lop`; `extra` is never written | 038 |
| `status` | VARCHAR(24) CHECK one of 11: `Applied`, `In process`, `Pending for approval`, `Approved`, `Auto-approved`, `Rejected`, `Auto-rejected`, `Auto-cancelled`, `Cancelled`, `Cancelled (exit)`, `Taken`. `Applied` is never written | 038 |
| `applied_at` | TIMESTAMPTZ NOT NULL DEFAULT NOW() | 038 |
| `reason` | TEXT | 038 |
| `start_date`, `end_date` | DATE NOT NULL, CHECK `end_date >= start_date` | 038 |
| `start_half`, `end_half` | VARCHAR(6) NOT NULL DEFAULT `full`, CHECK `full`,`first`,`second` | 038 |
| `decided_by_user_id` | INTEGER FK users ON DELETE SET NULL | 038 |
| `source` | VARCHAR(12) DEFAULT `app`; `import` for the go-live load | 038 |
| `window_ends_at` | TIMESTAMPTZ: `applied_at` + 5 minutes, restarted by an edit | 039 |
| `with_level` | VARCHAR(5) CHECK `tl`,`admin`: who it is with while waiting | 039 |
| `with_since` | TIMESTAMPTZ: when it reached that level | 039 |
| `reject_code` | VARCHAR(12) CHECK `short_notice`,`full`,`too_long` | 039 |
| `reject_note` | TEXT, for example "4 people are already off that day" | 039 |
| `cancel_deadline` | TIMESTAMPTZ: 11:59 pm IST on the day it was auto-rejected | 039 |
| `holds_spot` | BOOLEAN NOT NULL DEFAULT TRUE: false for a full-day rejection until someone approves it | 039 |
| `sent_to_tl` | BOOLEAN NOT NULL DEFAULT FALSE | 039 |
| `stretch_days` | INTEGER: days away in a row when decided | 039 |
| `decided_at` | TIMESTAMPTZ | 039 |
| `applied_by_user_id` | INTEGER FK users ON DELETE SET NULL: set when a TL or admin applied for the person | 049 |

Indexes: `idx_leave_requests_user (user_id, start_date)`; partial `idx_leave_requests_due (window_ends_at) WHERE status = 'In process'`; partial `idx_leave_requests_waiting (with_level, with_since) WHERE status = 'Pending for approval'`.

### 3.2 `leave_days` (038)

One line per charged day and kind. `leave_id` FK `ON DELETE CASCADE`; `day` DATE; `kind` CHECK `leave`,`lop`; `half` CHECK `full`,`first`,`second` (the part of the day the request covers); `state` CHECK `upcoming` (default), `taken`, `cancelled`; `charge` NUMERIC(4,2) CHECK `charge > 0 AND charge <= 1`; PRIMARY KEY `(leave_id, day, kind)`. Partial index `idx_leave_days_day (day) WHERE state <> 'cancelled'`. Week-offs inside a block have **no line**. A day can have a `leave` line and an `lop` line (part leave, part LOP). Lines are never deleted while a request lives, except `replaceLines` (edit, finalize) which deletes and re-inserts all lines of one request, and conversion, which deletes or reduces LOP lines.

### 3.3 `leave_events` (039)

`id` BIGSERIAL, `leave_id` FK CASCADE, `at` TIMESTAMPTZ DEFAULT NOW(), `actor_user_id` FK SET NULL (NULL means the system), `event` VARCHAR(30), `text`, `reason`. Index `idx_leave_events_leave (leave_id, at, id)`. Event codes and wording: TRD-04.

### 3.4 `leave_ledger` (038, 049)

Append-only (TRD-00 3.3). Entry types written by the request lifecycle:

| `entry_type` | Amount | Written by |
|---|---|---|
| `Leave approved` | `-leave` (leave part only; LOP lines never touch the balance) | `postApproval`, from `finalizeOne` (auto approve), `decideRequest` (approve), `createOnBehalf` (admin direct) |
| `Leave days given back` | `+amount` | `cancelRequest` (approved leave cancelled before it starts), `cancelForExit` |
| `Pattern change recalculation` | `+/-` | Roster change (TRD-01 4.4) |
| `LOP converted to leave` | `-amount` | `convertLop` (credits, other TRD) |

Other types in the same table (credits, extra day, adjustment, cash-out, FnF, opening balance) are written by other features.

### 3.5 Other tables read

`holidays` is read by the roster and calendar views, **not** by charging. `limits_by_role` (TRD-01 3.6), `roster_*` tables and `reporting_lines` (TRD-01), `users` (status, role, `platform_domain`, `last_day_team`).

---

## 4. Core logic and algorithms

### 4.1 Days and halves

`dayWeight(request, day)` is 1 for a full day and 0.5 for a half. For a one-day request the weight comes from `start_half` (`full` is 1; `first` or `second` is 0.5). For a block the first day uses `start_half`, the last day uses `end_half`, middle days are 1. `dayHalf` gives which half a day covers (a block that starts on the second half covers the `second` half on its first day; a block that ends on its first half covers the `first` half on its last day). `validateApplyInput` allows: two real dates, end not before start, start not in the past (unless applying on behalf), for a single day `startHalf === endHalf`, and for a block `startHalf` of `full` or `second` and `endHalf` of `full` or `first`.

### 4.2 Charging (`chargedDays`, `splitLeaveLop`)

1. `chargedDays(request, isOff, hasType)`: for each date from start to end, skip a day with no roster type (`hasType` false: before the first anchor) or a week-off (`isOff`), otherwise keep `{ day, half, weight }`. **Week-offs are free. A holiday on a working day still costs 1** (holidays are not consulted here). No charged days: 400 `Those days are all week-offs, so there is nothing to apply for.` No roster anchor at all: 409 `You have no roster type yet. Ask your TL.`
2. `available = quarter(balance - held)` where `balance = balanceOf` (ledger sum) and `held = heldOf` (section 4.6).
3. `splitLeaveLop(days, available, negativeLimit)`: `room = max(0, floorQuarter(available - negativeLimit))`. Walk the days **earliest first**; for each, `leave = quarter(min(weight, room))`, `lop = quarter(weight - leave)`, `room = quarter(room - leave)`; emit a `leave` line and an `lop` line when each is above 0.

Worked examples: balance 1.5, limit -2, three full days: `room = 3.5`, all leave. Balance -1.75, limit -2: `room = 0.25`; one full day becomes 0.25 leave plus 0.75 LOP. A pure LOP result (room 0) is a `type = 'lop'` request. Rounding is always to quarters; `floorQuarter` uses `Math.floor(n * 4 + 1e-9) / 4`.

### 4.3 Days away in a row (`stretchDays`)

Inputs: the request's **full-day** dates, the person's approved full days (live statuses, lines not cancelled, `SUM(charge) >= 1` per day, excluding this request), and `isOff`. A date counts as "away" if it is in the request, already-approved full-day leave, or a week-off. For each request day not yet seen, extend backwards and forwards while the neighbouring day is away; the stretch length is the number of calendar days in that run; the answer is the longest run. **Half days break a stretch** and a request with only half days returns 0, which `computeRequest` turns into 1 (`stretchEff = stretch || 1`). `computeRequest` also returns `run` (`from`, `to`) and `runParts` (consecutive segments labelled `This request`, `Approved leave`, `Week-off`) for the apply screen.

### 4.4 Notice

`noticeNeeded(stretch, rules)`: with `s = max(1, stretch)`: `s <= b1Len` gives `b1Days`; `s <= b2Len` gives `b2Days`; else `b3Days`. `noticeGiven(startDate, appliedDate)` is whole calendar days between the IST applied date and the start date (negative if the start is in the past). Notice is checked only when `leave > 0`: a pure LOP request has no notice check.

### 4.5 The system decision `decide()` (`lib/leave-rules.ts`)

Order of the rules, first match wins for rejections:

1. **Short notice:** `leave > 0 && given < needed` gives `reject` with code `short_notice` and note `<This leave | Being away N days in a row> needs X day(s) notice and you gave Y`.
2. **Full day:** any `fullHalves` (a day and half where the number of other people of the same role already off is at least the limit) gives `reject` code `full`, note naming the worst day (highest count, then earliest): `N person is / people are already off on <day>, <half> half`.
3. **Too long:** `stretch > maxLength` gives `reject` code `too_long`, note `N days away in a row is longer than the maximum of M`.
4. **Who decides** (`route` or `auto_approve`):
   - `hasTl = applicantHasTl && perms.tlApprove` (a TL who may not approve leave decides nothing).
   - `byStretch = levelForStretch`: `stretch > threshold2` gives `tl` only if `hasTl && perms.tlAboveT2`, else `admin`; `stretch > threshold1` gives `tl` if `hasTl`, else `admin`; otherwise none.
   - `adminBefore = hasTl && routingBefore === 'admin'`; `tlAfter = hasTl && routingAfter === 'tl'`; `level = (byStretch === 'tl' && adminBefore) ? 'admin' : byStretch`.
   - Any LOP (`lop > 0`): `level ??= (hasTl && !adminBefore ? 'tl' : 'admin')`: **part LOP always needs a person**.
   - `startDate <= appliedDate` (the leave starts today or earlier, judged on the IST date the request was made): if `tlAfter`, `level ??= (adminBefore ? 'admin' : 'tl')`, else `level = 'admin'`. Otherwise stricter wins.
   - `level === null` gives `auto_approve` ("N days away in a row, up to threshold1: the system approves it"); else `route` to that level with a text reason.

`applicantHasTl` is true only for role `agent` with an active TL on the reporting line (`tlOfPerson`); TLs and QA have none, so their requests go to an admin when a person must decide.

### 4.6 Holds and balance

- **Held days** = `SUM(charge)` of `leave`-kind, non-cancelled lines of the person's requests in `HELD_STATUSES` (`In process`, `Pending for approval`, `Auto-rejected`). They reduce what can be used (`available = balance - held`) but are not in the ledger until approval.
- `balanceAfter = quarter(available - leave)` is shown on the apply screen.
- **Approval** posts one `Leave approved` ledger line for the leave part (`postApproval`: skipped when `leave <= 0`), with `created_by_user_id` the approver (the person themselves for an auto approval).
- **Cancel of approved leave before it starts** posts `Leave days given back` for the leave part.
- **Reject, auto-cancel, cancel of waiting requests:** lines are set to `cancelled`; no ledger line because none was posted.
- `Taken` is a status and a line state only; it changes no balance.

### 4.7 `computeRequest` (the pipeline behind preview, save, and decision)

`computeRequest(db, userId, input, { appliedAt, excludeLeaveId?, deciding?, behalf? })` returns a `Preview`:

1. Load the person; they must be `active` and in `APPLY_ROLES` (agent, tl, quality), else 403 `Leave is for agents, team leads and QA.`
2. If `users.last_day_team` is set and not `deciding`: the person cannot apply (403 `Your last days are entered, so you can’t apply for new leave.`); with `behalf`, leave must end on or before the last day (400).
3. Load rules (`loadRules`); if any required setting is missing, 409 `Leave rules aren’t set up yet (<keys>). Ask an admin.`
4. `appliedDate = toIstDate(appliedAt)`; `validateApplyInput`; for behalf with a past start, `isPayrollLocked(start, appliedAt)` blocks dates in a locked payroll month.
5. Clash check: any request of the person in `SPOT_STATUSES` (live, In process, Pending, Auto-rejected), other than `excludeLeaveId`, overlapping the dates gives 409 `You already have a request on those dates (<id>).`
6. Roster, charged days, balance and held, `splitLeaveLop`, approved full days, stretch, run.
7. Daily limit: skipped for admin behalf and for roles other than agent and tl. `offCounts(db, role, days, userId, waiting = true, before?)` counts **distinct other active people of the same role** off per `day|half` (a full day counts in both halves), including requests still waiting (a full-day rejection holds no spot: `holds_spot OR status <> 'Auto-rejected'`). When `deciding`, `before = { appliedAt, leaveId }` restricts waiting requests to those made earlier (`(applied_at, leave_id) < (...)`), because requests are decided in the order they were made; live requests always count. A half is full when `count >= limit`.
8. `decide(...)` (4.5), then the behalf overrides (TRD-03), then `deciderText` and `lopWarning` for the screen.

The preview endpoints call it with `appliedAt = now` and take no lock. The same function runs again at decision time under the decision lock, so the final outcome can differ from the preview if the balance, limit or rules moved.

### 4.8 Apply (`createRequest`)

1. Reason required and at most 500 characters.
2. `SELECT 1 FROM users ... FOR UPDATE` (one person at a time; no advisory lock).
3. `computeRequest` with `appliedAt = now` (throws for rule or input failures).
4. `leave_id = 'LV-' || nextval('leave_id_seq')`.
5. Insert status `In process`, `window_ends_at = now + 5 minutes`, `source = 'app'`, `type = leave | lop`; `replaceLines` with the split lines; events `applied` (with the reason) and `in_process` (`In process for 5 minutes. You can still edit or cancel it.`).

Nothing else happens yet: no decision, no notification, no ledger line.

### 4.9 The five-minute window and the sweep (`sweepDue`, `finalizeOne`)

`sweepDue(withTx, plain)`:

1. Loop: select up to 20 ids `WHERE status = 'In process' AND window_ends_at <= NOW() ORDER BY applied_at, leave_id`. For each, in **its own transaction**: take `727001`, read status before, `finalizeOne`, read status after; count progress. Repeat until none are due or a pass makes no progress.
2. Expire: select `Auto-rejected` requests with `cancel_deadline < NOW()`; per request, `lockApplicant`, re-read `FOR UPDATE`, cancel lines, set `Auto-cancelled`, event `auto_cancelled` ("Auto-cancelled: nothing was chosen by 11:59 pm IST. The days are back in the balance."), notify the person.
3. Mark taken: `UPDATE leave_requests SET status = 'Taken' WHERE status IN ('Approved','Auto-approved') AND end_date < today(IST)`, then `UPDATE leave_days SET state = 'taken'` for `upcoming` days before today of requests in Approved, Auto-approved or Taken.

`finalizeOne(db, leaveId)`: `lockApplicant`, request `FOR UPDATE`; return unless still `In process` and `window_ends_at` has passed. Recompute with `computeRequest(... appliedAt = r.applied_at, excludeLeaveId, deciding = true, behalf = r.applied_by_user_id ? 'tl' : undefined)`. If it throws an `HttpError` with status other than 403 (rules or dates no longer valid): cancel lines, set `Auto-cancelled`, event and notify the person with the message. A 403 is rethrown. Otherwise `replaceLines` (the split can change if the balance moved during the five minutes) and:

| Decision | Result |
|---|---|
| `auto_approve` | status `Auto-approved`, `stretch_days`, `decided_at`; `postApproval`; event `auto_approved`; notify the person |
| `route` | status `Pending for approval`, `with_level`, `with_since`, `stretch_days`; event `sent`; notify the TL (level `tl` and a TL exists) or every active admin except the applicant |
| `reject` | status `Auto-rejected`, `reject_code`, `reject_note`, `cancel_deadline = endOfDayIST(today)`, `holds_spot = (code <> 'full')`, `stretch_days`; event `auto_rejected`; notify the person |

Another way back into `In process` exists outside this module: `convertLop` (`lib/leave-credits.ts`), when new balance turns **all** the LOP of a `Pending for approval` request into leave and the request had gone to the TL only because of LOP (`with_level = 'tl'`, not `sent_to_tl`, and an earlier `sent` event whose text contains "LOP"), sets it back to `In process` with `window_ends_at` one second in the past, clears `with_level` and `with_since`, writes an `in_process` event ("All of the LOP turned into leave, so the system checks the request again.") and lets the next sweep decide it again with `finalizeOne`. The "sent because of LOP" test is a text match on the event.

An auto-rejected request stays holding its days (and its spot, unless rejected as full) until 11:59 pm IST. The person can cancel it, or send it to a person (`sendToTl`).

### 4.10 Edit, cancel, send to TL, cancel for exit

- **`editRequest(db, id, userId, input, reason)`:** users row lock; request must be the person's and in `In process` or `Pending for approval` (409 `This request can’t be edited any more.`); recompute with `appliedAt = now`, `excludeLeaveId`; `UPDATE` back to `In process`, new dates, halves, reason, type, `applied_at = now`, `window_ends_at = now + 5 min`, and clear `with_level`, `with_since`, `sent_to_tl`, `reject_*`, `holds_spot = TRUE`; `replaceLines`; event `edited`. The request **loses its place in the queue** (new `applied_at`). `applied_by_user_id` is not cleared.
- **`cancelRequest(db, id, userId, reason?)`:** users row lock; allowed in `HELD_STATUSES`, or Approved/Auto-approved with `start_date > today`. 409 `Leave that has started or passed needs an admin to approve the cancel. That isn’t available yet.` for approved leave that has started; 409 `The leave date has come, so only an admin can decide this request.` for Pending with start today or earlier; 409 `This request can’t be cancelled.` otherwise. Effects: lines cancelled; `status = 'Cancelled'`, `with_level = NULL`, `decided_at`; if it was approved and the leave part is above 0, ledger `Leave days given back`; event `cancelled`; if it was approved, notify the person's TL (or admins except the person) with `needs_ack = TRUE`.
- **`sendToTl(db, id, userId, reason?)`:** only `Auto-rejected` (409 `Only an auto-rejected request can be sent to your TL.`). Level is `tl` when the person is an agent with a TL and Permissions `approve_reports` is on for TLs, else `admin`. Sets `Pending for approval`, `with_level`, `with_since = NOW()`, `sent_to_tl = TRUE`, `cancel_deadline = NULL`; event `sent`; notify the TL or admins. `holds_spot` is not changed.
- **`cancelForExit(db, id, actorUserId, lastDay, reason)`:** called by the People flow when last days are entered. For requests in `In process`, `Pending for approval`, `Approved`, `Auto-approved` whose `end_date > lastDay`: set `upcoming` lines to `cancelled`, status `Cancelled (exit)`, give back the upcoming leave if it was approved, event and notifications (person; TL or admins if it had been approved). Days already `taken` stay taken. Note it cancels all remaining `upcoming` days, including future days that fall on or before the last day [verify intent].

### 4.11 Read models

- **`leaveMe`** (home): `ready`, rules state, `balance`, `held`, `available`, up to 5 upcoming requests (live, In process, Pending, `end_date >= today`), up to 3 In process, `lopMonth` (LOP in the current payroll window 25th to 24th: approved and waiting), `nextCredit` (`nextCreditDate(today)` = the 1st of next month; amount `yearly_leave_count / 12` if set), the next 3 holidays that fall on a working day, a scheduled roster change, and `needsAction` (Auto-rejected requests with their deadline).
- **`requestDetail(db, id, viewer)`:** visible to the owner, the person's TL (agents only), or any admin, else null (404). Returns the request, per-day breakdown (`leave`, `lop`, `leave+lop`, `weekoff`, `cancelled`, `none`), the event timeline (`ORDER BY at, id`) with actor names, `ownerActions` (`edit`: In process or Pending; `cancel`: held status except Pending with start today or earlier, or live with start after today; `sendToTl`: Auto-rejected) and, for a TL or admin viewing a Pending request, `approver` (TRD-03).
- **`calendarFor(db, userId, month)`:** per day: week-off, has type, holiday, own leave (`leave`, `lop`, `pend`, `taken` with halves) and whether each half is full for the person's role (counts include waiting requests; nobody is named).
- **`statementFor(db, userId)`:** ledger newest first, `LIMIT 300`, with a running balance computed over the person's whole ledger by `SUM(amount) OVER (ORDER BY entry_at, id)` before the limit, so every shown row has the true balance; `entry_at` formatted in `Asia/Kolkata`; plus `balance`, `held` and `heldRequests` (the requests the held days belong to).
- **`GET /api/leave/requests`:** the person's requests newest first (limit 200, optional `status`), with leave and LOP totals (cancelled lines still counted for Cancelled, Auto-cancelled, Cancelled (exit) and Rejected requests) and `tl_name`.

---

## 5. API surface

| Endpoint | Method | Purpose | Guard |
|---|---|---|---|
| `/api/leave/me` | GET | Home data; runs `sweepDue` first | `leave:use:access` or `leave:approve:access` |
| `/api/leave/requests` | GET | My requests (runs sweep) | `leave:use:access` |
| `/api/leave/requests` | POST | Apply (`start`, `startHalf`, `end`, `endHalf`, `reason`) | `leave:use:access` |
| `/api/leave/requests/[id]` | GET | Request detail and timeline (runs sweep) | either skill; owner, TL or admin |
| `/api/leave/requests/[id]` | PATCH | Edit while In process or Pending | `leave:use:access` |
| `/api/leave/requests/[id]` | POST | `{ action: 'cancel' \| 'send_to_tl', reason? }` | `leave:use:access` |
| `/api/leave/preview` | POST | What a request would do (`excludeLeaveId` when editing) | `leave:use:access` |
| `/api/leave/calendar?month=YYYY-MM` | GET | Apply calendar for the month | `leave:use:access` |
| `/api/leave/statement?userId=` | GET | Balance statement: own, or someone's with `see_team` or `see_everyone` | either skill |
| `/api/roster/statement?userId=` | GET | Same read model from the roster | roster view (TRD-01) |
| `/api/cron/leave-sweep` | GET | Run `sweepDue` | `CRON_SECRET` |

Approvals, apply on behalf and decisions are in TRD-03.

---

## 6. Security and permissions

- `leaveActor('leave:use:access')` requires an active CX user whose role is agent, tl or quality and whose Permissions rule `own` is on; admins cannot apply for themselves. `behalf` routes are separate (TRD-03).
- A request is visible to its owner, to the person's TL and to admins. Edit, cancel and send to TL always check `r.user_id === userId` (404 otherwise).
- Statements: own statement needs `own`; another person's needs `see_team` (TL, and the target must be on that TL's team by `canSeeBalance`) or `see_everyone` (admin).
- Reasons are required for apply and edit (400 `A reason is required.`) and capped at 500 characters.
- All SQL is parameterised; status lists are bound as arrays.

---

## 7. Concurrency, consistency and idempotency

- **Per person:** apply, edit, cancel and send-to-TL lock the person's `users` row. A decision, the sweep and LOP conversion take `727001`, then the applicant's `users` row (`lockApplicant`), then the request row (TRD-00 4.6).
- **Authority:** the final daily-limit and balance check is the one in `finalizeOne` under `727001`. Apply and preview numbers are advisory; a request can still be auto-rejected or split differently at the end of the window.
- **Order of service:** `sweepDue` orders by `applied_at, leave_id`, and `offCounts(before)` ignores waiting requests made later, so two people competing for the last spot are served in the order they applied. The tie-break compares `leave_id` as text, so `LV-100000` sorts before `LV-99999`; it matters only for identical `applied_at`.
- **Idempotency:** `finalizeOne` returns unless the request is still `In process` and due, so running the sweep from the cron, page loads and several browsers at once is safe. Expiry and Taken are guarded by status. Approval posts exactly one ledger line per approval; a request cannot be approved twice because `decideRequest` rechecks `Pending for approval` after the lock.
- **Edit versus window:** an edit restarts the window with a new `applied_at`; a sweep that selected the id earlier re-reads the row under lock and sees a future `window_ends_at`, so it skips it.

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Rules not set in Controls | Apply, preview and finalize 409 `Leave rules aren’t set up yet (...)` | Set the eight numbers in Controls. |
| Migration 049 or 052 missing | `REQ_COLS` selects `applied_by_user_id`, `computeRequest` selects `users.last_day_team`: generic 500; `requestsReady` still says ready | Apply 049 and 052. |
| Rules or dates invalid at decision time | Request becomes `Auto-cancelled` with the message; person notified | Apply again. |
| `finalizeOne` throws 403 (person no longer active or role not allowed) or any other error | The error leaves `sweepDue` (no per-request try/catch): the whole sweep fails, and because a 403 is an `HttpError` every request or page load that sweeps answers that 403 text to whoever triggered it. The stuck request is first by `applied_at`, so it is tried first again each time [verify starvation of later requests]. | Fix the person's status (for example turn the login on again) or the data; there is no admin cancel for an In process request [verify]. |
| Deadline missed on an auto-rejected request | Cancelled by the next sweep after 11:59 pm IST | Person applies again. |
| Browser closed during the window | Nothing needed; the cron or any load decides it | None. |
| Cron down | Pages that sweep decide due requests on load; Taken marking waits | Restore the cron. |
| Concurrent decision | 409 `This request changed, please refresh.` | Refresh. |

---

## 9. Observability

- Every state change writes a `leave_events` row (`applied`, `in_process`, `edited`, `sent`, `auto_approved`, `auto_rejected`, `auto_cancelled`, `cancelled`, and the decision events in TRD-03), visible as the request timeline and in the Audit log.
- Ledger lines carry `leave_id`, description and `created_by_user_id`, visible on the Statement.
- Cron response `{ ok, decided, cancelled, taken }`; route errors logged with `console.error`.
- `reject_code` and `reject_note` are stored on the request; `stretch_days` records the stretch used for the decision.

---

## 10. Testing

| Test file | Covers |
|---|---|
| `scripts/leave-rules.test.ts` | `parseRules` (every setting must exist, nothing defaulted); `chargedDays` (week-offs free, holiday on a working day costs 1, half days 0.5); `splitLeaveLop` (docs example, earliest days first); `stretchDays` (docs example, half days break, week-offs count only when touching); notice bands; `decide` order (short notice, full, too long, then who decides) and levels; pure LOP request has no notice check but needs a person; `endOfDayIST`; routing parsing and the before/after routing cases; skill and migration 039 agreement. |
| `scripts/leave.test.ts` | Quarter-day weights and halves; reconcile (shared with roster); cell kinds. |
| `scripts/hrms.test.ts` | `payrollWindow` and `nextCreditDate` agree on the 25th to 24th rule; wording helpers. |

Not covered by repository tests: SQL, the sweep, locks and the routes. Covered by the external API and browser regression suites (TRD-00 10.2): apply, the five-minute window, decisions, cancel and edit, statements. [verify scenarios included]

---

## 11. Migration and rollout

1. Apply 038, then 039, then 049 (adds `applied_by_user_id`, `credit_key`, `notifications.kind`, `reason`), then 052 (adds `users.last_day_team`). The code needs all four even though the readiness check names two.
2. Set the eight required settings in Controls before opening apply. Until then the apply screens return the rules message.
3. Grant `leave:use:access` to the agent, TL and QA personas in Settings > Skills (039 grants it to admin only; TL gets approve). People need `own` on in Permissions.
4. Go-live load: `scripts/import-leave.ts` (sheets Balances, Leaves, Holidays; preview by default; `--apply`; once) writes opening balances, future leave with `source = 'import'`, and holidays through `buildLoad` in `lib/leave-import.ts`.
5. Schedule the two crons (TRD-00 4.10). The sweep also runs on page loads, so the system is correct without the cron, only slower to mark Taken and to expire.

---

## 12. Known limitations and open items

1. `requestsReady` and the `MISSING` message mention 038 and 039 only (TRD-00 section 12).
2. `type = 'extra'`, status `Applied` and `leave_requests.source` values other than `app`/`import` are unused.
3. `holds_spot` is not reset when a rejected-as-full request is sent to a person; it becomes true on approval (`decideRequest`).
4. After `editRequest` of a request that a TL applied on behalf, `applied_by_user_id` persists, so `finalizeOne` still treats it as behalf `tl` [verify intent]. Approver notifications about a Pending request are not retracted when the person edits it back to In process.
5. The sweep has no per-request error isolation (section 8).
6. `cancelForExit` cancels all `upcoming` lines of a spanning request (4.10) [verify].
7. Cancel is owner-only (`r.user_id !== userId` gives 404): no TL or admin endpoint cancels someone else's request. Approved leave that has started cannot be cancelled in the product ("That isn’t available yet").
8. `reminder_days` and the `reminder` event label exist but nothing sends reminders or escalates a request that waits too long.
9. `threshold_3` is stored but unused (`above_t3` and the `from_date` cells are not live for TLs vs Manager roles).
10. The cancel notification for an approved request (and `cancelForExit`) calls `tlOfPerson` without the `role === 'agent'` guard that `computeRequest`, `sendToTl` and `approverContext` apply, so a TL or QA cancel goes to a reporting-line TL if one exists.
11. `leave_id` text ordering at 99999 to 100000 (section 7).
12. Statement pagination: `LIMIT 300`, no cursor.
13. The LOP-conversion recheck (4.9) identifies a request that waited only for LOP by matching the text of its `sent` event, which breaks silently if that wording changes.
14. Owner [TBD]; API doc file name [TBD].
