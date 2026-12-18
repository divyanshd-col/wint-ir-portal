# TRD-08 People management

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-11-people-management](../prd/PRD-11-people-management.md) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. Dates are IST strings (`today()` in `lib/leave-people.ts` is `toIstDate(new Date())`). Anything not confirmed from code or config is marked **[verify]**.

---

## 1. Overview and scope

People management lets an admin (HR, Sr TL, Manager) add people, change roles, change team leads, enter last days, stop or turn on logins, and resend invites, all from `/leave/people`. Every change is one transaction, needs a reason where it changes state, and is written to the audit log. Logins use the portal's invite flow: the person gets an email and sets their own password.

| Area | Where |
|---|---|
| Add a person (new, or rehire) and the first credit | `addPerson`, `creditJoiner` |
| Invite email and resend | `app/api/leave/people/route.ts`, `[id]/route.ts`, `createSignupToken`, `sendInviteEmail` |
| Roles and levels; scheduled role changes | `changeRole`, `cancelRoleChange`, `applyRole`, table `role_changes` |
| Team lead changes | `changeTl`, table `reporting_lines` |
| Last day in team and in org; automatic exit | `previewLastDays`, `saveLastDays`, `cancelForExit`, `applyDue` |
| Login stop and turn on | `setLogin` |
| Rehire | inside `addPerson` |
| Joiners (first credit on the joining date) | `runJoiners` (TRD-05), `creditJoiner` |
| Pure rules shared with the screen | `lib/leave-people-rules.ts` |

Out of scope: how credits are computed (TRD-05), the Permissions rules `role_change` and `people_manage` as a grid (TRD-09), the portal's general user administration outside `/leave/people` (`lib/users.ts` beyond the invite helpers).

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-people.ts` | All people flows: `peopleList`, `previewLastDays`, `addPerson`, `changeRole`, `cancelRoleChange`, `changeTl`, `saveLastDays`, `setLogin`, `inviteTarget`, `applyDue`. Internal helpers `target`, `hasLeft`, `reportsOf`, `applyRole`, `log`, `adminIds`. `ADVISORY = 727001`. |
| `lib/leave-people-rules.ts` | `PERSON_ROLES`, `LEAVE_ROLES`, `LEVELS`, `ROLE_LABEL`, `partMonthCredit`, `MAX_JOIN_AHEAD_DAYS = 90`, `firstOfMonth`, `EXIT_CANCEL_STATUSES`, `validateLastDays`, `isIso`. No database. |
| `app/api/leave/people/route.ts` | `GET` list (also runs `applyDue`), `POST` add (invite email after commit). |
| `app/api/leave/people/[id]/route.ts` | `GET` last-days preview, `PATCH` actions `role`, `cancel-role`, `tl`, `last-days`, `login`, `resend`. |
| `app/api/cron/leave-credits/route.ts` | Runs `applyDue` in the 00:00 IST credit step (TRD-05). |
| `lib/leave-credits.ts` | `creditJoiner`, `runJoiners`, `yearlyLeaveCount`, `monthlyAmount`, eligibility SQL. |
| `lib/leave-requests.ts` | `cancelForExit`, `addEvent`, `notify`, `tlOfPerson`, `lockApplicant`. |
| `lib/users.ts` | `createSignupToken` (15-day single-use token, hashed in `signup_tokens`, supersedes earlier unused tokens), `completeSignup` (sets password, `invited` to `active`), `audit` (writes `identity_audit`). |
| `lib/mailer.ts` | `mailerConfigured`, `sendMail`, `buildSignupLink`, `sendInviteEmail` (nodemailer; `EMAIL_USER`, `EMAIL_APP_PASSWORD`, `EMAIL_SMTP_HOST` default `smtp.gmail.com`, `EMAIL_SMTP_PORT` default 465, `EMAIL_FROM`). |
| `lib/identity.ts` | `normalizeName`, `normalizeEmail`, `isAllowedEmail` (work domain `@wintwealth.com`). |
| `auth.ts` | next-auth credentials login: refuses non-active users, with different messages for `invited` and `disabled`. |
| `components/hrms/leave/PeopleScreen.tsx` | The screen; uses `can.roleChange` and `can.peopleManage` to hide actions. |
| `components/hrms/nav.ts` | Menu entry for People, gated by `role_change` or `people_manage`. |

```mermaid
sequenceDiagram
  participant A as Admin screen
  participant API as POST /api/leave/people
  participant DB
  participant M as Mailer
  A->>API: name, email, role, level, tlId, patternId, joinedOn, reason
  API->>DB: BEGIN, lock 727001, validate
  API->>DB: insert or reuse users row (status invited)
  API->>DB: reporting_lines, roster_assignments
  API->>DB: creditJoiner if the joining date is today or earlier
  API->>DB: identity_audit invite, hrms_audit person_added
  API->>DB: COMMIT
  API->>DB: createSignupToken (own transaction)
  API->>M: sendInviteEmail
  API-->>A: ok, credit, creditAt, emailed
