# TRD-09 Permissions (the 21 rules)

| | |
|---|---|
| **Status** | Built and shipped (retrospective TRD: describes the code as it is today) |
| **Owner** | [TBD] |
| **Related PRD** | [PRD-13-permissions](../prd/PRD-13-permissions.md) |
| **API doc** | [Admin and team API](../api/leave-admin.md) |

> Conventions. Anything not confirmed from code or config is marked **[verify]**. "Cell" is one rule for one role.

---

## 1. Overview and scope

Permissions is a grid of 21 rules by four portal roles (Agent, TL, Quality, Admin). Admins switch cells On or Off, always with a reason, and each change is logged. The same grid is read by the API routes, the leave rules engine and the menu, so a switch changes what really happens, not only what is shown.

Design points:

| Point | Detail |
|---|---|
| Defaults live in code | `lib/leave-permissions-rules.ts` (`RULES`, `defaultPerms`). Only deviations from the default are stored. |
| Not every cell is switchable | A cell is "live" when the engine reads it. Fixed cells follow how the role works; two cells show a setting kept elsewhere. |
| Two safety nets | `keepOne` (the last decider of a kind cannot be switched off) and a stale-value check (`from`). |
| A change can move work | Switching a decider rule moves waiting requests to the other level (`rerouteWaiting`). |

In scope: the rule model, storage, loading, helper guards, every enforcement point, `changePermission`, `rerouteWaiting`, tests.

Out of scope: what each protected feature does (other TRDs), the skills and persona system (`leave:use:access`, `leave:approve:access`) except where it combines with rules.

---

## 2. Architecture and components

| File | Responsibility |
|---|---|
| `lib/leave-permissions-rules.ts` | Pure, shared with the screen: `PermRole`, `PERM_ROLES`, `PERM_ROLE_LABEL`, `RuleKey`, `RuleDef`, `RULES` (21), `ruleOf`, `isRuleKey`, `isPermRole`, `cellKey`, `defaultPerms`, `permOf`, `titleOf`, `fixedReason`, `checkChange`, `FIXED_WHY`. |
| `lib/leave-permissions.ts` | `loadPerms(db)`, `rulePermsFrom(perms)`, `NOT_ALLOWED`, `requireRule(role, rule, db)`, `anyRule(role, rules, db)`. |
| `lib/leave-permissions-admin.ts` | `permissionsView`, `permissionsLog`, `changePermission`, `rerouteWaiting`; private `thresholds`; `ADVISORY = 727004`. |
| `lib/leave-rules.ts` | `RulePerms`, `DEFAULT_RULE_PERMS`, `rulePermsOf`, `levelForStretch`, `decide`, `actionsFor` (the engine reads `RulePerms`). |
| `lib/leave-requests.ts` | `loadRules` (attaches `perms`), `approverContext`, `decideRequest`, `sendToTl`, `createOnBehalf`. |
| `lib/leave-api.ts` | `leaveActor` (the `own` rule). |
| `lib/leave-admin.ts` | `adminActor(...rules)`, `behalfActor()`. |
| `app/api/leave/permissions/route.ts` | `GET` view, `PUT` change. |
| `components/hrms/nav.ts` | `SCREENS[].needs`, `APPROVING`, `hrmsMenu`. |
| `components/hrms/HrmsLayout.tsx` | Loads perms (falls back to `defaultPerms()` on error) to build the menu. |
| `app/leave/page.tsx` | Home redirect uses `own`. |
| `components/hrms/leave/PermissionsScreen.tsx` | The grid UI. |
| `components/hrms/HrmsShell.tsx` | Also references the perms (menu shell) [verify exact use]. |
| `scripts/leave-permissions.test.ts` | Unit tests. |

```mermaid
flowchart LR
  G["hrms_permissions: deviations only"] --> L["loadPerms: defaults + stored live cells + from_date from routing"]
  D["RULES defaults in code"] --> L
  R["leave_settings.approval_routing"] --> L
  L --> A["requireRule / anyRule / adminActor / behalfActor / leaveActor"]
  L --> E["rulePermsFrom: RulePerms for the engine"]
  L --> M["hrmsMenu: screens by needs"]
  A --> RT["API routes"]
  E --> EN["decide, actionsFor, levelForStretch"]
```

---

## 3. Data model

### 3.1 `hrms_permissions` (migration 052)

