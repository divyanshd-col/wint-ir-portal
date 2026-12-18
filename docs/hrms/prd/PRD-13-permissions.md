# HRMS Permissions: who can do what, per role

> Retrospective PRD. The feature is built and shipped (commit `8478b5d`, 17 Dec 2026, "Permissions screen and the 21 rules enforced"). This document describes what the code does today. Where the reason for a decision is not written down anywhere, it says "Inferred from the design — confirm".
> Part of the HRMS PRD set. Start at [PRD-00 HRMS overview](./PRD-00-hrms-overview.md).

---

## 1. Problem Statement

### Summary

HRMS (roster and leave) inside the IR portal has 21 things a person might or might not be allowed to do: apply for leave, decide a request, forward it, get the payroll report, change roles and so on. The Permissions screen shows all 21 as a grid of rules against four portal roles (Agent, TL, Quality, Admin). An admin can switch most cells On or Off, always with a reason, and every change is logged. The leave engine, the API routes and the menu all read the same grid, so a switch changes what really happens, not just what is shown.

### Problem:

**What is the problem?**

- Who may approve, forward, adjust, cash out, pull payroll or manage people was going to be decided by the people running HR and leave, and it was going to change after go-live (for example "TLs should no longer decide leave above threshold 2").
- If those rules lived only in code, every change would need a developer and a deploy. If they lived only as a screen that nothing read, people would see rules that are not real.
- Changing a permission can strand work: a request waiting with a TL who has just lost the right to decide it would sit there with nobody able to act on it.
- A permission screen is also the one place where a person can lock everyone out, or quietly widen their own access.

**Why are we picking this?**

- Inferred from the design — confirm: the prototype presents Permissions as a first-class admin screen ("Who can do what, per role... Every change is logged") with a change log and a reason on each change, so the intent is self-service, accountable control over access, owned by the HR leadership and not by engineering.
- Payroll, balances and personal data (names, emails, roles, last days) sit behind these switches. A single place that states and logs who has access is the audit answer to "who could do this, and when did that change".

**Why are we prioritizing this now?**

- Inferred from the design — confirm: People management, Payroll report, Adjustments and cash-outs and Controls all shipped in the same release window (15 to 17 Dec 2026). Each of those has a "who can use this" question. Permissions was shipped on the same day as People management and the Payroll report (17 Dec 2026), so the rules could be enforced from the first day those admin screens were live.

---

## 2. Objective

**Goal:** an admin can see exactly who can do each of the 21 things in HRMS, change any cell that the portal can really enforce, and be certain that (a) the change takes effect on the next action, (b) nobody can lock themselves or everyone else out, (c) work already waiting is not stranded, and (d) every change is recorded with who, what, from, to and why.

**Non-goals**

- Not a general role-and-permission system for the whole IR portal. Skills such as `leave:use:access` and `roster:view:access` (Settings › Skills) still decide who can open HRMS at all. Permissions decides what each role may do inside it.
- Not a way to create new roles. The portal has four roles (agent, quality, tl, admin). The prototype's Sr TL, Manager and HR are not separate roles yet: Sr TL counts as TL, Manager and HR are both Admin.
- Not per-person overrides. A cell is per role, never per individual.
- Not a way to reset passwords. The grid shows "Reset passwords: Not in the app. The developer does it." as a read-only row.
- Not retroactive. A change applies to requests decided from now on. Past decisions stay as they were.
- Not a way to switch "Approve above threshold 3" (nothing in the portal enforces it yet, see Section 5).

---

## 3. Success Metrics

All numbers below are **Proposed — confirm with team**. Nothing here has been measured yet.

