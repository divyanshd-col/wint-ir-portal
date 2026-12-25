import { NextRequest, NextResponse } from 'next/server';
import { chatComplianceFailedSql } from '@/lib/cx/compliance';
import { requireRole } from '@/lib/api-guard';
import { PASCAL_TO_DB, ALL_DB_KEY_TO_PASCAL } from '@/lib/param-keys';
import { readConfig } from '@/lib/config';
import { qaMayReopen, qaName, qaTopics } from '@/lib/qa-scope';
import { query } from '@/lib/cx/db';
import { chatSearchSql } from '@/lib/chat-search';
import { BOT_AGENT_IDS_SQL, isBotAgent, BOT_AGENT_NAMES_SQL } from '@/lib/cx/bots';
import { log, withLogging } from '@/lib/log';
import { computeIqsFromRawParams, isJunkDisposition } from '@/lib/quality';
import { reviewThreshold } from '@/lib/quality-thresholds';

const ROUTE = 'cx/qa/chats-to-review';

export interface ChatToReviewRow {
  chatId:        string;
  agentName:     string;
  iqsScore:      number | null;
  botIqsScore:   number | null;
  callIqsScore:  number | null;
  callTranscriptStatus: 'no_call' | 'pending' | 'transcribed';
  callTranscriptLabel: string;
  closedAt:      string;
  disposition:   string;
  canReopen?:    boolean;
  subDisposition: string | null;
  csatScore:     number | null;
  mobileNumber:  string | null;
  parameters:    Record<string, { score: boolean | null; reasoning: string }>;
  failedParams:  string[]; // PascalCase keys where score === false
  // reviewed mode only
  reviewedBy?:   string | null;
  reviewedAt?:   string | null;
  reviewNote?:   string | null;
  status?:       string;
  conversationType?: 'bot' | 'agent' | 'hybrid';
  gates?:        any;
}

