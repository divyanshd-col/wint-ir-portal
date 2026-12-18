# Notifications: the bell, the full page, what triggers a message and acknowledge

> Retrospective PRD. It describes what is built and live in the Wint IR Portal HRMS (verified in code on 2026-12-17), not a plan. Where the reason for a decision is not written down in code comments or the design prototype, it is marked **Inferred from the design — confirm**. The requests that cause most messages are in PRD-02, PRD-03 and PRD-04.

---

## 1. Problem Statement

### Summary

Leave moves through states without the person doing anything: the system approves or rejects after five minutes, a TL decides later, a request is cancelled automatically at 11:59 pm. Notifications tell the right person when something needs them or has happened. In the build these are in-app messages only: a bell in the top bar with an unread count, a full Notifications page with All and Unread tabs, and an "Okay" acknowledgement for the few messages that must be seen (a team member cancelled approved leave).

### Problem

**What is the problem?**

Several outcomes happen while the person is not looking at the screen (five-minute decision, auto-rejection with an 11:59 pm deadline, a TL's decision, a move to another approver). Without a message, people would miss that a request needs action before the deadline, and approvers would not know a request is waiting. Inferred from the design — confirm: the prototype's notification fixtures (approved, rejected, "waiting for you", reminders, "cancelled their leave" with Okay) show these as the key moments.

**Why are we picking this?**

A single notifications stream is the cheapest way to close the loop for every actor in the flow (applicant, TL, admin), and it gives TLs an explicit "I have seen this" step for cancellations of approved leave, which affect staffing. Inferred from the design — confirm.

**Why are we prioritizing this now?**

The five-minute window and the auto-reject-then-cancel deadline create time-boxed actions ("Cancel it or send it to your TL before 11:59 pm"), which only work if the person is told. The prototype also promised the same messages on Slack; that part is not built (see Open questions).

---

## 2. Objective

Every person who needs to act, or who is affected, on a leave event gets a clear, accurate message in the portal within a minute, can see unread versus read, can open the related request, and can acknowledge the messages that need it.

### Non-goals

- Slack, email or push delivery. The Notifications page still says messages "also come to you on Slack from the HRMS bot", but no Slack code exists for HRMS notifications.
- Reminders ("Reminder: ... moves up ..."). Nothing generates them (PRD-03).
- Per-notification read, delete, snooze, filters by type, preferences or mute.
- Notifying on roster changes (by design the roster dialog says the person "isn’t sent a message") or on edits of a request.
- Retention or clean-up of old notifications.
- Real-time delivery (push or websocket). The bell polls.

---

## 3. Success Metrics

All targets are **Proposed — confirm with team**. No product analytics exist for the HRMS yet, so every current value is "Not measured yet". The `notifications` table already holds `created_at`, `read_at` and `acked_at`, so some metrics can be computed without new tracking; note that `read_at` is only set by "Mark all as read" or an Okay, so it measures when a person cleared the list, not when they saw a message.

| Metric | Current | Target | Notes |
|---|---|---|---|
| **Primary:** share of messages that need an Okay (a team member cancelled approved leave) that are acknowledged within 1 working day | Not measured yet | 90% (Proposed — confirm with team) | `acked_at` minus `created_at` for rows with `needs_ack`. |
| Guardrail: p95 unread messages per person (noise and missed-message check) | Not measured yet | Under 20 (Proposed — confirm with team) | Admins receive every routed request, forward and move-up, so volume grows with team size. |
| Guardrail: requests that reach Auto-cancelled at 11:59 pm after the person was notified of the rejection | Not measured yet | Under 5% of auto-rejected requests (Proposed — confirm with team) | If high, the in-app message is not enough (supports adding Slack). Join `leave_requests` to `notifications`. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]` (prototype source: `page-notifs.jsx`, `shell.jsx` NotificationPanel, `data.jsx` NOTIFS).

### Entry points

- **Bell** in the HRMS top bar (every HRMS page).
- Menu item "Notifications" (`/leave/notifications`) in the "Me" group for agents, QA, TLs and admins.
- Links from messages to the request, to Approvals and to Credit status.

### Bell panel

- Icon button, label "Notifications, N unread", badge with the unread count ("99+" above 99).
- Panel titled "Notifications" with **Mark all as read** (disabled when nothing is unread). Closes on outside click or Esc.
- Up to 50 messages, newest first: an unread/read dot, the text, a relative time ("Just now", "n min ago", "n h ago", "n d ago"), the leave ID as a link to the request (and "Credit status" for credit alerts).
- Messages that need an acknowledgement show an **Okay** button until clicked; afterwards "You acknowledged this."
- Empty: "You're all caught up" with "New messages show here."
- Footer link "View all notifications ›" (shown when the person's menu has the page).
- Refreshes every 60 seconds, when the panel is opened, and whenever another screen signals a change (`hrms:changed`).

### Full page: Notifications

- Header "Notifications", sub "The same messages also come to you on Slack from the HRMS bot." (see Open questions: not true today).
- Tabs **All** and **Unread** (with the unread count); button **Mark all as read**.
- Up to 200 messages. Each row: dot, text (bold when unread), "<date> · <time> IST", the copyable leave ID, **Okay** (needs acknowledgement), **Retry** (credit alerts), "You acknowledged this." or "Resolved." (credit alert), and a link: "Open in Approvals ›", "View request ›" or "Credit status ›".
- Empty: "You’re all caught up" (All) or "No unread notifications" (Unread), body "New messages about your requests show here and on Slack."
- Error: "Couldn’t load your notifications", body "Something went wrong on our side. Try again in a moment." with retry.
- Retry toast: "Retry done. Only the missing credits were added, nobody is credited twice."

### What triggers a message (as built)

| When | Who is told | Text (names and dates filled in) | Needs Okay |
|---|---|---|---|
| Five minutes up, auto-approved | The person | "Your leave <dates> (<id>) was approved" | No |
| Five minutes up, needs a person | The person's TL, or all active admins if no TL or the level is admin | "<Name> applied for leave <dates> (<id>), waiting for you" | No |
| Five minutes up, auto-rejected | The person | "Your leave <dates> (<id>) was rejected: <reason>. Cancel it or send it to your TL before 11:59 pm." | No |
| 11:59 pm passes on an auto-rejected request | The person | "Your leave request <id> was cancelled automatically. The days are back in your balance." | No |
| Request could not be processed after the five minutes | The person | "Your leave request <id> was cancelled: <reason>" | No |
| Person sends an auto-rejected request up | Their TL, or admins | "<Name> sent <id> for a decision: <reason the system gave>" | No |
| Approver approves | The person | "Your leave <dates> (<id>) was approved by <approver>" | No |
| Approver rejects | The person | "Your leave <dates> (<id>) was rejected by <approver>: <reason>" | No |
| TL forwards | All active admins (not the applicant) | "<Name>'s leave <dates> (<id>) was forwarded to you" | No |
| TL tries to approve something that grew past their level | All active admins | "Moved to an admin: <Name> is now away N days in a row (<id>)" | No |
| Permissions change leaves a waiting request with a blocked holder | The new holder (admins, or the TL) | "Moved to an admin: the TL can no longer decide this under Permissions (<id>)" or "Moved to the TL: an admin can no longer decide this under Permissions (<id>)" | No |
| Person cancels approved leave | Their TL, or admins if none | "<Name> cancelled leave <dates> (<id>)" | **Yes** |
| Last day entered, request runs past it | The person; and the TL or admins if it was approved | "Your leave request <id> (<dates>) was cancelled because your last day in the team is <date>." / "<Name>’s approved leave <dates> (<id>) was cancelled: their last day in the team is <date>." | No |
| Admin applies for someone (direct) | The person | "<Admin> applied leave <dates> for you (<id>) and it was approved" | No |
| TL applies for someone (normal) | The person | "<TL> applied leave <dates> for you (<id>). It is in process for 5 minutes." | No |
| TL applies for someone (goes to admin) | All active admins (not the person); and the person | "<TL> applied leave <dates> for <Name> (<id>), waiting for you" / "... It is with an admin." | No |
| A person's TL changes (People page) | The new TL | "<Name> now reports to you. N waiting request(s) is/are with you now." | No |
| A person's role changes with requests waiting | Admins | "<Name>’s request <id> is now with you: their role changed to <Role>." | No |
| Last day passes | Admins | "<Name>’s login has stopped: their last day in the team was <date>. They now show under Paid in FnF." | No |
| Daily credit check at 9:00 am IST finds gaps | All active admins (if Permissions `credit_alerts` is on for admin), once per day while unresolved | "Credit check, 9:00 am IST: <date>, n of m credited. <problems> Retry only fills the gaps, so nobody is credited twice." | No (has Retry; resolved when a later check passes) |

Not notified at all: submitting or editing a request, a roster type change, an extra day marked, a permission or control change, a monthly credit succeeding.

### States

| State | What the user sees |
|---|---|
| Loading (page) | Loading rows. |
| Bell fetch fails or offline | Bell keeps what it showed. |
| Tables not ready | Bell shows nothing and zero unread. |
| No permission for leave | Bell and page return 403; bell stays empty. |

---

## 5. Tech Requirements

### Behaviour table

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Who gets a bell | Agent, TL, QA, admin | `GET /api/notifications` requires skill `leave:use:access` or `leave:approve:access` (admin always) and an active CX user. | Someone with only Roster access gets 403 and a silent empty bell. |
| Storage | System | Table `notifications`: id, user_id (cascade on user delete), created_at, text, leave_id (set null if request is deleted), read_at, needs_ack, acked_at, kind. Indexes on user and created_at, and on unread. | `kind` is null for leave messages and `credit_alert` for credit alerts. Text is stored as written and not updated later (a renamed person keeps the old name in old messages). |
| Creating a message | System | `notify(db, userIds, text, leaveId, needsAck)` inserts one row per distinct recipient. It runs inside the same transaction as the action that caused it. | If the notify insert fails, the whole action (approve, cancel, etc.) rolls back. Messages are never created for an action that did not commit. |
| Who "the TL" and "admins" are | System | TL = the person's current active reporting-line TL. Admins = active users with role admin, not PCG, excluding the applicant or actor where the code excludes them. | If a person has no active TL, TL messages go to all admins. Requests from TLs and QA are routed to admins, because only agents are routed to a TL. |
| List | Person | Returns the person's messages newest first and the total unread count (over all their messages, not just the page). Default 50; `?limit=` up to 200. | Always filtered by the signed-in user id. Bell uses 50, page uses 200. Older messages cannot be seen. |
| Time-based messages | System | The list call runs the sweep first, so messages for decisions that were due are created at poll time. | Also generated by the one-minute cron. |
| Mark all as read | Person | `POST /api/notifications` with `{ "action": "read_all" }` sets `read_at` on all of the person's unread messages. | Any other body returns ok and does nothing. There is no per-message read and no way to mark unread. |
| Acknowledge | Person | `POST /api/notifications/[id]` sets `acked_at` and `read_at` for a message that belongs to the person and has `needs_ack`. | 404 "Notification not found." for a bad id, someone else's message, or one without `needs_ack`. A second click overwrites `acked_at`. Acknowledging triggers no other action. |
| Unread badge | Person | Count of rows with no `read_at`; shown as 99+ above 99. | Okay-needed messages stay unread until read or acknowledged. |
| Polling | Person | Bell fetches on load, every 60 seconds, when opened and on `hrms:changed`. Menu approvals badge polls separately. | Delay up to 60 seconds. No push. Each poll runs the sweep and writes nothing else. |
| Links | Person | Bell: the leave ID links to `/leave/requests?req=<id>`; credit alerts link to `/leave/credit-status`. Page: "Open in Approvals ›" if the text matches "waiting for you", "waiting for a decision" or "sent ... for a decision"; otherwise "View request ›"; credit alerts "Credit status ›". | The Approvals link is decided by matching text, which breaks if a message is reworded. Approvers can open a request detail only for their own team (or everyone for admin). |
| Credit alert | Admin | Created by the daily credit check when credits are missing, one per admin per day while unresolved; Retry calls `/api/leave/credit-status/retry`; a later successful check marks the alert acknowledged ("Resolved."). | Gated by Permissions `credit_alerts` for admin. `needs_ack` is false for these but Retry and "Resolved." use `acked_at`. |
| Approver volume | Admin | Every admin gets every routed, forwarded and moved-up message. | No batching or per-admin ownership. |
| Privacy | System | A message may contain names, dates and the approver's reason. Only the recipient can read it (queries use the session's user id). | Reasons can include health information. No masking. |
| No external delivery | System | No Slack, email or push is sent for any HRMS notification. | The page copy says otherwise (see Open questions). |
| Missing tables | System | If leave or notification tables are missing the list returns empty with zero unread. | `requestsReady`. |
| Retention | System | Rows are kept forever. | No purge, archive or limit. |

### Security and compliance callouts

- **PII:** notification text stores personal names, absence dates and sometimes reasons for absence in clear text, indefinitely. Confirm retention and who can query the table (support, BI).
- **Access control:** list and acknowledge always filter by the signed-in user's id; never add an endpoint that lists by an id from the request. The approvals badge and bell are user-scoped.
- **Integrity:** because messages are written in the same transaction as the change, there are no "approved but not notified" gaps, and no phantom messages. Keep this property if Slack or email is added (send after commit, never inside).
- **Financial/payroll:** none directly. Credit alerts concern leave credits that feed balances and payroll (TRD-05), so they must reach an admin reliably.
- **Audit:** notifications are not an audit trail. The audit sources are `leave_events` and `hrms_audit` (TRD-04). Acknowledgements are stored on the notification only.

### Dependencies, flags, rollout

- Depends on the leave engine, approvals and on-behalf flows (PRD-02 to PRD-04), People (TRD-08), credits (TRD-05) and the menu (nav.ts, Permissions rule `own` gates "Notifications").
- Skills: `leave:use:access` or `leave:approve:access`.
- No feature flag. The bell is part of the HRMS shell.

---

## 6. Analytics

### FE

No product analytics SDK exists in the HRMS front end. Everything below is **Proposed** and would be new work.

| Screen / action | ID (Proposed) |
|---|---|
| Bell opened | `notif_bell.opened` |
| Mark all as read (bell, page) | `notif_bell.mark_all_clicked`, `notifications.mark_all_clicked` |
| Okay clicked (bell, page) | `notif_bell.okay_clicked`, `notifications.okay_clicked` |
| View all notifications clicked | `notif_bell.view_all_clicked` |
| Notifications page view, tab switched | `notifications.view`, `notifications.tab_changed` |
| Link clicked (request, Approvals, Credit status) | `notifications.link_clicked` (with target) |
| Retry clicked | `notifications.retry_clicked` |

### BE

Already logged (the table is its own log):

| Where | Event | Notes |
|---|---|---|
| `notifications` | One row per message: `created_at`, `read_at`, `acked_at`, `needs_ack`, `kind`, `leave_id` | Gives creation counts per trigger (by text pattern or `kind`), time to clear and time to acknowledge. |
| `leave_events` | Same moments as most messages (`approved`, `rejected`, `sent`, `forwarded`, `moved_up`, `moved_down`, `auto_*`, `cancelled`) | Source of truth for what happened. |

Proposed new: a `type` column (instead of matching text) to count by trigger and drive links; delivery logs when Slack exists; counters for polls, errors and 403s on the bell; per-person daily volume; per-message first-seen time (a view event) so read-time can be measured properly.

---

## 7. Other Documents

### API docs

- [API index](../api/README.md)
- Notifications area: `../api/notifications.md`

### TRD

- [TRD-04 Notifications and audit](../trd/TRD-04-notifications-audit.md)
- Related: [TRD-02 Leave requests](../trd/TRD-02-leave-requests.md), [TRD-03 Approvals and apply on behalf](../trd/TRD-03-approvals-behalf.md), [TRD-05 Credits](../trd/TRD-05-credits.md), [TRD-08 People](../trd/TRD-08-people.md)

### Project tracker

`[link — TBD]`

---

## 8. Test Cases

No shipped test covers notifications directly (`scripts/hrms.test.ts` only checks that the "Notifications" menu item appears for each role). The cases below are QA scenarios to confirm, and good candidates for new tests.

- [ ] Auto-approval after five minutes creates exactly one message for the person: "Your leave <dates> (<id>) was approved".
- [ ] A request routed to a TL notifies only that TL; with no TL, all active admins (not the applicant).
- [ ] Auto-rejection message includes the system's reason and the 11:59 pm instruction.
- [ ] Auto-cancel at 11:59 pm creates one message and none is created twice if the sweep runs again.
- [ ] Approve and reject notify the person; the rejection message quotes the approver's reason.
- [ ] Forward notifies every active admin, not the applicant.
- [ ] Cancelling approved leave creates a message for the TL that needs an Okay; the TL clicks Okay; the message shows "You acknowledged this." and is marked read.
- [ ] Mark all as read clears the badge and sets `read_at` on every unread message for that person only.
- [ ] Bell shows 99+ when more than 99 are unread; the badge matches the Unread tab count.
- [ ] Bell shows at most 50 messages; the page shows up to 200.
- [ ] Edge: Okay clicked twice (two tabs) leaves the message acknowledged; no error is shown to the user.
- [ ] Edge: acknowledging a message that does not need acknowledgement returns 404 and changes nothing.
- [ ] Edge: person A tries to acknowledge person B's message by id: 404 and B's message is unchanged.
- [ ] Edge: an approver sees "Open in Approvals ›" only for messages matching the waiting patterns and "View request ›" for others.
- [ ] Edge: a person with no TL cancels approved leave: all admins get the message and each must Okay it separately.
- [ ] Edge: credit check fails two days in a row: one alert per admin per day; after Retry fixes the gap and the next check passes, alerts show "Resolved."
- [ ] Failure / rollback: approve fails on the ledger write: no "was approved" message is created.
- [ ] Failure / rollback: notification insert fails during a cancel: the cancel is rolled back and the person sees the error.
- [ ] Failure: user without leave skills calls `/api/notifications`: 403; the bell stays empty and does not show an error.
- [ ] Failure: database without the leave tables: bell empty, zero unread, no 500.
- [ ] Failure: network offline: the bell keeps the last messages and retries at the next 60-second tick.
- [ ] Notifications page copy: confirm the Slack sentence is removed or Slack is built (currently a known mismatch).

---

## Open questions / [TBD]

1. **Slack is promised but not built:** the Notifications page subtitle ("The same messages also come to you on Slack from the HRMS bot.") and empty state ("... show here and on Slack.") describe a Slack delivery that does not exist. The prototype also had a "Slack linked" state in Profile. Build Slack, or remove the copy? If built, send after commit and include a link to the request.
2. **Reminders and over-limit alerts are not generated:** the prototype showed "Reminder: ... moves up to the Sr TL on <date>" and "Needs your approval over the daily limit". `reminder_days` exists but nothing uses it.
3. **No message type column:** links on the page are chosen by matching text. A reworded message silently changes where it links. Add a `type` column.
4. **Only one kind of message needs an Okay.** Prototype fixtures also had cancellation approvals. Should other messages (for example a decision about on-behalf leave) require acknowledgement?
5. **Per-message read and delete are missing:** only "Mark all as read". Needed? Without it the Unread tab empties all at once.
6. **No retention policy:** messages (with names, absence dates and approver reasons) are kept forever. Define retention.
7. **Admin message volume:** every admin gets every routed or forwarded request and every move-up. Consider ownership, digest or role-based recipients as the team grows.
8. **The TL who applied for someone is not told the outcome**, and the applicant is not told when their request is edited. Confirm.
9. **Notifications are not an audit record:** acknowledgement is stored only on the message. Does compliance need acks in `hrms_audit`?
10. **Polling every 60 seconds** (bell and approvals badge) plus the sweep on every call: acceptable at current scale? Consider cron-only sweep and a lighter unread-count call.
11. **Read time cannot be measured** (only mark-all). Add a view event if the metrics matter.
12. **Names in stored text** are not updated on rename; confirm that is acceptable for HR records.
13. **Metrics:** all targets are proposals; no baseline and no analytics tooling.
14. **Design file, project tracker, API and TRD documents** are TBD or to be produced with these PRDs.
