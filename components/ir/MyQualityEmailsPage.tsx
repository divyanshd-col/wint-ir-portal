'use client';

import type { OpenTarget } from '@/lib/quality-search';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_PERIOD, type PeriodState } from '@/components/quality/PeriodFilter';
import { listItem, periodItem, rangeItem, QueueTabs, QueueTab } from '@/components/quality/FilterMenu';
import { useServerPaging } from '@/components/quality/TablePaging';
import { useEmailParameters } from '@/components/quality/useEmailParameters';
import { useSort } from '@/components/quality/sort';
import { CxEmailParamsAccordion } from '@/components/quality/CxEmailSharedBlocks';
import EmailQueue, { EmailDetail, EmailDisputeThread, isDisputed, isPendingDispute, sortEmails, type EmailItem, type EmailView } from '@/components/quality/EmailQueue';
import { IrDisputeActionCell } from '@/components/ir/IrDisputeActionCell';
import { IrDisputeComposeBox } from '@/components/ir/IrDisputeBlocks';
import { periodBounds, disputeLabel, emailOutcome, matchesEmailFilters, EMAIL_OUTCOMES } from '@/lib/email/ui';

/** An IR agent's own e-mails. The table and the opened row are the shared EmailQueue; this page loads the agent's data and lets them raise or withdraw a dispute. */

