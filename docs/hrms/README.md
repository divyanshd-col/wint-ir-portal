# HRMS documentation (leave and roster)

Everything about the leave and roster part of the Wint IR Portal: what it is for, how it is built, how to call it, and how to use it. Written from the code as shipped on 18 Dec 2026. Values that HR sets in Controls (notice, thresholds, limits, yearly count) are never quoted as production values. Numbers marked "example" explain a rule only.

## Start here

| If you are | Read |
| --- | --- |
| An agent, TL or QA who will use the portal | [How to use leave and roster in the portal](https://claude.ai/artifact/PvHaQV7qAFUY4Dv8ji758b) |
| HR, the Sr TL or the Manager who sets the rules | [HRMS rules configuration reference](https://claude.ai/artifact/D2EryxYhpBQpzwtqxXGC7s) (a readable version of [RULES.md](./RULES.md), which also has the code names) |
| Product | The PRDs below, starting with [PRD-00](./prd/PRD-00-hrms-overview.md) |
| An engineer | [TRD-00 platform](./trd/TRD-00-platform.md), then the TRD for the area, then the [API reference](./api/README.md) |

## Product requirements (PRDs)

House template: Problem, Objective, Success Metrics, Design, Tech Requirements, Analytics, Other Documents, Test Cases. Targets in the metrics tables are proposed and need confirming.

| # | Document | Area |
| --- | --- | --- |
| 00 | [HRMS overview](./prd/PRD-00-hrms-overview.md) | The whole feature, roles, screens, rollout |
| 01 | [Roster](./prd/PRD-01-roster.md) | Rotation, week-offs, scheduled changes, extra days |
| 02 | [Leave requests](./prd/PRD-02-leave-requests.md) | Home, apply, My requests, Statement |
| 03 | [Approvals and routing](./prd/PRD-03-approvals-routing.md) | Who decides, thresholds, forwarding |
| 04 | [Apply on behalf](./prd/PRD-04-apply-on-behalf.md) | TL and admin flows |
| 05 | [Notifications](./prd/PRD-05-notifications.md) | Bell, page, who is told what |
| 06 | [Team views](./prd/PRD-06-team-views.md) | Team calendar, Team and people |
| 07 | [Leave credits](./prd/PRD-07-leave-credits.md) | Monthly, joiner and holiday credits, Credit status |
| 08 | [Controls](./prd/PRD-08-controls.md) | Settings, holidays, routing, daily limits |
| 09 | [Adjustments and cash-outs](./prd/PRD-09-adjustments-cashouts.md) | Adjustment, Cash-out, Paid in FnF |
| 10 | [Audit log](./prd/PRD-10-audit-log.md) | What is logged and how it is read |
| 11 | [People management](./prd/PRD-11-people-management.md) | Add, role, TL, last days, login |
| 12 | [Payroll report](./prd/PRD-12-payroll-report.md) | Payroll months, locks, the .xlsx |
| 13 | [Permissions](./prd/PRD-13-permissions.md) | The 21 rules by role |

## Technical requirements (TRDs)

Each TRD covers components, data model, algorithms, API surface, security, concurrency, failure modes, observability, testing, rollout and known limits.

| # | Document |
| --- | --- |
| 00 | [Platform and cross-cutting design](./trd/TRD-00-platform.md) |
| 01 | [Roster](./trd/TRD-01-roster.md) |
| 02 | [Leave requests and the rules engine](./trd/TRD-02-leave-requests.md) |
| 03 | [Approvals, routing and apply on behalf](./trd/TRD-03-approvals-behalf.md) |
| 04 | [Notifications and audit log](./trd/TRD-04-notifications-audit.md) |
| 05 | [Credits and the daily job](./trd/TRD-05-credits.md) |
| 06 | [Controls](./trd/TRD-06-controls.md) |
| 07 | [Payroll and adjustments](./trd/TRD-07-payroll-adjustments.md) |
| 08 | [People management](./trd/TRD-08-people.md) |
| 09 | [Permissions](./trd/TRD-09-permissions.md) |
| 10 | [Team views](./trd/TRD-10-team-views.md) |

## API reference

| File | Covers |
| --- | --- |
| [README](./api/README.md) | Conventions: auth, access layers, errors, status codes, dates, and an index of every endpoint |
| [leave-requests](./api/leave-requests.md) | Me, requests, preview, calendar, statement |
| [leave-approvals](./api/leave-approvals.md) | Approvals, apply on behalf |
| [notifications](./api/notifications.md) | Bell and Notifications page |
| [leave-admin](./api/leave-admin.md) | Team, controls, holidays, adjustments, payroll, people, permissions, credit status, audit log, cron |
| [roster](./api/roster.md) | Roster grid, assignments, extra marks, channels, reporting lines |

## Rules configuration

[RULES.md](./RULES.md) is the full reference: roles, every setting with its range and message, credits, request checks in order, routing decision table, daily limits, holidays, payroll months, people, roster, the 21 permission rules, where to change what, what is logged, scheduled jobs, worked examples, and the open points found in the code.

## How these were written

The documents describe the code, not the live database. Nothing here says what is stored in production. Items marked `[verify]` could not be confirmed from the code alone. Open questions are listed at the end of each PRD, and the rules reference lists inconsistencies found in the code in section 14.
