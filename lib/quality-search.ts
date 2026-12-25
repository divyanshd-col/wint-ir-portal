/** Search for the ⌘K menu. It only calls the APIs each role's own lists use, so it finds what those lists show and nothing more,
 *  and every hit carries the address that opens it in its list. */

export type SearchRole = 'agent' | 'tl' | 'quality' | 'admin';
type Channel = 'chats' | 'calls' | 'emails';
type Section = 'quality' | 'disputes';

/** What a list page needs to open on one item: `id` goes in its search box, `row` is the key of the row to open. */
export interface OpenTarget { section: Section; channel: Channel; tab: string; id: string; row: string }
export interface Hit extends OpenTarget { title: string; agent: string; date: string; href: string }

const EVAL_PAGE = { chats: 'chat', calls: 'call', emails: 'email' } as const;

export function hrefFor(role: SearchRole, t: OpenTarget): string {
  const q = new URLSearchParams({ section: t.section, channel: t.channel, tab: t.tab, open: t.id, row: t.row });
  return `${role === 'admin' ? `/quality/${EVAL_PAGE[t.channel]}-evaluation` : '/quality'}?${q}`; // admins have a page per channel, not the sections
}

export function readTarget(query: string): OpenTarget | null {
  const q = new URLSearchParams(query);
  const id = q.get('open'), channel = q.get('channel') as Channel;
  if (!id || !(channel in EVAL_PAGE)) return null;
  return { section: q.get('section') === 'disputes' ? 'disputes' : 'quality', channel, tab: q.get('tab') ?? '', id, row: q.get('row') ?? '' };
}

const DECIDED = ['Resolved', 'Rejected', 'TL_Resolved'];

/** Which dispute tab an e-mail is in, for an agent or a team lead; null when it has no dispute. Same rule as /api/email-evaluations. */
export function emailDisputeTab(role: 'agent' | 'tl', e: { dispute_status?: string | null; raised_by_role?: string | null }, owner?: string): string | null {
  const s = e.dispute_status ?? '';
  if (DECIDED.includes(s)) return 'reviewed';
  if (s !== 'Raised' && s !== 'Under_Review') return null;
  if (role === 'agent') return 'disputes';
  return (owner === 'tl' ? e.raised_by_role !== 'tl' : s === 'Raised') ? 'raised' : 'reviewed';
}

const LIMIT = 5;
type Row = Record<string, any>;

