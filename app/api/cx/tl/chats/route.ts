import { NextRequest, NextResponse } from 'next/server';
import { chatComplianceFailedSql } from '@/lib/cx/compliance';
import { requireRole } from '@/lib/api-guard';
import { ALL_DB_KEY_TO_PASCAL } from '@/lib/param-keys';
import { query } from '@/lib/cx/db';
import { chatSearchSql } from '@/lib/chat-search';
import { isBotAgent } from '@/lib/cx/bots';
import { getAgentNamesByTL } from '@/lib/robylon/db';
import { log, withLogging } from '@/lib/log';
import { readConfig } from '@/lib/config';
import { computeIqsFromRawParams, isJunkDisposition } from '@/lib/quality';
import { reviewThreshold } from '@/lib/quality-thresholds';

const ROUTE = 'cx/tl/chats';

export interface TLChatRow {
  chatId:        string;
  agentName:     string;
  iqsScore:      number | null;
  botIqsScore?:  number | null;
  callIqsScore?: number | null;
  callTranscriptStatus?: 'transcribed' | 'pending' | 'no_call';
  callTranscriptLabel?: string;
  closedAt:      string;
  disposition:   string;
  subDisposition: string | null;
  csatScore:     number | null;
  mobileNumber:  string | null;
  parameters:    Record<string, { score: boolean | null; reasoning: string }>;
  failedParams:  string[];
  reviewedBy:    string | null;
  reviewedAt:    string | null;
  conversationType?: 'bot' | 'agent' | 'hybrid';
  disputeStatus?: string | null;
}

