import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { query } from '@/lib/cx/db';
import { BOT_AGENT_NAMES_SQL } from '@/lib/cx/bots';
import { getAgentNamesByTL } from '@/lib/robylon/db';
import { readConfig } from '@/lib/config';
import { getWeekStart, getLast8Weeks } from '@/lib/cx/week';
import { PARAM_ORDER, PARAM_NAMES, WEIGHTS, calculateWeightedOverallIQS, extractPooledParams } from '@/lib/quality';
import { PASCAL_TO_DB, ALL_DB_KEY_TO_PASCAL } from '@/lib/param-keys';
import { canonicalizePcgRmName } from '@/lib/pcg/canonical-names';

// ── Param definitions (mirrors team-analytics) ─────────────────────────────────
export const PARAM_DEFS = PARAM_ORDER.map(p => ({
  key: PASCAL_TO_DB[p] || p.toLowerCase(),
  label: PARAM_NAMES[p] ?? p,
  weight: Math.round((WEIGHTS[p] ?? 0) * 100),
}));

export const normKey = (k: string) => {
  const pascal = ALL_DB_KEY_TO_PASCAL[k] ?? (PASCAL_TO_DB[k] ? k : undefined);
  return pascal ? (PASCAL_TO_DB[pascal] ?? k) : k;
};

// ── Date range ─────────────────────────────────────────────────────────────────
function getDateRange(period: string, from?: string | null, to?: string | null) {
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (period === '7') return { dateFrom: fmt(new Date(today.getTime() - 6 * 86400_000)), dateTo: fmt(today) };
  if (period === 'custom' && from && to) return { dateFrom: from, dateTo: to };
  return { dateFrom: fmt(new Date(today.getTime() - 29 * 86400_000)), dateTo: fmt(today) };
}

// ── WoW window: trailing 5 ISO weeks (always relative to today) ───────────────
function getWowWindow() {
  const currentWeek = getWeekStart();
  const last4 = getLast8Weeks().slice(0, 4).reverse();
  const weeks = [...last4, currentWeek];
  const d = new Date(currentWeek + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 7);
  return { wowFrom: weeks[0], wowTo: d.toISOString().slice(0, 10), weeks };
}

// ── Shared SQL fragments ───────────────────────────────────────────────────────
const CHAT_SUMMARY_SELECT = `
  ROUND(COUNT(CASE WHEN c.csat_label='good' THEN 1 END)::numeric
        / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL THEN 1 END),0)*100,1)::float AS csat_pct,
  ROUND(AVG(s.iqs_score)::numeric,1)::float AS iqs,
  COUNT(c.id)::int AS volume
`;

// v4 nests the human-leg params under __agent_parameters; legacy rows keep them at the
// top level. Iterate whichever container exists so both generations aggregate — without
// the COALESCE, a v4 row yields only __-prefixed keys and every pass rate comes back null.
// Exported so the sibling ai/ route reuses the exact same fragment instead of re-declaring
// a subtly different one (which is how it silently drifted onto v3-only behaviour before).
export const CHAT_PARAM_LATERAL = `
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN s.parameters::text LIKE '{%'
         THEN COALESCE(s.parameters::jsonb->'__agent_parameters', s.parameters::jsonb)
         ELSE '{}'::jsonb END
  ) AS p(key, val)
`;

export const CALL_PARAM_LATERAL = `
  CROSS JOIN LATERAL jsonb_each(
    CASE
      WHEN ce.iqs_scores::text LIKE '{%' THEN ce.iqs_scores::jsonb
      WHEN s.call_parameters::text LIKE '{%' THEN s.call_parameters::jsonb
      ELSE '{}'::jsonb
    END
  ) AS p(key, val)
`;

// Pass rate with half credit: v4 stores 0.5 for partial passes — count it as 0.5 toward
// the numerator instead of an outright fail. Score compared as text only, never cast to
// boolean: that cast raises on v4's 0.5 half-scores and 500s the request.
export const PASS_RATE_SELECT = `
  p.key AS param_key,
  ROUND(SUM(CASE WHEN p.val->>'score' IN ('true','1','Yes') THEN 1 WHEN p.val->>'score' IN ('0.5','Half') THEN 0.5 ELSE 0 END)::numeric
        / NULLIF(COUNT(*) FILTER (WHERE p.val->>'score' IS NOT NULL AND p.val->>'score' NOT IN ('null','')),0)*100,1)::float AS pass_rate
`;

