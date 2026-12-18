# HRMS API reference: conventions

This folder documents the HTTP API behind the leave HRMS of the Wint IR Portal: leave requests and approvals, the team and admin screens, the roster, and the notification bell. This file holds everything the endpoints have in common. Each endpoint file links back here instead of repeating it.

Everything below was read from the code (route handlers in `app/api/**` and the libs they call: `lib/leave-*.ts`, `lib/roster*.ts`, `lib/api-guard.ts`, `lib/skills.ts`, `auth.ts`). Nothing was run. A claim marked **[verify]** is inferred from code or from a framework default and was not confirmed against a running server or the production database.

| File | Covers |
| --- | --- |
| [README.md](./README.md) | This file: auth, access layers, errors, formats, idempotency, limits, endpoint index, curl examples |
| [leave-requests.md](./leave-requests.md) | `me`, `requests` (list, apply, detail, edit, cancel, send to TL), `preview`, `calendar`, `statement` |
| [leave-approvals.md](./leave-approvals.md) | `approvals` (waiting and done tabs, approve, reject, forward), `apply-on-behalf` (people, apply, preview, calendar) |
| [notifications.md](./notifications.md) | `notifications` (the bell and the Notifications page) |
| [leave-admin.md](./leave-admin.md) | `team`, `team-calendar`, `controls`, `holidays`, `adjustments`, `payroll`, `people`, `permissions`, `credit-status`, `audit-log`, `cron` (written separately) |
| [roster.md](./roster.md) | `app/api/roster/**` (written separately) |

