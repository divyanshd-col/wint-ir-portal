'use client';
import { scoreChange } from '@/lib/score-change';
import { rowProps } from '@/components/quality/rowClick';
import { QueueBar, agentItem, dateItem, listItem, multiItem, rangeItem } from '@/components/quality/FilterMenu';
import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import EvalPanel from '@/components/quality/EvalPanel';
import type { TLChatRow } from '@/app/api/cx/tl/chats/route';
import type { TLDisputeRow } from '@/app/api/cx/tl/disputes/route';
import { getDisputeClassification, formatParamLabel, isJunkDisposition } from '@/lib/quality';
import { DisputeThread } from '@/components/quality/DisputeThread';
import { rowClick } from '@/components/quality/rowClick';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { CsatPill, csatLabel } from '@/components/quality/csat';
import UISelect from '@/components/quality/UISelect';
import { useSort, sortRows, SortTh } from '@/components/quality/sort';
import * as T from '@/components/quality/tableStyles';

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// ─── Shared table styles ───────────────────────────────────────────────────────
const th: React.CSSProperties = T.th;
const td: React.CSSProperties = T.td;
const tdMono: React.CSSProperties = T.tdMono;
const tdNum: React.CSSProperties = T.tdNum;

const chip: React.CSSProperties = {
  height: 28, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8,
  background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 12, fontFamily: 'inherit',
  display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer',
};

// ─── IQS score badge ──────────────────────────────────────────────────────────
function IQSBadge({ score, muted }: { score: number | null; muted?: boolean }) {
  if (score == null) return <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>NIL</span>;
  return (
    <span style={{
      fontFamily: 'ui-monospace, monospace',
      fontSize: 13, fontWeight: muted ? 400 : 600,
      color: muted ? 'var(--faint)' : 'var(--qa-text)',
    }}>{score}</span>
  );
}

// ─── CSAT badge ───────────────────────────────────────────────────────────────
function CSATBadge({ score }: { score: number | null }) {
  return <CsatPill value={score} />;
}

// ─── Dispute Status Pill ───────────────────────────────────────────────────────
export function isDisputeRejected(status?: string | null, reviewNote?: string | null, parameters?: any): boolean {
  if ((status || '').toLowerCase() === 'rejected') return true;
  const hasAnswerChanges = Array.isArray(parameters?.__answerChanges) && parameters.__answerChanges.length > 0;
  if (hasAnswerChanges) return false;
  const note = (reviewNote || '').toLowerCase();
  return note.includes('reject') || note.includes('declined');
}

export function DisputeStatusPill({
  status,
  raisedByRole,
  reviewNote,
  parameters,
}: {
  status: string;
  raisedByRole?: string;
  reviewNote?: string | null;
  parameters?: any;
}) {
  const role = (raisedByRole || '').toLowerCase();
  const note = (reviewNote || '').toLowerCase();

  let label = '';

  if (status === 'pending' || status === 'ir_pending_tl') {
    label = 'Pending TL review';
  } else if (status === 'tl_forwarded') {
    if (role === 'tl') {
      label = 'Dispute raised by TL';
    } else {
      label = 'Forwarded to QA';
    }
  } else if (status === 'rejected' || ((status === 'tl_resolved' || status === 'reviewed') && isDisputeRejected(status, reviewNote, parameters))) {
    label = 'Rejected';
  } else if (status === 'tl_resolved' || status === 'reviewed') {
    const hasAnswerChanges = Array.isArray(parameters?.__answerChanges) && parameters.__answerChanges.length > 0;
    const isUpdated = hasAnswerChanges || note.includes('score updated') || note.includes('score changed');
    label = isUpdated ? 'Score Updated' : 'Reviewed';
  } else if (status === 'cancelled') {
    label = 'Cancelled';
  } else {
    label = status;
  }

  return (
    <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>
      {label}
    </span>
  );
}

// ─── Chat ID cell ─────────────────────────────────────────────────────────────
function ChatIdCell({ chatId }: { chatId: string }) {
  const id = String(chatId ?? '').trim();
  if (/^\d+$/.test(id)) {
    return (
      <TicketLinkButton id={id} label={chatId} />
    );
  }
  return <>{chatId}</>;
}

