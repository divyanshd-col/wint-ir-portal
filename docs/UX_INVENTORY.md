# IR Portal: what we show today, and what data we have

This is an inventory, not a recommendation. It is meant as input for the questions Apoorv raised:

1. What problem are we trying to solve?
2. What should be shown?
3. Why should it be shown?
4. What can someone do with that information?
5. What is the most meaningful thing to show first, and how should it be seen?

Nothing in here answers those questions. It lists every page, every number and field on it, where the number comes from, what a person can do on the page, and the data we store but do not show anywhere. The last section maps each question to the parts of this doc that feed it.

Taken from the code on branch `chore/remove-unused-legacy-screens`, 14 Nov 2026.

---

## Contents

1. [Who sees which page](#1-who-sees-which-page)
2. [Terms used across pages](#2-terms-used-across-pages)
3. [TL pages](#3-tl-pages)
4. [IR Agent pages](#4-ir-agent-pages)
5. [The expanded detail panels (chat, call, email)](#5-the-expanded-detail-panels)
6. [QA, Admin and shared pages (for context)](#6-qa-admin-and-shared-pages-for-context)
7. [Where each metric appears](#7-where-each-metric-appears)
8. [Data we have but do not show](#8-data-we-have-but-do-not-show)
9. [Differences between pages that show the same thing](#9-differences-between-pages-that-show-the-same-thing)
10. [Which sections feed which question](#10-which-sections-feed-which-question)

---

## 1. Who sees which page

Source: `NAV_ALL` in `components/quality/QualityShell.tsx`. Admin sees everything.

| Sidebar item | Route | IR | TL | QA | Admin |
|---|---|:-:|:-:|:-:|:-:|
| Analytics | `/quality` | ✓ | ✓ | ✓ | ✓ |
| IR Performance | `/tl/ir-performance` | | | | ✓ |
| SLA / TAT Analytics | `/tl/sla-analytics` | | | | ✓ |
| **QA** · Chat Evaluation | `/quality/chat-evaluation` | | | ✓ | ✓ |
| **QA** · Call Evaluation | `/quality/call-evaluation` | | | ✓ | ✓ |
| **QA** · Email Evaluation | `/quality/email-evaluation` | | | ✓ | ✓ |
| **TL** · Team Analytics | `/tl` | | ✓ | | ✓ |
| **TL** · Member Analytics | `/tl/member-analytics` | | ✓ | | ✓ |
| **TL** · Quality Chats | `/tl/quality-chats` | | ✓ | | ✓ |
| **TL** · Quality Calls | `/tl/quality-calls` | | ✓ | | ✓ |
| **TL** · Quality Emails | `/tl/quality-emails` | | ✓ | | ✓ |
| **TL** · IR Reports | `/tl/reports` | | ✓ | | ✓ |
| **IR Agent** · My Analytics | `/tl/member-analytics` | ✓ | | | |
| **IR Agent** · My Quality Chats | `/agent/quality-chats` | ✓ | | | |
| **IR Agent** · My Quality Calls | `/agent/quality-calls` | ✓ | | | |
| **IR Agent** · My Quality Emails | `/agent/quality-emails` | ✓ | | | |
| **IR Agent** · My Reports | `/agent/reports` | ✓ | | | |

Pairs that are the same screen with a different scope:

| TL page | IR page | Same component? |
|---|---|---|
| Member Analytics | My Analytics | Yes, `MemberAnalyticsDashboard`. Title switches when the user can see only one agent. |
| IR Reports | My Reports | Yes, `AgentReportsClient`. TL is read-only, IR can comment. |
| Quality Chats | My Quality Chats | No. Separate components, similar layout, different filters and columns. |
| Quality Calls | My Quality Calls | No. Separate components, similar layout. |
| Quality Emails | My Quality Emails | No. Separate components, different summary cards. |
| Team Analytics | (none) | IRs have no team view. |

Each sidebar item is also gated by a "skill" (e.g. `tl:team_analytics:access`) so a persona can be granted or denied a page without a role change.

---

## 2. Terms used across pages

These definitions apply wherever the term appears below.

### IQS (Internal Quality Score)
A 0 to 100 score an AI model gives each interaction, which QA can override. Each channel has its own parameters and weights. A parameter scores Yes (1), Half (0.5), No (0) or NA. NA leaves the parameter out of both the top and bottom of the weighted average. If any compliance gate is breached, the interaction scores 0 (the panel shows "Computed X · scored 0 on gate breach").

Chats with a disposition containing "junk" are left out of IQS averages on the analytics pages.

**Chat, agent (human) parameters** (`HUMAN_WEIGHTS`, `lib/scoring/prompt_v4.ts`)

| Parameter | Weight | Note |
|---|---:|---|
| Issue Resolution | 25 | |
| Accuracy | 20 | |
| Expectation Setting & Follow-Through | 20 | |
| Dissatisfaction Handling | 10 | NA unless triggered |
| Personalization | 10 | |
| Empathy | 5 | NA unless applicable |
| Call Escalation Decision | 5 | NA when no call question |
| Readability & Tone | 3 | |
| Greeting & Handover | 2 | |
| Post-Call Recap | 5 | NA when no call happened |

**Chat, bot parameters** (`BOT_WEIGHTS`): Issue Resolution 25, Accuracy 20, Correct Escalation 20, No Repetition 10, Personalization 10, Expectation Setting 8, Clarity 7. Bot IQS is scored and stored but shown only to QA (and in a "Bot Parameters" tab inside the chat panel for hybrid chats).

**Call parameters** (`CALL_IQS_WEIGHTS`, `lib/scoring/call-pipeline.ts`): Factual correctness 20, All questions addressed 15, Expectation setting & follow-up 15, Call opening 5, Call closing 5, Pre-check / no repeat asks 5, Simplifying & jargon 8, Active listening & interruptions 9, Fillers & dead air 6, Energy, warmth, pace (from audio) 12.

**Email parameters** (`lib/email/context-builder.ts`, weights editable by super admin): Issue resolution 25, Accuracy 25, Expectation setting 15, Personalisation 10, Empathy 10, Sentences (simple to understand) 10, Opening and closing message 5.

### Compliance gates
Three pass/breach/NA checks on chats and calls: **G1 Advice** (no investment or tax advice), **G2 Fabrication** (no made-up facts), **G3 Identity** (identity verified first). A breach carries a written reason. Emails have a separate `compliance_passed` flag plus a list of `compliance_issues`.

### CSAT
The customer's rating on a chat: Good (5), Could be better (3), Bad (1). **CSAT %** = Good ÷ all rated × 100. Calls have no CSAT of their own; call CSAT on analytics pages is the CSAT of the chat the call is linked to. Emails have no CSAT.

### Volume
- Chats: conversations closed in the period that are assigned to the agent.
- Calls: call recordings in the period (by `called_at`) attributed to the agent.
- Emails: evaluated outbound replies.

### Parameter score on analytics pages
"Pass rate" for a parameter = (Yes + 0.5 × Half) ÷ (all non-NA) × 100.

### Disposition
The topic or category of the interaction. Chats: `conversations.tags->disposition` (and sub-disposition). Calls: `call_disposition` / `call_sub_disposition`. Emails: `intent_l1`. The UI calls this "Disposition", "Category", "Topic" or "Intent" depending on the page.

### Dispute lifecycle
An IR (or TL) challenges specific parameters on one interaction with a note. Statuses shown in the UI:

| Status label | Meaning |
|---|---|
| Pending TL review | IR raised it, TL has not acted |
| Dispute raised by IR / by TL | Who raised it |
| Forwarded to QA | TL sent it on to QA |
| Reviewed by TL | TL resolved it |
| Resolved by QA / Updated by QA | QA closed it, without / with a score change |
| Reviewed | Closed, no score change |
| Rejected by QA | Email only |
| Cancelled | Withdrawn |

When a score changes, tables show the old score struck through → new score. Each dispute has a comment thread (`iqs_flag_comments`).

---

## 3. TL pages

### 3.1 Team Analytics (`/tl`)
Component: `components/tl/TLTeamAnalyticsDashboard.tsx` · API: `/api/cx/tl/team-analytics`

**Controls**
- Viewing TL picker (only when the user can see more than one TL, e.g. admin), searchable
- Channel switch: Chats / Calls / Emails
- Period: 7 days / 30 days (default) / custom range

**What is shown, top to bottom**

| Block | Data | Detail |
|---|---|---|
| Stat card | CSAT % | Team value (large) next to CX department value (small) |
| Stat card | IQS | Team vs CX |
| Stat card | Chats / Calls Handled | Team volume vs CX volume |
| "IQS by Parameter: Your Team" | One row per parameter: label, weight %, bar of team pass rate, dashed marker for dept average, team % | Header says "N quality parameters · weighted" |
| "Team Member Performance", Summary tab | Per agent: initials, name, CSAT %, IQS, Chats volume, Calls volume, Emails volume | Header shows "N active members". Active channel column is highlighted. |
| "Team Member Performance", Parameter Breakdown tab | Agent × parameter grid of pass rates, own channel switch | Scrolls sideways |
| Footnote | "CSAT % = good ratings / all rated · IQS = avg internal quality score · Parameter scores = pass rate" | |

**Emails on this page:** every email value shows "—" and the panels say "Email data is coming soon." The Emails volume column in the agent table is always "—".

**Actions:** none beyond filtering. Agent names are not links.

---

### 3.2 Member Analytics (`/tl/member-analytics`)
Component: `components/tl/MemberAnalyticsDashboard.tsx` · API: `/api/cx/tl/member-analytics` (+ `/ai`)

Same page IRs see as "My Analytics" (section 4.1). For a TL it has an agent picker.

**Controls**
- Viewing: agent picker (searchable), also settable via `?agent=` in the URL
- Period: 7 days (default) / 30 days / custom range
- `?channel=calls` preselects calls in the week-on-week and AI sections

**What is shown**

| Block | Data | Detail |
|---|---|---|
| Three channel cards: Chats, Calls, Emails | Each: CSAT, IQS, Volume for the agent; under it "CX average": CSAT, IQS, Volume per agent | Emails card has IQS and volume; CSAT is "—" |
| "Performance by Category", "Top categories by volume" | Per disposition: Chats IQS, Calls IQS, Emails IQS, Chat Resolution (time, e.g. "4m 30s"). Rows expand to sub-dispositions. | Emails column is always "—". Volume is used to sort but not shown. |
| "Week-on-Week Performance", tab "CSAT + IQS + Volume" | Rows CSAT %, IQS, Volume × last 5 ISO weeks (always the trailing 5 weeks, ignores the period picker) | Chats / Calls switch |
| "Week-on-Week Performance", tab "IQS by Parameter" | Each parameter's pass rate × last 5 weeks | 10 chat params or 11 call params |
| "AI Analysis" | On request ("Generate Analysis"): a summary paragraph, then items tagged Strength / Watch / Tip | Chats / Calls tabs, Emails tab disabled ("Coming soon"). Generated by Gemini from the numbers above; not stored. |

**Actions:** pick agent, pick period, generate AI analysis. No links into the underlying chats.

---

### 3.3 Quality Chats (`/tl/quality-chats`)
Component: `components/tl/QualityChatsPage.tsx` · APIs: `/api/cx/tl/chats`, `/api/cx/tl/disputes`

Three tabs, each with a count badge: **Evaluated Chats**, **Disputes Raised**, **Reviewed Disputes**. `?tab=` and `?chatId=` deep-link into a tab or an open row.

#### Tab: Evaluated Chats
**Filters:** Chat ID search, Agent, IQS min/max, CSAT (multi: Good / Could be better / Bad), date range, dispute status (Pending TL review / Reviewed Disputes / No Dispute), Reset. Rows per page 20/50/100. "Showing X of Y".

| Column | Data |
|---|---|
| Chat ID | Opens the ticket in Robylon. Under it, a "Pending TL Review" or "Reviewed" tag if disputed. |
| Agent | Agent name |
| IQS | Chat IQS, or "NIL" |
| Call IQS | IQS of the linked call; else "Transcribed" / "Pending" (transcript state) / "—" |
| CSAT | Pill: Good / Could be better / Bad |
| Action | View ▾ opens the chat panel (section 5.1) |

Sortable by Agent, IQS, Call IQS, CSAT.

**Actions:** open a chat, raise a dispute to QA from the panel (pick parameters + reason).

#### Tab: Disputes Raised (pending)
**Filters:** Chat ID, Agent, status (Pending TL review / Dispute raised by IR / Dispute raised by TL), date range.

| Column | Data |
|---|---|
| Chat ID | |
| Agent | |
| Disposition | |
| IQS | Original → new if changed |
| Call IQS | |
| CSAT | |
| Raised | Date and time |
| Status | Status label + review note snippet |
| Action | Review ▼ |

**Expanded row:** the dispute thread (IR note, replies, reviewer and timestamps), a "Disputed Params" box with the target (agent or bot) and each challenged parameter, and an Action box. If the TL owns the dispute, they rescore in the panel and resolve it; the help text says chats at or below the review threshold still go to QA. Otherwise there are **Resolve** and **Forward to QA** buttons, with a disposition picker when the chat's disposition is not one of the defined topics. The chat panel opens below in "resolve" mode.

#### Tab: Reviewed Disputes
Same columns, "Outcome" instead of "Status". Outcome filter: Reviewed by TL / Resolved by QA / Updated by QA / Forwarded to QA / Cancelled.

---

### 3.4 Quality Calls (`/tl/quality-calls`)
Component: `components/tl/TLQualityCallsPage.tsx` · APIs: `/api/call-quality/scores`, `/api/cx/tl/disputes?type=calls`

Tabs: **Evaluated Calls**, **Disputes Raised**, **Reviewed Disputes**, all with counts.

#### Tab: Evaluated Calls
**Filters:** Agent ("All Team Agents"), IQS min/max, date range, dispute status (All Calls / Pending TL review / Reviewed Disputes / No Dispute). Rows per page.

| Column | Data |
|---|---|
| Call ID | Plus Pending TL Review / Reviewed tag |
| Agent | |
| Disposition | |
| Mobile | Customer number |
| Linked Chat | Robylon link to the chat the call belongs to |
| IQS | Call IQS |
| Date | Called-at date and time |
| Action | View Details opens the call panel (section 5.2) |

#### Tabs: Disputes Raised / Reviewed Disputes
Filters: Call ID, Agent, status or outcome, date. Columns add **Raised** and **Status** / **Outcome**. Same resolve / forward actions as chats.

---

### 3.5 Quality Emails (`/tl/quality-emails`)
Component: `components/tl/TLEmailQualityPage.tsx` · API: `/api/email-evaluations`

Tabs: **Evaluated Emails**, **Disputes Raised**, **Reviewed Disputes**.

#### Tab: Evaluated Emails

**Four KPI cards**

| Card | Value | Caption |
|---|---|---|
| Team Avg Quality | Avg email IQS % | Overall team score |
| Evaluated Replies | Count | Outbound email responses |
| Compliance Breaches | Count | Policy or financial errors |
| Active Agents | Count | Handling customer emails |

**"Member-Level Quality Performance" table:** Agent Name, Replies, Avg Score, Disputes, and a Filter button that narrows the feed below to that agent.

**Replies feed.** Filters: Agent, period, dispute status.

| Column | Data |
|---|---|
| Ticket ID | Robylon link, plus Pending TL Review / Reviewed tag |
| Agent | |
| Disposition | `intent_l1` |
| IQS | QA override if set, else the AI score |
| Date | Sent date and time |
| Status | Dispute label (with QA name) |
| Action | View ▼ opens the email panel (section 5.3) |

#### Tabs: Disputes Raised / Reviewed Disputes
Columns: Ticket ID, Agent, Disposition, IQS, Raised / Updated, Action. Outcome filter: Reviewed / Reviewed by TL / Forwarded to QA / Rejected by QA. The expanded row shows challenged params, the dispute thread, and **Resolve** (with a disposition picker).

---

### 3.6 IR Reports (`/tl/reports`)
Component: `components/ir/AgentReportsClient.tsx` · API: `/api/ir/reports`

A weekly AI-written scorecard per IR. **Chat data only.** The TL sees the same view as the IR, read-only.

**Left rail, "Scorecard History":** Agent filter, Week filter, search by name or date. Each entry: agent name, week range, score badge (graded by ≥85 / ≥70 / below).

**If a week is missing:** "Scorecard not generated for X for the week of … Reason: did not handle any evaluated chats."

**Selected scorecard**

| Block | Data |
|---|---|
| Header | Week of … to …, agent name, generated at |
| Five numbers | Chats Handled · Avg IQS Score (graded) · Below 85 Score (count) · CSAT Metrics (text, e.g. "8 good / 1 bad") · Breaches (count) |
| What Went Well | AI-written paragraph |
| Coaching themes | Per theme: the pattern (flagged if a breach), Why it Matters, Actionable Behavior Change, Evidence (chat IDs, copyable) |
| Compliance flags | Each: chat ID, the flagged content, a note, IQS. Disclaimer: AI-flagged for human review, "not proven violations". |
| Chat table | Chat ID · Score · Topic / Disposition · Primary Coaching Point / Issue |
| Comments | The IR's notes per section (general, per theme, per evidence chat, CSAT). TL can read them. |

**Actions (TL):** filter and read. No commenting, no acknowledging.

---

## 4. IR Agent pages

### 4.1 My Analytics (`/tl/member-analytics`)
Same component as Member Analytics (3.2). Differences for an IR: there is no agent picker (it shows "Viewing: <own name>"), and the title reads "My Analytics". Everything else (channel cards with CX average, category table, week-on-week, AI analysis) is identical. The CX average is the only comparison point an IR sees; there is no team average and no rank.

### 4.2 My Quality Chats (`/agent/quality-chats`)
Component: `components/ir/MyQualityChatsPage.tsx` · APIs: `/api/quality/scores`, `/api/ir/disputes`, `/api/quality/flag`

Tabs: **Evaluated Chats**, **Disputes Raised**, **Reviewed Disputes**.

#### Tab: Evaluated Chats
**Filters (more than the TL version):** All Interactions / Has Calls, Chat ID, Disposition, Sub-disposition (once a disposition is picked), IQS min/max, CSAT (Good / Could be better / Bad), **"Failed: <parameter>"** (show only chats that failed a given parameter), date range.

| Column | Data |
|---|---|
| Chat ID | |
| Agent | (own name) |
| IQS | |
| Call IQS | |
| CSAT | |
| Date | |
| Status | Pending TL Review / Reviewed / blank |
| Action | Opens the IR chat panel |

**IR chat panel** (`IRScorePanel`): score ring, transcript, per-parameter Yes / Half / No / NA with the AI's reasoning, agent and bot parameter views. **Raise dispute:** pick parameters, write "Reason for dispute" (required). Disputes go to the TL first.

#### Tabs: Disputes Raised / Reviewed Disputes
The IR's own disputes with status, outcome and the thread; the panel shows the original vs the reviewed score.

### 4.3 My Quality Calls (`/agent/quality-calls`)
Component: `components/ir/MyQualityCallsPage.tsx`

Same three tabs. Evaluated columns: Call ID, Disposition, Mobile, Linked Chat, IQS, Date, Action. Disputes add Status; Reviewed adds Outcome and Reviewed. The call panel is the same as section 5.2, with "raise dispute" instead of TL actions.

### 4.4 My Quality Emails (`/agent/quality-emails`)
Component: `components/ir/MyQualityEmailsPage.tsx`

**Four KPI cards (Evaluated tab)**

| Card | Value | Caption |
|---|---|---|
| My Quality Average | Avg IQS % | Target: 85%+ |
| Evaluated Replies | Count | Batch processed |
| Compliance Rate | (evaluated − breaches) ÷ evaluated | Zero regulatory breaches |
| Active Disputes | Count | Awaiting QA arbitration |

**Filters:** search (ticket, subject, email), compliance (All / Compliant / Non-Compliant), period.
**Columns:** Ticket ID, Agent, Disposition, IQS (marked if QA overrode it), Date, Action.
**Panel:** as in section 5.3, plus compliance issues listed, "Parameter Scores (7)", and raise dispute.

### 4.5 My Reports (`/agent/reports`)
Same as IR Reports (3.6), for the IR only. Differences: an unread badge on new scorecards (`viewed_at`), search by date only, and the IR can **add comments** on the whole report, any theme, any evidence chat or CSAT, optionally marked as highlighted ("Describe what happened so you can discuss it with your TL").

---

## 5. The expanded detail panels

These open inline when a row is clicked. Most of the detail lives here.

### 5.1 Chat panel (`components/quality/EvalPanel.tsx`), used by TL and QA

Two panes side by side.

**Left: Transcript**
- Messages in time order, styled by sender: customer, agent, bot, system events (centred), Robylon AI internal notes (collapsible, masked)
- Calls linked to the chat appear inline at their time as a call card: "Call #id (language)", audio player with speed control, transcript segments, duration, interruption count, dead-air count
- **History** button: the customer's previous conversations (Date, Chat ID, Agent, Disposition, IQS, CSAT)
- Disputed parameters summary, if any
- **Raise Dispute to QA** (TL, view mode)

**Right: Scoring**
- Header: score ring (IQS), agent name, chat ID, closed date, disposition, mobile number, "Disputed by X (name)" + target, "Reviewed by Y"
- Tabs **Agent Parameters / Bot Parameters** when both exist
- **Compliance Gates:** G1, G2, G3 each Pass / Breach / NA, with a reason on breach. Overall chip "GATES PASS" / "GATE BREACHED"
- Each parameter: name + weight, Yes / Half / No / NA, the AI's (or QA's) reasoning text, the disputer's note if challenged
- Review note (read-only)
- Footer: "Agent IQS N", gate chip, and depending on role/mode: Mark for KB change (+ comment), Submit / Resolve

### 5.2 Call panel (`components/quality/CallEvalPanel.tsx`)

**Left: Transcript**
- Speaker-labelled turns (IR Executive / Investor), audio recording with speed control, "swap speakers" control (QA), per-turn speaker switch (QA)
- Link to the chat the call came from

**Right: Scoring**
- Header: IQS ring, agent, call ID, date, duration, disposition, mobile
- **SOP Communication Alert** (when triggered): severity, category, signal, direction ("Customer said this to RM" / "RM said this to customer"), turn number, timestamp, quote
- Compliance Gates (PASS / BREACHED) with reasons
- Each parameter: score + reasoning or transcript quote; "Challenged by Agent" note where disputed

### 5.3 Email panel (`EmailSplit` + cards in `lib/email/ui.ts`)

**Left: Conversation**
- **Customer Core Query** card: thread summary, subject, customer email, built from the AI's `thread_summary`
- **Customer Inbound Email Thread**, with a **History** button (the customer's earlier tickets)
- Internal working notes (amber)
- **Agent Outbound Response** (the reply being scored)

**Right: Scoring**
- Score, compliance pass/fail + issues, parameter scores (7) with reasoning
- Dispute status, challenged params, dispute note, dispute thread, resolve / raise dispute

---

## 6. QA, Admin and shared pages (for context)

Not IR or TL screens, but they hold data that IRs and TLs never see.

| Page | Who | What it shows |
|---|---|---|
| **Analytics** (`/quality`) | All roles | Date range, pending-review card, IQS ring card, "By Disposition" tree table, week-on-week trend chart by disposition |
| **Chat Evaluation** | QA | Queues: unscored chats (Chat ID, Started At, Agent, Disposition, Msgs, Status, Reason / Details), scoring queue, **Reviewed Chats** (Agent IQS, **Bot IQS**, Call Transcript, CSAT, Disposition, Reviewed By, Reviewed At), disputes. Filters All / Bot Only / Human Only / Has Calls |
| **Call Evaluation** | QA | Calls to score (Mobile, Disposition, **Duration**, Linked Chat, IQS, Status), reviewed calls (Reviewed By), disputes |
| **Email Evaluation** | QA | Email scoring queue, compliance gates, disputes |
| **IR Performance** | Admin | Department-wide IR rankings |
| **SLA / TAT Analytics** | Admin | Email SLA and turnaround: first response, breaches by time window (10:00–19:00 and 19:00–11:30 IST) |

---

## 7. Where each metric appears

✓ = shown · — = column or card exists but is always empty · blank = not on the page

| Metric | Team Analytics | Member / My Analytics | Quality Chats (TL / IR) | Quality Calls (TL / IR) | Quality Emails (TL / IR) | Reports | Detail panel |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Chat IQS | ✓ team, CX, per agent | ✓ agent, CX, per category, weekly | ✓ per chat | | | ✓ avg, per chat | ✓ |
| Call IQS | ✓ | ✓ | ✓ per chat ("Call IQS") | ✓ per call | | | ✓ |
| Email IQS | — | ✓ card only; category column "—" | | | ✓ avg, per agent, per reply | | ✓ |
| Bot IQS | | | | | | | ✓ tab (QA list only) |
| CSAT % | ✓ | ✓ | ✓ per chat pill | | | ✓ as text | ✓ in History |
| Volume | ✓ | ✓ | count badge | count badge | ✓ replies | ✓ chats handled | |
| Parameter pass rates | ✓ team vs dept, per agent | ✓ weekly | | | | | ✓ per interaction |
| Compliance gates / breaches | | | | | ✓ count / rate | ✓ count + list | ✓ |
| Disputes | | | ✓ tabs | ✓ tabs | ✓ tabs + per agent count | | ✓ thread |
| Chat resolution time | | ✓ per category | | | | | |
| Week-on-week trend | | ✓ last 5 weeks | | | | | |
| Below-85 count | | | | | | ✓ | |
| AI narrative | | ✓ on demand | | | | ✓ weekly | |
| Dept (CX) comparison | ✓ | ✓ | | | | | |
| Call duration | | | | | | | ✓ |
| SOP alert | | | | | | | ✓ calls |
| Customer history | | | | | | | ✓ |

---

## 8. Data we have but do not show

What the database or webhooks hold that no IR or TL page shows today. "Shown to" lists the only place it appears now.

### Conversations (chats), table `conversations`

| Data | Field | Shown to IR / TL today? |
|---|---|---|
| First response time | `frt_seconds` | No (admin SLA covers email only) |
| Bot-to-team handover time | `bot_to_team_seconds` | No |
| Resolution time | `resolution_seconds` | Only as "Chat Resolution" per category in Member Analytics |
| Started / closed timestamps | `started_at`, `closed_at` | Closed date in the panel only |
| Conversation type | `conversation_type` (bot / agent / hybrid) | No (QA can filter on it) |
| Channel / segment | `waba_channel` type: platform_regular / platform_hni / hni_rm; `team`: Regular / HNI | No |
| Tags | `tags` JSON (disposition, sub-disposition, other Robylon properties) | Disposition only |
| Webhook trigger | `webhook_trigger` | No |
| Raw payload | `raw_payload` | No |
| Customer | `contacts.phone`; one contact across chats, calls and emails | Mobile number + History list |

### Chat scoring, `iqs_scores` / `chat_review_comparisons`

| Data | Field | Shown? |
|---|---|---|
| Bot IQS + bot parameters | `bot_iqs_score`, `bot_parameters` | QA list; tab in panel |
| Model version | `model_version`, `bot_model_version`, `call_model_version` | No |
| QA review | `reviewed_by`, `reviewed_at`, `review_note` | "Reviewed by" in panel |
| AI score vs human score | `chat_review_comparisons.ai_score`, `human_score`, both parameter sets, action | No (no view of how often QA changes the AI score, or by how much) |
| Escalation flag | raised when the escalation decision is bad | Inside parameter only |

### Calls, `call_recordings` / `call_evaluations`

| Data | Field | Shown? |
|---|---|---|
| Duration | `duration_seconds` | Panel header; QA tables |
| Language | `language` | Call card label |
| Interruptions, dead air | `interruption_count`, `dead_air_count` | Call card inside chat panel |
| Recording status | `status` | Indirectly ("Transcribed" / "Pending") |
| Call verdict | `verdict`: FAILED_CRITICAL / excellent / meets_expectations / coaching / … | No |
| KB gaps found in call | `kb_gaps` (topics) | No |
| Breach mentions | `breach_mentions` | No |
| Borderline items | `borderline_items` | No |
| Speaker confidence | `speaker_id_confidence` (high / medium / low) | No |
| Scoring source | `source` (audio vs transcript fallback), `context_truncated` | No |
| Position in thread | `call_sequence_in_thread` | No |
| Compliance alert sent | `compliance_alerted_at` | No |
| AI vs human | `call_review_comparisons` | No |

### Disputes, `iqs_flags` / `iqs_flag_comments`

| Data | Shown? |
|---|---|
| Raised at, reviewed at (so: time to resolve) | Dates per row only; no turnaround figure |
| Raised by role, reviewer, status path (IR → TL → QA) | Per row only |
| Original vs final score | Strike-through per row; no totals |
| Comment thread | Per dispute |
| Dispute rate, overturn rate, per agent or per parameter | No (only "Disputes" count per agent on TL Quality Emails) |

### Emails, `email_conversations` / `email_reply_evaluations`

| Data | Field | Shown? |
|---|---|---|
| Ticket status | `status` (Open / Resolved / Closed), latest Robylon status | No |
| First response time | `first_response_at` | Admin SLA page only |
| Closed time | `closed_at` | No |
| Customer phone | `customer_phone` | No |
| Merged tickets | `merged_into_ticket_id` | No |
| Thread summary | `thread_summary` | Yes, Customer Core Query card |
| QA override + note | `qa_override_score`, `qa_note` | Score used; note per item |
| Review status | `review_status`, `reviewed_by/at` | Partly |
| Compliance issues | `compliance_issues[]` | IR panel |
| Ticket source | Email vs Portal (from Robylon property) | No |

### Reports, `ir_reports`

| Data | Shown? |
|---|---|
| `viewed_at` (did the IR open it) | Drives the IR's unread badge; TL cannot see it |
| IR comments, highlighted flag | TL can read them; no list of "reports with comments" |
| Status draft / published / failed, `error_note` | No |

### Other stores

| Data | Where | Shown? |
|---|---|---|
| KB draft suggestions (question, agent answer, suggested bot answer, target KB, tag) | `kb_draft_suggestions` | Not on IR / TL pages |
| "Mark for KB change" flags from scoring | iqs_scores | No list |
| Every Robylon webhook (ticket closed, classification updated, CSAT submitted, status changed) with timestamps | `robylon_webhook_payloads` | No |
| SLA breach alerts | `sla-breach` jobs → Slack | Admin and Slack only |
| Quality and compliance alert sheets | Google Sheets via Apps Script | Outside the portal |
| Legacy CX tables (`cx_teams`, `cx_agents`, `cx_qa_audits`, `cx_csat_responses`, `cx_tickets`) | Old `/cx` dashboards | Not in the current sidebar |
| Team membership (which IR belongs to which TL) | users + skills | Used for scoping; not shown as a roster |

---

## 9. Differences between pages that show the same thing

Facts only, listed so they are visible when deciding what to keep.

| Area | Difference |
|---|---|
| Default period | Team Analytics opens on 30 days; Member / My Analytics opens on 7 days. Week-on-week ignores the period picker (always the last 5 weeks). Quality pages default to all time. |
| IQS format | "82%" on analytics pages, "82" (no %) in quality tables, "NIL" for unscored chats on TL Quality Chats, "—" elsewhere. |
| Email coverage | Team Analytics: all "—" / "coming soon". Member Analytics: email card has numbers, email category column is "—", email AI tab disabled. Quality Emails: full data. Reports: no email. |
| Summary cards on quality pages | Only the email pages have KPI cards. Chat and call quality pages have none. |
| Filters, TL vs IR chats | The IR page can filter by disposition, sub-disposition and "Failed: <parameter>"; the TL page cannot. The TL page can filter by agent and multi-select CSAT. |
| Topic naming | "Disposition" in tables, "Category" in Member Analytics, "Topic / Disposition" in Reports, `intent_l1` for email. |
| Dispute status names | Chats and calls: Reviewed by TL / Resolved by QA / Updated by QA. Emails: Reviewed / Reviewed by TL / Rejected by QA. |
| Comparisons | Team Analytics: team vs CX dept. Member Analytics: agent vs CX average. No team average on the agent view, no agent rank anywhere for TL (admin-only IR Performance has rankings). |
| Navigation | Analytics pages have no links into the chats behind a number. Quality pages have no link back to analytics. |
| Call CSAT | Borrowed from the linked chat; calls with no linked chat have no CSAT. |

---

## 10. Which sections feed which question

| Apoorv's question | Inputs in this doc |
|---|---|
| 1. What problem are we trying to solve? | §1 (which roles have which views), §4 vs §3 (what an IR can see about themselves vs what a TL sees about them), §9 (where the same thing is shown differently or not at all) |
| 2. What should be shown? | §7 (everything shown today, by page), §8 (everything we could show) |
| 3. Why should it be shown? | §2 (what each number means and how it is computed), §8 "Shown?" column |
| 4. What can someone do with it? | The **Actions** line under each page in §3 and §4, §5 (actions inside panels: dispute, resolve, forward, KB flag, comment) |
| 5. What to show first, and how? | Current order top-to-bottom on each page in §3 and §4; §7 shows which numbers repeat on several pages |
