'use client';

import type { OpenTarget } from '@/lib/quality-search';
import { useState, useEffect, useCallback } from 'react';
import { isJunkDisposition } from '@/lib/quality';
import { scoreChange } from '@/lib/score-change';
import { matchesCallSearch } from '@/lib/call-search';
import { dateItem, listItem, rangeItem, textItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import CallQueue, { sortCalls, type CallRow } from '@/components/quality/CallQueue';
import CallEvalPanel, { PARAM_NAMES } from '@/components/quality/CallEvalPanel';
import { DISPUTE_OUTCOMES, DisputeStatusPill, disputeOutcome, isDisputeRejected } from '@/components/quality/DisputeStatus';
import { usePaging, useServerPaging } from '@/components/quality/TablePaging';
import { useSort } from '@/components/quality/sort';
import { IrDisputeActionCell, type IrDisputeActionState } from './IrDisputeActionCell';
import { IrDisputeComposeBox } from './IrDisputeBlocks';

/** An IR agent's own calls. The table is the shared CallQueue; this page loads the agent's data and lets them raise or withdraw a dispute. */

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
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

export default function MyQualityCallsPage({ agentName, initialTab: propInitialTab = 'evaluated', mode = 'all', open }: Props) {
  const initialTab = (open?.tab as typeof propInitialTab) || propInitialTab;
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
  const [expandedCallId, setExpandedCallId] = useState<string | null>(open?.row ?? null);

  // Filters state
  const [search, setSearch] = useState(open?.id ?? '');
  const [disposition, setDisposition] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [compliance, setCompliance] = useState('');
  const [qualityParam, setQualityParam] = useState('');

  const [totalEntries, setTotalEntries] = useState(0);
  const serverPaging = useServerPaging([search, disposition, dateFrom, dateTo, iqsMin, iqsMax, compliance, qualityParam].join('|'));

  // Disputes state
  const [pendingDisputes, setPendingDisputes] = useState<DisputeRow[]>([]);
  const [reviewedDisputes, setReviewedDisputes] = useState<DisputeRow[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingReviewed, setLoadingReviewed] = useState(true);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(open?.row ?? null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Filter state for Disputes
  const [pendingSearch, setPendingSearch] = useState(open?.id ?? '');
  const [pendingFromFilter, setPendingFromFilter] = useState('');
  const [pendingToFilter, setPendingToFilter] = useState('');

  const [reviewedSearch, setReviewedSearch] = useState(open?.id ?? '');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [reviewedFromFilter, setReviewedFromFilter] = useState('');
  const [reviewedToFilter, setReviewedToFilter] = useState('');


  // Raise Dispute Form state for expanded evaluated call
  const [raisingForCallId, setRaisingForCallId] = useState<string | null>(null);
  const [selectedParams, setSelectedParams] = useState<Set<string>>(new Set());
  const [agentDisputeNote, setAgentDisputeNote] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  /** Opens (or, with null, closes) the dispute form. It always starts empty, so nothing ticked for one call is sent for another. */
  const startRaising = (callId: string | null) => { setRaisingForCallId(callId); setSelectedParams(new Set()); setAgentDisputeNote(''); };

  // Fetch Evaluated Calls
  const fetchEvaluatedCalls = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const p = new URLSearchParams({
        agent: agentName,
        page: String(serverPaging.page - 1), // this API counts pages from 0
        limit: String(serverPaging.pageSize),
      });
      if (search) p.set('q', search);
      if (disposition) p.set('tag', disposition);
      if (dateFrom) p.set('dateFrom', dateFrom);
      if (dateTo) p.set('dateTo', dateTo);
      if (iqsMin) p.set('minScore', iqsMin);
      if (iqsMax) p.set('maxScore', iqsMax);
      if (compliance) p.set('compliance', compliance);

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
  }, [agentName, serverPaging.page, serverPaging.pageSize, search, disposition, dateFrom, dateTo, iqsMin, iqsMax, compliance, qualityParam]);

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
    const challenged = [...selectedParams].map(param => ({ param, note: '' }));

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
        startRaising(null);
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

  // Filter disputes
  const inRange = (iso: string | undefined, from: string, to: string) => {
    const d = iso ? iso.substring(0, 10) : '';
    return (!from || d >= from) && (!to || d <= to);
  };
  const filteredPendingDisputes = pendingDisputes.filter(row =>
    matchesCallSearch(pendingSearch, row.callId || row.chatId, row.mobileNumber) && inRange(row.flaggedAt, pendingFromFilter, pendingToFilter));
  const filteredReviewedDisputes = reviewedDisputes.filter(row =>
    matchesCallSearch(reviewedSearch, row.callId || row.chatId, row.mobileNumber)
    && (!reviewedOutcomeFilter || disputeOutcome(row) === reviewedOutcomeFilter)
    && inRange(row.reviewedAt || row.flaggedAt, reviewedFromFilter, reviewedToFilter));

  const [sort, toggleSort] = useSort();
  const pendingOf = (c: CallScoreEntry) => pendingCallIdMap.get(c.callId) || (c.chatId ? pendingCallIdMap.get(c.chatId) : undefined);
  const reviewedOf = (c: CallScoreEntry) => reviewedCallIdMap.get(c.callId) || (c.chatId ? reviewedCallIdMap.get(c.chatId) : undefined);

  const evaluatedRows: CallRow<CallScoreEntry>[] = entries.map(c => {
    const reviewed = reviewedOf(c);
    const state: IrDisputeActionState = pendingOf(c) ? 'pending'
      : !reviewed ? 'none'
      : isDisputeRejected(reviewed.status, reviewed.reviewNote, reviewed.parameters) ? 'rejected' : 'reviewed';
    return {
      key: c.callId, callId: c.callId, chatId: c.chatId, disposition: c.disposition, mobile: c.mobileNumber,
      iqs: isJunkDisposition(c.disposition, c.subDisposition) ? null : c.iqs, date: c.calledAt || c.date, data: c,
      last: <IrDisputeActionCell state={state} onRaiseDispute={() => { setExpandedCallId(c.callId); startRaising(c.callId); }} />,
    };
  });
  const disputeRow = (d: DisputeRow, reviewed: boolean): CallRow<DisputeRow> => {
    const final = d.callIqsScore ?? d.iqsScore;
    const { old, updated } = scoreChange(d.originalScore, final);
    return {
      key: d.flagId, callId: d.callId || d.chatId, chatId: d.chatId, mobile: d.mobileNumber, date: d.closedAt, reviewedAt: d.reviewedAt, status: d.status, data: d,
      ...(reviewed ? { iqs: old, newIqs: updated } : { iqs: final, wasIqs: final != null && d.originalScore !== final ? d.originalScore : null }),
      last: <DisputeStatusPill status={d.status} raisedByRole={d.raisedByRole} reviewNote={d.reviewNote} parameters={d.parameters} />,
    };
  };
  const pendingPaging = usePaging(sortCalls(filteredPendingDisputes.map(d => disputeRow(d, false)), sort), `${pendingSearch}|${pendingFromFilter}|${pendingToFilter}`);
  const reviewedPaging = usePaging(sortCalls(filteredReviewedDisputes.map(d => disputeRow(d, true)), sort), `${reviewedSearch}|${reviewedOutcomeFilter}|${reviewedFromFilter}|${reviewedToFilter}`);

  const openDispute = ({ data: d, callId }: CallRow<DisputeRow>, colSpan: number) => (
    <CallEvalPanel
      callId={callId}
      chatId={d.chatId}
      agentName={d.agentName || agentName}
      iqsScore={d.callIqsScore ?? d.iqsScore ?? 0}
      calledAt={d.closedAt}
      disposition={d.disposition}
      gates={d.gates || d.parameters?.gates}
      iqsScores={d.parameters || {}}
      mode="view"
      hideBorderline
      dispute={d}
      onDone={() => fetchDisputes()}
      onClose={() => setExpandedDisputeId(null)}
      colSpan={colSpan}
      disputeActions={(d.status === 'pending' || d.status === 'ir_pending_tl') && (
        <button type="button" className="ui-btn ui-btn-sm self-end" disabled={cancellingId === d.flagId} onClick={() => cancelDispute(d.flagId)}>
          {cancellingId === d.flagId ? 'Cancelling…' : 'Cancel'}
        </button>
      )}
    />
  );

  return (
    <div>
      <div className="dup-title" style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
          {mode === 'disputes-only' ? 'Call Disputes' : 'My Quality Calls'}
        </h1>
      </div>

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={activeTab === 'evaluated'} onClick={() => setActiveTab('evaluated')} count={totalEntries}>Evaluated Calls</QueueTab>}
        <QueueTab active={activeTab === 'disputes'} onClick={() => setActiveTab('disputes')} count={filteredPendingDisputes.length}>Disputes Raised</QueueTab>
        <QueueTab active={activeTab === 'reviewed'} onClick={() => setActiveTab('reviewed')} count={filteredReviewedDisputes.length}>Reviewed Disputes</QueueTab>
      </>)}>
        {activeTab === 'evaluated' && (
          <CallQueue
            view="evaluated"
            loading={loadingEntries}
            loadingLabel="Loading evaluated calls"
            emptyText="No evaluated calls found"
            dateHead="Date"
            filters={{
              items: [
                textItem('Disposition', disposition, setDisposition, 'Disposition…'),
                listItem('Failed check', qualityParam, [{ value: '', label: 'Any' }, ...Object.entries(PARAM_NAMES).map(([value, label]) => ({ value, label }))], setQualityParam),
                rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
                dateItem(dateFrom, dateTo, (f, t) => { setDateFrom(f); setDateTo(t); }),
                listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
              ],
              onReset: () => { setSearch(''); setDisposition(''); setDateFrom(''); setDateTo(''); setQualityParam(''); setIqsMin(''); setIqsMax(''); setCompliance(''); },
              search, onSearch: setSearch,
            }}
            paging={{ ...serverPaging, pageItems: sortCalls(evaluatedRows, sort), pages: serverPaging.pageCount(totalEntries), total: totalEntries }}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedCallId}
            onOpen={id => { setExpandedCallId(id); startRaising(null); }}
          >
            {({ data: call }, colSpan) => (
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
                onClose={() => { setExpandedCallId(null); startRaising(null); }}
                mobileNumber={call.mobileNumber}
                durationSeconds={call.durationSeconds}
                colSpan={colSpan}
                rightPanelSlot={raisingForCallId === call.callId && !pendingOf(call) && !reviewedOf(call) ? (
                  <IrDisputeComposeBox
                    selectedCount={selectedParams.size}
                    note={agentDisputeNote}
                    onNoteChange={setAgentDisputeNote}
                    onCancel={() => startRaising(null)}
                    onSubmit={() => handleRaiseDisputeSubmit(call.callId, call.chatId)}
                    submitting={submittingDispute}
                    paramOptions={Object.entries(PARAM_NAMES).map(([key, label]) => ({ key, label, score: String(call.scores?.[key] ?? 'NA') }))}
                    selectedKeys={selectedParams}
                    onToggleParam={key => setSelectedParams(prev => {
                      const next = new Set(prev);
                      if (!next.delete(key)) next.add(key);
                      return next;
                    })}
                  />
                ) : undefined}
              />
            )}
          </CallQueue>
        )}

        {activeTab === 'disputes' && (
          <CallQueue
            view="raised"
            loading={loadingPending}
            loadingLabel="Loading raised disputes"
            emptyText="No pending call disputes found"
            dateHead="Date"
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
            {openDispute}
          </CallQueue>
        )}

        {activeTab === 'reviewed' && (
          <CallQueue
            view="reviewed"
            loading={loadingReviewed}
            loadingLabel="Loading reviewed disputes"
            emptyText="No reviewed call disputes found"
            dateHead="Date"
            reviewed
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
            {openDispute}
          </CallQueue>
        )}
      </QueueTabs>
    </div>
  );
}