export const GET = withLogging(ROUTE, async (req: NextRequest) => {
  const { session, response } = await requireRole(['tl', 'admin', 'quality']);
  if (response) return response;
  const role  = (session.user as any).role as string;
  const email = ((session.user as any).email || '') as string;

  const { searchParams } = new URL(req.url);

  const config = await readConfig();

  // Resolve TL / QA / Admin agents
  let agentNames: string[];
  if (role === 'admin' || role === 'quality') {
    const explicit = searchParams.get('agent');
    if (explicit) {
      const rows = await query<{ name: string }>(
        `SELECT name FROM agents WHERE name = $1 OR name ILIKE $1 || ' %' OR $1 ILIKE name || ' %'`,
        [explicit]
      );
      agentNames = rows.length ? rows.map(r => r.name) : [explicit];
    } else {
      const rows = await query<{ name: string }>(`SELECT name FROM agents WHERE status = 'active'`);
      agentNames = rows.map(r => r.name);
    }
  } else {
    const configUser = config.users.find(u => (u.email || u.username || '').toLowerCase() === email.toLowerCase());
    let tlAgentName = configUser?.agentName;
    if (!tlAgentName && email) {
      const { getUserByEmail } = await import('@/lib/users');
      const dbUser = await getUserByEmail(email).catch(() => null);
      if (dbUser?.name) tlAgentName = dbUser.name;
    }
    if (!tlAgentName) tlAgentName = email;
    agentNames = await getAgentNamesByTL(tlAgentName);
    const agentFilter = searchParams.get('agent');
    if (agentFilter) {
      agentNames = agentNames.filter(n =>
        n.toLowerCase() === agentFilter.toLowerCase() ||
        n.toLowerCase().startsWith(agentFilter.toLowerCase() + ' ') ||
        agentFilter.toLowerCase().startsWith(n.toLowerCase() + ' ')
      );
    }
  }

  if (!agentNames.length) {
    return NextResponse.json({ chats: [], total: 0, agents: [] });
  }

  const sqlParams: unknown[] = [agentNames];
  let paramIdx = 2;
  let extraWhere = '';

  const map = config.qaDispositionMap ?? [];
  const qaEntry = map.find(e => e.email.toLowerCase() === email.toLowerCase());

  // For QA (or mapped admins), restrict by assigned dispositions. A TL is never restricted this way, even if their
  // email is also in the QA map (an empty entry there used to hide a TL's whole team).
  if (role === 'quality' || (qaEntry && role !== 'tl')) {
    const configUser = config.users.find(u => (u.email || u.username || '').toLowerCase() === email.toLowerCase());
    const strictDispositions = qaEntry?.dispositions ?? configUser?.assignedDispositions ?? [];
    if (strictDispositions.length > 0) {
      extraWhere += ` AND c.tags->>'disposition' = ANY($${paramIdx++})`;
      sqlParams.push(strictDispositions);
    } else {
      // If no dispositions assigned, show nothing
      extraWhere += ` AND 1 = 0`;
    }
  }

  const chatId = searchParams.get('chatId') || searchParams.get('chat_id');
  if (chatId) {
    const add = (v: string) => { sqlParams.push(v); return `$${paramIdx++}`; };
    const byId = () => `c.id LIKE ${add(`${chatId.trim()}%`)}`;
    extraWhere += ` AND ${chatSearchSql(chatId, byId, add)}`;
  }

  const from = searchParams.get('from');
  if (from) {
    const fromDate = new Date(from + 'T00:00:00+05:30');
    if (!isNaN(fromDate.getTime())) {
      extraWhere += ` AND c.closed_at >= $${paramIdx++}`;
      sqlParams.push(fromDate.toISOString());
    }
  }
  const to = searchParams.get('to');
  if (to) {
    const toDate = new Date(to + 'T23:59:59+05:30');
    if (!isNaN(toDate.getTime())) {
      extraWhere += ` AND c.closed_at <= $${paramIdx++}`;
      sqlParams.push(toDate.toISOString());
    }
  }
  const iqsMin = searchParams.get('iqs_min');
  if (iqsMin) { extraWhere += ` AND i.iqs_score >= $${paramIdx++}`; sqlParams.push(parseInt(iqsMin)); }
  const iqsMax = searchParams.get('iqs_max');
  if (iqsMax) { extraWhere += ` AND (i.iqs_score <= $${paramIdx++} OR (i.iqs_score IS NULL AND i.parameters ? '__agent_parameters'))`; sqlParams.push(parseInt(iqsMax)); }
  const csatValues = searchParams.getAll('csat');
  if (csatValues.length) {
    extraWhere += ` AND c.csat_score = ANY($${paramIdx++})`;
    sqlParams.push(csatValues.map(Number));
  }

  if (role === 'tl' || role === 'agent') {
    extraWhere += ` AND i.iqs_score IS NOT NULL`;
  }

  const disputeStatus = searchParams.get('dispute_status') || searchParams.get('disputeStatus');
  if (disputeStatus === 'forwarded_to_tl' || disputeStatus === 'pending_tl') {
    extraWhere += ` AND EXISTS (SELECT 1 FROM iqs_flags f WHERE f.chat_id = c.id AND f.status IN ('pending', 'ir_pending_tl'))`;
  } else if (disputeStatus === 'reviewed') {
    extraWhere += ` AND EXISTS (SELECT 1 FROM iqs_flags f WHERE f.chat_id = c.id AND f.status IN ('reviewed', 'tl_resolved'))`;
  } else if (disputeStatus === 'none') {
    extraWhere += ` AND NOT EXISTS (SELECT 1 FROM iqs_flags f WHERE f.chat_id = c.id AND f.status NOT IN ('cancelled'))`;
  }

  if (searchParams.get('compliance') === 'failed') extraWhere += ` AND ${chatComplianceFailedSql('i')}`;

  const statusFilter = searchParams.get('status');
  if (statusFilter === 'reviewed') {
    extraWhere += ` AND i.status = 'reviewed'`;
  } else if (['admin', 'quality'].includes(role)) {
    // Exclude chats that are in the pending review section of Chat Evaluation for QA and Admin views
    extraWhere += ` AND NOT (i.status IN ('pending', 'reopened') AND (i.iqs_score <= ${reviewThreshold(config, 'chat')} OR (i.iqs_score IS NULL AND i.parameters ? '__agent_parameters')))`;
  }

  const page  = Math.max(1, parseInt(searchParams.get('page')  ?? '1'));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '50')));
  const offset = (page - 1) * limit;

  // TL is view-only — this lists all of their team's evaluated chats (not a
  // CAT2/action queue, which no longer exists now that TL doesn't score chats).
  const baseWhere = `a.name = ANY($1)`;
  const t0 = Date.now();

  const countPromise = query<{ total: string }>(
    `SELECT COUNT(*) AS total
     FROM conversations c
     JOIN iqs_scores i ON i.chat_id = c.id
     LEFT JOIN agents a ON a.id = c.agent_id
     WHERE ${baseWhere}${extraWhere}`,
    [...sqlParams]
  );

  sqlParams.push(limit, offset);
  const rowsPromise = query<{
    chat_id: string; agent_id: number | null; agent_name: string | null; iqs_score: string;
    closed_at: string; disposition: string; sub_disposition: string | null;
    csat_score: string | null; parameters: any; mobile_number: string | null;
    reviewed_by: string | null; reviewed_at: string | null;
    conversation_type: string | null;
  }>(
    `SELECT c.id AS chat_id, c.agent_id, a.name AS agent_name,
            i.iqs_score, c.closed_at,
            c.tags->>'disposition'     AS disposition,
            c.tags->>'sub_disposition' AS sub_disposition,
            c.csat_score, i.parameters,
            ct.phone AS mobile_number,
            i.reviewed_by, i.reviewed_at, c.conversation_type,
            (SELECT f.status FROM iqs_flags f WHERE f.chat_id = c.id AND f.status NOT IN ('cancelled') ORDER BY f.flagged_at DESC LIMIT 1) AS dispute_status
     FROM conversations c
     JOIN iqs_scores i ON i.chat_id = c.id
     LEFT JOIN agents a ON a.id = c.agent_id
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     WHERE ${baseWhere}${extraWhere}
     ORDER BY c.closed_at DESC
     LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
    sqlParams
  );
  const [[countRow], rows] = await Promise.all([countPromise, rowsPromise]);
  const total = parseInt(countRow?.total ?? '0');

  log.info(ROUTE, 'query', { total, page, limit, agentCount: agentNames.length, durationMs: Date.now() - t0 });

  const chats: TLChatRow[] = rows.map(r => {
    let params = r.parameters ?? {};
    if (typeof params === 'string') { try { params = JSON.parse(params); } catch { params = {}; } }
    const failedParams: string[] = [];
    for (const [dbKey, val] of Object.entries(params) as [string, any][]) {
      if (!dbKey.startsWith('__') && val?.score === false) {
        const pascal = ALL_DB_KEY_TO_PASCAL[dbKey];
        if (pascal) failedParams.push(pascal);
      }
    }
    let botIqsScore: number | null = null;
    let iqsScore: number | null = null;
    let callIqsScore: number | null = null;

    if (params.__scores) {
      botIqsScore = params.__scores.bot_iqs !== undefined && params.__scores.bot_iqs !== null ? parseFloat(params.__scores.bot_iqs) : null;
      iqsScore = params.__scores.agent_iqs !== undefined && params.__scores.agent_iqs !== null ? parseFloat(params.__scores.agent_iqs) : null;
      callIqsScore = params.__scores.call_iqs !== undefined && params.__scores.call_iqs !== null ? parseFloat(params.__scores.call_iqs) : null;
    }

    const isBotOnly = r.conversation_type === 'bot'
      || isBotAgent(r.agent_id, r.agent_name);

    const isJunk = isJunkDisposition(r.disposition, r.sub_disposition);

    if (isJunk) {
      iqsScore = null;
      botIqsScore = null;
      callIqsScore = null;
    } else {
      if (iqsScore === null && !isBotOnly) {
        iqsScore = computeIqsFromRawParams(params, false, r.disposition, r.sub_disposition);
        if (iqsScore === null && r.iqs_score !== null && r.iqs_score !== undefined) {
          iqsScore = parseFloat(r.iqs_score);
        }
      }
      if (botIqsScore === null) {
        botIqsScore = computeIqsFromRawParams(params, true, r.disposition, r.sub_disposition);
      }
      if (botIqsScore === null && r.iqs_score !== null && r.iqs_score !== undefined) {
        if (r.conversation_type === 'bot' || isBotOnly || params.__bot_parameters || params.__scores?.bot_iqs !== undefined) {
          botIqsScore = parseFloat(r.iqs_score);
        }
      }
      if (isBotOnly) {
        iqsScore = null;
      }
    }

    return {
      chatId:         r.chat_id,
      agentName:      r.agent_name ?? 'Unknown',
      iqsScore,
      botIqsScore,
      callIqsScore,
      closedAt:       r.closed_at,
      disposition:    r.disposition,
      subDisposition: r.sub_disposition,
      csatScore:      r.csat_score ? parseInt(r.csat_score) : null,
      mobileNumber:   r.mobile_number ?? null,
      parameters:     params,
      failedParams,
      reviewedBy:     r.reviewed_by ?? null,
      reviewedAt:     r.reviewed_at ?? null,
      conversationType: r.conversation_type as any,
      disputeStatus:    (r as any).dispute_status ?? null,
    };
  });

  return NextResponse.json({ chats, total, agents: agentNames });
});
