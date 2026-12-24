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
  titles use `.card-title`. These give the serif numbers and titles and the mono labels: do not
  set font, size, weight or colour yourself, except a status colour on a number.
- Everything else is Inter (`--qa-mono` for IDs and table figures). Page headings stay Inter.
  Nothing smaller than 11px.
- Rows of cards must wrap: `repeat(auto-fit, minmax(240px, 1fr))`, not `repeat(3, 1fr)`.

**Controls**
- Date filter: `PeriodFilter` (`components/quality/PeriodFilter.tsx`). Other ranges go in
  `presets`; narrow panels use `compact`; PCG uses `PcgPeriodFilter`. Do not build another.
- Buttons: `.ui-btn`, plus `.ui-btn-primary`, `.ui-btn-danger` or `.ui-btn-sm`.
- Inputs and selects are styled in `app/globals.css`; do not restyle them. Filter bars use
  `.qfilters` with `UISelect`.
- A field inside a bordered box takes `border-0`, and the box shows focus (`focus-within:`).
- Dialogs: `Modal` (`components/shell/Modal.tsx`); by hand, `bg-black/45` backdrop and `rounded-2xl` panel.
- Settings screens: build from `components/settings/kit.tsx`, and list the section in `lib/settings-sections.ts`.

**Navigation**
- One sidebar per workspace: `components/tl/TLNav.tsx` (CX) and `components/admin/PcgNav.tsx`
  (PCG), both on `components/shell/SidebarShell.tsx`. Add a row there; no per-page header or
  second sidebar.

**Evaluation views (chat, call, email)**
- `.eval-wrap` with two `.eval-pane`s: conversation on the **left**, score and parameters on the
  **right**, for every role.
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
