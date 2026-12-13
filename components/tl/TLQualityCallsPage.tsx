'use client';

import React, { useState, useEffect, useCallback, Fragment } from 'react';
import type { CSSProperties } from 'react';
import CallEvalPanel from '../quality/CallEvalPanel';
import { DisputeThread } from '../quality/DisputeThread';
import type { TLDisputeRow } from '@/app/api/cx/tl/disputes/route';
import { DisputeStatusPill, getDisputeOutcomeKey } from './QualityChatsPage';
import { DateRangeChip } from '@/components/quality/FilterControls';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import UISelect from '@/components/quality/UISelect';
import { useSort, sortRows, SortTh } from '@/components/quality/sort';
import { isJunkDisposition } from '@/lib/quality';
import * as T from '@/components/quality/tableStyles';

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

const TH_BASE: CSSProperties = T.th;

const TD_BASE: CSSProperties = T.td;

const TD_MONO: CSSProperties = T.tdMono;

const TD_NUM: CSSProperties = T.tdNum;

function IQSBadge({ score }: { score: number | null }) {
  if (score == null) return <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))', fontSize: 13, fontWeight: 500 }}>NIL</span>;
  return <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #111111)' }}>{score}</span>;
}

function CountBadge({ count, active }: { count: number; active: boolean }) {
  return (
    <span
      style={{
        fontSize: 11,
        padding: '1px 6px',
        borderRadius: 10,
        fontWeight: 600,
        lineHeight: '18px',
        background: active ? 'var(--ink)' : 'var(--qa-fill-light)',
        color: active ? 'var(--ink-fg)' : 'var(--qa-text-2, var(--qa-text-2))',
      }}
    >
      {count}
    </span>
  );
}

