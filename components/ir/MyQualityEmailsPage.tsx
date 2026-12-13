'use client';

import React, { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { DEFAULT_PERIOD, type PeriodState } from '@/components/quality/PeriodFilter';
import { PeriodRangeChip } from '@/components/quality/FilterControls';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { usePaging, ShowingCount, Pager } from '@/components/quality/TablePaging';
import ScoreRing from '@/components/quality/ScoreRing';
import ParamScoreRow from '@/components/quality/ParamScoreRow';
import { periodBounds, intentLabel, disputeLabel, formatEmailDateTime } from '@/lib/email/ui';
import type { CSSProperties } from 'react';
import { useEmailParameters } from '@/components/quality/useEmailParameters';
import EmailMessageView, {
  CustomerSummaryBlock,
  CustomerCoreQueryCard,
  CustomerEmailThreadCard,
  EmailHistoryPanel,
  InternalNotesBlock,
  type InternalNote,
} from '@/components/quality/EmailContentRenderer';
import { DisputeThread } from '@/components/quality/DisputeThread';
import { rowClick } from '@/components/quality/rowClick';
import UISelect from '@/components/quality/UISelect';
import { useSort, sortRows, SortTh } from '@/components/quality/sort';
import * as T from '@/components/quality/tableStyles';

interface EvaluationItem {
  id: number;
  ticket_id: string;
  message_id: string;
  chat_id?: string;
  intent_l1?: string | null;
  customer_email?: string;
  agent_name: string;
  sent_at: string;
  customer_message?: string;
  agent_reply_text?: string;
  quality_score?: number;
  qa_override_score?: number;
  effective_score?: number;
  compliance_passed?: boolean;
  compliance_issues?: string[];
  parameter_scores?: Record<string, any>;
  qa_notes?: string;
  dispute_status?: 'None' | 'Raised' | 'Under_Review' | 'TL_Resolved' | 'Resolved' | 'Rejected';
  dispute_notes?: string;
  flag_id?: string;
  challenged_params?: { param: string; note?: string }[];
  reviewed_by?: string;
  reviewed_at?: string;
  subject_line?: string;
  thread_summary?: any;
  ticket_summary?: string | null;
  total_replies_in_thread?: number;
  latest_three_replies?: Array<{
    id: string;
    replyNumber: number;
    sentAt: string;
    authorName: string;
    authorRole: 'customer' | 'agent' | 'ai';
    direction: 'inbound' | 'outbound';
    snippet: string;
    content: string;
    cleanContent?: string;
    attachments?: Array<{ filename: string; contentType: string; url?: string; inline?: boolean }>;
    isEvaluatedReply?: boolean;
  }>;
  internal_notes?: InternalNote[];
}

interface SummaryStats {
  totalCount: number;
  completedCount: number;
  avgScore: number;
  complianceBreachCount: number;
  activeDisputesCount: number;
  qaOverridesCount: number;
}

// ─── Shared UI Tokens & Styles (Consistent with MyQualityChatsPage) ───────────

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

const TH_BASE: CSSProperties = T.th;

const TD_BASE: CSSProperties = T.td;

const TD_MONO: CSSProperties = T.tdMono;

const TD_NUM: CSSProperties = T.tdNum;

// ─── Badges (Exact match with MyQualityChatsPage) ─────────────────────────────

function IQSBadge({ score }: { score: number | null }) {
  if (score == null) return <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))', fontSize: 13, fontWeight: 500 }}>NIL</span>;
  return <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #111111)' }}>{Math.round(Number(score))}</span>;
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

interface Props {
  agentName: string;
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
}

