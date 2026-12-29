import { query } from './cx/db';
import { CSAT_REASON_CATEGORIES, type CsatReasonCategoryDef, type CsatReasonSide } from './csat-reason';

let schemaEnsured = false;

export async function ensureCsatReasonSchema(): Promise<void> {
  if (schemaEnsured) return;

  await query(`
    ALTER TABLE conversations
      ADD COLUMN IF NOT EXISTS csat_reason_category VARCHAR(120),
      ADD COLUMN IF NOT EXISTS csat_reason_side VARCHAR(32),
      ADD COLUMN IF NOT EXISTS csat_reason_summary TEXT,
      ADD COLUMN IF NOT EXISTS original_csat_score SMALLINT,
      ADD COLUMN IF NOT EXISTS original_csat_label VARCHAR(32);

    CREATE TABLE IF NOT EXISTS csat_review_requests (
      id SERIAL PRIMARY KEY,
      chat_id VARCHAR(64) NOT NULL,
      agent_name VARCHAR(200),
      tl_name VARCHAR(200),
      request_type VARCHAR(24) NOT NULL DEFAULT 'rating',
      ai_category VARCHAR(120),
      ai_side VARCHAR(32),
      ai_summary TEXT,
      original_csat_score SMALLINT,
      original_csat_label VARCHAR(32),
      requested_category VARCHAR(120),
      tl_note TEXT NOT NULL,
      raised_by_email VARCHAR(255),
      raised_by_name VARCHAR(200),
      raised_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status VARCHAR(24) NOT NULL DEFAULT 'pending',
      reviewed_by_email VARCHAR(255),
      reviewed_by_name VARCHAR(200),
      reviewer_note TEXT,
      reviewed_at TIMESTAMPTZ,
      final_category VARCHAR(120),
      final_csat_label VARCHAR(32),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_csat_review_requests_chat_id ON csat_review_requests (chat_id);
    CREATE INDEX IF NOT EXISTS idx_csat_review_requests_status ON csat_review_requests (status);
    CREATE INDEX IF NOT EXISTS idx_csat_review_requests_tl_name ON csat_review_requests (tl_name);

    CREATE TABLE IF NOT EXISTS csat_review_comments (
      id SERIAL PRIMARY KEY,
      request_id INT NOT NULL REFERENCES csat_review_requests(id) ON DELETE CASCADE,
      author_email VARCHAR(255),
      author_name VARCHAR(200) NOT NULL,
      author_role VARCHAR(32) NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_csat_review_comments_request_id ON csat_review_comments (request_id);

    CREATE TABLE IF NOT EXISTS csat_review_settings (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      ai_enabled BOOLEAN NOT NULL DEFAULT true,
      updated_by_email VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO csat_review_settings (id, ai_enabled)
    VALUES (1, true)
    ON CONFLICT (id) DO NOTHING;

    CREATE TABLE IF NOT EXISTS csat_review_categories (
      id SERIAL PRIMARY KEY,
      slug VARCHAR(64) NOT NULL UNIQUE,
      label VARCHAR(120) NOT NULL UNIQUE,
      side VARCHAR(32) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INT NOT NULL DEFAULT 100,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Seed default categories once when the table is empty
  const existingCats = await query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM csat_review_categories`);
  if ((existingCats[0]?.cnt ?? 0) === 0) {
    for (let i = 0; i < CSAT_REASON_CATEGORIES.length; i++) {
      const c = CSAT_REASON_CATEGORIES[i];
      await query(
        `INSERT INTO csat_review_categories (slug, label, side, description, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (slug) DO NOTHING`,
        [c.id, c.label, c.side, c.description, (i + 1) * 10]
      );
    }
  }

  schemaEnsured = true;
}

export interface CsatReviewSettingsRow {
  ai_enabled: boolean;
  updated_by_email: string | null;
  updated_at: string;
}

export interface CsatReviewCategoryRow {
  id: number;
  slug: string;
  label: string;
  side: CsatReasonSide;
  description: string;
  sort_order: number;
  is_active: boolean;
}

export function slugifyCsatCategory(label: string): string {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 56);
  return base || `cat_${Date.now()}`;
}

