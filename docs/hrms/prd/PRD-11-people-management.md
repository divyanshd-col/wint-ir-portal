# HRMS People management: add people, roles, TLs, last days, logins

> Retrospective PRD. The feature is built and shipped (commit `cead704`, 17 Dec 2026, "People management and Payroll report"; permissions enforcement in `8478b5d`). This document describes what the code does today. Where the reason for a decision is not written down anywhere, it says "Inferred from the design — confirm".
> Part of the HRMS PRD set. Start at [PRD-00 HRMS overview](./PRD-00-hrms-overview.md).

---

## 1. Problem Statement

### Summary

Before this screen, the people in HRMS (roster and leave) were whoever already had a portal login, and changes such as a new joiner, a promotion, a new TL or a leaver were done by a developer in the database. People management gives admins one screen to add a person with their first leave credit, change a role or TL, enter last days, stop or restart a login, and resend an invite. A leaver's login stops by itself the day after their last day in the team, their open leave is cancelled, and they move to "Paid in FnF".

### Problem:

**What is the problem?**

- Joiners, role changes, TL changes and exits affect leave balances, who approves what, the roster and the payroll file. If they are done by hand they are easy to get wrong (a joiner with no credit, a leaver who can still apply for leave, a request waiting with a TL who has left).
- A leaver's open and approved leave must be handled correctly or payroll is wrong.
- A person who has left must not be able to log in, and there must be a record of who stopped them and why.
- Account creation must not require someone to know or hand out a password.

**Why are we picking this?**

- Inferred from the design — confirm: the prototype (`page-people.jsx`) puts People management in the Admin group with the promise "Every change is logged. Nobody can edit their own record." It treats joining, role changes, TL changes, last days and logins as one job for HR and the leadership, with side effects (credit, rerouting, cancellation) done by the system.
- The build reuses the portal's existing invite and signup flow instead of the prototype's "the developer sets the first password". Inferred from the design — confirm the reason (no new password handling, no developer step).

**Why are we prioritizing this now?**

- Inferred from the design — confirm: the credit engine (8 Dec), Controls, team views and Apply on behalf were already live. Joiner credits, TL routing and exit handling all depend on knowing who is in the team and when they joined or left, so the people record had to become something the system maintains. It shipped with the Payroll report because the payroll file needs joining and last days (days worked, "paid, not rostered").

---

## 2. Objective

**Goal:** an admin can add a person, change their role or TL, enter their last days and stop or restart their login from one screen, in a way that keeps balances, approvals, the roster and the payroll file correct without any other manual step, and every change is logged with a reason.

**Non-goals**

- Not a place to reset passwords. The footer says "Password resets are done by the developer, not in the app".
- Not a place to edit your own record. Nobody can edit their own record, whatever their permissions.
- Not an editor for name or email after creation (not built).
- Not a way to manage PCG-domain users or super admins. They are not listed and cannot be targeted.
- Not separate Sr TL or Manager roles. The four portal roles are Agent, TL, Quality and Admin ("Admin (HR or Manager)"). A Sr TL is added as a TL.
- Not a profile or Slack-linking screen (the prototype has one; it is not built).
- Not a way to delete a person. A person who leaves is stopped, never removed.
- Not a way to bring back a leaver by turning the login on. A rehire is done with "Add a person" (see Section 4).

---

## 3. Success Metrics

