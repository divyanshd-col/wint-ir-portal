import { query } from './cx/db';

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
  `);

  schemaEnsured = true;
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