Contents: [1 Base URL](#1-base-url-and-transport) · [2 Authentication](#2-authentication) · [3 Access layers](#3-access-layers) · [4 Errors](#4-errors) · [5 Request and response conventions](#5-request-and-response-conventions) · [6 Dates, times, half days, amounts](#6-dates-times-half-days-and-amounts) · [7 Idempotency and concurrency](#7-idempotency-concurrency-and-double-submit) · [8 Limits](#8-rate-and-size-limits) · [9 Side effects and where they are recorded](#9-side-effects-and-where-they-are-recorded) · [10 Endpoint index](#10-endpoint-index) · [11 How to call it](#11-how-to-call-it)

---

## 1. Base URL and transport

* **Same origin as the portal.** The API is Next.js App Router route handlers under `app/api/**`, served by the same deployment as the UI. Example: `https://<portal-host>/api/leave/me`. There is no version prefix and no separate API host.
* **No cross-origin support.** `next.config.ts` sets no CORS headers (the one exception is `Access-Control-Expose-Headers` on the payroll download, see leave-admin.md). The session cookie is only sent to the portal's own origin. **[verify]** no CORS handling in a proxy in front of the app.
* **JSON in, JSON out.** Every handler in this folder reads its body with `await req.json().catch(...)` and ignores the request `Content-Type`. Send `Content-Type: application/json` anyway. The one binary response is the payroll `.xlsx` (leave-admin.md).
* **`middleware.ts` does not guard `/api/*`.** It returns early for any path starting with `/api/`, so an API call without a session is never redirected to `/login`. Each handler authenticates itself and answers `401` JSON.
* **Methods.** A method a route does not export gets the Next.js default `405` with an empty body **[verify]**. An unknown path gets the Next.js `404` page, not the `{ error }` shape.
* **Dynamic.** These handlers read the session cookie, so responses are not cached by Next.js. No `Cache-Control` header is set by the HRMS handlers (the payroll download sets `no-store`).

---

## 2. Authentication

HRMS routes accept exactly one credential: the **next-auth session cookie**. There are no API keys and no bearer tokens, except the cron endpoints (below). The MCP tokens and OAuth routes under `/api/mcp` and `/api/oauth` are unrelated and are not accepted here.

### 2.1 The session cookie

| | |
| --- | --- |
| Cookie name (http, local dev) | `next-auth.session-token` |
| Cookie name (https, production) | `__Secure-next-auth.session-token` |
| Library | next-auth v4, `session: { strategy: 'jwt', maxAge: 8 * 60 * 60 }` (`auth.ts`) |
| Lifetime | 8 hours from sign-in |
| Reader in handlers | `getServerSession(authOptions)` inside `requireSkillCheck` (`lib/api-guard.ts`) |

next-auth picks the cookie name from the request's protocol. `lib/auth-cookie.ts` exists because behind a tunnel the page can be https while `NEXTAUTH_URL` is http. Send whichever name your environment issued. The cookie is an encrypted JWT signed with `NEXTAUTH_SECRET`, so it cannot be made by hand: get it by signing in (see [11.2](#112-get-a-session-cookie-with-curl)). next-auth's own cookie options are not customised in `auth.ts`, so its defaults apply (HttpOnly, SameSite=Lax, Secure over https) **[verify]**. If the JWT grows past about 4 KB next-auth splits it into `.0`, `.1` chunk cookies **[verify]**.

### 2.2 What the JWT carries

Set at sign-in in the `jwt` callback of `auth.ts`:

| Claim | Meaning |
| --- | --- |
| `role` | `agent`, `tl`, `quality` or `admin` (from `users.role` at sign-in) |
| `isAdmin` | `role === 'admin'` |
| `isSuperAdmin` | `users.is_super_admin` |
| `platformDomain`, `activeDomain` | `cx`, `pcg` or `both`; `activeDomain` is what the UI is showing |
| `name`, `email` (next-auth standard) | display name and the lower-cased sign-in email |
| `skills` | the role's skills at sign-in (see below, not trusted later) |

What the handlers actually use:

* **Skills are re-read on every session read.** The `session` callback replaces `session.user.skills` with `getSkillsForPersona(token.role)`, cached for 30 seconds in `lib/skills.ts`. A switch in Settings > Skills therefore reaches the API within about 30 seconds without a new sign-in. The `skills` claim in the JWT is a fallback if that read fails.
* **The skill set belongs to the role in the JWT**, which is fixed at sign-in. A person promoted or demoted after signing in keeps the old role's skills until they sign in again (up to 8 hours).
* **The role used for permission decisions is re-read from the database.** `leaveActor` and `rosterActor` look the person up by the session email (`LOWER(email) = $1 AND status = 'active'`) and use that row's `role`. So the role in the JWT decides *skills*, the role in the `users` row decides *everything else*.
* **Per-user skill overrides are not used.** `getEffectiveSkillsForUser` (table `user_skills`) is defined in `lib/skills.ts` but no code path calls it. Skills are per role only.
* **Sign-in itself** is rate limited (10 attempts per 15 minutes per IP and per account, fail-closed). That is the only rate limit anywhere near the HRMS. See [8](#8-rate-and-size-limits).

### 2.3 Cron endpoints

`GET /api/cron/leave-sweep` and `GET /api/cron/leave-credits` ignore the session. They require `Authorization: Bearer <CRON_SECRET>` and fail closed with `401 { "error": "Unauthorized" }` when the env var is unset or the header differs. Vercel Cron sends this header itself when `CRON_SECRET` is set. Details in leave-admin.md.

---

## 3. Access layers

A call passes through these checks in order. The first that fails ends the call. Each failure has a fixed status and message (see [4](#4-errors)).

| # | Layer | Code | Fails with |
| --- | --- | --- | --- |
| 1 | **Session** exists | `getServerSession` in `requireSkillCheck` (`lib/api-guard.ts`) | `401 Unauthorized` |
| 2 | **Skill** in the session | `requireSkillCheck(skill \| skill[])` then `hasSkill` (`lib/skills.ts`) | `403 Forbidden. Missing skill: <a> or <b>` |
| 3 | **Active person on the CX side** | `leaveActor` / `rosterActor`: `users` row by email, `status = 'active'`, `platform_domain <> 'pcg'` | `403 Forbidden` |
| 4 | **Own-leave switch** (leave routes that ask for `leave:use:access`) | `leaveActor`, Permissions rule `own` | `403` with the Permissions message |
| 5 | **Role gate** of the route | `adminActor(...)`, `behalfActor()`, or an inline `actor.role` check | `403 Forbidden` (wrong role) or the Permissions message (rule off) |
| 6 | **Permissions grid** rule | `requireRule(role, rule)` or `adminActor(rule)` | `403` with the Permissions message |
| 7 | **Scope / ownership** | owner, the person's TL, or admin; `canSeeBalance`, `behalfTarget`, `assertCanEdit`, `actionsFor` | `403` or `404`, message per endpoint |
| 8 | **State and timing** | status of the request, dates, balance, rules | `400` or `409` |

### 3.1 Skills (layer 2)

Skills are ids stored in `skills`, granted to a role (persona) in `persona_skills`, and edited in Settings > Skills.

| Skill | What it opens | Granted by default |
| --- | --- | --- |
| `leave:use:access` | Own leave: apply, own requests, own statement, calendar, preview | `admin` (migration 039). **Nobody else by default**: agents, QA and TLs are switched on in Settings > Skills. The code fallback in `lib/skills.ts` also leaves them off, on purpose (it must fail closed). |
| `leave:approve:access` | Approvals, apply on behalf, team views | `admin` and `tl` (migration 039) |
| `roster:view:access` | `GET /api/roster`, `GET /api/roster/statement` | `admin`, `tl`, `quality` (migration 035) |
| `roster:manage:access` | Roster changes, work channels, extra days, reporting lines | `admin`, `tl` (migration 035) |

The production grants live in the `persona_skills` table, so treat the column above as the seed, not as a promise **[verify]**.

Rules that bend this layer:

* **Admin bypass.** `hasSkill` passes an admin whenever the admin's skill list is empty or contains `settings:manage:access`. `leaveActor` adds a second bypass: `has(s) = role === 'admin' || skills.includes(s)`, where `role` is the database role. An admin cannot be locked out of the leave APIs by removing leave skills.
* **A hard-coded grant.** `requireSkillCheck` adds `roster:view:access` and `leave:use:access` to the skill list of anyone whose email is `dhanush@wintwealth.com` **or whose display name is exactly `Dhanush`**. It is a special case in `lib/api-guard.ts`, independent of Settings > Skills.
* **Either-of.** Routes that pass an array (for example `['leave:use:access', 'leave:approve:access']`) need at least one.

### 3.2 `leaveActor` (layers 3 and 4)

`leaveActor(skill | skill[])` in `lib/leave-api.ts` returns the **actor** every leave handler works with:

```json
{ "userId": 1042, "role": "agent", "name": "Demo Agent", "email": "demo.agent@wintwealth.com", "can": { "use": true, "approve": false } }
```

* `can.use` = holds `leave:use:access` **and** `role` is `agent`, `tl` or `quality` **and** the Permissions rule `own` is on for that role. An admin never has `can.use` (admins have no leave of their own).
* `can.approve` = holds `leave:approve:access` **and** `role` is `tl` or `admin`.
* The `own` switch (layer 4): when the role is `agent`, `tl` or `quality`, the route asks for `leave:use:access`, and `own` is off for the role, the call is refused with the Permissions message. The one exception: the route also accepts `leave:approve:access` and the person `can.approve` (a TL whose own leave is switched off can still open the shared pages).
* `can` is returned by `GET /api/leave/me` so the UI knows which screens to show.

### 3.3 Route gate helpers (layer 5)

| Helper | File | Skill asked | Then |
| --- | --- | --- | --- |
| `leaveActor(skills)` | `lib/leave-api.ts` | as passed | layers 3 and 4 above |
| `adminActor(...rules)` | `lib/leave-admin.ts` | `leave:use:access` or `leave:approve:access` | role must be `admin` (`403 Forbidden`). If rules are given, **at least one** must be on for `admin` (`403` Permissions message). No rules given: any admin. |
| `behalfActor()` | `lib/leave-admin.ts` | `leave:approve:access` | role must be `tl` or `admin` (`403 Forbidden`); then Permissions `behalf_approval` for a TL or `behalf_direct` for an admin must be on (`403` Permissions message) |
| `rosterActor(skill)` | `lib/roster-server.ts` | `roster:view:access` or `roster:manage:access` | same layer 3 check; adds `canManage` (admin, or holds `roster:manage:access`) |
| inline `actor.role` checks | the route | per route | `403 { "error": "Forbidden" }` |

Note that "any admin passes `adminActor()` with no rules": viewing screens (Controls, Audit log, Holidays preview) needs only the admin role, while changing them needs a rule.

### 3.4 The Permissions grid (layer 6)

The **Permissions** screen is a grid of 21 rules by 4 roles (Agent, TL, Quality, Admin). Defaults are in code (`lib/leave-permissions-rules.ts`). Only changes are stored in `hrms_permissions` (migration 052). `loadPerms()` merges them with the defaults on every call (no cache of the cell values). A cell that is not "live" ignores any stored value. The TL cell of `from_date` is not stored: it follows Controls > Approval routing (`leave_settings.approval_routing`).

When a rule is off, the response is `403` with this exact message (`NOT_ALLOWED` in `lib/leave-permissions.ts`; note the curly apostrophe):

```
Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.
```

| Rule key | What it controls | Default on for | Switchable for | Read by |
| --- | --- | --- | --- | --- |
| `own` | Apply for own leave, see own leaves, statement, roster | agent, tl, quality | agent, tl, quality | `leaveActor` |
| `approve_reports` | Approve or reject reports' leave before the date | tl, admin | tl, admin (one must stay on) | rules engine (`decide`, `actionsFor`), `sendToTl` |
| `above_t2` | Approve above threshold 2 | admin | tl, admin (one must stay on) | rules engine |
| `above_t3` | Approve above threshold 3 | admin | none (stored in Controls, no effect yet) | not read |
| `from_date` | Decide anything from the leave date onwards | admin | none; TL cell follows Approval routing | rules engine |
| `over_limit` | Approve over the daily limit | admin | tl, admin | rules engine, approvals |
| `forward` | Forward a request upwards | tl | tl | rules engine, approvals |
| `behalf_approval` | Apply on someone's behalf, needing approval (own team) | tl | tl | `behalfActor` |
| `behalf_direct` | Apply on someone's behalf, approved directly | admin | admin | `behalfActor` |
| `extra_days` | Approve extra days or mark a week-off as worked | tl, admin | tl, admin | roster extra-marks |
| `roster_set` | Set roster pattern and skills | tl, admin | tl, admin | roster assignments, channels |
| `see_team` | See their team's leaves, balances, roster | tl, admin | tl | statement, team, team-calendar |
| `see_everyone` | See everyone's leaves, balances, roster | admin | admin | statement, team, team-calendar |
| `adjust` | Make balance adjustments | admin | admin | adjustments |
| `cash_out` | Make cash-out entries, Paid in FnF | admin | admin | adjustments |
| `payroll` | Get the payroll report | admin | admin | payroll |
| `role_change` | Change role or reporting line | admin | admin | people, roster reporting-lines |
| `people_manage` | Add people, logins, deactivate, last days | admin | admin | people |
| `credit_alerts` | Credit-failure alerts and Retry | admin | admin | credit-status, retry, alert notifications |
| `controls` | Change Controls | admin | admin | controls, holidays |
| `permissions` | Change permissions | admin | none (always on) | permissions |

The rules engine rules (`approve_reports`, `above_t2`, `over_limit`, `forward`) do not refuse a call by themselves. They change who is routed what and what an approver may do, so they show up as `403` messages from `POST /api/leave/approvals/{id}` (see leave-approvals.md) or as a different routing in the apply preview.

### 3.5 Scope (layer 7)

Even with the right skill and rule, data is scoped to the caller:

* **Own data**: apply, edit, cancel and send-to-TL only ever touch requests where `leave_requests.user_id` is the caller. Someone else's request answers `404 Request not found.`.
* **Team**: a TL sees people whose *current* reporting line (`reporting_lines`, latest row with `effective_from <= today`) points at them. An admin sees everyone on the CX side.
* **Balances**: `canSeeBalance` (`lib/roster.ts`): admin, the person themselves, or that person's TL.
* **On behalf**: `behalfTarget` (`lib/leave-requests.ts`): a TL for the *agents* of their own team only, an admin for any active agent, TL or QA person who is not on the PCG side, never themselves.

---

## 4. Errors

### 4.1 Shape

Every error from these handlers is JSON with a single string field:

```json
{ "error": "A reason is required." }
```

The text is written for a person and is shown as-is in the UI (`components/hrms/leave/api.ts` shows `error`, or "Something went wrong. Try again." when it is missing). Treat the status code as the machine-readable part. **One deliberate exception**: a `409` with an `OVER_LIMIT: ` prefix, which the approvals screen parses (see [leave-approvals.md](./leave-approvals.md#post-leave-approvals-id)).

A body that is not valid JSON is read as `{}`, **not** rejected with a parse error. The call then fails on the first missing field (usually `A reason is required.` or `Pick a start and an end date.`). Routes that need an object (`controls`, `people`, `permissions`, `adjustments`) answer `400 Invalid request.` instead.

### 4.2 Status codes in use

| Status | Used for | Typical messages |
| --- | --- | --- |
| `200` | Success. This API never uses `201` or `204`: create calls return `200` with the new id. | |
| `400` | Bad input: missing or malformed field, impossible dates, text too long, unknown action | `A reason is required.`, `Pick a person.`, `Invalid request.`, `Keep the reason under 500 characters.` |
| `401` | No session | `Unauthorized` (cron: `Unauthorized` when the bearer secret is wrong) |
| `403` | Signed in but not allowed: missing skill, wrong role, Permissions rule off, not your team, business rule that forbids the actor | `Forbidden`, `Forbidden. Missing skill: …`, the Permissions message, `You can’t act on this request.` |
| `404` | Not found **or not visible to you** (the two are not told apart on request routes) | `Request not found.`, `Person not found.`, `Notification not found.` |
| `409` | Conflict with current state: stale screen, duplicate, wrong status, missing set-up | `This request changed, please refresh.`, `You already have a request on those dates (LV-10440).`, `Leave rules aren’t set up yet (…). Ask an admin.` |
| `500` | Anything unexpected (see 4.3) | `Something went wrong loading the roster.` |
| `503` | A required table is missing: the leave migrations were not applied | `Leave tables are missing. Run migrations 038 and 039 on this database.` |

### 4.3 How errors are produced

* **`HttpError(status, message)`** (`lib/roster-server.ts`) is thrown anywhere in a handler or lib. Inside `withTransaction` it rolls the transaction back first. `withLeaveErrors` (`lib/leave-api.ts`, a wrapper over `withRosterErrors`) turns it into `{ error: message }` with that status. Every leave handler is wrapped, so a thrown `HttpError` never leaks as an HTML error page.
* **`503`**: `withRosterErrors` maps Postgres error `42P01` (undefined table) to `503` with the message `Leave tables are missing. Run migrations 038 and 039 on this database.` (`MISSING` in `lib/leave-api.ts`). Roster routes wrapped directly with `withRosterErrors` say `Roster tables are missing. Run migration 035 on this database.`
* **`500`**: any other exception is logged (`console.error('[roster]', …)`) and returned as `500 { "error": "Something went wrong loading the roster." }`. That text is the roster wrapper's, so **leave endpoints return it too**. A Postgres error other than a missing table (for example a missing column from a partly applied migration, or a deadlock) lands here.
* **Graceful "not ready"**: several read endpoints do not fail when migration 039 is missing. They return an empty `200` instead (`me`, `calendar`, `statement`, `notifications`). Others return `503`. See the per-endpoint docs.

### 4.4 The status codes by trigger (cross-cutting)

| Trigger | Status | Message |
| --- | --- | --- |
| No session | 401 | `Unauthorized` |
| Session has none of the required skills | 403 | `Forbidden. Missing skill: leave:use:access or leave:approve:access` |
| Signed-in email has no active `users` row, or is a PCG-only account | 403 | `Forbidden` |
| Role not allowed for this screen (for example an agent on `approvals`) | 403 | `Forbidden` |
| Permissions rule off for the role | 403 | `Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.` |
| Reason missing on an action that needs one | 400 | `A reason is required.` |
| Reason over 500 characters | 400 | `Keep the reason under 500 characters.` |
| Screen is stale (the request was decided or changed meanwhile) | 409 | `This request changed, please refresh.` |
| Same dates already requested | 409 | `You already have a request on those dates (LV-10440).` |
| Leave rules not all set in Controls | 409 | `Leave rules aren’t set up yet (threshold_1, max_length). Ask an admin.` |
| Leave tables missing | 503 | `Leave tables are missing. Run migrations 038 and 039 on this database.` |

---

## 5. Request and response conventions

* **IDs.** A leave request id is a string `LV-` plus a number from `leave_id_seq` (starts at `10001`): `LV-10452`. User ids are integers. Path ids are validated per route: leave ids are not validated at all (an unknown id is a `404`); user and notification ids go through `asId` (`lib/roster.ts`), which accepts a positive integer or its digits as text, up to 15 digits, and rejects `1.5`, `-3`, `''`, `true`, arrays, and huge numbers. **Not every route uses `asId`**: `apply-on-behalf` uses `Number(b.userId)`, which also accepts `"12"`, `true` (as 1) and `[5]` (as 5); `people/{id}` uses `Number.isSafeInteger`.
* **Free text.** `cleanText` accepts only real strings and trims them. A number or object becomes `''`. Reasons are capped at **500 characters** (`REASON_MAX`), checked after trimming: `Keep the reason under 500 characters.` (the wording says "under" but exactly 500 is accepted).
* **Numbers from Postgres.** The `pg` driver returns `BIGSERIAL` (`int8`) and `NUMERIC` columns as strings. Handlers convert amounts with `Number(...)` before sending, so balances, charges and day counts are JSON numbers. **Ids of `BIGSERIAL` columns are not converted** (`notifications.id`, `leave_ledger.id` in statement entries), so they can arrive as JSON strings even though the UI types them as numbers. `lib/leave-server.ts` carries a comment confirming the driver behaviour for bigserial ids. **[verify]** against a live response.
* **Nulls.** Missing values are `null`, not omitted, except where a field is documented as optional (`moved`, `approveBlockedWhy`, `needsOverLimitOk`).
* **Unknown fields** in a request body are ignored.
* **Defaults of the apply body**: `end` defaults to `start`; `startHalf` and `endHalf` default to `'full'` (each independently, see [6.3](#63-half-day-encoding)).
* **State changes on read.** Several `GET` handlers (and `POST /api/leave/preview`) first run `sweepDue`, which can **decide requests, auto-cancel and mark leave as Taken** before answering. See [7.4](#74-reads-that-write).

---

## 6. Dates, times, half days and amounts

### 6.1 Dates

* **Calendar dates are IST dates as `YYYY-MM-DD`.** The server runs on UTC, so "today" is never `new Date()` day parts: it is `todayIST()` / `toIstDate()` (`lib/ist.ts`), which shift by +5:30. Date columns are returned with `to_char(…,'YYYY-MM-DD')`.
* **Real dates only.** `isIsoDate` rejects `2027-02-30` (a parser would roll it to 2 March). A month is `YYYY-MM` (`2026-12`), with a month of 01 to 12 and any four-digit year.
* **Weekdays** are numbers `0` (Sunday) to `6` (Saturday), as `off_weekdays` in roster patterns.
* **Payroll month**: runs from the 25th to the 24th and is named after the month it ends in (25 Nov to 24 Dec is `2026-12`); it locks at 11:59 pm IST on the 24th.

### 6.2 Instants

* **Instants are ISO-8601 in UTC**, as JSON serialises a `timestamptz`: `"2026-12-17T09:41:12.345Z"`. This covers `applied_at`, `window_ends_at`, `with_since`, `cancel_deadline`, event `at`, and notification `created_at`, `read_at`, `acked_at`.
* **`cancel_deadline`** is 11:59 pm IST on the day of the auto-rejection (`endOfDayIST`), so it reads as `…T18:29:00.000Z`.
* **Exception: the statement.** `entries[].at` is **IST wall-clock time without an offset**: `"2026-12-17T15:11"` (formatted by Postgres in `Asia/Kolkata`). Do not treat it as UTC.
* The UI shows times with `whenIst`, adding 330 minutes to the UTC instant.

### 6.3 Half-day encoding

Every half-day field is one of three strings: `'full'`, `'first'`, `'second'`.

| Request shape | `startHalf` | `endHalf` | Rule |
| --- | --- | --- | --- |
| One day (`start === end`) | `full`, `first` or `second` | **the same value as `startHalf`** | Anything else is `For one day, pick full day, first half or second half.` |
| Several days | `full` or `second` | `full` or `first` | `first` as start half or `second` as end half is `A longer leave can start on the second half of its first day and end on the first half of its last day.` |

* A half day weighs `0.5`, a full day `1`. A multi-day request that starts on `second` charges the first day `0.5` and records that day's half as `second`; one that ends on `first` charges the last day `0.5` with half `first`. Days in between are `full`.
* **`end` omitted**: the request is one day (`end = start`). **But `endHalf` does not follow `startHalf`**: it defaults to `'full'` independently. A one-day half-day request that sends only `startHalf: 'second'` fails validation. Send both `startHalf` and `endHalf` with the same value. (The UI always sends both.)
* Week-offs inside a request are not charged. A rostered holiday is a working day and costs 1.

### 6.4 Quarter-day amounts

* **All leave amounts are days, in whole quarters** (`0.25`, `0.5`, `0.75`, `1`, `1.25` …). They are rounded with `quarter(n) = round(n * 4) / 4`. Ledger amounts are `NUMERIC(6,2)`, per-day charges `NUMERIC(4,2)` with `0 < charge <= 1`.
* **Money-free**: no currency or rupee amount appears in any HRMS API except the payroll file (leave-admin.md).
* **Balance** = sum of `leave_ledger.amount` for the person. It can be **negative, down to the negative limit** (`leave_settings.negative_limit`, default `-2`). **Held** = days of requests still waiting (statuses *In process*, *Pending for approval*, *Auto-rejected*). **Available** = balance minus held, in quarters.
* **LOP** (loss of pay) days never touch the ledger. A request is split per day into a *leave* part (from available balance down to the negative limit, earliest days first) and an *LOP* part.
* Text built on the server writes a negative with a real minus sign `−` (U+2212) (`fmtQ`). JSON numbers use the ASCII minus.

---

## 7. Idempotency, concurrency and double submit

### 7.1 What exists

* **There is no general idempotency key.** The only `requestId` in the HRMS API is on `POST /api/leave/adjustments` (leave-admin.md): 8 to 64 characters of `A-Za-z0-9-`, stored as `credit_key = 'entry:<requestId>'` so a double click saves once.
* Apply, edit and approve calls rely on **state checks and locks** instead of keys.

### 7.2 Locks

All of these are Postgres locks taken inside the request's transaction, in this order everywhere:

1. `pg_advisory_xact_lock(727001)`: the **decision lock**. Taken by `decideRequest`, by each request the sweep decides, by an admin's apply-on-behalf, by balance adjustments, by credit conversions, by People changes and by the re-routing that follows a Permissions change. It serialises everything that writes the ledger or the daily-limit counts: **one at a time, system wide, in order**.
2. `SELECT … FROM users WHERE user_id = $1 FOR UPDATE`: the **applicant's row**. Taken by apply, edit, cancel, send-to-TL, apply on behalf and by `lockApplicant` before a decision or sweep step. Two writes by or for the same person never run at once.
3. `FOR UPDATE` on the **request row**.

Other advisory keys: `727003` (freezing a payroll month) and `727004` (one Permissions change at a time; re-routing waiting requests after a change takes `727001`). The People screen's changes use `727001` too.

### 7.3 Double submit, per operation

| Call | Second identical call |
| --- | --- |
| `POST /api/leave/requests` (apply) | The first call wins. The second sees the first as a clash: `409 You already have a request on those dates (LV-10453).` No duplicate row. |
| `POST /api/leave/apply-on-behalf` | Same: `409 <Name> already has a request on those dates (LV-…).` |
| `PATCH /api/leave/requests/{id}` (edit) | **Succeeds again.** The 5-minute window restarts, another `edited` event is added, the lines are rewritten. Not idempotent. |
| `POST …/requests/{id}` `cancel` | `409 This request can’t be cancelled.` (already cancelled) |
| `POST …/requests/{id}` `send_to_tl` | `409 Only an auto-rejected request can be sent to your TL.` |
| `POST /api/leave/approvals/{id}` approve or reject | `409 This request changed, please refresh.` for the loser. Exactly one decision is recorded. |
| `POST /api/leave/approvals/{id}` `forward` | **Succeeds again** while the request is pending and the caller may forward: a second `forwarded` event and a second notification to the admins. Not idempotent. |
| `POST /api/notifications` `read_all` | Idempotent. |
| `POST /api/notifications/{id}` (Okay) | Succeeds again; it rewrites `acked_at` to the new time. |
| `GET /api/cron/leave-sweep`, `…/leave-credits` | Safe to run any number of times. |

Stale-screen detection (`409`) is the HRMS's stand-in for an `If-Match`: the approvals call fails if the request is no longer *Pending for approval*; the roster calls carry `expectedUpdatedAt` and `expectedFingerprint` (roster.md); Permissions carries `from` (leave-admin.md).

### 7.4 Reads that write

`sweepDue` moves everything that is due. It is run by these handlers **before** they answer, and by cron every minute (`vercel.json`: `* * * * *` on `/api/cron/leave-sweep` **[verify]** that the hosting plan runs it that often):

`GET /api/leave/me`, `GET /api/leave/requests`, `GET /api/leave/requests/{id}`, `POST /api/leave/preview`, `GET /api/leave/approvals`, `GET /api/notifications`, `POST /api/leave/apply-on-behalf` (before saving).

It does three things: (1) decides *In process* requests whose 5 minutes are up (oldest first), (2) turns *Auto-rejected* requests past their `cancel_deadline` into *Auto-cancelled*, (3) marks approved leave whose `end_date` is before today (IST) as *Taken*. So the same `GET` can return different data after a pause, with side effects (ledger lines, events, notifications) written by a read. Decision latency without cron is "the next time any of these is called".

Because each decision takes the global decision lock, a slow decision can make unrelated page loads wait.

---

## 8. Rate and size limits

| Limit | Value | Where |
| --- | --- | --- |
| **Rate limit on HRMS endpoints** | **None.** No handler in this folder calls `isRateLimited`. | |
| Sign-in attempts | 10 per 15 minutes per IP, and 10 per 15 minutes per account (break-glass admins exempt from the per-account limit); **fail-closed** if the limiter is down | `auth.ts`, `lib/rate-limit.ts` (Upstash Redis) |
| Request body size | **No limit set in the app.** Platform limit applies (Vercel serverless request bodies are capped at 4.5 MB **[verify]**) | |
| Reason / free text | 500 characters | `REASON_MAX` |
| `GET /api/leave/requests` | newest 200 | |
| `GET /api/leave/statement` | newest 300 ledger entries | |
| `GET /api/leave/approvals?tab=done` | 100 requests; `waiting` has no cap | |
| `GET /api/notifications?limit=` | default 50, max 200 (a value that is not an integer of 1 or more falls back to 50) | |
| `GET /api/leave/team-calendar` | 1 to 45 days per call | leave-admin.md |
| `GET /api/leave/audit-log?limit=` | default 300, max 1000 | leave-admin.md |
| Apply window | start date today (IST) or later (on behalf: any past date, subject to payroll lock) | |
| Roster horizon | changes up to 365 days ahead; roster starts `2026-11-01` | roster.md |
| Cron run time | `leave-sweep` 60 s, `leave-credits` 120 s (`maxDuration`) | |

---

## 9. Side effects and where they are recorded

Four places record what these endpoints do. Each endpoint page lists its own.

| Record | Table | Written by | Read by |
| --- | --- | --- | --- |
| **Day lines** | `leave_days` | apply, edit (replace all), decision (replace split), cancel/reject (state → `cancelled`), sweep (state → `taken`) | request detail, calendar, held totals |
| **Ledger** (append-only; a DB trigger refuses update and delete) | `leave_ledger` | approval (`Leave approved`, negative), cancelling approved leave (`Leave days given back`, positive), plus credits/adjustments/roster recalculation | `GET /api/leave/statement`, balances |
| **Timeline** | `leave_events` | every action on a request | request detail, audit log (as the leave half) |
| **Bell messages** | `notifications` | `notify()` in `lib/leave-requests.ts`, credit alerts | `GET /api/notifications` |
| **Audit rows** | `hrms_audit` | Controls, Permissions, adjustments, roster, people, payroll, credit retry. **The leave request endpoints (apply, edit, cancel, decide) write `leave_events`, not `hrms_audit`.** | `GET /api/leave/audit-log` reads both together |

Event codes written on requests: `applied`, `in_process`, `edited`, `cancelled`, `sent`, `forwarded`, `moved_up`, `rejected`, `approved`, `auto_approved`, `auto_rejected`, `auto_cancelled` (`moved_up` and `moved_down` are also written when a Permissions change or a TL change re-routes waiting requests, and the audit log labels `lop_converted` and `reminder`; the request endpoints in this folder do not write those).

Ledger entry types written by the requests flow: `Leave approved` (amount `−leave days`, `created_by_user_id` = the approver, the admin who applied on behalf, **or the applicant themselves for a system auto-approval**) and `Leave days given back` (amount `+days`, only when an *approved* request is cancelled).

---

## 10. Endpoint index

**Gate** notation: `U` = `leave:use:access`, `A` = `leave:approve:access`, `RV` = `roster:view:access`, `RM` = `roster:manage:access`. `own` etc. are Permissions rule keys. "admin" = role `admin` in the `users` table.

### Leave: self-service ([leave-requests.md](./leave-requests.md))

| Method and path | Gate | Purpose |
| --- | --- | --- |
| `GET /api/leave/me` | U or A; `own` | Home summary: balance, held, upcoming, in process, needs action, roster, next credit, `can` ([details](./leave-requests.md#get-leave-me)) |
| `GET /api/leave/requests` | U; `own` | My requests, newest first, up to 200 ([details](./leave-requests.md#get-leave-requests)) |
| `POST /api/leave/requests` | U; `own` | Apply for leave. Starts the 5-minute window ([details](./leave-requests.md#post-leave-requests)) |
| `GET /api/leave/requests/{id}` | U or A; owner, the person's TL, or admin | One request with timeline, day lines and allowed actions ([details](./leave-requests.md#get-leave-requests-id)) |
| `PATCH /api/leave/requests/{id}` | U; owner | Edit a waiting request ([details](./leave-requests.md#patch-leave-requests-id)) |
| `POST /api/leave/requests/{id}` | U; owner | `action`: `cancel` or `send_to_tl` ([details](./leave-requests.md#post-leave-requests-id)) |
| `POST /api/leave/preview` | U; `own` | What an application would do, nothing saved ([details](./leave-requests.md#post-leave-preview)) |
| `GET /api/leave/calendar?month=` | U; `own` | One month for the apply calendar ([details](./leave-requests.md#get-leave-calendar)) |
| `GET /api/leave/statement` | U or A; own: `can.use` or admin; others: `see_team` (TL) / `see_everyone` (admin) | Ledger statement with running balance ([details](./leave-requests.md#get-leave-statement)) |

### Leave: approvals and on behalf ([leave-approvals.md](./leave-approvals.md))

| Method and path | Gate | Purpose |
| --- | --- | --- |
| `GET /api/leave/approvals?tab=` | A; role tl or admin | Waiting for me / decided by me ([details](./leave-approvals.md#get-leave-approvals)) |
| `POST /api/leave/approvals/{id}` | A; allowed actions come from Permissions (`approve_reports`, `above_t2`, `over_limit`, `forward`) | Approve, reject or forward ([details](./leave-approvals.md#post-leave-approvals-id)) |
| `GET /api/leave/apply-on-behalf` | A; role tl or admin; `behalf_approval` (tl) / `behalf_direct` (admin) | People the caller can apply for, and roster patterns ([details](./leave-approvals.md#get-leave-apply-on-behalf)) |
| `POST /api/leave/apply-on-behalf` | same | Apply for someone else ([details](./leave-approvals.md#post-leave-apply-on-behalf)) |
| `POST /api/leave/apply-on-behalf/preview` | same | Preview for the other person ([details](./leave-approvals.md#post-leave-apply-on-behalf-preview)) |
| `GET /api/leave/apply-on-behalf/calendar` | same | Apply calendar of the other person ([details](./leave-approvals.md#get-leave-apply-on-behalf-calendar)) |

### Notifications ([notifications.md](./notifications.md))

| Method and path | Gate | Purpose |
| --- | --- | --- |
| `GET /api/notifications?limit=` | U or A | The bell: newest messages and the unread count ([details](./notifications.md#get-notifications)) |
| `POST /api/notifications` | U or A | `{ "action": "read_all" }` marks all read ([details](./notifications.md#post-notifications)) |
| `POST /api/notifications/{id}` | U or A | "Okay": acknowledge a message that needs it ([details](./notifications.md#post-notifications-id)) |

### Leave: team and admin ([leave-admin.md](./leave-admin.md))

| Method and path | Gate | Purpose |
| --- | --- | --- |
| `GET /api/leave/team` | U or A; role tl or admin; `see_team` / `see_everyone` | People with balance, held, pattern, skills, TL, next leave |
| `GET /api/leave/team/{userId}` | same | One person: balances, requests of the last three months, two-week roster strip |
| `GET /api/leave/team-calendar?from=&to=&cells=1` | same | Team calendar (up to 45 days) |
| `GET /api/leave/controls` | `adminActor()` (any admin) | All settings, holidays, routing, daily limits, change log |
| `PUT /api/leave/controls` | `adminActor('controls')` | Change settings. All or nothing; needs a reason |
| `GET /api/leave/controls/holidays?day=` | `adminActor()` | Preview what adding or deleting a holiday does to balances |
| `POST /api/leave/controls/holidays` | `adminActor('controls')` | Add a holiday |
| `DELETE /api/leave/controls/holidays` | `adminActor('controls')` | Delete a holiday (takes back credits already given) |
| `GET /api/leave/adjustments` | `adminActor('adjust','cash_out')` (either) | People with balances and recent entries |
| `POST /api/leave/adjustments` | same, then `adjust` or `cash_out` by `kind` | Adjustment, cash-out or Paid in FnF; `requestId` makes it idempotent |
| `GET /api/leave/payroll?month=` | `adminActor('payroll')` | Payroll months and one month in detail |
| `POST /api/leave/payroll` | `adminActor('payroll')` | Download the payroll `.xlsx` for a month (records the pull) |
| `GET /api/leave/people` | `adminActor('role_change','people_manage')` | Everyone on the CX side with role, TL, dates, login |
| `POST /api/leave/people` | `adminActor('people_manage')` | Add a person (or rehire) and send the invite |
| `GET /api/leave/people/{id}?team=` | `adminActor('people_manage')` | Preview what a last day would cancel |
| `PATCH /api/leave/people/{id}` | `adminActor('role_change','people_manage')` then `role_change` (role, cancel-role, tl) or `people_manage` (last-days, login, resend) | One change on one person |
| `GET /api/leave/permissions` | `adminActor('permissions')` | The Permissions grid and its change log |
| `PUT /api/leave/permissions` | `adminActor('permissions')` | Switch one cell |
| `GET /api/leave/credit-status` | U or A; role admin; `credit_alerts` | Last credit runs and who has their credit |
| `POST /api/leave/credit-status/retry` | same | Fill missing credits, convert LOP, check again |
| `GET /api/leave/audit-log` | `adminActor()` | The audit feed (leave events and admin actions together) |
| `GET /api/cron/leave-sweep` | `Authorization: Bearer $CRON_SECRET` | Decide due requests, auto-cancel expired ones, mark Taken |
| `GET /api/cron/leave-credits?step=credit\|convert\|check` | same | Daily credits, LOP conversion and the 9 am check |

### Roster ([roster.md](./roster.md))

| Method and path | Gate | Purpose |
| --- | --- | --- |
| `GET /api/roster` | RV | The roster grid for a day, week or month |
| `POST /api/roster/assignments` | RM; `roster_set`; scope: own team (TL) or anyone (admin) | Schedule a roster type change |
| `PATCH /api/roster/assignments/{id}` | RM; `roster_set` | Edit a scheduled change |
| `DELETE /api/roster/assignments/{id}` | RM; `roster_set` | Cancel a scheduled change |
| `POST /api/roster/assignments/preview` | RM; `roster_set` | What a change would do to leave, nothing saved |
| `PUT /api/roster/channels` | RM; `roster_set` | Set a person's work channels |
| `GET /api/roster/extra-marks?userId=` | RM; `extra_days` | Week-offs a person can be marked as having worked |
| `POST /api/roster/extra-marks` | RM; `extra_days` | Mark a week-off as an extra day worked |
| `POST /api/roster/reporting-lines` | RM; `role_change` | Set a person's team lead from today |
| `GET /api/roster/statement?userId=` | RV; own, own team (TL) or anyone (admin) | A person's balance statement (the same data as `/api/leave/statement`, different gate) |

---

## 11. How to call it

Use a placeholder host and cookie. Replace `$BASE` and `$COOKIE`.

```bash
BASE=https://portal.example.com          # http://localhost:3000 for local dev
```

### 11.1 With a session cookie (every endpoint except cron)

Production (https) cookie name:

```bash
COOKIE='__Secure-next-auth.session-token=<PASTE_JWT_HERE>'

# read
curl -sS "$BASE/api/leave/me" -H "Cookie: $COOKIE"

# write (JSON body)
curl -sS -X POST "$BASE/api/leave/requests" \
  -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"start":"2026-12-28","end":"2026-12-29","startHalf":"full","endHalf":"full","reason":"Family function (demo)"}'
# => {"id":"LV-10453"}

# one-day half day: send BOTH halves, equal
curl -sS -X POST "$BASE/api/leave/requests" \
  -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"start":"2026-12-30","startHalf":"second","endHalf":"second","reason":"Appointment (demo)"}'
```

Local or plain-http dev uses the unprefixed name:

```bash
COOKIE='next-auth.session-token=<PASTE_JWT_HERE>'
curl -sS "$BASE/api/leave/calendar?month=2026-12" -H "Cookie: $COOKIE"
```

An expired or wrong cookie gives `401 {"error":"Unauthorized"}`. A valid cookie without the skill gives `403 {"error":"Forbidden. Missing skill: leave:use:access"}`.

### 11.2 Get a session cookie with curl

next-auth's credentials flow. **[verify]**: this is the standard next-auth v4 flow, not exercised against this deployment (the app's own login page calls `signIn('credentials', { email, password, redirect: false })`). Sign-in is limited to 10 tries per 15 minutes and only `@wintwealth.com` emails.

```bash
JAR=$(mktemp)
CSRF=$(curl -sS -c "$JAR" "$BASE/api/auth/csrf" | sed -E 's/.*"csrfToken":"([^"]+)".*/\1/')
curl -sS -b "$JAR" -c "$JAR" -X POST "$BASE/api/auth/callback/credentials" \
  --data-urlencode "csrfToken=$CSRF" \
  --data-urlencode "email=<YOUR_EMAIL>" \
  --data-urlencode "password=<YOUR_PASSWORD>" \
  --data-urlencode "json=true"
# then use the jar for calls:
curl -sS -b "$JAR" "$BASE/api/leave/me"
```

### 11.3 Cron endpoints (bearer secret)

```bash
curl -sS "$BASE/api/cron/leave-sweep" -H "Authorization: Bearer $CRON_SECRET"
# => {"ok":true,"decided":0,"cancelled":0,"taken":0}

curl -sS "$BASE/api/cron/leave-credits?step=check" -H "Authorization: Bearer $CRON_SECRET"
```

A missing or wrong secret gives `401 {"error":"Unauthorized"}`. These routes do not use the session; a cookie does not help.

### 11.4 Reading an error

```bash
curl -sS -i -X POST "$BASE/api/leave/approvals/LV-10453" \
  -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"action":"approve","reason":"Fine"}'
# HTTP/2 409
# {"error":"This request changed, please refresh."}
```

Branch on the status; show `error` to people as-is; treat a `409` starting `OVER_LIMIT: ` as "ask for confirmation and resend with `overLimitOk: true`".