| Metric | Current | Target | Notes |
|---|---|---|---|
| Primary: share of permission changes that carry a reason and appear in the Change log | Not measured yet. Enforced by code: the server rejects a change with an empty reason | 100% (Proposed — confirm with team) | Counted from `hrms_audit` rows with action `permission_changed`. |
| Guardrail: waiting requests left with nobody able to decide after a permission change | Not measured yet. Enforced by code: the four rules that decide who holds a request move waiting requests in the same transaction | 0 (Proposed — confirm with team) | Count `Pending for approval` requests where `with_level` holder is blocked and the other level is not. |
| Guardrail: admins unable to open Permissions | Not measured yet. Enforced by code: the `permissions` rule is fixed On for Admin | 0 (Proposed — confirm with team) | Lock-out prevention. |
| Time from a switch to the menu and routes following it | Not measured yet. Enforced by code: the layout reads live permissions on each request | Next page load, under 1 minute (Proposed — confirm with team) | Approvals count badge polls every 60 seconds. |

---

## 4. Design Requirements and actual design

Design file: `[Figma/prototype link — TBD]`. Prototype source: `page-controls.jsx` (Permissions), `data.jsx` (PERMS, PERM_LOG), `shell.jsx`.

### Where it lives

- Menu: Admin group › **Permissions**, at `/leave/permissions`. Admins only. It is the last item in the Admin group, after Controls.
- It needs the `permissions` rule, which is fixed On for Admin. So every admin sees it, always.

### The screen

- Title **Permissions**. Subtitle: "Who can do what, per role. Only the Sr TL and the Manager can change these. Every change is logged."
- One table. First column **Permission** (rule title and, in grey, a note when there is one). Then four columns: **Agent**, **TL**, **Quality**, **Admin**. Each cell is an On/Off toggle.
- Thresholds are filled in live in the titles, for example "Approve above threshold 2 (6 days)", from Controls.
- A cell that cannot be switched is shown disabled, with a tooltip saying why (for example "Admins have no leave of their own in the portal", "Always on, so nobody can lock themselves out", "Set in Controls › Approval routing").
- An extra read-only row: **Reset passwords**: "Not in the app. The developer does it.", with "–" in every role column.
- Footer notes: "Nobody can use any of these on their own request." and "The Manager’s leave rules don’t apply" (the Manager has no leave of their own in the portal).
- A **Change log** table under the grid: when, who, what changed (old → new), and the reason. Last 300 changes. Empty state: "Every change to Permissions is logged here, with who made it and why."

### The 21 rules and what each role gets

Default = the starting grid. "Switchable" = roles whose cell can be changed. A cell that is not switchable is fixed (or follows another setting).

| # | Rule (as shown) | Key | On by default for | Switchable for | Fixed cells and why |
|---|---|---|---|---|---|
| 1 | Apply for own leave, and see own leaves, balance statement and roster | `own` | Agent, TL, Quality | Agent, TL, Quality | Admin Off: admins have no leave of their own in the portal |
| 2 | Approve or reject their reports’ leave and LOP, before the date | `approve_reports` | TL, Admin | TL, Admin (at least one must stay On) | Agent, Quality Off |
| 3 | Approve above threshold 2 | `above_t2` | Admin | TL, Admin (at least one must stay On) | Agent, Quality Off |
| 4 | Approve above threshold 3 | `above_t3` | Admin | None | All fixed: applies when the Sr TL and the Manager are separate roles |
| 5 | Decide anything from the leave date onwards | `from_date` | Admin | None | Admin fixed On ("Admins always decide from the leave date onwards"). TL cell follows Controls › Approval routing |
| 6 | Approve over the daily limit | `over_limit` | Admin | TL, Admin | Agent, Quality Off |
| 7 | Forward a request upwards (TL to an admin) | `forward` | TL | TL | Admin Off: nobody is above an admin |
| 8 | Apply on someone’s behalf, needing approval (own team only) | `behalf_approval` | TL | TL | Admin Off: admins apply on behalf with direct approval |
| 9 | Apply on someone’s behalf, approved directly, except above threshold 3 | `behalf_direct` | Admin | Admin | TL Off: a TL’s requests for others are approved by an admin |
| 10 | Approve extra days, or mark a week-off as extra day worked (TL: own team) | `extra_days` | TL, Admin | TL, Admin | Agent, Quality Off |
| 11 | Set roster pattern and skills (TL: own team) | `roster_set` | TL, Admin | TL, Admin | Agent, Quality Off |
| 12 | See their team’s leaves, balances and roster | `see_team` | TL, Admin | TL | Admin fixed On: admins see everyone |
| 13 | See everyone’s leaves, balances and roster | `see_everyone` | Admin | Admin | TL fixed Off: a TL sees their own team only |
| 14 | Make balance adjustments (never for themselves) | `adjust` | Admin | Admin | Others Off: only admins change balances |
| 15 | Make cash-out entries (never for themselves; includes Paid in FnF) | `cash_out` | Admin | Admin | Others Off |
| 16 | Get the payroll report | `payroll` | Admin | Admin | Others Off: only admins get the payroll report |
| 17 | Change someone’s role or reporting line | `role_change` | Admin | Admin | Others Off |
| 18 | Add people, create logins, deactivate, enter last days (never for themselves) | `people_manage` | Admin | Admin | Others Off |
| 19 | Get credit-failure alerts and press Retry | `credit_alerts` | Admin | Admin | Others Off |
| 20 | Change Controls | `controls` | Admin | Admin | Others Off |
| 21 | Change permissions | `permissions` | Admin | None | Admin fixed On, so nobody can lock themselves out. Others Off |