// ── Build WoW data ─────────────────────────────────────────────────────────────
function buildWow(
  sumRows: { week_start: string; csat_pct: number | null; iqs: number | null; volume: number }[],
  paramRows: { week_start: string; param_key: string; pass_rate: number | null }[],
  weeks: string[],
  isChat = false,
) {
  const sumMap = new Map(sumRows.map(r => [r.week_start, r]));
  const paramMap = new Map<string, Record<string, number | null>>();
  for (const r of paramRows) {
    const k = normKey(r.param_key);
    if (!paramMap.has(r.week_start)) paramMap.set(r.week_start, {});
    const pm = paramMap.get(r.week_start)!;
    if (pm[k] == null) pm[k] = r.pass_rate;
  }
  return weeks.map(w => {
    const s = sumMap.get(w);
    const pm = paramMap.get(w) ?? {};
    const weightedIqs = isChat
      ? (s?.iqs ?? calculateWeightedOverallIQS(pm, 'human', { roundDecimals: 1 }))
      : (s?.iqs ?? null);
    return { week_start: w, csat_pct: s?.csat_pct ?? null, iqs: weightedIqs, volume: s?.volume ?? 0, params: pm };
  });
}

// ── Build category tree ────────────────────────────────────────────────────────
interface FlatCatRow {
  disposition: string;
  sub_disposition: string | null;
  iqs: number | null;
  csat_pct: number | null;
  volume: number;
  resolution_seconds?: number | null;
}

interface CatSub {
  sub_disposition: string;
  chats_iqs: number | null; chats_csat_pct: number | null; chats_volume: number; chats_resolution_seconds: number | null;
  calls_iqs: number | null; calls_csat_pct: number | null; calls_volume: number;
  emails_iqs: number | null; emails_csat_pct: number | null; emails_volume: number;
}

export interface CatRow {
  disposition: string;
  chats_iqs: number | null; chats_csat_pct: number | null; chats_volume: number; chats_resolution_seconds: number | null;
  calls_iqs: number | null; calls_csat_pct: number | null; calls_volume: number;
  emails_iqs: number | null; emails_csat_pct: number | null; emails_volume: number;
  subs: CatSub[];
}

function buildCategories(
  chatParents: FlatCatRow[],
  chatSubs: FlatCatRow[],
  callParents: FlatCatRow[],
  callSubs: FlatCatRow[],
  emailParents: FlatCatRow[] = [],
): CatRow[] {
  const map = new Map<string, CatRow>();

  for (const r of chatParents) {
    map.set(r.disposition, {
      disposition: r.disposition,
      chats_iqs: r.iqs, chats_csat_pct: r.csat_pct ?? null, chats_volume: r.volume,
      chats_resolution_seconds: r.resolution_seconds ?? null,
      calls_iqs: null, calls_csat_pct: null, calls_volume: 0,
      emails_iqs: null, emails_csat_pct: null, emails_volume: 0,
      subs: [],
    });
  }
  for (const r of callParents) {
    if (!map.has(r.disposition)) {
      map.set(r.disposition, {
        disposition: r.disposition,
        chats_iqs: null, chats_csat_pct: null, chats_volume: 0, chats_resolution_seconds: null,
        calls_iqs: r.iqs, calls_csat_pct: r.csat_pct ?? null, calls_volume: r.volume,
        emails_iqs: null, emails_csat_pct: null, emails_volume: 0,
        subs: [],
      });
    } else {
      const p = map.get(r.disposition)!;
      p.calls_iqs = r.iqs; p.calls_csat_pct = r.csat_pct ?? null; p.calls_volume = r.volume;
    }
  }
  for (const r of emailParents) {
    if (!map.has(r.disposition)) {
      map.set(r.disposition, {
        disposition: r.disposition,
        chats_iqs: null, chats_csat_pct: null, chats_volume: 0, chats_resolution_seconds: null,
        calls_iqs: null, calls_csat_pct: null, calls_volume: 0,
        emails_iqs: r.iqs, emails_csat_pct: r.csat_pct ?? null, emails_volume: r.volume,
        subs: [],
      });
    } else {
      const p = map.get(r.disposition)!;
      p.emails_iqs = r.iqs; p.emails_csat_pct = r.csat_pct ?? null; p.emails_volume = r.volume;
    }
  }

  const chatSubMap = new Map<string, Map<string, FlatCatRow>>();
  const callSubMap = new Map<string, Map<string, FlatCatRow>>();
  for (const r of chatSubs) {
    if (r.sub_disposition) {
      if (!chatSubMap.has(r.disposition)) chatSubMap.set(r.disposition, new Map());
      chatSubMap.get(r.disposition)!.set(r.sub_disposition, r);
    }
  }
  for (const r of callSubs) {
    if (r.sub_disposition) {
      if (!callSubMap.has(r.disposition)) callSubMap.set(r.disposition, new Map());
      callSubMap.get(r.disposition)!.set(r.sub_disposition, r);
    }
  }

  for (const [disp, parent] of map.entries()) {
    const cs = chatSubMap.get(disp) ?? new Map<string, FlatCatRow>();
    const ls = callSubMap.get(disp) ?? new Map<string, FlatCatRow>();
    const subNames = new Set([...cs.keys(), ...ls.keys()]);
    parent.subs = Array.from(subNames).map(n => ({
      sub_disposition: n,
      chats_iqs: cs.get(n)?.iqs ?? null,
      chats_csat_pct: cs.get(n)?.csat_pct ?? null,
      chats_volume: cs.get(n)?.volume ?? 0,
      chats_resolution_seconds: cs.get(n)?.resolution_seconds ?? null,
      calls_iqs: ls.get(n)?.iqs ?? null,
      calls_csat_pct: ls.get(n)?.csat_pct ?? null,
      calls_volume: ls.get(n)?.volume ?? 0,
      emails_iqs: null,
      emails_csat_pct: null,
      emails_volume: 0,
    })).sort((a, b) => (b.chats_volume + b.calls_volume) - (a.chats_volume + a.calls_volume));
  }

  return Array.from(map.values()).sort((a, b) => (b.chats_volume + b.calls_volume + b.emails_volume) - (a.chats_volume + a.calls_volume + a.emails_volume));
}

