'use client';
import { scoreChange } from '@/lib/score-change';
import { QueueBar, listItem } from '@/components/quality/FilterMenu';
import { matchesCallSearch } from '@/lib/call-search';
import React, { useState, useEffect } from 'react';
import EvalPanel from './EvalPanel';
import CallEvalPanel from './CallEvalPanel';
import { ErrorBoundary } from '../../scratch/ErrorBoundary';
import type { DisputeRow } from '@/app/api/cx/qa/disputes/route';
import { getDisputeClassification, isJunkDisposition } from '@/lib/quality';
import { DisputeThread } from './DisputeThread';
import { rowProps } from './rowClick';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { useSort, sortRows, SortTh } from './sort';
import { DisputeStatusPill } from '@/components/tl/QualityChatsPage';
import * as T from './tableStyles';

interface Props {
  leadingFilter?: React.ReactNode;
  onCountChange?: (count: number) => void;
  agentFilter?: 'bot_only' | 'all' | 'human_only' | 'has_calls';
  hasCallsFilter?: 'all' | 'has_calls' | 'no_calls';
  type?: 'chats' | 'calls' | 'all';
  initialMobile?: string;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export default function DisputesTable({ leadingFilter, onCountChange, agentFilter = 'human_only', hasCallsFilter = 'all', type = 'all', initialMobile }: Props) {
  const [disputes,    setDisputes]    = useState<DisputeRow[]>([]);
  const [loading,     setLoading]     = useState(true);
  const [expandedId,  setExpandedId]  = useState<string | null>(null);
  const [search, setSearch] = useState(initialMobile || '');
  const [callsFilter,  setCallsFilter]  = useState<'all' | 'has_calls' | 'no_calls'>(hasCallsFilter);
  const [disputeStatusFilter, setDisputeStatusFilter] = useState('');
  const [page,         setPage]         = useState(1);
  const [pageSize,     setPageSize]     = useState(20);

  useEffect(() => {
    setCallsFilter(hasCallsFilter);
  }, [hasCallsFilter]);

  useEffect(() => {
    setPage(1);
  }, [agentFilter, callsFilter, search, type, disputeStatusFilter]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({ agent_filter: agentFilter });
        if (type !== 'all') params.set('type', type);
        if (callsFilter !== 'all') params.set('has_calls', callsFilter);
        if (disputeStatusFilter) params.set('dispute_status', disputeStatusFilter);
        const res = await fetch(`/api/cx/qa/disputes?${params}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) {
          let list: DisputeRow[] = data.disputes ?? [];
          // Safeguard: Email disputes must never appear in chat or call disputes table
          list = list.filter((d: any) => !d.messageId);
          if (type === 'chats') {
            list = list.filter((d: any) => !d.callId);
          } else if (type === 'calls') {
            list = list.filter((d: any) => Boolean(d.callId));
          }
          setDisputes(list);
          if (!disputeStatusFilter) {
            onCountChange?.(list.length);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [agentFilter, callsFilter, type, disputeStatusFilter, onCountChange]);

  function toggleExpand(id: string) {
    setExpandedId(prev => prev === id ? null : id);
  }

  function removeDispute(id: string) {
    setDisputes(prev => prev.filter(d => d.chatId !== id && d.callId !== id));
    setExpandedId(null);
  }

  let visibleDisputes = disputes;

  if (search) visibleDisputes = visibleDisputes.filter(d => matchesCallSearch(search, d.callId || d.chatId, d.mobileNumber));

  const totalPages = Math.max(1, Math.ceil(visibleDisputes.length / pageSize));
  const pagedDisputes = visibleDisputes.slice((page - 1) * pageSize, page * pageSize);

  // Old and updated score appear once the filter includes reviewed disputes. Junk disputes are not scored.
  const reviewed = disputeStatusFilter === 'reviewed' || disputeStatusFilter === 'all';
  const colCount = reviewed ? 7 : 6;
  const scores = (d: DisputeRow) => isJunkDisposition(d.disposition) ? { old: null, updated: null }
    : reviewed ? scoreChange(d.originalScore, d.callIqsScore ?? d.iqsScore)
    : { old: d.callIqsScore ?? d.iqsScore ?? d.originalScore ?? null, updated: null };
  const [sort, toggleSort] = useSort();
  const sortedRows = sortRows(pagedDisputes, sort, { mobile: d => d.mobileNumber, date: d => d.closedAt, agent: d => d.agentName, iqs: d => scores(d).old, newIqs: d => scores(d).updated });

  const th: React.CSSProperties = T.th;
  const td: React.CSSProperties = T.td;
  const tdMono: React.CSSProperties = T.tdMono;
  const tdNum: React.CSSProperties  = T.tdNum;


  const isCallsOnly = type === 'calls';
  const isChatsOnly = type === 'chats';

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, maxWidth: '100%' }}>

      {/* Filter bar */}
      <QueueBar
        leading={leadingFilter}
        count={loading ? 'Loading…' : `Showing ${pagedDisputes.length} of ${visibleDisputes.length}`}
        items={[
          ...(!isCallsOnly ? [listItem('Calls', callsFilter === 'all' ? '' : callsFilter, [{ value: '', label: 'All' }, { value: 'has_calls', label: 'Has calls' }, { value: 'no_calls', label: 'No calls' }], v => setCallsFilter((v || 'all') as 'all' | 'has_calls' | 'no_calls'))] : []),
          listItem('Disputes', disputeStatusFilter, [{ value: '', label: 'All open' }, { value: 'forwarded_to_tl', label: 'Pending TL review' }, { value: 'forwarded_to_qa', label: 'Forwarded to QA' }, { value: 'reviewed', label: 'Reviewed disputes' }, { value: 'all', label: 'All incl. reviewed' }], setDisputeStatusFilter),
        ]}
        onReset={() => { setSearch(''); setCallsFilter('all'); setDisputeStatusFilter(''); }}
        search={search} onSearch={setSearch} placeholder={isCallsOnly ? 'Search call ID or phone…' : 'Search ID or phone…'}
        pageSize={pageSize} onPageSize={n => { setPageSize(n); setPage(1); }}
      />

      {/* Table */}
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          {(reviewed ? [120, 110, 130, 140, 85, 100, 165] : [120, 110, 130, 140, 85, 165]).map((w, i) => <col key={i} style={{ width: w }} />)}
        </colgroup>
        <thead>
          <tr>
            <th style={th}>{isCallsOnly ? 'Call ID' : 'Chat ID'}</th>
            <SortTh k="mobile" sort={sort} onSort={toggleSort} style={th}>Mobile</SortTh>
            <SortTh k="date" sort={sort} onSort={toggleSort} style={th}>Date & Time</SortTh>
            <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
            <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>{reviewed ? 'Old IQS' : 'IQS Score'}</SortTh>
            {reviewed && <SortTh k="newIqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Updated IQS</SortTh>}
            <th style={th}>Dispute Status</th>
          </tr>
        </thead>
        <tbody>
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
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
              No disputes pending review.
            </td>
          </tr>
        ) : (
          sortedRows.map(d => {
            const isCallDispute = isCallsOnly || (!isChatsOnly && Boolean(
              d.callId ||
              d.challengedParams?.some(p => /^P\d+/i.test(p.param.replace(/^(call|agent|bot):/, '')))
            ));
            const rowKey = d.callId || d.chatId;
            const isExpanded = expandedId === rowKey;

            return (
              <React.Fragment key={d.flagId}>
                <tr {...rowProps(() => toggleExpand(rowKey))}
                  style={{ background: isExpanded ? 'var(--accent-weak)' : undefined }}
                  onMouseEnter={e => { if (!isExpanded) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                  onMouseLeave={e => { if (!isExpanded) e.currentTarget.style.background = ''; }}
                >
                  <td style={tdMono}>
                    {d.chatId && /^\d+$/.test(String(d.chatId).trim()) ? (
                      <TicketLinkButton id={String(d.chatId).trim()} label={rowKey} />
                    ) : /^\d+$/.test(String(rowKey).trim()) ? (
                      <TicketLinkButton id={String(rowKey).trim()} label={rowKey} />
                    ) : (
                      rowKey
                    )}
                  </td>
                  <td style={tdMono}>
                    {d.mobileNumber || <span style={{ color: 'var(--qa-text-3)' }}>—</span>}
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    {d.closedAt ? (
                      <>
                        <div style={{ fontSize: 13 }}>{fmtDate(d.closedAt)}</div>
                        <div style={{ fontSize: 11, color: 'var(--qa-text-3)', marginTop: 2, fontFamily: T.MONO }}>{fmtTime(d.closedAt)}</div>
                      </>
                    ) : '—'}
                  </td>
                  <td style={{ ...td, fontWeight: 500 }}>{d.agentName}</td>
                  <td style={tdNum}>
                    {scores(d).old != null
                      ? <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>{scores(d).old}</span>
                      : <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>NIL</span>}
                  </td>
                  {reviewed && (
                    <td style={tdNum}>
                      {scores(d).updated != null
                        ? <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 600, color: '#166534' }}>{scores(d).updated}</span>
                        : <span style={{ color: 'var(--qa-text-3)' }}>—</span>}
                    </td>
                  )}
                  <td style={td}>
                    <DisputeStatusPill
                      status={d.status}
                      raisedByRole={d.raisedBy}
                      reviewNote={d.reviewNote}
                      parameters={d.parameters}
                    />
                  </td>
                </tr>

                {isExpanded && (
                  isCallDispute ? (
                    <CallEvalPanel
                      callId={d.callId || d.chatId}
                      chatId={d.chatId}
                      agentName={d.agentName}
                      iqsScore={d.callIqsScore ?? d.iqsScore ?? 0}
                      calledAt={d.closedAt}
                      disposition={d.disposition}
                      gates={(d as any).gates || d.parameters?.gates}
                      iqsScores={d.parameters || {}}
                      mode="review"
                      dispute={d}
                      allowReevaluate={true}
                      onDone={() => removeDispute(rowKey)}
                      onClose={() => setExpandedId(null)}
                      mobileNumber={d.mobileNumber}
                      durationSeconds={d.durationSeconds}
                      colSpan={colCount}
                    />
                  ) : (
                    <React.Fragment>
                      <tr>
                        <td colSpan={colCount} style={{ padding: '12px 20px', borderBottom: '1px solid var(--qa-border-sub)', background: 'var(--qa-gray-50)' }}>
                          <DisputeThread
                            flagId={d.flagId}
                            agentNote={d.agentNote}
                            agentName={d.agentName}
                            raisedByRole={(d as any).raisedByRole || (d.raisedBy === 'TL' ? 'tl' : 'agent')}
                            raisedByName={d.raisedByName || d.agentName}
                            flaggedAt={(d as any).raisedAt || (d as any).flaggedAt}
                            compact
                          />
                        </td>
                      </tr>
                      <ErrorBoundary>
                        <EvalPanel
                          chatId={d.chatId}
                          agentName={d.agentName}
                          iqsScore={d.iqsScore ?? 0}
                          closedAt={d.closedAt}
                          disposition={d.disposition}
                          parameters={d.parameters}
                          gates={(d as any).gates}
                          mobileNumber={d.mobileNumber}
                          mode="resolve"
                          flagId={d.flagId}
                          dispute={{
                            raisedBy:        d.raisedBy,
                            raisedByName:    d.raisedByName,
                            agentNote:       d.agentNote,
                            challengedParams: d.challengedParams,
                          }}
                          onDone={() => removeDispute(d.chatId)}
                          onClose={() => setExpandedId(null)}
                          colSpan={colCount}
                          conversationType={d.conversationType}
                        />
                      </ErrorBoundary>
                    </React.Fragment>
                  )
                )}
              </React.Fragment>
            );
          })
        )}
        </tbody>
      </table>

      {/* Pagination Footer */}
      {totalPages > 1 && !loading && (
        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--qa-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--qa-text-3)' }}>Page {page} of {totalPages}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} style={{
              height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6,
              background: 'var(--qa-card)', fontSize: 13, fontFamily: 'inherit', cursor: page <= 1 ? 'not-allowed' : 'pointer',
              color: page <= 1 ? 'var(--qa-text-3)' : 'var(--qa-text)',
            }}>← Prev</button>
            <button disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))} style={{
              height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6,
              background: 'var(--qa-card)', fontSize: 13, fontFamily: 'inherit', cursor: page >= totalPages ? 'not-allowed' : 'pointer',
              color: page >= totalPages ? 'var(--qa-text-3)' : 'var(--qa-text)',
            }}>Next →</button>
          </div>
        </div>
      )}
    </div>
  );
}
