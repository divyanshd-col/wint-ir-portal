# TRD-00 Platform and shared foundations

- **Status:** Draft. Retrospective: describes the code as built and live, verified against the repository on 2026-12-17.
- **Owner:** [TBD]
- **Related PRD:** [PRD-00 HRMS overview](../prd/PRD-00-hrms-overview.md), [PRD-08 Controls](../prd/PRD-08-controls.md), [PRD-13 Permissions](../prd/PRD-13-permissions.md)
- **API doc:** [../api/](../api/) (file names [TBD]; the folder is empty at the time of writing)

This is the base document of the set. TRD-01 (roster), TRD-02 (leave requests), TRD-03 (approvals and apply on behalf) and TRD-04 (notifications and audit) assume everything defined here and do not repeat it. Anything marked `[verify]` could not be confirmed from the code alone.

---

## 1. Overview and scope

The HRMS is the leave and roster product of the Wint IR Portal. It lives inside the same Next.js application as the rest of the portal (quality, chat, PCG tools) and reuses its login, its Postgres database and its skills (SBAC) system. It is for the Wint CX team only: PCG-only accounts are excluded everywhere.

In scope of this TRD set:

| Area | What | Where |
|---|---|---|
| Pages | `/leave/*` and `/roster` | `app/leave/**`, `app/roster/**`, `components/hrms/**` |
| API | `/api/leave/**`, `/api/roster/**`, shared `/api/notifications/**` | `app/api/leave/**`, `app/api/roster/**`, `app/api/notifications/**` |
| Jobs | Two cron routes | `app/api/cron/leave-sweep/route.ts`, `app/api/cron/leave-credits/route.ts` |
| Libraries | `lib/leave-*.ts`, `lib/leave.ts`, `lib/roster*.ts`, `lib/ist.ts` | see section 2 |
| Database | Migrations 035, 036, 037, 038, 039, 049, 052 | `db/migrations/` |
| Unit tests | Eight files in `scripts/` | see section 10 |

This document covers what is shared by every HRMS feature: stack, authentication and the layers of access, the HRMS shell and UI primitives, error handling, time handling, the append-only ledger, every advisory lock and the lock order, audit, notifications at platform level, cron jobs, migration conventions, environments, testing strategy, performance and known limitations.

Feature detail lives elsewhere. Credits, Controls, Adjustments, Payroll, People and the Permissions screen are implemented in `lib/leave-credits.ts`, `lib/leave-controls.ts`, `lib/leave-adjust.ts`, `lib/leave-payroll.ts`, `lib/leave-people.ts` and `lib/leave-permissions*.ts`. They are referenced here where they touch a shared mechanism (locks, audit, cron) but their own behaviour belongs to their own TRDs (numbering outside this set [TBD]).

### 1.1 Stack

| Layer | Choice | Evidence |
|---|---|---|
| Framework | Next.js 16.1.6, App Router | `package.json` |
| UI | React 19.2.3, TypeScript | `package.json` |
| Database | Postgres on Neon, `pg` ^8.20, no ORM | `lib/cx/db.ts` |
| Auth | next-auth ^4.24, JWT sessions (maxAge 8 hours) | `auth.ts` |
| Hosting | Vercel (functions and crons) | `vercel.json` |
| Spreadsheet | `xlsx` ^0.18.5 (payroll workbook, go-live import) | `lib/leave-payroll.ts`, `scripts/import-leave.ts` |
| Fonts | Lora, Space Grotesk (local woff2) and DM Mono through `next/font`, self-hosted because of the CSP | `components/hrms/fonts.ts`, `next.config.ts` |
| Tests | `node:test` run through `npx tsx --test` | `package.json` script `test` |

### 1.2 Time zone and number conventions in one paragraph

All HRMS dates are IST calendar dates (`YYYY-MM-DD`). The server runs in UTC, so code never uses `new Date()` day parts directly (section 4.7). All leave amounts are quarter days: `0.25` is the smallest unit, `NUMERIC(4,2)` per day line and `NUMERIC(6,2)` in the ledger (section 4.8).

---

## 2. Architecture and components

```mermaid
flowchart LR
  subgraph Browser
    P["Pages: /leave/*, /roster"]
    S["HrmsShell: menu, bell, polling"]
  end
  subgraph Next["Next.js on Vercel"]
    M["middleware.ts"]
    L["HrmsLayout (server)"]
    A["API routes: /api/leave, /api/roster, /api/notifications"]
    C["Cron routes: /api/cron/leave-*"]
    LIB["lib/leave-*.ts, lib/roster*.ts"]
  end
  DB[("Postgres on Neon")]
  P --> S
  P --> M --> L
  S --> A
  P --> A
  A --> LIB --> DB
  C --> LIB
```

### 2.1 Libraries