export const GET = withLogging(ROUTE, async (req: NextRequest) => {
  const { session, response } = await requireRole(['quality', 'admin']);
  if (response) return response;
  const role  = (session.user as any).role as string;
  const email = ((session.user as any).email || '') as string;

  const { searchParams } = new URL(req.url);
  log.info(ROUTE, 'params', { raw: req.url.split('?')[1] ?? '' });

  // Reviewed vs pending mode
  const reviewedMode = searchParams.get('reviewed') === 'true';

  // Resolve dispositions — admin sees ALL dispositions (unscoped); QA sees assigned in the pending queue, all when reading reviewed chats
  let dispositions: string[] = [];
  const config = await readConfig();
  const map = config.qaDispositionMap ?? [];
  const qaEntry = map.find(e => e.email.toLowerCase() === email.toLowerCase());

  const configUser = config.users.find((u: any) => (u.email || u.username || '').toLowerCase() === email.toLowerCase());
  const userDisps = qaEntry?.dispositions ?? configUser?.assignedDispositions;

  const ownTopics = role === 'quality' ? !reviewedMode : Boolean(qaEntry?.dispositions.length);

  if (role === 'quality' && ownTopics) {
    dispositions = userDisps ?? [];
  } else if (role === 'admin' || role === 'quality') {
    if (qaEntry && ownTopics) {
      dispositions = qaEntry.dispositions;
    } else {
      const rows = await query<{ d: string }>(`
        SELECT DISTINCT tags->>'disposition' AS d
        FROM conversations
        WHERE closed_at >= NOW() - INTERVAL '60 days'
          AND tags->>'disposition' IS NOT NULL AND tags->>'disposition' != ''
        LIMIT 100
      `);
      dispositions = rows.map(r => r.d);
    }
  } else {
    return NextResponse.json({ chats: [], total: 0 });
  }

  const explicit = searchParams.getAll('disposition');
  if (explicit.length) {
    // Further restrict explicit filters to only their assigned/authorized dispositions
    dispositions = explicit.filter(d => dispositions.includes(d));
  }

  // Optional narrowing by one or more dispositions within the QA's set
  const dispositionFilters = searchParams.getAll('disposition_filter').filter(d => dispositions.includes(d));
  const effectiveDispositions = dispositionFilters.length ? dispositionFilters : dispositions;
  const safeDispositions = effectiveDispositions.length > 0 ? effectiveDispositions : ['__NONE__'];

  // Build dynamic WHERE clauses
  const sqlParams: unknown[] = [];
  let paramIdx = 1;
  let baseWhere = '';

  if (reviewedMode) {
    if (!ownTopics) {
      if (dispositionFilters.length > 0) {
        const dispIdx = paramIdx++;
        sqlParams.push(safeDispositions);
        baseWhere = `i.status = 'reviewed' AND c.tags->>'disposition' = ANY($${dispIdx}::text[])`;
      } else {
        baseWhere = `i.status = 'reviewed'`;
      }
    } else {
      const emailIdx = paramIdx++;
      sqlParams.push(email.toLowerCase());
      const dispIdx = paramIdx++;
      sqlParams.push(safeDispositions);
      baseWhere = `i.status = 'reviewed' AND (
        c.tags->>'disposition' = ANY($${dispIdx}::text[])
        OR LOWER(COALESCE(i.reviewed_by, '')) = $${emailIdx}
      )`;
    }
  } else {
    // admin and quality both see pending chats across assigned dispositions (plus NIL IQS chats with bad CSAT)
    // Exclude chats from inactive agents
    const dispIdx = paramIdx++;
    sqlParams.push(safeDispositions);
    baseWhere = `c.tags->>'disposition' = ANY($${dispIdx}::text[]) AND i.status IN ('pending', 'reopened') AND (
      (i.iqs_score IS NOT NULL AND i.iqs_score <= ${reviewThreshold(config, 'chat')})
      OR (i.iqs_score IS NULL AND (c.csat_score = 1 OR c.csat_label = 'bad'))
    ) AND (a.status IS NULL OR a.status != 'inactive')`;
  }

  let extraWhere = '';
  const filters: Record<string, unknown> = {};

  const chatId = searchParams.get('chat_id');
  if (chatId) {
    const add = (v: string) => { sqlParams.push(v); return `$${paramIdx++}`; };
    const byId = () => `c.id LIKE ${add(`${chatId.trim()}%`)}`;
    extraWhere += ` AND ${chatSearchSql(chatId, byId, add)}`;
    filters.chatId = chatId.trim();
  }

  const subDispos = searchParams.getAll('sub_disposition');
  if (subDispos.length) {
    extraWhere += ` AND c.tags->>'sub_disposition' = ANY($${paramIdx++})`;
    sqlParams.push(subDispos);
    filters.subDispo = subDispos;
  }

  // Interpret dates as IST (UTC+05:30) so "June 2" means June 2 00:00 IST, not UTC midnight
  const from = searchParams.get('from');
  if (from) {
    const fromDate = new Date(from + 'T00:00:00+05:30');
    if (isNaN(fromDate.getTime())) {
      log.warn(ROUTE, 'invalid from date', { from });
    } else {
      const fromUTC = fromDate.toISOString();
      extraWhere += ` AND c.closed_at >= $${paramIdx++}`;
      sqlParams.push(fromUTC);
      filters.from = from;
      filters.fromUTC = fromUTC;
    }
  }

  const to = searchParams.get('to');
  if (to) {
    const toDate = new Date(to + 'T23:59:59+05:30');
    if (isNaN(toDate.getTime())) {
      log.warn(ROUTE, 'invalid to date', { to });
    } else {
      const toUTC = toDate.toISOString();
      extraWhere += ` AND c.closed_at <= $${paramIdx++}`;
      sqlParams.push(toUTC);
      filters.to = to;
      filters.toUTC = toUTC;
    }
  }

  const iqsMin = searchParams.get('iqs_min');
  if (iqsMin) {
    extraWhere += ` AND i.iqs_score >= $${paramIdx++}`;
    sqlParams.push(parseInt(iqsMin));
    filters.iqsMin = parseInt(iqsMin);
  }

  const iqsMax = searchParams.get('iqs_max');
  if (iqsMax !== null && iqsMax !== '') {
    extraWhere += ` AND (i.iqs_score <= $${paramIdx++} OR (i.iqs_score IS NULL AND i.parameters ? '__agent_parameters'))`;
    sqlParams.push(parseInt(iqsMax));
    filters.iqsMax = parseInt(iqsMax);
  }

  const csatValues = searchParams.getAll('csat');
  if (csatValues.length) {
    extraWhere += ` AND c.csat_score = ANY($${paramIdx++})`;
    sqlParams.push(csatValues.map(Number));
    filters.csat = csatValues;
  }

  // param_fail: a PascalCase key like 'Accuracy' — filter to chats where that param scored false.
  // v4 nests params under __agent_parameters; legacy v3 rows store them at the top level.
  // Compare score as TEXT — a `::boolean` cast raises on v4's 0.5 half-scores and 500s the request.
  const paramFail = searchParams.get('param_fail');
  if (paramFail && PASCAL_TO_DB[paramFail]) {
    const dbKey = PASCAL_TO_DB[paramFail];
    extraWhere += ` AND COALESCE(i.parameters->'__agent_parameters'->'${dbKey}', i.parameters->'${dbKey}')->>'score' = 'false'`;
    filters.paramFail = paramFail;
  }

  if (searchParams.get('compliance') === 'failed') {
    extraWhere += ` AND ${chatComplianceFailedSql('i')}`;
    filters.complianceFailed = 'true';
  }

  // Status filter (e.g. 'reopened')
  const statusParam = searchParams.get('status');
  if (statusParam) {
    extraWhere += ` AND i.status = $${paramIdx++}`;
    sqlParams.push(statusParam);
    filters.status = statusParam;
  }

  // Agent / Interaction filter: bot_only | all | human_only | has_calls (default: human_only)
  const agentFilter = searchParams.get('agent_filter') || 'human_only';
  if (agentFilter === 'human_only') {
    extraWhere += ` AND (a.name IS NULL OR a.name NOT IN (${BOT_AGENT_NAMES_SQL})) AND (c.agent_id IS NULL OR c.agent_id NOT IN (${BOT_AGENT_IDS_SQL}))`;
    filters.agentFilter = 'human_only';
  } else if (agentFilter === 'bot_only') {
    extraWhere += ` AND (a.name IN (${BOT_AGENT_NAMES_SQL}) OR c.agent_id IN (${BOT_AGENT_IDS_SQL}))`;
    filters.agentFilter = 'bot_only';
  } else if (agentFilter === 'has_calls') {
    extraWhere += ` AND EXISTS (
      SELECT 1 FROM call_recordings cr
      WHERE cr.chat_id = c.id
         OR (
           c.contact_id IS NOT NULL 
           AND cr.contact_id = c.contact_id 
           AND cr.called_at IS NOT NULL
           AND (c.started_at IS NULL OR cr.called_at >= c.started_at)
           AND (c.closed_at IS NULL OR cr.called_at <= c.closed_at)
         )
    )`;
    filters.agentFilter = 'has_calls';
  } else {
    filters.agentFilter = 'all';
  }

  // Has calls explicit filter: has_calls | no_calls | all
  const hasCallsParam = searchParams.get('has_calls') || searchParams.get('call_filter');
  if (hasCallsParam === 'has_calls' || hasCallsParam === 'true' || hasCallsParam === 'yes') {
    extraWhere += ` AND EXISTS (
      SELECT 1 FROM call_recordings cr
      WHERE cr.chat_id = c.id
         OR (
           c.contact_id IS NOT NULL 
           AND cr.contact_id = c.contact_id 
           AND cr.called_at IS NOT NULL
           AND (c.started_at IS NULL OR cr.called_at >= c.started_at)
           AND (c.closed_at IS NULL OR cr.called_at <= c.closed_at)
         )
    )`;
    filters.hasCalls = 'has_calls';
  } else if (hasCallsParam === 'no_calls' || hasCallsParam === 'false' || hasCallsParam === 'no') {
    extraWhere += ` AND NOT EXISTS (
      SELECT 1 FROM call_recordings cr
      WHERE cr.chat_id = c.id
         OR (
           c.contact_id IS NOT NULL 
           AND cr.contact_id = c.contact_id 
           AND cr.called_at IS NOT NULL
           AND (c.started_at IS NULL OR cr.called_at >= c.started_at)
           AND (c.closed_at IS NULL OR cr.called_at <= c.closed_at)
         )
    )`;
    filters.hasCalls = 'no_calls';
  }


  const page  = Math.max(1, parseInt(searchParams.get('page')  ?? '1'));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '50')));
  const offset = (page - 1) * limit;


  log.info(ROUTE, 'query-plan', {
    role, email,
    reviewedMode,
    effectiveDispositions,
    extraWhere,
    sqlParams: JSON.stringify(sqlParams),
  });

  const t0 = Date.now();

  // Count query (needs LEFT JOIN agents to support include_robylon filter on agent name)
  const countPromise = query<{ total: string }>(
    `SELECT COUNT(*) AS total
     FROM conversations c
     JOIN iqs_scores i ON i.chat_id = c.id
     LEFT JOIN agents a ON a.id = c.agent_id
     WHERE ${baseWhere}${extraWhere}`,
    [...sqlParams]
  );

  // Data query: push limit & offset parameters dynamically
  const limitIdx = paramIdx++;
  sqlParams.push(limit);
  const offsetIdx = paramIdx++;
  sqlParams.push(offset);

  const rowsPromise = query<{
    chat_id: string;
    agent_id: number | null;
    agent_name: string | null;
    iqs_score: string | null;
    call_iqs_score: string | null;
    closed_at: string;
    disposition: string;
    sub_disposition: string | null;
    csat_score: string | null;
    parameters: any;
    mobile_number: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
    review_note: string | null;
    status: string;
    contact_id: number | null;
    started_at: string | null;
    conversation_type: string | null;
    qa_name: string | null;
  }>(
    `SELECT c.id AS chat_id, c.agent_id, a.name AS agent_name,
            i.iqs_score, i.call_iqs_score, c.closed_at,
            c.tags->>'disposition'     AS disposition,
            c.tags->>'sub_disposition' AS sub_disposition,
            c.csat_score, i.parameters,
            ct.phone AS mobile_number,
            i.reviewed_by, i.reviewed_at, i.review_note, i.status,
            c.contact_id, c.started_at, c.conversation_type, a.qa_name
     FROM conversations c
     JOIN iqs_scores i ON i.chat_id = c.id
     LEFT JOIN agents a ON a.id = c.agent_id
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     WHERE ${baseWhere}${extraWhere}
     ORDER BY ${reviewedMode ? 'COALESCE(i.reviewed_at, i.scored_at) DESC' : 'i.scored_at DESC'}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    sqlParams
  );
  const [countRows, rows] = await Promise.all([countPromise, rowsPromise]);
  const total = parseInt(countRows[0]?.total ?? '0');

  log.info(ROUTE, 'query', {
    total, page, limit,
    dispositionCount: effectiveDispositions.length,
    durationMs: Date.now() - t0,
    ...filters,
  });

  // Query call recordings for these chats to check transcript statuses
  const chatIds = rows.map(r => r.chat_id);
  const contactIds = rows.map(r => r.contact_id).filter(Boolean);
  let callRecordings: any[] = [];
  if (chatIds.length > 0) {
    const sql = `
      SELECT id, chat_id, contact_id, called_at, recording_url,
             -- a transcript is about 13 KB and only "is there one" is asked below
             CASE jsonb_typeof(transcript) WHEN 'array' THEN CASE WHEN jsonb_array_length(transcript) > 0 THEN '[1]'::jsonb END WHEN 'string' THEN transcript END AS transcript
      FROM call_recordings
      WHERE chat_id = ANY($1)
         ${contactIds.length > 0 ? `OR contact_id = ANY($2)` : ''}
    `;
    const params = contactIds.length > 0 ? [chatIds, contactIds] : [chatIds];
    try {
      callRecordings = await query<any>(sql, params);
    } catch (e) {
      console.error('[chats-to-review] Failed to fetch call recordings for status check', e);
    }
  }

  // 3-stage lookup mapper to check call transcript status
  const getCallInfo = (chatId: string, contactId: number | null, startedAtStr: string | null, closedAtStr: string | null) => {
    const matched = callRecordings.filter(rec => {
      // Direct foreign key match takes precedence over timeframe heuristics
      if (rec.chat_id === chatId) return true;

      const calledAt = rec.called_at ? new Date(rec.called_at).getTime() : null;
      if (!calledAt) return false;
      const startedAt = startedAtStr ? new Date(startedAtStr).getTime() : 0;
      const closedAt = closedAtStr ? new Date(closedAtStr).getTime() : Date.now();
      
      // Strict timeframe: fallback contact matching must fall within chat window
      if (calledAt < startedAt || calledAt > closedAt) return false;

      if (contactId && rec.contact_id === contactId) return true;
      return false;
    });

    if (matched.length === 0) {
      return { status: 'no_call' as const, label: 'No Call' };
    }

    const hasUntranscribed = matched.some(rec => {
      let isTranscribed = false;
      if (rec.transcript) {
        try {
          const parsed = typeof rec.transcript === 'string' ? JSON.parse(rec.transcript) : rec.transcript;
          isTranscribed = Array.isArray(parsed) && parsed.length > 0;
        } catch {}
      }
      return !isTranscribed && rec.recording_url;
    });

    if (hasUntranscribed) {
      return { status: 'pending' as const, label: 'Pending Transcription' };
    } else {
      return { status: 'transcribed' as const, label: 'Transcribed' };
    }
  };



  const qa = { email, name: qaName(config, email), topics: qaTopics(config, email) };
  const chats: ChatToReviewRow[] = rows.map(r => {
    let params = r.parameters ?? {};
    if (typeof params === 'string') { try { params = JSON.parse(params); } catch { params = {}; } }

    const failedParams: string[] = [];
    const safeAgentParams = params.__agent_parameters || params;
    for (const [dbKey, val] of Object.entries(safeAgentParams) as [string, any][]) {
      if (dbKey.startsWith('__')) continue;
      if (val?.score === false) {
        const pascal = ALL_DB_KEY_TO_PASCAL[dbKey];
        if (pascal) failedParams.push(pascal);
      }
    }

    const callInfo = getCallInfo(r.chat_id, r.contact_id, r.started_at, r.closed_at);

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
      callTranscriptStatus: callInfo.status,
      callTranscriptLabel: callInfo.label,
      closedAt:       r.closed_at,
      disposition:    r.disposition,
      subDisposition: r.sub_disposition,
      csatScore:      r.csat_score ? parseInt(r.csat_score) : null,
      mobileNumber:   r.mobile_number ?? null,
      parameters:     params,
      failedParams,
      reviewedBy:     r.reviewed_by ?? null,
      reviewedAt:     r.reviewed_at ?? null,
      reviewNote:     r.review_note ?? null,
      status:         r.status,
      conversationType: r.conversation_type as any,
      gates:          params.__gates || params.gates || null,
      canReopen:      role !== 'quality' || qaMayReopen(qa, { disposition: r.disposition, reviewedBy: r.reviewed_by, agentQaName: r.qa_name }),
    };
  });

  return NextResponse.json({ chats, total });
});
