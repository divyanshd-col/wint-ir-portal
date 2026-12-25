/**
 * app/api/email-evaluations/route.ts
 *
 * REST API supporting Agent, Team Lead, and QA Views:
 * - Query email reply evaluations with filtering & aggregation
 * - QA Score Overrides & Feedback Notes
 * - Agent Dispute Raising & QA Dispute Resolution
 * - Manual on-demand evaluation & batch sync
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { query } from '@/lib/cx/db';
import { randomUUID } from 'crypto';
import { getDefinedDispositions, findDefinedTopic } from '@/lib/qa-topics';
import { withApiErrorLogging } from '@/lib/system-health/logger';
import {
  storeAppendIQSFlag,
  storeUpdateIQSFlag,
  storeAppendFlagComment,
  storeAppendAuditEntry,
  type IQSFlag,
} from '@/lib/store';
import {
  evaluateSingleReplySync,
  submitPendingEmailBatchJob,
  collectAndProcessEmailBatchResults,
} from '@/lib/email/gemini-batch-evaluator';

const submitterCache = new Map<string, string>();

import { readConfig as readPortalConfig } from '@/lib/config';
import { reviewThreshold } from '@/lib/quality-thresholds';
import { agentInTeam, disputeOwnerOf, disputesOwnedByTL, emailReviewDenial, tlEditStatus, tlEmailDenial, tlEmailParamScores } from '@/lib/dispute-owner';
import { calculateEmailIQS, emailWeightMap, resolveEmailParameters } from '@/lib/email/context-builder';

/** SQL for the QA "Pending Review" queue: completed, not yet reviewed, and worth a QA look. Same rule as chats and calls:
 *  IQS at or below the email threshold (Settings → Quality Thresholds), plus emails with no score or a compliance failure. */
function pendingReviewSql(threshold: number): string {
  return `e.evaluation_status = 'Completed' AND (e.review_status = 'pending' OR e.review_status IS NULL) AND (e.quality_score IS NULL OR e.quality_score <= ${threshold} OR e.compliance_passed = FALSE OR COALESCE(array_length(e.compliance_issues, 1), 0) > 0)`;
}

