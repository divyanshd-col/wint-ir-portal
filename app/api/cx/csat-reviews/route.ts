import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { query } from '@/lib/cx/db';
import {
  ensureCsatReasonSchema,
  getActiveCsatCategories,
  type CsatReviewRequestRow,
} from '@/lib/csat-reason-db';
import type { CsatReasonCategoryDef } from '@/lib/csat-reason';

function resolveCategory(
  input: string,
  categories: readonly CsatReasonCategoryDef[]
): CsatReasonCategoryDef | null {
  const norm = input.trim().toLowerCase();
  if (!norm) return null;
  return (
    categories.find(c => c.label.toLowerCase() === norm || c.id.toLowerCase() === norm) || null
  );
}

export const dynamic = 'force-dynamic';

function getSessionInfo(session: any) {
  const user = (session?.user || {}) as Record<string, any>;
  const email = String(user.email || '').trim().toLowerCase();
  const name = String(user.name || email.split('@')[0] || 'User').trim();
  const role = String(user.role || (user.isAdmin ? 'admin' : 'agent')).toLowerCase();
  const isAdmin = role === 'admin' || Boolean(user.isAdmin);
  return { email, name, role, isAdmin };
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { email, name, role, isAdmin } = getSessionInfo(session);
  if (!isAdmin && role !== 'tl') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await ensureCsatReasonSchema();

  const { searchParams } = new URL(req.url);
  const chatId = searchParams.get('chatId')?.trim();
  const statusFilter = (searchParams.get('status') || 'all').trim().toLowerCase();

  // Single-chat lookup (TL & Admin only)
  if (chatId) {
    const [convRows, reqRows] = await Promise.all([
      query<any>(
        `SELECT c.id::text AS chat_id,
                c.csat_score,
                c.csat_label,
                c.original_csat_score,
                c.original_csat_label,
                c.csat_reason_category,
                c.csat_reason_side,
                c.csat_reason_summary,
                a.name AS agent_name,
                a.tl_name
         FROM conversations c
         LEFT JOIN agents a ON a.id = c.agent_id
         WHERE c.id::text = $1
         LIMIT 1`,
        [chatId]
      ),
      query<CsatReviewRequestRow>(
        `SELECT *
         FROM csat_review_requests
         WHERE chat_id = $1
         ORDER BY raised_at DESC, id DESC`,
        [chatId]
      ),
    ]);

    return NextResponse.json({
      ok: true,
      conversation: convRows[0] || null,
      requests: reqRows,
    });
  }

  // List view (TL & Admin)
  if (!isAdmin && role !== 'tl') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const whereClauses: string[] = ['1=1'];
  const params: any[] = [];

  if (!isAdmin && role === 'tl') {
    params.push(email, name.toLowerCase());
    whereClauses.push(
      `(LOWER(COALESCE(r.raised_by_email, '')) = $${params.length - 1} OR LOWER(COALESCE(r.tl_name, '')) = $${params.length} OR LOWER(COALESCE(a.tl_name, '')) = $${params.length})`
    );
  }

  if (statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'rejected' || statusFilter === 'cancelled') {
    params.push(statusFilter);
    whereClauses.push(`r.status = $${params.length}`);
  }

  const [requests, tlStatsRows, categoryBreakdownRows] = await Promise.all([
    query<CsatReviewRequestRow & {
      current_csat_label: string | null;
      current_csat_score: number | null;
      disposition: string | null;
      iqs_score: number | null;
      parameters: any;
      closed_at: string | null;
      conversation_type: string | null;
      mobile_number: string | null;
      tl_comment_count: number;
      admin_comment_count: number;
    }>(
      `SELECT r.*,
              c.csat_label AS current_csat_label,
              c.csat_score AS current_csat_score,
              c.closed_at,
              c.conversation_type,
              ct.phone AS mobile_number,
              c.tags->>'disposition' AS disposition,
              s.iqs_score,
              s.parameters,
              (CASE WHEN NULLIF(TRIM(COALESCE(r.tl_note, '')), '') IS NOT NULL THEN 1 ELSE 0 END
               + COALESCE(cc.tl_extra, 0))::int AS tl_comment_count,
              (CASE WHEN r.status IN ('approved', 'rejected') AND NULLIF(TRIM(COALESCE(r.reviewer_note, '')), '') IS NOT NULL THEN 1 ELSE 0 END
               + COALESCE(cc.admin_extra, 0))::int AS admin_comment_count
       FROM csat_review_requests r
       LEFT JOIN conversations c ON c.id::text = r.chat_id
       LEFT JOIN agents a ON a.id = c.agent_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN iqs_scores s ON s.chat_id = c.id
       LEFT JOIN (
         SELECT request_id,
                COUNT(*) FILTER (WHERE author_role = 'tl')::int AS tl_extra,
                COUNT(*) FILTER (WHERE author_role = 'admin')::int AS admin_extra
         FROM csat_review_comments
         GROUP BY request_id
       ) cc ON cc.request_id = r.id
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY
         CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
         r.raised_at DESC,
         r.id DESC
       LIMIT 200`,
      params
    ),
    isAdmin
      ? query<any>(
          `SELECT COALESCE(NULLIF(TRIM(tl_name), ''), NULLIF(TRIM(raised_by_name), ''), 'Unknown') AS tl_name,
                  COUNT(*)::int AS raised,
                  COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
                  COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
                  COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
           FROM csat_review_requests
           GROUP BY 1
           ORDER BY raised DESC, tl_name ASC`
        )
      : Promise.resolve([]),
    isAdmin
      ? query<any>(
          `SELECT csat_reason_category AS category,
                  csat_reason_side AS side,
                  COUNT(*)::int AS count
           FROM conversations
           WHERE csat_reason_category IS NOT NULL
           GROUP BY 1, 2
           ORDER BY count DESC`
        )
      : Promise.resolve([]),
  ]);

  const tlStats = (tlStatsRows || []).map((t: any) => {
    const decided = Number(t.approved || 0) + Number(t.rejected || 0);
    return {
      tlName: t.tl_name,
      raised: Number(t.raised || 0),
      pending: Number(t.pending || 0),
      approved: Number(t.approved || 0),
      rejected: Number(t.rejected || 0),
      approvalPct: decided > 0 ? Math.round((Number(t.approved || 0) / decided) * 100) : null,
    };
  });

  return NextResponse.json({
    ok: true,
    requests,
    tlStats,
    categoryBreakdown: categoryBreakdownRows,
  });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { email, name, role, isAdmin } = getSessionInfo(session);
  if (!isAdmin && role !== 'tl') {
    return NextResponse.json({ error: 'Only Team Leads or Admins can request a CSAT review.' }, { status: 403 });
  }

  await ensureCsatReasonSchema();

  const body = await req.json().catch(() => ({}));
  const chatId = String(body.chatId || '').trim();
  const requestType = String(body.requestType || 'rating').trim().toLowerCase();
  const requestedCategoryRaw = String(body.requestedCategory || '').trim();
  const tlNote = String(body.tlNote || '').trim();

  if (!chatId) {
    return NextResponse.json({ error: 'chatId is required.' }, { status: 400 });
  }
  if (!['category', 'rating', 'both'].includes(requestType)) {
    return NextResponse.json({ error: 'requestType must be category, rating, or both.' }, { status: 400 });
  }
  if (!tlNote) {
    return NextResponse.json({ error: 'Please add a short reason/comment before submitting.' }, { status: 400 });
  }

  const activeCategories = await getActiveCsatCategories();
  const matchedReqCat = requestedCategoryRaw
    ? resolveCategory(requestedCategoryRaw, activeCategories)
    : null;
  const normalizedReqCat = matchedReqCat ? matchedReqCat.label : null;

  if ((requestType === 'category' || requestType === 'both') && !normalizedReqCat) {
    return NextResponse.json({ error: 'Please select a valid category.' }, { status: 400 });
  }

  const [convRows, existingPending] = await Promise.all([
    query<any>(
      `SELECT c.id::text AS chat_id,
              c.csat_score,
              c.csat_label,
              c.original_csat_score,
              c.original_csat_label,
              c.csat_reason_category,
              c.csat_reason_side,
              c.csat_reason_summary,
              a.name AS agent_name,
              a.tl_name
       FROM conversations c
       LEFT JOIN agents a ON a.id = c.agent_id
       WHERE c.id::text = $1
       LIMIT 1`,
      [chatId]
    ),
    query<{ id: number }>(
      `SELECT id FROM csat_review_requests WHERE chat_id = $1 AND status = 'pending' LIMIT 1`,
      [chatId]
    ),
  ]);

  const conv = convRows[0];
  if (!conv) {
    return NextResponse.json({ error: 'Chat not found.' }, { status: 404 });
  }
  if (existingPending.length > 0) {
    return NextResponse.json(
      { error: 'A CSAT review request is already pending for this chat.' },
      { status: 409 }
    );
  }

  const tlName = conv.tl_name || (role === 'tl' ? name : 'Admin');

  const inserted = await query<CsatReviewRequestRow>(
    `INSERT INTO csat_review_requests (
       chat_id, agent_name, tl_name, request_type,
       ai_category, ai_side, ai_summary,
       original_csat_score, original_csat_label,
       requested_category, tl_note,
       raised_by_email, raised_by_name, status
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending')
     RETURNING *`,
    [
      chatId,
      conv.agent_name || null,
      tlName,
      requestType,
      conv.csat_reason_category || null,
      conv.csat_reason_side || null,
      conv.csat_reason_summary || null,
      conv.original_csat_score ?? conv.csat_score ?? null,
      conv.original_csat_label ?? conv.csat_label ?? null,
      normalizedReqCat,
      tlNote,
      email,
      name,
    ]
  );

  return NextResponse.json({ ok: true, request: inserted[0] }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { email, name, role, isAdmin } = getSessionInfo(session);

  await ensureCsatReasonSchema();

  const body = await req.json().catch(() => ({}));
  const id = Number(body.id);
  const decision = String(body.decision || '').trim().toLowerCase();
  const reviewerNote = String(body.reviewerNote || '').trim();
  const finalCategoryRaw = body.finalCategory ? String(body.finalCategory).trim() : '';

  if (!id || !Number.isFinite(id)) {
    return NextResponse.json({ error: 'Valid request id is required.' }, { status: 400 });
  }
  if (decision !== 'approved' && decision !== 'rejected' && decision !== 'cancelled' && decision !== 'reopen') {
    return NextResponse.json({ error: 'decision must be approved, rejected, cancelled, or reopen.' }, { status: 400 });
  }

  if (decision !== 'cancelled' && !isAdmin) {
    return NextResponse.json({ error: 'Only Admins can approve, reject, or reopen CSAT review requests.' }, { status: 403 });
  }
  if (decision === 'cancelled' && role !== 'tl') {
    return NextResponse.json({ error: 'Only Team Leads can cancel CSAT review requests.' }, { status: 403 });
  }

  const existingRows = await query<CsatReviewRequestRow>(
    `SELECT * FROM csat_review_requests WHERE id = $1 LIMIT 1`,
    [id]
  );
  const existing = existingRows[0];
  if (!existing) {
    return NextResponse.json({ error: 'CSAT review request not found.' }, { status: 404 });
  }

  if (decision === 'reopen') {
    if (existing.status !== 'rejected' && existing.status !== 'approved') {
      return NextResponse.json({ error: 'Only approved or rejected requests can be reopened.' }, { status: 409 });
    }

    // If reopening an approved request, restore the original CSAT score/label and AI category on the conversation
    if (existing.status === 'approved') {
      const revertRating = existing.request_type === 'rating' || existing.request_type === 'both';
      const revertCategory =
        existing.request_type === 'category' ||
        existing.request_type === 'both' ||
        Boolean(existing.final_category && existing.final_category !== existing.ai_category);

      if (revertRating && revertCategory) {
        await query(
          `UPDATE conversations
           SET csat_score = COALESCE(original_csat_score, csat_score),
               csat_label = COALESCE(original_csat_label, csat_label),
               bifurcated_csat_label = COALESCE(original_csat_label, csat_label),
               original_csat_score = NULL,
               original_csat_label = NULL,
               csat_reason_category = $2,
               csat_reason_side = $3,
               updated_at = NOW()
           WHERE id::text = $1`,
          [existing.chat_id, existing.ai_category, existing.ai_side]
        );
      } else if (revertRating) {
        await query(
          `UPDATE conversations
           SET csat_score = COALESCE(original_csat_score, csat_score),
               csat_label = COALESCE(original_csat_label, csat_label),
               bifurcated_csat_label = COALESCE(original_csat_label, csat_label),
               original_csat_score = NULL,
               original_csat_label = NULL,
               updated_at = NOW()
           WHERE id::text = $1`,
          [existing.chat_id]
        );
      } else if (revertCategory) {
        await query(
          `UPDATE conversations
           SET csat_reason_category = $2,
               csat_reason_side = $3,
               updated_at = NOW()
           WHERE id::text = $1`,
          [existing.chat_id, existing.ai_category, existing.ai_side]
        );
      }
    }

    const reopened = await query<CsatReviewRequestRow>(
      `UPDATE csat_review_requests
       SET status = 'pending',
           reviewed_by_email = NULL,
           reviewed_by_name = NULL,
           reviewer_note = NULL,
           reviewed_at = NULL,
           final_category = NULL,
           final_csat_label = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );
    return NextResponse.json({ ok: true, request: reopened[0] });
  }

  if (existing.status !== 'pending') {
    return NextResponse.json({ error: 'This request has already been closed.' }, { status: 409 });
  }

  if (decision === 'cancelled' && !isAdmin) {
    const ownsByEmail = existing.raised_by_email && existing.raised_by_email.toLowerCase() === email;
    const ownsByTl = existing.tl_name && existing.tl_name.toLowerCase() === name.toLowerCase();
    if (!ownsByEmail && !ownsByTl) {
      return NextResponse.json({ error: 'You can only cancel requests raised for your team.' }, { status: 403 });
    }
  }

  let finalCategory: string | null = existing.ai_category;
  let finalCsatLabel: string | null = existing.original_csat_label;

  if (decision === 'approved') {
    const updateRating = existing.request_type === 'rating' || existing.request_type === 'both';
    const updateCategory = existing.request_type === 'category' || existing.request_type === 'both' || Boolean(finalCategoryRaw);

    const activeCategories = updateCategory ? await getActiveCsatCategories() : [];
    const targetCatInput = finalCategoryRaw || existing.requested_category || '';
    const catObj = updateCategory && targetCatInput
      ? resolveCategory(targetCatInput, activeCategories) || {
          id: 'custom',
          label: targetCatInput,
          side: (existing.ai_side === 'our_side' || existing.ai_side === 'outside_control'
            ? existing.ai_side
            : 'other') as CsatReasonCategoryDef['side'],
          description: '',
        }
      : null;

    if (updateRating && catObj) {
      await query(
        `UPDATE conversations
         SET original_csat_score = COALESCE(original_csat_score, csat_score),
             original_csat_label = COALESCE(original_csat_label, csat_label),
             csat_score = 5,
             csat_label = 'good',
             bifurcated_csat_label = 'good',
             csat_reason_category = $2,
             csat_reason_side = $3,
             updated_at = NOW()
         WHERE id::text = $1`,
        [existing.chat_id, catObj.label, catObj.side]
      );
      finalCategory = catObj.label;
      finalCsatLabel = 'good';
    } else if (updateRating) {
      await query(
        `UPDATE conversations
         SET original_csat_score = COALESCE(original_csat_score, csat_score),
             original_csat_label = COALESCE(original_csat_label, csat_label),
             csat_score = 5,
             csat_label = 'good',
             bifurcated_csat_label = 'good',
             updated_at = NOW()
         WHERE id::text = $1`,
        [existing.chat_id]
      );
      finalCsatLabel = 'good';
    } else if (catObj) {
      await query(
        `UPDATE conversations
         SET csat_reason_category = $2,
             csat_reason_side = $3,
             updated_at = NOW()
         WHERE id::text = $1`,
        [existing.chat_id, catObj.label, catObj.side]
      );
      finalCategory = catObj.label;
    }
  }

  const updated = await query<CsatReviewRequestRow>(
    `UPDATE csat_review_requests
     SET status = $2,
         reviewed_by_email = $3,
         reviewed_by_name = $4,
         reviewer_note = $5,
         reviewed_at = NOW(),
         final_category = $6,
         final_csat_label = $7,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id, decision, email, name, reviewerNote || null, finalCategory, finalCsatLabel]
  );

  return NextResponse.json({ ok: true, request: updated[0] });
}