| File | Responsibility |
|---|---|
| `lib/ist.ts` | IST date helpers: `toIstDate`, `todayIST`, `addDays`, `weekday`, `isIsoDate`, `endOfDayIST` (23:59 IST as an instant). |
| `lib/roster.ts` | Pure roster rules: rotation (`patternOn`, `isOff`, `cellKind`, `cycleOf`), validators (`validateNewChange`, `validateExtraDay`, `validateReportingLine`), calendar helpers, filters, `canEditTarget`, `canSeeBalance`, `asId`, `cleanText`, `reasonTooLong`, `isCxDomain`. No database. |
| `lib/roster-server.ts` | `rosterActor`, `tlOf`, `assertCanEdit`, `HttpError`, `audit`, `isMissingTable`, `withRosterErrors`. Shared by roster and leave routes. |
| `lib/leave.ts` | Pure leave maths: `quarter`, `fmtQ`, `dayWeight`, `dayHalf`, `reconcileLeave`, `limitWarnings`, `leaveByDay`, `fmtDayLong`, `LIVE_STATUSES`. |
| `lib/leave-rules.ts` | Pure rules engine: `parseRules`, `chargedDays`, `splitLeaveLop`, `stretchDays`, `noticeNeeded`, `noticeGiven`, `levelForStretch`, `decide`, `actionsFor`. |
| `lib/leave-server.ts` | Database helpers: `Db` type, `leaveReady`, `waitingSupported`, `offCounts`, `balanceOf`, `planMutation`, `applyReconciled`. |
| `lib/leave-requests.ts` | Request lifecycle: `computeRequest`, `createRequest`, `createOnBehalf`, `editRequest`, `cancelRequest`, `cancelForExit`, `sendToTl`, `sweepDue`, `approverContext`, `decideRequest`, `addEvent`, `notify`. |
| `lib/leave-views.ts` | Read models: `requestDetail`, `leaveMe`, `approvalsList`, `statementFor`, `listNotifications`, `ackNotification`, `calendarFor`, `payrollWindow`. |
| `lib/leave-team.ts` | Team views: `teamCalendar`, `teamList`, `personDetail`. |
| `lib/leave-permissions-rules.ts` | Pure Permissions grid: `RULES` (21), `PERM_ROLES`, `defaultPerms`, `permOf`, `checkChange`. |
| `lib/leave-permissions.ts` | `loadPerms`, `rulePermsFrom`, `requireRule`, `anyRule`, `NOT_ALLOWED`. |
| `lib/leave-permissions-admin.ts` | `permissionsView`, `changePermission`, `rerouteWaiting` (lock 727004). |
| `lib/leave-api.ts` | `leaveActor`, `applyInputFrom`, `MISSING`, `withLeaveErrors`. |
| `lib/leave-admin.ts` | `adminActor(...rules)`, `behalfActor()`. |
| `lib/leave-audit.ts` | `auditFeed`, `labelOf`, `detailOf` (the Audit log). |
| `lib/leave-credits.ts`, `lib/leave-controls.ts`, `lib/leave-adjust.ts`, `lib/leave-people.ts`, `lib/leave-people-rules.ts`, `lib/leave-payroll.ts`, `lib/leave-import.ts` | Credits and conversion, Controls and holidays, adjustments and cash-outs, people management, payroll report and go-live import. Out of this set except where noted. |
| `lib/api-guard.ts` | `requireSkillCheck(skill)`: session check plus skill check for API routes. |
| `lib/skills.ts`, `lib/nav.ts` | Persona skills (30 second cache), `hasSkill`, default skills; `hasNavSkill`, top tabs. |
| `lib/cx/db.ts` | Pool, `query`, `withTransaction`, `withClient`. |
| `lib/log.ts` | JSON line logger. |

### 2.2 UI

| File | Responsibility |
|---|---|
| `app/leave/layout.tsx`, `app/roster/layout.tsx` | Both render `HrmsLayout` with `area="leave"` or `"roster"`. |
| `components/hrms/HrmsLayout.tsx` | Server component: session check, area skill check, loads the Permissions grid, renders the shell. |
| `components/hrms/HrmsShell.tsx` | Client shell: top bar, profile menu, left menu, Approvals count polling, `HRMS_CHANGED` event. |
| `components/hrms/HrmsBell.tsx` | Bell and panel; polls `/api/notifications` every 60 seconds. |
| `components/hrms/nav.ts` | `SCREENS`, `hrmsMenu`, `activeKey`, `isHrmsPath`. Pure and unit-tested. |
| `components/hrms/ui.tsx`, `dlg.tsx` | Shared primitives (buttons, cards, avatars, empty and error states, icons, `cx`) and the dialog helpers. |
| `components/hrms/hrms.css` | All styles, every selector under `.hrms` (867 lines, dark theme, Bricks tokens). |
| `components/hrms/leave/*` | One screen file per page plus `api.ts` (fetch wrapper), `useMe.ts`, `format.ts`, `types.ts`, `MonthCal.tsx`, `ChangeDialog.tsx`. |
| `components/hrms/roster/*` | `RosterScreen`, `RosterDialogs`, `RosterFilters`. |

---

## 3. Data model

All tables below are shared by the HRMS. Migration numbers are the file prefixes in `db/migrations/`. Detail of the tables that belong to one feature is in that feature's TRD (roster tables in TRD-01, request tables in TRD-02, `notifications` and `hrms_audit` in TRD-04).

### 3.1 Migrations in scope

| Migration | File | What it adds | Apply script |
|---|---|---|---|
| 035 | `035_roster.sql` | `roster_patterns`, `roster_assignments`, `reporting_lines`, `roster_extra_marks`, `work_channels`, `limits_by_role`, `hrms_audit`; skills `roster:view:access`, `roster:manage:access`; persona grants; seeds reporting lines from `agents.tl_name` | `scripts/apply-035-roster.mjs` |
| 036 | `036_roster_rotation.sql` | `roster_patterns.rotates`; the four rotating types; first run cancels all active assignments | `scripts/apply-036-roster-rotation.mjs` |
| 037 | `037_roster_agents_off.sql` | Removes `roster:view:access` from the agent persona | none (see 3.4) |
| 038 | `038_leave_engine.sql` | `leave_id_seq`, `leave_requests`, `leave_days`, `leave_ledger` (+ append-only trigger), `holidays`, `leave_settings` | none (see 3.4) |
| 039 | `039_leave_requests.sql` | Request columns for waiting and deciding, `leave_events`, `notifications`; skills `leave:use:access`, `leave:approve:access` | none (see 3.4) |
| 049 | `049_leave_credits.sql` | `leave_ledger.credit_key` and unique index, `credit_runs`, `notifications.kind`, `leave_ledger.reason`, `leave_requests.applied_by_user_id` | `scripts/apply-049-leave-credits.mjs` |
| 052 | `052_hrms_admin.sql` | `users.joined_on`, `last_day_team`, `last_day_org`, `level`; `role_changes`; `payroll_months`; `payroll_pulls`; `hrms_permissions` | `scripts/apply-052-hrms-admin.mjs` |

### 3.2 Tables shared by every feature