```

---

## 3. Data model

### 3.1 `users` (013, 031, 052)

| Column | Notes |
|---|---|
| `user_id` | Serial in 1000 to 9999. |
| `email` | UNIQUE; compared case-insensitively in `addPerson`. |
| `name` | UNIQUE; `addPerson` also checks `LOWER(name)` for a friendly 409. |
| `status` | `invited`, `active`, `disabled`. |
| `role` | `agent`, `quality`, `tl`, `admin`. |
| `password_hash` | `NULL` until the person sets a password (a rehire resets it to `NULL`). |
| `status_changed_at`, `status_changed_by` | Set on login changes; the exit job writes `'system'`. |
| `platform_domain` | `cx` for everyone created here (`031`); `pcg` users are never touched. |
| `is_super_admin` | Excluded from the screen and from every action. |
| `joined_on DATE` (052) | Joining date; start of credit eligibility. |
| `last_day_team DATE`, `last_day_org DATE` (052) | Last day in the team and in the org. |
| `level VARCHAR(2)` CHECK `L1, L2, L3` (052) | Agents only (set to `NULL` for other roles at add). |

### 3.2 `role_changes` (052)

| Column | Notes |
|---|---|
| `id`, `user_id`, `from_role`, `to_role`, `effective_on DATE`, `reason`, `created_by_user_id`, `created_at` | |
| `applied_at`, `cancelled_at` | Both `NULL` means pending. |

Unique partial index `uq_role_changes_pending (user_id) WHERE applied_at IS NULL AND cancelled_at IS NULL`: one pending change per person.

### 3.3 Tables used from elsewhere

| Table | Use |
|---|---|
| `reporting_lines` (035) | PK `(user_id, effective_from)`; `tl_user_id`. The TL on a date is the latest row with `effective_from <=` that date. |
| `roster_assignments` (035/036) | First pattern at joining; unique `(user_id, effective_from) WHERE cancelled_at IS NULL`. |
| `roster_patterns` | Pattern must exist. |
| `leave_ledger` | First credit (`credit_key` `monthly:` or `join:`), rehire clear-out (`rehire:<date>`). |
| `leave_requests`, `leave_days`, `leave_events`, `notifications` | Exit cancellation, moving waiting requests, notices. |
| `signup_tokens` | Invite tokens (hashed). |
| `agents` | QA-side agent record; `status` toggled on rehire, login change and exit (matched by `user_id` or case-insensitive name). |
| `hrms_audit`, `identity_audit` | Audit (two tables, see section 9). |

---

## 4. Core logic and algorithms

### 4.1 The list: `peopleList(db, meId)`

One query over non-PCG, non-super-admin users, ordered by (disabled last, then name). Per person: role, level, status, `left` (`status = 'disabled' AND last_day_team < today`), joined date (`COALESCE(joined_on, created_at::date)`), TL (latest reporting line `<= today`), last days, pending role change, `waiting` (own requests `Pending for approval` with `with_level = 'tl'`), `reports` (agents with status active or invited whose latest line points to this person), balance, `isMe`. Also returns active TLs, roster patterns, the monthly amount (`monthlyAmount(yearly)` or `null`), roles and `maxAhead`.

### 4.2 Add a person: `addPerson(tx, actor, input)`

Validation, before the lock unless noted:

| Check | Rule |
|---|---|
| Name | `normalizeName`; required; at most 100 characters. |
| Email | `normalizeEmail`; must satisfy `isAllowedEmail` (the work domain). |
| Role | One of `PERSON_ROLES` (`agent, tl, quality, admin`). |
| Level | Agents only; `L1`, `L2`, `L3`, default `L1`; `NULL` for other roles. |
| Joining date | Valid ISO date; not before the 1st of this month; not later than today + 90 days. |
| Reason | `cleanReason` (required, at most 500 characters). |
| Pattern | Required for `LEAVE_ROLES` (`agent, tl, quality`); must exist in `roster_patterns`. |
| TL | Required for agents: active TL, non-PCG, not super admin. |
| Yearly count | Required for leave roles (409 "Set the yearly leave count in Controls first, so the first credit can be worked out."). |

Then `pg_advisory_xact_lock(727001)` and:

1. Load any existing row with the same email (`FOR UPDATE`); check the name is not used by another user (409).
2. **New person:** `INSERT INTO users (email, name, role, level, status, created_by, platform_domain, joined_on)` with `status = 'invited'`, `platform_domain = 'cx'`.
3. **Rehire** (existing row): allowed only if the old row is not PCG or super admin, `status = 'disabled'`, and `hasLeft` (a `last_day_team` strictly before today). A positive old balance blocks (409: record it as Paid in FnF first); a negative old balance is cleared with an `Adjustment` ledger line `+|balance|` keyed `rehire:<joinedOn>` (no `payroll_month`). The row is updated in place: new name, role, level, `status = 'invited'`, `password_hash = NULL`, `platform_domain = 'cx'`, new `joined_on`, last days cleared, `status_changed_by = actor email`; pending `role_changes` are cancelled; `agents.status` is set to `active`. History stays with the same `user_id`; the balance does not carry over.
4. Reporting line (agents): `INSERT INTO reporting_lines ... ON CONFLICT (user_id, effective_from) DO UPDATE` with `effective_from = joinedOn` if it is today or earlier, otherwise today.
5. Roster: `INSERT INTO roster_assignments` effective on `joinedOn` (upsert on `(user_id, effective_from) WHERE cancelled_at IS NULL`).
6. First credit: if the role earns leave and `joinedOn <= today`, `creditJoiner(tx, userId, joinedOn, yearly, actor.userId)` now; otherwise the 00:00 cron credits it on the joining date (`runJoiners`). Part-month maths in TRD-05 4.4.
7. Audit: `identityAudit('invite', ...)` and `hrms_audit` `person_added` with `{ role, level, tlId, patternId, joinedOn, rehire, credit, reason }`.
8. Result: `{ userId, name, email, role, rehire, joinedOn, credit, creditAt }` (`creditAt` is the joining date when the credit is still to come).

The route then, outside the transaction, if `mailerConfigured()`: `createSignupToken(userId, email)` and `sendInviteEmail`. The response includes `emailed`. A failure is logged (`[people] invite email failed:`) and the person stays `invited`; an admin can resend.

An `admin` role can be added by this flow (no pattern, TL or credit needed).

### 4.3 Invite and first login

`createSignupToken`: 32 random bytes, `base64url`; its SHA-256 hex hash is stored in `signup_tokens` with the user's id, normalised email and expiry (`SIGNUP_TOKEN_TTL_DAYS`, 15 days); earlier unused tokens for the user are marked used first, so a resend supersedes the old link. `completeSignup` verifies token, expiry and that the token's email still matches the user, sets the password and flips `invited` to `active`. Login before that fails in `auth.ts` with the "invited" message; a `disabled` user gets "Your account has been disabled. Please contact an admin."

Resend: `PATCH ... { action: 'resend' }`: 409 if the mailer is not configured; `inviteTarget` (409 unless `status = 'invited'`) writes `invite_resent` and `identityAudit('resend_invite')`; then a new token and email.

### 4.4 Roles and levels

`PERSON_ROLES = agent, tl, quality, admin`; `LEVELS = L1, L2, L3` (agents). Level is set only when adding a person.

`changeRole(tx, actor, userId, { to, on, reason })`:

1. `to` must be a role; `on` a valid date between `2020-01-01` and today + 365; reason required.
2. Lock 727001; `target()` (not self, not PCG, not super admin; 404 otherwise); a disabled person is refused (409).
3. `to === current role` is refused (409). A TL who still has reports cannot change role (409 "n people report to X. Change their TL first.").
4. `on <= today` (a past or current date): any pending change is cancelled, a `role_changes` row is inserted already applied, `applyRole` runs now, audit `role_changed`. "A past date is for the record only: nothing before today is recalculated."
5. Future date: an existing pending change is edited in place (audit `role_change_edited`); otherwise inserted (audit `role_change_scheduled`). Returns `applied: false`.

`applyRole(tx, user, to, actorId, actorEmail)`: `UPDATE users SET role`; if the new role is not `agent`, requests the person has `Pending for approval` with `with_level = 'tl'` move to `with_level = 'admin'` (event `moved_up`, notification to the other active admins); writes `identityAudit('role_change')`.

`cancelRoleChange`: sets `cancelled_at` on the pending row (409 if none); audit `role_change_cancelled`.

`applyDue` applies due scheduled changes (4.7).

### 4.5 Team lead: `changeTl(tx, actor, userId, tlId, reason)`

- Reason required; lock 727001; person must be an agent and not disabled; new TL must be an active non-PCG TL; same TL as today is 409.
- `INSERT INTO reporting_lines (user_id, tl_user_id, effective_from = today)` (`ON CONFLICT (user_id, effective_from) DO UPDATE`).
- Waiting requests "follow the TL" dynamically (who decides is read from the reporting line): the code only writes a `moved_up` event per waiting request, and notifies the new TL. Audit `roster_team_lead_changed` `{ from, to, reason }`.
- There are no future-dated TL changes and the old TL is not notified.

### 4.6 Last days and exit

`validateLastDays(team, org, today)` (pure): both valid dates; team not before today; org not before team; org not more than two years ahead.

`previewLastDays(db, userId, team)`: lists requests that would be cancelled (status in `EXIT_CANCEL_STATUSES` = `In process, Pending for approval, Approved, Auto-approved` and `end_date > team`) and the number of agents who still report to the person.

`saveLastDays(tx, actor, userId, { team, org, reason })`:

1. Validate; reason required; lock; `target()`; disabled person refused.
2. For each request matching the preview: `cancelForExit(tx, leaveId, actor.userId, team, reason)`: locks the applicant, sets the request `Cancelled (exit)`, marks its `upcoming` days `cancelled`, gives the upcoming leave days back with a ledger line `Leave days given back` (only for requests that were approved), writes a `cancelled` event, notifies the person and (if it was approved) the TL or admins. The whole request is cancelled, not trimmed to the last day.
3. `UPDATE users SET last_day_team, last_day_org`; audit `last_days_set`.

There is no action to clear or move a last day earlier than today; a later date can be saved again (the call is repeatable while the person is not disabled).

**Automatic exit** (`applyDue`): users with status `active` or `invited`, `last_day_team < today` (non-PCG), each in its own transaction under lock 727001: re-check, `UPDATE users SET status = 'disabled', status_changed_by = 'system'`, `agents.status = 'inactive'`, `identityAudit('status_change', ... why: 'last day passed')`, `hrms_audit` `person_exited`, notification to every other active admin ("... They now show under Paid in FnF."). So the login stops the day after the last day in the team. It runs at 00:00 IST in the credit cron and whenever the People list is opened.

```mermaid
flowchart LR
  S["Admin saves last days"] --> C["Requests past the last day: Cancelled (exit), days given back"]
  S --> U["users.last_day_team and last_day_org set"]
  U --> D{"last_day_team before today?"}
  D -- no --> W["Still active"]
  D -- yes --> X["applyDue: status disabled, agents inactive, admins notified"]
  X --> F["Shows under Paid in FnF (TRD-07)"]
  X --> R["Rehire later: add again with same email"]