Totals: 21 rules × 4 roles = 84 cells. 25 are switchable. The other 59 are fixed (one of those, the TL cell of rule 5, follows the Approval routing setting in Controls).

### Flow: change a cell

1. Admin opens **Permissions**. The page loads the grid and the Change log.
2. Admin flips a switchable cell. A dialog **Change permission** opens, showing the rule, the role and "Off → On" (or the reverse).
3. **Reason** is required (maximum 500 characters). "The button stays off until it's filled."
4. Admin presses the save button. The server re-checks everything (Section 5), writes the change and the log line, and moves any waiting requests that the change strands.
5. A green banner shows: "Saved and logged. {Rule} is now On/Off for {Role}. It applies to requests decided from now." If requests were moved it adds how many ("N waiting requests moved…"). A toast says "Permission changed and logged."
6. The page refreshes the grid and the log. The menu follows at once (the page triggers a router refresh and the `HRMS_CHANGED` event, so the left menu and the Approvals count update).

### States

| State | What the person sees |
|---|---|
| Loading | Skeleton rows in the grid |
| Load error | Error state "Couldn’t load permissions" with a retry |
| Empty log | "Every change to Permissions is logged here, with who made it and why." |
| Fixed cell | Disabled toggle with the reason as a tooltip |
| Stale screen (someone else changed the same cell first) | The change is refused ("This changed since you opened the page. Refresh to see the latest."), the screen reloads, a toast explains. Nothing is saved |
| Rule would leave nobody able to decide | Refused with "At least one of TL and Admin must keep this, or no one could decide these requests." |
| Tables missing on a database | Defaults apply everywhere; the Permissions API answers 503 until migration 052 is run |

### What the person who loses a permission sees

- Menu items disappear: for example a TL sees Approvals only while at least one of approve, forward, decide-from-the-leave-date, above threshold 2 or over the daily limit is On for TL (an admin always sees Approvals); Home, My requests and Statement are hidden when `own` is Off; the Admin screens follow their rules.
- An API call they still make is refused with: "Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions."

---

## 5. Tech Requirements

### Behaviour

