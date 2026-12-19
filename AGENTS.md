# Agent notes

## Shared sidebar: Roster and Leave

Roster and Leave approvals are under construction, so they are left out of the shared
sidebar (`components/tl/TLNav.tsx`) for team leads and IR agents for now. Admins already
have both. When they are finished, add them there, between
Disputes and Notifications, each shown only with its permission (`roster:view:access`,
`leave:approve:access`).

## MCP is not for IR agents

IR agents (role `agent`) must not see or open the MCP connector, whatever skills they are
granted. Only the roles in `MCP_ALLOWED_ROLES` (`lib/mcp/tokens.ts`) may connect.
