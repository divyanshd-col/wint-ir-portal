'use client';
import { rowProps } from '@/components/quality/rowClick';
import { QueueBar, dateItem, listItem, multiItem, rangeItem, textItem } from '@/components/quality/FilterMenu';
import React, { useState, useEffect, useCallback } from 'react';
import CallEvalPanel from './CallEvalPanel';
import type { CallToReviewRow } from '@/app/api/cx/qa/calls-to-review/route';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { useSort, sortRows, SortTh } from './sort';
import * as T from './tableStyles';
import { isJunkDisposition } from '@/lib/quality';
import Skeleton from '@/components/shell/Skeleton';

interface Props {
  leadingFilter?: React.ReactNode;
  dispositions:   string[];
  agentFilter?:   'all' | 'human_only';
  initialCallId?: string;
  initialMobile?: string;
}


function fmtDuration(secs: number | null) {
  if (secs == null) return '—';
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const CallEvalRow = React.memo(function CallEvalRow({
  call,
  isExpanded,
  onToggleExpand,
  onRemoveCall,
  onCloseExpand,
  td,
  tdMono,
  tdNum,
}: {
  call: CallToReviewRow;
  isExpanded: boolean;
  onToggleExpand: (callId: string) => void;
  onRemoveCall: (callId: string) => void;
  onCloseExpand: () => void;
  td: React.CSSProperties;
  tdMono: React.CSSProperties;
  tdNum: React.CSSProperties;
}) {
  return (
    <React.Fragment>
      <tr
        {...rowProps(() => onToggleExpand(call.callId))}
        style={{ background: isExpanded ? 'var(--accent-weak)' : undefined, cursor: 'pointer' }}
        onMouseEnter={e => { if (!isExpanded) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
        onMouseLeave={e => { if (!isExpanded) e.currentTarget.style.background = ''; }}
      >
        <td style={tdMono}>{call.callId}</td>
        <td style={td} onClick={e => e.stopPropagation()}>
          {call.chatId ? (
            <TicketLinkButton id={call.chatId} />
          ) : (
            <span style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>—</span>
          )}
        </td>
        <td style={{ ...td, fontWeight: 500 }}>{call.agentName}</td>
        <td style={tdMono}>{call.mobileNumber || <span style={{ color: 'var(--qa-text-3)' }}>—</span>}</td>
        <td style={td}>{call.disposition}</td>
        <td style={tdNum}>
          <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, color: 'var(--qa-text)' }}>
            {fmtDuration(call.durationSeconds)}
          </span>
        </td>
        <td style={tdNum}>
          {(!isJunkDisposition(call.disposition) && call.iqsScore !== null) ? (
            <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>
              {call.iqsScore}
            </span>
          ) : (
            <span style={{ color: 'var(--qa-text-3)', fontSize: 13, fontWeight: 500 }}>NIL</span>
          )}
        </td>
        <td style={td}>{call.reviewedBy || 'System'}</td>
      </tr>

      {isExpanded && (
        <CallEvalPanel
          callId={call.callId}
          chatId={call.chatId}
          agentName={call.agentName}
          iqsScore={call.iqsScore || 0}
          calledAt={call.calledAt}
          disposition={call.disposition}
          gates={call.gates}
          iqsScores={call.iqsScores}
          mode="view"
          allowReevaluate={true}
          onDone={() => onRemoveCall(call.callId)}
          onClose={onCloseExpand}
          mobileNumber={call.mobileNumber}
          durationSeconds={call.durationSeconds}
          colSpan={8}
        />
      )}
    </React.Fragment>
  );
});

type SortCol = 'callId' | 'agentName' | 'iqsScore';

export default function ReviewedCallsTable({ leadingFilter, dispositions, agentFilter = 'all', initialCallId, initialMobile }: Props) {
  const [sortCol, setSortCol] = useState<SortCol | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [search, setSearch] = useState(initialCallId || initialMobile || '');
  const [debounced, setDebounced] = useState(search);
  const [agentSearch, setAgentSearch] = useState('');
  const [dispFilter, setDispFilter] = useState<string[]>([]);
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [compliance, setCompliance] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const [calls, setCalls] = useState<CallToReviewRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const autoExpandedRef = React.useRef(false);

  const fetchData = useCallback(async (pg = 1, ps = pageSize) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(pg), limit: String(ps), reviewed: 'true' });
      if (debounced.trim()) params.set('q', debounced.trim());
      params.set('agent_filter', agentFilter);
      dispFilter.forEach(d => params.append('disposition_filter', d));
      if (iqsMin) params.set('iqs_min', iqsMin);
      if (iqsMax) params.set('iqs_max', iqsMax);
      if (compliance) params.set('compliance', compliance);
      if (customFrom) params.set('from', customFrom);
      if (customTo) params.set('to', customTo);

      const res = await fetch(`/api/cx/qa/calls-to-review?${params}`);
      if (!res.ok) return;
      const data = await res.json();
      let fetchedCalls: CallToReviewRow[] = data.calls ?? [];
      if (agentSearch.trim()) {
        fetchedCalls = fetchedCalls.filter(c => c.agentName.toLowerCase().includes(agentSearch.toLowerCase().trim()));
      }
      setCalls(fetchedCalls);
      setTotal(agentSearch.trim() ? fetchedCalls.length : (data.total ?? 0));
      setPage(pg);

      if (!autoExpandedRef.current && initialCallId) {
        autoExpandedRef.current = true;
        const match = fetchedCalls.find(c => c.callId === initialCallId) || fetchedCalls[0];
        if (match) {
          setExpandedId(match.callId);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [debounced, agentSearch, dispFilter, iqsMin, iqsMax, compliance, customFrom, customTo, pageSize, agentFilter, initialCallId]);

  useEffect(() => { fetchData(1); }, [fetchData]);

  const toggleExpand = useCallback((callId: string) => {
    setExpandedId(prev => prev === callId ? null : callId);
  }, []);

  const removeCall = useCallback((callId: string) => {
    setCalls(prev => prev.filter(c => c.callId !== callId));
    setTotal(prev => Math.max(0, prev - 1));
    setExpandedId(null);
  }, []);

  const closeExpand = useCallback(() => {
    setExpandedId(null);
  }, []);

  const [sort, toggleSort] = useSort();
  const sortedCalls = sortRows(calls, sort, {
    agent: c => c.agentName,
    mobile: c => c.mobileNumber,
    disp: c => c.disposition,
    duration: c => c.durationSeconds,
    iqs: c => c.iqsScore,
    by: c => c.reviewedBy,
  });

  const th: React.CSSProperties = T.th;
  const td: React.CSSProperties = T.td;
  const tdMono: React.CSSProperties = T.tdMono;
  const tdNum: React.CSSProperties  = T.tdNum;

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
      {/* Filter bar */}
      <QueueBar
        leading={leadingFilter}
        count={loading ? 'Loading…' : `Showing ${calls.length} of ${total}`}
        items={[
          textItem('Agent', agentSearch, setAgentSearch, 'Agent name…'),
          multiItem('Disposition', dispFilter, dispositions.map(d => ({ value: d, label: d })), setDispFilter),
          rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
          dateItem(customFrom, customTo, (f, t) => { setCustomFrom(f); setCustomTo(t); }),
          listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
        ]}
        onReset={() => { setSearch(''); setDebounced(''); setAgentSearch(''); setDispFilter([]); setIqsMin(''); setIqsMax(''); setCompliance(''); setCustomFrom(''); setCustomTo(''); }}
        search={search} onSearch={setSearch} placeholder="Search call ID or phone…"
        pageSize={pageSize} onPageSize={n => { setPageSize(n); fetchData(1, n); }}
      />

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={th}>Call ID</th>
              <th style={th}>Linked Chat</th>
              <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
              <SortTh k="mobile" sort={sort} onSort={toggleSort} style={th}>Mobile</SortTh>
              <SortTh k="disp" sort={sort} onSort={toggleSort} style={th}>Disposition</SortTh>
              <SortTh k="duration" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Duration</SortTh>
              <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>IQS</SortTh>
              <SortTh k="by" sort={sort} onSort={toggleSort} style={th}>Reviewed By</SortTh>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} style={{ ...td, textAlign: 'center' }}><Skeleton /></td></tr>
            ) : sortedCalls.length === 0 ? (
              <tr><td colSpan={8} style={{ ...td, textAlign: 'center' }}>No reviewed calls</td></tr>
            ) : (
              sortedCalls.map(c => (
                <CallEvalRow
                  key={c.callId}
                  call={c}
                  isExpanded={expandedId === c.callId}
                  onToggleExpand={toggleExpand}
                  onRemoveCall={removeCall}
                  onCloseExpand={closeExpand}
                  td={td}
                  tdMono={tdMono}
                  tdNum={tdNum}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {total > pageSize && !loading && (
        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--qa-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 13, color: 'var(--qa-text-3)' }}>Page {page} of {Math.ceil(total / pageSize)}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button disabled={page <= 1} onClick={() => fetchData(page - 1)} style={{
              height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6,
              background: 'var(--qa-card)', fontSize: 13, fontFamily: 'inherit', cursor: page <= 1 ? 'not-allowed' : 'pointer',
              color: page <= 1 ? 'var(--qa-text-3)' : 'var(--qa-text)',
            }}>← Prev</button>
            <button disabled={page >= Math.ceil(total / pageSize)} onClick={() => fetchData(page + 1)} style={{
              height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6,
              background: 'var(--qa-card)', fontSize: 13, fontFamily: 'inherit', cursor: page >= Math.ceil(total / pageSize) ? 'not-allowed' : 'pointer',
              color: page >= Math.ceil(total / pageSize) ? 'var(--qa-text-3)' : 'var(--qa-text)',
            }}>Next →</button>
          </div>
        </div>
      )}
    </div>
  );
}
