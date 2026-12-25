'use client';

import type { OpenTarget } from '@/lib/quality-search';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import type { TLChatRow } from '@/app/api/cx/tl/chats/route';
import type { TLDisputeRow } from '@/app/api/cx/tl/disputes/route';
import { isJunkDisposition } from '@/lib/quality';
import { scoreChange } from '@/lib/score-change';
import { agentItem, dateItem, listItem, multiItem, rangeItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import ChatQueue, { ChatDisputeThread, sortChats, type ChatRow } from '@/components/quality/ChatQueue';
import { DISPUTE_OUTCOMES, DisputeStatusPill, disputeOutcome } from '@/components/quality/DisputeStatus';
import EvalPanel from '@/components/quality/EvalPanel';
import { CSAT_OPTIONS } from '@/components/quality/csat';
import UISelect from '@/components/quality/UISelect';
import { usePaging, useServerPaging } from '@/components/quality/TablePaging';
import { useSort } from '@/components/quality/sort';

/** A team lead's chats and disputes. The table is the shared ChatQueue; this page loads the team's data and offers override, resolve and forward. */

function EvaluatedChatsSection({ onTotalChange, open }: { onTotalChange?: (count: number) => void; open?: OpenTarget }) {
  const searchParams = useSearchParams();
  const targetChatId = searchParams.get('chatId') || searchParams.get('chat_id') || '';

  const [chats, setChats] = useState<TLChatRow[]>([]);
  const [total, setTotal] = useState(0);
  const [agents, setAgents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(open?.row ?? null);

  // Filters
  const [chatIdSearch, setChatIdSearch] = useState(open?.id ?? targetChatId);
  const [agent, setAgent] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [csat, setCsat] = useState<string[]>([]);
  const [disputeFilter, setDisputeFilter] = useState('');
  const [compliance, setCompliance] = useState('');

  const serverPaging = useServerPaging([chatIdSearch, agent, from, to, iqsMin, iqsMax, csat.join(), disputeFilter, compliance].join('|'));
  const { page, pageSize } = serverPaging;

  // Auto-expand target chat
  const autoExpandedRef = useRef(false);
  useEffect(() => {
    if (targetChatId && !autoExpandedRef.current && chats.length > 0) {
      const matching = chats.find(c => c.chatId.toLowerCase().includes(targetChatId.toLowerCase()));
      if (matching) {
        setExpandedId(matching.chatId);
        autoExpandedRef.current = true;
      }
    }
  }, [chats, targetChatId]);

  const fetchChats = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(pageSize));
      if (chatIdSearch) params.set('chatId', chatIdSearch);
      if (agent) params.set('agent', agent);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (iqsMin) params.set('iqs_min', iqsMin);
      if (iqsMax) params.set('iqs_max', iqsMax);
      if (disputeFilter) params.set('dispute_status', disputeFilter);
      if (compliance) params.set('compliance', compliance);
      csat.forEach(v => params.append('csat', v));
      const res = await fetch(`/api/cx/tl/chats?${params}`);
      if (!res.ok) return;
      const data = await res.json();
      setChats(data.chats ?? []);
      const totalCount = data.total ?? 0;
      setTotal(totalCount);
      onTotalChange?.(totalCount);
      if (data.agents?.length) setAgents(data.agents);
    } finally {
      setLoading(false);
    }
  }, [chatIdSearch, agent, from, to, iqsMin, iqsMax, csat, disputeFilter, compliance, page, pageSize, onTotalChange]);

  useEffect(() => { fetchChats(); }, [fetchChats]);

  const [sort, toggleSort] = useSort();
  const rows: ChatRow<TLChatRow>[] = chats.map(c => {
    const junk = isJunkDisposition(c.disposition);
    return {
      key: c.chatId, chatId: String(c.chatId).trim(), agentName: c.agentName, iqs: junk ? null : c.iqsScore, callIqs: junk ? null : c.callIqsScore ?? null,
      callNote: c.callTranscriptStatus === 'transcribed' ? 'Transcribed' : c.callTranscriptStatus === 'pending' ? 'Pending' : undefined,
      csat: c.csatScore, data: c,
      last: c.disputeStatus ? <DisputeStatusPill status={c.disputeStatus} /> : null,
    };
  });

  return (
    <ChatQueue
      view="evaluated"
      loading={loading}
      loadingLabel="Loading team chats"
      emptyText="No evaluated chats found for your team"
      filters={{
        items: [
          ...(agents.length > 0 ? [agentItem(agent, agents, setAgent)] : []),
          rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
          multiItem('CSAT', csat, [...CSAT_OPTIONS], setCsat),
          dateItem(from, to, (f, t) => { setFrom(f); setTo(t); }),
          listItem('Compliance', compliance, [{ value: '', label: 'All' }, { value: 'failed', label: 'Failed' }], setCompliance),
          listItem('Disputes', disputeFilter, [{ value: '', label: 'All' }, { value: 'forwarded_to_tl', label: 'Disputed' }, { value: 'reviewed', label: 'Reviewed disputes' }, { value: 'none', label: 'No dispute' }], setDisputeFilter),
        ],
        onReset: () => { setChatIdSearch(''); setAgent(''); setFrom(''); setTo(''); setIqsMin(''); setIqsMax(''); setCsat([]); setDisputeFilter(''); setCompliance(''); },
        search: chatIdSearch, onSearch: setChatIdSearch,
      }}
      paging={{ ...serverPaging, pageItems: sortChats(rows, sort), pages: serverPaging.pageCount(total), total }}
      sort={sort}
      onSort={toggleSort}
      openKey={expandedId}
      onOpen={setExpandedId}
    >
      {({ data: chat }, colSpan) => (
        <EvalPanel
          chatId={chat.chatId}
          agentName={chat.agentName}
          iqsScore={chat.iqsScore ?? 0}
          closedAt={chat.closedAt}
          disposition={chat.disposition}
          parameters={chat.parameters}
          gates={(chat as any).gates}
          mobileNumber={chat.mobileNumber}
          mode="view"
          allowRaiseDispute={false}
          allowOverride={!['pending', 'ir_pending_tl', 'tl_forwarded'].includes(chat.disputeStatus ?? '')}
          onDisputeRaised={fetchChats}
          onDone={() => { setExpandedId(null); fetchChats(); }}
          onClose={() => setExpandedId(null)}
          colSpan={colSpan}
          conversationType={chat.conversationType}
        />
      )}
    </ChatQueue>
  );
}