async function get(url: string, params: Record<string, string>, signal: AbortSignal): Promise<Row> {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`, { signal });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export function createSearch(role: SearchRole, agentName: string) {
  const hit = (t: OpenTarget, r: { title?: string; agent?: string; date?: string }): Hit =>
    ({ ...t, title: r.title || t.id, agent: r.agent ?? '', date: r.date ?? '', href: hrefFor(role, t) });

  const chats = async (q: string, signal: AbortSignal): Promise<Hit[]> => {
    const make = (tab: string, rows: Row[] = []) => rows.map(c => hit(
      { section: 'quality', channel: 'chats', tab, id: String(c.chatId).trim(), row: role === 'agent' ? c.id : c.chatId },
      { agent: c.agentName, date: c.closedAt ?? c.date }));
    const limit = String(LIMIT);
    if (role === 'agent') return make('evaluated', (await get('/api/quality/scores', { agent: agentName, chatId: q, page: '0', limit, skipStats: '1' }, signal)).entries);
    if (role === 'tl') return make('evaluated', (await get('/api/cx/tl/chats', { chatId: q, page: '1', limit }, signal)).chats);
    const base = { chat_id: q, page: '1', limit, agent_filter: 'human_only' };
    const [pending, reviewed] = await Promise.all([
      get('/api/cx/qa/chats-to-review', base, signal), get('/api/cx/qa/chats-to-review', { ...base, reviewed: 'true' }, signal)]);
    return [...make('pending', pending.chats), ...make('reviewed', reviewed.chats)];
  };

  const calls = async (q: string, signal: AbortSignal): Promise<Hit[]> => {
    const own = role === 'agent' || role === 'tl';
    const d = own
      ? await get('/api/call-quality/scores', { q, page: '0', limit: String(LIMIT), ...(role === 'agent' ? { agent: agentName } : {}) }, signal)
      : await get('/api/cx/qa/calls-to-review', { q, page: '1', limit: String(LIMIT), agent_filter: 'all' }, signal);
    return ((own ? d.entries : d.calls) ?? []).filter((c: Row) => c.callId).map((c: Row) => hit(
      { section: 'quality', channel: 'calls', tab: own ? 'evaluated' : 'pending', id: c.callId, row: c.callId },
      { agent: c.agentName, date: c.calledAt || c.date }));
  };

  const emails = async (q: string, signal: AbortSignal): Promise<Hit[]> => {
    const make = (section: Section, tab: string, e: Row) => hit(
      { section, channel: 'emails', tab, id: String(e.chat_id || e.ticket_id), row: e.message_id },
      { title: e.subject_line ? `${e.subject_line} · ${e.chat_id || e.ticket_id}` : undefined, agent: e.agent_name, date: e.sent_at });
    const load = (extra: Record<string, string>) => get('/api/email-evaluations', { search: q, limit: String(LIMIT), offset: '0', brief: '1', ...extra }, signal);
    if (role === 'agent' || role === 'tl') {
      const d = await load(role === 'agent' ? { agentName, status: 'Completed' } : {});
      return (d.items ?? []).flatMap((e: Row) => {
        const tab = emailDisputeTab(role, e, d.disputesOwner);
        return [make('quality', 'evaluated', e), ...(tab ? [make('disputes', tab, e)] : [])];
      });
    }
    const [pending, reviewed, disputed] = await Promise.all([load({ tab: 'pending' }), load({ tab: 'reviewed' }), load({ tab: 'disputes', disputeStatus: 'all' })]);
    return [
      ...(pending.items ?? []).map((e: Row) => make('quality', 'pending', e)),
      ...(reviewed.items ?? []).map((e: Row) => make('quality', 'reviewed', e)),
      ...(disputed.items ?? []).map((e: Row) => make('disputes', 'disputes', e)),
    ];
  };

  const disputed = async (q: string, signal: AbortSignal): Promise<Hit[]> => {
    const own = role === 'agent' || role === 'tl';
    const url = role === 'agent' ? '/api/ir/disputes' : role === 'tl' ? '/api/cx/tl/disputes' : '/api/cx/qa/disputes';
    const tabs: [string, Record<string, string>][] = own
      ? [['disputes', { status: 'pending' }], ['reviewed', { status: 'resolved' }]]
      : [['disputes', { dispute_status: 'all', agent_filter: role === 'quality' ? 'all' : 'human_only' }]];
    const lists = await Promise.all(tabs.map(async ([tab, params]) => ({ tab, rows: ((await get(url, { q, ...params }, signal)).disputes ?? []) as Row[] })));
    return lists.flatMap(({ tab, rows }) => rows.filter(d => !d.messageId).slice(0, LIMIT).map(d => hit(
      { section: 'disputes', channel: d.callId ? 'calls' : 'chats', tab, id: String(d.callId || d.chatId).trim(), row: own ? d.flagId : d.callId || d.chatId },
      { agent: d.agentName, date: d.raisedAt ?? d.flaggedAt ?? d.closedAt })));
  };

  /** Hands over each list's hits as they arrive: some lists are much slower than others. Resolves to true when a list could not be read, so the
   *  menu never says "nothing found" about a list it did not search. */
  return async (q: string, signal: AbortSignal, onHits: (hits: Hit[]) => void): Promise<boolean> => {
    const results = await Promise.allSettled([chats, calls, emails, disputed].map(find => find(q, signal).then(onHits)));
    return results.some(r => r.status === 'rejected');
  };
}