| State / Condition | User / Segment | Requirement | Notes / Edge Cases |
|---|---|---|---|
| Defaults | System | The default grid lives in code (`RULES` in `lib/leave-permissions-rules.ts`). Only changes from the default are stored, one row per rule and role in `hrms_permissions` | A new database starts exactly as the table in Section 4. A cell set back to its default is still stored as a row (latest value wins) |
| Fixed cell | Any | A fixed cell never follows a stored value, even if a row exists | Stops a bad row or a direct database edit from switching a fixed cell |
| TL cell of "Decide anything from the leave date onwards" | TL | Not read from `hrms_permissions`. It is derived from Controls › Approval routing (`leave_settings.approval_routing`, agent before / after date) | Switching it is done in Controls, not here. Tooltip says so |
| View the grid | Admin | `GET /api/leave/permissions` requires the `permissions` rule. Returns the roles, the 21 rules with each cell as `{role, on, live, why}`, and the last 300 `permission_changed` log rows | 503 "Leave tables are missing. Run migrations 038 and 039 on this database." if the leave tables are absent |
| Change a cell | Admin | `PUT /api/leave/permissions` with `{rule, role, on, from, reason}`, in one database transaction | Returns `{ok, what, role, on, moved}` |
| Unknown rule or role | Admin | 400 | `isRuleKey` and `isPermRole` validate input |
| Fixed cell change attempted | Admin | 400 "{Role} can’t be changed for this permission: {why}." | Applies even if the screen is bypassed |
| No change (same value) | Admin | 409 "This is already On/Off. Refresh to see the latest." | |
| Last holder switched off | Admin | 400 "At least one of TL and Admin must keep this, or no one could decide these requests." | Only on `approve_reports` and `above_t2`. Not on `over_limit` or `forward` (those can be fully Off) |
| Stale screen | Admin | If `from` is not the cell's current value, 409 "This changed since you opened the page. Refresh to see the latest." | `from` is optional in the API (the screen always sends it): if it is left out, the stale check is skipped. Checked on switchable cells only |
| Reason | Admin | Required, trimmed, at most 500 characters. Errors: 400 "A reason is required." and 400 "Keep the reason under 500 characters." | The same `cleanReason` used by Controls. Checked first, before the rule, role and cell checks |
| Concurrent changes | Admin | Advisory lock 727004 serialises permission changes | Lock order: 727004, then 727001 when rerouting |
| Audit | System | One `hrms_audit` row, action `permission_changed`, actor, no target, detail `{what, old, new, reason, rule, role}` | Shown in the Change log and in the Audit log screen as "Permission changed" |
| Rules that decide who holds a request | System | After a change to `approve_reports`, `above_t2`, `over_limit` or `forward`, waiting requests are rerouted in the same transaction (`rerouteWaiting`) | See next rows |
| Reroute to admin | System | A request `Pending for approval` with the TL, where the TL is now blocked by Permissions and an admin can decide, moves to the admin level | `with_level` and `with_since` updated. Timeline event `moved_up`: "Moved to an admin: the TL can no longer decide this under Permissions". Admins (except the applicant) get a notification |
| Reroute to TL | System | A request with an admin, where the admin is now blocked by Permissions and the TL can decide, moves to the TL | Event `moved_down`: "Moved to the TL: an admin can no longer decide this under Permissions". The TL gets a notification |
| Nobody can decide | System | The request stays where it is | The keep-one guard is what prevents this for the two main rules |
| Decision time | Engine | Rules are read at decision time (`loadRules` adds `perms` to the leave rules). `levelForStretch` and `actionsFor` follow the switches | See the engine rows below |
| TL without `approve_reports` | TL | TL can only forward (if `forward` is On) | No approve or reject buttons |
| `forward` Off | TL | No Forward button | Request must be decided at its level |
| `over_limit` On for TL | TL | TL can approve a day that is over the daily limit, after an extra confirmation (`needsOverLimitOk`) | |
| `over_limit` Off for Admin | Admin | Admin can reject but not approve an over-limit request | |
| `approve_reports` Off for Admin | Admin | Admin cannot approve before the leave date. Admin can still decide from the leave date onwards (that cell is fixed On) | |
| `above_t2` Off for Admin | Admin | Admin cannot approve above threshold 2 | Allowed only while TL is On (keep-one) |
| `sendToTl` | System | A request normally goes to the TL first. If the TL cannot approve, it goes straight to an admin | |
| `own` Off | Agent, TL, Quality | Home, My requests and Statement disappear from the menu. `leaveActor` refuses use of the leave pages and apply. `/leave` redirects | Admins redirect to Approvals anyway |
| `see_team` / `see_everyone` | TL, Admin | `requireRule` on Team and people (list and one person), Team calendar and another person’s Statement: a TL needs `see_team`, an admin needs `see_everyone` | The rule titles also say "and roster", but the Roster routes are not gated by these two rules (see Open questions) |
| `behalf_approval` / `behalf_direct` | TL, Admin | `behalfActor`: admin needs `behalf_direct`, TL needs `behalf_approval` | |
| `extra_days`, `roster_set` | TL, Admin | Gate the roster routes (extra-day marks, patterns, skills) | Reporting-lines edits on the roster use `role_change` |
| `adjust`, `cash_out` | Admin | Adjustments screen and API. Paid in FnF counts as `cash_out` | Needs at least one of the two to open the screen |
| `payroll` | Admin | Payroll report screen and both routes | See [PRD-12](./PRD-12-payroll-report.md) |
| `role_change`, `people_manage` | Admin | People management. Role, TL and reporting-line changes need `role_change`. Add, last days, login, resend need `people_manage` | See [PRD-11](./PRD-11-people-management.md). Screen opens with either |
| `credit_alerts` | Admin | Credit status screen, Retry, and whether credit alerts are created at all (`creditCheck`) | If Off, failed credit runs raise no alert |
| `controls` | Admin | Saving Controls needs the rule. Viewing Controls stays open to every admin | |
| Audit log | Admin | Open to every admin; no rule | |
| Menu | Everyone | The menu is built from role, skills and permissions (`hrmsMenu(role, skills, perms)`, each screen lists the rule keys it `needs`). With default perms the menu equals the menu without perms | Layout reads permissions live, so no sign-out is needed |
| Unknown role | Super admin, other | `permOf` returns false for any role that is not one of the four | A role outside the four has nothing switched on |
| Missing table | System | `loadPerms` falls back to defaults if `hrms_permissions` does not exist | Prevents a broken menu before migration 052 |
| Not allowed | Any | 403 with `NOT_ALLOWED` ("Your role isn’t allowed to do this. The Sr TL or the Manager can change that in Permissions.") | |

