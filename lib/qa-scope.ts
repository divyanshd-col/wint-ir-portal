/** QA reads every topic; what they may change stays on their own. */

/** A QA's assigned topics, as the review queues resolve them. */
export function qaTopics(config: { qaDispositionMap?: any[]; users?: any[] }, email: string): string[] {
  const me = email.toLowerCase();
  const entry = (config.qaDispositionMap ?? []).find((e) => (e.email || '').toLowerCase() === me);
  const user = (config.users ?? []).find((u) => (u.email || u.username || '').toLowerCase() === me);
  return entry?.dispositions ?? user?.assignedDispositions ?? [];
}

/** Reopen a reviewed chat: their own review, or their topic (their agents, when they have no topics). */
export function qaMayReopen(
  qa: { email: string; name: string; topics: string[] },
  chat: { disposition?: string | null; reviewedBy?: string | null; agentQaName?: string | null },
): boolean {
  if ((chat.reviewedBy || '').toLowerCase() === qa.email.toLowerCase()) return true;
  return qa.topics.length
    ? qa.topics.includes(chat.disposition || '')
    : (chat.agentQaName || '').toLowerCase() === qa.name.toLowerCase();
}

/** The name agents are assigned to this QA under. */
export function qaName(config: { users?: any[] }, email: string): string {
  const me = (config.users ?? []).find((u) => (u.email || u.username || '').toLowerCase() === email.toLowerCase());
  return me?.agentName || email.split('@')[0] || '';
}