export default function MyQualityEmailsPage({ agentName, initialTab = 'evaluated', mode = 'all' }: Props) {
  const emailParams = useEmailParameters();
  const [items, setItems] = useState<EvaluationItem[]>([]);
  const [summary, setSummary] = useState<SummaryStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [coreQueryOpen, setCoreQueryOpen] = useState<Record<string, boolean>>({});
  const [journeyOpen, setJourneyOpen] = useState(true);
  const [selectedJourneyReplyId, setSelectedJourneyReplyId] = useState<string | null>(null);
  const [expandedParams, setExpandedParams] = useState<Record<string, boolean>>({});
  const toggleParam = (k: string, defaultExpanded = false) =>
    setExpandedParams((prev) => ({ ...prev, [k]: !(prev[k] ?? defaultExpanded) }));

  // Tabs
  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [activeTab, setActiveTab] = useState<'evaluated' | 'disputes' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : (mode === 'disputes-only' && initialTab === 'evaluated')
        ? 'disputes'
        : initialTab
  );

  // Filters
  const [period, setPeriod] = useState<PeriodState>(DEFAULT_PERIOD);
  const [search, setSearch] = useState('');
  const [complianceFilter, setComplianceFilter] = useState<'' | 'compliant' | 'breach'>('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');

  // Dispute state
  const [disputingId, setDisputingId] = useState<string | null>(null);
  const [selectedParams, setSelectedParams] = useState<Set<string>>(new Set());
  const [disputeNotes, setDisputeNotes] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [disputeSuccessMsg, setDisputeSuccessMsg] = useState<string | null>(null);
  const [disputeError, setDisputeError] = useState<string | null>(null);

  const fetchMyEvaluations = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (agentName) params.set('agentName', agentName);
      params.set('status', 'Completed');
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      params.set('from', from);
      params.set('to', to);
      params.set('limit', '500');

      const res = await fetch(`/api/email-evaluations?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setItems(data.items || []);
        setSummary(data.summary || null);
      }
    } catch (err) {
      console.error('Failed to load my email evaluations:', err);
    } finally {
      setLoading(false);
    }
  }, [agentName, period]);

  useEffect(() => {
    fetchMyEvaluations();
  }, [fetchMyEvaluations]);

  const toggleParamPick = (paramKey: string) => {
    setSelectedParams(prev => {
      const next = new Set(prev);
      if (next.has(paramKey)) next.delete(paramKey);
      else next.add(paramKey);
      return next;
    });
  };

  const startDispute = (item: EvaluationItem) => {
    setDisputingId(item.message_id);
    setSelectedParams(new Set());
    setDisputeNotes('');
    setDisputeSuccessMsg(null);
    setDisputeError(null);
  };

  const cancelDisputeComposition = () => {
    setDisputingId(null);
    setSelectedParams(new Set());
    setDisputeNotes('');
    setDisputeError(null);
  };

  const handleRaiseDispute = async (messageId: string) => {
    if (!disputeNotes.trim()) {
      setDisputeError('Please enter a reason for the dispute.');
      return;
    }
    if (selectedParams.size === 0) {
      setDisputeError('Please select at least one parameter to challenge.');
      return;
    }
    setSubmittingDispute(true);
    setDisputeError(null);
    try {
      const challenged = Array.from(selectedParams).map(p => ({
        param: p,
        note: disputeNotes.trim(),
      }));
      const res = await fetch('/api/email-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'raise_dispute',
          messageId,
          notes: disputeNotes.trim(),
          challengedParams: challenged,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setDisputeSuccessMsg('Dispute raised successfully. Team Lead and QA have been notified.');
        setDisputingId(null);
        setSelectedParams(new Set());
        setDisputeNotes('');
        fetchMyEvaluations();
      } else {
        setDisputeError(data.error || 'Failed to raise dispute.');
      }
    } catch (e: any) {
      setDisputeError(e?.message || 'Failed to raise dispute.');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleCancelDispute = async (messageId: string) => {
    if (!confirm('Are you sure you want to cancel and withdraw this dispute?')) return;
    setSubmittingDispute(true);
    setDisputeError(null);
    try {
      const res = await fetch('/api/email-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancel_dispute',
          messageId,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setDisputeSuccessMsg('Dispute cancelled.');
        fetchMyEvaluations();
      } else {
        setDisputeError(data.error || 'Failed to cancel dispute.');
      }
    } catch (e: any) {
      setDisputeError(e?.message || 'Failed to cancel dispute.');
    } finally {
      setSubmittingDispute(false);
    }
  };

  // Tab filtering
  const evaluatedItems = useMemo(() => {
    return items;
  }, [items]);

  const disputesRaisedItems = useMemo(() => {
    return items.filter(
      (item) => item.dispute_status === 'Raised' || item.dispute_status === 'Under_Review'
    );
  }, [items]);

  const reviewedDisputesItems = useMemo(() => {
    return items.filter(
      (item) => item.dispute_status === 'Resolved' || item.dispute_status === 'Rejected' || item.dispute_status === 'TL_Resolved'
    );
  }, [items]);

  const currentTabItems = useMemo(() => {
    let source = evaluatedItems;
    if (activeTab === 'disputes') source = disputesRaisedItems;
    else if (activeTab === 'reviewed') source = reviewedDisputesItems;

    return source.filter((item) => {
      if (search) {
        const s = search.toLowerCase();
        const matchTicket = item.ticket_id?.toLowerCase().includes(s);
        const matchChat = item.chat_id?.toLowerCase().includes(s);
        const matchSub = item.subject_line?.toLowerCase().includes(s);
        const matchReply = item.agent_reply_text?.toLowerCase().includes(s);
        const matchEmail = item.customer_email?.toLowerCase().includes(s);
        if (!matchTicket && !matchChat && !matchSub && !matchReply && !matchEmail) return false;
      }
      if (complianceFilter === 'compliant' && item.compliance_passed === false) return false;
      if (complianceFilter === 'breach' && item.compliance_passed !== false) return false;
      const rawScore = item.effective_score ?? item.quality_score;
      const score = rawScore != null ? Math.round(Number(rawScore)) : null;
      if (iqsMin !== '' && !Number.isNaN(Number(iqsMin))) {
        if (score === null || score < Number(iqsMin)) return false;
      }
      if (iqsMax !== '' && !Number.isNaN(Number(iqsMax))) {
        if (score === null || score > Number(iqsMax)) return false;
      }
      return true;
    });
  }, [activeTab, evaluatedItems, disputesRaisedItems, reviewedDisputesItems, search, complianceFilter, iqsMin, iqsMax]);

  const [sort, toggleSort] = useSort();
  const sortedItems = sortRows(currentTabItems, sort, { date: r => r.sent_at, agent: r => r.agent_name, intent: r => r.intent_l1, iqs: r => r.effective_score ?? r.quality_score });
  const paging = usePaging(sortedItems, `${activeTab}|${search}|${complianceFilter}|${iqsMin}|${iqsMax}|${period.period}|${period.customFrom}|${period.customTo}`);
  const hasFilters = Boolean(search || complianceFilter || iqsMin || iqsMax);
  const clearFilters = () => {
    setSearch('');
    setComplianceFilter('');
    setIqsMin('');
    setIqsMax('');
  };

  const tabStyle = (active: boolean): React.CSSProperties => ({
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

  return (
    <div style={{ fontFamily: SANS, WebkitFontSmoothing: 'antialiased' }}>
      {/* ── Page Header ── */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text, #111111)' }}>
          {mode === 'disputes-only' ? 'Email Disputes' : 'My Quality Emails'}
        </h1>
      </div>

      {/* ── Tabs & Interaction Bar (Exact match with MyQualityChatsPage) ── */}
      {mode !== 'evaluated-only' && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 20,
            flexWrap: 'wrap',
            gap: 16,
          }}
        >
          {/* Tab Buttons */}
          <div
            style={{
              display: 'flex',
              gap: 4,
              borderBottom: '1px solid var(--qa-border)', flex: 1, minWidth: 0, overflowX: 'auto',
            }}
          >
            {mode === 'all' && (
              <button style={tabStyle(activeTab === 'evaluated')} onClick={() => setActiveTab('evaluated')}>
                Evaluated Emails
                <CountBadge count={evaluatedItems.length} active={activeTab === 'evaluated'} />
              </button>
            )}
            <button style={tabStyle(activeTab === 'disputes')} onClick={() => setActiveTab('disputes')}>
              Disputes Raised
              <CountBadge count={disputesRaisedItems.length} active={activeTab === 'disputes'} />
            </button>
            <button style={tabStyle(activeTab === 'reviewed')} onClick={() => setActiveTab('reviewed')}>
              Reviewed Disputes
              <CountBadge count={reviewedDisputesItems.length} active={activeTab === 'reviewed'} />
            </button>
          </div>
        </div>
      )}




      {/* ── Table Container Card ── */}
      <div
        style={{
          background: 'var(--qa-card, #FFFFFF)',
          border: '1px solid var(--qa-border, var(--qa-border))',
          borderRadius: 8,
        }}
      >
        {/* Single-line Filter Bar */}
        <div className="qfilters">
          {/* Filter Inputs Group */}
          <div style={{ display: 'contents' }}>
            {/* Search */}
            <input
              type="text"
              placeholder="Search Ticket, Subject, Email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...chipInputStyle, width: 230 }}
            />

            {/* Compliance Filter */}
            <UISelect
              value={complianceFilter}
              onChange={(e) => setComplianceFilter(e.target.value as any)}
              style={chipInputStyle}
            >
              <option value="">All Compliance</option>
              <option value="compliant">Compliant</option>
              <option value="breach">Non-Compliant</option>
            </UISelect>

            <span className="qf-group">
              <span className="qf-label">IQS</span>
              <input
                type="number"
                value={iqsMin}
                onChange={(e) => setIqsMin(e.target.value)}
                placeholder="min"
                style={{ ...chipInputStyle, width: 70 }}
              />
              <input
                type="number"
                value={iqsMax}
                onChange={(e) => setIqsMax(e.target.value)}
                placeholder="max"
                style={{ ...chipInputStyle, width: 70 }}
              />
            </span>

            <PeriodRangeChip value={period} onChange={setPeriod} />

            <button type="button" className="qf-chip" disabled={!(hasFilters || period.period !== 'all')}
              onClick={() => { clearFilters(); setPeriod(DEFAULT_PERIOD); }}
            >
              Reset Filters
            </button>
          </div>

          {/* Records Counter */}
          <div style={{ marginLeft: 'auto' }}>
            <ShowingCount shown={paging.pageItems.length} total={paging.total} loading={loading} pageSize={paging.pageSize} onPageSize={paging.setPageSize} />
          </div>
        </div>

        {/* Data Table */}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              {(activeTab === 'evaluated' ? [12, 16, 29.4, 14, 14, 14.6] : [11, 16, 30.4, 8, 12, 14, 8.6]).map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
            </colgroup>
            <thead>
              <tr>
                <th style={TH_BASE}>Ticket ID</th>
                <SortTh k="agent" sort={sort} onSort={toggleSort} style={TH_BASE}>Agent</SortTh>
                <SortTh k="intent" sort={sort} onSort={toggleSort} style={TH_BASE}>Disposition</SortTh>
                <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...TH_BASE, textAlign: 'right' }}>IQS</SortTh>
                <SortTh k="date" sort={sort} onSort={toggleSort} style={TH_BASE}>Date</SortTh>
                {activeTab !== 'evaluated' && <th style={TH_BASE}>{activeTab === 'reviewed' ? 'Outcome' : 'Status'}</th>}
                <th style={{ ...TH_BASE, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={activeTab === 'evaluated' ? 6 : 7} style={{ textAlign: 'center', color: 'var(--qa-text-3)', fontSize: 13, padding: '36px 0' }}>
                    Loading email quality evaluations…
                  </td>
                </tr>
              ) : currentTabItems.length === 0 ? (
                <tr>
                  <td colSpan={activeTab === 'evaluated' ? 6 : 7} style={{ textAlign: 'center', color: 'var(--qa-text-3)', fontSize: 13, padding: '36px 0' }}>
                    No evaluations found in this view.
                  </td>
                </tr>
              ) : (
                paging.pageItems.map((item, idx) => {
                  const isOpen = expandedId === item.message_id;
                  const isLast = idx === paging.pageItems.length - 1 && !isOpen;
                  const score = item.effective_score ?? item.quality_score ?? null;
                  const isOverridden = item.qa_override_score !== null && item.qa_override_score !== undefined;
                  const isDisputed = item.dispute_status && item.dispute_status !== 'None';
                  const isReviewedDispute = item.dispute_status === 'Resolved' || item.dispute_status === 'Rejected' || item.dispute_status === 'TL_Resolved';

                  return (
                    <Fragment key={item.message_id}>
                      <tr data-row-click onClick={rowClick(() => { setExpandedId(isOpen ? null : item.message_id); setDisputeSuccessMsg(null); })}
                        style={{
                          background: isOpen ? 'var(--accent-weak)' : '#FFFFFF',
                          transition: 'background 0.1s',
                        }}
                      >
                        <td style={{ ...TD_MONO, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)' }}>
                          <TicketLinkButton id={item.chat_id ?? item.ticket_id} label={item.chat_id ?? `${item.ticket_id.slice(0, 12)}…`} />
                        </td>
                        <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.agent_name || agentName}</td>
                        <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <span style={{ color: 'var(--qa-text, #111111)' }}>{intentLabel(item.intent_l1)}</span>
                        </td>
                        <td style={{ ...TD_NUM, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)' }}>
                          <IQSBadge score={score} />
                        </td>
                        {(() => {
                          const dt = formatEmailDateTime(item.sent_at);
                          return (
                            <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', whiteSpace: 'nowrap' }}>
                              <div style={{ fontSize: 13, color: 'var(--qa-text)' }}>{dt.date}</div>
                              {dt.time && (
                                <div style={{ fontSize: 11, color: 'var(--qa-text-3)', marginTop: 2, fontFamily: MONO }}>
                                  {dt.time}
                                </div>
                              )}
                            </td>
                          );
                        })()}
                        {activeTab !== 'evaluated' && (
                          <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', fontSize: 13 }}>
                            {isDisputed ? disputeLabel(item.dispute_status) : <span style={{ color: 'var(--qa-text-3, var(--qa-text-3))' }}>—</span>}
                          </td>
                        )}
                        <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', textAlign: 'right' }}>
                          <button
                            onClick={() => {
                              setExpandedId(isOpen ? null : item.message_id);
                              setDisputeSuccessMsg(null);
                            }}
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
                        </td>
                      </tr>

                      {/* ── Expanded Detail Drawer (PCG-matched clean layout) ── */}
                      {isOpen && (
                        <tr style={{ background: 'var(--qa-gray-50)' }}>
                          <td colSpan={activeTab === 'evaluated' ? 6 : 7} style={{ padding: '0 16px 16px' }}>
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                border: '1px solid #e2e8f0',
                                borderRadius: 12,
                                background: '#FFFFFF',
                                overflow: 'hidden',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                              }}
                            >
                              {/* ── 2-COLUMN SPLIT: EMAILS (LEFT) + SCORECARD (RIGHT) ── */}
                              <div style={{ display: 'flex', minHeight: 460 }}>
                              {/* ── Left Pane: Customer Email, Internal Notes, Agent Reply & Dispute Box ── */}
                              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                {/* Scrollable message content */}
                                <div style={{ flex: 1, padding: 18, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
                                  {/* Compliance Breaches banner if any */}
                                  {item.compliance_issues && item.compliance_issues.length > 0 && (
                                    <div
                                      style={{
                                        background: '#fff1f2',
                                        border: '1px solid #fecdd3',
                                        borderRadius: 8,
                                        padding: '10px 14px',
                                      }}
                                    >
                                      <div style={{ fontSize: 11, fontWeight: 700, color: '#9f1239', textTransform: 'uppercase' }}>
                                        Compliance Breaches
                                      </div>
                                      <ul style={{ margin: '4px 0 0 16px', padding: 0, fontSize: 12, color: '#881337' }}>
                                        {item.compliance_issues.map((iss, i) => (
                                          <li key={i}>{iss}</li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}

                                  {/* Customer Core Query (Collapsed/hidden by default, toggle to open) */}
                                  <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 10, padding: coreQueryOpen[item.message_id] ? '10px 14px 14px' : '9px 14px' }}>
                                    <div
                                      onClick={() => setCoreQueryOpen(prev => ({ ...prev, [item.message_id]: !prev[item.message_id] }))}
                                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', marginBottom: coreQueryOpen[item.message_id] ? 10 : 0 }}
                                    >
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#475569' }}>
                                          Customer Core Query
                                        </span>
                                        <span style={{ fontSize: 10, fontWeight: 600, padding: '1px 7px', borderRadius: 4, background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' }}>
                                          AI Synthesized
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setCoreQueryOpen(prev => ({ ...prev, [item.message_id]: !prev[item.message_id] }));
                                        }}
                                        style={{ fontSize: 11, fontWeight: 600, color: '#334155', padding: '2px 8px', borderRadius: 5, border: '1px solid #e2e8f0', background: '#FFFFFF', cursor: 'pointer' }}
                                      >
                                        {coreQueryOpen[item.message_id] ? 'Hide ▲' : 'View ▼'}
                                      </button>
                                    </div>
                                    {coreQueryOpen[item.message_id] && (
                                      <CustomerCoreQueryCard
                                        threadSummary={item.thread_summary}
                                        customerMessage={item.customer_message}
                                        subjectLine={item.subject_line}
                                        customerEmail={item.customer_email}
                                        parameterScores={item.parameter_scores}
                                        showHeader={false}
                                      />
                                    )}
                                  </div>

                                  {/* 1. Inbound Customer Query Card (PCG style) */}
                                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                        <div style={{ width: 28, height: 28, borderRadius: 999, background: '#dbeafe', color: '#1d4ed8', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 12 }}>
                                          {(item.customer_email || 'C').charAt(0).toUpperCase()}
                                        </div>
                                        <div>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                                              {item.customer_email ? item.customer_email.split('@')[0] : 'Customer'}
                                            </span>
                                            <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#dbeafe', color: '#1e40af', border: '1px solid #bfdbfe', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                              Customer
                                            </span>
                                          </div>
                                          {item.customer_email && (
                                            <div style={{ fontSize: 11, color: '#64748b' }}>{item.customer_email}</div>
                                          )}
                                        </div>
                                      </div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 10, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                                          Inbound Query
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setHistoryOpen(v => !v)}
                                          style={{
                                            height: 24, padding: '0 8px', borderRadius: 5, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                                            border: '1px solid #cbd5e1', background: historyOpen ? '#0f172a' : '#FFFFFF', color: historyOpen ? '#FFFFFF' : '#475569',
                                            display: 'inline-flex', alignItems: 'center', gap: 4,
                                          }}
                                        >
                                          {historyOpen ? 'Hide History' : 'History'}
                                        </button>
                                      </div>
                                    </div>

                                    {item.subject_line && (
                                      <div style={{ fontSize: 12, fontWeight: 600, color: '#1e293b', background: '#FFFFFF', padding: '6px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                                        <span style={{ color: '#94a3b8', fontWeight: 400 }}>Subject: </span>
                                        {item.subject_line}
                                      </div>
                                    )}

                                    {historyOpen && (
                                      <EmailHistoryPanel
                                        customerEmail={item.customer_email}
                                        chatId={item.chat_id}
                                        ticketId={item.ticket_id}
                                        currentMessageId={item.message_id}
                                        onClose={() => setHistoryOpen(false)}
                                      />
                                    )}

                                    <div style={{ background: '#FFFFFF', padding: '12px 14px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                                      <EmailMessageView
                                        content={item.customer_message}
                                        fallback="No inbound customer email text recorded."
                                      />
                                    </div>
                                  </div>

                                  {/* Internal Working Notes (highlighted amber, matching chat style) */}
                                  {item.internal_notes && item.internal_notes.length > 0 && (
                                    <InternalNotesBlock notes={item.internal_notes} />
                                  )}

                                  {/* Active Reply / My Outbound Reply (neatly formatted matching PCG) */}
                                  {(() => {
                                    const activeJourney = item.latest_three_replies?.find(
                                      (r) => r.id === (selectedJourneyReplyId || item.message_id)
                                    );
                                    const isViewingEvaluated = !activeJourney || activeJourney.id === item.message_id || activeJourney.isEvaluatedReply;
                                    const replyAuthor = activeJourney?.authorName || item.agent_name || agentName;
                                    const replyRole = activeJourney?.authorRole || 'agent';
                                    const replyTime = activeJourney?.sentAt || item.sent_at;
                                    const replyContent = activeJourney?.content || item.agent_reply_text;
                                    const replyAtts = activeJourney?.attachments || [];
                                    return (
                                      <div
                                        style={{
                                          background: '#FFFFFF',
                                          border: isViewingEvaluated ? '1px solid #86efac' : '1px solid var(--qa-border)',
                                          borderRadius: 12,
                                          padding: '14px 16px',
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 10, marginBottom: 12 }}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                            <div style={{
                                              width: 28, height: 28, borderRadius: 999,
                                              background: replyRole === 'customer' ? '#f1f5f9' : '#d1fae5',
                                              color: replyRole === 'customer' ? '#334155' : '#065f46',
                                              border: replyRole === 'customer' ? '1px solid #cbd5e1' : '1px solid #a7f3d0',
                                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                                              fontSize: 12, fontWeight: 700,
                                            }}>
                                              {replyAuthor.charAt(0).toUpperCase()}
                                            </div>
                                            <div>
                                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{replyAuthor}</span>
                                                <span style={{
                                                  fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 6px', borderRadius: 4,
                                                  background: replyRole === 'customer' ? '#f1f5f9' : replyRole === 'ai' ? '#ede9fe' : '#d1fae5',
                                                  color: replyRole === 'customer' ? '#475569' : replyRole === 'ai' ? '#5b21b6' : '#065f46',
                                                  border: replyRole === 'customer' ? '1px solid #e2e8f0' : replyRole === 'ai' ? '1px solid #ddd6fe' : '1px solid #a7f3d0',
                                                }}>
                                                  {replyRole === 'customer' ? 'Customer' : replyRole === 'ai' ? 'AI' : 'IR'}
                                                </span>
                                              </div>
                                            </div>
                                          </div>
                                          <span style={{ fontSize: 11.5, color: '#64748b' }}>
                                            {new Date(replyTime).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                          </span>
                                        </div>

                                        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                                          <EmailMessageView
                                            content={replyContent}
                                            fallback="No text reply content recorded."
                                          />
                                        </div>

                                        {replyAtts.length > 0 && (
                                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #f1f5f9', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                            {replyAtts.map((att, aIdx) => (
                                              <a
                                                key={aIdx}
                                                href={att.url || '#'}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                style={{
                                                  fontSize: 11, fontWeight: 500, padding: '3px 8px', borderRadius: 5,
                                                  background: '#f8fafc', border: '1px solid #e2e8f0', color: '#334155', textDecoration: 'none',
                                                }}
                                              >
                                                📎 {att.filename}
                                              </a>
                                            ))}
                                          </div>
                                        )}

                                        {isViewingEvaluated && score !== null && (
                                          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: '#166534' }}>
                                            <span style={{ fontWeight: 500 }}>
                                              ✓ Quality evaluation applied to this reply with full preceding thread context.
                                            </span>
                                            <span style={{ fontWeight: 700 }}>IQS Score: {Math.round(Number(score))}%</span>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </div>

                                {/* Dispute Section at bottom (shown when composing or viewing a dispute) */}
                                {(isDisputed || disputingId === item.message_id || disputeSuccessMsg || disputeError) && (
                                  <div
                                    style={{
                                      padding: '14px 16px',
                                      borderTop: '1px solid var(--qa-border)',
                                      background: '#FFFFFF',
                                      flexShrink: 0,
                                      maxHeight: isDisputed ? 360 : undefined,
                                      overflowY: isDisputed ? 'auto' : undefined,
                                    }}
                                  >
                                    {disputeSuccessMsg && (
                                      <div
                                        style={{
                                          padding: '8px 12px',
                                          fontSize: 12,
                                          color: '#166534',
                                          background: '#f0fdf4',
                                          border: '1px solid #bbf7d0',
                                          borderRadius: 6,
                                          marginBottom: 10,
                                        }}
                                      >
                                        ✓ {disputeSuccessMsg}
                                      </div>
                                    )}

                                    {disputeError && (
                                      <div
                                        style={{
                                          padding: '8px 12px',
                                          fontSize: 12,
                                          color: '#b91c1c',
                                          background: '#fef2f2',
                                          border: '1px solid #fecaca',
                                          borderRadius: 6,
                                          marginBottom: 10,
                                        }}
                                      >
                                        ✕ {disputeError}
                                      </div>
                                    )}

                                    {isDisputed ? (
                                      activeTab !== 'evaluated' ? (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                          <div
                                            style={{
                                              background: isReviewedDispute
                                                ? item.dispute_status !== 'Rejected' ? '#f0fdf4' : '#fef2f2'
                                                : '#fefce8',
                                              border: `1px solid ${isReviewedDispute
                                                ? item.dispute_status !== 'Rejected' ? '#bbf7d0' : '#fecaca'
                                                : '#fef08a'
                                                }`,
                                              borderRadius: 8,
                                              padding: '12px 14px',
                                              fontSize: 12,
                                              color: isReviewedDispute
                                                ? item.dispute_status !== 'Rejected' ? '#166534' : '#991b1b'
                                                : '#854d0e',
                                            }}
                                          >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                              <div style={{ fontWeight: 600, fontSize: 13 }}>
                                                Dispute Status: {disputeLabel(item.dispute_status)}
                                              </div>
                                              {item.dispute_status === 'Raised' && (
                                                <button
                                                  type="button"
                                                  onClick={() => handleCancelDispute(item.message_id)}
                                                  disabled={submittingDispute}
                                                  style={{
                                                    fontSize: 11,
                                                    fontWeight: 600,
                                                    padding: '3px 8px',
                                                    borderRadius: 4,
                                                    background: '#FFFFFF',
                                                    border: '1px solid var(--qa-border)',
                                                    color: '#b91c1c',
                                                    cursor: 'pointer',
                                                  }}
                                                >
                                                  {submittingDispute ? 'Cancelling…' : 'Cancel Dispute'}
                                                </button>
                                              )}
                                            </div>

                                            {item.challenged_params && item.challenged_params.length > 0 && (
                                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0 6px' }}>
                                                <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--qa-text-2)' }}>
                                                  Challenged:
                                                </span>
                                                {item.challenged_params.map(cp => {
                                                  const paramDef = emailParams.find(d => d.key === cp.param);
                                                  return (
                                                    <span
                                                      key={cp.param}
                                                      title={cp.note}
                                                      style={{
                                                        fontSize: 11, fontWeight: 600,
                                                        background: '#FFFFFF',
                                                        border: '1px solid var(--qa-border)',
                                                        borderRadius: 4,
                                                        padding: '2px 8px',
                                                        color: '#3F3F46',
                                                      }}
                                                    >
                                                      {paramDef?.name || cp.param}
                                                    </span>
                                                  );
                                                })}
                                              </div>
                                            )}

                                            <div style={{ marginTop: 4, lineHeight: 1.4 }}>&ldquo;{item.dispute_notes}&rdquo;</div>
                                          </div>

                                          {/* Integrated Dispute Discussion Thread */}
                                          <DisputeThread
                                            flagId={item.flag_id || item.message_id}
                                            agentNote={item.dispute_notes}
                                            agentName={item.agent_name || agentName}
                                            raisedByRole="agent"
                                            raisedByName={item.agent_name || agentName}
                                            reviewedBy={item.reviewed_by}
                                            qaName={(item as any).qa_name || item.reviewed_by}
                                            reviewerRole={item.dispute_status === 'TL_Resolved' ? 'tl' : 'quality'}
                                            flaggedAt={item.sent_at}
                                            reviewedAt={item.reviewed_at}
                                            compact
                                          />
                                        </div>
                                      ) : null
                                    ) : disputingId === item.message_id ? (
                                      <div>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>
                                            Dispute this Score
                                          </div>
                                          <button
                                            type="button"
                                            onClick={cancelDisputeComposition}
                                            style={{ fontSize: 12, color: 'var(--qa-text-2)', background: 'none', border: 'none', cursor: 'pointer' }}
                                          >
                                            Cancel
                                          </button>
                                        </div>

                                        <div style={{ fontSize: 12, color: 'var(--qa-text-2)', marginBottom: 8 }}>
                                          Select the parameter(s) you wish to challenge:
                                        </div>

                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 12 }}>
                                          {emailParams.map(param => {
                                            const isSelected = selectedParams.has(param.key);
                                            return (
                                              <label
                                                key={param.key}
                                                style={{
                                                  display: 'flex',
                                                  alignItems: 'center',
                                                  gap: 8,
                                                  padding: '6px 10px',
                                                  borderRadius: 6,
                                                  border: `1px solid ${isSelected ? '#111111' : 'var(--qa-border)'}`,
                                                  background: isSelected ? 'var(--qa-gray-50)' : '#FFFFFF',
                                                  cursor: 'pointer',
                                                  fontSize: 12,
                                                  fontWeight: 500,
                                                }}
                                              >
                                                <input
                                                  type="checkbox"
                                                  checked={isSelected}
                                                  onChange={() => toggleParamPick(param.key)}
                                                  style={{ accentColor: '#111111', cursor: 'pointer' }}
                                                />
                                                {param.name}
                                              </label>
                                            );
                                          })}
                                        </div>

                                        <div style={{ fontSize: 12, color: 'var(--qa-text-2)', marginBottom: 4 }}>
                                          Reason for dispute (required):
                                        </div>
                                        <textarea
                                          rows={3}
                                          placeholder="Explain specifically why you think the score should be adjusted..."
                                          value={disputeNotes}
                                          onChange={(e) => setDisputeNotes(e.target.value)}
                                          style={{
                                            width: '100%',
                                            padding: '8px 12px',
                                            border: '1px solid var(--qa-border)',
                                            borderRadius: 6,
                                            background: '#FFFFFF',
                                            color: 'var(--qa-text)',
                                            fontSize: 12,
                                            fontFamily: SANS,
                                            outline: 'none',
                                            resize: 'vertical',
                                            boxSizing: 'border-box',
                                            marginBottom: 10,
                                          }}
                                        />
                                        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                                          <button
                                            type="button"
                                            onClick={cancelDisputeComposition}
                                            style={{
                                              height: 32,
                                              padding: '0 14px',
                                              borderRadius: 6,
                                              border: '1px solid var(--qa-border)',
                                              background: '#FFFFFF',
                                              color: 'var(--qa-text)',
                                              fontSize: 12,
                                              fontWeight: 500,
                                              cursor: 'pointer',
                                            }}
                                          >
                                            Cancel
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleRaiseDispute(item.message_id)}
                                            disabled={submittingDispute || !disputeNotes.trim() || selectedParams.size === 0}
                                            style={{
                                              height: 32,
                                              padding: '0 16px',
                                              border: 'none',
                                              borderRadius: 6,
                                              background: 'var(--qa-gray-700, #111111)',
                                              color: '#fff',
                                              fontSize: 12,
                                              fontWeight: 600,
                                              cursor: !disputeNotes.trim() || selectedParams.size === 0 ? 'not-allowed' : 'pointer',
                                              opacity: !disputeNotes.trim() || selectedParams.size === 0 ? 0.5 : 1,
                                              fontFamily: SANS,
                                            }}
                                          >
                                            {submittingDispute ? 'Submitting…' : 'Submit Dispute'}
                                          </button>
                                        </div>
                                      </div>
                                    ) : null}
                                  </div>
                                )}
                              </div>
                              {/* ── Right Pane: PCG-Style Card Stack (Overall Summary, Score Ring, Collapsible Parameters) ── */}
                              <div
                                style={{
                                  width: '42.6%',
                                  minWidth: 360,
                                  flexShrink: 0,
                                  borderLeft: '1px solid #e2e8f0',
                                  background: '#f8fafc',
                                  padding: 16,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 14,
                                  overflowY: 'auto',
                                }}
                              >
                                {/* QUALITY SCORE CARD */}
                                <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                    <ScoreRing score={score} />
                                    <div>
                                      <div style={{ fontSize: 11.5, color: '#64748b' }}>Quality Score</div>
                                      <div style={{ fontSize: 18, fontWeight: 700, color: '#0f172a' }}>
                                        {score !== null ? `${Math.round(Number(score))}%` : '—'}
                                      </div>
                                      {isOverridden && (
                                        <div style={{ fontSize: 11, color: '#6b21a8', fontWeight: 600 }}>
                                          Adjusted from {Math.round(Number(item.quality_score))}%
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    {!isDisputed && activeTab === 'evaluated' && disputingId !== item.message_id && (
                                      <button
                                        type="button"
                                        onClick={() => startDispute(item)}
                                        style={{
                                          height: 32,
                                          padding: '0 12px',
                                          border: '1px solid #cbd5e1',
                                          borderRadius: 6,
                                          background: '#FFFFFF',
                                          color: '#0f172a',
                                          fontSize: 12,
                                          fontWeight: 600,
                                          cursor: 'pointer',
                                          fontFamily: SANS,
                                        }}
                                      >
                                        Raise Dispute
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* 3. COLLAPSIBLE EMAIL QUALITY PARAMETERS (PCG ACCORDION) */}
                                <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#475569' }}>
                                      Email Quality Parameters ({emailParams.length})
                                    </span>
                                    <span style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b' }}>100% Total Weight</span>
                                  </div>

                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {emailParams.map((def) => {
                                      const val = [def.key, ...(def.aliases ?? [])].map(k => item.parameter_scores?.[k]).find(v => v !== undefined);
                                      const reason = (item.parameter_scores as any)?.__reasoning?.[def.key];
                                      const isChallenged = item.challenged_params?.some(cp => cp.param === def.key);
                                      const isPicked = disputingId === item.message_id && selectedParams.has(def.key);
                                      const norm = String(val ?? '').toLowerCase();
                                      const defaultExpanded = norm === 'no' || norm === 'half' || norm === 'partial';
                                      const isExpanded = expandedParams[def.key] ?? defaultExpanded;
                                      const w = def.defaultWeight;
                                      const badge = norm === 'yes'
                                        ? { label: `YES (${w}/${w})`, bg: '#dcfce7', color: '#166534', border: '#bbf7d0' }
                                        : norm === 'half' || norm === 'partial'
                                          ? { label: `HALF (${w / 2}/${w})`, bg: '#fef3c7', color: '#92400e', border: '#fde68a' }
                                          : norm === 'no'
                                            ? { label: `NO (0/${w})`, bg: '#ffe4e6', color: '#9f1239', border: '#fecdd3' }
                                            : { label: 'NA', bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' };

                                      return (
                                        <div
                                          key={def.key}
                                          style={{
                                            border: isPicked ? '1px solid #0f172a' : '1px solid #e2e8f0',
                                            borderRadius: 8,
                                            overflow: 'hidden',
                                            background: '#FFFFFF',
                                          }}
                                        >
                                          <div
                                            onClick={() => toggleParam(def.key, defaultExpanded)}
                                            style={{
                                              padding: '8px 12px',
                                              background: '#f8fafc',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                              gap: 8,
                                              cursor: 'pointer',
                                            }}
                                          >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                              {disputingId === item.message_id && (
                                                <input
                                                  type="checkbox"
                                                  checked={isPicked}
                                                  onChange={() => toggleParamPick(def.key)}
                                                  onClick={e => e.stopPropagation()}
                                                  style={{ cursor: 'pointer', width: 14, height: 14, accentColor: '#111111' }}
                                                />
                                              )}
                                              <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {def.name}
                                              </span>
                                              <span style={{ fontSize: 11, color: '#94a3b8', flexShrink: 0 }}>({w}%)</span>
                                              {isChallenged && (
                                                <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 999, background: '#2D2D31', color: '#fff', textTransform: 'uppercase' }}>
                                                  Disputed
                                                </span>
                                              )}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                              <span style={{
                                                fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 5,
                                                background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`,
                                              }}>
                                                {badge.label}
                                              </span>
                                              <span style={{ fontSize: 10, color: '#64748b' }}>{isExpanded ? '▲' : '▼'}</span>
                                            </div>
                                          </div>
                                          {isExpanded && reason && (
                                            <div style={{ padding: '10px 12px', fontSize: 12, lineHeight: 1.5, color: '#334155', borderTop: '1px solid #e2e8f0', background: '#FFFFFF' }}>
                                              <strong style={{ color: '#0f172a' }}>Reasoning: </strong>{reason}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>
                              </div>

                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pager page={paging.page} pages={paging.pages} onPage={paging.setPage} />
      </div>
    </div>
  );
}
