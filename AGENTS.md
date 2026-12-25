# Agent notes

## UI design rules (read before changing any screen)

These apply to every screen except the HRMS (`app/leave`, `app/roster`, `components/hrms`,
`components/roster`, anything under `.hrms`), which keeps its own kit. Reuse what is listed here
before writing anything new. Detail: `docs/UI_COMPONENT_GUIDE.md`.

**Colour**
- Use CSS variables, never a hex colour. Check light and dark. Do not add overrides to
  `app/dark-theme.css` to fix a screen; give the element a token.
- Green (`--accent`) is for primary buttons, links and focus. No violet, indigo, purple, fuchsia
  or pink. A third category colour is `--alt-bg` / `--alt-fg` / `--alt-bd`; charts use
  `--chart-1` to `--chart-8`.
- IQS bands are 85 and up Good, 70 and up Average, below that At Risk. Take them from
  `iqsTheme()` in `lib/quality.ts`.

**Type and cards**
- Label, number and note: use `<StatCard>` (`components/shell/StatCard.tsx`). A card with a
  richer body uses `.stat-card`, `.stat-label`, `.stat-value` (`.stat-value-md` for several
  numbers in one card, `.stat-value-sm` for comparisons) and `.stat-sub`. Card and section
  titles use `.card-title`. Do not set font, size, weight or colour yourself, except a status
  colour on a number.
- Everything is Inter (`--qa-mono` for IDs and table figures). No serif. Labels and table headers are
  sentence case, not uppercase.
  Nothing smaller than 11px.
- Rows of cards must wrap: `repeat(auto-fit, minmax(240px, 1fr))`, not `repeat(3, 1fr)`.

**Controls**
- Date filter: `PeriodFilter` (`components/quality/PeriodFilter.tsx`). Other ranges go in
  `presets`; narrow panels use `compact`; PCG uses `PcgPeriodFilter`. Do not build another.
- Buttons: `.ui-btn`, plus `.ui-btn-primary`, `.ui-btn-danger` or `.ui-btn-sm`. They are pills.
- Tabs are pills: `tabStyle` from `components/quality/FilterMenu.tsx`, or `.page-head-tabs` in a title bar.
  The selected tab, chip or period is grey (`--qa-fill-med`), never black or green.
- Inputs and selects are styled in `app/globals.css`; do not restyle them. Filter bars use
  `.qfilters` with `UISelect`.
- A field inside a bordered box takes `border-0`, and the box shows focus (`focus-within:`).
- Dialogs: `Modal` (`components/shell/Modal.tsx`); by hand, `bg-black/45` backdrop and `rounded-2xl` panel.
- Settings screens: build from `components/settings/kit.tsx`, and list the section in `lib/settings-sections.ts`.

**Navigation**
- One sidebar per workspace: `components/tl/TLNav.tsx` (CX) and `components/admin/PcgNav.tsx`
  (PCG), both on `components/shell/SidebarShell.tsx`. Add a row there; no per-page header or
  second sidebar. The ⌘K menu (`components/shell/CommandMenu.tsx`) lists the rows the sidebar drew, so it
  needs no entry of its own. It also searches chats, calls, emails and disputes (`lib/quality-search.ts`), only through the
  list APIs the role already uses. A list opens the chosen row from its `open` prop (`useOpenTarget` in `components/ir/ViewHeader.tsx`).
- The page is one rounded panel (`--page-bg`) inside a grey frame (`--sb-bg`), drawn in `app/topbar.css`.
  Do not put a second page-sized card inside it. Anything sticky starts at `top: var(--frame-gap)`.

**Evaluation views (chat, call, email)**
- `.eval-wrap` with two `.eval-pane`s: conversation on the **left**, score and parameters on the
  **right**, for every role.
- The e-mail list is one component for IR agents and team leads: `EmailQueue` / `EmailDetail` in
  `components/quality/EmailQueue.tsx`. Change the table or the opened row there. The role's page passes in only its
  data, filters and actions; do not copy the table back into it.
- Chats work the same way: the table is `ChatQueue` (`components/quality/ChatQueue.tsx`), and the opened rows
  (`IRScorePanel` for agents, `EvalPanel` for team leads and QA) are both built from `components/quality/ChatPanelParts.tsx`.
  Dispute status and outcome come from `components/quality/DisputeStatus.tsx`.
- Calls too: the table is `CallQueue` (`components/quality/CallQueue.tsx`) and the opened row is `CallEvalPanel` for every role.
- The opened row is `<tr className="eval-panel-row" ref={holdPage}><td className="eval-panel-cell">`, and e-mail uses
  `EmailSplit` inside it for every role. Its margins and frame are in `app/globals.css`; do not set them inline.
- A dispute's comments, disputed parameters and action buttons sit in a **Dispute** tab in the right pane:
  `thread` on `EvalPanel` / `IRScorePanel`, `DisputePane` for calls and e-mail. Never above the panes.
- Chat transcripts use `TranscriptStream` (`components/quality/TranscriptBubbles.tsx`): investor on
  the left (`--tx-cust-bg` / `--tx-cust-fg`), our side on the right. The agent's bubble is solid
  (`--tx-agent-bg` / `--tx-agent-fg`), the bot's is outlined. Speaker and time sit above the first
  message of a run. Machine notes are folded or hidden by `buildStream` in `transcript-events.ts`.
- Call transcripts are not bubbles: `CallPlayback` writes them as a script (time, speaker, text), with the player
  across both panes and our side's name in the agent colour.
- A table row that opens an evaluation takes `ref={holdPage}` (`components/quality/holdPage.ts`): while it is
  open the page stays still and only the panes scroll. A second scroll outside the transcript lets the page go.
- Private notes are collapsed (`.eval-note`) and go through `maskText` / `renderMasked`
  (`components/quality/mask.tsx`). Never show a raw key or token.

**Before you commit:** `npx tsc --noEmit`, `npm test` (`scripts/ui-tokens.test.ts` checks some
of these rules), `npm run build`, and look at the screen in light, dark and a narrow window.

## Shared sidebar: Roster and Leave

Roster and Leave approvals are under construction, so they are left out of the shared
sidebar (`components/tl/TLNav.tsx`) for team leads and IR agents for now. Admins already
have both. When they are finished, add them there, between
Disputes and Notifications, each shown only with its permission (`roster:view:access`,
`leave:approve:access`).

## MCP is not for IR agents

IR agents (role `agent`) must not see or open the MCP connector, whatever skills they are
granted. Only the roles in `MCP_ALLOWED_ROLES` (`lib/mcp/tokens.ts`) may connect.