| Column | Type | Notes |
|---|---|---|
| `rule_key` | `VARCHAR(40)` | One of the 21 keys. |
| `role` | `VARCHAR(10)` CHECK `agent, tl, quality, admin` | |
| `allowed` | boolean | |
| `updated_at` | timestamptz default now | |
| `updated_by_user_id` | int FK `users` ON DELETE SET NULL | |

PK `(rule_key, role)`. A cell with no row follows its default in code. Rows for cells that are not live are ignored when loading (`loadPerms` checks `def.live.includes(role)`), so they can never take effect.

### 3.2 `hrms_audit` (migration 035)

Action `permission_changed`, `target_user_id = NULL`, `detail = { what, old, new, reason, rule, role }`. `what` is the rule title with thresholds filled in plus the role label, for example `Approve above threshold 2 (6 days) · TL`. The change log (`permissionsLog`) reads the last 300.

### 3.3 Settings read

`leave_settings.approval_routing` (the TL cell of `from_date` is derived from it) and `threshold_2`, `threshold_3` (for titles).

### 3.4 The 21 rules

`live` = roles whose cell can be switched. `keepOne` = at least one of these roles must stay On.

| # | Key | Meaning (short) | Default On | Live | keepOne |
|---|---|---|---|---|---|
| 1 | `own` | Apply for own leave; see own leaves, statement, roster | agent, tl, quality | agent, tl, quality | |
| 2 | `approve_reports` | Approve or reject reports' leave and LOP before the date | tl, admin | tl, admin | tl, admin |
| 3 | `above_t2` | Approve above threshold 2 | admin | tl, admin | tl, admin |
| 4 | `above_t3` | Approve above threshold 3 | admin | none | |
| 5 | `from_date` | Decide anything from the leave date onwards | admin | none (TL cell follows `approval_routing` "after") | |
| 6 | `over_limit` | Approve over the daily limit | admin | tl, admin | |
| 7 | `forward` | Forward a request upwards (TL to admin) | tl | tl | |
| 8 | `behalf_approval` | Apply on someone's behalf, needing approval (own team) | tl | tl | |
| 9 | `behalf_direct` | Apply on someone's behalf, approved directly | admin | admin | |
| 10 | `extra_days` | Approve extra days, or mark a week-off as worked | tl, admin | tl, admin | |
| 11 | `roster_set` | Set roster pattern and skills | tl, admin | tl, admin | |
| 12 | `see_team` | See their team's leaves, balances and roster | tl, admin | tl | |
| 13 | `see_everyone` | See everyone's leaves, balances and roster | admin | admin | |
| 14 | `adjust` | Make balance adjustments | admin | admin | |
| 15 | `cash_out` | Make cash-out entries (includes Paid in FnF) | admin | admin | |
| 16 | `payroll` | Get the payroll report | admin | admin | |
| 17 | `role_change` | Change a role or reporting line | admin | admin | |
| 18 | `people_manage` | Add people, logins, deactivate, last days | admin | admin | |
| 19 | `credit_alerts` | Credit-failure alerts and Retry | admin | admin | |
| 20 | `controls` | Change Controls | admin | admin | |
| 21 | `permissions` | Change permissions | admin | none (always On) | |

Every other cell is fixed at its default (with an explanation from `fixedWhy` or `offWhy`, or the generic `FIXED_WHY` "This role doesn't have this in the portal").

---

## 4. Core logic and algorithms

### 4.1 Loading: `loadPerms(db = { query })`

1. Start from `defaultPerms()`: every `rule:role` key set from `RULES[].defaults`.
2. If the table exists (`tableThere`: `to_regclass('public.hrms_permissions')`, cached in a module-level `tableSeen` that only ever caches `true`), read all rows and apply only those whose role is in the rule's `live` list.
3. Read `approval_routing`; set `from_date:tl` to `parseRouting(value).routingAfter === 'tl'`.
4. Return the map. A missing table (migration 052 not applied) yields pure defaults.

There is no result cache: each call is two queries (the table, plus the setting) and several calls can happen per request.

`permOf(perms, role, rule)` is `true` only when the role is one of the four and the cell is `true`; any other role string (for example a role outside the four) has nothing On.

### 4.2 Guards