// In-memory cache for department averages (TTL: 5 minutes)
const cxAverageCache = new Map<string, { data: { cxChatRows: any[]; cxCallRows: any[]; cxEmailRows: any[] }; expiry: number }>();

async function getCachedCxAverages(dateFrom: string, dateTo: string) {
  const cacheKey = `${dateFrom}_${dateTo}`;
  const hit = cxAverageCache.get(cacheKey);
  if (hit && hit.expiry > Date.now()) {
    return hit.data;
  }
  const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);

  const [cxChatRows, cxCallRows, cxEmailRows] = await Promise.all([
    safe(query<{ csat_pct: number | null; iqs: number | null; volume: number; agents: number }>(`
      SELECT ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(AVG(s.iqs_score) FILTER (WHERE c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             COUNT(c.id)::int AS volume, COUNT(DISTINCT a.id)::int AS agents
      FROM conversations c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE c.closed_at::date >= $1 AND c.closed_at::date <= $2 AND a.name NOT IN (${BOT_AGENT_NAMES_SQL})
    `, [dateFrom, dateTo]), []),
    safe(query<{ csat_pct: number | null; iqs: number | null; volume: number; agents: number }>(`
      SELECT ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(AVG(COALESCE(ce.iqs_percent, s.call_iqs_score)) FILTER (
               WHERE (cr.call_disposition IS NULL OR cr.call_disposition NOT ILIKE '%junk%')
                 AND (cr.call_sub_disposition IS NULL OR cr.call_sub_disposition NOT ILIKE '%junk%')
                 AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
             )::numeric,1)::float AS iqs,
             COUNT(cr.id)::int AS volume, COUNT(DISTINCT a.id)::int AS agents
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      WHERE cr.called_at::date >= $1 AND cr.called_at::date <= $2 AND a.name NOT IN (${BOT_AGENT_NAMES_SQL})
    `, [dateFrom, dateTo]), []),
    safe(query<{ iqs: number | null; volume: number; agents: number }>(`
      SELECT ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (WHERE c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             COUNT(*)::int AS volume, COUNT(DISTINCT LOWER(TRIM(e.agent_name)))::int AS agents
      FROM email_reply_evaluations e
      LEFT JOIN email_conversations c ON c.id = e.ticket_id
      WHERE e.sent_at::date >= $1 AND e.sent_at::date <= $2
    `, [dateFrom, dateTo]), []),
  ]);

  const data = { cxChatRows, cxCallRows, cxEmailRows };
  cxAverageCache.set(cacheKey, { data, expiry: Date.now() + 5 * 60 * 1000 });
  return data;
}

