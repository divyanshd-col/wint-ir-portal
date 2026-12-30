'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import {
  CSAT_REASON_CATEGORIES,
  CSAT_SIDE_LABELS,
  formatCsatLabel,
  isBadOrCbbCsat,
  type CsatReasonCategoryDef,
  type CsatReasonSide,
} from '@/lib/csat-reason';

interface CsatConversationInfo {
  chat_id: string;
  csat_score: number | null;
  csat_label: string | null;
  original_csat_score: number | null;
  original_csat_label: string | null;
  csat_reason_category: string | null;
  csat_reason_side: CsatReasonSide | null;
  csat_reason_summary: string | null;
  agent_name: string | null;
  tl_name: string | null;
}

interface CsatReviewRequest {
  id: number;
  request_type: 'category' | 'rating' | 'both';
  ai_category: string | null;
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
}

const SIDE_STYLE: Record<CsatReasonSide, React.CSSProperties> = {
  our_side: {
    background: 'var(--fail-soft, var(--qa-fill-light))',
    color: 'var(--fail, var(--qa-text))',
    border: '1px solid var(--qa-border)',
  },
  outside_control: {
    background: 'var(--alt-bg, var(--qa-fill-light))',
    color: 'var(--alt-fg, var(--qa-text))',
    border: '1px solid var(--alt-bd, var(--qa-border))',
  },
  other: {
    background: 'var(--qa-fill-light)',
    color: 'var(--qa-text-2)',
    border: '1px solid var(--qa-border)',
  },
};

