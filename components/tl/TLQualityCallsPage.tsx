'use client';

import type { OpenTarget } from '@/lib/quality-search';
import { useState, useEffect, useCallback } from 'react';
import type { TLDisputeRow } from '@/app/api/cx/tl/disputes/route';
import { isJunkDisposition } from '@/lib/quality';
import { scoreChange } from '@/lib/score-change';
import { matchesCallSearch } from '@/lib/call-search';
import { agentItem, dateItem, listItem, rangeItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import CallQueue, { sortCalls, type CallRow } from '@/components/quality/CallQueue';
import CallEvalPanel from '@/components/quality/CallEvalPanel';
import { DISPUTE_OUTCOMES, DisputeStatusPill, disputeOutcome } from '@/components/quality/DisputeStatus';
import { usePaging, useServerPaging } from '@/components/quality/TablePaging';
import { useSort } from '@/components/quality/sort';

/** A team lead's calls and disputes. The table is the shared CallQueue; this page loads the team's data and offers override, resolve and forward. */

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
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

export default function TLQualityCallsPage({ initialTab, mode = 'all', hideHeader = false, open }: TLQualityCallsProps = {}) {
  const propInitialTab = (open?.tab as typeof initialTab) || initialTab;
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
  const [expandedCallId, setExpandedCallId] = useState<string | null>(open?.row ?? null);

  // Filters State for Evaluated Calls
  const [search, setSearch] = useState(open?.id ?? '');
  const [agentFilter, setAgentFilter] = useState('');
  const [agentsList, setAgentsList] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [compliance, setCompliance] = useState('');
  const [disputeFilter, setDisputeFilter] = useState('');
  const [totalEntries, setTotalEntries] = useState(0);
  const serverPaging = useServerPaging([search, agentFilter, dateFrom, dateTo, iqsMin, iqsMax, compliance, disputeFilter].join('|'));

  // Disputes State
  const [pendingDisputes, setPendingDisputes] = useState<TLDisputeRow[]>([]);
  const [reviewedDisputes, setReviewedDisputes] = useState<TLDisputeRow[]>([]);
  const [mappedDisputeAgents, setMappedDisputeAgents] = useState<string[]>([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingReviewed, setLoadingReviewed] = useState(true);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(open?.row ?? null);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // 'tl': this TL resolves IR disputes by updating the scores in the panel (no Forward to QA). 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);

  // Filter state for Disputes
  const [pendingAgentFilter, setPendingAgentFilter] = useState('');
  const [pendingSearch, setPendingSearch] = useState(open?.id ?? '');
  const [pendingFromFilter, setPendingFromFilter] = useState('');
  const [pendingToFilter, setPendingToFilter] = useState('');

  const [reviewedSearch, setReviewedSearch] = useState(open?.id ?? '');
  const [reviewedAgentFilter, setReviewedAgentFilter] = useState('');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [reviewedFromFilter, setReviewedFromFilter] = useState('');
  const [reviewedToFilter, setReviewedToFilter] = useState('');

  // Fetch Evaluated Calls
  const fetchEvaluatedCalls = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const p = new URLSearchParams({ page: String(serverPaging.page - 1), limit: String(serverPaging.pageSize) });
      if (search.trim()) p.set('q', search.trim());
      if (agentFilter) p.set('agent', agentFilter);
      if (dateFrom) p.set('dateFrom', dateFrom);
      if (dateTo) p.set('dateTo', dateTo);
      if (iqsMin) p.set('minScore', iqsMin);
      if (iqsMax) p.set('maxScore', iqsMax);
      if (compliance) p.set('compliance', compliance);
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
  }, [search, agentFilter, dateFrom, dateTo, iqsMin, iqsMax, compliance, disputeFilter, serverPaging.page, serverPaging.pageSize]);

  useEffect(() => {
    fetchEvaluatedCalls();
  }, [fetchEvaluatedCalls]);

  // Fetch Disputes
  const fetchDisputes = useCallback(async ({ q = '', silent = false } = {}) => {
    if (!silent) { setLoadingPending(true); setLoadingReviewed(true); }
    const only = q && `&q=${encodeURIComponent(q)}`;
    try {
      const [pRes, rRes] = await Promise.all([
        fetch(`/api/cx/tl/disputes?status=pending&type=calls${only}`),
        fetch(`/api/cx/tl/disputes?status=resolved&type=calls${only}`),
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
      if (!silent) { setPendingDisputes([]); setReviewedDisputes([]); }
    } finally {
      setLoadingPending(false);
      setLoadingReviewed(false);
    }
  }, []);

  // The whole list is slow to load, so an item chosen in the search is loaded first and the rest follows behind it.
  const openId = open?.id;
  useEffect(() => {
    (async () => { if (openId) await fetchDisputes({ q: openId }); await fetchDisputes({ silent: Boolean(openId) }); })();
  }, [fetchDisputes, openId]);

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

  // Filter disputes
  const inRange = (iso: string | undefined, from: string, to: string) => {
    const d = iso ? iso.substring(0, 10) : '';
    return (!from || d >= from) && (!to || d <= to);
  };
  const filteredPendingDisputes = pendingDisputes.filter(d =>
    (!pendingAgentFilter || d.agentName === pendingAgentFilter)
    && matchesCallSearch(pendingSearch, d.callId || d.chatId, d.mobileNumber)
    && inRange(d.raisedAt, pendingFromFilter, pendingToFilter));
  const filteredReviewedDisputes = reviewedDisputes.filter(d =>
    (!reviewedAgentFilter || d.agentName === reviewedAgentFilter)
    && matchesCallSearch(reviewedSearch, d.callId || d.chatId, d.mobileNumber)
    && (!reviewedOutcomeFilter || disputeOutcome(d) === reviewedOutcomeFilter)
    && inRange(d.raisedAt, reviewedFromFilter, reviewedToFilter));
  const agentsIn = (list: TLDisputeRow[]) => [...new Set([...mappedDisputeAgents, ...list.map(d => d.agentName)].filter(Boolean))].sort();

  const [sort, toggleSort] = useSort();
  const evaluatedRows: CallRow<CallScoreEntry>[] = entries.map(c => ({
    key: c.callId, callId: c.callId, chatId: c.chatId, agentName: c.agentName, disposition: c.disposition, mobile: c.mobileNumber,
    iqs: isJunkDisposition(c.disposition, c.subDisposition) ? null : c.iqs, date: c.calledAt || c.date, data: c,
    last: c.disputeStatus ? <DisputeStatusPill status={c.disputeStatus} /> : null,
  }));
  const disputeRow = (d: TLDisputeRow, reviewed: boolean): CallRow<TLDisputeRow> => {
    const final = d.callIqsScore ?? d.iqsScore;
    // Junk calls are not scored, so a reviewed one has neither an old nor a new score.
    const { old, updated } = isJunkDisposition(d.disposition, d.subDisposition) ? { old: null, updated: null } : scoreChange(d.originalScore, final);
    return {
      key: d.flagId, callId: d.callId || d.chatId, chatId: d.chatId, agentName: d.agentName, mobile: d.mobileNumber, date: d.raisedAt, status: d.status, data: d,
      ...(reviewed ? { iqs: old, newIqs: updated } : { iqs: final }),
      last: <DisputeStatusPill status={d.status} raisedByRole={d.raisedByRole || d.raisedBy} reviewNote={d.reviewNote} parameters={d.parameters} />,
    };
  };
  const pendingPaging = usePaging(sortCalls(filteredPendingDisputes.map(d => disputeRow(d, false)), sort), `${pendingSearch}|${pendingAgentFilter}|${pendingFromFilter}|${pendingToFilter}`);
  const reviewedPaging = usePaging(sortCalls(filteredReviewedDisputes.map(d => disputeRow(d, true)), sort), `${reviewedSearch}|${reviewedAgentFilter}|${reviewedOutcomeFilter}|${reviewedFromFilter}|${reviewedToFilter}`);

  const openDispute = ({ data: d, callId }: CallRow<TLDisputeRow>, colSpan: number, pending: boolean) => {
    const resolvesHere = pending && ownerTl && d.raisedByRole !== 'tl';
    return (
      <CallEvalPanel
        callId={callId}
        chatId={d.chatId}
        agentName={d.agentName}
        iqsScore={d.callIqsScore ?? d.iqsScore ?? 0}
        calledAt={d.closedAt || d.raisedAt}
        disposition={d.disposition}
        gates={d.gates || d.parameters?.gates}
        iqsScores={d.parameters || {}}
        mode={resolvesHere ? 'resolve' : 'view'}
        dispute={d}
        onDone={() => fetchDisputes()}
        onClose={() => setExpandedDisputeId(null)}
        mobileNumber={d.mobileNumber}
        colSpan={colSpan}
        disputeActions={pending && !resolvesHere && (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="ui-btn" disabled={actioningId === d.flagId} onClick={() => handleResolveAtTLLevel(d.flagId)}>Resolve</button>
            <button type="button" className="ui-btn ui-btn-primary" disabled={actioningId === d.flagId} onClick={() => handleForwardToQA(d.flagId)}>
              {actioningId === d.flagId ? '…' : 'Forward to QA'}
            </button>
          </div>
        )}
      />
    );
  };

  return (
    <div>
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>Quality Calls</h1>
        </div>
      )}

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={activeTab === 'evaluated'} onClick={() => setActiveTab('evaluated')} count={totalEntries}>Evaluated Calls</QueueTab>}
        <QueueTab active={activeTab === 'disputes'} onClick={() => setActiveTab('disputes')} count={filteredPendingDisputes.length}>Disputes Raised</QueueTab>
        <QueueTab active={activeTab === 'reviewed'} onClick={() => setActiveTab('reviewed')} count={filteredReviewedDisputes.length}>Reviewed Disputes</QueueTab>
      </>)}>
        {activeTab === 'evaluated' && (
          <CallQueue
            view="evaluated"
            loading={loadingEntries}
            loadingLabel="Loading team evaluated calls"
            emptyText="No evaluated calls found for your team"
            dateHead="Date"
            agent
            filters={{
              items: [
                agentItem(agentFilter, agentsList, setAgentFilter),
                rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
                dateItem(dateFrom, dateTo, (f, t) => { setDateFrom(f); setDateTo(t); }),
                listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
                listItem('Disputes', disputeFilter, [{ value: '', label: 'All' }, { value: 'forwarded_to_tl', label: 'Disputed' }, { value: 'reviewed', label: 'Reviewed disputes' }, { value: 'none', label: 'No dispute' }], setDisputeFilter),
              ],
              onReset: () => { setSearch(''); setAgentFilter(''); setDateFrom(''); setDateTo(''); setIqsMin(''); setIqsMax(''); setCompliance(''); setDisputeFilter(''); },
              search, onSearch: setSearch,
            }}
            paging={{ ...serverPaging, pageItems: sortCalls(evaluatedRows, sort), pages: serverPaging.pageCount(totalEntries), total: totalEntries }}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedCallId}
            onOpen={setExpandedCallId}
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
                allowRaiseDispute={false}
                allowOverride={!['pending', 'ir_pending_tl', 'tl_forwarded'].includes(call.disputeStatus ?? '')}
                onDone={() => { setExpandedCallId(null); fetchEvaluatedCalls(); }}
                onClose={() => setExpandedCallId(null)}
                mobileNumber={call.mobileNumber}
                durationSeconds={call.durationSeconds}
                colSpan={colSpan}
              />
            )}
          </CallQueue>
        )}

        {activeTab === 'disputes' && (
          <CallQueue
            view="raised"
            loading={loadingPending}
            loadingLabel="Loading raised call disputes"
            emptyText="No pending call disputes raised for your team"
            notice={actionError && <div role="alert" style={{ padding: '10px 16px', fontSize: 13, color: 'var(--fail)', background: 'var(--fail-soft)', borderBottom: '1px solid var(--qa-border)' }}>{actionError}</div>}
            dateHead="Raised"
            agent
            filters={{
              items: [
                agentItem(pendingAgentFilter, agentsIn(pendingDisputes), setPendingAgentFilter),
                dateItem(pendingFromFilter, pendingToFilter, (f, t) => { setPendingFromFilter(f); setPendingToFilter(t); }),
              ],
              onReset: () => { setPendingSearch(''); setPendingAgentFilter(''); setPendingFromFilter(''); setPendingToFilter(''); },
              search: pendingSearch, onSearch: setPendingSearch,
            }}
            paging={pendingPaging}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedDisputeId}
            onOpen={setExpandedDisputeId}
          >
            {(row, colSpan) => openDispute(row, colSpan, true)}
          </CallQueue>
        )}

        {activeTab === 'reviewed' && (
          <CallQueue
            view="reviewed"
            loading={loadingReviewed}
            loadingLabel="Loading reviewed call disputes"
            emptyText="No reviewed call disputes found for your team"
            dateHead="Raised"
            agent
            filters={{
              items: [
                agentItem(reviewedAgentFilter, agentsIn(reviewedDisputes), setReviewedAgentFilter),
                listItem('Outcome', reviewedOutcomeFilter, [{ value: '', label: 'All' }, ...Object.entries(DISPUTE_OUTCOMES).map(([value, label]) => ({ value, label }))], setReviewedOutcomeFilter),
                dateItem(reviewedFromFilter, reviewedToFilter, (f, t) => { setReviewedFromFilter(f); setReviewedToFilter(t); }),
              ],
              onReset: () => { setReviewedSearch(''); setReviewedAgentFilter(''); setReviewedOutcomeFilter(''); setReviewedFromFilter(''); setReviewedToFilter(''); },
              search: reviewedSearch, onSearch: setReviewedSearch,
            }}
            paging={reviewedPaging}
            sort={sort}
            onSort={toggleSort}
            openKey={expandedDisputeId}
            onOpen={setExpandedDisputeId}
          >
            {(row, colSpan) => openDispute(row, colSpan, false)}
          </CallQueue>
        )}
      </QueueTabs>
    </div>
  );
}
