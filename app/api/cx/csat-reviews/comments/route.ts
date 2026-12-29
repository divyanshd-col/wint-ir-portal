import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { query } from '@/lib/cx/db';
import {
  ensureCsatReasonSchema,
  type CsatReviewCommentRow,
  type CsatReviewRequestRow,
} from '@/lib/csat-reason-db';

export const dynamic = 'force-dynamic';

function getSessionInfo(session: any) {
  const user = (session?.user || {}) as Record<string, any>;
  const email = String(user.email || '').trim().toLowerCase();
  const name = String(user.name || email.split('@')[0] || 'User').trim();
  const role = String(user.role || (user.isAdmin ? 'admin' : 'agent')).toLowerCase();
  const isAdmin = role === 'admin' || Boolean(user.isAdmin);
  return { email, name, role, isAdmin };
}

function canAccessRequest(
  reqRow: CsatReviewRequestRow,
  user: { email: string; name: string; role: string; isAdmin: boolean }
) {
  if (user.isAdmin) return true;
  if (user.role !== 'tl') return false;
  const emailMatch = reqRow.raised_by_email && reqRow.raised_by_email.toLowerCase() === user.email;
  const tlMatch = reqRow.tl_name && reqRow.tl_name.toLowerCase() === user.name.toLowerCase();
  return Boolean(emailMatch || tlMatch);
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const user = getSessionInfo(session);
  if (!user.isAdmin && user.role !== 'tl') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await ensureCsatReasonSchema();

  const requestId = Number(new URL(req.url).searchParams.get('requestId'));
  if (!requestId || !Number.isFinite(requestId)) {
    return NextResponse.json({ error: 'Valid requestId is required.' }, { status: 400 });
  }

  const reqRows = await query<CsatReviewRequestRow>(
    `SELECT * FROM csat_review_requests WHERE id = $1 LIMIT 1`,
    [requestId]
  );
  const reqRow = reqRows[0];
  if (!reqRow) {
    return NextResponse.json({ error: 'Request not found.' }, { status: 404 });
  }
  if (!canAccessRequest(reqRow, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const comments = await query<CsatReviewCommentRow>(
    `SELECT *
     FROM csat_review_comments
     WHERE request_id = $1
     ORDER BY created_at ASC, id ASC`,
    [requestId]
  );

  return NextResponse.json({ ok: true, comments });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const user = getSessionInfo(session);
  if (!user.isAdmin && user.role !== 'tl') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await ensureCsatReasonSchema();

  const payload = await req.json().catch(() => ({}));
  const requestId = Number(payload.requestId);
  const body = String(payload.body || '').trim();

  if (!requestId || !Number.isFinite(requestId)) {
    return NextResponse.json({ error: 'Valid requestId is required.' }, { status: 400 });
  }
  if (!body) {
    return NextResponse.json({ error: 'Comment cannot be empty.' }, { status: 400 });
  }

  const reqRows = await query<CsatReviewRequestRow>(
    `SELECT * FROM csat_review_requests WHERE id = $1 LIMIT 1`,
    [requestId]
  );
  const reqRow = reqRows[0];
  if (!reqRow) {
    return NextResponse.json({ error: 'Request not found.' }, { status: 404 });
  }
  if (!canAccessRequest(reqRow, user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const authorRole: 'admin' | 'tl' = user.isAdmin ? 'admin' : 'tl';

  const inserted = await query<CsatReviewCommentRow>(
    `INSERT INTO csat_review_comments (request_id, author_email, author_name, author_role, body)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [requestId, user.email, user.name, authorRole, body]
  );

  return NextResponse.json({ ok: true, comment: inserted[0] }, { status: 201 });
}