| Guard | Behaviour |
|---|---|
| `requireRule(role, rule)` | `HttpError(403, NOT_ALLOWED)` unless the cell is On. `NOT_ALLOWED` = "Your role isn't allowed to do this. The Sr TL or the Manager can change that in Permissions." |
| `anyRule(role, rules)` | `true` when at least one of the rules is On. Not used by any route found in this review (the admin guard implements the same logic itself) [verify]. |
| `adminActor(...rules)` | `leaveActor` with either skill, role must be `admin` (403), and if rules are given at least one must be On for `admin` (403 `NOT_ALLOWED`). With no rules, any admin passes. |
| `behalfActor()` | Skill `leave:approve:access`; role `tl` or `admin`; rule `behalf_approval` (TL) or `behalf_direct` (admin) must be On. |
| `leaveActor(skill)` | Signed in, active, CX domain, holds a skill (admins always pass). Computes `can.use = skill && role in (agent, tl, quality) && own` and `can.approve = skill && role in (tl, admin)`. If the role needs `own`, it is Off, and the route asks for `leave:use:access` without a usable approve right, the response is 403 `NOT_ALLOWED`. |

### 4.3 Enforcement points (every place a cell is read)

**API routes**

| Route | Guard |
|---|---|
| Every leave route, directly or through `adminActor` and `behalfActor`; the own-leave pages (`me`, `requests`, `requests/[id]`, `preview`, `calendar`, your own `statement`) and the notifications bell (`/api/notifications`, `/api/notifications/[id]`) use it alone | `leaveActor` and its `own` gate (applies to roles agent, tl and quality only). |
| `/api/leave/approvals`, `/api/leave/approvals/[id]` | `leaveActor('leave:approve:access')`, role `tl` or `admin`. No rule guard on the list; what the person may do is decided by the engine (`actionsFor`, below). |
| `/api/leave/apply-on-behalf` (GET, POST), `/preview`, `/calendar` | `behalfActor()` (`behalf_approval` for TL, `behalf_direct` for admin). |
| `/api/leave/team`, `/api/leave/team/[userId]`, `/api/leave/team-calendar` | Role `admin` or `tl`, then `requireRule(role, admin ? 'see_everyone' : 'see_team')`. |
| `/api/leave/statement?userId=` (someone else's) | `requireRule(role, admin ? 'see_everyone' : 'see_team')`, then `canSeeBalance`; own statement needs `can.use` unless admin. |
| `/api/leave/controls` GET, `/controls/holidays` GET, `/api/leave/audit-log` | `adminActor()` (any admin). |
| `/api/leave/controls` PUT, `/controls/holidays` POST and DELETE | `adminActor('controls')`. |
| `/api/leave/adjustments` GET and POST | `adminActor('adjust', 'cash_out')`; POST also `requireRule('admin', kind === 'adjustment' ? 'adjust' : 'cash_out')`. |
| `/api/leave/payroll` GET and POST | `adminActor('payroll')`. |
| `/api/leave/people` GET | `adminActor('role_change', 'people_manage')`. |
| `/api/leave/people` POST, `/api/leave/people/[id]` GET | `adminActor('people_manage')`. |
| `/api/leave/people/[id]` PATCH | `adminActor('role_change', 'people_manage')`, then `requireRule('admin', role/cancel-role/tl ? 'role_change' : 'people_manage')`. |
| `/api/leave/credit-status`, `/credit-status/retry` | `leaveActor` (both skills), role `admin`, `requireRule(role, 'credit_alerts')`. |
| `/api/leave/permissions` GET and PUT | `adminActor('permissions')` (the cell is fixed On for admin). |
| `/api/roster` (GET) | `canPattern = roster_set`, `canExtra = extra_days` decide `can` and `canEdit` per person (TL: own team only). |
| `/api/roster/assignments`, `/assignments/[id]` (PATCH, DELETE), `/assignments/preview`, `/api/roster/channels` | `requireRule(role, 'roster_set')`, plus `assertCanEdit`. |
| `/api/roster/extra-marks` (GET, POST) | `requireRule(role, 'extra_days')`, plus `assertCanEdit`. |
| `/api/roster/reporting-lines` | `requireRule(role, 'role_change')` and role must be `admin`. |

**Engine (`lib/leave-rules.ts`, fed by `loadRules` -> `rulePermsFrom`)**

| `RulePerms` field | From cell | Used in |
|---|---|---|
| `tlApprove` | `approve_reports:tl` | `levelForStretch`, `decide` (`hasTl`), `actionsFor` (TL cannot approve or reject when off; only forward if allowed), `sendToTl` (goes to admin when off). |
| `adminApprove` | `approve_reports:admin` | `actionsFor` (admin approve before the date; reject before the date). |
| `tlAboveT2` | `above_t2:tl` | `levelForStretch` (stretch above threshold 2 goes to the TL only if On). |
| `adminAboveT2` | `above_t2:admin` | `actionsFor` (admin approve above threshold 2). |
| `tlOverLimit` | `over_limit:tl` | `actionsFor` (TL on a full day: "Limit crossed for this day. Please reach out to your Sr TL."). |
| `adminOverLimit` | `over_limit:admin` | `actionsFor` (admin approving over the limit). |
| `tlForward` | `forward:tl` | `actionsFor` (forward action). |
| from-date routing | `approval_routing.after` (shown as `from_date:tl`) | `decide` (`tlAfter`), `actionsFor` (`adminAfterDate`). |

`DEFAULT_RULE_PERMS` (used when no perms are attached): `tlApprove` true, `adminApprove` true, `tlAboveT2` false, `adminAboveT2` true, `tlOverLimit` false, `adminOverLimit` true, `tlForward` true. A unit test asserts that the code defaults produce exactly this.

**Other code**

| Where | Rule |
|---|---|
| `lib/leave-credits.ts` `creditCheck` | `credit_alerts` for admin decides whether alert notifications are created. |
| `components/hrms/nav.ts` `hrmsMenu` | `needs` per screen (below). |
| `app/leave/page.tsx` | `own` for the role, else redirect to Approvals; admins always redirect. |
| `components/hrms/leave/PeopleScreen.tsx`, `AdjustmentsScreen.tsx` | `can.roleChange`, `can.peopleManage`, `can.adjust`, `can.cashOut` returned by the API. |
| `lib/leave-requests.ts` `sendToTl` | `tlApprove`. |

**Menu (`SCREENS[].needs`)**

| Screen | Needs (any one) |
|---|---|
| Home, My requests, Statement | `own` (agent, quality, tl) |
| Notifications | agent, quality: `own`; tl: `own` or any of `APPROVING` |
| Approvals | tl: any of `APPROVING` = `approve_reports, forward, from_date, above_t2, over_limit` (admins always) |
| Apply on behalf | tl: `behalf_approval`; admin: `behalf_direct` |
| Team calendar, Team and people | tl: `see_team`; admin: `see_everyone` |
| People management | admin: `role_change` or `people_manage` |
| Adjustments and cash-outs | admin: `adjust` or `cash_out` |
| Payroll report | admin: `payroll` |
| Credit status | admin: `credit_alerts` |
| Audit log, Controls, Permissions, Roster | no rule: always shown to those whose role and skill allow |

Menus are a convenience; the routes above are the enforcement.

### 4.4 Changing a cell: `changePermission(tx, actor, input)`

Input `{ rule, role, on, from?, reason }`.

1. `cleanReason` (required, at most 500 characters); `rule` must be a known key; `role` one of the four; `on` boolean; `from`, if present, boolean.
2. `pg_advisory_xact_lock(727004)` (one change at a time).
3. `cur = loadPerms(tx)`.
4. Stale check: if `from` was sent, the cell is live and `cur[cell] !== from`: 409 "This changed since you opened the page. Refresh to see the latest."
5. `checkChange(cur, rule, role, on)`:
   - cell not live: 400 "`<Role>` can't be changed for this permission: `<reason>`." (`fixedReason`)
   - same value as now: 409 "This is already On/Off. Refresh to see the latest."
   - switching off and `keepOne` would leave no one On: 400 "At least one of TL and Admin must keep this, or no one could decide these requests."
6. Upsert `hrms_permissions` (`ON CONFLICT (rule_key, role) DO UPDATE`).
7. Insert `hrms_audit` `permission_changed` with `{ what, old, new, reason, rule, role }` (same transaction).
8. If the rule is `approve_reports`, `above_t2`, `over_limit` or `forward`: `rerouteWaiting(tx, actor.userId)`; its count is returned as `moved`.

Returns `{ what, role, on, moved }`.

### 4.5 Rerouting waiting requests: `rerouteWaiting(tx, byUserId)`

Purpose: after a decider switch changes, nothing should sit with someone who can no longer answer it.

1. Take lock 727001 (the decisions lock) first.
2. All requests `Pending for approval` with `with_level` `tl` or `admin`, ordered by id.
3. For each: `lockApplicant`, re-read the request; resolve the applicant's TL (`tlOfPerson`); compute the TL's actions (if a TL exists) and an admin's actions (the acting admin is used as the representative of "an admin") with `approverContext`.
4. "Blocked" means the approver cannot approve and `approveBlockedWhy` contains the text "Permissions" (that is, blocked by a switch, not by the daily limit or the date).
5. TL to admin: holder is `tl`, TL blocked, admin can approve. Admin to TL: holder is `admin`, admin blocked, TL can approve.
6. Move: update `with_level`, `with_since`; event `moved_up` or `moved_down` ("Moved to an admin: the TL can no longer decide this under Permissions" / "Moved to the TL: an admin can no longer decide this under Permissions"); notify the new holder (all admins except the applicant, or the TL).

```mermaid
sequenceDiagram
  participant UI as Permissions screen
  participant API as PUT /api/leave/permissions
  participant DB
  UI->>API: rule, role, on, from, reason
  API->>DB: BEGIN, lock 727004
  API->>DB: loadPerms, stale check, checkChange
  API->>DB: upsert hrms_permissions
  API->>DB: insert hrms_audit permission_changed
  opt rule is approve_reports, above_t2, over_limit or forward
    API->>DB: lock 727001, rerouteWaiting
  end
  API->>DB: COMMIT
  API-->>UI: what, role, on, moved
```

### 4.6 The view: `permissionsView(db)`

`loadPerms`, `thresholds`, `permissionsLog` in parallel; returns `roles`, `rules` (each with `title` from `titleOf`, `note`, and `cells[{ role, on, live, why }]`; `why` is the fixed reason when not live) and the `log`.

---

## 5. API surface

Detail in [Admin and team API](../api/leave-admin.md).

| Endpoint | Method | Purpose | Who |
|---|---|---|---|
| `/api/leave/permissions` | GET | `permissionsView`. `503` if leave tables are missing. | Admin (`adminActor('permissions')`) |
| `/api/leave/permissions` | PUT | `changePermission`. Body `{ rule, role, on, from, reason }`. Response `{ ok, what, role, on, moved }`. Errors: 400 validation or fixed cell or keepOne, 403, 409 stale or same value. | Admin (`adminActor('permissions')`) |

All other routes in the table in 4.3 consume the grid.

---

## 6. Security and permissions

| Control | Detail |
|---|---|
| Who can change the grid | Admins only, and the rule `permissions` is fixed On, so no admin can be locked out. |
| Server is the authority | Menus and screens hide things; every action route re-checks (4.3). A hidden screen is not protection. |
| Fail-safe | An unknown role has nothing On (`permOf`). A missing table or cell uses code defaults. A failure to load perms in the layout falls back to `defaultPerms()` for the menu only. |
| Safe edits | Reason required; stale check; `keepOne` (TL and Admin) on the two decider rules `approve_reports` and `above_t2`; fixed cells refuse changes; one change at a time under a lock. |
| Audit | Every change in `hrms_audit` with reason and old and new. |
| Skills | Rules combine with skills: a route needs the skill and the rule; admins bypass skills but not rules. |

---

## 7. Concurrency, consistency and idempotency

| Concern | Mechanism |
|---|---|
| Two admins changing cells | Lock 727004, plus the `from` check (409). |
| Change and reroute atomic | Same transaction: grid change, audit row and moved requests commit together. |
| Lock order | 727004, then 727001 (inside `rerouteWaiting`), then applicant user row, then request row. No path was found that takes 727004 while already holding 727001 [verify], so no cycle. |
| Reroute concurrent with decisions | `rerouteWaiting` holds 727001, as `decideRequest` does. |
| Repeating a change | Not idempotent by design: the same value returns 409. |
| Cache staleness | `loadPerms` reads the database every call (only the table-exists flag is cached, and only as `true`), so a change is visible to the next request on every server instance. |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Migration 052 not applied | Defaults apply; the Permissions screen cannot save (`42P01` becomes 503) | Apply 052. |
| Last decider switched off | Refused by `keepOne` | Switch the other role on first. |
| Waiting request blocked after a switch | Moved by `rerouteWaiting` when the other level can act and the block text mentions Permissions | If not moved (see limitations), the holder can forward or reject, or an admin can act. |
| Both `over_limit` cells Off | Nobody can approve a request that is over the limit (no `keepOne` on `over_limit`) | Switch one On [verify intended]. |
| Stale grid on screen | 409 "This changed since you opened the page" | Refresh. |
| Role removed from `own` | That role's own-leave pages return 403 and vanish from the menu; admins can restore | Switch `own` back On. |

---

## 9. Observability

- `hrms_audit` `permission_changed` rows: the Change log tab on the Permissions screen (`permissionsLog`, 300 rows) and the main audit log (label "Permission changed"; detail "what: old → new").
- `moved` in the PUT response and `moved_up`/`moved_down` events on each moved request (visible in the request history and audit feed).
- `hrms_permissions.updated_at` and `updated_by_user_id` show the latest writer of each stored cell.
- No metric for denied requests; a denied call is a 403 with `NOT_ALLOWED` [verify whether failures are logged anywhere].

---

## 10. Testing

`scripts/leave-permissions.test.ts` (run with `npx tsx --test`):

| Test | Covers |
|---|---|
| 21 rules, each once, defaults put the right roles on | `RULES` list and `defaults`. |
| Defaults keep today's behaviour | `rulePermsFrom(defaultPerms())` equals `DEFAULT_RULE_PERMS`. |
| Titles carry live thresholds | `titleOf`. |
| `checkChange` | Fixed cells refused, same value is a conflict, the last decider cannot go. |
| Fixed cells say why | `fixedReason` (fixed On, fixed Off, follows Controls). |
| Menu with default permissions equals menu without | `hrmsMenu`. |
| Menu follows Permissions | Approvals only while a TL can decide, own screens only with `own`, admin screens by switch. |
| Engine with TLs unable to approve | A request a TL would decide goes to an admin. |
| Engine actions follow the switches | `actionsFor`. |

Also `scripts/leave-rules.test.ts` (engine, routing, behalf) and `scripts/hrms.test.ts` (menu by role). Not unit tested: `loadPerms` (database), `changePermission`, `rerouteWaiting`, `requireRule`, `adminActor`, `behalfActor`, `leaveActor`, and any route. The external API and browser regression suites live outside this repository.

---

## 11. Migration and rollout

| Migration | Adds |
|---|---|
| `db/migrations/019_skills_and_personas.sql` | Skills and personas used with rules. |
| `db/migrations/039_leave_requests.sql` | Skills `leave:use:access`, `leave:approve:access` and persona grants. |
| `db/migrations/052_hrms_admin.sql` | `hrms_permissions`. Applied with `scripts/apply-052-hrms-admin.mjs`. |

Rollout: the system works without the table (defaults equal the behaviour before the feature), so the table can be added at any time. After applying 052, the first change creates the first stored row. Because defaults are in code, changing a default in `RULES` changes every environment that has no stored row for that cell.

---

## 12. Known limitations and open items

Noted while reading the code. None were changed.

1. **Reroute depends on message text.** `rerouteWaiting` decides "blocked by Permissions" with `/Permissions/.test(approveBlockedWhy)`. Only some `actionsFor` messages contain the word. A TL turned off for `approve_reports` is moved; a TL blocked because `above_t2` or `over_limit` is Off gets "This needs an admin..." or "Limit crossed for this day...", which do not match, so those requests are not moved by the reroute (above threshold 2 is partly covered by `decideRequest`, which moves a request up when a TL tries to approve it).
2. **Approvals list is not rule-guarded.** `/api/leave/approvals` only needs the approve skill and role `tl` or `admin`; with every approving rule Off a TL still gets the list (the menu hides it, and actions are refused).
3. **`/api/leave/apply-on-behalf` GET returns `teamList` (including balances) after only `behalfActor()`**, so someone with behalf rights sees the team without `see_team` or `see_everyone` being On.
4. **Non-live cells are documentation.** `above_t3`, `from_date` (admin; the TL cell mirrors routing) and `permissions` are never read by the engine or are fixed. Stored rows for cells that are not live are ignored.
5. **`over_limit` has no `keepOne`.** Switching both TL and Admin Off leaves over-limit requests that nobody can approve [verify intended].
6. **Menu versus route mismatch.** Controls, Audit log, Permissions and Roster have no `needs`, so they always show; `controls` Off only blocks saving. The Audit log and Controls reads are open to every admin.
7. **No caching, many reads.** `loadPerms` costs two queries and runs several times per request (`leaveActor`, the route, `loadRules`). Fine at current scale, wasteful otherwise.
8. **`own` Off also removes a TL's own leave pages**, including for TLs who also approve; the `leaveActor` gate lets a route through only if the approve skill and role allow.
9. **Thresholds in titles are frozen into the audit text** at the time of change (`what`); later threshold edits do not rewrite history.
10. **`changePermission` writes `old` as the inverse of `on`** instead of reading the stored value (equal after `checkChange` guarantees a real change).
11. **`anyRule` is exported but unused** in the routes reviewed [verify].
12. **Statement, roster and calendars use different `see_*` paths**: the roster API shows balances for those it can edit; whether roster pages respect `see_team` or `see_everyone` was not confirmed [verify].
