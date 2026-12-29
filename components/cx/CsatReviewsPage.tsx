'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import StatCard from '@/components/shell/StatCard';
import Modal from '@/components/shell/Modal';
import { tabStyle } from '@/components/quality/FilterMenu';
import EvalPanel from '@/components/quality/EvalPanel';
import {
  CSAT_REASON_CATEGORIES,
  CSAT_SIDE_LABELS,
  formatCsatLabel,
  type CsatReasonCategoryDef,
  type CsatReasonSide,
} from '@/lib/csat-reason';

interface CsatReviewRow {
  id: number;
  chat_id: string;
  agent_name: string | null;
  tl_name: string | null;
  request_type: 'category' | 'rating' | 'both';
  ai_category: string | null;
  ai_side: CsatReasonSide | null;
  ai_summary: string | null;
  original_csat_score: number | null;
  original_csat_label: string | null;
  current_csat_label: string | null;
  current_csat_score: number | null;
  requested_category: string | null;
  tl_note: string;
  raised_by_name: string | null;
  raised_at: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reviewed_by_name: string | null;
  reviewer_note: string | null;
  reviewed_at: string | null;
  final_category: string | null;
  final_csat_label: string | null;
  disposition: string | null;
  iqs_score: number | null;
  parameters?: Record<string, { score: any; reasoning: string }> | null;
  closed_at?: string | null;
  conversation_type?: 'bot' | 'agent' | 'hybrid' | null;
  mobile_number?: string | null;
  tl_comment_count?: number;
  admin_comment_count?: number;
}

interface CsatComment {
  id: number;
  request_id: number;
  author_name: string;
  author_role: 'tl' | 'admin';
  body: string;
  created_at: string;
}