| Table | Key columns and constraints | Migration |
|---|---|---|
| `users` (existing, portal-wide) | HRMS reads `user_id`, `email`, `name`, `role`, `status`, `platform_domain`, `is_super_admin`; adds `joined_on`, `last_day_team`, `last_day_org`, `level` (CHECK `L1`,`L2`,`L3`) | 052 |
| `skills`, `persona_skills` (existing) | Rows `roster:view:access`, `roster:manage:access` (035) and `leave:use:access`, `leave:approve:access` (039). Defaults: admin all four; TL roster view and manage plus leave approve; quality roster view; agent none. | 035, 037, 039 |
| `leave_ledger` | `id` BIGSERIAL, `user_id` FK users (no cascade), `entry_type` VARCHAR(40), `amount` NUMERIC(6,2) signed, `leave_id` FK `leave_requests` ON DELETE SET NULL, `description`, `entry_at`, `payroll_month`, `created_by_user_id` FK SET NULL; later `credit_key` TEXT and `reason` TEXT. Index `idx_leave_ledger_user (user_id, entry_at, id)`. Unique partial `uq_leave_ledger_credit (user_id, credit_key) WHERE credit_key IS NOT NULL`. Trigger `trg_leave_ledger_append_only`. | 038, 049 |
| `leave_settings` | `key` VARCHAR(60) PK, `value` TEXT, `updated_by_user_id`, `updated_at`. Seeded `negative_limit = -2`. | 038 |
| `limits_by_role` | `(role, weekday 0-6, half first/second)` PK, `max_off`. Seeded: TL 1 everywhere; agent 3 on Sunday and Saturday, 5 otherwise. | 035 |
| `holidays` | `day` DATE PK, `name`, `created_by_user_id`. | 038 |
| `hrms_audit` | `id`, `ts`, `actor_user_id`, `action` VARCHAR(40), `target_user_id`, `detail` JSONB; index `idx_hrms_audit_target (target_user_id, ts DESC)`. | 035 |
| `hrms_permissions` | `(rule_key, role)` PK, `role` CHECK `agent`,`tl`,`quality`,`admin`, `allowed`, `updated_at`, `updated_by_user_id`. Only changes from the code defaults are stored. | 052 |
| `notifications` | See TRD-04. | 039, 049 |
| `credit_runs` | `kind` CHECK `monthly`,`holiday`,`conversion`,`check`; `status` CHECK `ok`,`partial`,`failed`; `triggered_by` CHECK `cron`,`retry`,`change`; index `idx_credit_runs_kind (kind, run_at DESC)`. | 049 |
| `payroll_months`, `payroll_pulls`, `role_changes` | Payroll month freeze, pull log, scheduled role changes (unique pending per person). | 052 |

### 3.3 The ledger is append-only

`leave_ledger` is protected by a trigger (migration 038):

```sql
CREATE OR REPLACE FUNCTION leave_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'leave_ledger is append-only: add a correcting line instead';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_leave_ledger_append_only BEFORE UPDATE OR DELETE ON leave_ledger
  FOR EACH ROW EXECUTE FUNCTION leave_ledger_append_only();
```

Consequences used throughout the code:

- The balance is always `SELECT COALESCE(SUM(amount),0) FROM leave_ledger WHERE user_id = $1` (`balanceOf` in `lib/leave-server.ts`). There is no stored balance column.
- A mistake is fixed with a new line, never an edit. Reversals use their own `credit_key` (`holiday-rev:<date>`).
- Only `INSERT` happens against the table. A `TRUNCATE` is not blocked by a row trigger [verify whether a statement-level guard exists in production].
- `leave_ledger.leave_id` has `ON DELETE SET NULL`, but a delete of a `leave_requests` row would not be blocked by the trigger on the ledger itself; the `SET NULL` action is an UPDATE and would raise. No code deletes `leave_requests` rows. [verify]

### 3.4 Migration numbering collisions

The repository has two unrelated migrations with the same number at 035, 036, 037, 038 and 039:

| Number | HRMS file | Other file (not HRMS) |
|---|---|---|
| 035 | `035_roster.sql` | `035_pcg_call_sop_triggers.sql`, `035_restore_team_analytics_for_tl.sql` |
| 036 | `036_roster_rotation.sql` | `036_settings_history.sql` |
| 037 | `037_roster_agents_off.sql` | `037_add_compliance_alerted_at_to_call_evaluations.sql` |
| 038 | `038_leave_engine.sql` | `038_pcg_rm_directory.sql` |
| 039 | `039_leave_requests.sql` | `039_pcg_chat_evaluations.sql` |

Be careful with the apply scripts: `scripts/apply-037-compliance-alerted-at.mjs` and `scripts/apply-038-039-pcg-chats.mjs` apply the **non-HRMS** files. There is no dedicated apply script for HRMS 037, 038 and 039. Their headers say "Apply by hand (Neon SQL editor)". The generic `scripts/apply-migration.mjs <path>` runs any file given as an argument [verify that this is the intended route].

---

## 4. Core logic and algorithms

### 4.1 Layers of access

An HRMS request passes through these layers in order. A failure at any layer stops the request.

```mermaid
flowchart TD
  A["Request"] --> B{"Page or API?"}
  B -- "Page" --> C["middleware.ts: signed in, active domain cx"]
  C --> D["HrmsLayout: hasNavSkill for the area"]
  B -- "API" --> E["requireSkillCheck in lib/api-guard.ts"]
  E --> F["leaveActor or rosterActor: users row active and CX"]
  F --> G["adminActor or behalfActor: role check"]
  G --> H["requireRule or permOf: Permissions grid"]
  H --> I["Row checks: assertCanEdit, behalfTarget, actionsFor, canSeeBalance"]
  D --> J["Screen calls the API: same checks run again"]
```

1. **Session role.** `auth.ts` puts `role`, `isAdmin`, `platformDomain` into the JWT at login. The session callback copies them to `session.user` and recomputes `session.user.skills` from the persona of `token.role` on every session read (`getSkillsForPersona`, 30 second cache per server instance in `lib/skills.ts`). So a skill switched on in Settings > Skills works without logging in again, but the **role** itself is frozen in the JWT until it expires (8 hours) or the person logs in again.
2. **Skills.** Four skills switch the HRMS on for a group: `roster:view:access`, `roster:manage:access`, `leave:use:access`, `leave:approve:access`. Pages are gated by `hasNavSkill` (`lib/nav.ts`; admin always passes) in `HrmsLayout`. APIs are gated by `requireSkillCheck` (`lib/api-guard.ts`), which uses `hasSkill` (`lib/skills.ts`).
3. **Actor resolution.** Every route resolves the caller to a live `users` row: `WHERE LOWER(email) = $1 AND status = 'active'`, and `platform_domain <> 'pcg'` (`isCxDomain`). The role used from here on is the **database** role, not the JWT role. Helpers: `rosterActor(skill)` (`lib/roster-server.ts`) and `leaveActor(skill)` (`lib/leave-api.ts`).
4. **Permissions grid.** 21 rules by four roles (`lib/leave-permissions-rules.ts`). Defaults live in code; only changes are stored in `hrms_permissions`. Routes call `requireRule(role, rule)` (throws 403 `NOT_ALLOWED`) or `permOf(await loadPerms(), role, rule)`.
5. **Per-route actor helpers.**