// ─── Section A — Evaluated Chats ──────────────────────────────────────────────
function EvaluatedChatsSection({ onTotalChange }: { onTotalChange?: (count: number) => void }) {
  const searchParams = useSearchParams();
  const targetChatId = searchParams.get('chatId') || searchParams.get('chat_id') || '';

  const [chats, setChats] = useState<TLChatRow[]>([]);
  const [total, setTotal] = useState(0);
  const [agents, setAgents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);

  // Filters
  const [chatIdSearch, setChatIdSearch] = useState(targetChatId);
  const [agent, setAgent] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [csat, setCsat] = useState<string[]>([]);
  const [disputeFilter, setDisputeFilter] = useState('');

  // Auto-expand target chat
  const autoExpandedRef = React.useRef(false);
  useEffect(() => {
    if (targetChatId && !autoExpandedRef.current && chats.length > 0) {
      const matching = chats.find(c => c.chatId.toLowerCase().includes(targetChatId.toLowerCase()));
      if (matching) {
        setExpandedId(matching.chatId);
        autoExpandedRef.current = true;
      }
    }
  }, [chats, targetChatId]);

  const fetchChats = useCallback(async (pg: number) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(pg));
      params.set('limit', String(limit));
      if (chatIdSearch) params.set('chatId', chatIdSearch);
      if (agent) params.set('agent', agent);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (iqsMin) params.set('iqs_min', iqsMin);
      if (iqsMax) params.set('iqs_max', iqsMax);
      if (disputeFilter) params.set('dispute_status', disputeFilter);
      csat.forEach(v => params.append('csat', v));
      const res = await fetch(`/api/cx/tl/chats?${params}`);
      if (!res.ok) return;
      const data = await res.json();
      setChats(data.chats ?? []);
      const totalCount = data.total ?? 0;
      setTotal(totalCount);
      onTotalChange?.(totalCount);
      if (data.agents?.length) setAgents(data.agents);
    } finally {
      setLoading(false);
    }
  }, [chatIdSearch, agent, from, to, iqsMin, iqsMax, csat, disputeFilter, limit, onTotalChange]);

  useEffect(() => { fetchChats(page); }, [fetchChats, page]);

  useEffect(() => { setPage(1); }, [chatIdSearch, agent, from, to, iqsMin, iqsMax, csat, disputeFilter, limit]);

  const totalPages = Math.ceil(total / limit);


  const [sort, toggleSort] = useSort();
  const sorted1 = sortRows(chats, sort, { agent: c => c.agentName, iqs: c => c.iqsScore, call: c => c.callIqsScore, csat: c => c.csatScore });

  return (
    <div>
      {/* Filters */}
      <QueueBar
        count={loading ? 'Loading…' : `Showing ${chats.length} of ${total}`}
        items={[
          ...(agents.length > 0 ? [agentItem(agent, agents, setAgent)] : []),
          rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
          multiItem('CSAT', csat, ['5', '3', '1'].map(v => ({ value: v, label: csatLabel(v) ?? v })), setCsat),
          dateItem(from, to, (f, t) => { setFrom(f); setTo(t); }),
          listItem('Disputes', disputeFilter, [{ value: '', label: 'All' }, { value: 'forwarded_to_tl', label: 'Pending TL review' }, { value: 'reviewed', label: 'Reviewed disputes' }, { value: 'none', label: 'No dispute' }], setDisputeFilter),
        ]}
        onReset={() => { setChatIdSearch(''); setAgent(''); setFrom(''); setTo(''); setIqsMin(''); setIqsMax(''); setCsat([]); setDisputeFilter(''); setPage(1); }}
        search={chatIdSearch} onSearch={setChatIdSearch} placeholder="Search chat ID…"
        pageSize={limit} onPageSize={n => { setLimit(n); setPage(1); }}
      />

      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          <col style={{ width: '16%' }} />
          <col style={{ width: '41.4%' }} />
          <col style={{ width: '11%' }} />
          <col style={{ width: '11%' }} />
          <col style={{ width: '12.6%' }} />
          <col style={{ width: '8%' }} />
        </colgroup>
        <thead>
          <tr>
            <th style={th}>Chat ID</th>
            <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
            <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>IQS</SortTh>
            <SortTh k="call" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Call IQS</SortTh>
            <SortTh k="csat" sort={sort} onSort={toggleSort} style={{ ...th, paddingLeft: 32 }}>CSAT</SortTh>
            <th style={{ ...th, textAlign: 'right' }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: 5 }).map((_, i) => (
              <tr key={i}>
                {Array.from({ length: 6 }).map((_, j) => (
                  <td key={j} style={td}>
                    <div style={{ height: 12, background: 'var(--qa-fill-light)', borderRadius: 4, width: j === 0 ? '30%' : '60%' }} />
                  </td>
                ))}
              </tr>
            ))
          ) : chats.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: '40px 16px' }}>
                No evaluated chats found for your team
              </td>
            </tr>
          ) : (
            sorted1.map(chat => (
              <React.Fragment key={chat.chatId}>
                <tr data-row-click onClick={rowClick(() => setExpandedId(prev => prev === chat.chatId ? null : chat.chatId))}
                  style={{ background: expandedId === chat.chatId ? 'var(--accent-weak)' : undefined }}
                  onMouseEnter={e => { if (expandedId !== chat.chatId) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                  onMouseLeave={e => { if (expandedId !== chat.chatId) e.currentTarget.style.background = ''; }}
                >
                  <td style={tdMono}>
                    <ChatIdCell chatId={chat.chatId} />
                    {chat.disputeStatus && (chat.disputeStatus === 'pending' || chat.disputeStatus === 'ir_pending_tl') && (
                      <span style={{ display: 'block', fontSize: 10, color: '#b45309', fontWeight: 600, marginTop: 2 }}>
                        Pending TL Review
                      </span>
                    )}
                    {chat.disputeStatus && (chat.disputeStatus === 'reviewed' || chat.disputeStatus === 'tl_resolved') && (
                      <span style={{ display: 'block', fontSize: 10, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                        Reviewed
                      </span>
                    )}
                  </td>
                  <td style={{ ...td, fontWeight: 500 }}>{chat.agentName}</td>
                  <td style={tdNum}>
                    {(!isJunkDisposition(chat.disposition) && chat.iqsScore != null) ? <IQSBadge score={chat.iqsScore} /> : <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>NIL</span>}
                  </td>
                  <td style={tdNum}>
                    {(!isJunkDisposition(chat.disposition) && chat.callIqsScore != null) ? (
                      <IQSBadge score={chat.callIqsScore} muted />
                    ) : chat.callTranscriptStatus === 'transcribed' ? (
                      <span style={{ fontSize: 13, color: '#16a34a', fontWeight: 500 }}>Transcribed</span>
                    ) : chat.callTranscriptStatus === 'pending' ? (
                      <span style={{ fontSize: 13, color: '#ca8a04', fontWeight: 500 }}>Pending</span>
                    ) : (
                      <span style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>—</span>
                    )}
                  </td>
                  <td style={{ ...td, paddingLeft: 32 }}><CSATBadge score={chat.csatScore} /></td>
                  <td style={{ ...td, textAlign: 'right' }}>
                    <button
                      onClick={() => setExpandedId(prev => prev === chat.chatId ? null : chat.chatId)}
                      style={{
                        background: 'none', border: 0, padding: 0,
                        fontFamily: 'inherit', fontSize: 12, fontWeight: 500,
                        color: 'var(--qa-text)', cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      View{' '}
                      <span style={{
                        fontSize: 11, color: 'var(--qa-text-2)',
                        transform: expandedId === chat.chatId ? 'rotate(180deg)' : 'none',
                        transition: 'transform 0.15s', display: 'inline-block',
                      }}>▾</span>
                    </button>
                  </td>
                </tr>
                {expandedId === chat.chatId && (
                  <EvalPanel
                    chatId={chat.chatId}
                    agentName={chat.agentName}
                    iqsScore={chat.iqsScore ?? 0}
                    closedAt={chat.closedAt}
                    disposition={chat.disposition}
                    parameters={chat.parameters}
                    gates={(chat as any).gates}
                    mobileNumber={chat.mobileNumber}
                    mode="view"
                    allowRaiseDispute={false}
                    onDisputeRaised={() => fetchChats(page)}
                    onDone={() => setExpandedId(null)}
                    onClose={() => setExpandedId(null)}
                    colSpan={6}
                    conversationType={chat.conversationType}
                  />
                )}
              </React.Fragment>
            ))
          )}
        </tbody>
      </table>

      {/* Pagination */}
      {totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--qa-border)' }}>
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{ ...chip, opacity: page === 1 ? 0.4 : 1 }}>
            ← Prev
          </button>
          <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>Page {page} of {totalPages}</span>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={{ ...chip, opacity: page === totalPages ? 0.4 : 1 }}>
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

// Helper to derive outcome key for a dispute row
export function getDisputeOutcomeKey(d: TLDisputeRow): string {
  const status = d.status;
  const role = (d.raisedByRole || '').toLowerCase();
  const note = (d.reviewNote || '').toLowerCase();

  if (status === 'pending' || status === 'ir_pending_tl') {
    return 'forwarded_to_tl';
  } else if (status === 'tl_forwarded') {
    return role === 'tl' ? 'raised_tl' : 'forwarded';
  } else if (status === 'tl_resolved') {
    return 'reviewed_tl';
  } else if (status === 'reviewed') {
    if (note.includes('tl')) return 'reviewed_tl';
    const hasAnswerChanges = Array.isArray(d.parameters?.__answerChanges) && d.parameters.__answerChanges.length > 0;
    const isUpdated = hasAnswerChanges || note.includes('score updated') || note.includes('score changed');
    return isUpdated ? 'updated' : 'resolved_qa';
  } else if (status === 'cancelled') {
    return 'cancelled';
  }
  return status;
}

// ─── Section — Disputes ────────────────────────────────────────────────────────
// 'pending': TL's actionable queue — the only action available is forwarding the
// dispute on to QA (TL has no scoring power, so there's no self-resolve option).
// 'resolved': read-only history of disputes already forwarded or given a final
// decision by QA.
function DisputesSection({ status, onTotalChange }: { status: 'pending' | 'resolved'; onTotalChange?: (count: number) => void }) {
  const [disputes, setDisputes] = useState<TLDisputeRow[]>([]);
  const [mappedAgents, setMappedAgents] = useState<string[]>([]);
  const [definedTopics, setDefinedTopics] = useState<string[]>([]);
  const [topicPick, setTopicPick] = useState<Record<string, string>>({});
  // 'tl': this TL resolves IR disputes by updating the scores in the panel (no Forward to QA). 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actioning, setActioning] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);

  // Filters
  const [chatSearch, setChatSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/cx/tl/disputes?status=${status}&type=chats`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) {
          const list = (data.disputes ?? []).filter((d: any) => !d.callId && !d.messageId);
          setDisputes(list);
          if (Array.isArray(data.availableAgents)) {
            setMappedAgents(data.availableAgents);
          }
          setDefinedTopics(data.definedDispositions ?? []);
          setOwnerTl(data.disputesOwner === 'tl');
          onTotalChange?.(list.length);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [status, onTotalChange]);

  useEffect(() => { setPage(1); }, [status, disputes.length]);

  const agents = Array.from(
    new Set([...mappedAgents, ...disputes.map(d => d.agentName)].filter(Boolean))
  ).sort();

  const filteredDisputes = disputes.filter(d => {
    if (chatSearch.trim() && !String(d.chatId).includes(chatSearch.trim())) return false;
    if (agentFilter && d.agentName !== agentFilter) return false;
    if (outcomeFilter) {
      if (outcomeFilter === 'forwarded_to_tl') {
        if (d.status !== 'pending' && d.status !== 'ir_pending_tl') return false;
      } else if (outcomeFilter === 'rejected') {
        if (!isDisputeRejected(d.status, d.reviewNote, d.parameters)) return false;
      } else if (outcomeFilter === 'score_updated') {
        const hasChanges = (Array.isArray(d.parameters?.__answerChanges) && d.parameters.__answerChanges.length > 0) || (d.reviewNote || '').toLowerCase().includes('score updated') || (d.reviewNote || '').toLowerCase().includes('score changed');
        if (isDisputeRejected(d.status, d.reviewNote, d.parameters) || (!hasChanges && getDisputeOutcomeKey(d) !== 'updated')) return false;
      } else if (outcomeFilter === 'reviewed') {
        const hasChanges = (Array.isArray(d.parameters?.__answerChanges) && d.parameters.__answerChanges.length > 0) || (d.reviewNote || '').toLowerCase().includes('score updated') || (d.reviewNote || '').toLowerCase().includes('score changed');
        if (isDisputeRejected(d.status, d.reviewNote, d.parameters) || hasChanges || (d.status !== 'reviewed' && d.status !== 'tl_resolved')) return false;
      } else if (outcomeFilter === 'cancelled') {
        if (getDisputeOutcomeKey(d) !== 'cancelled') return false;
      } else if (outcomeFilter === 'raised_ir') {
        if (d.raisedByRole !== 'ir' && d.raisedBy !== 'IR') return false;
      } else if (outcomeFilter === 'raised_tl') {
        if (d.raisedByRole !== 'tl' && d.raisedBy !== 'TL') return false;
      } else if (getDisputeOutcomeKey(d) !== outcomeFilter) {
        return false;
      }
    }
    if (fromFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate < fromFilter) return false;
    }
    if (toFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate > toFilter) return false;
    }
    return true;
  });

  const reviewed = status !== 'pending';
  const colCount = reviewed ? 7 : 6;
  // Old and new score of a dispute; both hidden for junk chats, which are not scored.
  const scores = (d: TLDisputeRow) => isJunkDisposition(d.disposition) ? { old: null, updated: null }
    : reviewed ? scoreChange(d.originalScore, d.iqsScore) : { old: d.iqsScore ?? d.originalScore ?? null, updated: null };
  const totalPages = Math.max(1, Math.ceil(filteredDisputes.length / limit));
  const pagedDisputes = filteredDisputes.slice((page - 1) * limit, page * limit);


  async function forwardToQA(flagId: string, disposition?: string) {
    setActioning(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, disposition }),
      });
      if (res.status === 422) {
        setActionError('Pick a topic for this chat first, so it goes to the QA responsible for it.');
      } else if (res.ok) {
        setDisputes(prev => {
          const next = prev.filter(d => d.flagId !== flagId);
          onTotalChange?.(next.length);
          return next;
        });
      } else {
        setActionError('Could not forward that dispute. Please retry.');
      }
    } catch {
      setActionError('Could not forward that dispute. Please retry.');
    } finally {
      setActioning(null);
    }
  }

  async function resolveAtTLLevel(flagId: string) {
    const note = prompt('Enter a note explaining why this query was resolved at TL level:');
    if (note === null) return;
    setActioning(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, reviewNote: note || 'Resolved query at TL level' }),
      });
      if (res.ok) {
        setDisputes(prev => {
          const next = prev.filter(d => d.flagId !== flagId);
          onTotalChange?.(next.length);
          return next;
        });
      } else {
        setActionError('Could not resolve that dispute. Please retry.');
      }
    } catch {
      setActionError('Could not resolve that dispute. Please retry.');
    } finally {
      setActioning(null);
    }
  }

  const [sort, toggleSort] = useSort();
  const sorted1 = sortRows(pagedDisputes, sort, { agent: d => d.agentName, iqs: d => scores(d).old, newIqs: d => scores(d).updated, call: d => d.callIqsScore, raised: d => d.raisedAt });

  return (
    <>
      {actionError && (
        <div style={{
          padding: '10px 16px', fontSize: 13, color: '#b91c1c',
          background: '#fef2f2', borderBottom: '1px solid var(--qa-border)',
        }}>{actionError}</div>
      )}

      {/* Header / Filter & Rows per page bar */}
      <QueueBar
        count={loading ? 'Loading…' : `Showing ${filteredDisputes.length === 0 ? 0 : `${(page - 1) * limit + 1}–${Math.min(page * limit, filteredDisputes.length)}`} of ${filteredDisputes.length}`}
        items={[
          ...(agents.length > 0 ? [agentItem(agentFilter, agents, v => { setAgentFilter(v); setPage(1); })] : []),
          ...(status === 'resolved' ? [listItem('Outcome', outcomeFilter, [{ value: '', label: 'All' }, { value: 'score_updated', label: 'Score updated' }, { value: 'reviewed', label: 'Reviewed' }, { value: 'rejected', label: 'Rejected' }, { value: 'cancelled', label: 'Cancelled' }], v => { setOutcomeFilter(v); setPage(1); })] : []),
          dateItem(fromFilter, toFilter, (f, t) => { setFromFilter(f); setToFilter(t); setPage(1); }),
        ]}
        onReset={() => { setChatSearch(''); setAgentFilter(''); setOutcomeFilter(''); setFromFilter(''); setToFilter(''); setPage(1); }}
        search={chatSearch} onSearch={v => { setChatSearch(v); setPage(1); }} placeholder="Search chat ID…"
        pageSize={limit} onPageSize={n => { setLimit(n); setPage(1); }}
      />

      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          {(reviewed
            ? ['14%', '24%', '10%', '12%', '10%', '12%', '18%']
            : ['16%', '30%', '10%', '10%', '14%', '20%']
          ).map((w, i) => <col key={i} style={{ width: w }} />)}
        </colgroup>
        <thead>
          <tr>
            <th style={th}>Chat ID</th>
            <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
            <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>{reviewed ? 'Old IQS' : 'IQS'}</SortTh>
            {reviewed && <SortTh k="newIqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Updated IQS</SortTh>}
            <SortTh k="call" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Call IQS</SortTh>
            <SortTh k="raised" sort={sort} onSort={toggleSort} style={th}>Raised</SortTh>
            <th style={th}>{status === 'pending' ? 'Status' : 'Outcome'}</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <tr key={i}>
                {Array.from({ length: colCount }).map((_, j) => (
                  <td key={j} style={td}>
                    <div style={{ height: 12, background: 'var(--qa-fill-light)', borderRadius: 4, width: '60%' }} />
                  </td>
                ))}
              </tr>
            ))
          ) : pagedDisputes.length === 0 ? (
            <tr>
              <td colSpan={colCount} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: '40px 16px' }}>
                {status === 'pending' ? 'No disputes pending' : 'No resolved disputes yet'}
              </td>
            </tr>
          ) : (
            sorted1.map(d => {
              const targetInfo = getDisputeClassification(d.challengedParams, d.conversationType);
              return (
                <React.Fragment key={d.flagId}>
                  <tr {...rowProps(() => setExpandedId(prev => prev === d.chatId ? null : d.chatId))}
                    style={{ background: expandedId === d.chatId ? 'var(--accent-weak)' : undefined }}
                    onMouseEnter={e => { if (expandedId !== d.chatId) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                    onMouseLeave={e => { if (expandedId !== d.chatId) e.currentTarget.style.background = ''; }}
                  >
                    <td style={tdMono}><ChatIdCell chatId={d.chatId} /></td>
                    <td style={{ ...td, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.agentName}</td>
                    <td style={tdNum}>
                      {scores(d).old != null ? <IQSBadge score={scores(d).old} /> : <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>NIL</span>}
                    </td>
                    {reviewed && (
                      <td style={tdNum}>
                        {scores(d).updated != null ? <IQSBadge score={scores(d).updated} /> : <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>—</span>}
                      </td>
                    )}
                    <td style={tdNum}>
                      {(!isJunkDisposition(d.disposition) && d.callIqsScore != null) ? <IQSBadge score={d.callIqsScore} /> : <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>{isJunkDisposition(d.disposition) ? 'NIL' : '—'}</span>}
                    </td>
                    <td style={{ ...td, fontSize: 13, color: 'var(--qa-text-2)', whiteSpace: 'nowrap' }}>
                      {fmtDate(d.raisedAt)}
                      <br />
                      <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>{fmtTime(d.raisedAt)}</span>
                    </td>
                    <td style={{ ...td, fontSize: 13 }}>
                      <DisputeStatusPill
                        status={d.status}
                        raisedByRole={d.raisedByRole}
                        reviewNote={d.reviewNote}
                        parameters={d.parameters}
                      />
                      {d.reviewNote && (
                        <div style={{ fontSize: 11, color: 'var(--qa-text-3)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }} title={d.reviewNote}>
                          {d.reviewNote}
                        </div>
                      )}
                    </td>
                  </tr>

                  {/* Dispute detail: agent note + challenged params + eval panel */}
                  {expandedId === d.chatId && (
                    <>
                      {/* Note + challenged params row */}
                      <tr>
                        <td colSpan={colCount} style={{ padding: '12px 20px', borderBottom: '1px solid var(--qa-border-sub)', background: 'var(--qa-gray-50)' }}>
                          <div style={{ display: 'flex', gap: 16, alignItems: 'stretch' }}>
                            <div style={{ flex: '2 1 0', minWidth: 0, display: 'grid' }}>
                              <DisputeThread
                                flagId={d.flagId}
                                agentNote={d.agentNote}
                                reviewNote={d.reviewNote}
                                agentName={d.agentName}
                                raisedByRole={d.raisedByRole || (d.raisedBy === 'TL' ? 'tl' : 'agent')}
                                raisedByName={d.raisedByName || d.agentName}
                                reviewedBy={(d as any).reviewedBy}
                                flush
                                reviewerRole={d.status === 'tl_resolved' ? 'tl' : ((d as any).reviewedByRole || 'quality')}
                                flaggedAt={(d as any).flaggedAt || d.raisedAt}
                                reviewedAt={(d as any).reviewedAt}
                                compact
                              />
                            </div>
                            {(d.challengedParams.length > 0 || status === 'pending') && (
                              <>
                                {d.challengedParams.length > 0 && (
                                  <div style={{ flex: '2 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: '12px 14px', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', boxSizing: 'border-box' }}>
                                    <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text)' }}>Disputed Params</span>
                                    <span style={{
                                      fontSize: 10, fontWeight: 700,
                                      background: targetInfo.badgeBg, color: targetInfo.badgeText,
                                      border: `1px solid ${targetInfo.badgeBorder}`,
                                      borderRadius: 4, padding: '2px 8px', textTransform: 'uppercase',
                                    }}>
                                      Target: {targetInfo.label}
                                    </span>
                                    {d.challengedParams.map(cp => (
                                      <span key={cp.param} title={cp.note} style={{
                                        fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
                                        background: 'var(--qa-fill-light)', border: '1px solid var(--qa-border)',
                                        borderRadius: 4, padding: '2px 6px', color: 'var(--qa-text-2)', cursor: cp.note ? 'help' : 'default',
                                      }}>{formatParamLabel(cp.param)}</span>
                                    ))}
                                  </div>
                                )}
                                {status === 'pending' && ownerTl && (
                                  <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', boxSizing: 'border-box' }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text)', marginBottom: 4 }}>Action</div>
                                    <div style={{ fontSize: 12, color: 'var(--qa-text-2)', lineHeight: 1.5 }}>
                                      Review the transcript, change any score you disagree with in the panel below, add a note and resolve. Chats at or below the review threshold still go to QA for audit.
                                    </div>
                                  </div>
                                )}
                                {status === 'pending' && !ownerTl && (
                                  <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', boxSizing: 'border-box' }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text)', marginBottom: 4 }}>Action</div>
                                    {definedTopics.length > 0 && !definedTopics.some(t => t.trim().toLowerCase() === (d.disposition || '').trim().toLowerCase()) && (
                                      <UISelect aria-label="Disposition" value={topicPick[d.flagId] ?? ''} onChange={e => setTopicPick(p => ({ ...p, [d.flagId]: e.target.value }))} style={{ width: '100%' }}>
                                        <option value="">{d.disposition ? `${d.disposition} (not assigned), choose` : 'Choose disposition'}</option>
                                        {definedTopics.map(t => <option key={t} value={t}>{t}</option>)}
                                      </UISelect>
                                    )}
                                    <button
                                      onClick={() => resolveAtTLLevel(d.flagId)}
                                      disabled={actioning === d.flagId}
                                      style={{
                                        width: '100%', height: 32, padding: '0 10px', borderRadius: 8,
                                        fontFamily: 'inherit', fontSize: 12, fontWeight: 500,
                                        background: 'var(--qa-card)', color: 'var(--qa-text)',
                                        border: '1px solid var(--qa-border)', cursor: actioning === d.flagId ? 'not-allowed' : 'pointer',
                                        opacity: actioning === d.flagId ? 0.6 : 1, whiteSpace: 'nowrap',
                                      }}
                                    >
                                      Resolve
                                    </button>
                                    <button
                                      onClick={() => forwardToQA(d.flagId, topicPick[d.flagId])}
                                      disabled={actioning === d.flagId || (definedTopics.length > 0 && !definedTopics.some(t => t.trim().toLowerCase() === (d.disposition || '').trim().toLowerCase()) && !topicPick[d.flagId])}
                                      style={{
                                        width: '100%', height: 32, padding: '0 12px', borderRadius: 8,
                                        fontFamily: 'inherit', fontSize: 12, fontWeight: 500,
                                        background: 'var(--qa-gray-700)', color: '#fff',
                                        border: 'none', cursor: actioning === d.flagId ? 'not-allowed' : 'pointer',
                                        opacity: actioning === d.flagId ? 0.6 : 1, whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {actioning === d.flagId ? '…' : 'Forward to QA'}
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      <EvalPanel
                        chatId={d.chatId}
                        agentName={d.agentName}
                        iqsScore={d.iqsScore ?? 0}
                        closedAt={d.closedAt}
                        disposition={d.disposition}
                        parameters={d.parameters}
                        mobileNumber={d.mobileNumber}
                        mode={ownerTl && status === 'pending' && d.raisedByRole !== 'tl' ? 'resolve' : 'view'}
                        flagId={d.flagId}
                        dispute={{
                          raisedBy: d.raisedBy,
                          raisedByName: d.raisedByName,
                          agentNote: d.agentNote,
                          challengedParams: d.challengedParams,
                        }}
                        onDone={() => {
                          setExpandedId(null);
                          // Resolved by this TL: it leaves the pending queue. (Harmless for view mode: nothing changed.)
                          if (ownerTl && status === 'pending' && d.raisedByRole !== 'tl') {
                            setDisputes(prev => { const next = prev.filter(x => x.flagId !== d.flagId); onTotalChange?.(next.length); return next; });
                          }
                        }}
                        onClose={() => setExpandedId(null)}
                        colSpan={colCount}
                        inset
                        conversationType={d.conversationType}
                      />
                    </>
                  )}
                </React.Fragment>
              );
            })
          )}
        </tbody>
      </table>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--qa-border)' }}>
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{ ...chip, opacity: page === 1 ? 0.4 : 1 }}>
            ← Prev
          </button>
          <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>Page {page} of {totalPages}</span>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} style={{ ...chip, opacity: page === totalPages ? 0.4 : 1 }}>
            Next →
          </button>
        </div>
      )}
    </>
  );
}

type Tab = 'evaluated' | 'disputes' | 'reviewed';

function CountBadge({ count, active }: { count: number; active: boolean }) {
  return (
    <span style={{
      fontSize: 11, padding: '1px 6px', borderRadius: 10, fontWeight: 600, lineHeight: '18px',
      background: active ? 'var(--ink)' : 'var(--qa-fill-light)',
      color: active ? 'var(--ink-fg)' : 'var(--qa-text-2)',
    }}>
      {count}
    </span>
  );
}

interface QualityChatsProps {
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  hideHeader?: boolean;
}

// ─── Root page ────────────────────────────────────────────────────────────────
export default function QualityChatsPage({ initialTab: propInitialTab, mode = 'all', hideHeader = false }: QualityChatsProps = {}) {
  const searchParams = useSearchParams();
  const queryTab = searchParams.get('tab') as Tab | null;
  const initialTab = propInitialTab || queryTab;

  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [tab, setTab] = useState<Tab>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : initialTab && ['evaluated', 'disputes', 'reviewed'].includes(initialTab)
        ? (mode === 'disputes-only' && initialTab === 'evaluated' ? 'disputes' : initialTab)
        : defaultTab
  );
  const [evaluatedCount, setEvaluatedCount] = useState<number | null>(null);
  const [disputeCount, setDisputeCount] = useState<number | null>(null);
  const [reviewedCount, setReviewedCount] = useState<number | null>(null);

  const tabStyle = (active: boolean): React.CSSProperties => ({
    height: 40, padding: '0 14px', border: 'none', borderRadius: 0, marginBottom: -1,
    background: 'transparent',
    color: active ? 'var(--qa-text)' : 'var(--qa-text-2)',
    borderBottom: `2px solid ${active ? 'var(--qa-text)' : 'transparent'}`, whiteSpace: 'nowrap', flexShrink: 0,
    fontFamily: 'inherit', fontSize: 13, fontWeight: active ? 600 : 500,
    cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
  });

  return (
    <div>
      {/* Page Header */}
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
            Quality Chats
          </h1>
        </div>
      )}

      {/* Tab Bar */}
      {mode !== 'evaluated-only' && (
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 20,
          flexWrap: 'wrap',
          gap: 16
        }}>
          <div style={{
            display: 'flex', gap: 4,
            borderBottom: '1px solid var(--qa-border)', flex: 1, minWidth: 0, overflowX: 'auto',
          }}>
            {mode === 'all' && (
              <button style={tabStyle(tab === 'evaluated')} onClick={() => setTab('evaluated')}>
                Evaluated Chats
                {evaluatedCount !== null && <CountBadge count={evaluatedCount} active={tab === 'evaluated'} />}
              </button>
            )}
            <button style={tabStyle(tab === 'disputes')} onClick={() => setTab('disputes')}>
              Disputes Raised
              {disputeCount !== null && disputeCount > 0 && <CountBadge count={disputeCount} active={tab === 'disputes'} />}
            </button>
            <button style={tabStyle(tab === 'reviewed')} onClick={() => setTab('reviewed')}>
              Reviewed Disputes
              {reviewedCount !== null && <CountBadge count={reviewedCount} active={tab === 'reviewed'} />}
            </button>
          </div>
        </div>
      )}

      {/* Tab Contents */}
      {(mode === 'all' || mode === 'evaluated-only') && (
        <div style={{ display: tab === 'evaluated' ? 'block' : 'none' }}>
          <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
            <EvaluatedChatsSection onTotalChange={setEvaluatedCount} />
          </div>
        </div>
      )}

      {(mode === 'all' || mode === 'disputes-only') && (
        <>
          <div style={{ display: tab === 'disputes' ? 'block' : 'none' }}>
            <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
              <DisputesSection status="pending" onTotalChange={setDisputeCount} />
            </div>
          </div>

          <div style={{ display: tab === 'reviewed' ? 'block' : 'none' }}>
            <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
              <DisputesSection status="resolved" onTotalChange={setReviewedCount} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