export default function CsatReasonPanel({
  chatId,
  initialCsatLabel,
  canRaiseOverride,
}: {
  chatId: string;
  initialCsatLabel?: string | null;
  canRaiseOverride?: boolean;
}) {
  const { data: session } = useSession();
  const role = String((session?.user as any)?.role || '').toLowerCase();
  const isAdmin = role === 'admin' || Boolean((session?.user as any)?.isAdmin);
  const canView = isAdmin || role === 'tl';
  const canRaise = canRaiseOverride ?? canView;

  const [conv, setConv] = useState<CsatConversationInfo | null>(null);
  const [requests, setRequests] = useState<CsatReviewRequest[]>([]);
  const [categories, setCategories] = useState<readonly CsatReasonCategoryDef[]>(CSAT_REASON_CATEGORIES);
  const [loaded, setLoaded] = useState(false);

  const [expanded, setExpanded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [agreeWithAi, setAgreeWithAi] = useState(true);
  const [upgradeRating, setUpgradeRating] = useState(true);
  const [requestedCategory, setRequestedCategory] = useState('');
  const [tlNote, setTlNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!chatId || !canView) return;
    try {
      const [res, settingsRes] = await Promise.all([
        fetch(`/api/cx/csat-reviews?chatId=${encodeURIComponent(chatId)}`),
        fetch('/api/cx/csat-reviews/settings'),
      ]);
      if (settingsRes.ok) {
        const sData = await settingsRes.json().catch(() => null);
        if (sData?.ok && Array.isArray(sData.categories) && sData.categories.length > 0) {
          setCategories(sData.categories);
        }
      }
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok) {
        setConv(data.conversation || null);
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        if (data.conversation?.csat_reason_category) {
          setRequestedCategory(data.conversation.csat_reason_category);
        }
      }
    } catch {
      // silent
    } finally {
      setLoaded(true);
    }
  }, [chatId, canView]);

  useEffect(() => {
    load();
  }, [load]);

  const effectiveLabel = conv?.csat_label ?? initialCsatLabel ?? null;
  const hasReason = Boolean(conv?.csat_reason_category || conv?.csat_reason_summary);
  const hasUpgrade = Boolean(conv?.original_csat_label && conv.original_csat_label !== conv.csat_label);
  const isLow = isBadOrCbbCsat(effectiveLabel, conv?.csat_score);
  const pendingReq = requests.find(r => r.status === 'pending') || null;

  if (!canView || !loaded) return null;
  if (!hasReason && !hasUpgrade && !isLow && requests.length === 0) return null;

  const changeCategory = !agreeWithAi;
  const derivedRequestType: 'category' | 'rating' | 'both' | null =
    changeCategory && upgradeRating
      ? 'both'
      : changeCategory
        ? 'category'
        : upgradeRating
          ? 'rating'
          : null;

  const submitLabel =
    derivedRequestType === 'both'
      ? 'Request category & rating update'
      : derivedRequestType === 'category'
        ? 'Request category change'
        : 'Request rating upgrade to Good';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!derivedRequestType) {
      setError('Choose to change the reason, upgrade the rating, or both.');
      return;
    }
    if (changeCategory && !requestedCategory) {
      setError('Please choose a category.');
      return;
    }
    if (!tlNote.trim()) {
      setError('Comment for Admin is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/cx/csat-reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          requestType: derivedRequestType,
          requestedCategory: changeCategory ? requestedCategory : undefined,
          tlNote: tlNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not submit request.');
      } else {
        setFormOpen(false);
        setAgreeWithAi(true);
        setUpgradeRating(true);
        setTlNote('');
        setSuccessMsg('CSAT review request sent to Admin.');
        await load();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        marginTop: 14,
        border: '1px solid var(--qa-border)',
        borderRadius: 12,
        background: 'var(--qa-card)',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setExpanded(prev => !prev)}
          aria-expanded={expanded}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: 1,
            minWidth: 0,
            background: 'transparent',
            border: 0,
            padding: 0,
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <span className="card-title" style={{ margin: 0, fontSize: 13 }}>
            CSAT breakdown
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: 999,
              background: hasUpgrade ? 'var(--qa-fill-light)' : 'var(--qa-fill-med)',
              color: hasUpgrade ? 'var(--accent)' : 'var(--qa-text)',
              border: '1px solid var(--qa-border)',
            }}
          >
            {formatCsatLabel(effectiveLabel, conv?.csat_score)}
            {hasUpgrade && ` (was ${formatCsatLabel(conv?.original_csat_label, conv?.original_csat_score)})`}
          </span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={{
              marginLeft: 'auto',
              color: 'var(--qa-text-3)',
              transition: 'transform 150ms ease',
              transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
              flexShrink: 0,
            }}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {expanded && canRaise && !pendingReq && !formOpen && (
          <button
            type="button"
            className="ui-btn ui-btn-sm"
            onClick={() => {
              setFormOpen(true);
              setAgreeWithAi(true);
              setUpgradeRating(true);
              setError(null);
              setSuccessMsg(null);
            }}
          >
            Request CSAT review
          </button>
        )}
      </div>

      {expanded && (
        <>

      {hasReason ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {conv?.csat_reason_category && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '2px 10px',
                  borderRadius: 999,
                  background: 'var(--qa-fill-light)',
                  color: 'var(--qa-text)',
                  border: '1px solid var(--qa-border)',
                }}
              >
                {conv.csat_reason_category}
              </span>
            )}
            {conv?.csat_reason_side && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  padding: '2px 8px',
                  borderRadius: 999,
                  ...(SIDE_STYLE[conv.csat_reason_side] || SIDE_STYLE.other),
                }}
              >
                {CSAT_SIDE_LABELS[conv.csat_reason_side] || conv.csat_reason_side}
              </span>
            )}
          </div>
          {conv?.csat_reason_summary && (
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--qa-text-2)' }}>
              {conv.csat_reason_summary}
            </p>
          )}
        </div>
      ) : (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--qa-text-3)' }}>
          No AI CSAT reason tagged for this chat yet.
        </p>
      )}

      {successMsg && (
        <div style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 500 }}>{successMsg}</div>
      )}

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          style={{
            borderTop: '1px solid var(--qa-border-sub)',
            paddingTop: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
              Do you agree with the AI&apos;s reason?
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ui-btn ui-btn-sm"
                onClick={() => {
                  setAgreeWithAi(true);
                  setError(null);
                }}
                style={
                  agreeWithAi
                    ? { background: 'var(--qa-fill-med)', borderColor: 'var(--qa-border)', fontWeight: 600 }
                    : undefined
                }
              >
                Yes, keep AI reason
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-sm"
                onClick={() => {
                  setAgreeWithAi(false);
                  setError(null);
                }}
                style={
                  !agreeWithAi
                    ? { background: 'var(--qa-fill-med)', borderColor: 'var(--qa-border)', fontWeight: 600 }
                    : undefined
                }
              >
                No, change reason
              </button>
            </div>
          </div>

          {changeCategory && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
                Choose the correct category *
              </label>
              <select
                value={requestedCategory}
                onChange={e => setRequestedCategory(e.target.value)}
                required
                style={{ fontSize: 12.5, padding: '6px 8px' }}
              >
                <option value="">Select category…</option>
                <optgroup label="Our Side">
                  {categories.filter(c => c.side === 'our_side').map(c => (
                    <option key={c.id} value={c.label}>{c.label}</option>
                  ))}
                </optgroup>
                <optgroup label="Outside Agent's Control">
                  {categories.filter(c => c.side === 'outside_control').map(c => (
                    <option key={c.id} value={c.label}>{c.label}</option>
                  ))}
                </optgroup>
                <optgroup label="Fallback">
                  {categories.filter(c => c.side === 'other').map(c => (
                    <option key={c.id} value={c.label}>{c.label}</option>
                  ))}
                </optgroup>
              </select>
            </div>
          )}

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--qa-text)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={upgradeRating}
              onChange={e => {
                setUpgradeRating(e.target.checked);
                setError(null);
              }}
            />
            <span>Yes, request upgrade to Good</span>
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
              Comment for Admin *
            </label>
            <textarea
              value={tlNote}
              onChange={e => {
                setTlNote(e.target.value);
                if (error) setError(null);
              }}
              rows={3}
              required
              placeholder="Briefly explain why this should be updated…"
              style={{ fontSize: 12.5, padding: '6px 8px', resize: 'vertical' }}
            />
          </div>

          {!derivedRequestType && (
            <div style={{ fontSize: 12, color: 'var(--qa-text-3)' }}>
              Choose to change the reason, request an upgrade to Good, or both.
            </div>
          )}

          {error && <div style={{ fontSize: 12, color: 'var(--fail, var(--qa-text))' }}>{error}</div>}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="ui-btn ui-btn-sm"
              onClick={() => {
                setFormOpen(false);
                setError(null);
              }}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="ui-btn ui-btn-primary ui-btn-sm"
              disabled={submitting || !derivedRequestType || !tlNote.trim()}
            >
              {submitting ? 'Submitting…' : submitLabel}
            </button>
          </div>
        </form>
      )}
        </>
      )}
    </div>
  );
}
