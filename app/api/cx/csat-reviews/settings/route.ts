import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import {
  addCsatCategory,
  getActiveCsatCategories,
  getCsatReviewSettings,
  removeCsatCategory,
  setCsatAiEnabled,
} from '@/lib/csat-reason-db';
import type { CsatReasonSide } from '@/lib/csat-reason';

export const dynamic = 'force-dynamic';

function getSessionInfo(session: any) {
  const user = (session?.user || {}) as Record<string, any>;
  const email = String(user.email || '').trim().toLowerCase();
  const role = String(user.role || (user.isAdmin ? 'admin' : 'agent')).toLowerCase();
  const isAdmin = role === 'admin' || Boolean(user.isAdmin) || Boolean(user.isSuperAdmin);
  return { email, role, isAdmin };
}

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { role, isAdmin } = getSessionInfo(session);
  if (!isAdmin && role !== 'tl') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [settings, categories] = await Promise.all([
    getCsatReviewSettings(),
    getActiveCsatCategories(),
  ]);

  return NextResponse.json({
    ok: true,
    aiEnabled: settings.aiEnabled,
    updatedByEmail: settings.updatedByEmail,
    updatedAt: settings.updatedAt,
    categories,
  });
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { email, isAdmin } = getSessionInfo(session);
  if (!isAdmin) {
    return NextResponse.json({ error: 'Only Admins can update CSAT Review settings.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  if (typeof body.aiEnabled !== 'boolean') {
    return NextResponse.json({ error: 'aiEnabled must be a boolean.' }, { status: 400 });
  }

  await setCsatAiEnabled(body.aiEnabled, email);
  return NextResponse.json({ ok: true, aiEnabled: body.aiEnabled });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { isAdmin } = getSessionInfo(session);
  if (!isAdmin) {
    return NextResponse.json({ error: 'Only Admins can add CSAT categories.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const label = String(body.label || '').trim();
  const sideRaw = String(body.side || 'outside_control').trim();
  const description = String(body.description || '').trim();

  if (!label || label.length < 2) {
    return NextResponse.json({ error: 'Category name must be at least 2 characters.' }, { status: 400 });
  }
  if (!['our_side', 'outside_control', 'other'].includes(sideRaw)) {
    return NextResponse.json({ error: 'Invalid category side.' }, { status: 400 });
  }

  try {
    await addCsatCategory({ label, side: sideRaw as CsatReasonSide, description });
    const categories = await getActiveCsatCategories();
    return NextResponse.json({ ok: true, categories }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not add category.' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { isAdmin } = getSessionInfo(session);
  if (!isAdmin) {
    return NextResponse.json({ error: 'Only Admins can remove CSAT categories.' }, { status: 403 });
  }

  const idParam = Number(new URL(req.url).searchParams.get('id'));
  if (!idParam || !Number.isFinite(idParam)) {
    return NextResponse.json({ error: 'Valid category id is required.' }, { status: 400 });
  }

  try {
    await removeCsatCategory(idParam);
    const categories = await getActiveCsatCategories();
    return NextResponse.json({ ok: true, categories });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not remove category.' }, { status: 400 });
  }
}