```

### 4.7 Scheduled role changes: `applyDue` second half

For each pending `role_changes` row with `effective_on <= today` (ordered by date, id), in its own transaction under lock 727001: re-read the row `FOR UPDATE`; if the person is missing or disabled, cancel the change; if the person already has the target role, mark applied; if the person is a TL who still has reports, do nothing (it waits, silently, until reports are moved); else `applyRole`, mark applied, audit `role_changed` with `scheduled: true`.

### 4.8 Login: `setLogin(tx, actor, userId, on, reason)`

- `on` must be a boolean; reason required; lock; `target()`.
- Turning on: only if currently `disabled`; refused if `hasLeft` ("To bring them back, add them as a new person. A rehire gets a new record."); the new status is `active` if a password exists, else `invited`.
- Stopping: refused if already disabled; status becomes `disabled`.
- Updates `users.status`, `status_changed_*`, `agents.status`; writes `identityAudit('status_change')` and `hrms_audit` `login_on` or `login_stopped`.
- A login stop does not cancel or move the person's requests (only last days do).

### 4.9 Joiners and credit

A new person becomes eligible for credits as soon as `joined_on` is set, even while `invited` (`ELIGIBLE` in `lib/leave-credits.ts`). Credit on the day: `creditJoiner` (inside `addPerson` or `runJoiners`). Credit key and amount rules are in TRD-05; at most one first credit per person per month through the unique credit key.

### 4.10 Locks and order

Every write takes `pg_advisory_xact_lock(727001)` first, then the user's row `FOR UPDATE` (`target()`), and request rows inside `cancelForExit` via `lockApplicant`. This is the same order the leave engine uses (lock, applicant user row, request row).

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/leave/people` | GET | List and dialog data (`me`, `mailer`, `can`, `today`, `monthly`, `people`, `tls`, `patterns`, `roles`, `maxAhead`); runs `applyDue` first. `503` if leave tables are missing. | Admin with `role_change` or `people_manage` on |
| `/api/leave/people` | POST | `addPerson`, then invite email. Response includes `emailed`. | Admin with `people_manage` on |
| `/api/leave/people/[id]?team=YYYY-MM-DD` | GET | `previewLastDays`. | Admin with `people_manage` on |
| `/api/leave/people/[id]` | PATCH `{ action: 'role', to, on, reason }` | `changeRole` | `role_change` |
| same | PATCH `{ action: 'cancel-role' }` | `cancelRoleChange` | `role_change` |
| same | PATCH `{ action: 'tl', tlId, reason }` | `changeTl` | `role_change` |
| same | PATCH `{ action: 'last-days', team, org, reason }` | `saveLastDays` | `people_manage` |
| same | PATCH `{ action: 'login', on, reason }` | `setLogin` | `people_manage` |
| same | PATCH `{ action: 'resend' }` | New invite email | `people_manage` |

