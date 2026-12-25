'use client';

import type { OpenTarget } from '@/lib/quality-search';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { PARAM_NAMES, type IQSScoreEntry } from '@/lib/quality';
import { scoreChange } from '@/lib/score-change';
import { dateItem, listItem, rangeItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import ChatQueue, { ChatDisputeThread, sortChats, type ChatRow } from '@/components/quality/ChatQueue';
import { DISPUTE_OUTCOMES, DisputeStatusPill, disputeOutcome, isDisputeRejected } from '@/components/quality/DisputeStatus';
import AgentFilterSelect from '@/components/quality/AgentFilterSelect';
import { CSAT_OPTIONS } from '@/components/quality/csat';
import { usePaging, useServerPaging } from '@/components/quality/TablePaging';
import { useSort } from '@/components/quality/sort';
import IRScorePanel from './IRScorePanel';
import { IrDisputeActionCell, type IrDisputeActionState } from './IrDisputeActionCell';

/** An IR agent's own chats. The table is the shared ChatQueue; this page loads the agent's data and lets them raise or withdraw a dispute. */

interface DisputeRow {
  flagId: string;
  chatId: string;
  iqsScore: number | null;
  botIqsScore?: number | null;
  callIqsScore?: number | null;
  csatScore?: number | null;
  disposition?: string;
  subDisposition?: string;
  closedAt: string;
  status: string;
  raisedByRole?: 'ir' | 'tl' | string;
  raisedByName?: string;
  challengedParams: { param: string; note: string }[];
  agentNote: string;
  reviewNote: string;
  reviewedBy: string;
  reviewedAt: string;
  parameters: Record<string, any> | null;
  flaggedAt: string;
  originalScore?: number | null;
}

interface Props {
  agentName: string;
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

export default function MyQualityChatsPage({ agentName, initialTab: propInitialTab, mode = 'all', open }: Props) {
  const searchParams = useSearchParams();
  const targetChatId = searchParams.get('chatId') || searchParams.get('chat_id') || '';
  const queryInitialTab = searchParams.get('tab') as ('evaluated' | 'disputes' | 'reviewed') | null;
  const effectiveInitialTab = (open?.tab as typeof propInitialTab) || propInitialTab || queryInitialTab;

  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [activeTab, setActiveTab] = useState<'evaluated' | 'disputes' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : effectiveInitialTab && ['evaluated', 'disputes', 'reviewed'].includes(effectiveInitialTab)
        ? (mode === 'disputes-only' && effectiveInitialTab === 'evaluated' ? 'disputes' : effectiveInitialTab)
        : defaultTab
  );
  const [agentFilter, setAgentFilter] = useState<'all' | 'has_calls'>('all');

  // Evaluated Chats State
  const [entries, setEntries] = useState<IQSScoreEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [expandedEvalId, setExpandedEvalId] = useState<string | null>(open?.row ?? null);

  // Filters state for Evaluated Chats
  const [chatIdSearch, setChatIdSearch] = useState(open?.id ?? targetChatId);
  const [disposition, setDisposition] = useState('');
  const [subDisposition, setSubDisposition] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [csat, setCsat] = useState('');
  const [qualityParam, setQualityParam] = useState('');
  const [compliance, setCompliance] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');

  // Auto-expand target chat
  const autoExpandedRef = useRef(false);
  useEffect(() => {
    if (targetChatId && !autoExpandedRef.current && entries.length > 0) {
      const matching = entries.find(e => (e.id || '').toLowerCase().includes(targetChatId.toLowerCase()));
      if (matching) {
        setExpandedEvalId(matching.id);
        autoExpandedRef.current = true;
      }
    }
  }, [entries, targetChatId]);

  const [dispositions, setDispositions] = useState<string[]>([]);
  const [dispositionSubMap, setDispositionSubMap] = useState<Record<string, string[]>>({});

  const [totalEntries, setTotalEntries] = useState(0);
  const serverPaging = useServerPaging([agentFilter, chatIdSearch, disposition, subDisposition, dateFrom, dateTo, csat, qualityParam, compliance, iqsMin, iqsMax].join('|'));

  // Disputes state
  const [raisingChatId, setRaisingChatId] = useState<string | null>(null);
  const [pendingDisputes, setPendingDisputes] = useState<DisputeRow[]>([]);
  const [reviewedDisputes, setReviewedDisputes] = useState<DisputeRow[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingReviewed, setLoadingReviewed] = useState(true);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(open?.row ?? null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Disputes filter state
  const [pendingSearch, setPendingSearch] = useState(open?.id ?? '');
  const [pendingFromFilter, setPendingFromFilter] = useState('');
  const [pendingToFilter, setPendingToFilter] = useState('');

  const [reviewedSearch, setReviewedSearch] = useState(open?.id ?? '');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [reviewedFromFilter, setReviewedFromFilter] = useState('');
  const [reviewedToFilter, setReviewedToFilter] = useState('');

  const inRange = (iso: string | undefined, from: string, to: string) => {
    const d = iso ? iso.substring(0, 10) : '';
    return (!from || d >= from) && (!to || d <= to);
  };
  const hasId = (row: DisputeRow, q: string) => (row.chatId || '').toLowerCase().includes(q.trim().toLowerCase());
  const filteredPendingDisputes = pendingDisputes.filter(row => hasId(row, pendingSearch) && inRange(row.flaggedAt, pendingFromFilter, pendingToFilter));
  const filteredReviewedDisputes = reviewedDisputes.filter(row =>
    hasId(row, reviewedSearch)
    && (!reviewedOutcomeFilter || disputeOutcome(row) === reviewedOutcomeFilter)
    && inRange(row.reviewedAt || row.flaggedAt, reviewedFromFilter, reviewedToFilter));

  // ── Fetch Evaluated Chats ──────────────────────────────────────────────────

  // silent = background refresh: keep rows mounted so an open dispute form isn't unmounted (and its typed text lost)
  const fetchEvaluatedChats = useCallback(async (silent = false) => {
    if (!silent) setLoadingEntries(true);
    try {
      const p = new URLSearchParams({
        agent: agentName,
        page: String(serverPaging.page - 1), // this API counts pages from 0
        limit: String(serverPaging.pageSize),
        skipStats: '1',
      });
      if (chatIdSearch) p.set('chatId', chatIdSearch);
      if (disposition) p.set('tag', disposition);
      if (subDisposition) p.set('subTag', subDisposition);
      if (dateFrom) p.set('dateFrom', dateFrom);
      if (dateTo) p.set('dateTo', dateTo);
      if (csat) p.set('csat', csat);
      if (compliance) p.set('compliance', compliance);
      if (iqsMin) p.set('minScore', iqsMin);
      if (iqsMax) p.set('maxScore', iqsMax);
      if (agentFilter === 'has_calls') p.set('type', 'has_calls');

      const res = await fetch(`/api/quality/scores?${p}`);
      if (!res.ok) throw new Error('Fetch failed');
      const data = await res.json();
      let rows: IQSScoreEntry[] = Array.isArray(data.entries) ? data.entries : [];
      if (qualityParam) {
        rows = rows.filter((e) => e.scores?.[qualityParam] === 'No');
      }
      setEntries(rows);
      setTotalEntries(data.total ?? rows.length);
      if (data.availableDispositions) setDispositions(data.availableDispositions);
      if (data.dispositionSubMap) setDispositionSubMap(data.dispositionSubMap);
    } catch {
      if (!silent) { setEntries([]); setTotalEntries(0); }
    } finally {
      setLoadingEntries(false);
    }
  }, [agentName, serverPaging.page, serverPaging.pageSize, chatIdSearch, disposition, subDisposition, dateFrom, dateTo, csat, compliance, qualityParam, iqsMin, iqsMax, agentFilter]);

  useEffect(() => {
    fetchEvaluatedChats();
  }, [fetchEvaluatedChats]);

  // ── Fetch Disputes ─────────────────────────────────────────────────────────

  const fetchDisputes = useCallback(async (silent = false) => {
    if (!silent) { setLoadingPending(true); setLoadingReviewed(true); }
    try {
      const [pRes, rRes] = await Promise.all([
        fetch('/api/ir/disputes?status=pending&type=chats'),
        fetch('/api/ir/disputes?status=resolved&type=chats'),
      ]);
      const [pData, rData] = await Promise.all([pRes.json(), rRes.json()]);
      setPendingDisputes(Array.isArray(pData.disputes) ? pData.disputes.filter((d: any) => !d.callId && !d.messageId) : []);
      setReviewedDisputes(Array.isArray(rData.disputes) ? rData.disputes.filter((d: any) => !d.callId && !d.messageId) : []);
    } catch {
      if (!silent) { setPendingDisputes([]); setReviewedDisputes([]); }
    } finally {
      setLoadingPending(false);
      setLoadingReviewed(false);
    }
  }, []);

  useEffect(() => {
    fetchDisputes();
  }, [fetchDisputes]);

  // Auto-refresh when tab regains focus or every 45s so IRs see QA updates without manual reload
  useEffect(() => {
    const handleFocus = () => {
      fetchEvaluatedChats(true);
      fetchDisputes(true);
    };
    window.addEventListener('focus', handleFocus);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchEvaluatedChats(true);
        fetchDisputes(true);
      }
    }, 45000);
    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [fetchEvaluatedChats, fetchDisputes]);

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

  // Map of active/disputed flagIds by chatId
  const pendingChatIdMap = new Map(pendingDisputes.map((d) => [d.chatId, d]));
  const reviewedChatIdMap = new Map(reviewedDisputes.map((d) => [d.chatId, d]));

  const [sort, toggleSort] = useSort();

  const evaluatedRows: ChatRow<IQSScoreEntry>[] = entries.map(e => {
    const reviewedFlag = reviewedChatIdMap.get(e.chatId);
    const state: IrDisputeActionState = pendingChatIdMap.has(e.chatId) ? 'pending'
      : reviewedFlag && isDisputeRejected(reviewedFlag.status, reviewedFlag.reviewNote, reviewedFlag.parameters) ? 'rejected'
      : reviewedFlag || e.updatedBy ? 'reviewed' : 'none';
    return {
      key: e.id, chatId: String(e.chatId ?? '').trim(), agentName: e.agentName || agentName, iqs: e.iqs ?? null, callIqs: e.callIqsScore ?? null, csat: e.csat, date: e.date, data: e,
      last: <IrDisputeActionCell state={state} onRaiseDispute={() => { setRaisingChatId(e.chatId); setExpandedEvalId(e.id); }} />,
    };
  });
  const disputeRow = (d: DisputeRow, reviewed: boolean): ChatRow<DisputeRow> => {
    const { old, updated } = reviewed ? scoreChange(d.originalScore, d.iqsScore) : { old: d.originalScore ?? d.iqsScore, updated: null };
    return {
      key: d.flagId, chatId: String(d.chatId ?? '').trim(), agentName, iqs: old, newIqs: updated, callIqs: d.callIqsScore ?? null,
      date: reviewed ? d.reviewedAt || d.flaggedAt : d.flaggedAt, reviewer: d.reviewedBy || 'QA', data: d,
      last: <DisputeStatusPill status={d.status} raisedByRole={d.raisedByRole} reviewNote={d.reviewNote} parameters={d.parameters} />,
    };
  };
  const pendingPaging = usePaging(sortChats(filteredPendingDisputes.map(d => disputeRow(d, false)), sort), `${pendingSearch}|${pendingFromFilter}|${pendingToFilter}`);
  const reviewedPaging = usePaging(sortChats(filteredReviewedDisputes.map(d => disputeRow(d, true)), sort), `${reviewedSearch}|${reviewedOutcomeFilter}|${reviewedFromFilter}|${reviewedToFilter}`);

  const openDispute = (d: DisputeRow, mode: 'pending' | 'reviewed', colSpan: number) => (
    <IRScorePanel
      chatId={d.chatId}
      agentName={agentName}
      iqsScore={d.iqsScore}
      botIqsScore={d.botIqsScore}
      closedAt={d.closedAt}
      parameters={d.parameters}
      gates={(d as any).gates}
      mode={mode}
      challengedParams={d.challengedParams}
      reviewNote={d.reviewNote}
      reviewedBy={mode === 'reviewed' ? d.reviewedBy : undefined}
      reviewedAt={mode === 'reviewed' ? d.reviewedAt : undefined}
      flagStatus={d.status}
      originalScore={d.originalScore}
      colSpan={colSpan}
      onClose={() => setExpandedDisputeId(null)}
      thread={
        <ChatDisputeThread
          challengedParams={d.challengedParams}
          flagId={d.flagId}
          agentNote={d.agentNote}
          reviewNote={d.reviewNote}
          agentName={agentName}
          raisedByRole={d.raisedByRole || 'agent'}
          raisedByName={d.raisedByName || agentName}
          reviewedBy={d.reviewedBy}
          reviewerRole={d.status === 'tl_resolved' ? 'tl' : 'quality'}
          flaggedAt={d.flaggedAt}
          reviewedAt={d.reviewedAt}
        >
          {(d.status === 'pending' || d.status === 'ir_pending_tl') && (
            <button type="button" className="ui-btn ui-btn-sm self-end" disabled={cancellingId === d.flagId} onClick={() => cancelDispute(d.flagId)}>
              {cancellingId === d.flagId ? 'Cancelling…' : 'Cancel'}
            </button>
          )}
        </ChatDisputeThread>
      }
    />
  );

  const subDispositions = (disposition && dispositionSubMap[disposition]) || [];
  const options = (first: string, values: string[]) => [{ value: '', label: first }, ...values.map(v => ({ value: v, label: v }))];

  return (
    <div>
      <div className="dup-title" style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
          {mode === 'disputes-only' ? 'Chat Disputes' : 'My Quality Chats'}
        </h1>
      </div>

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={activeTab === 'evaluated'} onClick={() => setActiveTab('evaluated')} count={totalEntries}>Evaluated Chats</QueueTab>}
        <QueueTab active={activeTab === 'disputes'} onClick={() => setActiveTab('disputes')} count={filteredPendingDisputes.length}>Disputes Raised</QueueTab>
        <QueueTab active={activeTab === 'reviewed'} onClick={() => setActiveTab('reviewed')} count={filteredReviewedDisputes.length}>Reviewed Disputes</QueueTab>
      </>)}>
        {activeTab === 'evaluated' && (
          <ChatQueue
            view="evaluated"
            loading={loadingEntries}
            loadingLabel="Loading evaluated chats"
            emptyText="No evaluated chats found"
            dateHead="Date"
            filters={{
              leading: <AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as 'all' | 'has_calls')} options={[{ value: 'all', label: 'All Interactions' }, { value: 'has_calls', label: 'Has Calls' }]} />,
              items: [
                listItem('Disposition', disposition, options('All', dispositions), v => { setDisposition(v); setSubDisposition(''); }),
                ...(subDispositions.length > 0 ? [listItem('Sub-disposition', subDisposition, options('All', subDispositions), setSubDisposition)] : []),
                rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
                listItem('CSAT', csat, [{ value: '', label: 'All' }, ...CSAT_OPTIONS], setCsat),
                listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
                listItem('Failed check', qualityParam, [{ value: '', label: 'Any' }, ...Object.entries(PARAM_NAMES).map(([value, label]) => ({ value, label }))], setQualityParam),
                dateItem(dateFrom, dateTo, (f, t) => { setDateFrom(f); setDateTo(t); }),
              ],
              onReset: () => { setChatIdSearch(''); setDisposition(''); setSubDisposition(''); setDateFrom(''); setDateTo(''); setCsat(''); setQualityParam(''); setCompliance(''); setIqsMin(''); setIqsMax(''); },
              search: chatIdSearch, onSearch: setChatIdSearch, placeholder: 'Search ID, phone or email…',
            }}
            paging={{ ...serverPaging, pageItems: sortChats(evaluatedRows, sort), pages: serverPaging.pageCount(totalEntries), total: totalEntries }}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedEvalId}
            onOpen={id => { setExpandedEvalId(id); setRaisingChatId(null); }}
          >
            {({ data: e }, colSpan) => {
              const pendingFlag = pendingChatIdMap.get(e.chatId);
              const reviewedFlag = reviewedChatIdMap.get(e.chatId);
              return (
                <IRScorePanel
                  chatId={e.chatId}
                  agentName={e.agentName || agentName}
                  iqsScore={e.iqs}
                  botIqsScore={e.botIqsScore}
                  closedAt={e.date || e.scoredAt || ''}
                  parameters={buildParams(e)}
                  gates={(e as any).gates}
                  mode={pendingFlag ? 'pending' : reviewedFlag || e.updatedBy ? 'reviewed' : 'evaluated'}
                  flagStatus={pendingFlag?.status || reviewedFlag?.status}
                  reviewedBy={e.updatedBy || reviewedFlag?.reviewedBy}
                  reviewNote={e.reviewNote || reviewedFlag?.reviewNote}
                  reviewedAt={e.updatedAt || reviewedFlag?.reviewedAt}
                  challengedParams={reviewedFlag?.challengedParams || pendingFlag?.challengedParams || []}
                  originalScore={pendingFlag?.originalScore ?? reviewedFlag?.originalScore}
                  disputing={raisingChatId === e.chatId}
                  onCancelDispute={() => setRaisingChatId(null)}
                  colSpan={colSpan}
                  onClose={() => { setExpandedEvalId(null); setRaisingChatId(null); }}
                  onDisputeRaised={() => { setRaisingChatId(null); fetchDisputes(); fetchEvaluatedChats(); }}
                />
              );
            }}
          </ChatQueue>
        )}

        {activeTab === 'disputes' && (
          <ChatQueue
            view="raised"
            loading={loadingPending}
            loadingLabel="Loading raised disputes"
            emptyText="No pending disputes raised"
            dateHead="Raised"
            filters={{
              items: [dateItem(pendingFromFilter, pendingToFilter, (f, t) => { setPendingFromFilter(f); setPendingToFilter(t); })],
              onReset: () => { setPendingSearch(''); setPendingFromFilter(''); setPendingToFilter(''); },
              search: pendingSearch, onSearch: setPendingSearch,
            }}
            paging={pendingPaging}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedDisputeId}
            onOpen={setExpandedDisputeId}
          >
            {(row, colSpan) => openDispute(row.data, 'pending', colSpan)}
          </ChatQueue>
        )}

        {activeTab === 'reviewed' && (
          <ChatQueue
            view="reviewed"
            loading={loadingReviewed}
            loadingLabel="Loading reviewed disputes"
            emptyText="No reviewed disputes found"
            dateHead="Reviewed"
            reviewer
            filters={{
              items: [
                listItem('Outcome', reviewedOutcomeFilter, [{ value: '', label: 'All' }, ...Object.entries(DISPUTE_OUTCOMES).map(([value, label]) => ({ value, label }))], setReviewedOutcomeFilter),
                dateItem(reviewedFromFilter, reviewedToFilter, (f, t) => { setReviewedFromFilter(f); setReviewedToFilter(t); }),
              ],
              onReset: () => { setReviewedSearch(''); setReviewedOutcomeFilter(''); setReviewedFromFilter(''); setReviewedToFilter(''); },
              search: reviewedSearch, onSearch: setReviewedSearch,
            }}
            paging={reviewedPaging}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedDisputeId}
            onOpen={setExpandedDisputeId}
          >
            {(row, colSpan) => openDispute(row.data, 'reviewed', colSpan)}
          </ChatQueue>
        )}
      </QueueTabs>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function buildParams(e: IQSScoreEntry): Record<string, any> {
  if (e.parameters && Object.keys(e.parameters).length > 0) {
    return e.parameters;
  }
  const out: Record<string, { score: boolean | number | null; reasoning: string }> = {};
  for (const [k, v] of Object.entries(e.scores || {})) {
    // Keep 0.5 distinct — IRScorePanel renders it as 'Half', not NA.
    out[k] = { score: v === 'Yes' ? true : v === 'No' ? false : v === 'Half' ? 0.5 : null, reasoning: e.reasoning?.[k] || '' };
  }
  return out;
}
