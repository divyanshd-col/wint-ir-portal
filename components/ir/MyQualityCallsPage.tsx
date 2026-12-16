'use client';

import React, { useState, useEffect, useCallback, Fragment } from 'react';
import type { CSSProperties } from 'react';
import CallEvalPanel from '../quality/CallEvalPanel';
import { DisputeThread } from '../quality/DisputeThread';
import { IrDisputeActionCell, type IrDisputeActionState } from './IrDisputeActionCell';
import { IrDisputeComposeBox, IrDisputeHeaderBlock } from './IrDisputeBlocks';
import { DisputeStatusPill, getDisputeOutcomeKey, isDisputeRejected } from '@/components/tl/QualityChatsPage';
import { DateRangeChip } from '@/components/quality/FilterControls';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import UISelect from '@/components/quality/UISelect';
import { useSort, sortRows, SortTh } from '@/components/quality/sort';
import * as T from '@/components/quality/tableStyles';
import { isJunkDisposition } from '@/lib/quality';

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

const TH_BASE: CSSProperties = T.th;

const TD_BASE: CSSProperties = T.td;

const TD_MONO: CSSProperties = T.tdMono;

const TD_NUM: CSSProperties = T.tdNum;

function IQSBadge({ score }: { score: number | null }) {
  if (score == null) return <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))', fontSize: 13, fontWeight: 500 }}>NIL</span>;
  const bg = score >= 85 ? '#f0fdf4' : score >= 70 ? '#fefce8' : '#fef2f2';
  const color = score >= 85 ? '#166534' : score >= 70 ? '#854d0e' : '#991b1b';
  const border = score >= 85 ? '#bbf7d0' : score >= 70 ? '#fef08a' : '#fecaca';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 36,
        height: 24,
        borderRadius: 6,
        fontSize: 13,
        fontWeight: 600,
        fontFamily: MONO,
        background: bg,
        color: color,
        border: `1px solid ${border}`,
      }}
    >
      {score}
    </span>
  );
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
}

interface DisputeRow {
  flagId: string;
  chatId: string;
  callId?: string;
  agentName?: string;
  iqsScore: number | null;
  originalScore?: number | null;
  botIqsScore?: number | null;
  callIqsScore?: number | null;
  csatScore?: number | null;
  disposition?: string;
  subDisposition?: string;
  closedAt: string;
  status: string;
  raisedByRole?: 'ir' | 'tl' | string;
  challengedParams: { param: string; note: string }[];
  agentNote: string;
  reviewNote: string;
  reviewedBy: string;
  reviewedAt: string;
  parameters: Record<string, any> | null;
  gates?: any;
  flaggedAt: string;
  mobileNumber?: string | null;
}

interface Props {
  agentName: string;
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
}