Errors: `HttpError` statuses (400 validation, 403 self-edit, 404 not found, 409 state conflicts) through `withLeaveErrors`.

---

## 6. Security and permissions

| Control | Detail |
|---|---|
| Authentication | `adminActor(...)` (skill check, active DB user, CX domain, role `admin`). |
| Permissions rules | `role_change` covers role changes, cancelling them and TL changes; `people_manage` covers adding, last days, login and resend. The PATCH route checks the rule after the generic admin check: `requireRule('admin', action is role/cancel-role/tl ? 'role_change' : 'people_manage')`. The list needs either rule. The screen hides actions using `can`. |
| Self-protection | `target()` refuses the actor's own record (403) and refuses PCG users and super admins (404). `saveAdjustment`-style self checks live in TRD-07. |
| Domain | New emails must be on the work domain; users are created with `platform_domain = 'cx'`. |
| Invite security | Tokens are random, single-use, expire in 15 days, stored hashed; a new token supersedes older ones; the token is bound to the email at issue and re-checked at completion. |
| Auditing | Every action writes `hrms_audit` with a reason; identity changes also write `identity_audit`. |
| Login enforcement | `auth.ts` rejects non-active users at sign-in. Leave APIs re-check `users.status = 'active'` on every call (`leaveActor`). Already issued JWT sessions are not revoked by status changes [verify for non-leave portal APIs]. |
| Privilege | The add flow can create an `admin`; only `people_manage` guards it [verify this is intended]. |

