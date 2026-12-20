'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Skeleton from '@/components/shell/Skeleton';

export interface IQSFlagComment {
  id: string;
  flagId: string;
  authorEmail: string;
  authorName: string;
  role: string;
  content: string;
  createdAt: string;
}

interface Props {
  flagId: string;
  agentNote?: string | null;
  reviewNote?: string | null;
  agentName?: string | null;
  raisedByRole?: string | null;
  raisedByName?: string | null;
  reviewedBy?: string | null;
  reviewerRole?: string | null;
  qaName?: string | null;
  flaggedAt?: string | null;
  reviewedAt?: string | null;
  compact?: boolean;
  flush?: boolean;
}

function fmtDateTime(iso?: string | null) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function RoleBadge({ role }: { role: string }) {
  const r = (role || 'user').toLowerCase();
  let bg = 'var(--qa-fill-light)';
  let color = '#52525b';
  let border = 'var(--qa-border)';
  let label = role.toUpperCase();

  if (r === 'agent' || r === 'ir') {
    bg = '#eff6ff';
    color = '#1d4ed8';
    border = '#bfdbfe';
    label = 'AGENT';
  } else if (r === 'tl') {
    bg = 'var(--alt-bg)';
    color = 'var(--alt-fg)';
    border = 'var(--alt-bd)';
    label = 'TEAM LEAD';
  } else if (r === 'quality' || r === 'qa' || r === 'admin') {
    bg = '#ecfdf5';
    color = '#047857';
    border = '#a7f3d0';
    label = r === 'admin' ? 'ADMIN' : 'QA';
  }

  return (
    <span style={{
      fontSize: 10,
      fontWeight: 700,
      letterSpacing: '0.04em',
      background: bg,
      color: color,
      border: `1px solid ${border}`,
      borderRadius: 4,
      padding: '1px 6px',
      display: 'inline-block',
      verticalAlign: 'middle',
    }}>
      {label}
    </span>
  );
}

const QA_NAME_MAP: Record<string, string> = {
  'qa reviewer': 'Yashvi Chajjer',
  'qa': 'Yashvi Chajjer',
  'yashvi@wintwealth.com': 'Yashvi Chajjer',
  'dipti@wintwealth.com': 'Dipti',
  'nandani.s@wintwealth.com': 'Nandani',
  'isna.rizvi@wintwealth.com': 'Isna',
};