interface Props {
  agentName: string;
  initialTab?: 'evaluated' | 'disputes' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

const isReviewedDispute = (item: EmailItem) => ['Resolved', 'Rejected', 'TL_Resolved'].includes(item.dispute_status ?? '');

export default function MyQualityEmailsPage({ agentName, initialTab: propInitialTab = 'evaluated', mode = 'all', open }: Props) {
  const initialTab = (open?.tab as typeof propInitialTab) || propInitialTab;
  const emailParams = useEmailParameters();
  const [items, setItems] = useState<EmailItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(open?.row ?? null);
  const [activeTab, setActiveTab] = useState<'evaluated' | 'disputes' | 'reviewed'>(
    mode === 'evaluated-only'
      ? 'evaluated'
      : (mode === 'disputes-only' && initialTab === 'evaluated')
        ? 'disputes'
        : initialTab
  );

  // Filters
  const [period, setPeriod] = useState<PeriodState>(DEFAULT_PERIOD);
  const [search, setSearch] = useState(open?.id ?? '');
  const [complianceFilter, setComplianceFilter] = useState<'' | 'compliant' | 'breach'>('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const [reviewedOutcomeFilter, setReviewedOutcomeFilter] = useState('');
  const [serverTotal, setServerTotal] = useState(0);
  const serverPaging = useServerPaging(`${activeTab}|${search}|${reviewedOutcomeFilter}|${complianceFilter}|${iqsMin}|${iqsMax}|${period.period}|${period.customFrom}|${period.customTo}`);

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

  const startDispute = (item: EmailItem) => {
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

  const pendingItems = items.filter(isPendingDispute);
  const reviewedItems = items.filter(isReviewedDispute);
  const view: EmailView = activeTab === 'disputes' ? 'raised' : activeTab;

  const q = search.trim().toLowerCase();
  const has = (...values: (string | undefined)[]) => !q || values.some(v => v?.toLowerCase().includes(q));
  const shown =
    view === 'raised' ? pendingItems.filter(i => has(i.ticket_id, i.chat_id))
    : view === 'reviewed' ? reviewedItems.filter(i => has(i.ticket_id, i.chat_id) && (!reviewedOutcomeFilter || emailOutcome(i) === reviewedOutcomeFilter))
    : items.filter(i => has(i.ticket_id, i.chat_id, i.subject_line, i.agent_reply_text, i.customer_email) && matchesEmailFilters(i, { compliance: complianceFilter, iqsMin, iqsMax }));

  const [sort, toggleSort] = useSort();

  const feedback = (disputeSuccessMsg || disputeError) && (
    <div role="status" style={{ padding: '8px 14px', borderRadius: 8, fontSize: 12, color: disputeError ? 'var(--fail)' : 'var(--pass)', background: disputeError ? 'var(--fail-soft)' : 'var(--pass-soft)' }}>
      {disputeError ? `✕ ${disputeError}` : `✓ ${disputeSuccessMsg}`}
    </div>
  );

  return (
    <div>
      <div className="dup-title" style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
          {mode === 'disputes-only' ? 'Email Disputes' : 'My Quality Emails'}
        </h1>
      </div>

      <QueueTabs tabs={mode !== 'evaluated-only' && (<>
        {mode === 'all' && <QueueTab active={activeTab === 'evaluated'} onClick={() => setActiveTab('evaluated')} count={items.length}>Evaluated Emails</QueueTab>}
        <QueueTab active={activeTab === 'disputes'} onClick={() => setActiveTab('disputes')} count={pendingItems.length}>Disputes Raised</QueueTab>
        <QueueTab active={activeTab === 'reviewed'} onClick={() => setActiveTab('reviewed')} count={reviewedItems.length}>Reviewed Disputes</QueueTab>
      </>)}>
        <EmailQueue
          view={view}
          loading={loading}
          loadingLabel="Loading email quality evaluations"
          emptyText="No evaluations found in this view."
          filters={{
            items: [
              ...(view === 'reviewed' ? [
                listItem('Outcome', reviewedOutcomeFilter, [{ value: '', label: 'All' }, ...Object.entries(EMAIL_OUTCOMES).map(([value, label]) => ({ value, label }))], setReviewedOutcomeFilter),
              ] : view === 'evaluated' ? [
                listItem('Compliance', complianceFilter, [{ value: '', label: 'All' }, { value: 'compliant', label: 'Compliant' }, { value: 'breach', label: 'Non-compliant' }], v => setComplianceFilter(v as typeof complianceFilter)),
                rangeItem('IQS', iqsMin, iqsMax, setIqsMin, setIqsMax),
              ] : []),
              periodItem(period, setPeriod),
            ],
            onReset: () => { setSearch(''); setReviewedOutcomeFilter(''); setComplianceFilter(''); setIqsMin(''); setIqsMax(''); setPeriod(DEFAULT_PERIOD); },
            search, onSearch: setSearch,
            placeholder: view === 'evaluated' ? 'Search ticket, subject, email…' : 'Search ticket ID…',
          }}
          paging={{ ...serverPaging, pageItems: sortEmails(shown, sort, view), pages: serverPaging.pageCount(serverTotal), total: serverTotal }}
          sort={sort}
          onSort={toggleSort}
          agentFallback={agentName}
          openId={expandedId}
          onOpen={id => { setExpandedId(id); setDisputeSuccessMsg(null); }}
          lastCell={item => view === 'evaluated' ? (
            <IrDisputeActionCell
              state={isPendingDispute(item) ? 'pending' : item.dispute_status === 'Rejected' ? 'rejected' : isReviewedDispute(item) ? 'reviewed' : 'none'}
              onRaiseDispute={() => { setExpandedId(item.message_id); startDispute(item); }}
            />
          ) : view === 'reviewed' ? EMAIL_OUTCOMES[emailOutcome(item)] : disputeLabel(item.dispute_status)}
        >
          {item => {
            const sent = item.evaluated_reply;
            const composing = !isDisputed(item) && disputingId === item.message_id;
            return (
              <EmailDetail
                item={item}
                onClose={() => setExpandedId(null)}
                showOriginalScore
                reply={{ authorName: sent?.authorName || item.agent_name || agentName, role: sent?.authorRole, sentAt: sent?.sentAt, content: sent?.content, attachments: sent?.attachments ?? [] }}
                thread={isDisputed(item) && view !== 'evaluated' ? (
                  <EmailDisputeThread item={item} emailParams={emailParams} raisedByRole="agent" raisedByName={item.agent_name || agentName}>
                    {view === 'raised' && isPendingDispute(item) && (
                      <button type="button" className="ui-btn ui-btn-sm self-end" disabled={submittingDispute} onClick={() => handleCancelDispute(item.message_id)}>
                        {submittingDispute ? 'Cancelling…' : 'Cancel'}
                      </button>
                    )}
                    {feedback}
                  </EmailDisputeThread>
                ) : undefined}
                params={
                  <CxEmailParamsAccordion
                    emailParams={emailParams}
                    parameterScores={item.parameter_scores}
                    challengedParams={item.challenged_params}
                    isSelectingDispute={disputingId === item.message_id}
                    selectedDisputeParams={selectedParams}
                    onToggleDisputeParam={toggleParamPick}
                  />
                }
              >
                {feedback}
                {composing && (
                  <div style={{ border: '1px solid var(--qa-border)', borderRadius: 12, overflow: 'hidden', background: 'var(--qa-card)' }}>
                    <IrDisputeComposeBox
                      selectedCount={selectedParams.size}
                      note={disputeNotes}
                      onNoteChange={setDisputeNotes}
                      onCancel={cancelDisputeComposition}
                      onSubmit={() => handleRaiseDispute(item.message_id)}
                      submitting={submittingDispute}
                      helperText="Select parameter(s) to challenge above, then write your reason below."
                    />
                  </div>
                )}
              </EmailDetail>
            );
          }}
        </EmailQueue>
      </QueueTabs>
    </div>
  );
}