---

## 7. Concurrency, consistency and idempotency

| Concern | Mechanism |
|---|---|
| Serialisation | Advisory lock 727001 (shared with decisions, balances, adjustments, conversions, sweep). |
| Row locks | `FOR UPDATE` on the target user, the pending `role_changes` row, the previous user row on rehire. |
| Atomicity | One transaction per action (record, reporting line, roster, credit, audit). The invite email and token are after commit and separate. |
| Double add | Unique email and name; the existing-row path returns 409 for active records. |
| Double credit | `credit_key` unique index; `creditJoiner` returns `null` when already credited. |
| One pending role change | Unique partial index `uq_role_changes_pending`; `changeRole` edits the pending row rather than inserting. |
| Same-day TL change | `ON CONFLICT (user_id, effective_from) DO UPDATE` replaces the line. |
| Exit job | Each person is its own transaction with a re-check inside the lock, so it is safe to run from the cron and from People GET at once. |
| Ordering gap | In `addPerson` the TL and pattern checks run before the advisory lock; a TL who stops being active in between is not re-checked [low risk]. |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Email send fails or mailer not configured | The person exists as `invited`; response has `emailed: false`. With no mailer, `createSignupToken` is not even called, so no token exists | Fix mail settings, then use Resend (it needs the mailer). Without a mailer no signup link is produced by this flow [verify another route]. |
| Token expired (15 days) | Signup fails | Resend. |
| Exit job missed | Login continues until the next cron or the next People GET | Open People, or wait for 00:00. |
| `applyDue` throws for one person | The error propagates and the rest wait (no per-person catch); in the cron it becomes a 500 for the whole credit step (TRD-05) | Fix the cause; rerun. |
| TL with reports scheduled for a new role | Change waits every night, silently | Move their reports to another TL. |
| Wrong last day | Cannot be cleared | Save a later date (cancelled requests stay cancelled). |
| Login stopped by mistake | Turn it on (not allowed once the person has left) | Use "turn on" before the last day passes. |
| Rehire blocked by balance | 409 with the amount | Record Paid in FnF (TRD-07), then add again. |
| Joining date missed at month end | `runJoiners` only covers the current month | See TRD-05 limitations. |