function formatAuthorName(name: string): string {
  if (!name) return 'User';
  const clean = name.trim();
  const lower = clean.toLowerCase();
  if (QA_NAME_MAP[lower]) return QA_NAME_MAP[lower];
  if (lower.includes('@')) {
    const local = clean.split('@')[0];
    return local.split(/[._-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  return clean;
}

export function DisputeThread({
  flagId,
  agentNote,
  reviewNote,
  agentName,
  raisedByRole,
  raisedByName,
  reviewedBy,
  reviewerRole,
  qaName,
  flaggedAt,
  reviewedAt,
  compact = false,
  flush = false,
}: Props) {
  const [comments, setComments] = useState<IQSFlagComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [newComment, setNewComment] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchComments = useCallback(async () => {
    if (!flagId) return;
    try {
      setLoading(true);
      const res = await fetch(`/api/quality/flag-thread?flagId=${encodeURIComponent(flagId)}`);
      const d = await res.json();
      if (res.ok && Array.isArray(d.comments)) {
        setComments(d.comments);
      }
    } catch (err: any) {
      console.error('Failed to load dispute comments:', err);
    } finally {
      setLoading(false);
    }
  }, [flagId]);

  useEffect(() => {
    fetchComments();
  }, [fetchComments]);

  async function handleSubmitComment(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!newComment.trim() || posting) return;

    try {
      setPosting(true);
      setError(null);
      const res = await fetch('/api/quality/flag-thread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, content: newComment.trim() }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to post comment');
      }
      setNewComment('');
      if (data.comment) {
        setComments((prev) => {
          if (prev.some((c) => c.id === data.comment.id)) return prev;
          return [...prev, data.comment];
        });
      }
      await fetchComments();
    } catch (err: any) {
      setError(err.message || 'Failed to post comment');
    } finally {
      setPosting(false);
    }
  }

  return (
    <div style={{
      background: 'var(--qa-card, #FFFFFF)',
      border: '1px solid var(--qa-border, var(--qa-border))',
      borderRadius: compact ? 8 : 12,
      padding: compact ? '12px 14px' : '16px 20px',
      marginTop: flush ? 0 : 12,
      marginBottom: flush ? 0 : 12,
      boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
    }}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
        paddingBottom: 8,
        borderBottom: '1px solid var(--qa-border-sub, var(--qa-border-sub))',
      }}>
        <div style={{
          fontSize: 12,
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
          color: 'var(--qa-text-2, #52525B)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}>
          Dispute Activity & Comments
        </div>
        <span style={{ fontSize: 11, color: 'var(--qa-text-3, var(--qa-text-2))' }}>
          {comments.length + (agentNote ? 1 : 0)} messages
        </span>
      </div>

      {/* Message History Container */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
        {/* Initial Dispute Note (from Agent/TL) */}
        {agentNote && (() => {
          const isTL = (raisedByRole || '').toLowerCase() === 'tl' || (raisedByRole || '').toLowerCase() === 'team lead';
          const displayName = isTL ? (raisedByName || 'Team Lead') : (agentName || 'Dispute Creator');
          const showOnBehalf = isTL && agentName && raisedByName && agentName.toLowerCase() !== raisedByName.toLowerCase();

          return (
            <div style={{
              background: 'var(--qa-fill-light, #F8FAFC)',
              border: '1px solid var(--qa-border, #E2E8F0)',
              borderRadius: 8,
              padding: '10px 12px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #0F172A)' }}>
                  {displayName}
                </span>
                <RoleBadge role={isTL ? 'tl' : 'agent'} />
                {showOnBehalf && (
                  <span style={{ fontSize: 12, color: 'var(--qa-text-2, #475569)' }}>
                    on behalf of <strong>{agentName}</strong>
                  </span>
                )}
                <span style={{
                  fontSize: 10,
                  fontWeight: 600,
                  background: '#fef3c7',
                  color: '#92400e',
                  border: '1px solid #fde68a',
                  borderRadius: 4,
                  padding: '1px 5px',
                }}>
                  DISPUTE RAISED
                </span>
                {flaggedAt && (
                  <span style={{ fontSize: 11, color: 'var(--qa-text-3, #64748B)', marginLeft: 'auto' }}>
                    {fmtDateTime(flaggedAt)}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13, color: 'var(--qa-text, #334155)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                {agentNote}
              </div>
            </div>
          );
        })()}

        {/* Thread Comments */}
        {loading ? (
          <div style={{ fontSize: 12, color: 'var(--qa-text-3, var(--qa-text-2))', fontStyle: 'italic', padding: '4px 0' }}>
            <Skeleton label="Loading comments" />
          </div>
        ) : (
          comments.map(c => {
            const isForward = c.content.toLowerCase().includes('forwarded to');
            const qaComment = comments.find(comm => comm.role === 'quality' && comm.authorName && comm.authorName.toLowerCase() !== 'qa reviewer');
            const threadQaName = qaName || reviewedBy || qaComment?.authorName || 'Yashvi Chajjer';
            const cleanQaName = formatAuthorName(threadQaName);
            const badgeText = isForward
              ? (cleanQaName && cleanQaName.toLowerCase() !== 'qa' ? `FORWARDED TO ${cleanQaName.toUpperCase()}` : 'FORWARDED TO QA')
              : null;

            let displayContent = c.content;
            if (isForward && cleanQaName && cleanQaName.toLowerCase() !== 'qa') {
              displayContent = displayContent.replace(/Forwarded to QA/gi, `Forwarded to ${cleanQaName}`);
            }

            return (
              <div key={c.id} style={{
                background: isForward ? '#fcfaef' : '#FFFFFF',
                border: isForward ? '1px solid #fef08a' : '1px solid var(--qa-border, var(--qa-border))',
                borderRadius: 8,
                padding: '10px 12px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #18181B)' }}>
                    {formatAuthorName(c.authorName)}
                  </span>
                  <RoleBadge role={c.role} />
                  {isForward && (
                    <span style={{
                      fontSize: 10,
                      fontWeight: 600,
                      background: 'var(--alt-bg)',
                      color: 'var(--alt-fg)',
                      border: '1px solid var(--alt-bd)',
                      borderRadius: 4,
                      padding: '1px 5px',
                    }}>
                      {badgeText}
                    </span>
                  )}
                  <span style={{ fontSize: 11, color: 'var(--qa-text-3, var(--qa-text-2))', marginLeft: 'auto' }}>
                    {fmtDateTime(c.createdAt)}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--qa-text, #27272A)', lineHeight: 1.5, whiteSpace: 'pre-wrap', fontWeight: isForward ? 600 : 400 }}>
                  {displayContent}
                </div>
              </div>
            );
          })
        )}

      </div>

      {/* New Comment Input */}
      <form onSubmit={handleSubmitComment} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {error && (
          <div style={{ fontSize: 12, color: '#ef4444', marginBottom: 2 }}>{error}</div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <textarea
            value={newComment}
            onChange={e => setNewComment(e.target.value)}
            placeholder="Write a comment or response… (Cmd+Enter to post)"
            rows={compact ? 2 : 3}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                handleSubmitComment();
              }
            }}
            style={{
              flex: 1,
              resize: 'vertical',
              border: '1px solid var(--qa-border, #D4D4D8)',
              borderRadius: 8,
              padding: '8px 10px',
              fontSize: 13,
              color: 'var(--qa-text, #18181B)',
              lineHeight: 1.4,
              fontFamily: 'inherit',
              background: '#FFFFFF',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={posting || !newComment.trim()}
            style={{
              height: 36,
              padding: '0 16px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background: posting || !newComment.trim() ? 'var(--qa-border)' : '#18181B',
              color: posting || !newComment.trim() ? 'var(--qa-text-3)' : '#FFFFFF',
              border: 'none',
              cursor: posting || !newComment.trim() ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
              transition: 'background 0.15s',
            }}
          >
            {posting ? 'Posting…' : 'Comment'}
          </button>
        </div>
      </form>
    </div>
  );
}