export async function getCsatReviewSettings(): Promise<{ aiEnabled: boolean; updatedByEmail: string | null; updatedAt: string | null }> {
  await ensureCsatReasonSchema();
  const rows = await query<CsatReviewSettingsRow>(
    `SELECT ai_enabled, updated_by_email, updated_at FROM csat_review_settings WHERE id = 1 LIMIT 1`
  );
  const row = rows[0];
  return {
    aiEnabled: row ? Boolean(row.ai_enabled) : true,
    updatedByEmail: row?.updated_by_email ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

export async function setCsatAiEnabled(aiEnabled: boolean, updatedByEmail: string): Promise<void> {
  await ensureCsatReasonSchema();
  await query(
    `INSERT INTO csat_review_settings (id, ai_enabled, updated_by_email, updated_at)
     VALUES (1, $1, $2, NOW())
     ON CONFLICT (id) DO UPDATE
       SET ai_enabled = EXCLUDED.ai_enabled,
           updated_by_email = EXCLUDED.updated_by_email,
           updated_at = NOW()`,
    [Boolean(aiEnabled), updatedByEmail]
  );
}

export async function getActiveCsatCategories(): Promise<(CsatReasonCategoryDef & { dbId: number })[]> {
  await ensureCsatReasonSchema();
  const rows = await query<CsatReviewCategoryRow>(
    `SELECT id, slug, label, side, description, sort_order, is_active
     FROM csat_review_categories
     WHERE is_active = true
     ORDER BY
       CASE side WHEN 'our_side' THEN 1 WHEN 'outside_control' THEN 2 ELSE 3 END,
       sort_order ASC,
       label ASC`
  );
  if (rows.length === 0) {
    return CSAT_REASON_CATEGORIES.map((c, idx) => ({ ...c, dbId: -(idx + 1) }));
  }
  return rows.map(r => ({
    dbId: r.id,
    id: r.slug,
    label: r.label,
    side: (r.side === 'our_side' || r.side === 'outside_control' ? r.side : 'other') as CsatReasonSide,
    description: r.description || '',
  }));
}

export async function addCsatCategory(params: {
  label: string;
  side: CsatReasonSide;
  description?: string;
}): Promise<CsatReviewCategoryRow> {
  await ensureCsatReasonSchema();
  const label = params.label.trim().slice(0, 120);
  const slug = slugifyCsatCategory(label);
  const side: CsatReasonSide =
    params.side === 'our_side' || params.side === 'outside_control' ? params.side : 'other';
  const description = String(params.description || '').trim().slice(0, 400);

  // Reactivate if a soft-removed row matches by label or slug
  const existing = await query<CsatReviewCategoryRow>(
    `SELECT * FROM csat_review_categories WHERE LOWER(label) = LOWER($1) OR slug = $2 LIMIT 1`,
    [label, slug]
  );
  if (existing[0]) {
    if (existing[0].is_active) {
      throw new Error('A category with this name already exists.');
    }
    const reactivated = await query<CsatReviewCategoryRow>(
      `UPDATE csat_review_categories
       SET label = $2, side = $3, description = $4, is_active = true, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [existing[0].id, label, side, description]
    );
    return reactivated[0];
  }

  const inserted = await query<CsatReviewCategoryRow>(
    `INSERT INTO csat_review_categories (slug, label, side, description, sort_order, is_active)
     VALUES ($1, $2, $3, $4, 100, true)
     RETURNING *`,
    [slug, label, side, description]
  );
  return inserted[0];
}

export async function removeCsatCategory(id: number): Promise<void> {
  await ensureCsatReasonSchema();
  const active = await query<{ id: number; slug: string }>(
    `SELECT id, slug FROM csat_review_categories WHERE is_active = true`
  );
  const target = active.find(c => c.id === id);
  if (!target) {
    throw new Error('Category not found.');
  }
  if (target.slug === 'others') {
    throw new Error('The fallback "Others" category cannot be removed.');
  }
  if (active.length <= 1) {
    throw new Error('At least one category must remain active.');
  }
  await query(
    `UPDATE csat_review_categories SET is_active = false, updated_at = NOW() WHERE id = $1`,
    [id]
  );
}

export interface CsatReviewRequestRow {
  id: number;
  chat_id: string;
  agent_name: string | null;
  tl_name: string | null;
  request_type: 'category' | 'rating' | 'both';
  ai_category: string | null;
  ai_side: string | null;
  ai_summary: string | null;
  original_csat_score: number | null;
  original_csat_label: string | null;
  requested_category: string | null;
  tl_note: string;
  raised_by_email: string | null;
  raised_by_name: string | null;
  raised_at: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reviewed_by_email: string | null;
  reviewed_by_name: string | null;
  reviewer_note: string | null;
  reviewed_at: string | null;
  final_category: string | null;
  final_csat_label: string | null;
}

export interface CsatReviewCommentRow {
  id: number;
  request_id: number;
  author_email: string | null;
  author_name: string;
  author_role: 'tl' | 'admin';
  body: string;
  created_at: string;
}