---

## 9. Observability

- `hrms_audit` actions from this feature: `person_added`, `role_changed`, `role_change_scheduled`, `role_change_edited`, `role_change_cancelled`, `roster_team_lead_changed`, `last_days_set`, `login_on`, `login_stopped`, `invite_resent`, `person_exited` (actor `NULL` for the system). Shown in the audit log (`auditFeed`, `lib/leave-audit.ts`), which has a label for each of these codes (for example "Person added", "Login stopped (last day passed)").
- `identity_audit` (portal identity trail): `invite`, `role_change`, `status_change`, `resend_invite`.
- Notifications to admins on automatic exit and on requests moved to admins; to the new TL on a TL change; to the person on exit cancellation.
- Server log lines: `[people] invite email failed: <message>`.
- The People screen shows scheduled changes, left people and balances; no metrics.

---

## 10. Testing

| File | Covers |
|---|---|
| `scripts/leave-people.test.ts` | `partMonthCredit` (joining on the 1st is the full monthly credit, part-month rounding up), `validateLastDays`, `isIso`. |
| `scripts/leave-permissions.test.ts` | The `role_change` and `people_manage` rule definitions and who they apply to. |
| `scripts/hrms.test.ts` | Menu gating by role and rules. |

Not unit tested: `addPerson`, rehire, `changeRole`, `changeTl`, `saveLastDays`, `cancelForExit`, `setLogin`, `applyDue`, the invite flow and the routes. The external API and browser regression suites live outside this repository.