// ── Handler ────────────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userAny = session.user as Record<string, string | undefined>;
  const email = (userAny.email ?? '').toLowerCase().trim();

  const { getUserByEmail } = await import('@/lib/users');
  const [dbUser, config] = await Promise.all([
    email ? getUserByEmail(email).catch(() => null) : Promise.resolve(null),
    readConfig(),
  ]);
  const configUser = (config.users as any[]).find(u => (u.email || u.username || '').toLowerCase() === email);
  const ownRole = dbUser?.role || configUser?.role || userAny.role || (userAny.isAdmin ? 'admin' : 'agent');
  const role = ownRole === 'quality' ? 'admin' : ownRole; // QA reads every team, like an admin

  if (role !== 'tl' && role !== 'admin' && role !== 'agent') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const period = searchParams.get('period') ?? '7';
  const { dateFrom, dateTo } = getDateRange(period, searchParams.get('from'), searchParams.get('to'));
  const { wowFrom, wowTo, weeks: wowWeeks } = getWowWindow();

  const requestedTL = searchParams.get('tl')?.trim();
  let tlAgentNames: string[];
  if (role === 'tl') {
    const tlAgentName = dbUser?.name || configUser?.agentName || email;
    tlAgentNames = await getAgentNamesByTL(tlAgentName);
  } else if (role === 'admin' && requestedTL) {
    tlAgentNames = await getAgentNamesByTL(requestedTL);
  } else if (role === 'agent') {
    let selfAgentName = dbUser?.name || configUser?.agentName;
    if (!selfAgentName && email) selfAgentName = email.split('@')[0];
    tlAgentNames = selfAgentName ? [selfAgentName] : [];
  } else {
    const rows = await query<{ name: string }>(`
      SELECT a.name
      FROM agents a
      LEFT JOIN conversations c ON c.agent_id = a.id AND c.closed_at >= NOW() - INTERVAL '60 days'
      WHERE a.status = 'active'
        AND a.name NOT IN (${BOT_AGENT_NAMES_SQL})
      GROUP BY a.name
      ORDER BY COUNT(c.id) DESC, a.name ASC
    `, []);
    tlAgentNames = rows.map(r => r.name);
    if (tlAgentNames.length === 0) {
      const fallback = await query<{ name: string }>(`SELECT name FROM agents WHERE status = 'active' ORDER BY name ASC`, []);
      tlAgentNames = fallback.map(r => r.name);
    }
  }

  if (tlAgentNames.length === 0) {
    return NextResponse.json({ agentName: null, agents: [], wowWeekStarts: wowWeeks, channels: { chats: null, calls: null, emails: null } });
  }

  const requestedAgent = searchParams.get('agent')?.trim();
  let agentName: string;
  if (role === 'agent') {
    agentName = tlAgentNames[0];
  } else if (requestedAgent) {
    // Case-insensitive match against existing tlAgentNames
    const match = tlAgentNames.find(n => n.toLowerCase().trim() === requestedAgent.toLowerCase());
    if (match) {
      agentName = match;
    } else if (role === 'admin') {
      agentName = requestedAgent;
    } else {
      return NextResponse.json({ error: 'Forbidden: agent not mapped to your team' }, { status: 403 });
    }
  } else {
    agentName = tlAgentNames[0];
  }

  // ── Queries: Run in controlled batches to protect Neon connection pool ─────────
  const safe = <T>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);

  // Department averages (cached 5 min)
  const cxPromise = getCachedCxAverages(dateFrom, dateTo);

  // Batch 1: Member Core (Emails, Chats, Calls)
  const [emailStatRows, chatStatRows, callStatRows] = await Promise.all([
    safe(query<{ csat_pct: number | null; iqs: number | null; volume: number }>(`
      SELECT ROUND(COUNT(CASE WHEN e.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN e.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (WHERE c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             COUNT(e.id)::int AS volume
      FROM email_reply_evaluations e
      LEFT JOIN email_conversations c ON c.id = e.ticket_id
      WHERE e.sent_at::date >= $1::date AND e.sent_at::date <= $2::date
        AND LOWER(TRIM(e.agent_name)) = LOWER(TRIM($3))
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<{ csat_pct: number | null; solvable_csat_pct?: number | null; unsolvable_csat_pct?: number | null; iqs: number | null; volume: number; parameters?: any }>(`
      SELECT ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(COUNT(CASE WHEN c.csat_bifurcation = 'solvable' AND (c.csat_label = 'good' OR c.csat_score = 5) THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_bifurcation = 'solvable' AND (c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5)) THEN 1 END),0)*100,1)::float AS solvable_csat_pct,
             ROUND(COUNT(CASE WHEN c.csat_bifurcation = 'unsolvable' AND (c.bifurcated_csat_label = 'good' OR (c.bifurcated_csat_label IS NULL AND (c.csat_label = 'good' OR c.csat_score = 5))) THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_bifurcation = 'unsolvable' AND (c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5)) THEN 1 END),0)*100,1)::float AS unsolvable_csat_pct,
             ROUND(AVG(s.iqs_score) FILTER (WHERE c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             COUNT(c.id)::int AS volume,
             jsonb_agg(s.parameters) FILTER (WHERE s.parameters IS NOT NULL AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')) AS parameters
      FROM conversations c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE c.closed_at::date >= $1 AND c.closed_at::date <= $2 AND a.name = $3
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<{ csat_pct: number | null; iqs: number | null; volume: number }>(`
      SELECT ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(AVG(COALESCE(ce.iqs_percent, s.call_iqs_score)) FILTER (
             WHERE (cr.call_disposition IS NULL OR cr.call_disposition NOT ILIKE '%junk%')
               AND (cr.call_sub_disposition IS NULL OR cr.call_sub_disposition NOT ILIKE '%junk%')
               AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
           )::numeric,1)::float AS iqs,
             COUNT(cr.id)::int AS volume
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      WHERE cr.called_at::date >= $1 AND cr.called_at::date <= $2 AND a.name = $3
    `, [dateFrom, dateTo, agentName]), []),
  ]);

  // Batch 2: Categories (Chats + Calls + Emails)
  const [chatParents, chatSubs, callParents, callSubs, emailParents] = await Promise.all([
    safe(query<FlatCatRow & { parameters?: any }>(`
      SELECT c.tags->>'disposition' AS disposition,
             ROUND(AVG(s.iqs_score) FILTER (WHERE c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             ROUND(COUNT(CASE WHEN c.csat_label = 'good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             COUNT(c.id)::int AS volume,
             ROUND(AVG(c.resolution_seconds)::numeric)::int AS resolution_seconds,
             jsonb_agg(s.parameters) FILTER (WHERE s.parameters IS NOT NULL AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')) AS parameters
      FROM conversations c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE c.closed_at::date >= $1 AND c.closed_at::date <= $2
        AND a.name = $3 AND c.tags->>'disposition' IS NOT NULL
      GROUP BY 1 ORDER BY COUNT(c.id) DESC
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<FlatCatRow & { parameters?: any }>(`
      SELECT c.tags->>'disposition' AS disposition,
             c.tags->>'sub_disposition' AS sub_disposition,
             ROUND(AVG(s.iqs_score) FILTER (WHERE c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             ROUND(COUNT(CASE WHEN c.csat_label = 'good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             COUNT(c.id)::int AS volume,
             ROUND(AVG(c.resolution_seconds)::numeric)::int AS resolution_seconds,
             jsonb_agg(s.parameters) FILTER (WHERE s.parameters IS NOT NULL AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')) AS parameters
      FROM conversations c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE c.closed_at::date >= $1 AND c.closed_at::date <= $2
        AND a.name = $3 AND c.tags->>'disposition' IS NOT NULL
        AND c.tags->>'sub_disposition' IS NOT NULL
      GROUP BY 1, 2 ORDER BY 1, COUNT(c.id) DESC
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<FlatCatRow>(`
      SELECT COALESCE(cr.call_disposition, c.tags->>'disposition') AS disposition,
             ROUND(AVG(COALESCE(ce.iqs_percent, s.call_iqs_score)) FILTER (
             WHERE (cr.call_disposition IS NULL OR cr.call_disposition NOT ILIKE '%junk%')
               AND (cr.call_sub_disposition IS NULL OR cr.call_sub_disposition NOT ILIKE '%junk%')
               AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
           )::numeric,1)::float AS iqs,
             ROUND(COUNT(CASE WHEN c.csat_label = 'good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             COUNT(cr.id)::int AS volume
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      WHERE cr.called_at::date >= $1 AND cr.called_at::date <= $2
        AND a.name = $3 AND COALESCE(cr.call_disposition, c.tags->>'disposition') IS NOT NULL
      GROUP BY 1 ORDER BY COUNT(cr.id) DESC
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<FlatCatRow>(`
      SELECT COALESCE(cr.call_disposition, c.tags->>'disposition') AS disposition,
             COALESCE(cr.call_sub_disposition, c.tags->>'sub_disposition') AS sub_disposition,
             ROUND(AVG(COALESCE(ce.iqs_percent, s.call_iqs_score)) FILTER (
             WHERE (cr.call_disposition IS NULL OR cr.call_disposition NOT ILIKE '%junk%')
               AND (cr.call_sub_disposition IS NULL OR cr.call_sub_disposition NOT ILIKE '%junk%')
               AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
           )::numeric,1)::float AS iqs,
             ROUND(COUNT(CASE WHEN c.csat_label = 'good' OR c.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             COUNT(cr.id)::int AS volume
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      WHERE cr.called_at::date >= $1 AND cr.called_at::date <= $2
        AND a.name = $3 AND COALESCE(cr.call_disposition, c.tags->>'disposition') IS NOT NULL
        AND COALESCE(cr.call_sub_disposition, c.tags->>'sub_disposition') IS NOT NULL
      GROUP BY 1, 2 ORDER BY 1, COUNT(cr.id) DESC
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<FlatCatRow>(`
      SELECT COALESCE(NULLIF(TRIM(c.intent_l1), ''), 'Other') AS disposition,
             ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (
               WHERE c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%'
             )::numeric, 1)::float AS iqs,
             ROUND(COUNT(CASE WHEN e.csat_score = 5 THEN 1 END)::numeric
                   / NULLIF(COUNT(CASE WHEN e.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             COUNT(e.id)::int AS volume
      FROM email_reply_evaluations e
      LEFT JOIN email_conversations c ON c.id = e.ticket_id
      WHERE e.sent_at::date >= $1::date AND e.sent_at::date <= $2::date
        AND LOWER(TRIM(e.agent_name)) = LOWER(TRIM($3))
      GROUP BY 1 ORDER BY COUNT(e.id) DESC
    `, [dateFrom, dateTo, agentName]), []),
  ]);

  // Batch 3: WoW & Parameters (Chats + Calls + Emails)
  const [chatWow, chatWowParams, chatPeriodParams, callWow, callWowParams, emailWow] = await Promise.all([
    safe(query<{ week_start: string; csat_pct: number | null; iqs: number | null; volume: number; parameters?: any }>(`
      SELECT date_trunc('week', c.closed_at)::date::text AS week_start,
             ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric /
                   NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(AVG(s.iqs_score) FILTER (WHERE c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')::numeric,1)::float AS iqs,
             COUNT(c.id)::int AS volume,
             jsonb_agg(s.parameters) FILTER (WHERE s.parameters IS NOT NULL AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')) AS parameters
      FROM conversations c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN iqs_scores s ON s.chat_id = c.id
      WHERE c.closed_at::date >= $1 AND c.closed_at::date < $2 AND a.name = $3
      GROUP BY 1 ORDER BY 1
    `, [wowFrom, wowTo, agentName]), []),

    safe(query<{ week_start: string; param_key: string; pass_rate: number | null }>(`
      SELECT date_trunc('week', c.closed_at)::date::text AS week_start,
             ${PASS_RATE_SELECT}
      FROM iqs_scores s
      JOIN conversations c ON c.id = s.chat_id
      JOIN agents a ON a.id = c.agent_id
      ${CHAT_PARAM_LATERAL}
      WHERE c.closed_at::date >= $1 AND c.closed_at::date < $2
        AND a.name = $3 AND s.parameters IS NOT NULL
        AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
        GROUP BY 1, 2 ORDER BY 1
    `, [wowFrom, wowTo, agentName]), []),

    safe(query<{ param_key: string; pass_rate: number | null }>(`
      SELECT ${PASS_RATE_SELECT}
      FROM iqs_scores s
      JOIN conversations c ON c.id = s.chat_id
      JOIN agents a ON a.id = c.agent_id
      ${CHAT_PARAM_LATERAL}
      WHERE c.closed_at::date >= $1 AND c.closed_at::date <= $2
        AND a.name = $3 AND s.parameters IS NOT NULL
        AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
      GROUP BY 1
    `, [dateFrom, dateTo, agentName]), []),

    safe(query<{ week_start: string; csat_pct: number | null; iqs: number | null; volume: number }>(`
      SELECT date_trunc('week', cr.called_at)::date::text AS week_start,
             ROUND(COUNT(CASE WHEN c.csat_label='good' OR c.csat_score = 5 THEN 1 END)::numeric /
                   NULLIF(COUNT(CASE WHEN c.csat_label IS NOT NULL OR c.csat_score IN (1,3,5) THEN 1 END),0)*100,1)::float AS csat_pct,
             ROUND(AVG(COALESCE(ce.iqs_percent, s.call_iqs_score)) FILTER (
             WHERE (cr.call_disposition IS NULL OR cr.call_disposition NOT ILIKE '%junk%')
               AND (cr.call_sub_disposition IS NULL OR cr.call_sub_disposition NOT ILIKE '%junk%')
               AND (c.tags IS NULL OR c.tags::text NOT ILIKE '%junk%')
           )::numeric,1)::float AS iqs,
             COUNT(cr.id)::int AS volume
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      WHERE cr.called_at::date >= $1 AND cr.called_at::date < $2 AND a.name = $3
      GROUP BY 1 ORDER BY 1
    `, [wowFrom, wowTo, agentName]), []),

    safe(query<{ week_start: string; param_key: string; pass_rate: number | null }>(`
      SELECT date_trunc('week', cr.called_at)::date::text AS week_start,
             ${PASS_RATE_SELECT}
      FROM call_recordings cr
      LEFT JOIN call_evaluations ce ON ce.call_id = cr.id
      LEFT JOIN iqs_scores s ON s.chat_id = cr.chat_id
      LEFT JOIN conversations c ON c.id = cr.chat_id
      JOIN agents a ON a.id = COALESCE(ce.agent_id, cr.agent_id, c.agent_id)
      ${CALL_PARAM_LATERAL}
      WHERE cr.called_at::date >= $1 AND cr.called_at::date < $2
        AND a.name = $3 AND (ce.iqs_scores IS NOT NULL OR s.call_parameters IS NOT NULL)
      GROUP BY 1, 2 ORDER BY 1
    `, [wowFrom, wowTo, agentName]), []),

    safe(query<{ week_start: string; csat_pct: number | null; iqs: number | null; volume: number }>(`
      SELECT date_trunc('week', e.sent_at)::date::text AS week_start,
             ROUND(COUNT(CASE WHEN e.csat_score = 5 THEN 1 END)::numeric /
                   NULLIF(COUNT(CASE WHEN e.csat_score IN (1,3,5) THEN 1 END), 0) * 100, 1)::float AS csat_pct,
             ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (
               WHERE c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%'
             )::numeric, 1)::float AS iqs,
             COUNT(e.id)::int AS volume
      FROM email_reply_evaluations e
      LEFT JOIN email_conversations c ON c.id = e.ticket_id
      WHERE e.sent_at::date >= $1::date AND e.sent_at::date < $2::date
        AND LOWER(TRIM(e.agent_name)) = LOWER(TRIM($3))
      GROUP BY 1 ORDER BY 1
    `, [wowFrom, wowTo, agentName]), []),
  ]);

  const { cxChatRows, cxCallRows, cxEmailRows } = await cxPromise;

  for (const r of (chatParents as any[])) {
    if (r.parameters) {
      const pooled = extractPooledParams(r.parameters);
      const weighted = calculateWeightedOverallIQS(pooled, 'human', { roundDecimals: 1 });
      if (weighted !== null) r.iqs = weighted;
    }
  }
  for (const r of (chatSubs as any[])) {
    if (r.parameters) {
      const pooled = extractPooledParams(r.parameters);
      const weighted = calculateWeightedOverallIQS(pooled, 'human', { roundDecimals: 1 });
      if (weighted !== null) r.iqs = weighted;
    }
  }
  for (const r of (chatWow as any[])) {
    if (r.parameters) {
      const pooled = extractPooledParams(r.parameters);
      const weighted = calculateWeightedOverallIQS(pooled, 'human', { roundDecimals: 1 });
      if (weighted !== null) r.iqs = weighted;
    }
  }

  const categories = buildCategories(
    chatParents as FlatCatRow[],
    chatSubs as FlatCatRow[],
    callParents as FlatCatRow[],
    callSubs as FlatCatRow[],
    emailParents as FlatCatRow[],
  );

  const chatPeriodParamMap: Record<string, number | null> = {};
  for (const r of (chatPeriodParams as any[])) {
    const k = normKey(r.param_key);
    if (chatPeriodParamMap[k] == null) chatPeriodParamMap[k] = r.pass_rate;
  }
  const chatPeriodPooled = extractPooledParams(chatStatRows[0]?.parameters || []);
  let chatWeightedIqs = calculateWeightedOverallIQS(chatPeriodPooled, 'human', { roundDecimals: 1 }) ?? (chatStatRows[0]?.iqs ?? null);
  let chatVolume = chatStatRows[0]?.volume ?? 0;

  // Fallback to PCG WhatsApp chat evaluations if Robylon chat volume is 0
  if (chatVolume === 0) {
    const pcgChatStats = await query<{ iqs: number | null; volume: number }>(`
      SELECT ROUND(AVG(iqs_score)::numeric, 1)::float AS iqs,
             COUNT(id)::int AS volume
      FROM pcg_chat_evaluations
      WHERE chat_closed_at::date >= $1 AND chat_closed_at::date <= $2
        AND (LOWER(TRIM(rm_name)) = LOWER(TRIM($3)) OR LOWER(TRIM(rm_name)) = LOWER(TRIM($4)))
    `, [dateFrom, dateTo, agentName, canonicalizePcgRmName(agentName)]).catch(() => []);
    if (pcgChatStats?.[0] && Number(pcgChatStats[0].volume) > 0) {
      chatWeightedIqs = pcgChatStats[0].iqs;
      chatVolume = Number(pcgChatStats[0].volume);
    }
  }

  return NextResponse.json({
    agentName,
    agents: tlAgentNames,
    dateFrom,
    dateTo,
    wowWeekStarts: wowWeeks,
    channels: {
      chats: {
        stats: {
          csat_pct: chatStatRows[0]?.csat_pct ?? null,
          solvable_csat_pct: chatStatRows[0]?.solvable_csat_pct ?? null,
          unsolvable_csat_pct: chatStatRows[0]?.unsolvable_csat_pct ?? null,
          iqs: chatWeightedIqs,
          volume: chatVolume,
        },
        categories,
        wow: buildWow(chatWow as any[], chatWowParams as any[], wowWeeks, true),
      },
      calls: {
        stats: { csat_pct: callStatRows[0]?.csat_pct ?? null, iqs: callStatRows[0]?.iqs ?? null, volume: callStatRows[0]?.volume ?? 0 },
        categories,
        wow: buildWow(callWow as any[], callWowParams as any[], wowWeeks, false),
      },
      emails: emailStatRows
        ? {
            stats: {
              csat_pct: emailStatRows[0]?.csat_pct ?? null,
              iqs: emailStatRows[0]?.iqs ?? null,
              volume: emailStatRows[0]?.volume ?? 0,
            },
            categories,
            wow: buildWow(emailWow as any[], [], wowWeeks, false),
          }
        : null,
    },
    // Team-wide benchmark for the same period: pooled CSAT / IQS and average volume per agent.
    cxAverage: {
      chats: cxChatRows?.[0] ? { csat_pct: cxChatRows[0].csat_pct, iqs: cxChatRows[0].iqs, volume: cxChatRows[0].agents ? Math.round(cxChatRows[0].volume / cxChatRows[0].agents) : null } : null,
      calls: cxCallRows?.[0] ? { csat_pct: cxCallRows[0].csat_pct, iqs: cxCallRows[0].iqs, volume: cxCallRows[0].agents ? Math.round(cxCallRows[0].volume / cxCallRows[0].agents) : null } : null,
      emails: cxEmailRows?.[0] ? { csat_pct: null, iqs: cxEmailRows[0].iqs, volume: cxEmailRows[0].agents ? Math.round(cxEmailRows[0].volume / cxEmailRows[0].agents) : null } : null,
    },
  });
}