### Security and compliance weight

- **Access control (high).** This feature is the control plane for access to payroll data, balances, roles and logins. Treat any change to `lib/leave-permissions*.ts` as security-sensitive and review it as such.
- **Audit (high).** Every change is written to `hrms_audit` in the same transaction as the change. If the audit write fails, the permission change does not happen.
- **Lock-out prevention.** `permissions` is fixed On for Admin and cannot be switched, so at least every admin can always reach this screen.
- **Who can change it.** Every admin (HR and Manager alike) can change every switchable cell, including their own role's cells. The screen text says only the Sr TL and the Manager can. See Open questions.
- **No self-service escalation for non-admins.** Fixed cells are enforced on the server, not only greyed out in the UI.
- **PII.** The Change log shows the actor's name and the rule changed. It contains no leave or payroll data.

### Dependencies

- Migration `052_hrms_admin.sql`: table `hrms_permissions` (`rule_key`, `role` limited to the four roles, `allowed`, `updated_at`, `updated_by_user_id`, primary key rule + role). Applied with `scripts/apply-052-hrms-admin.mjs`.
- Controls (thresholds for titles; Approval routing for the TL "from the leave date" cell).
- Leave engine (`lib/leave-rules.ts`: `RulePerms`, `levelForStretch`, `actionsFor`), `lib/leave-requests.ts`, `lib/leave-admin.ts` (`adminActor`, `behalfActor`), `lib/leave-api.ts` (`leaveActor`), `lib/leave-credits.ts` (`creditCheck`), roster routes.
- `hrms_audit`, `leave_events`, `notifications`.

### Rollout

- Shipped on 17 Dec 2026 together with People management and the Payroll report.
- Safe default: a database without stored changes behaves exactly like the old hard-coded rules (`DEFAULT_RULE_PERMS`: TL and admin approve, admin above threshold 2, admin over limit, TL forward).
- Rollback: delete rows from `hrms_permissions` to return to defaults. This is not done from the app.

