# Notifications API (the HRMS bell)

The in-app messages behind the bell in the HRMS top bar and the Notifications page. Auth, access layers, the error shape and formats are in [README.md](./README.md); this file does not repeat them.

Read from: `app/api/notifications/route.ts`, `app/api/notifications/[id]/route.ts`, `lib/leave-views.ts` (`listNotifications`, `ackNotification`), `lib/leave-requests.ts` (`notify`), `lib/leave-credits.ts`, `lib/leave-people.ts`, and the callers `components/hrms/HrmsBell.tsx`, `components/hrms/leave/NotificationsScreen.tsx`, `components/shell/NotificationBell.tsx`. **[verify]** marks anything not confirmed in code.

| Endpoint | Section |
| --- | --- |
| `GET /api/notifications` | [List](#get-notifications) |
| `POST /api/notifications` | [Mark all read](#post-notifications) |
| `POST /api/notifications/{id}` | [Acknowledge ("Okay")](#post-notifications-id) |

## What exists

`grep` finds **only two route files** under notifications: `app/api/notifications/route.ts` (methods `GET`, `POST`) and `app/api/notifications/[id]/route.ts` (method `POST`). Together that is the three endpoints above, and the HRMS uses all three. There is no endpoint to create, delete, snooze or page through notifications, and no retention job: rows stay until their user is deleted (`ON DELETE CASCADE`).

Who calls them:

| Caller | Calls | When |
| --- | --- | --- |
| HRMS bell (`HrmsBell`) | `GET /api/notifications` (default limit 50), `POST /api/notifications` `{action:'read_all'}` ("Mark all as read"), `POST /api/notifications/{id}` ("Okay") | on mount, every 60 seconds, when the panel opens, on the `hrms:changed` browser event, and after each of its own POSTs |
| Notifications page (`NotificationsScreen`) | `GET /api/notifications?limit=200`, the two `POST`s, and `POST /api/leave/credit-status/retry` for the Retry button of a credit alert | on open and after each action |
| Portal top bar (`components/shell/NotificationBell`) | `GET`, `POST read_all`, `POST {id}` | for anyone holding `leave:use:access` or `leave:approve:access`; every 60 seconds. It links requests to `/leave?req=<id>`, which `app/leave/page.tsx` redirects to `/leave/requests?req=<id>`. |

All three endpoints need a leave skill, so the bells fail quietly (`if (!r.ok) return`) for people who hold neither.

## The notification object

A row of `notifications` (migrations 039 and 049), as listed by `GET`:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | integer, **probably a JSON string** | `BIGSERIAL`; the `pg` driver returns it as text **[verify]**. Use it as an opaque id in `POST /api/notifications/{id}`. |
| `created_at` | instant | ISO-8601 UTC |
| `text` | string | The whole message, ready to show. Dates in it are written `Mon, 28 Dec 2026`. |
| `leave_id` | string \| null | The request it is about (`LV-10454`); set to `null` if that request is deleted (`ON DELETE SET NULL`). Credit alerts and "login has stopped" messages have none. "now reports to you" carries the id of the first waiting request, if any. |
| `read_at` | instant \| null | `null` = unread |
| `needs_ack` | boolean | `true` when the person must click **Okay**: the message is "a team member cancelled approved leave". Only these can be acknowledged. |
| `acked_at` | instant \| null | When Okay was clicked, or when a credit alert was resolved |
| `kind` | string \| null | `null` for ordinary messages; `credit_alert` for a failed credit check (shows a Retry button and links to Credit status) |

## Who receives what

Messages are written by `notify()` inside the transaction of the action that causes them, so a message exists if and only if the action committed. Recipients are de-duplicated per call. "Active CX admins" means `role = 'admin'`, `status = 'active'`, `platform_domain <> 'pcg'`, **excluding the person the message is about**.

| Cause | Recipients | `needs_ack` | Text |
| --- | --- | --- | --- |
| A request leaves the 5-minute window and needs a person | the TL, or active CX admins | no | `<person> applied for leave Mon, 28 Dec 2026 to Tue, 29 Dec 2026 (LV-10454), waiting for you`; for an on-behalf request `<TL> applied leave <dates> for <person> (LV-10455), waiting for you` |
| Auto-approved | the applicant | no | `Your leave <dates> (LV-10454) was approved` |
| Auto-rejected | the applicant | no | `Your leave <dates> (LV-10454) was rejected: <note>. Cancel it or send it to your TL before 11:59 pm.` |
| Auto-cancelled during the window (rules changed, dates invalid) | the applicant | no | `Your leave request LV-10454 was cancelled: <the error text>` |
| Auto-rejected request passes its deadline | the applicant | no | `Your leave request LV-10454 was cancelled automatically. The days are back in your balance.` |
| The person sends a request to their TL | the TL, or active CX admins | no | `<person> sent LV-10454 for a decision: <reject note>` |
| The person cancels **approved** leave | the TL (active CX admins if none) | **yes** | `<person> cancelled leave <dates> (LV-10452)` |
| Approved by a person | the applicant | no | `Your leave <dates> (LV-10454) was approved by <approver>` |
| Rejected by a person | the applicant | no | `Your leave <dates> (LV-10454) was rejected by <approver>: <reason>` |
| Forwarded by a TL | active CX admins | no | `<person>'s leave <dates> (LV-10454) was forwarded to you` |
| A TL's approval moves the request to an admin | active CX admins | no | `Moved to an admin: <person> is now away 7 days in a row (LV-10454)` |
| An admin applies on behalf | the person | no | `<admin> applied leave <dates> for you (LV-10455) and it was approved` |
| A TL applies on behalf | the person (and, for a same-day, past or short-notice request, active CX admins) | no | `<TL> applied leave <dates> for you (LV-10455). It is in process for 5 minutes.` / `… It is with an admin.`; admins: `<TL> applied leave <dates> for <person> (LV-10455), waiting for you` |
| Last day entered (People management, leave-admin.md) and a request runs past it | the person; and, only if the request was **approved**, the TL (active CX admins except the actor if none) | no | person: `Your leave request LV-10456 (<dates>) was cancelled because your last day in the team is <date>.`; TL: `<person>’s approved leave <dates> (LV-10456) was cancelled: their last day in the team is <date>.` (`<date>` is written `Mon, 28 Dec 2026`) |
| A person's role changes to anything but agent while their request is **Pending** with the TL | active CX admins (not the person) | no | `<person>’s request LV-10454 is now with you: their role changed to <role>.` |
| A Permissions change leaves a waiting request with a level that can no longer decide it | the new level: active CX admins except the applicant, or the applicant's TL (nobody if they have none) | no | `Moved to an admin: the TL can no longer decide this under Permissions (LV-10454)` or `Moved to the TL: an admin can no longer decide this under Permissions (LV-10454)` |
| A person's TL changes | the new TL | no | `<person> now reports to you.` plus, if any, `n waiting request(s) are with you now.` |
| A login stops after the last day | active CX admins | no | `<person>’s login has stopped: their last day in the team was <date>. They now show under Paid in FnF.` |
| The 9 am credit check (or a Retry) still finds missing credits, and Permissions `credit_alerts` is on for admins | every active CX admin (the check does not exclude anyone) | no, `kind = 'credit_alert'`, `leave_id` null | `Credit check, 9:00 am IST: 17 Dec, 41 of 42 credited. 1 person didn’t get their monthly credit. Retry only fills the gaps, so nobody is credited twice.` Inserted only if no unresolved alert was created today (`created_at::date = CURRENT_DATE`, in the database's time zone **[verify]**), so an alert from an earlier day that is still unresolved does not stop a new one on the next day. When a later check finds everyone credited, every unresolved alert (`acked_at IS NULL`, all admins) gets `acked_at` and `read_at`; `POST /api/leave/credit-status/retry` (leave-admin.md) runs that check. |

**No message is sent** when a *Pending* request is edited or cancelled (the TL is not told it left their queue), and none to the person when they apply (the confirmation is the response and the timeline). A TL or admin who applied on behalf cannot withdraw the request, so there is nothing to notify there either.

The Notifications page says "The same messages also come to you on Slack from the HRMS bot." No Slack call exists in `lib/leave-*.ts`, `app/api/leave` or `app/api/notifications`, so any Slack delivery is outside this code **[verify]**.

The UI decides where a message links by matching its text: `credit_alert` kind goes to Credit status; text matching `/waiting for you|waiting for a decision|sent .* for a decision/i` goes to Approvals; any other message with a `leave_id` goes to the request. Changing a template's wording changes where the link goes.

---

<a id="get-notifications"></a>

## GET /api/notifications

**Purpose.** The bell: the caller's newest messages and how many are unread.

**Who may call it.** Skill `leave:use:access` **or** `leave:approve:access` (`leaveActor`). An agent, TL or QA person whose Permissions `own` is off gets `403` unless they `can.approve` (see [README 3.2](./README.md#32-leaveactor-layers-3-and-4)). Anyone's own messages only: the query is always `WHERE user_id = <caller>`.

**Query.**

| Param | Type | Default | Rules |
| --- | --- | --- | --- |
| `limit` | integer | `50` | `1` to `200`. A larger value is clamped to `200`. Missing, empty, `0`, negative, decimal or non-numeric falls back to `50`. (The bell uses the default; the full page asks for `200`.) |

**Request body.** None.

**Success `200`.**

```json
{
  "items": [
    {
      "id": "4021",
      "created_at": "2026-12-17T09:52:40.118Z",
      "text": "Your leave Mon, 28 Dec 2026 to Tue, 29 Dec 2026 (LV-10454) was approved by Demo TL",
      "leave_id": "LV-10454",
      "read_at": null,
      "needs_ack": false,
      "acked_at": null,
      "kind": null
    },
    {
      "id": "4017",
      "created_at": "2026-12-17T08:03:11.502Z",
      "text": "Demo Agent Two cancelled leave Mon, 21 Dec 2026 to Tue, 22 Dec 2026 (LV-10452)",
      "leave_id": "LV-10452",
      "read_at": null,
      "needs_ack": true,
      "acked_at": null,
      "kind": null
    },
    {
      "id": "3990",
      "created_at": "2026-12-17T04:01:00.000Z",
      "text": "Credit check, 9:00 am IST: 17 Dec, 41 of 42 credited. 1 person didn’t get their monthly credit. Retry only fills the gaps, so nobody is credited twice.",
      "leave_id": null,
      "read_at": "2026-12-17T04:20:44.907Z",
      "needs_ack": false,
      "acked_at": null,
      "kind": "credit_alert"
    }
  ],
  "unread": 2
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `items` | array | The notification object, newest first (`created_at DESC, id DESC`), at most `limit` |
| `unread` | integer | Count of **all** the caller's unread messages, not only those in `items` |

When migration 039 is missing (`notifications`, `leave_events` absent) the answer is `{ "items": [], "unread": 0 }` with `200`. When migration 049 is missing the `kind` column does not exist and the query fails: `500` **[verify]**.

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 401 | `Unauthorized` | no session |
| 403 | `Forbidden. Missing skill: leave:use:access or leave:approve:access` | neither skill |
| 403 | `Forbidden` | no active CX user row |
| 403 | Permissions message | `own` off and no approve ability |
| 500 | `Something went wrong loading the roster.` | other failure |

**Side effects.** Runs `sweepDue` (after the readiness check), so opening the bell can decide due requests and write new messages, including ones for the caller. The messages are then in the same response only if they were written before the list query ran (they are: the sweep finishes first).

**Idempotency.** Read-only apart from the sweep.

---

<a id="post-notifications"></a>

## POST /api/notifications

**Purpose.** "Mark all as read".

**Who may call it.** Same as [GET](#get-notifications).

**Request body.**

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `action` | `'read_all'` | yes, to do anything | The only action. |

```json
{ "action": "read_all" }
```

**Success `200`.**

```json
{ "ok": true }
```

**The answer is `{ "ok": true }` for any body, including one with no `action`, an unknown `action`, or invalid JSON.** Only `read_all` has an effect; other bodies are accepted and ignored. A client cannot tell from the response whether anything was marked.

**Errors.** `401`, `403` as above; `503` (`Leave tables are missing. Run migrations 038 and 039 on this database.`) if the `notifications` table does not exist. Unlike `GET`, this call does not degrade to an empty `200`.

**Side effects.** `UPDATE notifications SET read_at = NOW() WHERE user_id = <caller> AND read_at IS NULL`. It does **not** touch `acked_at`: messages that need an "Okay" stay un-acknowledged (they show as read but still carry the button).

**Idempotency.** Idempotent: a repeat finds nothing unread and changes nothing.

---

<a id="post-notifications-id"></a>

## POST /api/notifications/{id}

**Purpose.** The TL clicks **Okay** on "a team member cancelled" (a message with `needs_ack`). It marks the message acknowledged and read.

**Who may call it.** Same as [GET](#get-notifications), and the notification must belong to the caller.

**Path.** `id`: the notification id. Parsed with `asId`: a positive integer or its digits, up to 15 digits. Anything else is treated as not found.

**Request body.** None. (A body is not read.)

**Success `200`.**

```json
{ "ok": true }
```

**Errors.**

| Status | Message | Trigger |
| --- | --- | --- |
| 404 | `Notification not found.` | the id is not a valid id; **or** no such notification for the caller; **or** the notification does not have `needs_ack = true`. These cases are not told apart. |
| 401 / 403 / 503 / 500 | generic | see README |

A credit alert (`kind: "credit_alert"`) has `needs_ack = false`, so acknowledging it here is a `404`. It is resolved by `POST /api/leave/credit-status/retry` or by a later check that finds everyone credited (leave-admin.md).

**Side effects.** `UPDATE notifications SET acked_at = NOW(), read_at = COALESCE(read_at, NOW()) WHERE id = $id AND user_id = <caller> AND needs_ack`. No other table is written, and the TL is not required to have any particular role: any caller's own `needs_ack` row can be acknowledged.

**Idempotency.** Repeatable: a second call succeeds again and moves `acked_at` to the new time (the update has no `acked_at IS NULL` condition). The first acknowledgement time is not preserved.
