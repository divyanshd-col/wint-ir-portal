'use client';

import type { OpenTarget } from '@/lib/quality-search';
import React, { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { agentItem, listItem, periodItem, rangeItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import { DEFAULT_PERIOD, type PeriodState } from '@/components/quality/PeriodFilter';
import { usePaging, useServerPaging } from '@/components/quality/TablePaging';
import { useSort } from '@/components/quality/sort';
import { useEmailParameters } from '@/components/quality/useEmailParameters';
import { CxEmailParamsAccordion } from '@/components/quality/CxEmailSharedBlocks';
import EmailQueue, { EmailDetail, EmailDisputeThread, isDisputed, isPendingDispute, sortEmails, type EmailItem } from '@/components/quality/EmailQueue';
import EmailScoreOverride from '@/components/tl/EmailScoreOverride';
import EmailEvaluationPage from '@/components/quality/EmailEvaluationPage';
import UISelect from '@/components/quality/UISelect';
import * as T from '@/components/quality/tableStyles';
import { periodBounds, intentLabel, disputeLabel, emailOutcome, matchesEmailFilters, EMAIL_OUTCOMES } from '@/lib/email/ui';

/** A team lead's e-mails and disputes. The table and the opened row are the shared EmailQueue; this page loads the team's data and offers override, resolve and forward. */

interface AgentBreakdown {
  agent_name: string;
  total_replies: number;
  avg_score: number;
  compliance_errors: number;
  disputes_raised: number;
  overrides_count: number;
}

const MONO = T.MONO;

// ─── Disputes (same flow as Quality Chats: raised -> TL resolves or forwards to QA -> history) ──

/** Who raised it, as team leads see it. */
const raisedBy = (item: EmailItem, me?: string | null) => ({
  raisedByRole: item.raised_by_role || (item.dispute_status === 'Under_Review' ? 'tl' : 'agent'),
  raisedByName: item.flag_author_name || (item.raised_by_role === 'tl' ? (me || 'Team Lead') : item.agent_name),
});

function EmailDisputesSection({ queue, period, onPeriod, onChanged, open }: { open?: OpenTarget; queue: 'tl_pending' | 'tl_history'; period: PeriodState; onPeriod: (v: PeriodState) => void; onChanged: () => void }) {
  const emailParams = useEmailParameters();
  const { data: session } = useSession();
  const [rows, setRows] = useState<EmailItem[]>([]);
  const [mappedAgents, setMappedAgents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(open?.row ?? null);
  const [actioning, setActioning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [topics, setTopics] = useState<string[]>([]);
  const [topicPick, setTopicPick] = useState<Record<string, string>>({});
  // 'tl': this TL resolves IR disputes (with an updated score), no Forward to QA. 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);
  const [ticketSearch, setTicketSearch] = useState(open?.id ?? '');
  const [agentFilter, setAgentFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const pending = queue === 'tl_pending';

  // The list is slow and stops at 50, so an item chosen in the search is loaded first and stays when the rest arrives.
  const openId = open?.id;
  const load = useCallback(async (search = '', keep = '') => {
    if (!keep) setLoading(true);
    try {
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      const params = new URLSearchParams({ disputeQueue: queue, from, to, limit: '50', ...(search && { search }) });
      const res = await fetch(`/api/email-evaluations?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        const items: EmailItem[] = data.items || [];
        setRows(had => [...items, ...(keep ? had.filter(h => !items.some(i => i.id === h.id)) : [])]);
        setOwnerTl(data.disputesOwner === 'tl');
        if (Array.isArray(data.availableAgents)) {
          setMappedAgents(data.availableAgents);
        }
      }
    } catch (err) {
      console.error('Failed to load email disputes:', err);
    } finally {
      setLoading(false);
    }
  }, [queue, period]);

  useEffect(() => { (async () => { if (openId) await load(openId); await load('', openId); })(); }, [load, openId]);
  useEffect(() => {
    fetch('/api/cx/tl/topics').then(r => r.json()).then(d => setTopics(d.topics || [])).catch(() => { });
  }, []);
  // Only needed when the email has no topic a QA owns; an existing matching intent routes it already.
  const needsTopic = (item: EmailItem) =>
    topics.length > 0 && !topics.some(t => t.trim().toLowerCase() === String(item.intent_l1 ?? '').trim().toLowerCase());

  const [modalItem, setModalItem] = useState<EmailItem | null>(null);
  const [modalAction, setModalAction] = useState<'forward_dispute' | 'tl_resolve_dispute' | null>(null);
  const [modalNotes, setModalNotes] = useState('');

  const act = async (item: EmailItem, action: 'forward_dispute' | 'tl_resolve_dispute', notes?: string) => {
    setActioning(item.message_id);
    setError(null);
    try {
      const res = await fetch('/api/email-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, messageId: item.message_id, notes, disposition: topicPick[item.message_id] }),
      });
      if (res.status === 422) { setError('Pick a topic for this email first, so it goes to the QA responsible for it.'); return; }
      if (!res.ok) throw new Error(String(res.status));
      setRows(prev => prev.filter(r => r.message_id !== item.message_id));
      setModalItem(null);
      setModalAction(null);
      setModalNotes('');
      onChanged();
    } catch {
      setError(action === 'forward_dispute' ? 'Could not forward that dispute. Please retry.' : 'Could not resolve that dispute. Please retry.');
    } finally {
      setActioning(null);
    }
  };

  const openResolveModal = (item: EmailItem) => {
    setModalItem(item);
    setModalAction('tl_resolve_dispute');
    setModalNotes('');
  };

  const openForwardModal = (item: EmailItem) => {
    setModalItem(item);
    setModalAction('forward_dispute');
    setModalNotes('');
  };

  const agentsInRows = Array.from(
    new Set([...mappedAgents, ...rows.map(r => r.agent_name)].filter(Boolean))
  ).sort();
  const shown = rows.filter(r =>
    (!ticketSearch.trim() || String(r.chat_id ?? r.ticket_id ?? '').toLowerCase().includes(ticketSearch.trim().toLowerCase())) &&
    (!agentFilter || r.agent_name === agentFilter) &&
    (!outcomeFilter ||
      (pending
        ? (outcomeFilter === 'Raised' ? (r.dispute_status === 'Raised' || !r.dispute_status) : r.dispute_status === outcomeFilter)
        : emailOutcome(r) === outcomeFilter))
  );
  const [sort, toggleSort] = useSort();
  const view = pending ? 'raised' : 'reviewed';
  const dateOf = (r: EmailItem) => pending ? (r.flag_raised_at ?? r.updated_at) : (r.reviewed_at ?? r.updated_at);
  const paging = usePaging(sortEmails(shown, sort, view, dateOf), `${queue}|${ticketSearch}|${agentFilter}|${outcomeFilter}|${period.period}|${period.customFrom}|${period.customTo}`);

  // TLs own disputes: resolve them right here with the full parameter-by-parameter panel (the one QA uses), not on another page.
  if (pending && ownerTl) return <EmailEvaluationPage embedded open={open} onResolved={onChanged} />;

  return (
    <>
      {/* Action Dialog Modal */}
      {modalItem && modalAction && (
        <div className="motion-scrim" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 1000, padding: 20,
        }}>
          <div style={{
            background: 'var(--qa-card, #FFFFFF)', borderRadius: 10, border: '1px solid var(--qa-border)',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            maxWidth: 520, width: '100%', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 14,
          }}>
            <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--qa-text)' }}>
              {modalAction === 'tl_resolve_dispute' ? 'Resolve Dispute at TL Level' : 'Forward Dispute to QA'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>
              Ticket: <strong style={{ fontFamily: MONO }}>{modalItem.ticket_id}</strong> · Agent: <strong>{modalItem.agent_name}</strong>
            </div>

            {modalItem.challenged_params && modalItem.challenged_params.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', color: 'var(--qa-text-3)' }}>Challenged:</span>
                {modalItem.challenged_params.map(cp => {
                  const def = emailParams.find(d => d.key === cp.param);
                  return (
                    <span key={cp.param} style={{
                      fontSize: 11, fontWeight: 600, background: 'var(--qa-fill-light, var(--qa-fill-light))', border: '1px solid var(--qa-border)',
                      borderRadius: 4, padding: '2px 8px', color: 'var(--qa-text-2)',
                    }}>
                      {def?.name || cp.param}
                    </span>
                  );
                })}
              </div>
            )}

            <div style={{ fontSize: 12, color: 'var(--qa-text-2)', background: 'var(--qa-gray-50)', padding: '10px 12px', borderRadius: 6, border: '1px solid var(--qa-border-sub)' }}>
              &ldquo;{modalItem.dispute_notes}&rdquo;
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--qa-text)', marginBottom: 6 }}>
                {modalAction === 'tl_resolve_dispute' ? 'Resolution explanation (required):' : 'Forward notes for QA (optional):'}
              </label>
              <textarea
                rows={3}
                value={modalNotes}
                onChange={e => setModalNotes(e.target.value)}
                placeholder={modalAction === 'tl_resolve_dispute' ? 'Explain resolution...' : 'Add context for QA...'}
                style={{
                  width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid var(--qa-border)',
                  background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 13, outline: 'none',
                  resize: 'vertical', boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
              <button
                type="button"
                onClick={() => { setModalItem(null); setModalAction(null); }}
                style={{
                  height: 32, padding: '0 14px', borderRadius: 6, border: '1px solid var(--qa-border)',
                  background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 12, fontWeight: 500, cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actioning === modalItem.message_id || (modalAction === 'tl_resolve_dispute' && !modalNotes.trim())}
                onClick={() => act(modalItem, modalAction, modalNotes)}
                style={{
                  height: 32, padding: '0 16px', borderRadius: 6, border: 'none',
                  background: 'var(--qa-gray-700, #111111)', color: '#fff', fontSize: 12, fontWeight: 600,
                  cursor: (modalAction === 'tl_resolve_dispute' && !modalNotes.trim()) ? 'not-allowed' : 'pointer',
                  opacity: (modalAction === 'tl_resolve_dispute' && !modalNotes.trim()) ? 0.5 : 1,
                }}
              >
                {actioning === modalItem.message_id ? 'Saving…' : (modalAction === 'tl_resolve_dispute' ? 'Confirm Resolve' : 'Confirm Forward')}
              </button>
            </div>
          </div>
        </div>
      )}

      <EmailQueue
        view={view}
        loading={loading}
        loadingLabel="Loading disputes"
        emptyText={pending ? 'No disputes waiting for review' : 'No reviewed disputes'}
        notice={error && <div role="alert" style={{ padding: '10px 16px', fontSize: 13, color: 'var(--fail)', background: 'var(--fail-soft)', borderBottom: '1px solid var(--qa-border)' }}>{error}</div>}
        filters={{
          items: [
            ...(agentsInRows.length > 0 ? [agentItem(agentFilter, agentsInRows, setAgentFilter)] : []),
            ...(!pending ? [listItem('Outcome', outcomeFilter, [{ value: '', label: 'All' }, ...Object.entries(EMAIL_OUTCOMES).map(([value, label]) => ({ value, label }))], setOutcomeFilter)] : []),
            periodItem(period, onPeriod),
          ],
          onReset: () => { setTicketSearch(''); setAgentFilter(''); setOutcomeFilter(''); onPeriod(DEFAULT_PERIOD); },
          search: ticketSearch, onSearch: setTicketSearch, placeholder: 'Search ticket ID…',
        }}
        paging={paging}
        sort={sort}
        onSort={toggleSort}
        dateHead={pending ? 'Raised' : 'Updated'}
        dateOf={dateOf}
        openId={expandedId}
        onOpen={setExpandedId}
        lastCell={item => pending ? disputeLabel(item.dispute_status) : EMAIL_OUTCOMES[emailOutcome(item)]}
      >
        {item => (
          <EmailDetail
            item={item}
            onClose={() => setExpandedId(null)}
            params={<CxEmailParamsAccordion emailParams={emailParams} parameterScores={item.parameter_scores} challengedParams={item.challenged_params} />}
            thread={
              <EmailDisputeThread item={item} emailParams={emailParams} {...raisedBy(item, session?.user?.name)}>
                {pending && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {!ownerTl && needsTopic(item) && (
                      <UISelect aria-label="Disposition" value={topicPick[item.message_id] ?? ''} onChange={e => setTopicPick(p => ({ ...p, [item.message_id]: e.target.value }))} style={{ width: '100%' }}>
                        <option value="">{intentLabel(item.intent_l1) !== '—' ? `${intentLabel(item.intent_l1)} (not assigned), choose` : 'Choose disposition'}</option>
                        {topics.map(t => <option key={t} value={t}>{t}</option>)}
                      </UISelect>
                    )}
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="ui-btn" disabled={actioning === item.message_id} onClick={() => openResolveModal(item)}>Resolve</button>
                      {(!ownerTl || item.raised_by_role === 'tl') && (
                        <button type="button" className="ui-btn ui-btn-primary" disabled={actioning === item.message_id || (needsTopic(item) && !topicPick[item.message_id])} onClick={() => openForwardModal(item)}>
                          {actioning === item.message_id ? '…' : 'Forward to QA'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </EmailDisputeThread>
            }
          />
        )}
      </EmailQueue>
    </>
  );
}

interface TLEmailQualityProps {
  initialTab?: 'evaluated' | 'raised' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  hideHeader?: boolean;
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

export default function TLEmailQualityPage({ initialTab, mode = 'all', hideHeader = false, open }: TLEmailQualityProps = {}) {
  const propInitialTab = (open?.tab as typeof initialTab) || initialTab;
  const emailParams = useEmailParameters();
  const { data: session } = useSession();
  const [agents, setAgents] = useState<AgentBreakdown[]>([]);
  const [availableAgents, setAvailableAgents] = useState<string[]>([]);
  const [replies, setReplies] = useState<EmailItem[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>('');
  const [period, setPeriod] = useState<PeriodState>(DEFAULT_PERIOD);
  const [loading, setLoading] = useState<boolean>(true);
  const defaultTab = mode === 'disputes-only' ? 'raised' : 'evaluated';
  const [tab, setTab] = useState<'evaluated' | 'raised' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : propInitialTab && ['evaluated', 'raised', 'reviewed'].includes(propInitialTab)
        ? (mode === 'disputes-only' && propInitialTab === 'evaluated' ? 'raised' : propInitialTab)
        : defaultTab
  );
  const [counts, setCounts] = useState<{ evaluated: number; raised: number; reviewed: number } | null>(null);
  const [ticketSearch, setTicketSearch] = useState(open?.id ?? '');
  const [complianceFilter, setComplianceFilter] = useState<'' | 'compliant' | 'breach'>('');
  const [disputeFilter, setDisputeFilter] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [serverTotal, setServerTotal] = useState(0);
  const serverPaging = useServerPaging(`${selectedAgent}|${ticketSearch}|${complianceFilter}|${disputeFilter}|${iqsMin}|${iqsMax}|${period.period}|${period.customFrom}|${period.customTo}`);
  const [expandedId, setExpandedId] = useState<string | null>(open?.row ?? null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedAgent) params.set('agentName', selectedAgent);
      if (ticketSearch.trim()) params.set('search', ticketSearch.trim());
      if (complianceFilter === 'breach') params.set('complianceFailed', 'true');
      else if (complianceFilter === 'compliant') params.set('complianceFailed', 'false');
      if (disputeFilter) params.set('disputeStatus', disputeFilter);
      if (iqsMin !== '' && !Number.isNaN(Number(iqsMin))) params.set('minScore', iqsMin);
      if (iqsMax !== '' && !Number.isNaN(Number(iqsMax))) params.set('maxScore', iqsMax);
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      params.set('from', from);
      params.set('to', to);
      params.set('limit', String(serverPaging.pageSize));
      params.set('offset', String((serverPaging.page - 1) * serverPaging.pageSize));

      const res = await fetch(`/api/email-evaluations?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setAgents(data.agentBreakdown || []);
        if (Array.isArray(data.availableAgents) && data.availableAgents.length > 0) {
          setAvailableAgents(data.availableAgents);
        } else {
          setAvailableAgents((data.agentBreakdown || []).map((a: any) => a.agent_name));
        }
        if (data.summary) setCounts({ evaluated: data.summary.completedCount, raised: data.summary.tlPendingDisputesCount, reviewed: data.summary.tlHistoryDisputesCount });
        setReplies(data.items || []);
        setServerTotal(Number(data.total ?? data.items?.length ?? 0));
      }
    } catch (err) {
      console.error('Failed to load TL data:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedAgent, ticketSearch, complianceFilter, disputeFilter, iqsMin, iqsMax, period, serverPaging.page, serverPaging.pageSize]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const [sortR, toggleSortR] = useSort();
  const filteredReplies = replies.filter(r => {
    if (ticketSearch.trim()) {
      const q = ticketSearch.trim().toLowerCase();
      if (!String(r.chat_id || '').toLowerCase().includes(q) && !String(r.ticket_id || '').toLowerCase().includes(q)) {
        return false;
      }
    }
    if (disputeFilter) {
      if (disputeFilter === 'forwarded_to_tl') {
        if (r.dispute_status !== 'Raised') return false;
      } else if (disputeFilter === 'reviewed') {
        if (r.dispute_status !== 'Resolved' && r.dispute_status !== 'TL_Resolved') return false;
      } else if (disputeFilter === 'none') {
        if (r.dispute_status && r.dispute_status !== 'None') return false;
      }
    }
    return matchesEmailFilters(r, { compliance: complianceFilter, iqsMin, iqsMax });
  });
  const paging = {
    ...serverPaging,
    pageItems: sortEmails(filteredReplies, sortR, 'evaluated'),
    pages: serverPaging.pageCount(serverTotal),
    total: serverTotal,
  };

  return (
    <div>
      {/* ── Page Header ── */}
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
            Quality Emails
          </h1>
        </div>
      )}

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={tab === 'evaluated'} onClick={() => setTab('evaluated')} count={counts?.evaluated}>Evaluated Emails</QueueTab>}
        <QueueTab active={tab === 'raised'} onClick={() => setTab('raised')} count={counts?.raised || undefined}>Disputes Raised</QueueTab>
        <QueueTab active={tab === 'reviewed'} onClick={() => setTab('reviewed')} count={counts?.reviewed}>Reviewed Disputes</QueueTab>
      </>)}>

      {(mode === 'all' || mode === 'disputes-only') && tab === 'raised' && <EmailDisputesSection open={open?.tab === tab ? open : undefined} queue="tl_pending" period={period} onPeriod={setPeriod} onChanged={fetchData} />}
      {(mode === 'all' || mode === 'disputes-only') && tab === 'reviewed' && <EmailDisputesSection open={open?.tab === tab ? open : undefined} queue="tl_history" period={period} onPeriod={setPeriod} onChanged={fetchData} />}

      {(mode === 'all' || mode === 'evaluated-only') && tab === 'evaluated' && (
        <EmailQueue
          view="evaluated"
          loading={loading}
          loadingLabel="Loading team email replies"
          emptyText="No replies matching selected filters"
          filters={{
            items: [
              agentItem(selectedAgent, availableAgents.length > 0 ? availableAgents : agents.map(a => a.agent_name), setSelectedAgent),
              rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
              periodItem(period, setPeriod),
              listItem('Compliance', complianceFilter, [{ value: '', label: 'All' }, { value: 'compliant', label: 'Compliant' }, { value: 'breach', label: 'Non-compliant' }], v => setComplianceFilter(v as '' | 'compliant' | 'breach')),
              listItem('Disputes', disputeFilter, [{ value: '', label: 'All' }, { value: 'forwarded_to_tl', label: 'Disputed' }, { value: 'reviewed', label: 'Reviewed disputes' }, { value: 'none', label: 'No dispute' }], setDisputeFilter),
            ],
            onReset: () => { setTicketSearch(''); setSelectedAgent(''); setComplianceFilter(''); setDisputeFilter(''); setIqsMin(''); setIqsMax(''); setPeriod(DEFAULT_PERIOD); },
            search: ticketSearch, onSearch: setTicketSearch, placeholder: 'Search ticket ID…',
          }}
          paging={paging}
          sort={sortR}
          onSort={toggleSortR}
          openId={expandedId}
          onOpen={setExpandedId}
          lastCell={item => isDisputed(item) ? disputeLabel(item.dispute_status, item.qa_name || item.reviewed_by) : null}
        >
          {item => {
            const breakdown = (card?: { headerRight: React.ReactNode; editor: React.ReactNode }) => (
              <CxEmailParamsAccordion emailParams={emailParams} parameterScores={item.parameter_scores} challengedParams={item.challenged_params} {...card} />
            );
            const mayOverride = (session?.user as any)?.role === 'tl' && !isPendingDispute(item);
            return (
              <EmailDetail
                item={item}
                onClose={() => setExpandedId(null)}
                scoreAction={isDisputed(item) ? <span className="eval-chip eval-chip-disputed">{disputeLabel(item.dispute_status, item.qa_name || item.reviewed_by)}</span> : undefined}
                thread={isDisputed(item) ? <EmailDisputeThread item={item} emailParams={emailParams} {...raisedBy(item, session?.user?.name)} /> : undefined}
                params={mayOverride ? (
                  <EmailScoreOverride key={item.message_id} messageId={item.message_id} parameterScores={item.parameter_scores} emailParams={emailParams} onSaved={fetchData}>
                    {breakdown}
                  </EmailScoreOverride>
                ) : breakdown()}
              />
            );
          }}
        </EmailQueue>
      )}
    </QueueTabs>
    </div>
  );
}