async function getSubmitterName(emailOrName: string): Promise<string> {
  if (!emailOrName) return 'Yashvi Chajjer';
  const clean = emailOrName.trim();
  const lower = clean.toLowerCase();
  if (lower === 'qa reviewer' || lower === 'qa') {
    return 'Yashvi Chajjer';
  }
  if (submitterCache.has(lower)) {
    return submitterCache.get(lower)!;
  }
  try {
    const { readConfig } = await import('@/lib/config');
    const config = await readConfig();
    const configUser = config.users.find(u =>
      (u.email || u.username)?.toLowerCase() === lower ||
      (u.agentName || '').toLowerCase() === lower
    );
    if (configUser?.agentName) {
      submitterCache.set(lower, configUser.agentName);
      return configUser.agentName;
    }
    const { getUserByEmail, getUserByName } = await import('@/lib/users');
    const dbUser = (await getUserByEmail(clean).catch(() => null)) || (await getUserByName(clean).catch(() => null));
    if (dbUser?.name) {
      submitterCache.set(lower, dbUser.name);
      return dbUser.name;
    }
  } catch { }
  if (clean.includes('@')) {
    const local = clean.split('@')[0];
    const formatted = local.split(/[._-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    submitterCache.set(lower, formatted);
    return formatted;
  }
  submitterCache.set(lower, clean);
  return clean;
}

async function getScopedAgentNamesForUser(
  userEmail: string,
  userName: string,
  userRole: string,
  isAdmin: boolean
): Promise<string[] | null> {
  if (isAdmin || userRole === 'admin' || userRole === 'quality') {
    return null; // Unrestricted access for Admin and QA
  }
  if (userRole === 'tl') {
    const { readConfig } = await import('@/lib/config');
    const config = await readConfig().catch(() => ({ users: [] }));
    const configUser = config.users?.find((u: any) =>
      (u.email || u.username || '').toLowerCase() === (userEmail || '').toLowerCase()
    );
    let tlAgentName = configUser?.agentName || '';
    if (!tlAgentName && userEmail) {
      const { getUserByEmail } = await import('@/lib/users');
      const dbUser = await getUserByEmail(userEmail).catch(() => null);
      if (dbUser?.name) tlAgentName = dbUser.name;
    }
    if (!tlAgentName) tlAgentName = userName || userEmail;

    const { getAgentNamesByTL } = await import('@/lib/robylon/db');
    let scoped = await getAgentNamesByTL(tlAgentName);
    if (!scoped.length && userEmail && tlAgentName !== userEmail) {
      scoped = await getAgentNamesByTL(userEmail);
    }
    return scoped;
  }
  if (userRole === 'agent') {
    const { readConfig } = await import('@/lib/config');
    const config = await readConfig().catch(() => ({ users: [] }));
    const configUser = config.users?.find((u: any) =>
      (u.email || u.username || '').toLowerCase() === (userEmail || '').toLowerCase()
    );
    let selfAgentName = configUser?.agentName || '';
    if (!selfAgentName && userEmail) {
      const { getUserByEmail } = await import('@/lib/users');
      const dbUser = await getUserByEmail(userEmail).catch(() => null);
      if (dbUser?.name) selfAgentName = dbUser.name;
    }
    if (!selfAgentName) selfAgentName = userName || (userEmail.includes('@') ? userEmail.split('@')[0] : userEmail);
    if (selfAgentName) {
      const matchedRows = await query<{ name: string }>(
        `SELECT name FROM agents WHERE LOWER(name) = LOWER($1) OR name ILIKE $1 || ' %' OR $1 ILIKE name || ' %'`,
        [selfAgentName]
      );
      return matchedRows.length ? matchedRows.map(r => r.name) : [selfAgentName];
    }
    return [];
  }
  return null;
}

/** The email row plus what a review decision needs: current review state, scores, and who raised the dispute (the flag). */
const EVAL_FOR_REVIEW_SQL = `
  SELECT e.id, e.ticket_id, e.message_id, e.flag_id, e.agent_name, e.dispute_status, e.dispute_notes, e.review_status,
         e.quality_score, e.qa_override_score, e.compliance_passed, e.compliance_issues,
         e.parameter_scores, e.challenged_params, c.intent_l1,
         fl.raised_by_role AS flag_raised_by_role, fl.agent_email AS flag_agent_email
  FROM email_reply_evaluations e LEFT JOIN iqs_flags fl ON fl.id = e.flag_id
  LEFT JOIN email_conversations c ON c.id = e.ticket_id
  WHERE e.message_id = $1`;

const denial = (d: { status: number; error: string } | null) => (d ? NextResponse.json({ error: d.error }, { status: d.status }) : null);

/** Gate for a TL changing an email's scores or deciding its dispute (rules: tlEmailDenial). Null when allowed. */
async function tlEmailGate(o: { role: string; email: string; name: string; existing: any; tlOwns: boolean; allowUndisputed?: boolean }): Promise<NextResponse | null> {
  if (o.role !== 'tl') return null;
  const team = (await getScopedAgentNamesForUser(o.email, o.name, 'tl', false)) || [];
  return denial(tlEmailDenial({
    role: o.role, owner: o.tlOwns ? 'tl' : 'qa', email: o.email, inTeam: agentInTeam(team, o.existing.agent_name), allowUndisputed: o.allowUndisputed,
    disputeStatus: o.existing.dispute_status, flagRaisedByRole: o.existing.flag_raised_by_role, flagAgentEmail: o.existing.flag_agent_email,
  }));
}

/** review_status after a decision. A TL edit keeps at-or-below-threshold emails (and compliance failures) in QA's audit queue; everything else is reviewed. */
async function reviewStatusAfter(o: { role: string; tlOwns: boolean; existing: any; newScore: number | null; compliancePassed?: boolean; complianceIssues?: string[] }): Promise<string> {
  if (!(o.role === 'tl' && o.tlOwns)) return 'reviewed';
  const e = o.existing;
  const score = o.newScore ?? (e.qa_override_score != null ? Number(e.qa_override_score) : e.quality_score != null ? Number(e.quality_score) : null);
  const failing = o.compliancePassed !== undefined
    ? !o.compliancePassed || (o.complianceIssues?.length ?? 0) > 0
    : e.compliance_passed === false || (e.compliance_issues?.length ?? 0) > 0;
  return tlEditStatus(score, reviewThreshold(await readPortalConfig().catch(() => null), 'email'), e.review_status ?? 'pending', failing);
}

async function getScopedDispositionsForUser(
  userEmail: string,
  userRole: string,
  isAdmin: boolean
): Promise<{ scopedDispositions: string[] | null; allDispositions: string[] }> {
  const { readConfig } = await import('@/lib/config');
  const config = await readConfig().catch(() => ({ users: [], qaDispositionMap: [] }));
  const emailLower = (userEmail || '').trim().toLowerCase();

  const allDispositions = Array.from(
    new Set((config.qaDispositionMap ?? []).flatMap((e: any) => e.dispositions || []))
  ).filter(Boolean) as string[];

  if (isAdmin || userRole === 'admin') {
    return { scopedDispositions: null, allDispositions };
  }

  if (userRole === 'quality') {
    const qaEntry = (config.qaDispositionMap ?? []).find((e: any) => (e.email || '').toLowerCase() === emailLower);
    const configUser = config.users?.find((u: any) => (u.email || u.username || '').toLowerCase() === emailLower);
    let userDisps: string[] | undefined = qaEntry?.dispositions ?? configUser?.assignedDispositions;

    if ((!userDisps || userDisps.length === 0) && userEmail) {
      try {
        const { getUserByEmail } = await import('@/lib/users');
        const dbUser = await getUserByEmail(userEmail).catch(() => null);
        if (dbUser?.assigned_dispositions && dbUser.assigned_dispositions.length > 0) {
          userDisps = dbUser.assigned_dispositions;
        }
      } catch { }
    }

    return {
      scopedDispositions: Array.isArray(userDisps) && userDisps.length > 0 ? userDisps : null,
      allDispositions,
    };
  }

  return { scopedDispositions: null, allDispositions };
}

async function _GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const session = await getServerSession(authOptions).catch(() => null);
    const userRole = (session?.user as any)?.role || '';
    const userEmail = (((session?.user as any)?.email || '') as string).trim();
    const userName = (((session?.user as any)?.name || '') as string).trim();
    const isAdmin = userRole === 'admin' || Boolean((session?.user as any)?.isAdmin);

    const [scopedAgentNames, { scopedDispositions, allDispositions }, portalConfig] = await Promise.all([
      getScopedAgentNamesForUser(userEmail, userName, userRole, isAdmin),
      getScopedDispositionsForUser(userEmail, userRole, isAdmin),
      readPortalConfig().catch(() => null),
    ]);
    const pendingSql = pendingReviewSql(reviewThreshold(portalConfig, 'email'));
    const brief = searchParams.get('brief') === '1'; // the ⌘K search: rows only, no notes, replies or totals

    if (scopedAgentNames !== null && scopedAgentNames.length === 0) {
      return NextResponse.json({
        ok: true,
        items: [],
        total: 0,
        summary: {
          totalCount: 0,
          pendingCount: 0,
          pendingReviewCount: 0,
          reviewedCount: 0,
          unscoredCount: 0,
          completedCount: 0,
          avgScore: 0,
          complianceBreachCount: 0,
          activeDisputesCount: 0,
          reviewedDisputesCount: 0,
          qaDisputesCount: 0,
          tlPendingDisputesCount: 0,
          tlHistoryDisputesCount: 0,
          qaOverridesCount: 0,
        },
        agentBreakdown: [],
        availableAgents: [],
        assignedDispositions: [],
      });
    }

    const scopedLower = scopedAgentNames ? scopedAgentNames.map(a => a.trim().toLowerCase()) : [];

    const agentName = searchParams.get('agentName');
    const dispositionParam = searchParams.get('disposition');
    const status = searchParams.get('status');
    const reviewStatus = searchParams.get('reviewStatus');
    const tab = searchParams.get('tab');
    const maxScore = searchParams.get('maxScore'); // e.g. 85 for QA low scores
    const minScore = searchParams.get('minScore');
    const complianceFailed = searchParams.get('complianceFailed');
    const disputesOnly = searchParams.get('disputesOnly');
    const ticketId = searchParams.get('ticketId');
    const search = searchParams.get('search');
    const fromDate = searchParams.get('from');
    const toDate = searchParams.get('to');
    const disputeStatus = searchParams.get('disputeStatus');
    const disputeQueue = searchParams.get('disputeQueue'); // 'tl_pending' (raised, awaiting TL) | 'tl_history' (forwarded or decided)
    const limit = Math.min(Number(searchParams.get('limit') || 500), 1000);
    const offset = Number(searchParams.get('offset') || 0);

    let effectiveDispositions: string[] | null = null;
    let singleDisposition: string | null = null;

    if (dispositionParam && dispositionParam !== 'all') {
      const dTrimmed = dispositionParam.trim();
      const dLower = dTrimmed.toLowerCase();
      if (scopedDispositions !== null) {
        const allowed = scopedDispositions.map(d => d.trim().toLowerCase());
        if (allowed.includes(dLower)) {
          singleDisposition = dTrimmed;
        } else {
          singleDisposition = '__FORBIDDEN__';
        }
      } else {
        singleDisposition = dTrimmed;
      }
    } else if (scopedDispositions !== null) {
      effectiveDispositions = scopedDispositions;
    }

    // QA reads every topic's reviewed e-mails; the queues and the badge counts stay on their own.
    const readsAll = userRole === 'quality' && !isAdmin && tab === 'reviewed';
    const listSingle = readsAll && dispositionParam && dispositionParam !== 'all' ? dispositionParam.trim() : singleDisposition;
    const listEffective = readsAll ? null : effectiveDispositions;
    if (readsAll && singleDisposition === '__FORBIDDEN__') {
      singleDisposition = null;
      effectiveDispositions = scopedDispositions;
    }

    let whereClauses: string[] = ['1=1'];
    const params: any[] = [];

    if (agentName) {
      const reqLower = agentName.trim().toLowerCase();
      const isAllowed = !scopedAgentNames || scopedLower.includes(reqLower) || scopedLower.some(n => n.startsWith(reqLower) || reqLower.startsWith(n));
      if (isAllowed) {
        params.push(agentName.trim());
        whereClauses.push(`TRIM(e.agent_name) ILIKE $${params.length}`);
      } else {
        whereClauses.push('1 = 0');
      }
    } else if (scopedAgentNames) {
      params.push(scopedLower);
      whereClauses.push(`LOWER(TRIM(e.agent_name)) = ANY($${params.length}::text[])`);
    }

    // Disposition scoping & filtering
    if (listSingle === '__FORBIDDEN__') {
      whereClauses.push('1 = 0');
    } else if (listSingle) {
      params.push(listSingle.toLowerCase());
      whereClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = $${params.length}`);
    } else if (listEffective) {
      params.push(listEffective.map(d => d.trim().toLowerCase()));
      whereClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = ANY($${params.length}::text[])`);
    }

    // QA Review workflow filtering
    if (tab === 'pending' || reviewStatus === 'pending' || status === 'Pending_Review') {
      // Completed AI evaluation, pending QA review
      whereClauses.push(pendingSql);
    } else if (tab === 'reviewed' || reviewStatus === 'reviewed' || status === 'Reviewed') {
      // Finalized & submitted by QA
      whereClauses.push(`e.review_status = 'reviewed'`);
    } else if (tab === 'unscored' || reviewStatus === 'unscored' || status === 'Unscored') {
      if (!isAdmin) {
        return NextResponse.json({ error: 'Forbidden: Unscored emails section is admin only' }, { status: 403 });
      }
      // Ingested, awaiting AI batch or sync evaluation
      whereClauses.push(`e.evaluation_status IN ('Pending', 'In_Batch')`);
    } else if (status) {
      params.push(status);
      whereClauses.push(`e.evaluation_status = $${params.length}`);
    }

    if (ticketId) {
      params.push(ticketId);
      whereClauses.push(`e.ticket_id = $${params.length}`);
    }

    if (fromDate) {
      params.push(fromDate);
      whereClauses.push(`e.sent_at >= $${params.length}`);
    }

    if (toDate) {
      const toValue = toDate.includes('T') ? toDate : `${toDate}T23:59:59.999Z`;
      params.push(toValue);
      whereClauses.push(`e.sent_at <= $${params.length}`);
    }

    if (maxScore !== null && maxScore !== undefined && maxScore !== '') {
      params.push(Number(maxScore));
      whereClauses.push(`COALESCE(e.qa_override_score, e.quality_score) <= $${params.length}`);
    }

    if (minScore !== null && minScore !== undefined && minScore !== '') {
      params.push(Number(minScore));
      whereClauses.push(`COALESCE(e.qa_override_score, e.quality_score) >= $${params.length}`);
    }

    if (complianceFailed === 'true') {
      whereClauses.push(`(e.compliance_passed = FALSE OR array_length(e.compliance_issues, 1) > 0)`);
    } else if (complianceFailed === 'false') {
      whereClauses.push(`(e.compliance_passed IS NOT FALSE AND (e.compliance_issues IS NULL OR array_length(e.compliance_issues, 1) IS NULL OR array_length(e.compliance_issues, 1) = 0))`);
    }

    // When TLs own disputes, every open IR dispute (including ones already forwarded to QA) is in the TL queue; TL-raised ones stay with QA.
    const tlOwns = disputeOwnerOf(portalConfig) === 'tl';
    const raisedByTl = `COALESCE(fl.raised_by_role, 'ir') = 'tl'`;
    // The TL's Disputes Raised tab embeds the QA table; an admin opening it must get the TL queue too, not the QA one.
    const tlView = userRole === 'tl' || (isAdmin && searchParams.get('view') === 'tl');
    const tlOpenSql = `(e.dispute_status IN ('Raised', 'Under_Review') AND NOT ${raisedByTl})`;
    if (disputeQueue === 'tl_pending') {
      whereClauses.push(tlOwns ? tlOpenSql : `e.dispute_status = 'Raised'`);
    } else if (disputeQueue === 'tl_history') {
      if (disputeStatus === 'reviewed') {
        whereClauses.push(`e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved')`);
      } else if (disputeStatus === 'forwarded_to_qa' || disputeStatus === 'Under_Review') {
        whereClauses.push(tlOwns ? `(e.dispute_status = 'Under_Review' AND ${raisedByTl})` : `e.dispute_status = 'Under_Review'`);
      } else {
        whereClauses.push(tlOwns
          ? `((e.dispute_status = 'Under_Review' AND ${raisedByTl}) OR e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved'))`
          : `e.dispute_status IN ('Under_Review', 'Resolved', 'Rejected', 'TL_Resolved')`);
      }
    } else if (tab === 'disputes') {
      if (disputeStatus === 'forwarded_to_tl' || disputeStatus === 'pending_tl' || disputeStatus === 'Raised') {
        whereClauses.push(`e.dispute_status = 'Raised'`);
      } else if (disputeStatus === 'reviewed') {
        whereClauses.push(`e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved')`);
      } else if (disputeStatus === 'all') {
        whereClauses.push(`e.dispute_status IN ('Raised', 'Under_Review', 'Resolved', 'Rejected', 'TL_Resolved')`);
      } else if (tlOwns && tlView) {
        // A TL on this page sees their own queue: every open IR dispute, whether or not it was already forwarded to QA.
        whereClauses.push(tlOpenSql);
      } else if (isAdmin) {
        // Admins see every open dispute, whoever it is waiting on.
        whereClauses.push(`e.dispute_status IN ('Raised', 'Under_Review')`);
      } else {
        // Default QA dispute queue shows forwarded disputes ('Under_Review')
        whereClauses.push(`e.dispute_status = 'Under_Review'`);
      }
    } else if (disputeStatus === 'forwarded_to_tl' || disputeStatus === 'pending_tl' || disputeStatus === 'Raised') {
      whereClauses.push(`e.dispute_status = 'Raised'`);
    } else if (disputeStatus === 'forwarded_to_qa' || disputeStatus === 'Under_Review') {
      whereClauses.push(`e.dispute_status = 'Under_Review'`);
    } else if (disputeStatus === 'reviewed') {
      whereClauses.push(`e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved')`);
    } else if (disputeStatus === 'none') {
      whereClauses.push(`(e.dispute_status IS NULL OR e.dispute_status = 'None')`);
    } else if (disputesOnly === 'true' || disputeStatus === 'pending') {
      whereClauses.push(`e.dispute_status IN ('Raised', 'Under_Review')`);
    }

    // QA's dispute tab does not list open IR disputes while TLs own them (decided ones and TL-raised ones stay visible).
    if (tlOwns && tab === 'disputes' && !disputeQueue && !tlView && !isAdmin) {
      whereClauses.push(`NOT ${tlOpenSql}`);
    }

    if (search) {
      params.push(`%${search}%`);
      whereClauses.push(
        `(e.ticket_id ILIKE $${params.length} OR c.chat_id ILIKE $${params.length} OR e.agent_reply_text ILIKE $${params.length} OR e.customer_message ILIKE $${params.length} OR c.subject_line ILIKE $${params.length} OR c.customer_email ILIKE $${params.length})`
      );
    }

    const whereSQL = whereClauses.join(' AND ');

    // 1. Fetch evaluated items with conversation subject & review metadata
    const itemsQuery = `
      SELECT 
        e.id,
        e.ticket_id,
        e.message_id,
        e.agent_id,
        e.agent_name,
        e.sent_at,
        e.customer_message,
        e.agent_reply_text,
        e.quality_score,
        e.qa_override_score,
        e.compliance_passed,
        e.compliance_issues,
        e.parameter_scores,
        e.evaluation_status,
        e.review_status,
        e.reviewed_by,
        e.reviewed_at,
        e.dispute_status,
        e.dispute_notes,
        e.flag_id,
        e.challenged_params,
        e.qa_notes,
        e.csat_score,
        e.created_at,
        e.updated_at,
        c.chat_id,
        c.subject_line,
        c.customer_email,
        c.customer_phone,
        c.status AS conversation_status,
        c.merged_into_ticket_id,
        c.thread_summary,
        c.intent_l1,
        COALESCE(e.qa_override_score, e.quality_score) AS effective_score,
        COALESCE(e.reviewed_by, ag.qa_name) AS qa_name,
        fl.raised_by_role,
        fl.flagged_at AS flag_raised_at,
        fl.agent_name AS flag_author_name,
        -- who raised the dispute (agent_name is the agent it is about; for TL disputes the raiser is the TL)
        COALESCE(
          (SELECT u.name FROM users u WHERE LOWER(u.email) = LOWER(fl.agent_email) LIMIT 1),
          NULLIF(split_part(fl.agent_email, '@', 1), '')
        ) AS flag_raiser_name
      FROM email_reply_evaluations e
      JOIN email_conversations c ON e.ticket_id = c.id
      LEFT JOIN agents ag ON LOWER(ag.name) = LOWER(e.agent_name)
      LEFT JOIN iqs_flags fl ON fl.id = e.flag_id
      WHERE ${whereSQL}
      ORDER BY e.sent_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const itemsPromise = query<any>(itemsQuery, params);
    const filteredCountPromise = query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM email_reply_evaluations e
       JOIN email_conversations c ON e.ticket_id = c.id
       LEFT JOIN iqs_flags fl ON fl.id = e.flag_id
       WHERE ${whereSQL}`,
      params
    );

    // The cards (totals, tab counts, per-agent breakdown) follow the same sent_at range as the list.
    const rangeClauses: string[] = [];
    const rangeParams: any[] = [];
    if (fromDate) {
      rangeParams.push(fromDate);
      rangeClauses.push(`e.sent_at >= $${rangeParams.length}`);
    }
    if (toDate) {
      rangeParams.push(toDate.includes('T') ? toDate : `${toDate}T23:59:59.999Z`);
      rangeClauses.push(`e.sent_at <= $${rangeParams.length}`);
    }

    // 2. Fetch Aggregated Statistics & Tab Counts for Dashboard
    // Summary cards follow the date range, agent scoping/filter, and disposition scoping/filter
    const statsClauses: string[] = [...rangeClauses];
    const statsParams: any[] = [...rangeParams];

    if (agentName) {
      const reqLower = agentName.trim().toLowerCase();
      const isAllowed = !scopedAgentNames || scopedLower.includes(reqLower) || scopedLower.some(n => n.startsWith(reqLower) || reqLower.startsWith(n));
      if (isAllowed) {
        statsParams.push(agentName.trim());
        statsClauses.push(`TRIM(e.agent_name) ILIKE $${statsParams.length}`);
      } else {
        statsClauses.push('1 = 0');
      }
    } else if (scopedAgentNames) {
      statsParams.push(scopedLower);
      statsClauses.push(`LOWER(TRIM(e.agent_name)) = ANY($${statsParams.length}::text[])`);
    }

    const hasDispositionFilter = singleDisposition !== null || effectiveDispositions !== null;
    let statsFrom = 'FROM email_reply_evaluations e LEFT JOIN email_conversations c ON e.ticket_id = c.id LEFT JOIN iqs_flags fl ON fl.id = e.flag_id';
    if (hasDispositionFilter) {
      statsFrom = `
        FROM email_reply_evaluations e
        JOIN email_conversations c ON e.ticket_id = c.id
        LEFT JOIN iqs_flags fl ON fl.id = e.flag_id
      `;

      if (singleDisposition === '__FORBIDDEN__') {
        statsClauses.push('1 = 0');
      } else if (singleDisposition) {
        statsParams.push(singleDisposition.toLowerCase());
        statsClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = $${statsParams.length}`);
      } else if (effectiveDispositions) {
        const lowerDisps = effectiveDispositions.map(d => d.trim().toLowerCase());
        statsParams.push(lowerDisps);
        statsClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = ANY($${statsParams.length}::text[])`);
      }
    }

    const statsWhere = statsClauses.length ? `WHERE ${statsClauses.join(' AND ')}` : '';
    const statsQuery = `
      SELECT 
        COUNT(*)::int AS total_count,
        COUNT(CASE WHEN ${pendingSql} THEN 1 END)::int AS pending_review_count,
        COUNT(CASE WHEN e.review_status = 'reviewed' THEN 1 END)::int AS reviewed_count,
        COUNT(CASE WHEN e.evaluation_status IN ('Pending', 'In_Batch') THEN 1 END)::int AS unscored_count,
        COUNT(CASE WHEN e.evaluation_status = 'Completed' THEN 1 END)::int AS completed_count,
        ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (WHERE e.evaluation_status = 'Completed' AND (c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%')), 2) AS avg_score,
        COUNT(CASE WHEN e.compliance_passed = FALSE THEN 1 END)::int AS compliance_breach_count,
        COUNT(CASE WHEN e.dispute_status IN ('Raised', 'Under_Review') THEN 1 END)::int AS active_disputes_count,
        COUNT(CASE WHEN e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved') THEN 1 END)::int AS reviewed_disputes_count,
        COUNT(CASE WHEN e.dispute_status = 'Under_Review' THEN 1 END)::int AS qa_disputes_count,
        COUNT(CASE WHEN ${tlOwns ? tlOpenSql : `e.dispute_status = 'Raised'`} THEN 1 END)::int AS tl_pending_disputes_count,
        COUNT(CASE WHEN ${tlOwns ? `((e.dispute_status = 'Under_Review' AND ${raisedByTl}) OR e.dispute_status IN ('Resolved', 'Rejected', 'TL_Resolved'))` : `e.dispute_status IN ('Under_Review', 'Resolved', 'Rejected', 'TL_Resolved')`} THEN 1 END)::int AS tl_history_disputes_count,
        COUNT(CASE WHEN e.qa_override_score IS NOT NULL THEN 1 END)::int AS qa_overrides_count
      ${statsFrom}
      ${statsWhere}
    `;
    const statsPromise = brief ? Promise.resolve([]) : query(statsQuery, statsParams);

    // Calculate total all-time pending review count respecting agent and disposition scoping
    let totalPendingPromise: Promise<any[] | null> = Promise.resolve(null);
    if (rangeClauses.length > 0 && !brief) {
      const scopeClauses: string[] = [pendingSql];
      const scopeParams: any[] = [];
      if (agentName) {
        const reqLower = agentName.trim().toLowerCase();
        const isAllowed = !scopedAgentNames || scopedLower.includes(reqLower) || scopedLower.some(n => n.startsWith(reqLower) || reqLower.startsWith(n));
        if (isAllowed) {
          scopeParams.push(agentName.trim());
          scopeClauses.push(`TRIM(e.agent_name) ILIKE $${scopeParams.length}`);
        } else {
          scopeClauses.push('1 = 0');
        }
      } else if (scopedAgentNames) {
        scopeParams.push(scopedLower);
        scopeClauses.push(`LOWER(TRIM(e.agent_name)) = ANY($${scopeParams.length}::text[])`);
      }
      if (hasDispositionFilter) {
        if (singleDisposition === '__FORBIDDEN__') {
          scopeClauses.push('1 = 0');
        } else if (singleDisposition) {
          scopeParams.push(singleDisposition.toLowerCase());
          scopeClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = $${scopeParams.length}`);
        } else if (effectiveDispositions) {
          const lowerDisps = effectiveDispositions.map(d => d.trim().toLowerCase());
          scopeParams.push(lowerDisps);
          scopeClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = ANY($${scopeParams.length}::text[])`);
        }
      }
      const totalPendingQuery = `SELECT COUNT(*)::int AS total_pending ${statsFrom} WHERE ${scopeClauses.join(' AND ')}`;
      totalPendingPromise = query(totalPendingQuery, scopeParams);
    }

    // 3. Member-Level Breakdown for Team Lead View
    const tlBreakdownClauses: string[] = ['e.agent_name IS NOT NULL'];
    const tlBreakdownParams: any[] = [];
    if (fromDate) {
      tlBreakdownParams.push(fromDate);
      tlBreakdownClauses.push(`e.sent_at >= $${tlBreakdownParams.length}`);
    }
    if (toDate) {
      const toValue = toDate.includes('T') ? toDate : `${toDate}T23:59:59.999Z`;
      tlBreakdownParams.push(toValue);
      tlBreakdownClauses.push(`e.sent_at <= $${tlBreakdownParams.length}`);
    }
    if (scopedAgentNames) {
      tlBreakdownParams.push(scopedLower);
      tlBreakdownClauses.push(`LOWER(TRIM(e.agent_name)) = ANY($${tlBreakdownParams.length}::text[])`);
    }

    let tlBreakdownFrom = 'FROM email_reply_evaluations e LEFT JOIN email_conversations c ON e.ticket_id = c.id';
    if (hasDispositionFilter) {
      tlBreakdownFrom = `
        FROM email_reply_evaluations e
        JOIN email_conversations c ON e.ticket_id = c.id
      `;

      if (singleDisposition === '__FORBIDDEN__') {
        tlBreakdownClauses.push('1 = 0');
      } else if (singleDisposition) {
        tlBreakdownParams.push(singleDisposition.toLowerCase());
        tlBreakdownClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = $${tlBreakdownParams.length}`);
      } else if (effectiveDispositions) {
        const lowerDisps = effectiveDispositions.map(d => d.trim().toLowerCase());
        tlBreakdownParams.push(lowerDisps);
        tlBreakdownClauses.push(`LOWER(TRIM(COALESCE(c.intent_l1, ''))) = ANY($${tlBreakdownParams.length}::text[])`);
      }
    }

    const tlBreakdownWhere = `WHERE ${tlBreakdownClauses.join(' AND ')}`;

    const tlBreakdownQuery = `
      SELECT 
        e.agent_name,
        COUNT(*)::int AS total_replies,
        ROUND(AVG(COALESCE(e.qa_override_score, e.quality_score)) FILTER (WHERE e.evaluation_status = 'Completed' AND (c.intent_l1 IS NULL OR c.intent_l1 NOT ILIKE '%junk%')), 1) AS avg_score,
        COUNT(CASE WHEN e.compliance_passed = FALSE THEN 1 END)::int AS compliance_errors,
        COUNT(CASE WHEN e.dispute_status IN ('Raised', 'Under_Review') THEN 1 END)::int AS disputes_raised,
        COUNT(CASE WHEN e.qa_override_score IS NOT NULL THEN 1 END)::int AS overrides_count
      ${tlBreakdownFrom}
      ${tlBreakdownWhere}
      GROUP BY e.agent_name
      ORDER BY total_replies DESC
    `;
    const [items, filteredCountRes, statsRes, totalPendingRes, agentBreakdown] = await Promise.all([
      itemsPromise,
      filteredCountPromise,
      statsPromise,
      totalPendingPromise,
      brief ? Promise.resolve([]) : query(tlBreakdownQuery, tlBreakdownParams),
    ]);
    const filteredTotal = Number(filteredCountRes?.[0]?.total ?? items.length);
    const summary = statsRes?.[0] || {};
    const totalPendingCount = totalPendingRes
      ? Number(totalPendingRes?.[0]?.total_pending || 0)
      : Number(summary.pending_review_count || 0);

    // Attach internal notes + pre-resolve reviewer names in parallel
    const chatIds = items.length > 0 && !brief
      ? Array.from(new Set(items.flatMap((i: any) => [i.chat_id, i.ticket_id].filter(Boolean))))
      : [];
    const uniqueReviewers = Array.from(
      new Set((items || []).flatMap((i: any) => [i.reviewed_by, i.qa_name].filter(Boolean)))
    );

    const [noteRows, msgRows] = await Promise.all([
      chatIds.length > 0
        ? query<any>(
            `SELECT 
               w.chat_id,
               COALESCE(
                 w.payload->'human_agent_info'->>'name',
                 w.payload->'data'->'message'->>'sender',
                 w.payload->'data'->'message'->>'from_email',
                 'Internal Note'
               ) AS sender,
               COALESCE(
                 w.payload->'data'->'message'->>'content',
                 w.payload->'data'->>'content',
                 w.payload->>'content'
               ) AS content,
               COALESCE(
                 (w.payload->'data'->'message'->>'created_at')::timestamptz,
                 w.received_at
               ) AS created_at
             FROM robylon_webhook_payloads w
             WHERE w.event_type = 'INTERNAL_NOTE_ADDED'
               AND w.chat_id = ANY($1::text[])
             ORDER BY created_at ASC`,
            [chatIds]
          ).catch((notesErr: any) => {
            console.warn('[email-evaluations] Failed to fetch internal notes:', notesErr?.message);
            return [];
          })
        : Promise.resolve([]),
      chatIds.length > 0
        ? query<any>(
            // Only the evaluated replies: whole threads were most of what this list sent, and no screen shows them from here.
            // The text is left out when it is the agent_reply_text the row already has.
            `SELECT w.chat_id, w.event_type, w.received_at, same.yes AS same_text,
                    CASE WHEN same.yes THEN w.payload #- '{data,message,content}' ELSE w.payload END AS payload
             FROM robylon_webhook_payloads w
             CROSS JOIN LATERAL (SELECT EXISTS (
               SELECT 1 FROM email_reply_evaluations e
                WHERE e.message_id = ANY($2::text[]) AND e.message_id = COALESCE(NULLIF(w.payload->'data'->'message'->>'message_id', ''),
                        NULLIF(w.payload->'data'->>'message_id', ''), NULLIF(w.payload->>'message_id', ''), w.payload->>'event_id')
                  AND TRIM(e.agent_reply_text) <> '' AND TRIM(e.agent_reply_text) = TRIM(w.payload->'data'->'message'->>'content')) AS yes) same
             WHERE w.source = 'email'
               AND w.event_type IN ('TICKET_CREATED', 'NEW_MESSAGE', 'REPLY_SENT')
               AND w.chat_id = ANY($1::text[])
               AND COALESCE(NULLIF(w.payload->'data'->'message'->>'message_id', ''), NULLIF(w.payload->'data'->>'message_id', ''),
                            NULLIF(w.payload->>'message_id', ''), w.payload->>'event_id') = ANY($2::text[])
             ORDER BY COALESCE((w.payload->'data'->'message'->>'created_at')::timestamptz, w.received_at) ASC`,
            [chatIds, items.map((i: any) => i.message_id)]
          ).catch((journeyErr: any) => {
            console.warn('[email-evaluations] Failed to fetch email journey:', journeyErr?.message);
            return [];
          })
        : Promise.resolve([]),
      ...uniqueReviewers.map(r => getSubmitterName(r)),
    ]);

    if (items.length > 0) {
      const notesByChatId: Record<string, any[]> = {};
      for (const row of noteRows) {
        const key = String(row.chat_id);
        if (!notesByChatId[key]) notesByChatId[key] = [];
        if (row.content && String(row.content).trim()) {
          notesByChatId[key].push({
            sender: (row.sender || 'Agent').trim(),
            content: String(row.content).trim(),
            created_at: row.created_at,
          });
        }
      }

      for (const item of items) {
        item.internal_notes =
          notesByChatId[String(item.chat_id)] ||
          notesByChatId[String(item.ticket_id)] ||
          [];
        const tsObj = typeof item.thread_summary === 'string'
          ? (() => { try { return JSON.parse(item.thread_summary); } catch { return null; } })()
          : item.thread_summary;
        item.ticket_summary = tsObj?.ticket_summary || tsObj?.core_query || null;
        if (tsObj && Array.isArray(tsObj.internal_notes)) {
          for (const n of tsObj.internal_notes) {
            const body = String(n?.content || '').trim();
            if (!body) continue;
            const ts = String(n?.sent_at || '');
            const dup = item.internal_notes.some((ex: any) => ex.content === body && (!ts || String(ex.created_at || '').slice(0, 16) === ts.slice(0, 16)));
            if (!dup) item.internal_notes.push({ sender: (n?.sender || 'Agent').trim(), content: body, created_at: ts || item.sent_at });
          }
        }
      }

      // The evaluated reply as it was sent: its author, time and attachments.
      const replyById = new Map<string, any>();
      for (const r of msgRows) {
        const p = r.payload || {};
        const msg = p.data?.message || {};
        const content = String(msg.content || p.data?.content || p.content || '').trim();
        const id = String(msg.message_id || p.data?.message_id || p.message_id || p.event_id);
        if ((!content && !r.same_text) || replyById.has(`${r.chat_id}|${id}`)) continue;
        const isInbound = r.event_type === 'NEW_MESSAGE' || r.event_type === 'TICKET_CREATED';
        const handledBy = String(p.handled_by || msg.author_type || '').toUpperCase();
        replyById.set(`${r.chat_id}|${id}`, {
          sentAt: msg.created_at || p.created_at || r.received_at,
          authorName: String(msg.sender || msg.sender_name || p.human_agent_info?.name || (isInbound ? (p.requester_info?.name || 'Customer') : 'Agent')).trim(),
          authorRole: isInbound ? 'customer' : handledBy === 'AI' ? 'ai' : 'agent',
          content: r.same_text ? undefined : content,
          attachments: (Array.isArray(msg.attachments) ? msg.attachments : []).filter((a: any) => a?.filename).map((a: any) => ({
            filename: String(a.filename), contentType: String(a.content_type || ''), url: a.url ? String(a.url) : undefined, inline: Boolean(a.inline),
          })),
        });
      }
      for (const item of items) {
        item.evaluated_reply = replyById.get(`${item.chat_id}|${item.message_id}`) ?? replyById.get(`${item.ticket_id}|${item.message_id}`);
      }
    }

    const mappedItems = (items || []).map((item: any) => {
      let reviewer = item.reviewed_by;
      if (reviewer) {
        reviewer = submitterCache.get(reviewer.trim().toLowerCase()) || reviewer;
      }
      let qaName = item.qa_name;
      if (qaName) {
        qaName = submitterCache.get(qaName.trim().toLowerCase()) || qaName;
      }
      return {
        ...item,
        reviewed_by: reviewer,
        qa_name: qaName || reviewer || 'Yashvi Chajjer',
      };
    });

    return NextResponse.json({
      ok: true,
      items: mappedItems,
      total: filteredTotal,
      summary: {
        totalCount: Number(summary.total_count || 0),
        pendingCount: Number(summary.pending_review_count || 0),
        pendingReviewCount: Number(summary.pending_review_count || 0),
        totalPendingReviewCount: Number(totalPendingCount || 0),
        reviewedCount: Number(summary.reviewed_count || 0),
        unscoredCount: isAdmin ? Number(summary.unscored_count || 0) : 0,
        completedCount: Number(summary.completed_count || 0),
        avgScore: Number(summary.avg_score || 0),
        complianceBreachCount: Number(summary.compliance_breach_count || 0),
        activeDisputesCount: Number(summary.active_disputes_count || 0),
        reviewedDisputesCount: Number(summary.reviewed_disputes_count || 0),
        qaDisputesCount: Number(summary.qa_disputes_count || 0),
        tlPendingDisputesCount: Number(summary.tl_pending_disputes_count || 0),
        tlHistoryDisputesCount: Number(summary.tl_history_disputes_count || 0),
        qaOverridesCount: Number(summary.qa_overrides_count || 0),
      },
      agentBreakdown: agentBreakdown || [],
      availableAgents: scopedAgentNames || (agentBreakdown || []).map((a: any) => a.agent_name),
      disputesOwner: tlOwns ? 'tl' : 'qa',
      assignedDispositions: (!readsAll && scopedDispositions) || allDispositions,
    });
  } catch (err: any) {
    console.error('[api/email-evaluations] Error:', err);
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
}

async function _POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action;

    // Action 1: QA submits evaluation review or saves override
    if (action === 'submit_review' || action === 'qa_override') {
      const { messageId, overrideScore, score, qaNotes } = body;
      let { parameterScores, compliancePassed, complianceIssues } = body;
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }

      const session = await getServerSession(authOptions).catch(() => null);
      const sessionUser = session?.user as any;
      const rawReviewer = sessionUser?.name && !sessionUser.name.includes('@')
        ? sessionUser.name
        : (sessionUser?.email || body.reviewedBy || '');
      const reviewerName = await getSubmitterName(rawReviewer);
      const reviewerEmail = sessionUser?.email || '';
      const role = sessionUser?.role || 'quality';
      const denied = denial(emailReviewDenial(sessionUser));
      if (denied) return denied;
      const tlOwns = await disputesOwnedByTL();

      let finalScore = score !== undefined && score !== null
        ? Number(score)
        : (overrideScore !== undefined && overrideScore !== null ? Number(overrideScore) : null);

      // Check if this evaluation has an active dispute
      const evalRows = await query<any>(EVAL_FOR_REVIEW_SQL, [messageId]);
      const existing = evalRows?.[0];
      if (!existing) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const tlDenied = await tlEmailGate({ role, email: reviewerEmail, name: reviewerName, existing, tlOwns, allowUndisputed: true });
      if (tlDenied) return tlDenied;
      if (role === 'tl') {
        // A TL changes parameter scores only; reasoning, gates, compliance and the overall score come from the server.
        parameterScores = tlEmailParamScores(parameterScores);
        compliancePassed = undefined;
        complianceIssues = undefined;
        const cfg = await readPortalConfig().catch(() => null);
        const recomputed = calculateEmailIQS({ ...(existing.parameter_scores || {}), ...parameterScores }, emailWeightMap(resolveEmailParameters(cfg?.emailRubric)), existing.intent_l1);
        finalScore = recomputed ?? (existing.qa_override_score != null ? Number(existing.qa_override_score) : existing.quality_score != null ? Number(existing.quality_score) : null);
      }
      // A TL reaches here only past the gate above, so their edit follows the QA audit rule even when QA owns disputes (a plain override).
      const reviewStatus = await reviewStatusAfter({ role, tlOwns: tlOwns || role === 'tl', existing, newScore: finalScore, compliancePassed: compliancePassed !== undefined ? Boolean(compliancePassed) : undefined, complianceIssues });

      if (role === 'quality' && !sessionUser?.isAdmin) {
        const { scopedDispositions } = await getScopedDispositionsForUser(reviewerEmail, role, false);
        if (scopedDispositions !== null && scopedDispositions.length > 0) {
          const intentRows = await query<any>(`
            SELECT c.intent_l1
            FROM email_reply_evaluations e
            JOIN email_conversations c ON e.ticket_id = c.id
            WHERE e.message_id = $1
          `, [messageId]);
          const itemIntent = (intentRows[0]?.intent_l1 || '').trim().toLowerCase();
          const allowed = scopedDispositions.map(d => d.trim().toLowerCase());
          if (itemIntent && !allowed.includes(itemIntent)) {
            return NextResponse.json({ error: 'Forbidden: You are not assigned to this email disposition' }, { status: 403 });
          }
        }
      }

      const wasDispute = existing && (existing.dispute_status === 'Under_Review' || existing.dispute_status === 'Raised');

      await query(
        `UPDATE email_reply_evaluations
         SET qa_override_score = $1,
             qa_notes = COALESCE($2, qa_notes),
             parameter_scores = CASE WHEN $3::text IS NOT NULL THEN COALESCE(parameter_scores, '{}'::jsonb) || $3::jsonb ELSE parameter_scores END,
             review_status = $8,
             dispute_status = CASE WHEN dispute_status IN ('Under_Review', 'Raised') THEN 'Resolved' ELSE dispute_status END,
             reviewed_by = $4,
             reviewed_at = NOW(),
             compliance_passed = CASE WHEN $5::boolean IS NOT NULL THEN $5::boolean ELSE compliance_passed END,
             compliance_issues = CASE WHEN $6::text[] IS NOT NULL THEN $6::text[] ELSE compliance_issues END,
             updated_at = NOW()
         WHERE message_id = $7`,
        [
          finalScore,
          qaNotes || null,
          parameterScores ? JSON.stringify(parameterScores) : null,
          reviewerName,
          compliancePassed !== undefined ? Boolean(compliancePassed) : null,
          complianceIssues !== undefined ? complianceIssues : null,
          messageId,
          reviewStatus,
        ]
      );

      // If resolving an active dispute, synchronize the linked iqs_flag and append discussion/audit entries
      if (wasDispute && existing?.flag_id) {
        const resolutionNote = qaNotes || `Dispute reviewed and resolved by ${role === 'tl' ? 'TL' : 'QA'}`;

        await storeUpdateIQSFlag(existing.flag_id, {
          status: 'reviewed',
          reviewedBy: reviewerName,
          reviewedAt: new Date().toISOString(),
          reviewNote: resolutionNote,
          updatedAt: new Date().toISOString(),
        });

        await storeAppendFlagComment({
          id: randomUUID(),
          flagId: existing.flag_id,
          authorEmail: reviewerEmail,
          authorName: reviewerName,
          role: role === 'tl' ? 'tl' : 'quality',
          content: `${role === 'tl' ? 'TL' : 'QA'} Review Submitted: Dispute resolved${finalScore !== null ? ` with score ${finalScore}%` : ''}${qaNotes ? ` - Notes: ${qaNotes}` : ''}`,
          createdAt: new Date().toISOString(),
        });

        await storeAppendAuditEntry({
          id: randomUUID(),
          action: 'dispute_resolved',
          chatId: existing.ticket_id || messageId,
          actorEmail: reviewerEmail,
          actorRole: role,
          ts: new Date().toISOString(),
          meta: { flagId: existing.flag_id, messageId, decision: 'Resolved', newScore: finalScore, notes: qaNotes, reviewerName },
        } as any);
      } else if (role === 'tl') {
        await storeAppendAuditEntry({
          id: randomUUID(),
          action: 'score_overridden',
          chatId: existing.ticket_id || messageId,
          actorEmail: reviewerEmail,
          actorRole: role,
          ts: new Date().toISOString(),
          meta: { messageId, oldScore: existing.qa_override_score ?? existing.quality_score, newScore: finalScore, parameterScores, reviewerName },
        } as any);
      }

      return NextResponse.json({
        ok: true,
        message: 'Review submitted successfully',
        wasDispute: Boolean(wasDispute),
      });
    }

    // Action 2: Agent or TL raises a dispute
    if (action === 'raise_dispute') {
      const { messageId, notes, challengedParams } = body;
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }

      const session = await getServerSession(authOptions).catch(() => null);
      const email = ((session?.user as any)?.email || session?.user?.name || '') as string;
      const role = ((session?.user as any)?.role || 'agent') as string;
      const isTL = role === 'tl' || body.raisedByRole === 'tl';
      const effectiveRaisedByRole = isTL ? 'tl' : 'ir';
      const initialDisputeStatus = isTL ? 'Under_Review' : 'Raised';
      const initialFlagStatus = isTL ? 'tl_forwarded' : 'pending';

      const submitterName = await getSubmitterName(email);

      // Fetch existing evaluation
      const evalRows = await query<any>(
        `SELECT id, ticket_id, message_id, agent_name, flag_id, dispute_status FROM email_reply_evaluations WHERE message_id = $1`,
        [messageId]
      );
      if (!evalRows.length) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const existing = evalRows[0];
      if (existing.dispute_status && existing.dispute_status !== 'None') {
        return NextResponse.json({ error: 'A dispute is already active for this evaluation' }, { status: 400 });
      }
      const flagId = existing.flag_id || randomUUID();
      const paramsArray = Array.isArray(challengedParams) ? challengedParams : [];

      const flag: IQSFlag = {
        id: flagId,
        scoreId: messageId,
        chatId: existing.ticket_id || messageId,
        messageId,
        agentName: existing.agent_name || submitterName,
        agentEmail: email,
        agentNote: notes || '',
        challengedParams: paramsArray,
        flaggedAt: new Date().toISOString(),
        raisedByRole: effectiveRaisedByRole,
        paramCategory: 'qa',
        status: initialFlagStatus,
      };

      await storeAppendIQSFlag(flag);

      await query(
        `UPDATE email_reply_evaluations
         SET dispute_status = $1,
             dispute_notes = $2,
             flag_id = $3,
             challenged_params = $4::jsonb,
             updated_at = NOW()
         WHERE message_id = $5`,
        [initialDisputeStatus, notes || 'Dispute raised regarding evaluation.', flagId, JSON.stringify(paramsArray), messageId]
      );

      if (isTL) {
        const agentRows = await query<any>(`SELECT qa_name FROM agents WHERE name ILIKE $1`, [existing.agent_name]);
        const targetQa = agentRows[0]?.qa_name ? await getSubmitterName(agentRows[0].qa_name) : 'Yashvi Chajjer';

        await storeAppendFlagComment({
          id: randomUUID(),
          flagId,
          authorEmail: email,
          authorName: submitterName,
          role: 'tl',
          content: notes ? `Forwarded to ${targetQa}: ${notes}` : `Forwarded to ${targetQa}`,
          createdAt: new Date().toISOString(),
        });
      }

      const auditAction = isTL ? 'tl_dispute_raised' : 'ir_dispute_raised';
      await storeAppendAuditEntry({
        id: randomUUID(),
        action: auditAction,
        chatId: existing.ticket_id || messageId,
        actorEmail: email,
        actorRole: role,
        ts: new Date().toISOString(),
        meta: { flagId, messageId, challengedParams: paramsArray, agentName: existing.agent_name, submitterName },
      } as any);

      return NextResponse.json({ ok: true, flagId, message: 'Dispute submitted successfully' });
    }

    // Action 2b: Agent cancels a pending dispute
    if (action === 'cancel_dispute') {
      const { messageId } = body;
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }

      const session = await getServerSession(authOptions).catch(() => null);
      const email = ((session?.user as any)?.email || session?.user?.name || '') as string;
      const role = ((session?.user as any)?.role || 'agent') as string;

      const evalRows = await query<any>(
        `SELECT id, ticket_id, message_id, dispute_status, flag_id FROM email_reply_evaluations WHERE message_id = $1`,
        [messageId]
      );
      if (!evalRows.length) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const existing = evalRows[0];
      if (existing.dispute_status !== 'Raised') {
        return NextResponse.json({ error: 'Can only cancel pending disputes awaiting TL review' }, { status: 400 });
      }

      if (existing.flag_id) {
        await storeUpdateIQSFlag(existing.flag_id, {
          status: 'cancelled',
          updatedAt: new Date().toISOString(),
        });
      }

      await query(
        `UPDATE email_reply_evaluations
         SET dispute_status = 'None',
             dispute_notes = NULL,
             challenged_params = '[]'::jsonb,
             updated_at = NOW()
         WHERE message_id = $1`,
        [messageId]
      );

      await storeAppendAuditEntry({
        id: randomUUID(),
        action: 'dispute_cancelled',
        chatId: existing.ticket_id || messageId,
        actorEmail: email,
        actorRole: role,
        ts: new Date().toISOString(),
        meta: { flagId: existing.flag_id, messageId },
      } as any);

      return NextResponse.json({ ok: true, message: 'Dispute cancelled successfully' });
    }

    // Action 3: QA resolves/rejects dispute (Page 7)
    if (action === 'resolve_dispute') {
      const { messageId, decision, notes, newScore, parameterScores, compliancePassed, complianceIssues } = body; // decision: 'Resolved' | 'Rejected'
      if (!messageId || !decision) {
        return NextResponse.json({ error: 'messageId and decision are required' }, { status: 400 });
      }

      const session = await getServerSession(authOptions).catch(() => null);
      const sessionUser = session?.user as any;
      const rawReviewer = sessionUser?.name && !sessionUser.name.includes('@')
        ? sessionUser.name
        : (sessionUser?.email || body.reviewedBy || '');
      const reviewerName = await getSubmitterName(rawReviewer);
      const reviewerEmail = sessionUser?.email || '';
      const role = sessionUser?.role || 'quality';
      const denied = denial(emailReviewDenial(sessionUser));
      if (denied) return denied;
      const tlOwns = await disputesOwnedByTL();

      const evalRows = await query<any>(EVAL_FOR_REVIEW_SQL, [messageId]);
      if (!evalRows.length) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const existing = evalRows[0];
      const tlDenied = await tlEmailGate({ role, email: reviewerEmail, name: reviewerName, existing, tlOwns });
      if (tlDenied) return tlDenied;

      if (role === 'quality' && !sessionUser?.isAdmin) {
        const { scopedDispositions } = await getScopedDispositionsForUser(reviewerEmail, role, false);
        if (scopedDispositions !== null && scopedDispositions.length > 0) {
          const intentRows = await query<any>(`
            SELECT c.intent_l1
            FROM email_reply_evaluations e
            JOIN email_conversations c ON e.ticket_id = c.id
            WHERE e.message_id = $1
          `, [messageId]);
          const itemIntent = (intentRows[0]?.intent_l1 || '').trim().toLowerCase();
          const allowed = scopedDispositions.map(d => d.trim().toLowerCase());
          if (itemIntent && !allowed.includes(itemIntent)) {
            return NextResponse.json({ error: 'Forbidden: You are not assigned to this email disposition' }, { status: 403 });
          }
        }
      }

      const flagId = existing.flag_id;

      const updateScore = newScore !== undefined && newScore !== null ? Number(newScore) : null;
      const finalNote = notes || `Dispute marked as ${decision}`;
      const reviewStatus = await reviewStatusAfter({ role, tlOwns, existing, newScore: updateScore, compliancePassed: compliancePassed !== undefined ? Boolean(compliancePassed) : undefined, complianceIssues });

      if (flagId) {
        await storeUpdateIQSFlag(flagId, {
          status: 'reviewed',
          reviewedBy: reviewerName,
          reviewedAt: new Date().toISOString(),
          reviewNote: finalNote,
          updatedAt: new Date().toISOString(),
        });

        await storeAppendFlagComment({
          id: randomUUID(),
          flagId,
          authorEmail: reviewerEmail,
          authorName: reviewerName,
          role: role === 'tl' ? 'tl' : 'quality',
          content: `${role === 'tl' ? 'TL' : 'QA'} Decision: ${decision}${notes ? ` - ${notes}` : ''}`,
          createdAt: new Date().toISOString(),
        });
      }

      await query(
        `UPDATE email_reply_evaluations
         SET dispute_status = $1::varchar,
             qa_notes = COALESCE(qa_notes, '') || ' [Dispute Decision: ' || $1::text || ' - ' || $2::text || ']',
             qa_override_score = CASE WHEN $3::numeric IS NOT NULL THEN $3::numeric ELSE qa_override_score END,
             parameter_scores = CASE WHEN $4::text IS NOT NULL THEN COALESCE(parameter_scores, '{}'::jsonb) || $4::jsonb ELSE parameter_scores END,
             compliance_passed = CASE WHEN $5::boolean IS NOT NULL THEN $5::boolean ELSE compliance_passed END,
             compliance_issues = CASE WHEN $6::text[] IS NOT NULL THEN $6::text[] ELSE compliance_issues END,
             review_status = $9,
             reviewed_by = COALESCE($7, reviewed_by),
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE message_id = $8`,
        [
          decision,
          notes || '',
          updateScore,
          parameterScores ? JSON.stringify(parameterScores) : null,
          compliancePassed !== undefined ? Boolean(compliancePassed) : null,
          complianceIssues !== undefined ? complianceIssues : null,
          reviewerName,
          messageId,
          reviewStatus,
        ]
      );

      await storeAppendAuditEntry({
        id: randomUUID(),
        action: 'dispute_resolved',
        chatId: existing.ticket_id || messageId,
        actorEmail: reviewerEmail,
        actorRole: role,
        ts: new Date().toISOString(),
        meta: { flagId, messageId, decision, newScore: updateScore, notes },
      } as any);

      return NextResponse.json({ ok: true, message: `Dispute marked as ${decision}` });
    }

    // Action 3b: TL forwards dispute to QA
    if (action === 'forward_dispute') {
      const { messageId, notes } = body;
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }

      const session = await getServerSession(authOptions).catch(() => null);
      const email = ((session?.user as any)?.email || session?.user?.name || '') as string;
      const role = ((session?.user as any)?.role || 'tl') as string;
      const submitterName = await getSubmitterName(email);

      if (role === 'tl' && (await disputesOwnedByTL())) {
        return NextResponse.json({ error: 'Disputes are resolved by the TL; use Resolve with the updated score' }, { status: 409 });
      }

      const evalRows = await query<any>(
        `SELECT id, ticket_id, message_id, flag_id, dispute_notes, challenged_params, agent_name FROM email_reply_evaluations WHERE message_id = $1`,
        [messageId]
      );
      if (!evalRows.length) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const existing = evalRows[0];

      if (role === 'tl') {
        const tlAgents = await getScopedAgentNamesForUser(email, submitterName, 'tl', false);
        if (tlAgents && tlAgents.length > 0) {
          const lowerTL = tlAgents.map(a => a.trim().toLowerCase());
          if (!lowerTL.includes((existing.agent_name || '').trim().toLowerCase())) {
            return NextResponse.json({ error: 'Forbidden: You can only act on disputes for your assigned agents' }, { status: 403 });
          }
        }
      }

      // An email whose intent is empty or owned by no QA cannot reach a responsible QA: the TL picks a topic, saved as the intent.
      {
        const defined = await getDefinedDispositions();
        const cur = await query<any>(`SELECT intent_l1 FROM email_conversations WHERE id = $1`, [existing.ticket_id]);
        if (defined.length > 0 && !findDefinedTopic(defined, cur[0]?.intent_l1)) {
          const picked = findDefinedTopic(defined, body.disposition);
          if (!picked) {
            return NextResponse.json({ error: 'topic_required', definedDispositions: defined }, { status: 422 });
          }
          await query(`UPDATE email_conversations SET intent_l1 = $1, updated_at = NOW() WHERE id = $2`, [picked, existing.ticket_id]);
        }
      }

      let flagId = existing.flag_id;

      if (!flagId) {
        // Backfill flag if it didn't exist
        flagId = randomUUID();
        const flag: IQSFlag = {
          id: flagId,
          scoreId: messageId,
          chatId: existing.ticket_id || messageId,
          messageId,
          agentName: existing.agent_name || 'Agent',
          agentEmail: email,
          agentNote: existing.dispute_notes || '',
          challengedParams: existing.challenged_params || [],
          flaggedAt: new Date().toISOString(),
          raisedByRole: 'ir',
          paramCategory: 'qa',
          status: 'tl_forwarded',
        };
        await storeAppendIQSFlag(flag);
      } else {
        await storeUpdateIQSFlag(flagId, {
          status: 'tl_forwarded',
          updatedAt: new Date().toISOString(),
        });
      }

      await query(
        `UPDATE email_reply_evaluations
         SET dispute_status = 'Under_Review',
             flag_id = $1,
             dispute_notes = COALESCE(dispute_notes, '') || CASE WHEN $2::text IS NOT NULL AND $2::text != '' THEN ' [TL Forward: ' || $2 || ']' ELSE '' END,
             updated_at = NOW()
         WHERE message_id = $3`,
        [flagId, notes || null, messageId]
      );

      const agentRows = await query<any>(`SELECT qa_name FROM agents WHERE name ILIKE $1`, [existing.agent_name]);
      const targetQa = agentRows[0]?.qa_name ? await getSubmitterName(agentRows[0].qa_name) : 'Yashvi Chajjer';

      await storeAppendFlagComment({
        id: randomUUID(),
        flagId,
        authorEmail: email,
        authorName: submitterName,
        role: 'tl',
        content: notes?.trim() ? `Forwarded to ${targetQa}: ${notes.trim()}` : `Forwarded to ${targetQa}`,
        createdAt: new Date().toISOString(),
      });

      await storeAppendAuditEntry({
        id: randomUUID(),
        action: 'tl_forwarded_dispute',
        chatId: existing.ticket_id || messageId,
        actorEmail: email,
        actorRole: role,
        ts: new Date().toISOString(),
        meta: { flagId, messageId, notes },
      } as any);

      return NextResponse.json({ ok: true, flagId, message: 'Dispute forwarded to QA successfully' });
    }

    // Action 3c: TL resolves a raised dispute at TL level (no QA review needed)
    if (action === 'tl_resolve_dispute') {
      const { messageId, notes } = body;
      // A TL's modal sends notes only; whatever else it posts is ignored (admin behaviour unchanged).
      const [newScore, parameterScores, compliancePassed, complianceIssues] = (await getServerSession(authOptions).catch(() => null) as any)?.user?.role === 'tl'
        ? [undefined, undefined, undefined, undefined] : [body.newScore, body.parameterScores, body.compliancePassed, body.complianceIssues];
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }
      const session = await getServerSession(authOptions).catch(() => null);
      const role = (session?.user as { role?: string } | undefined)?.role ?? '';
      if (!['admin', 'tl'].includes(role)) {
        return NextResponse.json({ error: 'Only a team lead can resolve a dispute at TL level' }, { status: 403 });
      }
      const email = ((session?.user as any)?.email || session?.user?.name || '') as string;
      const submitterName = await getSubmitterName(email);

      const evalRows = await query<any>(
        `SELECT e.id, e.ticket_id, e.message_id, e.flag_id, e.dispute_notes, e.agent_name, e.dispute_status, e.review_status,
                e.quality_score, e.qa_override_score, e.compliance_passed, e.compliance_issues,
                fl.raised_by_role AS flag_raised_by_role, fl.agent_email AS flag_agent_email
         FROM email_reply_evaluations e LEFT JOIN iqs_flags fl ON fl.id = e.flag_id
         WHERE e.message_id = $1`,
        [messageId]
      );
      if (!evalRows.length) {
        return NextResponse.json({ error: 'Evaluation not found' }, { status: 404 });
      }
      const existing = evalRows[0];
      const tlOwns = await disputesOwnedByTL();

      if (role === 'tl') {
        const tlAgents = await getScopedAgentNamesForUser(email, submitterName, 'tl', false);
        const lowerTL = (tlAgents || []).map(a => a.trim().toLowerCase());
        const mine = lowerTL.includes((existing.agent_name || '').trim().toLowerCase());
        // Old flow: only checked when the TL has agents. TL-owned flow: strict, a TL with no agents resolves nothing.
        if (tlOwns ? !mine : (tlAgents && tlAgents.length > 0 && !mine)) {
          return NextResponse.json({ error: 'Forbidden: You can only resolve disputes for your assigned agents' }, { status: 403 });
        }
        if (tlOwns) {
          if (!['Raised', 'Under_Review'].includes(existing.dispute_status)) {
            return NextResponse.json({ error: 'This dispute is not open for TL review' }, { status: 409 });
          }
          if (existing.flag_raised_by_role === 'tl' || (existing.flag_agent_email || '').toLowerCase() === email.toLowerCase()) {
            return NextResponse.json({ error: 'You cannot resolve a dispute you raised' }, { status: 403 });
          }
        }
      }

      const flagId = existing.flag_id;
      const updateScore = newScore !== undefined && newScore !== null && newScore !== '' ? Number(newScore) : null;
      if (updateScore !== null && !(updateScore >= 0 && updateScore <= 100)) {
        return NextResponse.json({ error: 'newScore must be a number from 0 to 100' }, { status: 400 });
      }
      const reviewStatus = await reviewStatusAfter({ role, tlOwns, existing, newScore: updateScore, compliancePassed: compliancePassed !== undefined ? Boolean(compliancePassed) : undefined, complianceIssues });

      if (flagId) {
        await storeUpdateIQSFlag(flagId, {
          status: 'reviewed',
          reviewedBy: email,
          reviewedAt: new Date().toISOString(),
          reviewNote: notes || 'Resolved query at TL level',
          updatedAt: new Date().toISOString(),
        });

        await storeAppendFlagComment({
          id: randomUUID(),
          flagId,
          authorEmail: email,
          authorName: submitterName,
          role: 'tl',
          content: `Reviewed by TL: ${notes || 'Resolved query at TL level'}${updateScore !== null ? ` (score updated to ${updateScore}%)` : ''}`,
          createdAt: new Date().toISOString(),
        });
      }

      await query(
        `UPDATE email_reply_evaluations
         SET dispute_status = 'Resolved',
             review_status = $4,
             reviewed_by = $1,
             reviewed_at = NOW(),
             qa_notes = COALESCE(qa_notes, '') || ' [TL Reviewed: ' || $2 || ']',
             dispute_notes = COALESCE(dispute_notes, '') || ' [TL Resolved: ' || $2 || ']',
             qa_override_score = CASE WHEN $5::numeric IS NOT NULL THEN $5::numeric ELSE qa_override_score END,
             parameter_scores = CASE WHEN $6::text IS NOT NULL THEN COALESCE(parameter_scores, '{}'::jsonb) || $6::jsonb ELSE parameter_scores END,
             compliance_passed = CASE WHEN $7::boolean IS NOT NULL THEN $7::boolean ELSE compliance_passed END,
             compliance_issues = CASE WHEN $8::text[] IS NOT NULL THEN $8::text[] ELSE compliance_issues END,
             updated_at = NOW()
         WHERE message_id = $3`,
        [
          submitterName,
          notes || 'Resolved query at TL level',
          messageId,
          reviewStatus,
          updateScore,
          parameterScores ? JSON.stringify(parameterScores) : null,
          compliancePassed !== undefined ? Boolean(compliancePassed) : null,
          complianceIssues !== undefined ? complianceIssues : null,
        ]
      );

      await storeAppendAuditEntry({
        id: randomUUID(),
        action: 'dispute_resolved',
        chatId: existing.ticket_id || messageId,
        actorEmail: email,
        actorRole: role,
        ts: new Date().toISOString(),
        meta: { flagId, messageId, notes, resolvedBy: 'tl', newScore: updateScore, reviewStatus },
      } as any);

      return NextResponse.json({ ok: true, message: 'Dispute resolved at TL level' });
    }

    // Action 4: Immediate sync re-evaluation of single reply
    if (action === 'evaluate_single') {
      const { messageId } = body;
      if (!messageId) {
        return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
      }
      const evalResult = await evaluateSingleReplySync(messageId);
      return NextResponse.json({ ok: true, evalResult });
    }

    // Action 5: Trigger batch jobs on demand
    if (action === 'trigger_batch') {
      const submitRes = await submitPendingEmailBatchJob();
      const collectRes = await collectAndProcessEmailBatchResults();
      return NextResponse.json({ ok: true, submit: submitRes, collect: collectRes });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[api/email-evaluations POST] Error:', err);
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
}

export const GET = withApiErrorLogging('api:email-evaluations', 'email', _GET);
export const POST = withApiErrorLogging('api:email-evaluations', 'email', _POST);