| Helper | File | What it enforces |
|---|---|---|
| `rosterActor('roster:view:access' \| 'roster:manage:access')` | `lib/roster-server.ts` | Skill, active CX user. Returns `canManage` (admin or holds the manage skill). |
| `leaveActor(skill \| skills[])` | `lib/leave-api.ts` | Skill, active CX user. Computes `can.use` = skill `leave:use:access` AND role in agent, tl, quality AND Permissions rule `own`; `can.approve` = skill `leave:approve:access` AND role in tl, admin. If the caller is agent, tl or quality with `own` switched off and asked only for `leave:use:access` (and not an approve skill they can use), answers 403 `NOT_ALLOWED`. |
| `adminActor(...rules)` | `lib/leave-admin.ts` | `leaveActor` with either skill, then role must be `admin`; if rules are given, at least one must be on for admins (403 `NOT_ALLOWED`). |
| `behalfActor()` | `lib/leave-admin.ts` | `leaveActor('leave:approve:access')`, role `admin` or `tl`, and Permissions `behalf_direct` (admin) or `behalf_approval` (TL). |

6. **Row-level checks.** Who may touch which person or request: `assertCanEdit` and `canEditTarget` (roster), `canSeeBalance`, `behalfTarget` (`lib/leave-requests.ts`), `actionsFor` (`lib/leave-rules.ts`), visibility in `requestDetail` (owner, the person's TL, or admin).

Notes on the layers:

- `middleware.ts` does not run on `/api/*`. For pages it redirects a session whose active domain is `pcg` away from `/roster` and `/leave` to `/admin/pcg-calls`. It deliberately does not check the HRMS skills: that is done in the layouts, because the JWT holds the skills from login while the layouts read live persona skills.
- Admin pages (`app/leave/{controls,permissions,people,payroll,adjustments,credit-status,audit-log}/page.tsx`) have no page-level role check. The menu hides them by role and Permissions, but the API is the authority for every action and read.
- `lib/api-guard.ts` contains a hardcoded identity bypass (see section 6.3).

### 4.2 The 21 Permissions rules

Defined once in `RULES` (`lib/leave-permissions-rules.ts`). A cell is "live" when the engine reads it, so switching it changes behaviour. Fixed cells follow the role and cannot be switched (`checkChange` returns 400). Two cells follow settings elsewhere.

| Rule key | Default on for | Live (switchable) roles | Notes |
|---|---|---|---|
| `own` | agent, tl, quality | agent, tl, quality | Own leave pages and roster. Admins have none. |
| `approve_reports` | tl, admin | tl, admin | `keepOne` tl and admin. |
| `above_t2` | admin | tl, admin | `keepOne`. |
| `above_t3` | admin | none | Saved, not read by the engine (threshold 3 unused). |
| `from_date` | admin | none | TL cell follows Controls approval routing `after`. |
| `over_limit` | admin | tl, admin | |
| `forward` | tl | tl | |
| `behalf_approval` | tl | tl | Gate for TL apply on behalf. |
| `behalf_direct` | admin | admin | Gate for admin apply on behalf. |
| `extra_days` | tl, admin | tl, admin | Roster extra-day marks. |
| `roster_set` | tl, admin | tl, admin | Roster type, skills (channels). |
| `see_team` | tl, admin | tl | |
| `see_everyone` | admin | admin | |
| `adjust`, `cash_out`, `payroll`, `role_change`, `people_manage`, `credit_alerts`, `controls` | admin | admin | |
| `permissions` | admin | none | Always on so nobody can lock themselves out. |

`loadPerms(db)` (`lib/leave-permissions.ts`): start from `defaultPerms()`; if table `hrms_permissions` exists (probed once with `to_regclass`, cached in module variable `tableSeen`), overlay stored rows but only for live cells; then set cell `from_date:tl` from `leave_settings.approval_routing` (`parseRouting(...).routingAfter === 'tl'`). That is two queries per call and it is called on almost every HRMS request.

### 4.3 HRMS shell, layout and menu

- `HrmsLayout` (`components/hrms/HrmsLayout.tsx`, server): `getServerSession`; no session redirects to `/login`; the area check uses `hasNavSkill(role, skills, ...)` with `leave:use:access` or `leave:approve:access` for `leave`, and `roster:view:access` for `roster`; failure redirects to `/`. It then calls `loadPerms()` (falls back to `defaultPerms()` on error) and renders `HrmsShell`.
- `HrmsShell` (client): black top bar (brand, bell, profile menu), left menu from `hrmsMenu(role, skills, perms)`. If the menu contains Approvals, it polls `GET /api/leave/approvals` every 60 seconds only to read the number of items, and re-polls on the window event `hrms:changed` (`HRMS_CHANGED`) that screens fire after a decision or cancel.
- `nav.ts`: `SCREENS` is the screen index (key, label, icon, group `Me`/`Team`/`Admin`, href, `access` per role, `skill` list, `built` roles, `needs` Permissions rules). `hrmsMenu` keeps a screen when the role is in `built`, `access[role] !== 'No'`, the role is admin or has one of the skills (or the screen lists no skill), and at least one `needs` rule is on. `activeKey` picks the screen with the longest matching href (`/leave` matches only itself). `isHrmsPath` is true for `/leave`, `/leave/*`, `/roster`, `/roster/*`; the portal's own top bar steps aside for these paths.
- `app/leave/page.tsx` redirects `?req=LV-n` links to `/leave/requests?req=LV-n`, and redirects admins, people without `leave:use:access` and roles with `own` off to `/leave/approvals`.

### 4.4 Shared UI primitives and scoped CSS

- `ui.tsx` exports the primitives the screens share (`Button`, `Avatar`, `Ico`, `EmptyState`, `ErrorState`, `PageHeader`, `cx` and similar); `dlg.tsx` the dialog patterns (reason dialogs, confirmations). `leave/api.ts` wraps `fetch` and returns `{ ok, error, ... }` objects so screens show the server's `error` text.
- `hrms.css` is imported by `HrmsShell`, and every selector sits under `.hrms`, so the HRMS styles cannot leak into the rest of the portal and the portal's styles do not alter HRMS (the shell root is `div.hrms.bricks.web` with `data-theme="dark"`). Fonts are self-hosted (`fonts.ts`) because `next.config.ts` sets a CSP.

### 4.5 Error handling

- `HttpError(status, message)` is defined in `lib/roster-server.ts`. Throw it anywhere, including inside a transaction: the transaction rolls back and the wrapper answers `{ error: message }` with that status.
- `withRosterErrors(fn, missing?)` wraps a route: `HttpError` becomes its status; Postgres `42P01` (`undefined_table`, tested by `isMissingTable`) becomes **503** with a "run the migration" message; anything else is logged with `console.error('[roster]', message)` and answered **500** `Something went wrong loading the roster.`
- `withLeaveErrors(fn)` is `withRosterErrors(fn, MISSING)` with `MISSING = 'Leave tables are missing. Run migrations 038 and 039 on this database.'` (`lib/leave-api.ts`). The generic 500 text is the roster one even for leave routes.
- Business-rule failures are always `HttpError` with plain-language messages (400 invalid input, 403 not allowed, 404 not found or out of scope, 409 conflict or stale). The 409 `OVER_LIMIT: ...` text from `decideRequest` is a string protocol the UI parses (TRD-03).
- Readiness probes: `leaveReady` (038 tables), `waitingSupported` (`leave_events`), `requestsReady` (038 plus `leave_events` and `notifications`). Several GET routes return an empty payload or a 503 until the tables exist.
- Cron routes catch their own errors and return JSON (section 4.11).

### 4.6 Lock inventory and lock order

Postgres advisory locks are taken with `pg_advisory_xact_lock` (released at commit or rollback). Every one in the code base (confirmed by grep for `pg_advisory`):

| Key | Protects | Taken in |
|---|---|---|
| `727001` | **Decisions, balances and the ledger, one at a time and in order.** Anything that decides a request, converts LOP, or writes a balance-changing ledger line for a person must hold it, so the daily limit and balance seen are the real ones. | `lib/leave-requests.ts`: `createOnBehalf` (admin path only), `sweepDue` (once per due request, in its own transaction), `decideRequest`. `lib/leave-people.ts`: constant `ADVISORY = 727001` in `addPerson`, `changeRole`, `changeTl`, `saveLastDays`, `setLogin`, and twice in `applyDue`. `lib/leave-permissions-admin.ts`: `rerouteWaiting`. `lib/leave-adjust.ts`: `saveAdjustment`. `lib/leave-credits.ts`: `convertLop` (per person). |
| `727002` | **Controls saves**, so the old values compared with the screen's `base` are the real ones. | `saveControls` in `lib/leave-controls.ts`. |
| `727003` | **Payroll month freeze**, so a month is frozen once. | `freezeDue` in `lib/leave-payroll.ts` (constant `ADVISORY`). |
| `727004` | **Permission changes**, one at a time, so `checkChange` (including `keepOne`) sees what will be saved. | `changePermission` in `lib/leave-permissions-admin.ts`. |

Row locks used as per-person mutexes: `SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE` (`createRequest`, `editRequest`, `cancelRequest`, `sendToTl`, `createOnBehalf`, `lockApplicant`, `convertLop`, `saveAdjustment`, roster assignment POST/PATCH/DELETE, channels PUT), and `leave_requests ... FOR UPDATE` (`getRequest(db, id, true)`).

**Lock order, everywhere:**

```mermaid
flowchart LR
  P["727004 permission change"] --> D["727001 decisions"]
  D --> U["users row of the applicant FOR UPDATE"]
  U --> R["leave_requests row FOR UPDATE"]
```

`727002` and `727003` are leaves: nothing that holds them takes `727001` afterwards. Paths that do not take `727001` (create, edit, cancel, send to TL, roster mutations, channels) take only the person's `users` row, which is later in the order, so no path ever goes backwards. `lockApplicant` exists precisely because the sweep and a decision used to lock the request first and the users row second (a foreign-key check on the ledger and notifications needs the users row), which let a concurrent cancel deadlock them (comment in `lib/leave-requests.ts`). **Rule for new code:** advisory lock first, then the applicant's `users` row, then the request row. Roster mutations do not take `727001`.

No `lock_timeout` or `statement_timeout` is set anywhere in `lib/cx/db.ts`, so a waiting lock is bounded only by the function's `maxDuration` [verify against Neon role defaults].

### 4.7 Time handling (IST)

- The server runs in UTC. `lib/ist.ts` is the only place that converts: `toIstDate(d)` adds 5.5 hours and takes the date; `todayIST()`; `addDays(iso, n)` and `weekday(iso)` work on `T00:00:00Z` so they never shift; `isIsoDate` rejects impossible dates (2027-02-30); `endOfDayIST(iso)` is `${iso}T23:59:00+05:30` (the auto-reject deadline is 11:59 pm IST).
- Applied time, window end, decision time and ledger `entry_at` are `TIMESTAMPTZ`. Statement display uses `entry_at AT TIME ZONE 'Asia/Kolkata'` in SQL (`statementFor`).
- Known split: a few queries use the **database's** `CURRENT_DATE` rather than IST today (`tlOfPerson`, `approvalsList` TL filter, `creditCheck` once-a-day test, the `reporting_lines.effective_from` default). Neon defaults to UTC [verify], so between 00:00 and 05:30 IST these see yesterday's date while IST-based code sees today. See section 12.
- Payroll month is 25th to 24th (IST); the month is named after the month it ends in; it locks at 11:59 pm IST on the 24th (`payrollWindow` in `lib/leave-views.ts`, `payrollMonthOf` and `payrollLockAt` in `lib/leave-credits.ts`).

### 4.8 Quarter-day arithmetic

`quarter(n) = Math.round(n * 4) / 4`, `floorQuarter(n) = Math.floor(n * 4 + 1e-9) / 4`, `fmtQ(n)` prints `3.25`, `3`, `−1.5` with a real minus sign (U+2212). Every amount that touches balance, held days or charge passes through `quarter` so floating point drift cannot accumulate. Database columns: `leave_days.charge NUMERIC(4,2) CHECK (charge > 0 AND charge <= 1)`, `leave_ledger.amount NUMERIC(6,2)`. Values come back from `pg` as strings and are wrapped in `Number(...)` before use.

### 4.9 Audit and notifications (platform view)

- **Two histories.** `leave_events` is the timeline of one request (who, when, what, why). `hrms_audit` is the log of everything else. The Audit log screen reads both together. Writers: `addEvent(db, leaveId, actorUserId, event, text, reason)` in `lib/leave-requests.ts`; `audit(actorId, action, targetId, detail, db)` in `lib/roster-server.ts` (also a local `log` in `lib/leave-people.ts`).
- **Notifications.** `notify(db, userIds, text, leaveId, needsAck)` inserts one row per distinct user into `notifications`. Delivery is in-app only: the bell and the Notifications page. There is no email or Slack send in the HRMS notify path (a screen's copy says otherwise; section 12). Full detail in TRD-04.
- Both are written in the same transaction as the action they describe whenever the action is transactional.

### 4.10 Cron jobs and security

`vercel.json` registers (UTC schedule, IST meaning):

| Path | Schedule (UTC) | IST | What |
|---|---|---|---|
| `/api/cron/leave-sweep` | `* * * * *` | every minute | `sweepDue`: decide requests whose 5 minutes are up, auto-cancel expired auto-rejected, mark past leave Taken. |
| `/api/cron/leave-credits?step=credit` | `30 18 * * *` | 00:00 | `applyDue` (last days and due role changes), `freezeDue` (payroll), then `runDaily` credit step. |
| `/api/cron/leave-credits?step=convert` | `35 18 * * *` | 00:05 | LOP conversion. |
| `/api/cron/leave-credits?step=check` | `30 3 * * *` | 09:00 | Credit check, fills gaps, alerts admins. |

Security: both routes read `process.env.CRON_SECRET` and answer **401** unless `Authorization` equals `Bearer ${CRON_SECRET}`; if the variable is unset they always answer 401 (fail closed). `leave-credits` answers 400 for any `step` other than `credit`, `convert`, `check`, and both routes answer `{ ok: true, skipped: 'leave tables not ready' }` until the tables exist. `maxDuration` is 60 seconds for the sweep and 120 for credits; both are `dynamic = 'force-dynamic'`. The sweep is idempotent and also runs on page and API loads (`/api/leave/me`, `requests` GET, `requests/[id]` GET, `preview`, `approvals`, `notifications` GET, `apply-on-behalf` POST), so the cron is a backstop, not the only trigger. A per-minute cron needs a Vercel plan that allows it [verify].

### 4.11 Migration and apply-script conventions

- Migrations are plain SQL files, written to be **safe to run more than once** (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`, `DO $$` guards) and additive.
- The user applies them by hand on Neon, either in the SQL editor or with a Node script. Apply scripts (`scripts/apply-035-roster.mjs`, `apply-036-roster-rotation.mjs`, `apply-049-leave-credits.mjs`, `apply-052-hrms-admin.mjs`) all do the same: load `.env.local`, take `POSTGRES_URL_NON_POOLING || POSTGRES_URL`, create a `pg` Pool with `ssl: { rejectUnauthorized: false }`, run the whole file with one `pool.query(sql)`, print success or the error and exit non-zero on failure.
- Order: 035, 036, 037, 038, 039, 049, 052 (038 header: "Apply by hand (Neon SQL editor) after 035-037"; 039 after 038).
- Data loads: `scripts/import-roster.mjs` (CSV, preview by default, `--apply` writes, cancels earlier rows), `scripts/import-leave.ts` (xlsx sheets Balances, Leaves, Holidays; preview by default, `--apply`; run once; uses `buildLoad` in `lib/leave-import.ts`), `scripts/make-leave-template.ts` (builds the template).

### 4.12 Environments and configuration

| Variable | Used by |
|---|---|
| `POSTGRES_URL_NON_POOLING`, `POSTGRES_URL` | `lib/cx/db.ts` (non-pooling preferred), apply and import scripts |
| `NEXTAUTH_SECRET`, `NEXTAUTH_URL` / `APP_URL` | next-auth, invite links |
| `CRON_SECRET` | both HRMS cron routes |
| `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_USER`, `EMAIL_APP_PASSWORD`, `EMAIL_FROM` | `lib/mailer.ts`, used for People invites only |
| `NODE_ENV` | DB pool SSL: `rejectUnauthorized: true` in production, none otherwise |

Pool settings (`lib/cx/db.ts`): `max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 15000`, `connectWithRetry` (two attempts then pool recycle), slow-query warning above 500 ms (`log.warn('db', 'slow query', ...)`). `query()` takes a pooled client per statement; `withTransaction(fn)` holds one client for `BEGIN ... COMMIT` and rolls back on any throw. A DNS fallback resolver is installed for `neon.tech` hosts.

---

## 5. API surface

Conventions: JSON in and out; errors are `{ "error": "<plain text>" }` with the status codes in 4.5; ids in bodies and URLs go through `asId`; free text through `cleanText`; dates through `isIsoDate`. Route detail lives in `../api/`.

| Group | Endpoints | Feature TRD |
|---|---|---|
| Roster | `/api/roster`, `/statement`, `/extra-marks`, `/channels`, `/reporting-lines`, `/assignments`, `/assignments/[id]`, `/assignments/preview` | TRD-01 |
| Requests | `/api/leave/me`, `/requests`, `/requests/[id]`, `/preview`, `/calendar`, `/statement` | TRD-02 |
| Approvals and behalf | `/api/leave/approvals`, `/approvals/[id]`, `/apply-on-behalf`, `/apply-on-behalf/preview`, `/apply-on-behalf/calendar` | TRD-03 |
| Notifications and audit | `/api/notifications`, `/api/notifications/[id]`, `/api/leave/audit-log` | TRD-04 |
| Team views | `/api/leave/team`, `/team/[userId]`, `/team-calendar` | PRD-06 (TRD [TBD]) |
| Admin | `/api/leave/controls`, `/controls/holidays`, `/adjustments`, `/credit-status`, `/credit-status/retry`, `/permissions`, `/payroll`, `/people`, `/people/[id]` | TRDs [TBD] |
| Cron | `/api/cron/leave-sweep`, `/api/cron/leave-credits?step=` | this document |

---

## 6. Security and permissions

### 6.1 Summary of controls

- **Authentication:** next-auth JWT; every API route calls `requireSkillCheck` (401 with no session, 403 missing skill).
- **Authorisation:** skills, then live DB role and status, then Permissions, then row checks (section 4.1). The database role wins over the JWT role inside `leaveActor` and `rosterActor`.
- **Scope:** CX only (`platform_domain <> 'pcg'`) in actor resolution, `canEditTarget`, `behalfTarget`, `adminIds`, roster and audit people lists.
- **Input:** all SQL is parameterised; ids, dates and text go through the helpers; reasons are capped at 500 characters (`REASON_MAX`, `reasonTooLong`, `cleanReason`); the audit `leaveId` filter is regex-limited; free-text `ILIKE` uses a bound parameter.
- **Self-service limits:** nobody applies on their own behalf through the behalf screen, edits their own TL, adjusts their own balance, or decides their own request (`actionsFor`).
- **Cron:** shared secret, fail closed.
- **Transport and headers:** `next.config.ts` sets CSP headers; fonts are self-hosted for that reason.
- **Database TLS:** `rejectUnauthorized: true` in production in the app pool; the one-off scripts use `rejectUnauthorized: false`.

### 6.2 Session staleness

The JWT keeps `role` for up to 8 hours. After a promotion or demotion the person's API calls use the new DB role (`leaveActor`), but their session skills and the layout and menu still follow the old role until they log in again. A person whose login is stopped (`status` not `active`) is refused by every API (the `status = 'active'` check) but can keep rendering already-loaded pages until the JWT expires.

### 6.3 Hardcoded identity bypass

`requireSkillCheck` (`lib/api-guard.ts`) contains:

```ts
const isDhanush = email === 'dhanush@wintwealth.com' || name === 'Dhanush';
const skills = isDhanush ? Array.from(new Set([...baseSkills, 'roster:view:access', 'leave:use:access'])) : baseSkills;
```

Any session whose display name is exactly `Dhanush` (not only that email) gains the roster view and leave use skills in every API that uses this guard. It does not widen the role, so `leaveActor` still applies the DB role and Permissions. It is flagged as a defect in section 12.

### 6.4 hasNavSkill versus hasSkill

`hasNavSkill` (pages) lets an admin through for any skill. `hasSkill` (APIs) lets an admin through only if the skills list is empty or contains `settings:manage:access`. For the normal admin persona both agree; an admin persona edited to drop `settings:manage:access` and the leave skills would see the pages but have its API calls refused [verify].

---

## 7. Concurrency, consistency and idempotency

| Concern | Mechanism |
|---|---|
| Two decisions, or a decision and a sweep, on one request or one balance | `727001`, then `lockApplicant`, then the request row `FOR UPDATE`; status is re-checked after the lock (`decideRequest` returns 409 "This request changed, please refresh."). |
| Requests decided in the order they were made | `sweepDue` selects `ORDER BY applied_at, leave_id LIMIT 20` and handles each in its own transaction under `727001`; `offCounts(... before)` excludes requests made later when a request is decided. |
| One person's concurrent edits (apply, edit, cancel, roster change) | `users` row `FOR UPDATE`. |
| Roster change racing a leave change | Roster mutations recompute the plan inside the transaction after taking the `users` row and compare its SHA-256 fingerprint to the one the person previewed; mismatch is 409 "Leave changed since you previewed, review again." (TRD-01). |
| Two people editing the same roster change | `expectedUpdatedAt` compared to `roster_assignments.updated_at`. |
| Two admins editing Controls or Permissions | `727002` / `727004` plus `base` (Controls) and `from` (Permissions) old-value checks; 409 "This changed, please refresh." |
| Double credit, double cash-out | Unique partial index `uq_leave_ledger_credit (user_id, credit_key)`; `INSERT ... ON CONFLICT DO NOTHING RETURNING`; adjustments use `entry:<requestId>` keys; every cron step is re-runnable. |
| Double extra-day mark | Unique partial index `uq_roster_extra_active`; 23505 becomes 409. |
| Double roster change on one date | `uq_roster_assign_active_day`; 23505 becomes 409. |
| Sweep from many places at once | Safe: each due request is re-read under lock and skipped unless still `In process` and due. |
| Reads for previews | Preview calls (`/preview`, `/apply-on-behalf/preview`, calendar) take no lock. The authority is the decision-time recompute under `727001`, so a preview can differ from the final outcome. |

---

## 8. Failure modes and recovery

| Failure | Behaviour | Recovery |
|---|---|---|
| Migration missing (42P01) | 503 with a "run migration" message; readiness probes return empty or "not ready" | Apply the migration by hand (section 4.11). |
| Missing **column** (42703), for example 049 or 052 not applied | No special handling: generic 500. `requestsReady` checks only 038 and 039 tables, yet `REQ_COLS` selects `applied_by_user_id` (049) and `computeRequest` reads `users.last_day_team` (052). | Apply 049 and 052. |
| Leave rules missing in `leave_settings` | `parseRules` returns `missing`; apply is closed with 409 "Leave rules aren’t set up yet (...)". | Set the numbers in Controls. |
| Cron secret unset | Both cron routes answer 401 forever | Set `CRON_SECRET` on Vercel. |
| Sweep throws on one request | The error propagates out of `sweepDue`, the route and the loads that call it fail until fixed; the stuck request is first by `applied_at` and is retried first each minute [verify starvation]. | Fix the data; cancelled or decided requests leave the queue. |
| `applyDue` or `freezeDue` throws in the `credit` step | Single `try/catch`: `runDaily` credits do not run that day and the route answers 500 | Run again from Credit status; the check at 09:00 fills gaps. |
| Credit gap | `creditCheck` reruns the missing parts and alerts admins | Retry on Credit status. |
| Pool exhaustion or Neon cold start | `connectWithRetry`; 15 second connect timeout | Retry the request. |
| A transaction throws | Whole transaction rolls back; ledger, lines, events and notifications together | None needed. |

---

## 9. Observability

- **Audit rows:** `leave_events` per request; `hrms_audit` for the rest; `credit_runs` for every credit, conversion and check run (TRD-04 lists the codes).
- **Logs:** `lib/log.ts` writes one JSON line per call (`{ts, level, route, msg, ...ctx}`) to stdout and stderr, searchable in Vercel Logs. `lib/cx/db.ts` warns on queries over 500 ms. Route wrappers log `console.error('[roster]', message)` and the credits cron logs `[leave-credits] <step>`.
- **Cron responses:** `leave-sweep` returns `{ ok, decided, cancelled, taken }`; `leave-credits` returns `{ ok, step, people?, payroll?, ...runDaily }` or a 500 body naming the step.
- **Screens:** Credit status (runs and gaps), Audit log, Permissions change log, Controls change log.
- No metrics or alerting beyond the in-app credit alert [verify].

---

## 10. Testing

### 10.1 Unit tests in the repository

All eight files are pure (no database, no HTTP) and are in the `test` script in `package.json` (`npx tsx --test ...`).

| File | Tests | Covers |
|---|---|---|
| `scripts/roster.test.ts` | 33 | Rotation maths and anchors, fixed types, IST day boundary, validators (`validateNewChange`, `validateExtraDay`, `validateReportingLine`), `canEditTarget`, calendar helpers and limits, filters, `asId`, `cleanText`, reason cap, `isIsoDate`, `isMissingTable`, CX-only, and that the roster skill defaults agree across `components/RoleShell.tsx`, `middleware.ts`, `lib/skills.ts`, `lib/nav.ts` and migrations 035 and 037. |
| `scripts/leave.test.ts` | 12 | Quarter-day weights and halves, `reconcileLeave` (give back, deduct, LOP at the limit, give-backs first, A to B to A nets to zero, half days), `limitWarnings`, `cellKind` precedence, go-live load (`buildLoad`). |
| `scripts/leave-rules.test.ts` | 14 | `parseRules`, `chargedDays`, `splitLeaveLop`, `stretchDays`, notice bands, `decide` order and levels, `actionsFor`, `endOfDayIST`, skill and migration 039 agreement, routing, apply on behalf. |
| `scripts/leave-permissions.test.ts` | 9 | The 21 rules and defaults, titles, `checkChange`, menu with and without Permissions, engine reading the switches. |
| `scripts/hrms.test.ts` | 11 | `hrmsMenu` per role, `activeKey`, `isHrmsPath`, payroll window, wording helpers. |
| `scripts/leave-credits.test.ts` | 7 | Monthly and holiday amounts, payroll lock, conversion planning. |
| `scripts/leave-people.test.ts` | 5 | Last-day validation, part-month credit. |
| `scripts/leave-payroll.test.ts` | 8 | Payroll rows, diffs and reversals. |

### 10.2 What is not in the repository

There is **no API test and no browser test in this repository**. An API regression suite and a browser regression suite exist but are kept **outside the repo** (they run against a deployed environment). They are the only automated coverage of: SQL queries, transactions and lock behaviour, route authorisation, the cron routes, and the screens. Anything in this set described as database behaviour (locks, constraints, trigger) is therefore covered only by that external suite or by manual checks. [verify the exact location and run instructions of the external suites]

---

## 11. Migration and rollout

- Roll out in migration order (section 4.11). Pages are gated by skills, so the leave pages stay dark for agents and QA until `leave:use:access` is granted to their persona in Settings > Skills; admins and TLs (approve) see them as soon as 039 grants run.
- Migration 036 is destructive the **first** time it runs (cancels every active roster assignment with reason "Replaced by the rotating roster"); the guard is the absence of `roster_patterns.rotates`. Load the real roster with `scripts/import-roster.mjs` afterwards.
- Go-live data load: `scripts/import-leave.ts` once, after Controls are set, in preview mode first.
- Rollback: migrations are additive; there is no down script. Turning a feature off is done with skills (Settings > Skills) or Permissions, not by dropping tables.
- Deploy order for a release that needs a migration: apply the migration, then deploy. A deploy before the migration yields 503 (missing table) or 500 (missing column).

---

## 12. Known limitations and open items

Performance:

- `approvalsList` is N+1 (about 25 queries per waiting request) and is called every 60 seconds per approver by `HrmsShell` only to count items; the bell also polls every 60 seconds and each of those polls runs `sweepDue`.
- `loadPerms()` runs two queries on almost every request.
- `auditFeed` runs the `UNION ALL` of `leave_events` and `hrms_audit` three times per call (rows, `COUNT`, distinct codes); there is no index on `hrms_audit.ts`, and the `leaveId` filter is an unindexed `ILIKE`.
- `GET /api/roster` aggregates the whole ledger (`GROUP BY user_id`) on every call.

Defects and inconsistencies (not fixed here):

1. `requestsReady` and `MISSING` mention only 038 and 039 while the code needs 049 and 052; missing columns give a generic 500.
2. Migration numbers collide with PCG migrations; the apply scripts with those numbers are not the HRMS ones; HRMS 037, 038, 039 have no apply script.
3. Hardcoded `Dhanush` bypass in `requireSkillCheck` (name match alone).
4. Role is frozen in the JWT; skills follow it; the API uses the DB role.
5. `CURRENT_DATE` (UTC) versus IST today in several places (TL lookup, approvals filter, credit alert once-a-day).
6. Duplicated helpers: `HELD`/`HELD_STATUSES` in five files, `adminIds` in three, payroll-month arithmetic in `payrollWindow`, `monthRange` and `payrollRange`.
7. Non-atomic audit writes next to some actions (`payroll_pulled` after the pull row, `credit_retry`).
8. UI copy on the Notifications page says messages also come on Slack from the HRMS bot; there is no such code in the HRMS notify path.
9. `reminder_days` and the `reminder` audit label exist but no job sends reminders or escalates stale requests; `threshold_3` is stored and shown but not read by the engine.
10. No retention or purge for `notifications`, `leave_events` or `hrms_audit`.
11. No lock or statement timeouts [verify].
12. The generic 500 message of `withLeaveErrors` says "loading the roster".

Open items: owner of this document [TBD]; API doc file names [TBD]; location of the external API and browser suites [verify]; Vercel plan for per-minute crons [verify]; database time zone [verify].
