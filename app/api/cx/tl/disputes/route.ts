import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { readConfig } from '@/lib/config';
import { query } from '@/lib/cx/db';
import { isBotAgent } from '@/lib/cx/bots';
import { storeGetIQSFlags } from '@/lib/store';
import type { IQSFlag } from '@/lib/store';
import { log, withLogging } from '@/lib/log';
import { computeIqsFromRawParams, isJunkDisposition } from '@/lib/quality';
import { getDefinedDispositions } from '@/lib/qa-topics';
import { agentInTeam, getDisputeOwner, getTlAgentNames, isTlActionable } from '@/lib/dispute-owner';

const ROUTE = 'cx/tl/disputes';

export interface TLDisputeRow {
  flagId:           string;
  chatId:           string;
  callId?:          string;
  messageId?:       string;
  agentName:        string;
  iqsScore:         number | null;
  botIqsScore?:     number | null;
  callIqsScore?:    number | null;
  closedAt:         string;
  csatScore:        number | null;
  disposition:      string;
  subDisposition:   string | null;
  raisedBy:         string;
  raisedByName:     string;
  raisedByRole:     'ir' | 'tl';
  raisedAt:         string;
  status:           'ir_pending_tl' | 'pending' | 'tl_forwarded' | 'tl_resolved' | 'reviewed' | 'cancelled';
  reviewNote:       string | null;
  reviewedBy?:      string | null;
  reviewedAt?:      string | null;
  tlForwarded:      boolean;
  agentNote:        string;
  challengedParams: { param: string; note: string }[];
  parameters:       Record<string, { score: boolean | null; reasoning: string }>;
  gates?:           any;
  conversationType?: 'bot' | 'agent' | 'hybrid';
  mobileNumber?:    string | null;
  originalScore?:   number | null;
}

/** Every status a tab can hold, so the database leaves the rest out; the exact rule, which also depends on who owns disputes, is applied to the rows. */
const FLAG_STATUSES: Record<string, string[]> = {
  pending: ['pending', 'ir_pending_tl', 'tl_forwarded'],
  forwarded_to_tl: ['pending', 'ir_pending_tl', 'tl_forwarded'],
  resolved: ['tl_forwarded', 'tl_resolved', 'reviewed', 'cancelled'],
  reviewed: ['tl_resolved', 'reviewed'],
};

