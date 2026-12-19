import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-guard';
import { readConfig } from '@/lib/config';
import { query } from '@/lib/cx/db';
import { BOT_AGENT_IDS_SQL, BOT_AGENT_NAMES_SQL } from '@/lib/cx/bots';
import { log, withLogging } from '@/lib/log';
import { extractDurationFromTranscript } from '@/lib/call-quality';
import { reviewThreshold } from '@/lib/quality-thresholds';
import { isJunkDisposition } from '@/lib/quality';

const ROUTE = 'cx/qa/calls-to-review';

export interface CallToReviewRow {
  callId:                 string;
  chatId:                 string | null;
  agentName:              string;
  iqsScore:               number | null;
  verdict:                string;
  calledAt:               string;
  disposition:            string;
  subDisposition:         string | null;
  durationSeconds:        number | null;
  language:               string | null;
  interruptionCount:      number;
  deadAirCount:           number;
  reviewedBy:             string | null;
  reviewedAt:             string | null;
  reviewNote:             string | null;
  status:                 string;
  gates:                  any;
  iqsScores:              any;
  mobileNumber:           string | null;
}

export const GET = withLogging(ROUTE, async (req: NextRequest) => {
  const { session, response } = await requireRole(['quality', 'admin']);
  if (response) return response;
  const role  = (session.user as any).role as string;
  const email = ((session.user as any).email || '') as string;

  const { searchParams } = new URL(req.url);
  log.info(ROUTE, 'params', { raw: req.url.split('?')[1] ?? '' });

  // Resolve dispositions — admin sees ALL dispositions (unscoped), QA sees assigned (except Manorathi sees all)
  const config = await readConfig();
  let dispositions: string[] = [];
  const map = config.qaDispositionMap ?? [];
  const qaEntry = map.find(e => e.email.toLowerCase() === email.toLowerCase());

  const configUser = config.users.find((u: any) => (u.email || u.username || '').toLowerCase() === email.toLowerCase());
  const userDisps = qaEntry?.dispositions ?? configUser?.assignedDispositions;

  if (role === 'quality') {
    dispositions = userDisps ?? [];
  } else if (role === 'admin') {
    const rows = await query<{ d: string }>(
      `SELECT DISTINCT call_disposition AS d FROM call_recordings
       WHERE called_at >= NOW() - INTERVAL '60 days'
         AND call_disposition IS NOT NULL AND call_disposition != ''
       LIMIT 100`
    );
    dispositions = rows.map(r => r.d);
  } else {
    return NextResponse.json({ calls: [], total: 0 });
  }

  const explicit = searchParams.getAll('disposition');
  if (explicit.length) {
    dispositions = explicit.filter(d => dispositions.includes(d));
  }

  const callId = searchParams.get('call_id');
  const hasCallId = Boolean(callId && callId.trim());

  const mobile = searchParams.get('mobile') || searchParams.get('phone') || searchParams.get('mobile_number');
  const cleanMobile = mobile ? mobile.replace(/\D/g, '') : '';
  const hasMobile = Boolean(cleanMobile);

  const isDirectLookup = hasCallId || hasMobile;

  if (!dispositions.length && !isDirectLookup) {
    log.warn(ROUTE, 'no dispositions assigned to QA', { email, role });
    return NextResponse.json({ calls: [], total: 0 });
  }

  // Reviewed vs pending mode
  const reviewedMode = searchParams.get('reviewed') === 'true';

  // Optional narrowing by one or more dispositions within the QA's set
  const dispositionFilters = searchParams.getAll('disposition_filter').filter(d => dispositions.includes(d));
  const effectiveDispositions = dispositionFilters.length ? dispositionFilters : dispositions;

  // Build dynamic WHERE clauses
  const sqlParams: unknown[] = [];
  let paramIdx = 1;
  let baseWhere = '';

  if (!isDirectLookup) {
    if (role === 'admin') {
      sqlParams.push(effectiveDispositions);
      const dispParam = paramIdx++;
      baseWhere = reviewedMode
        ? `ce.status = 'reviewed' AND (EXISTS (SELECT 1 FROM unnest($${dispParam}::text[]) d WHERE LOWER(cr.call_disposition) = LOWER(d)) OR ce.reviewed_by IS NOT NULL)`
        : `EXISTS (SELECT 1 FROM unnest($${dispParam}::text[]) d WHERE LOWER(cr.call_disposition) = LOWER(d)) AND ce.status IN ('pending', 'reopened') AND ce.iqs_percent IS NOT NULL AND (ce.iqs_percent <= ${reviewThreshold(config, 'call')} OR ce.verdict = 'FAILED_CRITICAL' OR (ce.borderline_items IS NOT NULL AND ce.borderline_items::text NOT IN ('[]', 'null', ''))) AND (a.status IS NULL OR a.status != 'inactive')`;
    } else {
      sqlParams.push(effectiveDispositions);
      const dispParam = paramIdx++;
      if (reviewedMode) {
        const emailIdx = paramIdx++;
        sqlParams.push(email.toLowerCase());
        baseWhere = `ce.status = 'reviewed' AND (EXISTS (SELECT 1 FROM unnest($${dispParam}::text[]) d WHERE LOWER(cr.call_disposition) = LOWER(d)) OR LOWER(COALESCE(ce.reviewed_by, '')) = $${emailIdx})`;
      } else {
        baseWhere = `EXISTS (SELECT 1 FROM unnest($${dispParam}::text[]) d WHERE LOWER(cr.call_disposition) = LOWER(d)) AND ce.status IN ('pending', 'reopened') AND ce.iqs_percent IS NOT NULL AND (ce.iqs_percent <= ${reviewThreshold(config, 'call')} OR ce.verdict = 'FAILED_CRITICAL' OR (ce.borderline_items IS NOT NULL AND ce.borderline_items::text NOT IN ('[]', 'null', ''))) AND (a.status IS NULL OR a.status != 'inactive')`;
      }
    }
  } else {
    // When searching directly by mobile number or call ID, match ALL calls across statuses, agents, and dispositions
    baseWhere = '1=1';
  }

  let extraWhere = '';
  const filters: Record<string, unknown> = {};

  if (isDirectLookup && dispositionFilters.length > 0) {
    const pIdx = paramIdx++;
    extraWhere += ` AND EXISTS (SELECT 1 FROM unnest($${pIdx}::text[]) d WHERE LOWER(cr.call_disposition) = LOWER(d))`;
    sqlParams.push(dispositionFilters);
  }

  if (hasCallId && callId) {
    const pIdx = paramIdx++;
    extraWhere += ` AND (ce.call_id LIKE $${pIdx} OR ce.chat_id LIKE $${pIdx})`;
    sqlParams.push(`%${callId.trim()}%`);
    filters.callId = callId.trim();
  }

  if (hasMobile) {
    const pIdx = paramIdx++;
    const noLeadingZero = cleanMobile.replace(/^0+/, '') || cleanMobile;
    extraWhere += ` AND (ct_cr.phone LIKE $${pIdx} OR ct_c.phone LIKE $${pIdx} OR c.phone_number LIKE $${pIdx})`;
    sqlParams.push(`%${noLeadingZero}%`);
    filters.mobile = noLeadingZero;
  }

  const subDispos = searchParams.getAll('sub_disposition');
  if (subDispos.length) {
    extraWhere += ` AND cr.call_sub_disposition = ANY($${paramIdx++})`;
    sqlParams.push(subDispos);
    filters.subDispo = subDispos;
  }

  // Dates handling (IST)
  const from = searchParams.get('from');
  if (from) {
    const fromDate = new Date(from + 'T00:00:00+05:30');
    if (!isNaN(fromDate.getTime())) {
      const fromUTC = fromDate.toISOString();
      extraWhere += ` AND cr.called_at >= $${paramIdx++}`;
      sqlParams.push(fromUTC);
      filters.from = from;
    }
  }

  const to = searchParams.get('to');
  if (to) {
    const toDate = new Date(to + 'T23:59:59+05:30');
    if (!isNaN(toDate.getTime())) {
      const toUTC = toDate.toISOString();
      extraWhere += ` AND cr.called_at <= $${paramIdx++}`;
      sqlParams.push(toUTC);
      filters.to = to;
    }
  }

  const iqsMin = searchParams.get('iqs_min');
  if (iqsMin) {
    extraWhere += ` AND ce.iqs_percent >= $${paramIdx++}`;
    sqlParams.push(parseInt(iqsMin));
    filters.iqsMin = parseInt(iqsMin);
  }

  const iqsMax = searchParams.get('iqs_max');
  if (iqsMax !== null && iqsMax !== '') {
    extraWhere += ` AND ce.iqs_percent <= $${paramIdx++}`;
    sqlParams.push(parseInt(iqsMax));
    filters.iqsMax = parseInt(iqsMax);
  }

  // Status filter (e.g. 'reopened')
  const statusParam = searchParams.get('status');
  if (statusParam) {
    extraWhere += ` AND ce.status = $${paramIdx++}`;
    sqlParams.push(statusParam);
    filters.status = statusParam;
  }

  // Agent / Interaction filter: all | human_only (default: human_only for QA if applicable or 'all')
  const agentFilter = searchParams.get('agent_filter') || 'all';
  if (agentFilter === 'human_only') {
    extraWhere += ` AND (a.name IS NULL OR a.name NOT IN (${BOT_AGENT_NAMES_SQL})) AND (ce.agent_id IS NULL OR ce.agent_id NOT IN (${BOT_AGENT_IDS_SQL}))`;
    filters.agentFilter = 'human_only';
  }

  const page  = Math.max(1, parseInt(searchParams.get('page')  ?? '1'));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '50')));
  const offset = (page - 1) * limit;

  const dataSqlParams = [...sqlParams, limit, offset];
  const limitParamIdx = paramIdx++;
  const offsetParamIdx = paramIdx++;

  // Count and data queries in parallel
  const [countRows, rows] = await Promise.all([
    query<{ total: string }>(
      `SELECT COUNT(*) AS total
       FROM call_evaluations ce
       JOIN call_recordings cr ON cr.id = ce.call_id
       LEFT JOIN conversations c ON c.id = COALESCE(ce.chat_id, cr.chat_id)
       LEFT JOIN agents a ON a.id = ce.agent_id
       LEFT JOIN contacts ct_cr ON ct_cr.id = cr.contact_id
       LEFT JOIN contacts ct_c ON ct_c.id = c.contact_id
       WHERE ${baseWhere}${extraWhere}`,
      sqlParams
    ),
    query<any>(
      `SELECT ce.call_id, COALESCE(ce.chat_id, cr.chat_id) as chat_id, COALESCE(a.name, 'Unknown') as agent_name,
              ce.iqs_percent, ce.verdict, cr.called_at, cr.call_disposition, cr.call_sub_disposition,
              cr.duration_seconds, cr.transcript, cr.language, cr.interruption_count, cr.dead_air_count,
              ce.reviewed_by, ce.reviewed_at, ce.review_note, ce.status, ce.gates, ce.iqs_scores,
              c.tags AS chat_tags,
              COALESCE(ct_cr.phone, ct_c.phone, c.phone_number) AS mobile_number
       FROM call_evaluations ce
       JOIN call_recordings cr ON cr.id = ce.call_id
       LEFT JOIN conversations c ON c.id = COALESCE(ce.chat_id, cr.chat_id)
       LEFT JOIN agents a ON a.id = ce.agent_id
       LEFT JOIN contacts ct_cr ON ct_cr.id = cr.contact_id
       LEFT JOIN contacts ct_c ON ct_c.id = c.contact_id
       WHERE ${baseWhere}${extraWhere}
       ORDER BY cr.called_at DESC NULLS LAST, ${reviewedMode ? 'ce.reviewed_at DESC NULLS LAST' : 'ce.scored_at DESC NULLS LAST'}
       LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
      dataSqlParams
    ),
  ]);
  const total = parseInt(countRows[0]?.total ?? '0');

  const calls: CallToReviewRow[] = rows.map(r => {
    let dur = r.duration_seconds && r.duration_seconds > 0 ? Number(r.duration_seconds) : null;
    if (dur === null && r.transcript) {
      dur = extractDurationFromTranscript(r.transcript);
      if (dur !== null && r.call_id) {
        // Asynchronously self-heal call_recordings so future queries have it cached
        query(
          `UPDATE call_recordings SET duration_seconds = $1 WHERE id = $2 AND (duration_seconds IS NULL OR duration_seconds <= 0)`,
          [dur, r.call_id]
        ).catch(() => {});
      }
    }
    const isJunk = isJunkDisposition(r.call_disposition, r.call_sub_disposition) || isJunkDisposition(r.chat_tags);
    return {
      callId:                 r.call_id,
      chatId:                 r.chat_id,
      agentName:              r.agent_name,
      iqsScore:               isJunk ? null : (r.iqs_percent ? Math.round(parseFloat(r.iqs_percent)) : null),
      verdict:                isJunk ? 'NOT_SCOREABLE' : r.verdict,
      calledAt:               r.called_at,
      disposition:            r.call_disposition,
      subDisposition:         r.call_sub_disposition,
      durationSeconds:        dur,
      language:               r.language,
      interruptionCount:      r.interruption_count || 0,
      deadAirCount:           r.dead_air_count || 0,
      reviewedBy:             r.reviewed_by,
      reviewedAt:             r.reviewed_at,
      reviewNote:             r.review_note,
      status:                 r.status,
      gates:                  r.gates,
      iqsScores:              r.iqs_scores,
      mobileNumber:           r.mobile_number || null,
    };
  });

  return NextResponse.json({ calls, total });
});