function fmtDateTime(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

interface TlStat {
  tlName: string;
  raised: number;
  pending: number;
  approved: number;
  rejected: number;
  approvalPct: number | null;
}

interface CategoryCount {
  category: string;
  side: CsatReasonSide | null;
  count: number;
}

const REQUEST_TYPE_LABEL: Record<string, string> = {
  category: 'Category change',
  rating: 'Rating upgrade',
  both: 'Category & rating',
};

function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

export default function CsatReviewsPage({ isAdmin }: { isAdmin: boolean }) {
  const [view, setView] = useState<'queue' | 'tl-stats' | 'categories'>('queue');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'cancelled'>('all');
  const [requests, setRequests] = useState<CsatReviewRow[]>([]);
  const [tlStats, setTlStats] = useState<TlStat[]>([]);
  const [categories, setCategories] = useState<CategoryCount[]>([]);
  const [activeCategories, setActiveCategories] = useState<readonly CsatReasonCategoryDef[]>(CSAT_REASON_CATEGORIES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Inline decision state (Admin)
  const [activeId, setActiveId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [reviewerNote, setReviewerNote] = useState('');
  const [finalCategory, setFinalCategory] = useState('');
  const [acting, setActing] = useState(false);

  // Comments modal state (TL & Admin)
  const seenStorageKey = isAdmin ? 'csat_reviews_seen_admin_v1' : 'csat_reviews_seen_tl_v1';
  const [seenCounts, setSeenCounts] = useState<Record<number, number>>({});
  const [commentRowId, setCommentRowId] = useState<number | null>(null);
  const [comments, setComments] = useState<CsatComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSending, setCommentSending] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(seenStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') setSeenCounts(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [seenStorageKey]);

  const markCommentsSeen = useCallback(
    (requestId: number, count: number) => {
      setSeenCounts(prev => {
        const next = { ...prev, [requestId]: count };
        try {
          window.localStorage.setItem(seenStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [seenStorageKey]
  );

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    if (!silent) setError(null);
    try {
      const res = await fetch('/api/cx/csat-reviews');
      const data = await res.json();
      if (!res.ok) {
        if (!silent) setError(data.error || 'Failed to load CSAT reviews.');
      } else {
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        setTlStats(Array.isArray(data.tlStats) ? data.tlStats : []);
        setCategories(Array.isArray(data.categoryBreakdown) ? data.categoryBreakdown : []);
      }
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Failed to load CSAT reviews.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    fetch('/api/cx/csat-reviews/settings')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d?.ok && Array.isArray(d.categories) && d.categories.length > 0) {
          setActiveCategories(d.categories);
        }
      })
      .catch(() => {});
  }, []);

  // Real-time background refresh for comment counts & new requests
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        load({ silent: true });
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [load]);

  const loadComments = useCallback(async (requestId: number, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setCommentsLoading(true);
    if (!silent) setCommentError(null);
    try {
      const res = await fetch(`/api/cx/csat-reviews/comments?requestId=${encodeURIComponent(String(requestId))}`);
      const data = await res.json();
      if (!res.ok) {
        if (!silent) setCommentError(data.error || 'Could not load comments.');
      } else {
        setComments(Array.isArray(data.comments) ? data.comments : []);
      }
    } catch (err: any) {
      if (!silent) setCommentError(err?.message || 'Could not load comments.');
    } finally {
      if (!silent) setCommentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (commentRowId == null) return;
    loadComments(commentRowId);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadComments(commentRowId, { silent: true });
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [commentRowId, loadComments]);

  // Keep the currently open row marked as seen as live counts update
  useEffect(() => {
    if (commentRowId == null) return;
    const row = requests.find(r => r.id === commentRowId);
    if (!row) return;
    const count = isAdmin
      ? Number(row.tl_comment_count ?? 0)
      : Number(row.admin_comment_count ?? 0);
    if (count > (seenCounts[commentRowId] ?? 0)) {
      markCommentsSeen(commentRowId, count);
    }
  }, [commentRowId, requests, isAdmin, seenCounts, markCommentsSeen]);

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (commentRowId == null || !commentDraft.trim()) return;
    setCommentSending(true);
    setCommentError(null);
    try {
      const res = await fetch('/api/cx/csat-reviews/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: commentRowId, body: commentDraft.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCommentError(data.error || 'Could not post comment.');
      } else {
        setCommentDraft('');
        if (data.comment) {
          setComments(prev => [...prev, data.comment]);
        }
        // Immediately update the count on the row
        const field = isAdmin ? 'admin_comment_count' : 'tl_comment_count';
        setRequests(prev =>
          prev.map(r =>
            r.id === commentRowId ? { ...r, [field]: Number(r[field] ?? 0) + 1 } : r
          )
        );
      }
    } catch (err: any) {
      setCommentError(err?.message || 'Could not post comment.');
    } finally {
      setCommentSending(false);
    }
  };

  const decide = async (row: CsatReviewRow, decision: 'approved' | 'rejected' | 'cancelled' | 'reopen') => {
    setActing(true);
    setError(null);
    try {
      const res = await fetch('/api/cx/csat-reviews', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: row.id,
          decision,
          reviewerNote: decision === 'cancelled' ? 'Cancelled by user' : decision === 'reopen' ? undefined : reviewerNote.trim(),
          finalCategory: decision === 'approved' ? (finalCategory || row.requested_category || undefined) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save decision.');
      } else {
        setActiveId(null);
        setReviewerNote('');
        setFinalCategory('');
        await load();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not save decision.');
    } finally {
      setActing(false);
    }
  };

  const pendingCount = requests.filter(r => r.status === 'pending').length;
  const approvedCount = requests.filter(r => r.status === 'approved').length;
  const rejectedCount = requests.filter(r => r.status === 'rejected').length;
  const cancelledCount = requests.filter(r => r.status === 'cancelled').length;
  const visibleRequests =
    statusFilter === 'all' ? requests : requests.filter(r => r.status === statusFilter);
  const activeRow = activeId != null ? requests.find(r => r.id === activeId) || null : null;
  const commentRow = commentRowId != null ? requests.find(r => r.id === commentRowId) || null : null;

  return (
    <div style={{ padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 1280 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: 'var(--qa-text)' }}>
            CSAT Reviews
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--qa-text-3)' }}>
            {isAdmin
              ? 'Review Bad and Could Be Better CSAT requests, approve rating or category updates, and track requests per TL.'
              : 'Track CSAT review requests you raised and see reviewer decisions and notes.'}
          </p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <StatCard label="Total requests" value={requests.length} />
        <StatCard label="Pending review" value={pendingCount} />
        <StatCard label="Approved" value={approvedCount} />
        <StatCard label="Rejected" value={rejectedCount} />
        {!isAdmin && <StatCard label="Cancelled" value={cancelledCount} />}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" style={tabStyle(view === 'queue')} onClick={() => setView('queue')}>
            {isAdmin ? 'Review queue' : 'My raised requests'}
          </button>
          {isAdmin && (
            <>
              <button type="button" style={tabStyle(view === 'tl-stats')} onClick={() => setView('tl-stats')}>
                TL tracking
              </button>
              <button type="button" style={tabStyle(view === 'categories')} onClick={() => setView('categories')}>
                CSAT reason breakdown
              </button>
            </>
          )}
        </div>

        {view === 'queue' && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(isAdmin
              ? (['all', 'pending', 'approved', 'rejected'] as const)
              : (['all', 'pending', 'approved', 'rejected', 'cancelled'] as const)
            ).map(st => (
              <button
                key={st}
                type="button"
                style={tabStyle(statusFilter === st)}
                onClick={() => setStatusFilter(st)}
              >
                {st === 'all' ? 'All' : st[0].toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            background: 'var(--fail-soft, var(--qa-fill-light))',
            color: 'var(--fail, var(--qa-text))',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {view === 'queue' && (
        <div className="stat-card" style={{ padding: 0, overflowX: 'auto' }}>
          {loading ? (
            <div style={{ padding: 28, fontSize: 13, color: 'var(--qa-text-3)' }}>Loading CSAT review requests…</div>
          ) : visibleRequests.length === 0 ? (
            <div style={{ padding: 28, fontSize: 13, color: 'var(--qa-text-3)' }}>
              {requests.length === 0
                ? 'No CSAT review requests yet. Open any Bad or Could Be Better chat to raise one.'
                : `No ${statusFilter} CSAT review requests.`}
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--qa-border)', background: 'var(--qa-fill-light)' }}>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Chat ID</th>
                  {isAdmin && (
                    <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>TL</th>
                  )}
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Agent</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Request</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Rating</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>AI vs Requested category</th>
                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Comments</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Status</th>
                  {!isAdmin && (
                    <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Cancel</th>
                  )}
                  {isAdmin && (
                    <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Action</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleRequests.map(r => {
                  const isExpanded = expandedId === r.id;
                  return (
                    <Fragment key={r.id}>
                    <tr style={{ borderBottom: '1px solid var(--qa-border-sub)', verticalAlign: 'top' }}>
                      <td style={{ padding: '12px 14px', fontFamily: 'var(--qa-mono)' }}>
                        <button
                          type="button"
                          onClick={() => setExpandedId(prev => (prev === r.id ? null : r.id))}
                          aria-expanded={isExpanded}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            background: 'transparent',
                            border: 0,
                            padding: 0,
                            cursor: 'pointer',
                            color: 'var(--accent)',
                            fontFamily: 'inherit',
                            fontSize: 'inherit',
                            fontWeight: 500,
                          }}
                        >
                          <span>{r.chat_id}</span>
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                            style={{
                              transition: 'transform 150ms ease',
                              transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                            }}
                          >
                            <path
                              d="M4 6l4 4 4-4"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <div style={{ fontSize: 11, color: 'var(--qa-text-3)', marginTop: 2, fontFamily: 'inherit' }}>
                          {fmtDate(r.raised_at)}
                        </div>
                      </td>
                      {isAdmin && (
                        <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--qa-text)' }}>
                          {r.raised_by_name || r.tl_name || '—'}
                        </td>
                      )}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 500, color: 'var(--qa-text)' }}>{r.agent_name || '—'}</div>
                      </td>
                      <td style={{ padding: '12px 14px', color: 'var(--qa-text-2)' }}>
                        {REQUEST_TYPE_LABEL[r.request_type] || r.request_type}
                      </td>
                      <td style={{ padding: '12px 14px', color: 'var(--qa-text-2)' }}>
                        {formatCsatLabel(r.original_csat_label, r.original_csat_score)}
                        {r.status === 'approved' && r.final_csat_label && r.final_csat_label !== r.original_csat_label && (
                          <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>
                            → {formatCsatLabel(r.final_csat_label)}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 14px', maxWidth: 240 }}>
                        <div style={{ fontSize: 12, color: 'var(--qa-text-3)' }}>
                          AI: <span style={{ color: 'var(--qa-text)' }}>{r.ai_category || 'Not tagged'}</span>
                        </div>
                        {r.requested_category && (
                          <div style={{ fontSize: 12, color: 'var(--qa-text-3)', marginTop: 2 }}>
                            TL: <strong style={{ color: 'var(--qa-text)' }}>{r.requested_category}</strong>
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                        {(() => {
                          const count = isAdmin
                            ? Number(r.tl_comment_count ?? 0)
                            : Number(r.admin_comment_count ?? 0);
                          const hasUnread = count > (seenCounts[r.id] ?? 0);
                          return (
                            <button
                              type="button"
                              className="ui-btn ui-btn-sm"
                              onClick={() => {
                                markCommentsSeen(r.id, count);
                                setCommentRowId(r.id);
                                setCommentDraft('');
                                setCommentError(null);
                              }}
                              title={
                                hasUnread
                                  ? isAdmin
                                    ? 'New comment from TL'
                                    : 'New comment from Admin'
                                  : isAdmin
                                    ? 'View TL comments and reply'
                                    : 'View Admin comments and reply'
                              }
                              style={{
                                position: 'relative',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                fontFamily: 'var(--qa-mono)',
                                borderColor: hasUnread ? 'var(--accent)' : undefined,
                                color: hasUnread ? 'var(--accent)' : undefined,
                                fontWeight: hasUnread ? 600 : undefined,
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                <path
                                  d="M2.5 3.5h11a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5L3 14v-2.5h-.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z"
                                  stroke="currentColor"
                                  strokeWidth="1.4"
                                  strokeLinejoin="round"
                                />
                              </svg>
                              {hasUnread && (
                                <span
                                  aria-label="New comment"
                                  style={{
                                    position: 'absolute',
                                    top: -2,
                                    right: -2,
                                    width: 8,
                                    height: 8,
                                    borderRadius: '50%',
                                    background: 'var(--accent)',
                                    border: '1.5px solid var(--qa-card)',
                                  }}
                                />
                              )}
                            </button>
                          );
                        })()}
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: r.status === 'pending' ? 'var(--qa-fill-med)' : 'var(--qa-fill-light)',
                            color: r.status === 'approved' ? 'var(--accent)' : r.status === 'cancelled' ? 'var(--qa-text-3)' : 'var(--qa-text)',
                            border: '1px solid var(--qa-border)',
                          }}
                        >
                          {r.status[0].toUpperCase() + r.status.slice(1)}
                        </span>
                      </td>
                      {!isAdmin && (
                        <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                          {r.status === 'pending' ? (
                            <button
                              type="button"
                              className="ui-btn ui-btn-sm"
                              disabled={acting}
                              onClick={() => decide(r, 'cancelled')}
                            >
                              Cancel
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: 'var(--qa-text-3)' }}>—</span>
                          )}
                        </td>
                      )}
                      {isAdmin && (
                        <td style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {r.status === 'pending' ? (
                            <button
                              type="button"
                              className="ui-btn ui-btn-sm"
                              onClick={() => {
                                setActiveId(r.id);
                                setReviewerNote('');
                                setFinalCategory(r.requested_category || r.ai_category || '');
                              }}
                            >
                              Review
                            </button>
                          ) : r.status === 'rejected' || r.status === 'approved' ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontSize: 12, color: 'var(--qa-text-3)' }}>
                                {fmtDate(r.reviewed_at)}
                              </span>
                              <button
                                type="button"
                                className="ui-btn ui-btn-sm"
                                disabled={acting}
                                onClick={() => decide(r, 'reopen')}
                              >
                                Reopen
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: 'var(--qa-text-3)' }}>
                              {fmtDate(r.reviewed_at)}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                    {isExpanded && (
                      <EvalPanel
                        chatId={r.chat_id}
                        agentName={r.agent_name || '—'}
                        iqsScore={Number(r.iqs_score ?? 0)}
                        closedAt={r.closed_at || r.raised_at}
                        disposition={r.disposition || '—'}
                        parameters={r.parameters || {}}
                        mobileNumber={r.mobile_number ?? null}
                        conversationType={r.conversation_type ?? undefined}
                        mode="view"
                        allowRaiseDispute={false}
                        allowOverride={false}
                        onDone={() => load()}
                        onClose={() => setExpandedId(null)}
                        colSpan={isAdmin ? 9 : 8}
                      />
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {isAdmin && view === 'tl-stats' && (
        <div className="stat-card" style={{ padding: 0, overflowX: 'auto' }}>
          {tlStats.length === 0 ? (
            <div style={{ padding: 28, fontSize: 13, color: 'var(--qa-text-3)' }}>No TL requests yet.</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--qa-border)', background: 'var(--qa-fill-light)' }}>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Team Lead</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Raised</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Pending</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Approved</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Rejected</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Approval %</th>
                </tr>
              </thead>
              <tbody>
                {tlStats.map(t => (
                  <tr key={t.tlName} style={{ borderBottom: '1px solid var(--qa-border-sub)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--qa-text)' }}>{t.tlName}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)' }}>{t.raised}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)' }}>{t.pending}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)', color: 'var(--accent)' }}>{t.approved}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)' }}>{t.rejected}</td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)', fontWeight: 600 }}>
                      {t.approvalPct == null ? '—' : `${t.approvalPct}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {isAdmin && view === 'categories' && (
        <div className="stat-card" style={{ padding: 0, overflowX: 'auto' }}>
          {categories.length === 0 ? (
            <div style={{ padding: 28, fontSize: 13, color: 'var(--qa-text-3)' }}>No CSAT reason categories tagged yet.</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--qa-border)', background: 'var(--qa-fill-light)' }}>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Category</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Side</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px', fontWeight: 500, color: 'var(--qa-text-2)' }}>Chats</th>
                </tr>
              </thead>
              <tbody>
                {categories.map(c => (
                  <tr key={`${c.category}-${c.side}`} style={{ borderBottom: '1px solid var(--qa-border-sub)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--qa-text)' }}>{c.category}</td>
                    <td style={{ padding: '12px 14px', color: 'var(--qa-text-2)' }}>
                      {c.side ? CSAT_SIDE_LABELS[c.side] || c.side : '—'}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontFamily: 'var(--qa-mono)' }}>{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {isAdmin && activeRow && (
        <Modal
          title="Review CSAT request"
          sub={`Chat ${activeRow.chat_id} · ${activeRow.agent_name || '—'}`}
          busy={acting}
          onClose={() => {
            setActiveId(null);
            setReviewerNote('');
            setFinalCategory('');
          }}
        >
          {(activeRow.request_type === 'category' || activeRow.request_type === 'both') && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
                Final category
              </label>
              <select
                value={finalCategory}
                onChange={e => setFinalCategory(e.target.value)}
                style={{ fontSize: 13, padding: '8px 10px', width: '100%' }}
              >
                <option value="">Keep current category</option>
                {activeCategories.map(c => (
                  <option key={c.id} value={c.label}>{c.label}</option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
              Reviewer note
            </label>
            <textarea
              rows={4}
              value={reviewerNote}
              onChange={e => setReviewerNote(e.target.value)}
              placeholder="Explain why you're approving or rejecting this request…"
              style={{ fontSize: 13, padding: '8px 10px', width: '100%', resize: 'vertical' }}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ui-btn ui-btn-sm"
              disabled={acting}
              onClick={() => setActiveId(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ui-btn ui-btn-danger ui-btn-sm"
              disabled={acting}
              onClick={() => decide(activeRow, 'rejected')}
            >
              Reject
            </button>
            <button
              type="button"
              className="ui-btn ui-btn-primary ui-btn-sm"
              disabled={acting}
              onClick={() => decide(activeRow, 'approved')}
            >
              Approve
            </button>
          </div>
        </Modal>
      )}

      {commentRow && (
        <Modal
          title="Comments"
          sub={`Chat ${commentRow.chat_id} · ${commentRow.agent_name || '—'}`}
          busy={commentSending}
          onClose={() => {
            setCommentRowId(null);
            setComments([]);
            setCommentDraft('');
            setCommentError(null);
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              maxHeight: 320,
              overflowY: 'auto',
              paddingRight: 4,
            }}
          >
            {commentRow.tl_note && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--qa-fill-light)',
                  border: '1px solid var(--qa-border)',
                  fontSize: 12.5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                  <strong style={{ color: 'var(--qa-text)' }}>
                    {commentRow.raised_by_name || 'TL'}{' '}
                    <span style={{ fontWeight: 400, color: 'var(--qa-text-3)', fontSize: 11 }}>· TL</span>
                  </strong>
                  <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>
                    {fmtDateTime(commentRow.raised_at)}
                  </span>
                </div>
                <div style={{ color: 'var(--qa-text-2)', lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {commentRow.tl_note}
                </div>
              </div>
            )}

            {commentRow.status !== 'pending' &&
              commentRow.status !== 'cancelled' &&
              commentRow.reviewer_note && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--qa-fill-light)',
                    border: '1px solid var(--qa-border)',
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                    <strong style={{ color: 'var(--qa-text)' }}>
                      {commentRow.reviewed_by_name || 'Admin'}{' '}
                      <span style={{ fontWeight: 400, color: 'var(--qa-text-3)', fontSize: 11 }}>
                        · Admin ({commentRow.status === 'approved' ? 'Approved' : 'Rejected'})
                      </span>
                    </strong>
                    <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>
                      {fmtDateTime(commentRow.reviewed_at)}
                    </span>
                  </div>
                  <div style={{ color: 'var(--qa-text-2)', lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {commentRow.reviewer_note}
                  </div>
                </div>
              )}

            {commentsLoading && comments.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--qa-text-3)', padding: '6px 0' }}>Loading comments…</div>
            ) : (
              comments.map(c => (
                <div
                  key={c.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: c.author_role === 'admin' ? 'var(--qa-fill-med)' : 'var(--qa-fill-light)',
                    border: '1px solid var(--qa-border)',
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                    <strong style={{ color: 'var(--qa-text)' }}>
                      {c.author_name}{' '}
                      <span style={{ fontWeight: 400, color: 'var(--qa-text-3)', fontSize: 11 }}>
                        · {c.author_role === 'admin' ? 'Admin' : 'TL'}
                      </span>
                    </strong>
                    <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>
                      {fmtDateTime(c.created_at)}
                    </span>
                  </div>
                  <div style={{ color: 'var(--qa-text-2)', lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {c.body}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={sendComment} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <textarea
              rows={3}
              value={commentDraft}
              onChange={e => {
                setCommentDraft(e.target.value);
                if (commentError) setCommentError(null);
              }}
              placeholder="Write a comment…"
              style={{ fontSize: 13, padding: '8px 10px', width: '100%', resize: 'vertical' }}
            />
            {commentError && (
              <div style={{ fontSize: 12, color: 'var(--fail, var(--qa-text))' }}>{commentError}</div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="ui-btn ui-btn-sm"
                disabled={commentSending}
                onClick={() => setCommentRowId(null)}
              >
                Close
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn-primary ui-btn-sm"
                disabled={commentSending || !commentDraft.trim()}
              >
                {commentSending ? 'Sending…' : 'Send comment'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