export const GET = withLogging(ROUTE, async (req: NextRequest) => {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role  = (session.user as any).role as string;
  const email = ((session.user as any).email || '') as string;

  if (!['tl', 'admin'].includes(role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const statusFilter = searchParams.get('status') ?? 'pending';

  // Resolve TL's agents
  let agentNames: string[];
  if (role === 'admin') {
    const rows = await query<{ name: string }>(`SELECT name FROM agents WHERE status = 'active'`);
    agentNames = rows.map(r => r.name);
  } else {
    agentNames = await getTlAgentNames(email);
  }

  if (!agentNames.length) {
    return NextResponse.json({ disputes: [], availableAgents: [] });
  }

  const t0 = Date.now();
  const typeFilter = searchParams.get('type');
  const [owner, rawFlags] = await Promise.all([getDisputeOwner(), storeGetIQSFlags({
    search: searchParams.get('q'),
    kind: typeFilter === 'chats' || typeFilter === 'calls' ? typeFilter : 'items',
    statuses: FLAG_STATUSES[statusFilter],
    team: role === 'tl' ? agentNames : undefined,
  })]);

  // Filter by requested status (excluding email disputes which have their own queue)
  const flags: IQSFlag[] = rawFlags
    .map(r => { try { return JSON.parse(r) as IQSFlag; } catch { return null; } })
    .filter((f): f is IQSFlag => {
      if (!f) return false;
      // Email disputes are managed exclusively in TLEmailQualityPage (/api/email-evaluations?disputeQueue=...)
      // and must never appear in TL chat or call dispute queues.
      if (f.messageId) return false;
      // 'pending' / 'forwarded_to_tl' = awaiting TL review (the actionable "Disputes Raised" queue).
      // 'resolved' = already forwarded to QA or given a final decision (history).
      // 'reviewed' = reviewed by TL or QA.
      // When TLs own disputes, the queue is every open IR dispute (including those already forwarded to QA); a TL-raised one stays with QA.
      if (statusFilter === 'pending' || statusFilter === 'forwarded_to_tl') {
        return owner === 'tl' ? isTlActionable(f, owner) : f.status === 'ir_pending_tl' || f.status === 'pending';
      }
      if (statusFilter === 'resolved') return (f.status === 'tl_forwarded' && !isTlActionable(f, owner)) || f.status === 'tl_resolved' || f.status === 'reviewed' || f.status === 'cancelled';
      if (statusFilter === 'reviewed') return f.status === 'reviewed' || f.status === 'tl_resolved';
      if (statusFilter === 'all') return f.status !== 'cancelled';
      return false;
    });

  // Separate chat vs call flags
  const chatFlags = flags.filter(f => !f.callId && !f.messageId);
  const callFlags = flags.filter(f => Boolean(f.callId) && !f.messageId);

  const chatIds = [...new Set(chatFlags.map(f => f.chatId).filter(Boolean))];
  const targetCallIds = [...new Set(callFlags.map(f => f.callId).filter(Boolean))] as string[];
  const fallbackChatIds = [...new Set(callFlags.filter(f => !f.callId).map(f => f.chatId).filter(Boolean))];

  let dbRows: {
    chat_id: string; agent_id: number | null; agent_name: string | null; closed_at: string;
    disposition: string; sub_disposition: string | null;
    iqs_score: string; parameters: any;
    csat_score: string | null; mobile_number: string | null;
    conversation_type: string | null;
    tags?: any;
  }[] = [];
  const loadChats = async () => {
    if (chatIds.length > 0) dbRows = await query(
      `SELECT c.id AS chat_id, c.agent_id, a.name AS agent_name, c.closed_at,
              c.tags,
              c.tags->>'disposition'     AS disposition,
              c.tags->>'sub_disposition' AS sub_disposition,
              i.iqs_score, i.parameters, c.csat_score,
              ct.phone AS mobile_number, c.conversation_type
       FROM conversations c
       JOIN iqs_scores i ON i.chat_id = c.id
       LEFT JOIN agents a ON a.id = c.agent_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       WHERE c.id = ANY($1)`,
      [chatIds]
    );
  };

  // Bulk-fetch call data for call disputes
  let callDbRows: {
    call_id: string; chat_id: string | null; agent_name: string | null;
    called_at: string; disposition: string; sub_disposition: string | null;
    iqs_percent: string | null; parameters: any; gates: any;
    mobile_number: string | null;
  }[] = [];
  const loadCalls = async () => {
    if (targetCallIds.length > 0 || fallbackChatIds.length > 0) callDbRows = await query(
      `SELECT ce.call_id, ce.chat_id, COALESCE(a.name, '') AS agent_name,
              cr.called_at, cr.call_disposition AS disposition,
              cr.call_sub_disposition AS sub_disposition,
              ce.iqs_percent, ce.iqs_scores AS parameters,
              ce.gates,
              COALESCE(ct_cr.phone, ct_c.phone) AS mobile_number
       FROM call_evaluations ce
       JOIN call_recordings cr ON cr.id = ce.call_id
       LEFT JOIN conversations c ON c.id = COALESCE(ce.chat_id, cr.chat_id)
       LEFT JOIN agents a ON a.id = ce.agent_id
       LEFT JOIN contacts ct_cr ON ct_cr.id = cr.contact_id
       LEFT JOIN contacts ct_c ON ct_c.id = c.contact_id
       WHERE ce.call_id = ANY($1) OR ce.chat_id = ANY($1)`,
      [[...targetCallIds, ...fallbackChatIds]]
    );
  };
  await Promise.all([loadChats(), loadCalls()]);
  const dbMap = new Map(dbRows.map(r => [r.chat_id, r]));
  const callDbMap = new Map<string, typeof callDbRows[0]>();
  callDbRows.forEach(r => {
    if (r.call_id) callDbMap.set(r.call_id, r);
    if (r.chat_id && !callDbMap.has(r.chat_id)) callDbMap.set(r.chat_id, r);
  });

  // Build role label for who raised the dispute
  const config = await readConfig();
  const roleMap: Record<string, string> = {};
  for (const u of config.users ?? []) {
    const key = (u.email || u.username || '').toLowerCase();
    if (key) roleMap[key] = u.role ?? 'agent';
  }
  function raisedByLabel(flag: IQSFlag): string {
    if (flag.raisedByRole === 'tl') return 'TL';
    if (flag.raisedByRole === 'ir' || flag.raisedByRole === 'agent') return 'IR';
    const r = roleMap[(flag.agentEmail || '').toLowerCase()] ?? 'agent';
    return r === 'tl' ? 'TL' : 'IR';
  }

  const disputes: TLDisputeRow[] = [];
  for (const flag of flags) {
    const isCall = Boolean(flag.callId);
    const db = isCall ? null : dbMap.get(flag.chatId);
    const callDb = isCall ? (flag.callId ? callDbMap.get(flag.callId) : callDbMap.get(flag.chatId)) : null;

    if (!db && !callDb) continue;

    // Only show disputes for this TL's agents (supporting prefix/full match)
    const matchesAgent = (name: string | null) => agentInTeam(agentNames, name);

    const agentName = db?.agent_name || callDb?.agent_name || flag.agentName;
    if (!matchesAgent(db?.agent_name ?? null) && !matchesAgent(callDb?.agent_name ?? null) && !matchesAgent(flag.agentName)) continue;

    let params = isCall ? (callDb?.parameters ?? {}) : (db?.parameters ?? {});
    if (typeof params === 'string') { try { params = JSON.parse(params); } catch { params = {}; } }

    let botIqsScore: number | null = null;
    let iqsScore: number | null = null;
    let callIqsScore: number | null = null;

    const isJunk = isJunkDisposition(flag.disposition) ||
      isJunkDisposition(callDb?.disposition, callDb?.sub_disposition) ||
      isJunkDisposition(db?.disposition, db?.sub_disposition) ||
      isJunkDisposition(db?.tags);

    if (isJunk) {
      botIqsScore = null;
      iqsScore = null;
      callIqsScore = null;
    } else {
      if (params.__scores) {
        botIqsScore = params.__scores.bot_iqs !== undefined && params.__scores.bot_iqs !== null ? parseFloat(params.__scores.bot_iqs) : null;
        iqsScore = params.__scores.agent_iqs !== undefined && params.__scores.agent_iqs !== null ? parseFloat(params.__scores.agent_iqs) : null;
        callIqsScore = params.__scores.call_iqs !== undefined && params.__scores.call_iqs !== null ? parseFloat(params.__scores.call_iqs) : null;
      }

      if (callDb?.iqs_percent != null && isCall) {
        callIqsScore = parseFloat(callDb.iqs_percent);
        if (iqsScore === null) iqsScore = callIqsScore;
      }

      const isBot = db ? (
        db.conversation_type === 'bot'
        || isBotAgent(db.agent_id, db.agent_name)
      ) : false;

      if (iqsScore === null && !isBot && !callDb) {
        iqsScore = computeIqsFromRawParams(params, false, flag.disposition || db?.disposition);
        if (iqsScore === null && db?.iqs_score !== null && db?.iqs_score !== undefined) {
          iqsScore = parseFloat(db.iqs_score);
        }
      }
      if (botIqsScore === null && !callDb) {
        botIqsScore = computeIqsFromRawParams(params, true, flag.disposition || db?.disposition);
      }
      if (botIqsScore === null && db?.iqs_score !== null && db?.iqs_score !== undefined) {
        if (isBot || params.__bot_parameters || params.__scores?.bot_iqs !== undefined) {
          botIqsScore = parseFloat(db.iqs_score);
        }
      }
      if (isBot) {
        iqsScore = null;
      }
    }

    const roleTag = raisedByLabel(flag);
    const submitterUser = config.users.find(u => (u.email || u.username || '').toLowerCase() === (flag.agentEmail || '').toLowerCase());
    const effectiveRaisedByName = (flag.raisedByRole === 'tl' || roleTag === 'TL')
      ? (submitterUser?.agentName || submitterUser?.username || flag.agentEmail?.split('@')[0] || 'TL')
      : (flag.agentName || agentName);

    disputes.push({
      flagId:           flag.id,
      chatId:           flag.chatId,
      callId:           isCall ? (callDb?.call_id || flag.callId) : undefined,
      messageId:        flag.messageId || undefined,
      agentName:        agentName,
      iqsScore,
      botIqsScore,
      callIqsScore,
      closedAt:         db?.closed_at ? new Date(db.closed_at).toISOString() : (callDb?.called_at ? new Date(callDb.called_at).toISOString() : flag.flaggedAt || ''),
      csatScore:        db?.csat_score ? parseInt(db.csat_score) : null,
      mobileNumber:     isCall ? (callDb?.mobile_number || db?.mobile_number || null) : (db?.mobile_number || null),
      disposition:      isCall ? (callDb?.disposition || '') : (db?.disposition || ''),
      subDisposition:   isCall ? (callDb?.sub_disposition || null) : (db?.sub_disposition || null),
      raisedBy:         roleTag,
      raisedByName:     effectiveRaisedByName,
      raisedByRole:     flag.raisedByRole || (roleTag === 'TL' ? 'tl' : 'ir'),
      raisedAt:         flag.flaggedAt,
      status:           flag.status,
      reviewNote:       flag.reviewNote ?? null,
      reviewedBy:       flag.reviewedBy ?? null,
      reviewedAt:       flag.reviewedAt ?? null,
      tlForwarded:      flag.status === 'tl_forwarded',
      agentNote:        flag.agentNote,
      challengedParams: flag.challengedParams ?? [],
      parameters:       params,
      gates:            callDb?.gates ?? null,
      conversationType: (db?.conversation_type ?? null) as any,
      originalScore:    flag.originalScore != null ? parseFloat(flag.originalScore as any) : null,
    });
  }

  const typeParam = new URL(req.url).searchParams.get('type');
  let finalDisputes = disputes;
  if (typeParam === 'calls') {
    finalDisputes = disputes.filter(d => Boolean(d.callId) && !d.messageId);
  } else if (typeParam === 'chats') {
    finalDisputes = disputes.filter(d => !d.callId && !d.messageId);
  } else {
    finalDisputes = disputes.filter(d => !d.messageId);
  }

  finalDisputes.sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));

  log.info(ROUTE, 'result', {
    statusFilter, flagCount: flags.length, filteredCount: finalDisputes.length,
    durationMs: Date.now() - t0,
  });

  const definedDispositions = await getDefinedDispositions().catch(() => [] as string[]);
  const availableAgents = Array.from(new Set(agentNames.map(n => n.trim()).filter(Boolean))).sort();
  return NextResponse.json({ disputes: finalDisputes, definedDispositions, disputesOwner: owner, availableAgents }, {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
});