export default function MyQualityCallsPage({ agentName, initialTab = 'evaluated', mode = 'all' }: Props) {
  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [activeTab, setActiveTab] = useState<'evaluated' | 'disputes' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : (mode === 'disputes-only' && initialTab === 'evaluated')
        ? 'disputes'
        : initialTab
  );

  // Evaluated Calls State
  const [entries, setEntries] = useState<CallScoreEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);

  // Filters state
  const [callIdSearch, setCallIdSearch] = useState('');
  const [disposition, setDisposition] = useState('');
  const [subDisposition, setSubDisposition] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [qualityParam, setQualityParam] = useState('');

  // Pagination
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(20);
  const [totalEntries, setTotalEntries] = useState(0);

  // Disputes state
  const [pendingDisputes, setPendingDisputes] = useState<DisputeRow[]>([]);
  const [reviewedDisputes, setReviewedDisputes] = useState<DisputeRow[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingReviewed, setLoadingReviewed] = useState(true);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Filter state for Disputes
  const [pendingSearch, setPendingSearch] = useState('');
  const [pendingOutcomeFilter, setPendingOutcomeFilter] = useState('');
  const [pendingFromFilter, setPendingFromFilter] = useState('');
  const [pendingToFilter, setPendingToFilter] = useState('');
  const [pendingPage, setPendingPage] = useState(1);
  const [pendingLimit, setPendingLimit] = useState(20);

  const [reviewedSearch, setReviewedSearch] = useState('');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [reviewedFromFilter, setReviewedFromFilter] = useState('');
  const [reviewedToFilter, setReviewedToFilter] = useState('');
  const [reviewedPage, setReviewedPage] = useState(1);
  const [reviewedLimit, setReviewedLimit] = useState(20);

  const [openPageDrop, setOpenPageDrop] = useState<'tab1' | 'tab2' | 'tab3' | null>(null);

  // Raise Dispute Form state for expanded evaluated call
  const [raisingForCallId, setRaisingForCallId] = useState<string | null>(null);
  const [selectedParams, setSelectedParams] = useState<Record<string, boolean>>({});
  const [paramNotes, setParamNotes] = useState<Record<string, string>>({});
  const [agentDisputeNote, setAgentDisputeNote] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  useEffect(() => {
    const handleOutside = () => setOpenPageDrop(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, []);

  // Fetch Evaluated Calls
  const fetchEvaluatedCalls = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const p = new URLSearchParams({
        agent: agentName,
        page: String(page),
        limit: String(limit),
      });
      if (callIdSearch) p.set('callId', callIdSearch);
      if (disposition) p.set('tag', disposition);
      if (subDisposition) p.set('subTag', subDisposition);
      if (dateFrom) p.set('dateFrom', dateFrom);
      if (dateTo) p.set('dateTo', dateTo);
      if (iqsMin) p.set('minScore', iqsMin);
      if (iqsMax) p.set('maxScore', iqsMax);

      const res = await fetch(`/api/call-quality/scores?${p}`);
      if (!res.ok) throw new Error('Fetch failed');
      const data = await res.json();
      let rows: CallScoreEntry[] = Array.isArray(data.entries) ? data.entries : [];
      // Ensure only calls (with callId) are shown
      rows = rows.filter(r => Boolean(r.callId));
      if (qualityParam) {
        rows = rows.filter(r => r.scores?.[qualityParam] === 'No' || r.scores?.[qualityParam] === '0');
      }
      setEntries(rows);
      setTotalEntries(data.total ?? rows.length);
    } catch {
      setEntries([]);
      setTotalEntries(0);
    } finally {
      setLoadingEntries(false);
    }
  }, [agentName, page, limit, callIdSearch, disposition, subDisposition, dateFrom, dateTo, iqsMin, iqsMax, qualityParam]);

  useEffect(() => {
    fetchEvaluatedCalls();
  }, [fetchEvaluatedCalls]);

  // Fetch Disputes
  const fetchDisputes = useCallback(async () => {
    setLoadingPending(true);
    setLoadingReviewed(true);
    try {
      const [pRes, rRes] = await Promise.all([
        fetch('/api/ir/disputes?status=pending&type=calls'),
        fetch('/api/ir/disputes?status=resolved&type=calls'),
      ]);
      const [pData, rData] = await Promise.all([pRes.json(), rRes.json()]);

      const pAll: DisputeRow[] = Array.isArray(pData.disputes) ? pData.disputes : [];
      const rAll: DisputeRow[] = Array.isArray(rData.disputes) ? rData.disputes : [];

      const isCallDispute = (d: DisputeRow) => Boolean(d.callId) && !(d as any).messageId;

      setPendingDisputes(pAll.filter(isCallDispute));
      setReviewedDisputes(rAll.filter(isCallDispute));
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

  const cancelDispute = async (flagId: string) => {
    setCancellingId(flagId);
    try {
      await fetch('/api/quality/flag', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: flagId, status: 'cancelled', action: 'cancel' }),
      });
      await fetchDisputes();
    } finally {
      setCancellingId(null);
    }
  };

  const handleRaiseDisputeSubmit = async (callId: string, chatId?: string | null) => {
    const challenged = Object.entries(selectedParams)
      .filter(([, checked]) => checked)
      .map(([paramKey]) => ({
        param: paramKey,
        note: paramNotes[paramKey] || '',
      }));

    if (challenged.length === 0) {
      alert('Please select at least one parameter to challenge.');
      return;
    }

    setSubmittingDispute(true);
    try {
      const res = await fetch('/api/quality/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callId,
          chatId: chatId || callId,
          agentNote: agentDisputeNote,
          challengedParams: challenged,
        }),
      });

      if (res.ok) {
        alert('Dispute raised successfully!');
        setRaisingForCallId(null);
        setSelectedParams({});
        setParamNotes({});
        setAgentDisputeNote('');
        await fetchDisputes();
      } else {
        const d = await res.json();
        alert(d.error || 'Failed to raise dispute');
      }
    } catch (e: any) {
      alert(`Error raising dispute: ${e.message}`);
    } finally {
      setSubmittingDispute(false);
    }
  };

  // Map of active/disputed flagIds strictly by callId
  const pendingCallIdMap = new Map<string, DisputeRow>();
  pendingDisputes.forEach(d => {
    if (d.callId) pendingCallIdMap.set(d.callId, d);
  });

  const reviewedCallIdMap = new Map<string, DisputeRow>();
  reviewedDisputes.forEach(d => {
    if (d.callId) reviewedCallIdMap.set(d.callId, d);
  });

  // Filter pending disputes
  const filteredPendingDisputes = pendingDisputes.filter(row => {
    if (pendingSearch.trim()) {
      const q = pendingSearch.trim().toLowerCase();
      const idStr = (row.callId || row.chatId || '').toLowerCase();
      if (!idStr.includes(q)) return false;
    }
    if (pendingOutcomeFilter === 'pending_tl') {
      if (row.status !== 'pending' && row.status !== 'ir_pending_tl' && row.status !== 'tl_forwarded') return false;
    }
    if (pendingFromFilter) {
      const dDate = row.flaggedAt ? row.flaggedAt.substring(0, 10) : '';
      if (dDate < pendingFromFilter) return false;
    }
    if (pendingToFilter) {
      const dDate = row.flaggedAt ? row.flaggedAt.substring(0, 10) : '';
      if (dDate > pendingToFilter) return false;
    }
    return true;
  });

  // Filter reviewed disputes
  const filteredReviewedDisputes = reviewedDisputes.filter(row => {
    if (reviewedSearch.trim()) {
      const q = reviewedSearch.trim().toLowerCase();
      const idStr = (row.callId || row.chatId || '').toLowerCase();
      if (!idStr.includes(q)) return false;
    }
    if (reviewedOutcomeFilter) {
      const rejected = isDisputeRejected(row.status, row.reviewNote, row.parameters);
      const hasChanges = (Array.isArray(row.parameters?.__answerChanges) && row.parameters.__answerChanges.length > 0) || (row.reviewNote || '').toLowerCase().includes('score updated') || (row.reviewNote || '').toLowerCase().includes('score changed');
      if (reviewedOutcomeFilter === 'rejected' && !rejected) return false;
      if (reviewedOutcomeFilter === 'score_updated' && (rejected || !hasChanges)) return false;
      if (reviewedOutcomeFilter === 'reviewed' && (rejected || hasChanges || (row.status !== 'reviewed' && row.status !== 'tl_resolved'))) return false;
      if (reviewedOutcomeFilter === 'cancelled' && row.status !== 'cancelled') return false;
    }
    if (reviewedFromFilter) {
      const dDate = row.reviewedAt ? row.reviewedAt.substring(0, 10) : row.flaggedAt ? row.flaggedAt.substring(0, 10) : '';
      if (dDate < reviewedFromFilter) return false;
    }
    if (reviewedToFilter) {
      const dDate = row.reviewedAt ? row.reviewedAt.substring(0, 10) : row.flaggedAt ? row.flaggedAt.substring(0, 10) : '';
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
    fontFamily: SANS, fontSize: 13, fontWeight: active ? 600 : 500,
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
  const sorted1 = sortRows(entries, sort, { mobile: c => c.mobileNumber, date: c => c.calledAt ?? c.date, disp: c => c.disposition, iqs: c => c.iqs });
  const sorted2 = sortRows(pagedPending, sort, { mobile: d => d.mobileNumber, date: d => d.closedAt, disp: d => d.disposition, iqs: d => d.callIqsScore, status: d => d.status });
  const sorted3 = sortRows(pagedReviewed, sort, { mobile: d => d.mobileNumber, date: d => d.closedAt, disp: d => d.disposition, iqs: d => d.callIqsScore, status: d => d.status, rev: d => d.reviewedAt });

  return (
    <div style={{ fontFamily: SANS, WebkitFontSmoothing: 'antialiased' }}>
      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text, #111111)' }}>
          {mode === 'disputes-only' ? 'Call Disputes' : 'My Quality Calls'}
        </h1>
      </div>

      {/* Tabs */}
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
      {activeTab === 'evaluated' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters */}
          <div className="qfilters">
            <input
              type="text"
              placeholder="Search by Call ID…"
              value={callIdSearch}
              onChange={e => { setCallIdSearch(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 140 }}
            />
            <input
              type="text"
              placeholder="Disposition…"
              value={disposition}
              onChange={e => { setDisposition(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, width: 130 }}
            />

            <UISelect
              value={qualityParam}
              onChange={e => { setQualityParam(e.target.value); setPage(0); }}
              style={{ ...chipInputStyle, minWidth: 160 }}
            >
              <option value="">All Parameters</option>
              {Object.entries(CALL_PARAM_NAMES).map(([k, label]) => (
                <option key={k} value={k}>Failed {label}</option>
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
            <button type="button" className="qf-chip" disabled={!(callIdSearch || disposition || dateFrom || dateTo || qualityParam || iqsMin || iqsMax)}
              onClick={() => {
                setCallIdSearch('');
                setDisposition('');
                setDateFrom('');
                setDateTo('');
                setQualityParam('');
                setIqsMin('');
                setIqsMax('');
                setPage(0);
              }}
            >
              Reset Filters
            </button>

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>
                {totalEntries === 0 ? '0 calls' : `Showing ${page * limit + 1}–${Math.min((page + 1) * limit, totalEntries)} of ${totalEntries}`}
              </span>
              <div style={{ position: 'relative' }} onClick={e => e.stopPropagation()}>
                <button
                  onClick={() => setOpenPageDrop(openPageDrop === 'tab1' ? null : 'tab1')}
                  title="Rows per page" style={{ width: 32, height: 32, border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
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
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={TH_BASE}>Call ID</th>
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
                    <td colSpan={7} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading evaluated calls…
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No evaluated calls found.
                    </td>
                  </tr>
                ) : (
                  sorted1.map((call) => {
                    const isExpanded = expandedCallId === call.callId;
                    const pendingDispute = pendingCallIdMap.get(call.callId) || (call.chatId ? pendingCallIdMap.get(call.chatId) : undefined);
                    const reviewedDispute = reviewedCallIdMap.get(call.callId) || (call.chatId ? reviewedCallIdMap.get(call.chatId) : undefined);
                    const isRaising = raisingForCallId === call.callId;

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
                          <td style={TD_MONO}>{call.callId}</td>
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
                          <td style={{ ...TD_BASE, textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                            {(() => {
                              const actionState: IrDisputeActionState = pendingDispute
                                ? 'pending'
                                : reviewedDispute
                                  ? (isDisputeRejected(reviewedDispute.status, reviewedDispute.reviewNote, reviewedDispute.parameters) ? 'rejected' : 'reviewed')
                                  : 'none';
                              return (
                                <IrDisputeActionCell
                                  state={actionState}
                                  onRaiseDispute={() => {
                                    setExpandedCallId(call.callId);
                                    setRaisingForCallId(call.callId);
                                  }}
                                />
                              );
                            })()}
                          </td>
                        </tr>

                        {/* Expanded Call View */}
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
                            hideBorderline
                            onDone={() => fetchEvaluatedCalls()}
                            onClose={() => { setExpandedCallId(null); setRaisingForCallId(null); }}
                            mobileNumber={call.mobileNumber}
                            durationSeconds={call.durationSeconds}
                            colSpan={7}
                            rightPanelSlot={
                              isRaising && !pendingDispute && !reviewedDispute ? (
                                <IrDisputeComposeBox
                                  selectedCount={Object.values(selectedParams).filter(Boolean).length}
                                  note={agentDisputeNote}
                                  onNoteChange={setAgentDisputeNote}
                                  onCancel={() => setRaisingForCallId(null)}
                                  onSubmit={() => handleRaiseDisputeSubmit(call.callId, call.chatId)}
                                  submitting={submittingDispute}
                                  paramOptions={Object.keys(CALL_PARAM_NAMES).map((pKey) => ({
                                    key: pKey,
                                    label: CALL_PARAM_NAMES[pKey],
                                    score: String(call.scores?.[pKey] ?? 'NA'),
                                  }))}
                                  selectedKeys={new Set(Object.entries(selectedParams).filter(([, v]) => v).map(([k]) => k))}
                                  onToggleParam={(pKey) =>
                                    setSelectedParams((prev) => ({
                                      ...prev,
                                      [pKey]: !prev[pKey],
                                    }))
                                  }
                                />
                              ) : undefined
                            }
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

      {/* ── TAB 2: DISPUTES RAISED (PENDING TL REVIEW) ───────────────────────── */}
      {activeTab === 'disputes' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters Bar */}
          <div className="qfilters">
            <input
              type="text"
              value={pendingSearch}
              onChange={e => { setPendingSearch(e.target.value); setPendingPage(1); }}
              placeholder="Search by Call ID…"
              style={{ ...chipInputStyle, width: 175 }}
            />
            <DateRangeChip from={pendingFromFilter} to={pendingToFilter} onChange={(f, t) => { setPendingFromFilter(f); setPendingToFilter(t); setPendingPage(1); }} />
            <button type="button" className="qf-chip" disabled={!(pendingSearch || pendingOutcomeFilter || pendingFromFilter || pendingToFilter)}
              onClick={() => {
                setPendingSearch('');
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
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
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
                  <SortTh k="disp" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                  <SortTh k="mobile" sort={sort} onSort={toggleSort} style={TH_BASE}>Mobile</SortTh>
                  <th style={TH_BASE}>Linked Chat</th>
                  <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                  <SortTh k="date" sort={sort} onSort={toggleSort} style={TH_BASE}>Date</SortTh>
                  <SortTh k="status" sort={sort} onSort={toggleSort} style={TH_BASE}>Status</SortTh>
                  <th style={{ ...TH_BASE, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {loadingPending ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading raised disputes…
                    </td>
                  </tr>
                ) : filteredPendingDisputes.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No pending call disputes found.
                    </td>
                  </tr>
                ) : (
                  sorted2.map((dispute) => {
                    const isOpen = expandedDisputeId === dispute.flagId;
                    const callKey = dispute.callId || dispute.chatId;

                    return (
                      <Fragment key={dispute.flagId}>
                        <tr
                          onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                          style={{
                            background: isOpen ? 'var(--accent-weak)' : undefined,
                            cursor: 'pointer',
                            transition: 'background 0.15s ease',
                          }}
                        >
                          <td style={TD_MONO}>
                            {/^\d+$/.test(String(callKey).trim()) ? (
                              <TicketLinkButton id={String(callKey).trim()} label={callKey} />
                            ) : (
                              callKey
                            )}
                          </td>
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
                            {(() => {
                              const finalIqs = dispute.callIqsScore ?? dispute.iqsScore;
                              if (dispute.originalScore != null && finalIqs != null && dispute.originalScore !== finalIqs) {
                                return (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>
                                      <IQSBadge score={dispute.originalScore} />
                                    </span>
                                    <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>→</span>
                                    <IQSBadge score={finalIqs} />
                                  </div>
                                );
                              }
                              return <IQSBadge score={finalIqs} />;
                            })()}
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap' }}>
                            {dispute.closedAt ? <T.DateTime value={dispute.closedAt} /> : '—'}
                          </td>
                          <td style={TD_BASE}>
                            <DisputeStatusPill
                              status={dispute.status}
                              raisedByRole={dispute.raisedByRole}
                              reviewNote={dispute.reviewNote}
                              parameters={dispute.parameters}
                            />
                          </td>
                          <td style={{ ...TD_BASE, textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                              {(dispute.status === 'pending' || dispute.status === 'ir_pending_tl') && (
                                <button
                                  onClick={() => cancelDispute(dispute.flagId)}
                                  disabled={cancellingId === dispute.flagId}
                                  style={{
                                    height: 28,
                                    padding: '0 10px',
                                    borderRadius: 6,
                                    fontSize: 12,
                                    fontWeight: 500,
                                    background: '#FFFFFF',
                                    border: '1px solid var(--qa-border)',
                                    color: 'var(--qa-text)',
                                    cursor: cancellingId === dispute.flagId ? 'default' : 'pointer',
                                    fontFamily: SANS,
                                    opacity: cancellingId === dispute.flagId ? 0.5 : 1,
                                  }}
                                >
                                  {cancellingId === dispute.flagId ? 'Cancelling…' : 'Cancel'}
                                </button>
                              )}
                              <button
                                onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                                style={{
                                  background: 'none',
                                  border: 0,
                                  fontSize: 12,
                                  color: 'var(--qa-text)',
                                  fontWeight: 500,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontFamily: SANS,
                                }}
                              >
                                {isOpen ? 'Close' : 'View'}
                                <span
                                  style={{
                                    color: 'var(--qa-text-2)',
                                    fontSize: 11,
                                    transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                    transition: 'transform 0.15s',
                                  }}
                                >
                                  ▾
                                </span>
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isOpen && (
                          <CallEvalPanel
                            callId={callKey}
                            chatId={dispute.chatId}
                            agentName={dispute.agentName || agentName}
                            iqsScore={dispute.callIqsScore ?? dispute.iqsScore ?? 0}
                            calledAt={dispute.closedAt}
                            disposition={dispute.disposition}
                            gates={dispute.gates || dispute.parameters?.gates}
                            iqsScores={dispute.parameters || {}}
                            mode="view"
                            hideBorderline
                            dispute={dispute}
                            onDone={() => fetchDisputes()}
                            onClose={() => setExpandedDisputeId(null)}
                            colSpan={8}
                            rightPanelSlot={
                              <IrDisputeHeaderBlock
                                flagId={dispute.flagId}
                                challengedParams={dispute.challengedParams}
                                formatParamName={(k) => CALL_PARAM_NAMES[k] || k}
                                agentNote={dispute.agentNote}
                                reviewNote={dispute.reviewNote}
                                agentName={dispute.agentName || agentName}
                                raisedByRole={dispute.raisedByRole || 'agent'}
                                reviewedBy={dispute.reviewedBy}
                                reviewerRole={dispute.status === 'tl_resolved' ? 'tl' : 'quality'}
                                flaggedAt={dispute.flaggedAt}
                                reviewedAt={dispute.reviewedAt}
                              />
                            }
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
      {activeTab === 'reviewed' && (
        <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
          {/* Filters Bar */}
          <div className="qfilters">
            <input
              type="text"
              value={reviewedSearch}
              onChange={e => { setReviewedSearch(e.target.value); setReviewedPage(1); }}
              placeholder="Search by Call ID…"
              style={{ ...chipInputStyle, width: 175 }}
            />
            <UISelect
              value={reviewedOutcomeFilter}
              onChange={e => { setReviewedOutcomeFilter(e.target.value); setReviewedPage(1); }}
              style={{ ...chipInputStyle, minWidth: 150 }}
            >
              <option value="">All Outcomes</option>
              <option value="score_updated">Score Updated</option>
              <option value="reviewed">Reviewed</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </UISelect>

            <DateRangeChip from={reviewedFromFilter} to={reviewedToFilter} onChange={(f, t) => { setReviewedFromFilter(f); setReviewedToFilter(t); setReviewedPage(1); }} />
            <button type="button" className="qf-chip" disabled={!(reviewedSearch || reviewedOutcomeFilter || reviewedFromFilter || reviewedToFilter)}
              onClick={() => {
                setReviewedSearch('');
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
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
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
                  <SortTh k="disp" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                  <SortTh k="mobile" sort={sort} onSort={toggleSort} style={TH_BASE}>Mobile</SortTh>
                  <th style={TH_BASE}>Linked Chat</th>
                  <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                  <SortTh k="date" sort={sort} onSort={toggleSort} style={TH_BASE}>Date</SortTh>
                  <SortTh k="status" sort={sort} onSort={toggleSort} style={TH_BASE}>Outcome</SortTh>
                  <SortTh k="rev" sort={sort} onSort={toggleSort} style={TH_BASE}>Reviewed</SortTh>
                </tr>
              </thead>
              <tbody>
                {loadingReviewed ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      Loading reviewed disputes…
                    </td>
                  </tr>
                ) : filteredReviewedDisputes.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ ...TD_BASE, textAlign: 'center', color: 'var(--qa-text-2)' }}>
                      No reviewed call disputes found.
                    </td>
                  </tr>
                ) : (
                  sorted3.map((dispute) => {
                    const isOpen = expandedDisputeId === dispute.flagId;
                    const callKey = dispute.callId || dispute.chatId;

                    return (
                      <Fragment key={dispute.flagId}>
                        <tr
                          onClick={() => setExpandedDisputeId(isOpen ? null : dispute.flagId)}
                          style={{
                            background: isOpen ? 'var(--accent-weak)' : undefined,
                            cursor: 'pointer',
                            transition: 'background 0.15s ease',
                          }}
                        >
                          <td style={TD_MONO}>
                            {/^\d+$/.test(String(callKey).trim()) ? (
                              <TicketLinkButton id={String(callKey).trim()} label={callKey} />
                            ) : (
                              callKey
                            )}
                          </td>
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
                            {(() => {
                              const finalIqs = dispute.callIqsScore ?? dispute.iqsScore;
                              if (dispute.originalScore != null && finalIqs != null && dispute.originalScore !== finalIqs) {
                                return (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>
                                      <IQSBadge score={dispute.originalScore} />
                                    </span>
                                    <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>→</span>
                                    <IQSBadge score={finalIqs} />
                                  </div>
                                );
                              }
                              return <IQSBadge score={finalIqs} />;
                            })()}
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap' }}>
                            {dispute.closedAt ? <T.DateTime value={dispute.closedAt} /> : '—'}
                          </td>
                          <td style={TD_BASE}>
                            <DisputeStatusPill
                              status={dispute.status}
                              raisedByRole={dispute.raisedByRole}
                              reviewNote={dispute.reviewNote}
                              parameters={dispute.parameters}
                            />
                          </td>
                          <td style={{ ...TD_BASE, whiteSpace: 'nowrap' }}>
                            {dispute.reviewedAt ? <T.DateTime value={dispute.reviewedAt} /> : '—'}
                          </td>
                        </tr>

                        {isOpen && (
                          <CallEvalPanel
                            callId={callKey}
                            chatId={dispute.chatId}
                            agentName={dispute.agentName || agentName}
                            iqsScore={dispute.callIqsScore ?? dispute.iqsScore ?? 0}
                            calledAt={dispute.closedAt}
                            disposition={dispute.disposition}
                            gates={dispute.gates || dispute.parameters?.gates}
                            iqsScores={dispute.parameters || {}}
                            mode="view"
                            hideBorderline
                            dispute={dispute}
                            onDone={() => fetchDisputes()}
                            onClose={() => setExpandedDisputeId(null)}
                            colSpan={8}
                            rightPanelSlot={
                              <IrDisputeHeaderBlock
                                flagId={dispute.flagId}
                                challengedParams={dispute.challengedParams}
                                formatParamName={(k) => CALL_PARAM_NAMES[k] || k}
                                agentNote={dispute.agentNote}
                                reviewNote={dispute.reviewNote}
                                agentName={dispute.agentName || agentName}
                                raisedByRole={dispute.raisedByRole || 'agent'}
                                reviewedBy={dispute.reviewedBy}
                                reviewerRole={dispute.status === 'tl_resolved' ? 'tl' : 'quality'}
                                flaggedAt={dispute.flaggedAt}
                                reviewedAt={dispute.reviewedAt}
                              />
                            }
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
