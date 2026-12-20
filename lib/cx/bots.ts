/**
 * Shared definitions for Robylon AI / automation bot accounts in CX.
 * Centralized here so routes and queries don't duplicate hardcoded bot IDs/names.
 */
export const BOT_AGENT_IDS = [15, 447, 784] as const;
export const PRIMARY_BOT_AGENT_ID = 447;
export const BOT_AGENT_IDS_SQL = BOT_AGENT_IDS.join(', ');

export const BOT_AGENT_NAMES = ['Robylon', 'Robylon AI', 'Robylon Automation', 'Myra'] as const;
export const BOT_AGENT_NAMES_SQL = BOT_AGENT_NAMES.map((n) => `'${n}'`).join(', ');

export function isBotAgentId(agentId: number | string | null | undefined): boolean {
  if (agentId === null || agentId === undefined || agentId === '') return false;
  return (BOT_AGENT_IDS as readonly number[]).includes(Number(agentId));
}

export function isBotAgent(
  agentId: number | string | null | undefined,
  agentName?: string | null
): boolean {
  if (isBotAgentId(agentId)) return true;
  if (!agentName) return false;
  return (BOT_AGENT_NAMES as readonly string[]).includes(agentName);
}