// ─── Section — Disputes ────────────────────────────────────────────────────────
// 'pending': TL's actionable queue — the only action available is forwarding the
// dispute on to QA (TL has no scoring power, so there's no self-resolve option).
// 'resolved': read-only history of disputes already forwarded or given a final
// decision by QA.
function DisputesSection({ status, onTotalChange, open }: { status: 'pending' | 'resolved'; onTotalChange?: (count: number) => void; open?: OpenTarget }) {
  const openId = open?.id;
  const [disputes, setDisputes] = useState<TLDisputeRow[]>([]);
  const [mappedAgents, setMappedAgents] = useState<string[]>([]);
  const [definedTopics, setDefinedTopics] = useState<string[]>([]);
  const [topicPick, setTopicPick] = useState<Record<string, string>>({});
  // 'tl': this TL resolves IR disputes by updating the scores in the panel (no Forward to QA). 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(open?.row ?? null);
  const [actioning, setActioning] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Filters
  const [chatSearch, setChatSearch] = useState(open?.id ?? '');
  const [agentFilter, setAgentFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async (q = '') => {
      try {
        const res = await fetch(`/api/cx/tl/disputes?status=${status}&type=chats${q && `&q=${encodeURIComponent(q)}`}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) {
          const list = (data.disputes ?? []).filter((d: any) => !d.callId && !d.messageId);
          setDisputes(list);
          if (Array.isArray(data.availableAgents)) {
            setMappedAgents(data.availableAgents);
          }
          setDefinedTopics(data.definedDispositions ?? []);
          setOwnerTl(data.disputesOwner === 'tl');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    // The whole list is slow to load, so an item chosen in the search is loaded first and the rest follows behind it.
    (async () => { if (openId) await load(openId); if (!cancelled) await load(); })();
    return () => { cancelled = true; };
  }, [status, onTotalChange, openId]);

  const agents = Array.from(
    new Set([...mappedAgents, ...disputes.map(d => d.agentName)].filter(Boolean))
  ).sort();

  const filteredDisputes = disputes.filter(d => {
    const raised = d.raisedAt ? d.raisedAt.substring(0, 10) : '';
    return String(d.chatId).includes(chatSearch.trim())
      && (!agentFilter || d.agentName === agentFilter)
      && (!outcomeFilter || disputeOutcome(d) === outcomeFilter)
      && (!fromFilter || raised >= fromFilter)
      && (!toFilter || raised <= toFilter);
  });

  const reviewed = status !== 'pending';
  // Old and new score of a dispute; both hidden for junk chats, which are not scored.
  const scores = (d: TLDisputeRow) => isJunkDisposition(d.disposition) ? { old: null, updated: null }
    : reviewed ? scoreChange(d.originalScore, d.iqsScore) : { old: d.iqsScore ?? d.originalScore ?? null, updated: null };
  // The tab's count follows the list. (Not from inside the state updater: React does not allow that.)
  useEffect(() => { if (!loading) onTotalChange?.(disputes.length); }, [loading, disputes.length, onTotalChange]);
  const dropDispute = (flagId: string) => setDisputes(prev => prev.filter(d => d.flagId !== flagId));

  async function forwardToQA(flagId: string, disposition?: string) {
    setActioning(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, disposition }),
      });
      if (res.status === 422) {
        setActionError('Pick a topic for this chat first, so it goes to the QA responsible for it.');
      } else if (res.ok) {
        dropDispute(flagId);
      } else {
        setActionError('Could not forward that dispute. Please retry.');
      }
    } catch {
      setActionError('Could not forward that dispute. Please retry.');
    } finally {
      setActioning(null);
    }
  }

  async function resolveAtTLLevel(flagId: string) {
    const note = prompt('Enter a note explaining why this query was resolved at TL level:');
    if (note === null) return;
    setActioning(flagId);
    setActionError(null);
    try {
      const res = await fetch('/api/cx/tl/disputes/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flagId, reviewNote: note || 'Resolved query at TL level' }),
      });
      if (res.ok) {
        dropDispute(flagId);
      } else {
        setActionError('Could not resolve that dispute. Please retry.');
      }
    } catch {
      setActionError('Could not resolve that dispute. Please retry.');
    } finally {
      setActioning(null);
    }
  }

  const [sort, toggleSort] = useSort();
  const rows: ChatRow<TLDisputeRow>[] = filteredDisputes.map(d => {
    const junk = isJunkDisposition(d.disposition);
    return {
      key: d.flagId, chatId: String(d.chatId).trim(), agentName: d.agentName, iqs: scores(d).old, newIqs: scores(d).updated, callIqs: junk ? null : d.callIqsScore ?? null, callNote: junk ? 'NIL' : undefined,
      date: d.raisedAt, data: d,
      last: <>
        <DisputeStatusPill status={d.status} raisedByRole={d.raisedByRole} reviewNote={d.reviewNote} parameters={d.parameters} />
        {d.reviewNote && <div style={{ fontSize: 11, color: 'var(--qa-text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }} title={d.reviewNote}>{d.reviewNote}</div>}
      </>,
    };
  });
  const paging = usePaging(sortChats(rows, sort), `${chatSearch}|${agentFilter}|${outcomeFilter}|${fromFilter}|${toFilter}|${disputes.length}`);
  const needsTopic = (d: TLDisputeRow) => definedTopics.length > 0 && !definedTopics.some(t => t.trim().toLowerCase() === (d.disposition || '').trim().toLowerCase());

  return (
    <ChatQueue
      view={reviewed ? 'reviewed' : 'raised'}
      loading={loading}
      loadingLabel="Loading disputes"
      emptyText={reviewed ? 'No resolved disputes yet' : 'No disputes pending'}
      dateHead="Raised"
      notice={actionError && <div role="alert" style={{ padding: '10px 16px', fontSize: 13, color: 'var(--fail)', background: 'var(--fail-soft)', borderBottom: '1px solid var(--qa-border)' }}>{actionError}</div>}
      filters={{
        items: [
          ...(agents.length > 0 ? [agentItem(agentFilter, agents, setAgentFilter)] : []),
          ...(reviewed ? [listItem('Outcome', outcomeFilter, [{ value: '', label: 'All' }, ...Object.entries(DISPUTE_OUTCOMES).map(([value, label]) => ({ value, label }))], setOutcomeFilter)] : []),
          dateItem(fromFilter, toFilter, (f, t) => { setFromFilter(f); setToFilter(t); }),
        ],
        onReset: () => { setChatSearch(''); setAgentFilter(''); setOutcomeFilter(''); setFromFilter(''); setToFilter(''); },
        search: chatSearch, onSearch: setChatSearch,
      }}
      paging={paging}
      sort={sort}
      onSort={toggleSort}
      openKey={expandedId}
      onOpen={setExpandedId}
    >
      {({ data: d }, colSpan) => {
        const resolvesHere = ownerTl && !reviewed && d.raisedByRole !== 'tl';
        return (
          <EvalPanel
            chatId={d.chatId}
            agentName={d.agentName}
            iqsScore={d.iqsScore ?? 0}
            closedAt={d.closedAt}
            disposition={d.disposition}
            parameters={d.parameters}
            mobileNumber={d.mobileNumber}
            mode={resolvesHere ? 'resolve' : 'view'}
            flagId={d.flagId}
            dispute={{ raisedBy: d.raisedBy, raisedByName: d.raisedByName, agentNote: d.agentNote, challengedParams: d.challengedParams }}
            onDone={() => {
              setExpandedId(null);
              // Resolved by this TL: it leaves the pending queue. (Harmless for view mode: nothing changed.)
              if (resolvesHere) dropDispute(d.flagId);
            }}
            onClose={() => setExpandedId(null)}
            colSpan={colSpan}
            conversationType={d.conversationType}
            thread={
              <ChatDisputeThread
                challengedParams={d.challengedParams}
                conversationType={d.conversationType}
                flagId={d.flagId}
                agentNote={d.agentNote}
                reviewNote={d.reviewNote ?? undefined}
                agentName={d.agentName}
                raisedByRole={d.raisedByRole || (d.raisedBy === 'TL' ? 'tl' : 'agent')}
                raisedByName={d.raisedByName || d.agentName}
                reviewedBy={d.reviewedBy ?? undefined}
                reviewerRole={d.status === 'tl_resolved' ? 'tl' : ((d as any).reviewedByRole || 'quality')}
                flaggedAt={(d as any).flaggedAt || d.raisedAt}
                reviewedAt={d.reviewedAt ?? undefined}
              >
                {!reviewed && ownerTl && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--qa-text-2)', lineHeight: 1.5 }}>
                    Review the transcript, change any score you disagree with in the Parameters tab, add a note and resolve. Chats at or below the review threshold still go to QA for audit.
                  </p>
                )}
                {!reviewed && !ownerTl && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {needsTopic(d) && (
                      <UISelect aria-label="Disposition" value={topicPick[d.flagId] ?? ''} onChange={e => setTopicPick(p => ({ ...p, [d.flagId]: e.target.value }))} style={{ width: '100%' }}>
                        <option value="">{d.disposition ? `${d.disposition} (not assigned), choose` : 'Choose disposition'}</option>
                        {definedTopics.map(t => <option key={t} value={t}>{t}</option>)}
                      </UISelect>
                    )}
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="ui-btn" disabled={actioning === d.flagId} onClick={() => resolveAtTLLevel(d.flagId)}>Resolve</button>
                      <button type="button" className="ui-btn ui-btn-primary" disabled={actioning === d.flagId || (needsTopic(d) && !topicPick[d.flagId])} onClick={() => forwardToQA(d.flagId, topicPick[d.flagId])}>
                        {actioning === d.flagId ? '…' : 'Forward to QA'}
                      </button>
                    </div>
                  </div>
                )}
              </ChatDisputeThread>
            }
          />
        );
      }}
    </ChatQueue>
  );
}

type Tab = 'evaluated' | 'disputes' | 'reviewed';

interface QualityChatsProps {
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  hideHeader?: boolean;
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

// ─── Root page ────────────────────────────────────────────────────────────────
export default function QualityChatsPage({ initialTab: propInitialTab, mode = 'all', hideHeader = false, open }: QualityChatsProps = {}) {
  const searchParams = useSearchParams();
  const queryTab = searchParams.get('tab') as Tab | null;
  const initialTab = (open?.tab as Tab) || propInitialTab || queryTab;

  const defaultTab = mode === 'disputes-only' ? 'disputes' : 'evaluated';
  const [tab, setTab] = useState<Tab>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : initialTab && ['evaluated', 'disputes', 'reviewed'].includes(initialTab)
        ? (mode === 'disputes-only' && initialTab === 'evaluated' ? 'disputes' : initialTab)
        : defaultTab
  );
  const [evaluatedCount, setEvaluatedCount] = useState<number | null>(null);
  const [disputeCount, setDisputeCount] = useState<number | null>(null);
  const [reviewedCount, setReviewedCount] = useState<number | null>(null);

  return (
    <div>
      {/* Page Header */}
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
            Quality Chats
          </h1>
        </div>
      )}

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={tab === 'evaluated'} onClick={() => setTab('evaluated')} count={evaluatedCount ?? undefined}>Evaluated Chats</QueueTab>}
        <QueueTab active={tab === 'disputes'} onClick={() => setTab('disputes')} count={disputeCount || undefined}>Disputes Raised</QueueTab>
        <QueueTab active={tab === 'reviewed'} onClick={() => setTab('reviewed')} count={reviewedCount ?? undefined}>Reviewed Disputes</QueueTab>
      </>)}>

      {/* Tab Contents */}
      {(mode === 'all' || mode === 'evaluated-only') && (
        <div style={{ display: tab === 'evaluated' ? 'block' : 'none' }}>
          <EvaluatedChatsSection open={open} onTotalChange={setEvaluatedCount} />
        </div>
      )}

      {(mode === 'all' || mode === 'disputes-only') && (
        <>
          <div style={{ display: tab === 'disputes' ? 'block' : 'none' }}>
            <DisputesSection open={open} status="pending" onTotalChange={setDisputeCount} />
          </div>

          <div style={{ display: tab === 'reviewed' ? 'block' : 'none' }}>
            <DisputesSection open={open} status="resolved" onTotalChange={setReviewedCount} />
          </div>
        </>
      )}
    </QueueTabs>
    </div>
  );
}
