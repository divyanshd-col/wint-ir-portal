'use client';
import { rowProps } from '@/components/quality/rowClick';
import { QueueBar, dateItem, multiItem, rangeItem, textItem, listItem } from '@/components/quality/FilterMenu';
import React, { useState, useEffect, useCallback } from 'react';
import CallEvalPanel from './CallEvalPanel';
import type { CallToReviewRow } from '@/app/api/cx/qa/calls-to-review/route';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { useSort, sortRows, SortTh } from './sort';
import * as T from './tableStyles';
import Skeleton from '@/components/shell/Skeleton';

interface Props {
  leadingFilter?: React.ReactNode;
  dispositions:   string[];
  onCountChange?: (count: number) => void;
  agentFilter?:   'all' | 'human_only';
  initialCallId?: string;
  initialMobile?: string;
  onCallNotFound?: () => void;
}


function fmtDuration(secs: number | null) {
  if (secs == null) return '—';
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const CALL_PARAM_NAMES: Record<string, string> = {
  P1: 'Technical Legal', P2: 'All Questions Addressed', P3: 'Expectation Setting', P5: 'Call Opening',
  P6: 'Call Closing', P7: 'No Repeat Asks', P8: 'Simplifying & Jargon', P9: 'Active Listening & Interrupts',
  P10: 'Fillers & Dead Air', P11: 'Energy, Warmth & Pace'
};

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
          <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>
            {call.iqsScore ?? '—'}
          </span>
        </td>
        <td style={td}>
          <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--qa-text-2)' }}>
            {call.status}
          </span>
        </td>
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
          mode="submit"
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

export default function CallEvalTable({ leadingFilter, dispositions, onCountChange, agentFilter = 'all', initialCallId, initialMobile, onCallNotFound }: Props) {
  const [sortCol, setSortCol] = useState<SortCol | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [search, setSearch] = useState(initialCallId || initialMobile || '');
  const [debounced, setDebounced] = useState(search);
  const [agentSearch, setAgentSearch] = useState('');
  const [dispFilter, setDispFilter] = useState<string[]>([]);
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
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
      const params = new URLSearchParams({ page: String(pg), limit: String(ps) });
      if (debounced.trim()) params.set('q', debounced.trim());
      params.set('agent_filter', agentFilter);
      dispFilter.forEach(d => params.append('disposition_filter', d));
      if (iqsMin) params.set('iqs_min', iqsMin);
      if (iqsMax) params.set('iqs_max', iqsMax);
      if (statusFilter) params.set('status', statusFilter);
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
      onCountChange?.(agentSearch.trim() ? fetchedCalls.length : (data.total ?? 0));

      if (!autoExpandedRef.current && initialCallId) {
        autoExpandedRef.current = true;
        const match = fetchedCalls.find(c => c.callId === initialCallId) || fetchedCalls[0];
        if (match) {
          setExpandedId(match.callId);
        } else if (onCallNotFound) {
          onCallNotFound();
        }
      }
    } finally {
      setLoading(false);
    }
  }, [debounced, agentSearch, dispFilter, iqsMin, iqsMax, statusFilter, compliance, customFrom, customTo, onCountChange, pageSize, agentFilter, initialCallId, onCallNotFound]);

  useEffect(() => { fetchData(1); }, [fetchData]);

  const toggleExpand = useCallback((callId: string) => {
    setExpandedId(prev => prev === callId ? null : callId);
  }, []);

  const removeCall = useCallback((callId: string) => {
    setCalls(prev => prev.filter(c => c.callId !== callId));
    setTotal(prev => {
      const nextTotal = Math.max(0, prev - 1);
      onCountChange?.(nextTotal);
      return nextTotal;
    });
    setExpandedId(null);
  }, [onCountChange]);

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
    status: c => c.status,
  });

  const th: React.CSSProperties = T.th;
  const thBtn: React.CSSProperties = T.thBtn;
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
          listItem('Status', statusFilter, [{ value: '', label: 'All' }, { value: 'pending', label: 'Pending' }, { value: 'reopened', label: 'Reopened' }], setStatusFilter),
          rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
          dateItem(customFrom, customTo, (f, t) => { setCustomFrom(f); setCustomTo(t); }),
          listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
        ]}
        onReset={() => { setSearch(''); setDebounced(''); setAgentSearch(''); setDispFilter([]); setIqsMin(''); setIqsMax(''); setStatusFilter(''); setCompliance(''); setCustomFrom(''); setCustomTo(''); }}
        search={search} onSearch={setSearch} placeholder="Search call ID or phone…"
        pageSize={pageSize} onPageSize={n => { setPageSize(n); fetchData(1, n); }}
      />

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: '11%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '8%' }} />
            <col style={{ width: '10%' }} />
          </colgroup>
          <thead>
            <tr>
              <th style={th}>Call ID</th>
              <th style={th}>Linked Chat</th>
              <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
              <SortTh k="mobile" sort={sort} onSort={toggleSort} style={th}>Mobile</SortTh>
              <SortTh k="disp" sort={sort} onSort={toggleSort} style={th}>Disposition</SortTh>
              <SortTh k="duration" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>Duration</SortTh>
              <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>IQS</SortTh>
              <SortTh k="status" sort={sort} onSort={toggleSort} style={th}>Status</SortTh>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} style={{ ...td, textAlign: 'center' }}><Skeleton /></td></tr>
            ) : sortedCalls.length === 0 ? (
              <tr><td colSpan={8} style={{ ...td, textAlign: 'center' }}>No calls pending review</td></tr>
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