function fmtDuration(secs: number | null) {
  if (secs == null) return '—';
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const CALL_PARAM_NAMES: Record<string, string> = {
  P1: 'Technically / Legally Correct (P1)',
  P2: 'All Questions Addressed (P2)',
  P3: 'Expectation Setting & Follow-up Specificity (P3)',
  P5: 'Call Opening (P5)',
  P6: 'Call Closing (P6)',
  P7: 'Pre-check, No Repeat Asks (P7)',
  P8: 'Simplifying & Jargon Handling (P8)',
  P9: 'Active Listening & Interruptions (P9)',
  P10: 'Fillers & Dead Air (P10)',
  P11: 'Energy, Warmth, & Pace (P11)',
};

interface CallScoreEntry {
  callId: string;
  chatId: string | null;
  agentName: string;
  date: string;
  calledAt: string;
  disposition: string;
  subDisposition?: string;
  durationSeconds: number | null;
  language: string;
  interruptionCount: number;
  deadAirCount: number;
  iqs: number | null;
  scores: Record<string, string>;
  reasoning: Record<string, string>;
  failedParams: string[];
  gates?: any;
  rawParameters?: any;
  mobileNumber?: string | null;
  disputeStatus?: string | null;
}

interface TLQualityCallsProps {
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  hideHeader?: boolean;
}

export default function TLQualityCallsPage({ initialTab: propInitialTab, mode = 'all', hideHeader = false }: TLQualityCallsProps = {}) {
  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [activeTab, setActiveTab] = useState<'evaluated' | 'disputes' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : propInitialTab && ['evaluated', 'disputes', 'reviewed'].includes(propInitialTab)
        ? (mode === 'disputes-only' && propInitialTab === 'evaluated' ? 'disputes' : propInitialTab)
        : defaultTab
  );

  // Evaluated Calls State
  const [entries, setEntries] = useState<CallScoreEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);

  // Filters State for Evaluated Calls
  const [callIdSearch, setCallIdSearch] = useState('');
  const [phoneSearch, setPhoneSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [agentsList, setAgentsList] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [disputeFilter, setDisputeFilter] = useState('');
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(20);
  const [totalEntries, setTotalEntries] = useState(0);

  // Disputes State
  const [pendingDisputes, setPendingDisputes] = useState<TLDisputeRow[]>([]);
  const [reviewedDisputes, setReviewedDisputes] = useState<TLDisputeRow[]>([]);
  const [mappedDisputeAgents, setMappedDisputeAgents] = useState<string[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingReviewed, setLoadingReviewed] = useState(true);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(null);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // 'tl': this TL resolves IR disputes by updating the scores in the panel (no Forward to QA). 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);

  // Filter state for Disputes
  const [pendingAgentFilter, setPendingAgentFilter] = useState('');
  const [pendingOutcomeFilter, setPendingOutcomeFilter] = useState('');
  const [pendingSearch, setPendingSearch] = useState('');
  const [pendingFromFilter, setPendingFromFilter] = useState('');
  const [pendingToFilter, setPendingToFilter] = useState('');
  const [pendingPage, setPendingPage] = useState(1);
  const [pendingLimit, setPendingLimit] = useState(20);

  const [reviewedAgentFilter, setReviewedAgentFilter] = useState('');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [reviewedFromFilter, setReviewedFromFilter] = useState('');
  const [reviewedToFilter, setReviewedToFilter] = useState('');
  const [reviewedPage, setReviewedPage] = useState(1);
  const [reviewedLimit, setReviewedLimit] = useState(20);

  const [openPageDrop, setOpenPageDrop] = useState<'tab1' | 'tab2' | 'tab3' | null>(null);

  useEffect(() => {
    const handleOutside = () => setOpenPageDrop(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, []);

  // Fetch Evaluated Calls
  const fetchEvaluatedCalls = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const p = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (callIdSearch.trim()) p.set('callId', callIdSearch.trim());
      if (phoneSearch.trim()) p.set('phone', phoneSearch.trim());
      if (agentFilter) p.set('agent', agentFilter);
      if (dateFrom) p.set('dateFrom', dateFrom);
      if (dateTo) p.set('dateTo', dateTo);
      if (iqsMin) p.set('minScore', iqsMin);
      if (iqsMax) p.set('maxScore', iqsMax);
      if (disputeFilter) p.set('disputeStatus', disputeFilter);

      const res = await fetch(`/api/call-quality/scores?${p}`);
      if (!res.ok) throw new Error('Fetch failed');
      const data = await res.json();
      const rows: CallScoreEntry[] = Array.isArray(data.entries) ? data.entries : [];
      setEntries(rows);
      setTotalEntries(data.total ?? rows.length);

      if (Array.isArray(data.agents) && data.agents.length > 0) {
        setAgentsList(data.agents);
      } else {
        const agentNamesSet = new Set<string>();
        rows.forEach(r => { if (r.agentName) agentNamesSet.add(r.agentName); });
        setAgentsList(prev => [...new Set([...prev, ...Array.from(agentNamesSet)])]);
      }
    } catch {
      setEntries([]);
      setTotalEntries(0);
    } finally {
      setLoadingEntries(false);
    }
  }, [callIdSearch, phoneSearch, agentFilter, dateFrom, dateTo, iqsMin, iqsMax, disputeFilter, page, limit]);

  useEffect(() => {
    fetchEvaluatedCalls();
  }, [fetchEvaluatedCalls]);

  // Fetch Disputes
  const fetchDisputes = useCallback(async () => {
    setLoadingPending(true);
    setLoadingReviewed(true);
    try {
      const [pRes, rRes] = await Promise.all([
        fetch('/api/cx/tl/disputes?status=pending&type=calls'),
        fetch('/api/cx/tl/disputes?status=resolved&type=calls'),
      ]);
      const [pData, rData] = await Promise.all([pRes.json(), rRes.json()]);

      setOwnerTl(pData.disputesOwner === 'tl');
      const pAll: TLDisputeRow[] = Array.isArray(pData.disputes) ? pData.disputes : [];
      const rAll: TLDisputeRow[] = Array.isArray(rData.disputes) ? rData.disputes : [];

      const isCallDispute = (d: TLDisputeRow) => Boolean(d.callId) && !d.messageId;

      setPendingDisputes(pAll.filter(isCallDispute));
      setReviewedDisputes(rAll.filter(isCallDispute));
      const avail = Array.isArray(pData.availableAgents)
        ? pData.availableAgents
        : Array.isArray(rData.availableAgents)
        ? rData.availableAgents
        : [];
      setMappedDisputeAgents(avail);
    } catch {
      setPendingDisputes([]);
      setReviewedDisputes([]);
    } finally {
      setLoadingPending(false);
      setLoadingReviewed(false);
    }
  }, []);

  useEffect(() => {
    fetchDisputes();
  }, [fetchDisputes]);

  const handleForwardToQA = async (flagId: string) => {
    setActioningId(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId }),
      });
      if (res.ok) {
        await fetchDisputes();
      } else {
        const d = await res.json();
        setActionError(d.error || 'Failed to forward dispute');
      }
    } catch (e: any) {
      setActionError(`Error forwarding dispute: ${e.message}`);
    } finally {
      setActioningId(null);
    }
  };

  const handleResolveAtTLLevel = async (flagId: string) => {
    const note = prompt('Enter a note explaining why this call dispute was resolved at TL level:');
    if (note === null) return;

    setActioningId(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, reviewNote: note || 'Resolved call dispute at TL level' }),
      });
      if (res.ok) {
        await fetchDisputes();
      } else {
        const d = await res.json();
        setActionError(d.error || 'Failed to resolve dispute');
      }
    } catch (e: any) {
      setActionError(`Error resolving dispute: ${e.message}`);
    } finally {
      setActioningId(null);
    }
  };

  // Filter pending disputes
  const filteredPendingDisputes = pendingDisputes.filter(d => {
    if (pendingAgentFilter && d.agentName !== pendingAgentFilter) return false;
    if (pendingSearch.trim() && !String(d.callId || d.chatId || '').toLowerCase().includes(pendingSearch.trim().toLowerCase())) return false;
    if (pendingOutcomeFilter) {
      if (pendingOutcomeFilter === 'forwarded_to_tl') {
        if (d.status !== 'pending' && d.status !== 'ir_pending_tl') return false;
      } else if (pendingOutcomeFilter === 'raised_ir') {
        if (d.raisedByRole !== 'ir' && d.raisedBy !== 'IR') return false;
      } else if (pendingOutcomeFilter === 'raised_tl') {
        if (d.raisedByRole !== 'tl' && d.raisedBy !== 'TL') return false;
      } else if (getDisputeOutcomeKey(d) !== pendingOutcomeFilter) {
        return false;
      }
    }
    if (pendingFromFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate < pendingFromFilter) return false;
    }
    if (pendingToFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate > pendingToFilter) return false;
    }
    return true;
  });

  // Filter reviewed disputes
  const filteredReviewedDisputes = reviewedDisputes.filter(d => {
    if (reviewedAgentFilter && d.agentName !== reviewedAgentFilter) return false;
    if (reviewedOutcomeFilter) {
      if (reviewedOutcomeFilter === 'reviewed_tl') {
        if (d.status !== 'tl_resolved' && !(d.status === 'reviewed' && (d.reviewNote?.toLowerCase().includes('tl') || d.reviewedBy?.toLowerCase().includes('tl')))) return false;
      } else if (reviewedOutcomeFilter === 'reviewed') {
        if (d.status !== 'reviewed' && d.status !== 'tl_resolved') return false;
      } else if (getDisputeOutcomeKey(d) !== reviewedOutcomeFilter) {
        return false;
      }
    }
    if (reviewedFromFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate < reviewedFromFilter) return false;
    }
    if (reviewedToFilter) {
      const dDate = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
      if (dDate > reviewedToFilter) return false;
    }
    return true;
  });

  const pagedPending = filteredPendingDisputes.slice((pendingPage - 1) * pendingLimit, pendingPage * pendingLimit);
  const totalPendingPages = Math.max(1, Math.ceil(filteredPendingDisputes.length / pendingLimit));

  const pagedReviewed = filteredReviewedDisputes.slice((reviewedPage - 1) * reviewedLimit, reviewedPage * reviewedLimit);
  const totalReviewedPages = Math.max(1, Math.ceil(filteredReviewedDisputes.length / reviewedLimit));

  const totalEvaluatedPages = Math.max(1, Math.ceil(totalEntries / limit));

  const tabStyle = (active: boolean): CSSProperties => ({
    height: 40, padding: '0 14px', border: 'none', borderRadius: 0, marginBottom: -1,
    background: 'transparent',
    color: active ? 'var(--qa-text)' : 'var(--qa-text-2)',
    borderBottom: `2px solid ${active ? 'var(--qa-text)' : 'transparent'}`, whiteSpace: 'nowrap', flexShrink: 0,
    fontSize: 13, fontWeight: active ? 600 : 500,
    cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
  });

  const chipInputStyle: CSSProperties = {
    height: 32,
    padding: '0 10px',
    border: '1px solid var(--qa-border, var(--qa-border))',
    borderRadius: 8,
    fontSize: 13,
    fontFamily: SANS,
    background: 'var(--qa-card, #FFFFFF)',
    color: 'var(--qa-text, #111111)',
    outline: 'none',
  };

  const [sort, toggleSort] = useSort();
  const sorted1 = sortRows(entries, sort, { agent: c => c.agentName, mobile: c => c.mobileNumber, date: c => c.calledAt ?? c.date, disp: c => c.disposition, iqs: c => c.iqs });
  const sorted2 = sortRows(pagedPending, sort, { agent: d => d.agentName, mobile: d => d.mobileNumber, raised: d => d.raisedAt, iqs: d => d.callIqsScore, disp: d => d.disposition, status: d => d.status });
  const sorted3 = sortRows(pagedReviewed, sort, { agent: d => d.agentName, mobile: d => d.mobileNumber, disp: d => d.disposition, iqs: d => d.callIqsScore, status: d => d.status, raised: d => d.raisedAt });

  return (
    <div style={{ fontFamily: SANS }}>
      {/* Header */}
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, color: 'var(--qa-text, #111111)', margin: '0 0 6px 0' }}>
            Quality Calls
          </h1>
        </div>
      )}

      {actionError && (
        <div style={{ padding: '10px 16px', marginBottom: 16, fontSize: 13, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8 }}>
          {actionError}
        </div>
      )}

      {/* Tabs Bar */}
      {mode !== 'evaluated-only' && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 20, borderBottom: '1px solid var(--qa-border)', flex: 1, minWidth: 0, overflowX: 'auto', }}>
          {mode === 'all' && (
            <button style={tabStyle(activeTab === 'evaluated')} onClick={() => setActiveTab('evaluated')}>
              Evaluated Calls
              <CountBadge count={totalEntries} active={activeTab === 'evaluated'} />
            </button>
          )}
          <button style={tabStyle(activeTab === 'disputes')} onClick={() => setActiveTab('disputes')}>
            Disputes Raised
            <CountBadge count={filteredPendingDisputes.length} active={activeTab === 'disputes'} />
          </button>
          <button style={tabStyle(activeTab === 'reviewed')} onClick={() => setActiveTab('reviewed')}>
            Reviewed Disputes
            <CountBadge count={filteredReviewedDisputes.length} active={activeTab === 'reviewed'} />
          </button>
        </div>
      )}

      {/* ── TAB 1: EVALUATED CALLS ────────────────────────────────────────────── */}
      {(mode === 'all' || mode === 'evaluated-only') && activeTab === 'evaluated' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters Bar */}
          <div className="qfilters">
            <input
              type="text"
              placeholder="Search by Call ID…"
              value={callIdSearch}
              onChange={e => { setCallIdSearch(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 145 }}
            />
            <input
              type="text"
              placeholder="Search by Phone…"
              value={phoneSearch}
              onChange={e => { setPhoneSearch(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 170 }}
            />
            <UISelect
              value={agentFilter}
              onChange={e => { setAgentFilter(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, minWidth: 160 }}
            >
              <option value="">All Team Agents</option>
              {agentsList.map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </UISelect>


            <span className="qf-group">
<span className="qf-label">IQS</span>
<input
              type="number"
              placeholder="min"
              value={iqsMin}
              onChange={e => { setIqsMin(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 80 }}
            />
<input
              type="number"
              placeholder="max"
              value={iqsMax}
              onChange={e => { setIqsMax(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 80 }}
            />
</span>

            <DateRangeChip from={dateFrom} to={dateTo} onChange={(f, t) => { setDateFrom(f); setDateTo(t); setPage(0); }} />
            <UISelect
              value={disputeFilter}
              onChange={e => { setDisputeFilter(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, minWidth: 150 }}
            >
              <option value="">All Calls</option>
              <option value="forwarded_to_tl">Pending TL review</option>
              <option value="reviewed">Reviewed Disputes</option>
              <option value="none">No Dispute</option>
            </UISelect>
            <button type="button" className="qf-chip" disabled={!(callIdSearch || phoneSearch || agentFilter || dateFrom || dateTo || iqsMin || iqsMax || disputeFilter)}
                onClick={() => {
                  setCallIdSearch('');
                  setPhoneSearch('');
                  setAgentFilter('');
                  setDateFrom('');
                  setDateTo('');
                  setIqsMin('');
                  setIqsMax('');
                  setDisputeFilter('');
                  setPage(0);
                }}
              >
              Reset Filters
            </button>

            {/* Rows per page */}
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>
                {totalEntries === 0 ? '0 calls' : `Showing ${page * limit + 1}–${Math.min((page + 1) * limit, totalEntries)} of ${totalEntries}`}
              </span>
              <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
                <button
                  onClick={() => setOpenPageDrop(openPageDrop === 'tab1' ? null : 'tab1')}
                  title="Rows per page" style={{ width: 32, height: 32, border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                </button>
                {openPageDrop === 'tab1' && (
                  <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 50, background: '#fff', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.1)', overflow: 'hidden' }}>
                    {[20, 50, 100].map(n => (
                      <div
                        key={n}
                        onClick={() => { setLimit(n); setPage(0); setOpenPageDrop(null); }}
                        style={{ padding: '6px 16px', fontSize: 12, cursor: 'pointer', background: limit === n ? 'var(--qa-fill-light)' : '#fff' }}
                      >
                        {n} rows
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', textAlign: 'left', tableLayout: 'fixed' }}>
              <colgroup>
              <col style={{ width: '10%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '12.4%' }} />
              <col style={{ width: '12.6%' }} />
            </colgroup>
              <thead>
                <tr>
                  <th style={TH_BASE}>Call ID</th>
                  <SortTh k="agent" sort={sort} onSort={toggleSort} style={TH_BASE}>Agent</SortTh>
                  <SortTh k="disp" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                  <SortTh k="mobile" sort={sort} onSort={toggleSort} style={TH_BASE}>Mobile</SortTh>
                  <th style={TH_BASE}>Linked Chat</th>
                  <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                  <SortTh k="date" sort={sort} onSort={toggleSort} style={TH_BASE}>Date</SortTh>
                  <th style={{ ...TH_BASE, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {loadingEntries ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading team evaluated calls…
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No evaluated calls found for your team.
                    </td>
                  </tr>
                ) : (
                  sorted1.map(call => {
                    const isExpanded = expandedCallId === call.callId;
                    return (
                      <Fragment key={call.callId}>
                        <tr
                          onClick={() => setExpandedCallId(isExpanded ? null : call.callId)}
                          style={{
                            background: isExpanded ? 'var(--accent-weak)' : undefined,
                            cursor: 'pointer',
                            transition: 'background 0.15s ease',
                          }}
                        >
                          <td style={TD_MONO}>
                            {call.callId}
                            {call.disputeStatus && (call.disputeStatus === 'pending' || call.disputeStatus === 'ir_pending_tl') && (
                              <span style={{ display: 'block', fontSize: 10, color: '#b45309', fontWeight: 600, marginTop: 2 }}>
                                Pending TL Review
                              </span>
                            )}
                            {call.disputeStatus && (call.disputeStatus === 'reviewed' || call.disputeStatus === 'tl_resolved') && (
                              <span style={{ display: 'block', fontSize: 10, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                                Reviewed
                              </span>
                            )}
                          </td>
                          <td style={{ ...TD_BASE, fontWeight: 500 }}>{call.agentName}</td>
                          <td style={TD_BASE}>{call.disposition || '—'}</td>
                          <td style={TD_MONO}>{call.mobileNumber || <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))' }}>—</span>}</td>
                          <td style={TD_BASE} onClick={e => e.stopPropagation()}>
                            {call.chatId ? (
                              <TicketLinkButton id={call.chatId} />
                            ) : (
                              <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))', fontSize: 13 }}>—</span>
                            )}
                          </td>
                          <td style={TD_NUM}>
                            <IQSBadge score={isJunkDisposition(call.disposition, call.subDisposition) ? null : call.iqs} />
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap' }}>
                            {call.calledAt ? <T.DateTime value={call.calledAt} /> : call.date}
                          </td>
                          <td style={{ ...TD_BASE, textAlign: 'right' }}>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedCallId(isExpanded ? null : call.callId);
                              }}
                              style={{
                                background: 'none', border: 0, padding: 0,
                                fontSize: 12, fontWeight: 500, color: 'var(--qa-text)', cursor: 'pointer', whiteSpace: 'nowrap',
                              }}
                            >
                              {isExpanded ? 'Hide' : 'View Details'}
                            </button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <CallEvalPanel
                            callId={call.callId}
                            chatId={call.chatId}
                            agentName={call.agentName}
                            iqsScore={call.iqs ?? 0}
                            calledAt={call.calledAt}
                            disposition={call.disposition}
                            gates={call.gates}
                            iqsScores={call.rawParameters || { scores: call.scores, evidence: call.reasoning }}
                            mode="view"
                            allowRaiseDispute={false}
                            onDisputeRaised={() => fetchEvaluatedCalls()}
                            onDone={() => fetchEvaluatedCalls()}
                            onClose={() => setExpandedCallId(null)}
                            mobileNumber={call.mobileNumber}
                            durationSeconds={call.durationSeconds}
                            colSpan={8}
                          />
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Pagination footer */}
            {totalEvaluatedPages > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--qa-border)' }}>
                <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>Page {page + 1} of {totalEvaluatedPages}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => setPage(p => Math.max(0, p - 1))}
                    disabled={page === 0}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: page === 0 ? 'not-allowed' : 'pointer', opacity: page === 0 ? 0.5 : 1 }}
                  >
                    ← Prev
                  </button>
                  <button
                    onClick={() => setPage(p => Math.min(totalEvaluatedPages - 1, p + 1))}
                    disabled={page >= totalEvaluatedPages - 1}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: page >= totalEvaluatedPages - 1 ? 'not-allowed' : 'pointer', opacity: page >= totalEvaluatedPages - 1 ? 0.5 : 1 }}
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 2: DISPUTES RAISED (PENDING TL ACTION) ───────────────────────── */}
      {(mode === 'all' || mode === 'disputes-only') && activeTab === 'disputes' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters Bar */}
          <div className="qfilters">
            <input
              type="text" value={pendingSearch} placeholder="Search by Call ID…"
              onChange={e => { setPendingSearch(e.target.value); setPendingPage(1); }}
              style={{ ...chipInputStyle, width: 170 }}
            />
            <UISelect
              value={pendingAgentFilter}
              onChange={e => { setPendingAgentFilter(e.target.value); setPendingPage(1); }}
              style={{ ...chipInputStyle, minWidth: 140 }}
            >
              <option value="">All Agents</option>
              {Array.from(new Set([...mappedDisputeAgents, ...pendingDisputes.map(d => d.agentName)].filter(Boolean))).sort().map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </UISelect>

            <UISelect
              value={pendingOutcomeFilter}
              onChange={e => { setPendingOutcomeFilter(e.target.value); setPendingPage(1); }}
              style={{ ...chipInputStyle, minWidth: 180 }}
            >
              <option value="">All Dispute Statuses</option>
              <option value="forwarded_to_tl">Pending TL review</option>
              <option value="raised_ir">Dispute raised by IR</option>
              <option value="raised_tl">Dispute raised by TL</option>
            </UISelect>


            <DateRangeChip from={pendingFromFilter} to={pendingToFilter} onChange={(f, t) => { setPendingFromFilter(f); setPendingToFilter(t); }} />
            <button type="button" className="qf-chip" disabled={!(pendingSearch || pendingAgentFilter || pendingOutcomeFilter || pendingFromFilter || pendingToFilter)}
                onClick={() => {
                  setPendingSearch('');
                  setPendingAgentFilter('');
                  setPendingOutcomeFilter('');
                  setPendingFromFilter('');
                  setPendingToFilter('');
                  setPendingPage(1);
                }}
              >
              Reset Filters
            </button>

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>
                {filteredPendingDisputes.length === 0 ? '0 disputes' : `Showing ${(pendingPage - 1) * pendingLimit + 1}–${Math.min(pendingPage * pendingLimit, filteredPendingDisputes.length)} of ${filteredPendingDisputes.length}`}
              </span>
              <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
                <button
                  onClick={() => setOpenPageDrop(openPageDrop === 'tab2' ? null : 'tab2')}
                  title="Rows per page" style={{ width: 32, height: 32, border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                </button>
                {openPageDrop === 'tab2' && (
                  <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 50, background: '#fff', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.1)', overflow: 'hidden' }}>
                    {[20, 50, 100].map(n => (
                      <div
                        key={n}
                        onClick={() => { setPendingLimit(n); setPendingPage(1); setOpenPageDrop(null); }}
                        style={{ padding: '6px 16px', fontSize: 12, cursor: 'pointer', background: pendingLimit === n ? 'var(--qa-fill-light)' : '#fff' }}
                      >
                        {n} rows
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={TH_BASE}>Call ID</th>
                  <SortTh k="agent" sort={sort} onSort={toggleSort} style={TH_BASE}>Agent</SortTh>
                  <SortTh k="disp" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                  <SortTh k="mobile" sort={sort} onSort={toggleSort} style={TH_BASE}>Mobile</SortTh>
                  <th style={TH_BASE}>Linked Chat</th>
                  <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                  <SortTh k="raised" sort={sort} onSort={toggleSort} style={TH_BASE}>Raised</SortTh>
                  <SortTh k="status" sort={sort} onSort={toggleSort} style={TH_BASE}>Status</SortTh>
                  <th style={{ ...TH_BASE, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {loadingPending ? (
                  <tr>
                    <td colSpan={9} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading raised call disputes…
                    </td>
                  </tr>
                ) : filteredPendingDisputes.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No pending call disputes raised for your team.
                    </td>
                  </tr>
                ) : (
                  sorted2.map(dispute => {
                    const isOpen = expandedDisputeId === dispute.flagId;
                    const callKey = dispute.callId || dispute.chatId;

                    return (
                      <Fragment key={dispute.flagId}>
                        <tr
                          onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                          style={{ cursor: 'pointer', background: isOpen ? 'var(--accent-weak)' : undefined }}
                        >
                          <td style={TD_MONO}>
                            {/^\d+$/.test(String(callKey).trim()) ? (
                              <TicketLinkButton id={String(callKey).trim()} label={callKey} />
                            ) : (
                              callKey
                            )}
                          </td>
                          <td style={{ ...TD_BASE, fontWeight: 500 }}>{dispute.agentName}</td>
                          <td style={TD_BASE}>{dispute.disposition || '—'}</td>
                          <td style={TD_MONO}>{dispute.mobileNumber || <span style={{ color: 'var(--qa-text-3)' }}>—</span>}</td>
                          <td style={TD_BASE} onClick={e => e.stopPropagation()}>
                            {dispute.chatId ? (
                              <TicketLinkButton id={dispute.chatId} />
                            ) : (
                              <span style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>—</span>
                            )}
                          </td>
                          <td style={TD_NUM}>
                            <IQSBadge score={dispute.callIqsScore ?? dispute.iqsScore} />
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap', color: 'var(--qa-text-2)' }}><T.DateTime value={dispute.raisedAt} /></td>
                          <td style={{ ...TD_BASE, fontSize: 13 }}>
                            <DisputeStatusPill
                              status={dispute.status}
                              raisedByRole={dispute.raisedByRole || (dispute as any).raisedBy}
                              reviewNote={dispute.reviewNote}
                              parameters={dispute.parameters}
                            />
                          </td>
                          <td style={{ ...TD_BASE, textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                            {ownerTl && dispute.raisedByRole !== 'tl' ? (
                              <button
                                onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                                style={{ padding: 0, fontSize: 12, fontWeight: 500, background: 'none', color: 'var(--qa-text-2)', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                              >
                                {isOpen ? 'Hide ▲' : 'Review ▼'}
                              </button>
                            ) : (
                            <div style={{ display: 'inline-flex', gap: 6 }}>
                              <button
                                onClick={() => handleForwardToQA(dispute.flagId)}
                                disabled={actioningId === dispute.flagId}
                                style={{
                                  padding: '4px 10px',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  background: '#0284c7',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: 6,
                                  cursor: actioningId === dispute.flagId ? 'not-allowed' : 'pointer',
                                }}
                              >
                                {actioningId === dispute.flagId ? '…' : 'Forward to QA'}
                              </button>
                              <button
                                onClick={() => handleResolveAtTLLevel(dispute.flagId)}
                                disabled={actioningId === dispute.flagId}
                                style={{
                                  padding: '4px 10px',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  background: '#166534',
                                  color: '#fff',
                                  border: 'none',
                                  borderRadius: 6,
                                  cursor: actioningId === dispute.flagId ? 'not-allowed' : 'pointer',
                                }}
                              >
                                Resolve
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>

                        {isOpen && (
                          <CallEvalPanel
                            callId={callKey}
                            chatId={dispute.chatId}
                            agentName={dispute.agentName}
                            iqsScore={dispute.callIqsScore ?? dispute.iqsScore ?? 0}
                            calledAt={dispute.closedAt || dispute.raisedAt}
                            disposition={dispute.disposition}
                            gates={dispute.gates || dispute.parameters?.gates}
                            iqsScores={dispute.parameters || {}}
                            mode={ownerTl && dispute.raisedByRole !== 'tl' ? 'resolve' : 'view'}
                            dispute={dispute}
                            onDone={() => fetchDisputes()}
                            onClose={() => setExpandedDisputeId(null)}
                            mobileNumber={dispute.mobileNumber}
                            colSpan={9}
                          />
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Pagination footer */}
            {totalPendingPages > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--qa-border)' }}>
                <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>Page {pendingPage} of {totalPendingPages}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => setPendingPage(p => Math.max(1, p - 1))}
                    disabled={pendingPage === 1}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: pendingPage === 1 ? 'not-allowed' : 'pointer', opacity: pendingPage === 1 ? 0.5 : 1 }}
                  >
                    ← Prev
                  </button>
                  <button
                    onClick={() => setPendingPage(p => Math.min(totalPendingPages, p + 1))}
                    disabled={pendingPage >= totalPendingPages}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: pendingPage >= totalPendingPages ? 'not-allowed' : 'pointer', opacity: pendingPage >= totalPendingPages ? 0.5 : 1 }}
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 3: REVIEWED DISPUTES ────────────────────────────────────────── */}
      {(mode === 'all' || mode === 'disputes-only') && activeTab === 'reviewed' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters Bar */}
          <div className="qfilters">
            <UISelect
              value={reviewedAgentFilter}
              onChange={e => { setReviewedAgentFilter(e.target.value); setReviewedPage(1); }}
              style={{ ...chipInputStyle, minWidth: 140 }}
            >
              <option value="">All Agents</option>
              {Array.from(new Set([...mappedDisputeAgents, ...reviewedDisputes.map(d => d.agentName)].filter(Boolean))).sort().map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </UISelect>

            <UISelect
              value={reviewedOutcomeFilter}
              onChange={e => { setReviewedOutcomeFilter(e.target.value); setReviewedPage(1); }}
              style={{ ...chipInputStyle, minWidth: 150 }}
            >
              <option value="">All Outcomes</option>
              <option value="reviewed_tl">Reviewed by TL</option>
              <option value="resolved_qa">Resolved by QA</option>
              <option value="updated">Updated by QA</option>
              <option value="forwarded">Forwarded to QA</option>
              <option value="cancelled">Cancelled</option>
            </UISelect>


            <DateRangeChip from={reviewedFromFilter} to={reviewedToFilter} onChange={(f, t) => { setReviewedFromFilter(f); setReviewedToFilter(t); }} />
            <button type="button" className="qf-chip" disabled={!(reviewedAgentFilter || reviewedOutcomeFilter || reviewedFromFilter || reviewedToFilter)}
                onClick={() => {
                  setReviewedAgentFilter('');
                  setReviewedOutcomeFilter('');
                  setReviewedFromFilter('');
                  setReviewedToFilter('');
                  setReviewedPage(1);
                }}
              >
              Reset Filters
            </button>

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>
                {filteredReviewedDisputes.length === 0 ? '0 disputes' : `Showing ${(reviewedPage - 1) * reviewedLimit + 1}–${Math.min(reviewedPage * reviewedLimit, filteredReviewedDisputes.length)} of ${filteredReviewedDisputes.length}`}
              </span>
              <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
                <button
                  onClick={() => setOpenPageDrop(openPageDrop === 'tab3' ? null : 'tab3')}
                  title="Rows per page" style={{ width: 32, height: 32, border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                </button>
                {openPageDrop === 'tab3' && (
                  <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 50, background: '#fff', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.1)', overflow: 'hidden' }}>
                    {[20, 50, 100].map(n => (
                      <div
                        key={n}
                        onClick={() => { setReviewedLimit(n); setReviewedPage(1); setOpenPageDrop(null); }}
                        style={{ padding: '6px 16px', fontSize: 12, cursor: 'pointer', background: reviewedLimit === n ? 'var(--qa-fill-light)' : '#fff' }}
                      >
                        {n} rows
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={TH_BASE}>Call ID</th>
                  <SortTh k="agent" sort={sort} onSort={toggleSort} style={TH_BASE}>Agent</SortTh>
                  <SortTh k="disp" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                  <SortTh k="mobile" sort={sort} onSort={toggleSort} style={TH_BASE}>Mobile</SortTh>
                  <th style={TH_BASE}>Linked Chat</th>
                  <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                  <SortTh k="raised" sort={sort} onSort={toggleSort} style={TH_BASE}>Raised</SortTh>
                  <SortTh k="status" sort={sort} onSort={toggleSort} style={TH_BASE}>Outcome</SortTh>
                </tr>
              </thead>
              <tbody>
                {loadingReviewed ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading reviewed call disputes…
                    </td>
                  </tr>
                ) : filteredReviewedDisputes.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No reviewed call disputes found for your team.
                    </td>
                  </tr>
                ) : (
                  sorted3.map(dispute => {
                    const isOpen = expandedDisputeId === dispute.flagId;
                    const callKey = dispute.callId || dispute.chatId;

                    return (
                      <Fragment key={dispute.flagId}>
                        <tr
                          onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                          style={{ cursor: 'pointer', background: isOpen ? 'var(--accent-weak)' : undefined }}
                        >
                          <td style={TD_MONO}>
                            {/^\d+$/.test(String(callKey).trim()) ? (
                              <TicketLinkButton id={String(callKey).trim()} label={callKey} />
                            ) : (
                              callKey
                            )}
                          </td>
                          <td style={{ ...TD_BASE, fontWeight: 500 }}>{dispute.agentName}</td>
                          <td style={TD_BASE}>{dispute.disposition || '—'}</td>
                          <td style={TD_MONO}>{dispute.mobileNumber || <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))' }}>—</span>}</td>
                          <td style={TD_BASE} onClick={e => e.stopPropagation()}>
                            {dispute.chatId ? (
                              <TicketLinkButton id={dispute.chatId} />
                            ) : (
                              <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))', fontSize: 13 }}>—</span>
                            )}
                          </td>
                          <td style={TD_NUM}>
                            <IQSBadge score={dispute.callIqsScore ?? dispute.iqsScore} />
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap' }}><T.DateTime value={dispute.raisedAt} /></td>
                          <td style={TD_BASE}>
                            <DisputeStatusPill
                              status={dispute.status}
                              raisedByRole={dispute.raisedByRole || (dispute as any).raisedBy}
                              reviewNote={dispute.reviewNote}
                              parameters={dispute.parameters}
                            />
                          </td>
                        </tr>

                        {isOpen && (
                          <CallEvalPanel
                            callId={callKey}
                            chatId={dispute.chatId}
                            agentName={dispute.agentName}
                            iqsScore={dispute.callIqsScore ?? dispute.iqsScore ?? 0}
                            calledAt={dispute.closedAt || dispute.raisedAt}
                            disposition={dispute.disposition}
                            gates={dispute.gates || dispute.parameters?.gates}
                            iqsScores={dispute.parameters || {}}
                            mode="view"
                            dispute={dispute}
                            onDone={() => fetchDisputes()}
                            onClose={() => setExpandedDisputeId(null)}
                            mobileNumber={dispute.mobileNumber}
                            colSpan={8}
                          />
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Pagination footer */}
            {totalReviewedPages > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderTop: '1px solid var(--qa-border)' }}>
                <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>Page {reviewedPage} of {totalReviewedPages}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => setReviewedPage(p => Math.max(1, p - 1))}
                    disabled={reviewedPage === 1}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: reviewedPage === 1 ? 'not-allowed' : 'pointer', opacity: reviewedPage === 1 ? 0.5 : 1 }}
                  >
                    ← Prev
                  </button>
                  <button
                    onClick={() => setReviewedPage(p => Math.min(totalReviewedPages, p + 1))}
                    disabled={reviewedPage >= totalReviewedPages}
                    style={{ height: 30, padding: '0 12px', border: '1px solid var(--qa-border)', borderRadius: 6, background: '#fff', fontSize: 12, cursor: reviewedPage >= totalReviewedPages ? 'not-allowed' : 'pointer', opacity: reviewedPage >= totalReviewedPages ? 0.5 : 1 }}
                  >
                    Next →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