All numbers below are **Proposed — confirm with team**. Nothing has been measured yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| Primary: new joiners who finish setting their password within the 15-day invite window | Not measured yet | 95% (Proposed — confirm with team) | From `identity_audit` `invite` and `signup_completed`, per joiner. Invites that cannot be emailed (mailer not set up) are the main risk |
| Guardrail: leavers whose login is still On after the day following their last day in the team | Not measured yet. Enforced by code: the daily job stops it at 12:00 am IST | 0 (Proposed — confirm with team) | Users with `last_day_team` before today and status active or invited |
| Guardrail: joiners with no first credit on their joining date (or the next daily job) | Not measured yet. Enforced by code: first credit is given when the person is added, or by the daily joiner job | 0 (Proposed — confirm with team) | Compare `person_added` audit rows with `join:` / `monthly:` ledger credits |
| Guardrail: waiting requests left with a TL who no longer reports or can no longer approve | Not measured yet. Enforced by code: they move in the same transaction as the change | 0 (Proposed — confirm with team) | |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]`. Prototype source: `page-people.jsx`, `data-admin.jsx`.

### Where it lives

- Menu: Admin group › **People management**, at `/leave/people`. Admins only.
- The screen opens for an admin with either `role_change` or `people_manage` in Permissions (both On for Admin by default). The "Add a person" button, last days and login actions need `people_manage`. Role and TL changes need `role_change`. See [PRD-13](./PRD-13-permissions.md).

### The list

- Title **People management**. Subtitle: "Add people, change roles and TLs, enter last days and stop logins. Every change is logged. Nobody can edit their own record."
- **Search** field (placeholder "Name"), matches name or email. Button **Add a person** (hidden unless the admin has `people_manage`).
- Columns:

| Column | What it shows |
|---|---|
| Person | Avatar, name (" · you" on your own row), work email |
| Role | Role, with level for agents (L1, L2, L3). A blue "→ {Role} from {date}" if a role change is scheduled |
| TL / reports to | The person's TL, or the admin note for TLs and admins |
| Joined | Joining date |
| Last days | Last day in the team and in the org, if set |
| Login | Chip: **Active**, **Invited** (with **Resend invite**), or **Stopped** |
| Actions | **Role** (or **Edit role change**), **TL** (disabled unless the person is an agent), **Last days**, **Login** (Stop login / Turn login on) |

- Your own row shows "You can’t edit your own record" instead of actions. A stopped person's row shows only the Login action.
- Footer: "{n} active · {n} left[ · {n} stopped]" and "Password resets are done by the developer, not in the app".
- Empty search: "No one matches" / "Try a different name or email." Load error: "Couldn’t load people". Loading: skeleton rows.
- Everyone is listed except PCG-domain users and super admins.

### Flow 1: Add a person

Dialog **Add a person**. Fields:

| Field | Rule |
|---|---|
| Full name | Required, at most 100 characters |
| Work email | Must end in `@wintwealth.com`. Helper: "Used to log in and to match Slack." |
| Role | Agent, TL, Quality, "Admin (HR or Manager)" |
| Level | Agents only (L1 default). "A label only…" (it changes nothing in leave or payroll) |
| TL ("Reports to") | Agents must have an active TL. A TL is shown "An admin (requests go to an admin)". An Admin is shown "Nobody" |
| Roster pattern | "Pattern N · days off". Required for roles that take leave (agent, TL, quality) |
| Joining date | From the 1st of the current month to 90 days from today |
| Reason | Required (maximum 500 characters) |

Shown in the dialog:

- **First credit** preview: the leave the person gets on joining. A joiner on the 1st gets the full monthly credit; any other day gets a part-month credit (monthly credit × days left in the month including the joining day ÷ days in the month, rounded up to a whole day). The monthly credit is the yearly leave count from Controls ÷ 12 in quarter days.
- "Login: An invite email goes to the work email and they set their own password from it."
- Banners for an email that already belongs to someone: active ("already in the portal"), stopped but not left ("Turn their login on from the list instead"), left, left with a balance still owed, and "Set the yearly leave count in Controls first".

On **Add person**:

1. The person is created with status Invited (no password), the reporting line and roster pattern from the joining date.
2. The first credit is posted to the ledger now if the joining date is today or earlier; otherwise the daily job posts it on the joining date.
3. After the save, the invite email is sent. Toast: "{name} added. +X on {date}. Invite sent." or, if email is not set up on the server, "No invite email was sent, because email isn’t set up on this server." The person stays Invited and can be sent the invite again with **Resend invite**.

Rehire: adding the work email of someone who has left reuses their existing record (same user id, history kept). A balance still owed to them blocks it ("still has N days… Record it as Paid in FnF first"). A negative balance is cleared with an Adjustment entry. The record is reset to Invited, with a new joining date, no last days, no password and no pending role change. They start again from the joining date; the old balance does not carry over.

### Flow 2: Change role

Dialog **Change role** (or **Edit scheduled role change**): New role, Promotion date, Reason.

- A date of today or earlier applies at once. The dialog says: "A past date is for the record only. Nothing before today is recalculated. {Name} follows the {Role} rules from today."
- A future date (up to 365 days ahead) is scheduled. It shows in the list as "→ {Role} from {date}" and is applied by the daily job. **Cancel scheduled change** removes it. Only one pending change per person.
- A TL who still has people reporting to them cannot change role: "N people report to X. Change their TL first." If the date arrives while they still have reports, the change waits.
- When a person stops being an agent, any of their requests waiting with a TL move to an admin (with a "Now with an admin" timeline note and an admin notification).

### Flow 3: Change TL

Dialog **Change TL**: "Each person has one TL." Agents only; the new TL must be an active TL, and different from the current one. The change is effective today. A banner says waiting requests will move to the new TL; the new TL is notified ("{name} now reports to you. N waiting requests are with you now.").

### Flow 4: Last days

Dialog **Last days**: Last day in the team, Last day in the org (same day or later), Reason.

- The dialog previews **Leave that will be cancelled**: every request of that person that ends after the last day in the team and is still In process, Pending for approval, Approved or Auto-approved.
- "Between the two days … paid, not rostered. No leave, no credits." The payroll file shows these days separately.
- "Their TL: Can still add leave for them up to {date}". A warning appears when the person has reports of their own.
- **Continue** opens a confirmation, **Enter last days**: "…will be cancelled, including approved leave… Cancelled (exit) and can’t be brought back. … can’t apply for new leave from now, and their login stops after {date}."
- Dates cannot be in the past (today is fine) and cannot be more than 2 years away.
- At 12:00 am IST on the day after the last day in the team, the system stops the login, sets the person inactive in the roster, writes an audit line, and tells the admins ("…login has stopped: their last day in the team was X. They now show under Paid in FnF."). Nobody has to remember.

### Flow 5: Stop or restart a login

- **Stop login**: the person cannot sign in from now (they see "Your account has been disabled. Please contact an admin."), and every API call is re-checked against their status. Banner texts explain this in the dialog.
- **Turn login on**: restores Active if they have a password, or Invited if they never set one. Not available for someone who has left (last day in the team passed). They are brought back by adding them as a new person.

### States

| State | What the person sees |
|---|---|
| Loading / error / no match | As in "The list" above |
| Own row | "You can’t edit your own record" |
| Mailer not set up | Add works, toast says no invite was sent; Resend invite returns "Email isn’t set up on this server, so the invite can’t be sent." |
| Someone else changed the person first | The server re-checks inside the transaction (same role, same TL, already On) and answers 409 with the reason |
| Leaver | Row shows Stopped; the Adjustments screen lists them under Paid in FnF |

---

## 5. Tech Requirements

### Behaviour

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| List people | Admin with `role_change` or `people_manage` | `GET /api/leave/people` returns everyone except PCG and super admins, plus today, monthly credit, TLs, roster patterns, `maxAhead` (90), and which of the two rights the admin has | Also runs the daily exit/role job when opened, so the list is never behind |
| Add a person | Admin with `people_manage` | `POST /api/leave/people` in one transaction. Advisory lock 727001 | Invite email is sent after commit; `emailed` in the response |
| Name | Admin | Required, normalized, at most 100 characters. 409 if another person has the same name: "Someone named X already exists. Add a middle name or initial…" | Inferred from the design — confirm: names are how admins and TLs pick people across HRMS, so two identical names would be ambiguous |
| Email | Admin | Must be `@wintwealth.com` | Domain is fixed in code |
| Existing email, active | Admin | 409 | |
| Existing email, stopped, not left | Admin | 409 "Turn their login on from the list instead." | |
| Existing email, left | Admin | Rehire: reuses the same `users` row | See rehire rows |
| Rehire with balance > 0 | Admin | 409 "still has N days… Record it as Paid in FnF first" | Money owed must be settled first |
| Rehire with balance < 0 | Admin | An `Adjustment` ledger entry clears it, key `rehire:{date}` | Idempotent through the unique `(user_id, credit_key)` index |
| Rehire reset | System | Status Invited, `password_hash` null, new `joined_on`, last days cleared, pending role changes cancelled, roster agent status active | History (requests, ledger, audit) stays on the same user id |
| Role | Admin | One of agent, tl, quality, admin | |
| Level | Admin | Agents only, L1 / L2 / L3, default L1 | Label only |
| Agent without a TL | Admin | 400. Agent needs an active TL | |
| Roster pattern | Admin | Required for agent, TL and Quality | The roster assignment starts on the joining date |
| Joining date | Admin | From the 1st of this month to 90 days ahead (`MAX_JOIN_AHEAD_DAYS`) | Inferred from the design — confirm: back-dating beyond the month would need credits in payroll months that may already be locked |
| Yearly leave count not set | Admin | 409 "Set the yearly leave count in Controls first…" | No credit can be worked out |
| Reason | Admin | Required, at most 500 characters | |
| First credit | System | Joining on the 1st: full monthly credit, key `monthly:YYYY-MM`. Otherwise `partMonthCredit`, key `join:YYYY-MM`. Posted now if joining date is today or earlier; otherwise by the daily joiner job (`runJoiners`) | Whole-day round up on part months. Credit keys make it idempotent, so it cannot be given twice |
| Invite | System | Single-use signup token, valid 15 days, a new invite replaces older tokens. `completeSignup` sets the password and flips Invited to Active | Same flow as the portal's user invites. Written to `identity_audit` (`invite`, later `signup_completed`) |
| Resend invite | Admin with `people_manage` | `invite_resent`. 409 if the person is not Invited | 409 "Email isn’t set up on this server…" if no mailer |
| Self edit | Admin | 403: nobody can edit their own record | Applies to every action |
| PCG or super admin target | Admin | 404 | |
| Change role, date today or past | Admin with `role_change` | Applied at once, `applied_at` recorded | 409 if already that role |
| Change role, future date | Admin with `role_change` | Stored (or edited); applied by the daily job. Dates must be within 365 days ahead and not before 2020-01-01 | One pending change per person (unique partial index) |
| TL changing role with reports | Admin | 409 "N people report to X. Change their TL first." | Also blocks a scheduled change from applying until fixed |
| Role change to non-agent | System | Waiting requests with a TL move to an admin (`moved_up`) and admins are notified | Not done for a TL to agent change |
| Scheduled change, person disabled | System | Auto-cancelled by the daily job | |
| Change TL | Admin with `role_change` | Agents only. New TL must be an active TL and different. New reporting line effective today. Waiting requests get a `moved_up` event "Now with X: Y’s TL changed." and the new TL is notified | Audit action is `roster_team_lead_changed` (shared with the roster) |
| Preview last days | Admin | `GET /api/leave/people/[id]?team=YYYY-MM-DD` returns requests that would be cancelled and the number of reports | |
| Save last days | Admin with `people_manage` | Requests that end after the team last day, in In process, Pending for approval, Approved or Auto-approved, become `Cancelled (exit)`; only upcoming days are given back to the balance | Cancelled (exit) is final. Past days already taken stay |
| Last day rules | Admin | Both required; not in the past; org day not before team day; not more than 2 years ahead | Exact texts in Section 8 |
| Automatic exit | System | At 12:00 am IST (cron `leave-credits?step=credit`, via `applyDue`) and whenever People is opened: users with `last_day_team` before today and status active or invited become `disabled` (`status_changed_by` "system"), roster agent inactive | Audit `person_exited`; admins notified |
| Stop login | Admin with `people_manage` | Status `disabled`, roster agent status updated, `identity_audit` `status_change`, audit `login_stopped` | |
| Turn login on | Admin with `people_manage` | 409 if already On. 409 if the person has left. Otherwise Active (or Invited if no password), audit `login_on` | The 409 text says "A rehire gets a new record" but the code reuses the old record (see Open questions) |
| Role change and the open session | Person whose role changed | Permission decisions use the role in the database on every call, so the new role applies at once. Skills follow the role the person signed in with, so their menu and skills may stay as before until they sign in again (sessions last 8 hours) | Edge case; no forced sign-out |
| Sign-in | Stopped person | `auth.ts` refuses: "Your account has been disabled. Please contact an admin." | `leaveActor` also re-checks `status = 'active'` on every API call |
| Atomicity | System | Each action is one transaction; an `HttpError` inside rolls everything back | The invite email is the only thing outside it |

### Security and compliance weight

- **PII.** The screen and API expose names, work emails, roles, levels, TLs, joining and last dates and balances. Only admins with `people_manage` or `role_change` can load it. Names and emails also appear in the audit log and in the invite email.
- **Account control.** Creating and stopping logins is the access gate for the whole portal. Stop and exit change `users.status`, which `auth.ts` enforces at sign-in.
- **Payroll data.** Joining dates, last days, role changes that move people out of the payroll file (admins are not in it), the first credit and the cash value of a balance owed on rehire all feed payroll and FnF. See [PRD-12](./PRD-12-payroll-report.md).
- **Audit.** Every action writes `hrms_audit`; account changes also write `identity_audit`. The reason is stored with each.
- **Separation of duties.** "Nobody can edit their own record" blocks an admin from promoting themselves, stopping their own login or granting themselves credit.
- **Invite security.** Tokens are single-use, expire in 15 days and are replaced by a newer invite.
- **Not in scope of this screen.** Skills (`leave:use:access`, `roster:view:access`) are still granted in Settings › Skills. A new person may need those before they can see HRMS.

### Dependencies

- Migration `052_hrms_admin.sql`: `users.joined_on`, `last_day_team`, `last_day_org`, `level`; table `role_changes` (one pending per person). Applied with `scripts/apply-052-hrms-admin.mjs`.
- Credit engine (`lib/leave-credits.ts`, `partMonthCredit`), Controls (yearly leave count), roster patterns and reporting lines, leave requests (`cancelForExit`, `moved_up` events, notifications), the portal's invite and signup (`lib/users.ts`, `lib/mailer.ts`), Permissions (`role_change`, `people_manage`).
- Cron: `/api/cron/leave-credits` (12:00 am IST) for exits, due role changes and joiner credits. Needs `CRON_SECRET`.

### Rollout

- Shipped on 17 Dec 2026. Existing portal users are shown as they are; `joined_on`, last days and level are empty until set. Inferred from the design — confirm: whether existing people need a back-fill of `joined_on`.
- Email: invites need the mailer configured on the server, or admins must give people their invite another way. Confirm.

---

## 6. Analytics

### FE

No front-end analytics are wired in the HRMS screens today. Everything below is **Proposed**.

| Screen name | Event (`screen_name.action`) | Status |
|---|---|---|
| `people` | `people.view`, `people.search` | Proposed |
| `people` | `people.add_open`, `people.add_submit`, `people.add_error` | Proposed |
| `people` | `people.role_open`, `people.role_submit`, `people.role_cancel_scheduled` | Proposed |
| `people` | `people.tl_open`, `people.tl_submit` | Proposed |
| `people` | `people.last_days_open`, `people.last_days_continue`, `people.last_days_confirm` | Proposed |
| `people` | `people.login_stop`, `people.login_on`, `people.invite_resend` | Proposed |

### BE

What the code logs today:

| Where | Event |
|---|---|
| `hrms_audit` | `person_added` {role, level, tlId, patternId, joinedOn, rehire, credit, reason} |
| `hrms_audit` | `role_changed` (applied now, or by the daily job with `scheduled: true`), `role_change_scheduled`, `role_change_edited`, `role_change_cancelled` |
| `hrms_audit` | `roster_team_lead_changed` (shown as "Team lead changed") |
| `hrms_audit` | `last_days_set`, `person_exited` (system), `login_stopped`, `login_on`, `invite_resent` |
| `identity_audit` | `invite`, `role_change`, `status_change`, `signup_completed` (portal-wide) |
| `leave_ledger` | First credit (`join:` or `monthly:` key), rehire Adjustment (`rehire:{date}`) |
| `leave_events` | `moved_up` on requests that move to a new TL or an admin; Cancelled (exit) on cancelled requests |
| `notifications` | New TL ("now reports to you"), admins (request now with them; "login has stopped") |

Proposed, not built: invite delivery failures by cause; days between invite and signup; count of exits cancelled and leave days returned per exit.

---

## 7. Other Documents

### API docs:

- [API overview](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 7 People management (7.1 to 7.9)

### TRD:

- [TRD-08-people](../trd/TRD-08-people.md)
- Related: [TRD-00-platform](../trd/TRD-00-platform.md), [TRD-05-credits](../trd/TRD-05-credits.md), [TRD-09-permissions](../trd/TRD-09-permissions.md)

### Project tracker:

`[link — TBD]`


---

## 8. Test Cases

Shipped automated tests are in `scripts/leave-people.test.ts` (rules only; the database actions have no automated tests). Run with `npx tsx --test`.

### Part-month credit (shipped)

- [ ] Monthly credit 2.75, joining 26 Oct: 6 of 31 days left, 0.53, rounded up to 1.
- [ ] Monthly credit 2.5, joining 10 Dec: credit 2. Joining 17 Dec: 15 days left, credit 2. Joining 31 Dec: credit 1.
- [ ] February with 28 days and with 29 (leap year) both divide by the right month length.
- [ ] Joining on the 1st is not rounded: 2.5 stays 2.5, 2.75 stays 2.75.
- [ ] An exact whole number is not rounded further (3 joining 21 Apr gives 1).

### Last day rules (shipped)

- [ ] Last day today is allowed.
- [ ] A last day in the past is refused: "A last day can’t be in the past."
- [ ] Last day in the org before the last day in the team is refused: "The last day in the org must be the same as the last day in the team, or later."
- [ ] Empty team day: "Pick the last day in the team." Empty or invalid org day: "Pick the last day in the org."
- [ ] A date in 2029 is refused: "That last day is too far away."
- [ ] `isIso` accepts real dates and rejects impossible ones (31 Feb, wrong format).

### Add a person

- [ ] Add an agent with a TL, pattern and a joining date of today: Invited, credit posted now, invite sent, toast shows the credit and "Invite sent."
- [ ] Add with a joining date on the 1st of the month: full monthly credit with key `monthly:YYYY-MM`.
- [ ] Add with a joining date next week: no credit now; the daily job gives it on that date.
- [ ] Email not ending in `@wintwealth.com`: refused.
- [ ] Joining date before the 1st of this month, or more than 90 days ahead: refused.
- [ ] Agent without an active TL: refused. Quality, TL or agent without a roster pattern: refused.
- [ ] Yearly leave count not set in Controls: refused with the Controls message.
- [ ] Same name as an existing person: refused.
- [ ] Edge: same email as an active person; same email as a stopped person who has not left; both refused with the right banner.
- [ ] Edge: rehire of a leaver with a balance of 2 days: refused until Paid in FnF is recorded. Rehire with a balance of minus 1: an Adjustment of plus 1 is posted once, record reset to Invited, history on the same user id kept.
- [ ] Mailer not set up: person is added and Invited, toast says no invite was sent, Resend invite says email isn’t set up.
- [ ] Resend invite on an Active person: 409.

### Role and TL

- [ ] Role change dated today applies at once and is logged `role_changed`.
- [ ] Role change dated next month: shows "→ Role from date", applies on that date, logged `role_changed` with `scheduled: true`.
- [ ] Edit and cancel a scheduled change; a second pending change for the same person is not possible.
- [ ] TL with 3 reports cannot be made an agent: "3 people report to X. Change their TL first."
- [ ] Agent promoted to TL while they have a request waiting with their TL: it moves to an admin with a `moved_up` event and an admin notification.
- [ ] Change TL: waiting requests move to the new TL, who is notified. Same TL: 409. Non-agent: not offered.
- [ ] Edge: scheduled role change for a person who left before the date: cancelled by the daily job, not applied.

### Last days, exit and login

- [ ] Enter last days with one Approved request after the team last day: preview lists it; after Enter last days it is Cancelled (exit) and only its upcoming days are given back.
- [ ] Past leave already taken before the last day is untouched.
- [ ] The morning after the last day in the team: login is stopped by the daily job, `person_exited` is logged, admins are notified, the person shows under Paid in FnF.
- [ ] A stopped person tries to sign in: "Your account has been disabled. Please contact an admin."
- [ ] Stop login, then Turn login on: Active again (or Invited if no password). Turn login on for a leaver is refused.
- [ ] Failure: a cancel inside "Enter last days" fails (for example a table is missing): nothing is saved, no request is half-cancelled.
- [ ] Failure: an admin tries to edit their own record through the API: 403.
- [ ] Permissions: an admin whose `people_manage` is Off cannot add, enter last days or stop logins, but can change a role if `role_change` is On.

---

## Open questions / [TBD]

1. **"New record" vs reused record.** The Turn-login-on error says "A rehire gets a new record" and so does the prototype. The build reuses the same user record (same id, history kept) and blocks or clears the balance. Decide which is true and fix the text. If a new record is truly wanted, balances and history would need splitting.
2. **First password.** The prototype says "The developer sets the first password". The build sends the existing invite email. Confirm that is the wanted behaviour, and what to do when email is not set up in production.
3. **Email domain.** `@wintwealth.com` is fixed in code. Confirm contractors or partner staff are never added here.
4. **Backfill.** Existing people have no `joined_on`, last days or level. Confirm whether a backfill is needed for payroll (days worked uses joined date).
5. **Sr TL, Manager, HR.** Prototype has them as separate roles with a name in "Reports to". Build shows "An admin (requests go to an admin)" for TLs and "Nobody" for admins. Confirm until the roles are split.
6. **Who can add people.** Every admin with `people_manage` (default all admins) can add other admins, including HR adding a Manager. The prototype limits People management to Sr TL, Manager and HR. Confirm.
7. **TL change audit name.** `changeTl` logs `roster_team_lead_changed`, the same action as the roster screen. Reports that count "TL changes by People management" cannot separate them. Proposed: add a source field.
8. **Leavers and joiners in the middle of a payroll month.** Last days and joining dates feed the payroll file directly. Confirm HR checks the payroll file for leavers before the lock, because a last day entered after the lock does not change a frozen month. Only changes to the counted numbers (for example leave cancelled on exit) come back as reversal items in a later pull; the last days and days worked in the frozen month are not corrected.
9. **Notifications to the person.** The person being moved, promoted or stopped is not told by HRMS. Confirm if wanted.
10. **Email edit and name edit** are not possible after creation. Confirm if that is acceptable.
11. **Open sessions after a stop.** HRMS re-checks that the person is active on every API call, so a stopped person cannot use Leave or Roster. Whether the rest of the portal also refuses an already-open session (it lasts up to 8 hours) was not verified here. Confirm.
12. **Prototype-only states.** The Profile page (Slack linked or not) and a login page for "Your access has ended" are not built; the generic disabled message is shown.
13. **Design file and tracker links.** `[Figma/prototype link — TBD]`, `[link — TBD]`.