---

## 6. Analytics

### FE

No front-end analytics are wired in the HRMS screens today. Everything below is **Proposed**.

| Screen name | Event (`screen_name.action`) | Status |
|---|---|---|
| `permissions` | `permissions.view` | Proposed |
| `permissions` | `permissions.toggle_cell` (rule, role, to) | Proposed |
| `permissions` | `permissions.save_confirm` | Proposed |
| `permissions` | `permissions.cancel_dialog` | Proposed |
| `permissions` | `permissions.stale_refresh` | Proposed |
| `permissions` | `permissions.load_error_retry` | Proposed |

### BE

What the code logs today:

| Where | What |
|---|---|
| `hrms_audit` | `permission_changed` with detail `{what, old, new, reason, rule, role}`. Shown as "Permission changed" in the Audit log screen, with "{what}: {old} → {new}" |
| `leave_events` | `moved_up` or `moved_down` on each rerouted request, with the system text above. Actor is the admin who changed the permission |
| `notifications` | One per rerouted request: to admins (except the applicant) or to the TL |
| API response | `moved` count, used for the success banner |

Proposed, not built: count of refused changes by reason (fixed, stale, keep-one); time between a permission change and the first affected action.

---

## 7. Other Documents

### API docs:

- [API overview](../api/README.md)
- Area file: [../api/leave-admin.md](../api/leave-admin.md), section 8 Permissions (8.1, 8.2) and the rule-to-endpoint table in 1.2

### TRD:

- [TRD-09-permissions](../trd/TRD-09-permissions.md)
- Related: [TRD-00-platform](../trd/TRD-00-platform.md), [TRD-02-leave-requests](../trd/TRD-02-leave-requests.md), [TRD-03-approvals-behalf](../trd/TRD-03-approvals-behalf.md)

### Project tracker:

`[link — TBD]`


---

## 8. Test Cases

Shipped automated tests live in `scripts/leave-permissions.test.ts`, `scripts/hrms.test.ts` and `scripts/leave-rules.test.ts`. Run with `npx tsx --test`.

### Grid and defaults

- [ ] The grid has exactly 21 rules and each key appears once.
- [ ] The default grid reproduces the old `DEFAULT_RULE_PERMS` (TL approve On, admin approve On, TL above threshold 2 Off, admin above threshold 2 On, TL over limit Off, admin over limit On, TL forward On).
- [ ] Rule titles show the live thresholds, for example "Approve above threshold 2 (7 days)".
- [ ] A fixed cell's tooltip shows its reason, for example "Always on, so nobody can lock themselves out" for Change permissions.
- [ ] A role that is not Agent, TL, Quality or Admin has nothing On.

### Change guards

- [ ] Switching a fixed cell is refused with 400 and the reason.
- [ ] Setting a cell to the value it already has is refused with 409 "This is already On/Off. Refresh to see the latest."
- [ ] Switching off the last of TL and Admin on "Approve or reject their reports’ leave" is refused with "At least one of TL and Admin must keep this…".
- [ ] Switching Admin off on "Approve above threshold 2" is refused while TL is Off.
- [ ] A change with an empty reason, or over 500 characters, is refused.
- [ ] Edge: two admins open the page, one switches a cell, the other then tries to switch the same cell. The second gets 409 "This changed since you opened the page…", nothing is saved, and the screen reloads.
- [ ] Edge: an admin tries to switch off "Change permissions" for Admin. The toggle is disabled and the API returns 400 if called directly.

### Engine and menu follow the switches

