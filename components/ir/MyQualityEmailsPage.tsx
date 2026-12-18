'use client';

import React, { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { DEFAULT_PERIOD, type PeriodState } from '@/components/quality/PeriodFilter';
import { PeriodRangeChip } from '@/components/quality/FilterControls';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { useServerPaging, ShowingCount, Pager } from '@/components/quality/TablePaging';
import ScoreRing from '@/components/quality/ScoreRing';
import ParamScoreRow from '@/components/quality/ParamScoreRow';
import { periodBounds, intentLabel, disputeLabel, formatEmailDateTime } from '@/lib/email/ui';
import type { CSSProperties } from 'react';
import { useEmailParameters } from '@/components/quality/useEmailParameters';
import EmailMessageView, {
  InternalNotesBlock,
  type InternalNote,
} from '@/components/quality/EmailContentRenderer';
import {
  CxEmailCoreQueryToggle,
  CxEmailInboundCard,
  CxEmailOutboundCard,
  CxEmailScoreCard,
  CxEmailComplianceBanner,
  CxEmailParamsAccordion,
} from '@/components/quality/CxEmailSharedBlocks';
import { DisputeThread } from '@/components/quality/DisputeThread';
import { IrDisputeActionCell, type IrDisputeActionState } from '@/components/ir/IrDisputeActionCell';
import { IrDisputeComposeBox, IrDisputeHeaderBlock } from '@/components/ir/IrDisputeBlocks';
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
  const [disputeStatusFilter, setDisputeStatusFilter] = useState('');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [serverTotal, setServerTotal] = useState(0);
  const serverPaging = useServerPaging(`${activeTab}|${search}|${disputeStatusFilter}|${reviewedOutcomeFilter}|${complianceFilter}|${iqsMin}|${iqsMax}|${period.period}|${period.customFrom}|${period.customTo}`);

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
      if (search.trim()) params.set('search', search.trim());
      if (activeTab === 'disputes') {
        params.set('disputeStatus', 'pending');
      } else if (activeTab === 'reviewed') {
        params.set('disputeStatus', 'reviewed');
      } else {
        if (complianceFilter === 'breach') params.set('complianceFailed', 'true');
        else if (complianceFilter === 'compliant') params.set('complianceFailed', 'false');
        if (iqsMin !== '' && !Number.isNaN(Number(iqsMin))) params.set('minScore', iqsMin);
        if (iqsMax !== '' && !Number.isNaN(Number(iqsMax))) params.set('maxScore', iqsMax);
      }
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      params.set('from', from);
      params.set('to', to);
      params.set('limit', String(serverPaging.pageSize));
      params.set('offset', String((serverPaging.page - 1) * serverPaging.pageSize));

      const res = await fetch(`/api/email-evaluations?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setItems(data.items || []);
        setSummary(data.summary || null);
        setServerTotal(Number(data.total ?? data.items?.length ?? 0));
      }
    } catch (err) {
      console.error('Failed to load my email evaluations:', err);
    } finally {
      setLoading(false);
    }
  }, [agentName, activeTab, search, complianceFilter, iqsMin, iqsMax, period, serverPaging.page, serverPaging.pageSize]);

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
      if (activeTab === 'disputes') {
        if (search.trim()) {
          const s = search.trim().toLowerCase();
          const matchTicket = item.ticket_id?.toLowerCase().includes(s);
          const matchChat = item.chat_id?.toLowerCase().includes(s);
          if (!matchTicket && !matchChat) return false;
        }
        if (disputeStatusFilter === 'pending_tl') {
          if (item.dispute_status !== 'Raised' && item.dispute_status !== 'Under_Review') return false;
        }
        return true;
      }
      if (activeTab === 'reviewed') {
        if (search.trim()) {
          const s = search.trim().toLowerCase();
          const matchTicket = item.ticket_id?.toLowerCase().includes(s);
          const matchChat = item.chat_id?.toLowerCase().includes(s);
          if (!matchTicket && !matchChat) return false;
        }
        if (reviewedOutcomeFilter) {
          const rawScore = item.effective_score ?? item.quality_score;
          const scoreChanged =
            item.quality_score != null &&
            rawScore != null &&
            Math.round(Number(item.quality_score)) !== Math.round(Number(rawScore));
          if (reviewedOutcomeFilter === 'rejected' && item.dispute_status !== 'Rejected') return false;
          if (reviewedOutcomeFilter === 'score_updated' && (item.dispute_status === 'Rejected' || !scoreChanged)) return false;
          if (reviewedOutcomeFilter === 'reviewed' && (item.dispute_status === 'Rejected' || scoreChanged)) return false;
          if (reviewedOutcomeFilter === 'cancelled' && (item.dispute_status as string) !== 'Cancelled') return false;
        }
        return true;
      }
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
  }, [activeTab, evaluatedItems, disputesRaisedItems, reviewedDisputesItems, search, disputeStatusFilter, reviewedOutcomeFilter, complianceFilter, iqsMin, iqsMax]);

  const [sort, toggleSort] = useSort();
  const sortedItems = sortRows(currentTabItems, sort, { date: r => r.sent_at, agent: r => r.agent_name, intent: r => r.intent_l1, iqs: r => r.effective_score ?? r.quality_score });
  const paging = {
    ...serverPaging,
    pageItems: sortedItems,
    pages: serverPaging.pageCount(serverTotal),
    total: serverTotal,
  };
  const hasFilters = activeTab === 'disputes'
    ? Boolean(search || disputeStatusFilter)
    : activeTab === 'reviewed'
      ? Boolean(search || reviewedOutcomeFilter)
      : Boolean(search || complianceFilter || iqsMin || iqsMax);
  const clearFilters = () => {
    setSearch('');
    setDisputeStatusFilter('');
    setReviewedOutcomeFilter('');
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
              placeholder={activeTab === 'disputes' || activeTab === 'reviewed' ? 'Search by Ticket ID…' : 'Search Ticket, Subject, Email…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...chipInputStyle, width: activeTab === 'disputes' || activeTab === 'reviewed' ? 175 : 230 }}
            />

            {activeTab === 'disputes' ? null : activeTab === 'reviewed' ? (
              <UISelect
                value={reviewedOutcomeFilter}
                onChange={(e) => setReviewedOutcomeFilter(e.target.value)}
                style={chipInputStyle}
              >
                <option value="">All Outcomes</option>
                <option value="score_updated">Score Updated</option>
                <option value="reviewed">Reviewed</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </UISelect>
            ) : (
              <>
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
              </>
            )}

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
              {(activeTab === 'evaluated' ? [12, 16, 29.4, 14, 14, 14.6] : [11, 15, 26, 8, 12, 14, 14]).map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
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
                          {activeTab === 'reviewed' &&
                            item.quality_score != null &&
                            score != null &&
                            Math.round(Number(item.quality_score)) !== Math.round(Number(score)) ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>
                                <IQSBadge score={item.quality_score} />
                              </span>
                              <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>→</span>
                              <IQSBadge score={score} />
                            </div>
                          ) : (
                            <IQSBadge score={score} />
                          )}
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
                            {!isDisputed ? (
                              <span style={{ color: 'var(--qa-text-3)' }}>—</span>
                            ) : activeTab === 'reviewed' ? (() => {
                              const scoreChanged =
                                item.quality_score != null &&
                                score != null &&
                                Math.round(Number(item.quality_score)) !== Math.round(Number(score));
                              const outcomeLabel =
                                item.dispute_status === 'Rejected'
                                  ? 'Rejected'
                                  : (item.dispute_status as string) === 'Cancelled'
                                    ? 'Cancelled'
                                    : scoreChanged
                                      ? 'Score Updated'
                                      : 'Reviewed';
                              return <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>{outcomeLabel}</span>;
                            })() : (
                              disputeLabel(item.dispute_status)
                            )}
                          </td>
                        )}
                        <td style={{ ...TD_BASE, borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)', textAlign: 'right' }}>
                          {activeTab === 'evaluated' ? (() => {
                            const actionState: IrDisputeActionState =
                              item.dispute_status === 'Raised' || item.dispute_status === 'Under_Review'
                                ? 'pending'
                                : item.dispute_status === 'Rejected'
                                  ? 'rejected'
                                  : isReviewedDispute
                                    ? 'reviewed'
                                    : 'none';
                            return (
                              <IrDisputeActionCell
                                state={actionState}
                                onRaiseDispute={() => {
                                  setExpandedId(item.message_id);
                                  setDisputeSuccessMsg(null);
                                  startDispute(item);
                                }}
                              />
                            );
                          })() : (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} onClick={(e) => e.stopPropagation()}>
                              {activeTab === 'disputes' && (item.dispute_status === 'Raised' || item.dispute_status === 'Under_Review') && (
                                <button
                                  type="button"
                                  disabled={submittingDispute}
                                  onClick={() => handleCancelDispute(item.message_id)}
                                  style={{
                                    height: 28,
                                    padding: '0 10px',
                                    borderRadius: 6,
                                    fontSize: 12,
                                    fontWeight: 500,
                                    background: '#FFFFFF',
                                    border: '1px solid var(--qa-border)',
                                    color: 'var(--qa-text)',
                                    cursor: submittingDispute ? 'default' : 'pointer',
                                    fontFamily: SANS,
                                    opacity: submittingDispute ? 0.5 : 1,
                                  }}
                                >
                                  {submittingDispute ? 'Cancelling…' : 'Cancel'}
                                </button>
                              )}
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
                            </div>
                          )}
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
                                    <CxEmailCoreQueryToggle
                                      isOpen={Boolean(coreQueryOpen[item.message_id])}
                                      onToggle={() => setCoreQueryOpen(prev => ({ ...prev, [item.message_id]: !prev[item.message_id] }))}
                                      threadSummary={item.thread_summary}
                                      customerMessage={item.customer_message}
                                      subjectLine={item.subject_line}
                                      customerEmail={item.customer_email}
                                      parameterScores={item.parameter_scores}
                                    />

                                    <CxEmailInboundCard
                                      customerEmail={item.customer_email}
                                      subjectLine={item.subject_line}
                                      customerMessage={item.customer_message}
                                      chatId={item.chat_id}
                                      ticketId={item.ticket_id}
                                      messageId={item.message_id}
                                      historyOpen={historyOpen}
                                      onToggleHistory={() => setHistoryOpen(v => !v)}
                                      onCloseHistory={() => setHistoryOpen(false)}
                                    />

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
                                        <CxEmailOutboundCard
                                          authorName={replyAuthor}
                                          role={replyRole}
                                          sentAt={replyTime}
                                          content={replyContent}
                                          attachments={replyAtts}
                                          isHighlighted={isViewingEvaluated}
                                          footerText={isViewingEvaluated && score !== null ? `✓ Quality evaluation applied to this reply with full preceding thread context. · IQS Score: ${Math.round(Number(score))}%` : null}
                                        />
                                      );
                                    })()}
                                  </div>
                                </div>
                                {/* ── Right Pane: PCG-Style Card Stack (Overall Summary, Score Ring, Collapsible Parameters, Dispute) ── */}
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
                                  <CxEmailScoreCard
                                    score={score}
                                    originalAiScore={item.quality_score}
                                    isOverridden={isOverridden}
                                    scoreRing={<ScoreRing score={score} />}
                                  />

                                  <CxEmailComplianceBanner
                                    parameterScores={item.parameter_scores}
                                    complianceIssues={item.compliance_issues}
                                    compliancePassed={item.compliance_passed}
                                  />

                                  <CxEmailParamsAccordion
                                    emailParams={emailParams}
                                    parameterScores={item.parameter_scores}
                                    expandedParams={expandedParams}
                                    onToggleParam={toggleParam}
                                    challengedParams={item.challenged_params}
                                    isSelectingDispute={disputingId === item.message_id}
                                    selectedDisputeParams={selectedParams}
                                    onToggleDisputeParam={toggleParamPick}
                                  />

                                  {/* Dispute Section right below Parameters (matching Chats & Calls) */}
                                  {(isDisputed || disputingId === item.message_id || disputeSuccessMsg || disputeError) && (
                                    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden', background: '#FFFFFF', flexShrink: 0 }}>
                                      {disputeSuccessMsg && (
                                        <div
                                          style={{
                                            padding: '8px 14px',
                                            fontSize: 12,
                                            color: '#166534',
                                            background: '#f0fdf4',
                                            borderBottom: '1px solid #bbf7d0',
                                          }}
                                        >
                                          ✓ {disputeSuccessMsg}
                                        </div>
                                      )}

                                      {disputeError && (
                                        <div
                                          style={{
                                            padding: '8px 14px',
                                            fontSize: 12,
                                            color: '#b91c1c',
                                            background: '#fef2f2',
                                            borderBottom: '1px solid #fecaca',
                                          }}
                                        >
                                          ✕ {disputeError}
                                        </div>
                                      )}

                                      {isDisputed ? (
                                        activeTab !== 'evaluated' ? (
                                          <IrDisputeHeaderBlock
                                            flagId={item.flag_id || item.message_id}
                                            challengedParams={item.challenged_params}
                                            formatParamName={(k) => emailParams.find(d => d.key === k)?.name || k}
                                            agentNote={item.dispute_notes}
                                            agentName={item.agent_name || agentName}
                                            raisedByRole="agent"
                                            raisedByName={item.agent_name || agentName}
                                            reviewedBy={item.reviewed_by}
                                            qaName={(item as any).qa_name || item.reviewed_by}
                                            reviewerRole={item.dispute_status === 'TL_Resolved' ? 'tl' : 'quality'}
                                            flaggedAt={item.sent_at}
                                            reviewedAt={item.reviewed_at}
                                          />
                                        ) : null
                                      ) : disputingId === item.message_id ? (
                                        <IrDisputeComposeBox
                                          selectedCount={selectedParams.size}
                                          note={disputeNotes}
                                          onNoteChange={setDisputeNotes}
                                          onCancel={cancelDisputeComposition}
                                          onSubmit={() => handleRaiseDispute(item.message_id)}
                                          submitting={submittingDispute}
                                          helperText="Select parameter(s) to challenge above, then write your reason below."
                                        />
                                      ) : null}
                                    </div>
                                  )}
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