---

## 11. Migration and rollout

| Migration | Adds |
|---|---|
| `db/migrations/013_users_and_identity.sql` | `users`, `signup_tokens`, `identity_audit`. |
| `db/migrations/014_identity_audit_profile_actions.sql` | More `identity_audit` actions. |
| `db/migrations/031_add_platform_domain_and_super_admin.sql` | `platform_domain`, `is_super_admin`. |
| `db/migrations/035_roster.sql`, `036_roster_rotation.sql` | `roster_*`, `reporting_lines`, `hrms_audit`. |
| `db/migrations/052_hrms_admin.sql` | `users.joined_on`, `last_day_team`, `last_day_org`, `level`; `role_changes`; payroll and permissions tables. Applied with `scripts/apply-052-hrms-admin.mjs`. |

Rollout: apply 052; set mail environment variables (`EMAIL_USER`, `EMAIL_APP_PASSWORD`, optionally `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_FROM`); set `yearly_leave_count` in Controls; confirm the 00:00 credit cron runs (it carries `applyDue`). Existing people without `joined_on` keep working (their start date is `created_at::date`).

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **Last days cannot be cleared or moved into the past.** `validateLastDays` rejects a team date before today and there is no "withdraw" action. A request cancelled for exit is not restored.
2. **Role change leaves related data alone.** `changeRole` does not touch `level`, `reporting_lines` or roster. An agent promoted to TL keeps `level`; a TL changed to agent has no reporting line and their requests go to an admin; any change to `admin` removes the person from credits and leave (balance stays) [verify intended].
3. **Scheduled change for a TL with reports waits silently** each night in `applyDue`; nobody is told.
4. **`applyDue` runs on every People GET** (writes on a read) and has no per-person error handling.
5. **A login stop does not handle waiting requests.** A request still `In process` when its applicant stops being `active` or changes to a non-leave role makes `computeRequest` throw 403, and `finalizeOne`/`sweepDue` (`lib/leave-requests.ts`) do not catch it, so one such request could fail every sweep until it is cleared [verify with a test; window is the 5-minute In process period].
6. **Invite without a mailer produces no token** (`createSignupToken` is only called when `mailerConfigured()`), and Resend also requires the mailer, so a server without mail settings cannot onboard a person through this screen [verify another route exists].
7. **Admins can add admins** under `people_manage` alone.
8. **TL resolution uses different dates.** `peopleList`, `reportsOf`, `previewLastDays` use IST today; `tlOfPerson` (`lib/leave-requests.ts`) and `basePeople` (`lib/leave-team.ts`) use database `CURRENT_DATE` (UTC) while `changeTl` writes `effective_from = IST today`; for about five and a half hours after midnight IST a new TL is visible to People but not to approvals [verify the Neon session time zone].
9. **No future-dated TL change** and the previous TL is not told.
10. **Add is limited to this month onward** (joining date not before the 1st of the current month), so earlier joiners cannot be recorded with their true date.
11. **Part-month credit rounds up to a whole day**, which can exceed the monthly credit (TRD-05).
12. **Rehire edge:** a person stopped with "stop login" and no last day cannot be re-added (`hasLeft` is false) and must be turned on instead; a negative old balance is written off with an `Adjustment` that has no payroll month, so the payroll report ignores it while Recent lists it.
13. **`agents` table coupling.** Status is mirrored by `user_id OR LOWER(name)`; a name match can touch an unrelated agent row [verify].
14. **Level is only set at add** and only for agents; nothing edits it afterward.