- [ ] TL with "Approve or reject their reports’ leave" Off can only forward.
- [ ] "Forward a request upwards" Off hides Forward for TL.
- [ ] "Approve over the daily limit" On for TL makes a TL approval of an over-limit day ask for the extra confirmation.
- [ ] Admin with "Approve over the daily limit" Off can reject but not approve an over-limit request.
- [ ] Admin with "Approve… before the date" Off cannot approve before the date, but can decide from the leave date onwards.
- [ ] Menu with default permissions equals the menu without permissions.
- [ ] A TL sees Approvals only while at least one of the five deciding rules (approve, forward, from the leave date, above threshold 2, over the daily limit) is On for TL. An admin always sees Approvals.
- [ ] "Apply for own leave…" Off hides Home, My requests and Statement.
- [ ] "See their team’s…" Off hides Team calendar and Team and people for a TL.
- [ ] "Apply on someone’s behalf, needing approval" Off hides Apply on behalf for a TL.
- [ ] Payroll, credit alerts, adjust and cash-out, role change and people manage, see everyone each hide their menu items when Off.

### Rerouting (manual or integration)

- [ ] With a request waiting with a TL, switch TL "Approve or reject their reports’ leave" Off (Admin stays On). The request moves to the admin level, shows a `moved_up` event, admins get a notification, and the success banner says one waiting request was moved.
- [ ] Reverse case: request waiting with an admin, switch Admin off "Approve above threshold 2" (with TL On). It moves to the TL (`moved_down`).
- [ ] The request that no other level can decide stays where it is and no event is created.

### Failure and rollback

- [ ] If the audit write or the reroute fails inside the transaction, the permission is not changed (nothing saved, no half-moved requests).
- [ ] With `hrms_permissions` missing, the menu and routes work on defaults and the Permissions API answers 503.
- [ ] A person who loses a right and calls the API directly gets 403 "Your role isn’t allowed to do this…".

---

## Open questions / [TBD]

1. **Who may change permissions?** The screen subtitle and the 403 text say "Only the Sr TL and the Manager". In the build every admin, HR included, can change every switchable cell (the `permissions` cell is fixed On for Admin). The prototype's grid gives "Change permissions" to Sr TL and Manager only. Decide: either narrow it later (needs a way to tell HR from Manager) or change the wording to "Admins".
2. **Sr TL and Manager as separate roles.** Prototype has six roles; build has four. "Approve above threshold 3" (and "TL to Sr TL, Sr TL to Manager" forwarding) cannot be enforced until they are separate. When they are, the grid grows columns, `above_t3` becomes switchable and the "Forward" rule needs a level.
3. **HR-only items.** The prototype limits Payroll report to HR, cash-outs to Sr TL and Manager, and "Adjustments only" for HR. The build gives every admin all of these. Confirm whether the single Admin role is acceptable for payroll and cash-outs, or whether the separation is needed before wider rollout.
4. **Keep-one guard is partial.** Only `approve_reports` and `above_t2` keep one holder. `over_limit` and `forward` can be switched fully Off by design, which makes over-limit requests undecidable by approval until switched back. Confirm that is intended.
5. **Controls view.** The `controls` rule gates saving only. Any admin can still view Controls and the Audit log. Confirm.
6. **Retroactive effect.** A change applies to decisions made from now. Requests already waiting are rerouted only for the four rules listed. Other rules (for example `see_team`) apply to the next page load. Confirm this is clear enough in the banner.
7. **`own` for Quality.** Quality has the `own` rule On by default, but needs the `leave:use:access` skill to open leave at all (Settings › Skills). Confirm the two switches do not confuse admins.
8. **Reason on a cell reset to its default.** The log shows old and new but a later reader may not know the cell is back to default. Proposed: add a "default" marker.
9. **Notification for the people who lose a right.** Today nobody is told. Inferred from the design — confirm whether a notification to affected roles is wanted.
10. **Roster visibility is not on these two switches.** The titles of "See their team’s…" and "See everyone’s leaves, balances and roster" mention the roster, but only Team and people, Team calendar and Statement check them. Roster visibility follows the `roster:view:access` skill and the roster routes’ own scope. Fix the wording or gate the roster.
11. **`from` is optional.** The stale-screen check is skipped when a caller leaves `from` out, so only the screen is protected, not other API callers. Confirm whether `from` should be required.
12. **Design file and tracker links.** `[Figma/prototype link — TBD]`, `[link — TBD]`.
