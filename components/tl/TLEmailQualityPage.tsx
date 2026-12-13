'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { DEFAULT_PERIOD, type PeriodState } from '@/components/quality/PeriodFilter';
import { PeriodRangeChip } from '@/components/quality/FilterControls';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import ScoreRing from '@/components/quality/ScoreRing';
import ParamScoreRow from '@/components/quality/ParamScoreRow';
import { usePaging, ShowingCount, Pager } from '@/components/quality/TablePaging';
import { periodBounds, intentLabel, disputeLabel, formatEmailDateTime } from '@/lib/email/ui';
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
import UISelect from '@/components/quality/UISelect';
import EmailSplit from '@/components/quality/EmailSplit';
import EmailEvaluationPage from '@/components/quality/EmailEvaluationPage';
import { useSort, sortRows, SortTh } from '@/components/quality/sort';
import * as T from '@/components/quality/tableStyles';


interface AgentBreakdown {
  agent_name: string;
  total_replies: number;
  avg_score: number;
  compliance_errors: number;
  disputes_raised: number;
  overrides_count: number;
}

interface EvaluationItem {
  id: number;
  ticket_id: string;
  intent_l1?: string | null;
  message_id: string;
  agent_name: string;
  sent_at: string;
  subject_line?: string;
  customer_message?: string;
  agent_reply_text?: string;
  quality_score?: number;
  qa_override_score?: number;
  effective_score?: number;
  compliance_passed?: boolean;
  compliance_issues?: string[];
  dispute_status?: string;
  qa_notes?: string;
  parameter_scores?: Record<string, any>;
  chat_id?: string;
  customer_email?: string;
  customer_phone?: string;
  thread_summary?: any;
  ticket_summary?: string | null;
  dispute_notes?: string;
  flag_id?: string;
  challenged_params?: { param: string; note?: string }[];
  reviewed_by?: string;
  updated_at?: string;
  reviewed_at?: string;
  internal_notes?: InternalNote[];
  raised_by_role?: string;
  flag_raised_at?: string | null;
  flag_author_name?: string;
}

// ─── Design Tokens & Styles ───────────────────────────────────────────────────
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

const th: React.CSSProperties = T.th;

const td: React.CSSProperties = T.td;

const tdMono: React.CSSProperties = T.tdMono;

const tdNum: React.CSSProperties = T.tdNum;


// ─── Disputes (same flow as Quality Chats: raised -> TL resolves or forwards to QA -> history) ──

const actionBtn: React.CSSProperties = {
  height: 28, padding: '0 10px', borderRadius: 6, border: '1px solid var(--qa-border)',
  background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 12, fontWeight: 500, cursor: 'pointer',
};

function EmailDisputesSection({ queue, period, onPeriod, onChanged }: { queue: 'tl_pending' | 'tl_history'; period: PeriodState; onPeriod: (v: PeriodState) => void; onChanged: () => void }) {
  const emailParams = useEmailParameters();
  const { data: session } = useSession();
  const [rows, setRows] = useState<EvaluationItem[]>([]);
  const [mappedAgents, setMappedAgents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actioning, setActioning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [topics, setTopics] = useState<string[]>([]);
  const [topicPick, setTopicPick] = useState<Record<string, string>>({});
  // 'tl': this TL resolves IR disputes (with an updated score), no Forward to QA. 'qa': the old flow.
  const [ownerTl, setOwnerTl] = useState(false);
  const [ticketSearch, setTicketSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const pending = queue === 'tl_pending';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      const params = new URLSearchParams({ disputeQueue: queue, from, to, limit: '500' });
      const res = await fetch(`/api/email-evaluations?${params.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setRows(data.items || []);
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

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    fetch('/api/cx/tl/topics').then(r => r.json()).then(d => setTopics(d.topics || [])).catch(() => {});
  }, []);
  // Only needed when the email has no topic a QA owns; an existing matching intent routes it already.
  const needsTopic = (item: EvaluationItem) =>
    topics.length > 0 && !topics.some(t => t.trim().toLowerCase() === String(item.intent_l1 ?? '').trim().toLowerCase());

  const [modalItem, setModalItem] = useState<EvaluationItem | null>(null);
  const [modalAction, setModalAction] = useState<'forward_dispute' | 'tl_resolve_dispute' | null>(null);
  const [modalNotes, setModalNotes] = useState('');

  const act = async (item: EvaluationItem, action: 'forward_dispute' | 'tl_resolve_dispute', notes?: string) => {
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

  const openResolveModal = (item: EvaluationItem) => {
    setModalItem(item);
    setModalAction('tl_resolve_dispute');
    setModalNotes('');
  };

  const openForwardModal = (item: EvaluationItem) => {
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
      (outcomeFilter === 'Raised' ? (r.dispute_status === 'Raised' || !r.dispute_status) :
       outcomeFilter === 'Resolved' ? (r.dispute_status === 'Resolved' || r.dispute_status === 'TL_Resolved') :
       r.dispute_status === outcomeFilter))
  );
  const [sort, toggleSort] = useSort();
  const sortedSrc = sortRows(shown, sort, { date: r => pending ? (r.flag_raised_at ?? r.updated_at) : (r.reviewed_at ?? r.updated_at), agent: r => r.agent_name, iqs: r => r.effective_score ?? r.quality_score });
  const paging = usePaging(sortedSrc, `${queue}|${ticketSearch}|${agentFilter}|${outcomeFilter}|${period.period}|${period.customFrom}|${period.customTo}`);
  const colCount = 7;
  const field: React.CSSProperties = { height: 32, padding: '0 8px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 12 };

  // TLs own disputes: resolve them right here with the full parameter-by-parameter panel (the one QA uses), not on another page.
  if (pending && ownerTl) return <EmailEvaluationPage embedded onResolved={onChanged} />;

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, position: 'relative' }}>
      {error && (
        <div style={{ padding: '10px 16px', fontSize: 13, color: '#b91c1c', background: '#fef2f2', borderBottom: '1px solid var(--qa-border)' }}>{error}</div>
      )}

      {/* Action Dialog Modal */}
      {modalItem && modalAction && (
        <div style={{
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

      <div className="qfilters">
        <input
          type="text" value={ticketSearch} onChange={e => setTicketSearch(e.target.value)}
          placeholder="Search by Ticket ID…" style={{ ...field, width: 170, fontFamily: 'inherit', outline: 'none' }}
        />
        {agentsInRows.length > 0 && (
          <UISelect value={agentFilter} onChange={e => setAgentFilter(e.target.value)} style={field}>
            <option value="">All Agents</option>
            {agentsInRows.map(a => <option key={a} value={a}>{a}</option>)}
          </UISelect>
        )}
        {pending ? (
          <UISelect value={outcomeFilter} onChange={e => setOutcomeFilter(e.target.value)} style={field}>
            <option value="">All Dispute Statuses</option>
            <option value="Raised">Pending TL review</option>
          </UISelect>
        ) : (
          <UISelect value={outcomeFilter} onChange={e => setOutcomeFilter(e.target.value)} style={field}>
            <option value="">All Outcomes</option>
            <option value="Resolved">Reviewed</option>
            <option value="TL_Resolved">Reviewed by TL</option>
            <option value="Under_Review">Forwarded to QA</option>
            <option value="Rejected">Rejected by QA</option>
          </UISelect>
        )}
        <PeriodRangeChip value={period} onChange={onPeriod} />
        <button
          type="button" className="qf-chip"
          disabled={!(ticketSearch || agentFilter || outcomeFilter || period.period !== 'all')}
          onClick={() => { setTicketSearch(''); setAgentFilter(''); setOutcomeFilter(''); onPeriod(DEFAULT_PERIOD); }}
        >
          Reset Filters
        </button>
        <div style={{ marginLeft: 'auto' }}>
          <ShowingCount shown={paging.pageItems.length} total={shown.length} loading={loading} pageSize={paging.pageSize} onPageSize={paging.setPageSize} />
        </div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          <col style={{ width: 130 }} />
          <col style={{ width: 180 }} />
          <col />
          <col style={{ width: 80 }} />
          <col style={{ width: 130 }} />
          <col style={{ width: 190 }} />
          <col style={{ width: 100 }} />
        </colgroup>
        <thead>
          <tr>
            <th style={th}>Ticket ID</th>
            <SortTh k="agent" sort={sort} onSort={toggleSort} style={th}>Agent</SortTh>
            <th style={th}>Disposition</th>
            <SortTh k="iqs" sort={sort} onSort={toggleSort} style={{ ...th, textAlign: 'right' }}>IQS</SortTh>
            <SortTh k="date" sort={sort} onSort={toggleSort} style={th}>{pending ? 'Raised' : 'Updated'}</SortTh>
            <th style={th}>{pending ? 'Status' : 'Outcome'}</th>
            <th style={{ ...th, textAlign: 'right' }}>Action</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr><td colSpan={colCount} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>Loading disputes…</td></tr>
          ) : paging.pageItems.length === 0 ? (
            <tr><td colSpan={colCount} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>
              {pending ? 'No disputes waiting for review' : 'No reviewed disputes'}
            </td></tr>
          ) : paging.pageItems.map(item => {
            const isOpen = expandedId === item.message_id;
            const score = item.effective_score ?? item.quality_score;
            return (
              <React.Fragment key={item.message_id}>
                <tr
                  onClick={() => setExpandedId(isOpen ? null : item.message_id)}
                  style={{ background: isOpen ? 'var(--accent-weak)' : undefined, cursor: 'pointer' }}
                >
                  <td style={tdMono}>
                    <TicketLinkButton id={item.chat_id ?? item.ticket_id} label={item.chat_id ?? `${item.ticket_id.slice(0, 8)}…`} />
                  </td>
                  <td style={{ ...td, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.agent_name || 'Unassigned'}</td>
                  <td style={{ ...td, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{intentLabel(item.intent_l1)}</td>
                  <td style={{ ...tdNum, color: 'var(--qa-text)', fontWeight: 600 }}>
                    {score != null ? Math.round(Number(score)) : <span style={{ color: 'var(--qa-text-3)' }}>—</span>}
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap', color: 'var(--qa-text-2)' }}><T.DateTime value={pending ? (item.flag_raised_at ?? item.updated_at) : (item.reviewed_at ?? item.updated_at)} /></td>
                  <td style={{ ...td, fontSize: 13 }}>{disputeLabel(item.dispute_status)}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}><span style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>{isOpen ? 'Hide ▲' : 'Review ▼'}</span></td>
                </tr>
                {isOpen && (
                  <tr className="eval-panel-row">
                    <td colSpan={colCount} className="eval-panel-cell" style={{ padding: 0, background: 'var(--qa-gray-50)', borderBottom: '1px solid var(--qa-border)' }}>
                      <div style={{ display: 'flex', gap: 16, alignItems: 'stretch', padding: '16px 20px 0' }}>
                        <div style={{ flex: '2 1 0', minWidth: 0, display: 'grid' }}>
                          <DisputeThread
                            flagId={item.flag_id || item.message_id}
                            agentNote={item.dispute_notes}
                            agentName={item.agent_name}
                            raisedByRole={item.raised_by_role || (item.dispute_status === 'Under_Review' ? 'tl' : 'agent')}
                            raisedByName={item.flag_author_name || (item.raised_by_role === 'tl' ? (session?.user?.name || 'Team Lead') : item.agent_name)}
                            reviewedBy={item.reviewed_by}
                            qaName={(item as any).qa_name || item.reviewed_by}
                            reviewerRole={item.dispute_status === 'TL_Resolved' ? 'tl' : 'quality'}
                            flaggedAt={item.sent_at}
                            reviewedAt={item.reviewed_at}
                            compact
                            flush
                          />
                        </div>
                        {item.challenged_params && item.challenged_params.length > 0 && (
                          <div style={{ flex: '2 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: '12px 14px', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', boxSizing: 'border-box' }}>
                            <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text)' }}>Disputed Params</span>
                            {item.challenged_params.map(cp => {
                              const def = emailParams.find(d => d.key === cp.param);
                              return (
                                <span key={cp.param} title={cp.note} style={{
                                  fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
                                  background: 'var(--qa-fill-light)', border: '1px solid var(--qa-border)',
                                  borderRadius: 4, padding: '2px 6px', color: 'var(--qa-text-2)', cursor: cp.note ? 'help' : 'default',
                                }}>{def?.name || cp.param}</span>
                              );
                            })}
                          </div>
                        )}
                        {pending && (
                          <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, boxShadow: '0 1px 3px rgba(0,0,0,0.04)', boxSizing: 'border-box' }}>
                            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text)', marginBottom: 4 }}>Action</div>
                            {!ownerTl && needsTopic(item) && (
                              <UISelect aria-label="Disposition" value={topicPick[item.message_id] ?? ''} onChange={e => setTopicPick(p => ({ ...p, [item.message_id]: e.target.value }))} style={{ width: '100%' }}>
                                <option value="">{intentLabel(item.intent_l1) !== '—' ? `${intentLabel(item.intent_l1)} (not assigned), choose` : 'Choose disposition'}</option>
                                {topics.map(t => <option key={t} value={t}>{t}</option>)}
                              </UISelect>
                            )}
                            <button style={{ ...actionBtn, width: '100%', height: 32 }} disabled={actioning === item.message_id} onClick={() => openResolveModal(item)}>Resolve</button>
                            {(!ownerTl || item.raised_by_role === 'tl') && (
                            <button style={{ ...actionBtn, width: '100%', height: 32, background: 'var(--qa-gray-700)', color: '#fff', border: 'none' }} disabled={actioning === item.message_id || (needsTopic(item) && !topicPick[item.message_id])} onClick={() => openForwardModal(item)}>
                              {actioning === item.message_id ? '…' : 'Forward to QA'}
                            </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div style={{ margin: '16px 20px', border: '1px solid var(--qa-border)', borderRadius: 8, overflow: 'hidden', background: 'var(--qa-card)' }}>
                      <EmailSplit
                        conversation={<>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                          {/* 1. Customer Core Query (Separate & prominent) */}
                          <CustomerCoreQueryCard
                            threadSummary={item.thread_summary}
                            customerMessage={item.customer_message}
                            subjectLine={item.subject_line}
                            customerEmail={item.customer_email}
                            parameterScores={item.parameter_scores}
                          />

                          {/* 2. Customer Inbound Email Thread */}
                          {item.customer_message && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)' }}>
                                  Customer Inbound Email Thread
                                </div>
                                {item.customer_email && (
                                  <span
                                    style={{
                                      fontSize: 11,
                                      color: '#1d4ed8',
                                      background: '#eff6ff',
                                      border: '1px solid #bfdbfe',
                                      padding: '1px 7px',
                                      borderRadius: 4,
                                      fontWeight: 500,
                                      fontFamily: MONO,
                                    }}
                                    title={`User Email: ${item.customer_email}`}
                                  >
                                    {item.customer_email}
                                  </span>
                                )}
                              </div>
                              <CustomerEmailThreadCard
                                customerMessage={item.customer_message}
                                subjectLine={item.subject_line}
                                customerEmail={item.customer_email}
                              />
                            </div>
                          )}

                          {/* Internal Working Notes (highlighted amber, matching chat style) */}
                          {item.internal_notes && item.internal_notes.length > 0 && (
                            <InternalNotesBlock notes={item.internal_notes} />
                          )}
                        </div>
                        </>}
                        scoring={<>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                          <div>
                            <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)', marginBottom: 8 }}>
                              Agent Outbound Response
                            </div>
                            <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, padding: '12px 16px', maxHeight: 420, overflowY: 'auto' }}>
                              <EmailMessageView content={item.agent_reply_text} fallback="No text content." />
                            </div>
                          </div>
                        </div>
                        </>}
                      />
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      <Pager page={paging.page} pages={paging.pages} onPage={paging.setPage} />
    </div>
  );
}

interface TLEmailQualityProps {
  initialTab?: 'evaluated' | 'raised' | 'reviewed';
  mode?: 'all' | 'evaluated-only' | 'disputes-only';
  hideHeader?: boolean;
}

export default function TLEmailQualityPage({ initialTab: propInitialTab, mode = 'all', hideHeader = false }: TLEmailQualityProps = {}) {
  const emailParams = useEmailParameters();
  const { data: session } = useSession();
  const [agents, setAgents] = useState<AgentBreakdown[]>([]);
  const [availableAgents, setAvailableAgents] = useState<string[]>([]);
  const [replies, setReplies] = useState<EvaluationItem[]>([]);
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
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({});
  const [coreQueryOpen, setCoreQueryOpen] = useState<Record<string, boolean>>({});
  const [expandedParams, setExpandedParams] = useState<Record<string, boolean>>({});
  const toggleParam = (k: string, defaultExpanded = false) =>
    setExpandedParams((prev) => ({ ...prev, [k]: !(prev[k] ?? defaultExpanded) }));

  // Raise Dispute state for TL
  const [disputingId, setDisputingId] = useState<string | null>(null);
  const [selectedParams, setSelectedParams] = useState<Set<string>>(new Set());
  const [disputeNotes, setDisputeNotes] = useState<string>('');
  const [submittingDispute, setSubmittingDispute] = useState<boolean>(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeSuccessMsg, setDisputeSuccessMsg] = useState<string | null>(null);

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
    setDisputeError(null);
    setDisputeSuccessMsg(null);
    if (expandedId !== item.message_id) setExpandedId(item.message_id);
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
          raisedByRole: 'tl',
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setDisputeSuccessMsg('Dispute raised and forwarded to QA for review.');
        setDisputingId(null);
        setSelectedParams(new Set());
        setDisputeNotes('');
        setReplies(prev => prev.map(r => r.message_id === messageId ? {
          ...r,
          dispute_status: 'Under_Review',
          dispute_notes: disputeNotes.trim(),
          flag_id: data.flagId,
          challenged_params: challenged,
          raised_by_role: 'tl',
          flag_author_name: session?.user?.name || 'Team Lead',
        } : r));
        fetchData();
        setTimeout(() => setDisputeSuccessMsg(null), 5000);
      } else {
        setDisputeError(data.error || 'Failed to raise dispute.');
      }
    } catch (e: any) {
      setDisputeError(e?.message || 'Failed to raise dispute.');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedAgent) params.set('agentName', selectedAgent);
      const { from, to } = periodBounds(period.period, period.customFrom, period.customTo);
      params.set('from', from);
      params.set('to', to);
      params.set('limit', '500');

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
      }
    } catch (err) {
      console.error('Failed to load TL data:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedAgent, period]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const teamTotalReplies = agents.reduce((acc, a) => acc + Number(a.total_replies), 0);
  const teamTotalErrors = agents.reduce((acc, a) => acc + Number(a.compliance_errors), 0);
  const teamAvgScore = agents.length
    ? Math.round(agents.reduce((acc, a) => acc + Number(a.avg_score || 0), 0) / agents.length)
    : 0;

  const [sortR, toggleSortR] = useSort();
  const [disputeFilter, setDisputeFilter] = useState('');
  const [iqsMin, setIqsMin] = useState('');
  const [iqsMax, setIqsMax] = useState('');
  const filteredReplies = replies.filter(r => {
    if (disputeFilter) {
      if (disputeFilter === 'forwarded_to_tl') {
        if (r.dispute_status !== 'Raised') return false;
      } else if (disputeFilter === 'reviewed') {
        if (r.dispute_status !== 'Resolved' && r.dispute_status !== 'TL_Resolved') return false;
      } else if (disputeFilter === 'none') {
        if (r.dispute_status && r.dispute_status !== 'None') return false;
      }
    }
    const rawScore = r.effective_score ?? r.quality_score;
    const score = rawScore != null ? Math.round(Number(rawScore)) : null;
    if (iqsMin !== '' && !Number.isNaN(Number(iqsMin))) {
      if (score === null || score < Number(iqsMin)) return false;
    }
    if (iqsMax !== '' && !Number.isNaN(Number(iqsMax))) {
      if (score === null || score > Number(iqsMax)) return false;
    }
    return true;
  });
  const sortedReplies = sortRows(filteredReplies, sortR, {
    date: r => r.sent_at,
    agent: r => r.agent_name,
    intent: r => r.intent_l1,
    iqs: r => r.effective_score ?? r.quality_score,
    dispute: r => r.dispute_status ?? '',
  });
  const paging = usePaging(sortedReplies, `${selectedAgent}|${disputeFilter}|${iqsMin}|${iqsMax}|${period.period}|${period.customFrom}|${period.customTo}`);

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

      {/* ── Tabs (left) + period filter (right), same slot as the chat/call pages ── */}
      {mode !== 'evaluated-only' && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--qa-border)', flex: 1, minWidth: 0 }}>
          {([
            ...(mode === 'all' ? [['evaluated', 'Evaluated Emails', counts?.evaluated] as const] : []),
            ['raised', 'Disputes Raised', counts?.raised] as const,
            ['reviewed', 'Reviewed Disputes', counts?.reviewed] as const,
          ] as const).map(([key, label, n]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                onClick={() => setTab(key)}
                style={{
                  height: 40, padding: '0 14px', border: 'none', borderRadius: 0, marginBottom: -1,
                  background: 'transparent',
                  color: active ? 'var(--qa-text)' : 'var(--qa-text-2)',
                  borderBottom: `2px solid ${active ? 'var(--qa-text)' : 'transparent'}`, whiteSpace: 'nowrap', flexShrink: 0,
                  fontFamily: 'inherit', fontSize: 13, fontWeight: active ? 600 : 500,
                  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                {label}
                {n != null && (key === 'evaluated' || n > 0 || key === 'reviewed') && (
                  <span style={{ fontSize: 11, padding: '1px 6px', borderRadius: 10, fontWeight: 600, lineHeight: '18px', background: active ? 'var(--ink)' : 'var(--qa-fill-light)', color: active ? 'var(--ink-fg)' : 'var(--qa-text-2)' }}>{n}</span>
                )}
              </button>
            );
          })}
        </div>
        </div>
      )}

      {(mode === 'all' || mode === 'disputes-only') && tab === 'raised' && <EmailDisputesSection queue="tl_pending" period={period} onPeriod={setPeriod} onChanged={fetchData} />}
      {(mode === 'all' || mode === 'disputes-only') && tab === 'reviewed' && <EmailDisputesSection queue="tl_history" period={period} onPeriod={setPeriod} onChanged={fetchData} />}

      {(mode === 'all' || mode === 'evaluated-only') && tab === 'evaluated' && (
      <>
      {/* ── KPI Cards (Consistent with QAAnalyticsDashboard / IQSRingCard) ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, marginBottom: 24 }}>
        <div style={{
          background: 'var(--qa-card)',
          border: '1px solid var(--qa-border)',
          borderRadius: 8,
          padding: 20,
        }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)' }}>
            Team Avg Quality
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: 'var(--qa-text)', marginTop: 6, fontFamily: MONO }}>
            {teamAvgScore ? `${teamAvgScore}%` : 'N/A'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--qa-text-2)', marginTop: 4 }}>
            Overall team score
          </div>
        </div>

        <div style={{
          background: 'var(--qa-card)',
          border: '1px solid var(--qa-border)',
          borderRadius: 8,
          padding: 20,
        }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)' }}>
            Compliance Breaches
          </div>
          <div style={{
            fontSize: 26, fontWeight: 700, marginTop: 6, fontFamily: MONO,
            color: teamTotalErrors > 0 ? '#b91c1c' : 'var(--qa-text)',
          }}>
            {teamTotalErrors}
          </div>
          <div style={{ fontSize: 12, color: 'var(--qa-text-2)', marginTop: 4 }}>
            Policy or financial errors
          </div>
        </div>

        <div style={{
          background: 'var(--qa-card)',
          border: '1px solid var(--qa-border)',
          borderRadius: 8,
          padding: 20,
        }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)' }}>
            Active Agents
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: 'var(--accent)', marginTop: 6, fontFamily: MONO }}>
            {agents.length}
          </div>
          <div style={{ fontSize: 12, color: 'var(--qa-text-2)', marginTop: 4 }}>
            Handling customer emails
          </div>
        </div>
      </div>

      {/* ── Member-Level Quality Performance Table ── */}
      <div style={{
        background: 'var(--qa-card)',
        border: '1px solid var(--qa-border)',
        borderRadius: 8,
        overflow: 'hidden',
        marginBottom: 24,
      }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--qa-border-sub)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--qa-text)' }}>
            Member-Level Quality Performance
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: 220 }} />
              <col style={{ width: 140 }} />
              <col style={{ width: 150 }} />
              <col style={{ width: 140 }} />
              <col style={{ width: 130 }} />
            </colgroup>
            <thead>
              <tr>
                <th style={th}>Agent Name</th>
                <th style={{ ...th, textAlign: 'right' }}>Replies</th>
                <th style={{ ...th, textAlign: 'right' }}>Avg Score</th>
                <th style={{ ...th, textAlign: 'right' }}>Disputes</th>
                <th style={{ ...th, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => {
                const score = agent.avg_score || 0;
                const isSelected = selectedAgent === agent.agent_name;

                return (
                  <tr
                    key={agent.agent_name}
                    style={{ background: isSelected ? 'var(--qa-gray-50)' : undefined }}
                  >
                    <td style={{ ...td, fontWeight: 500 }}>
                      {agent.agent_name}
                    </td>
                    <td style={tdNum}>
                      {agent.total_replies}
                    </td>
                    <td style={tdNum}>
                      <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>{score}%</span>
                    </td>
                    <td style={tdNum}>
                      {agent.disputes_raised}
                    </td>
                    <td style={{ ...td, textAlign: 'right' }}>
                      <button
                        onClick={() => setSelectedAgent(isSelected ? '' : agent.agent_name)}
                        style={{
                          height: 28, padding: '0 10px', borderRadius: 6,
                          border: '1px solid var(--qa-border)',
                          background: isSelected ? 'var(--qa-gray-700)' : 'var(--qa-card)',
                          color: isSelected ? '#fff' : 'var(--qa-text)',
                          fontSize: 12, fontWeight: 500, cursor: 'pointer',
                        }}
                      >
                        {isSelected ? 'Clear' : 'Filter'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Evaluated Replies Feed (with Page 6 filters) ── */}
      <div style={{
        background: 'var(--qa-card)',
        border: '1px solid var(--qa-border)',
        borderRadius: 8,
      }}>
        {/* Filter bar, same slots as the chat tables: filters left, count + rows per page right */}
        <div className="qfilters">
          <UISelect
            value={selectedAgent}
            onChange={e => setSelectedAgent(e.target.value)}
            style={{ height: 32, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: selectedAgent ? 'var(--qa-text)' : 'var(--qa-text-2)', fontSize: 13, fontFamily: 'inherit', outline: 'none', cursor: 'pointer' }}
          >
            <option value="">All Agents</option>
            {(availableAgents.length > 0 ? availableAgents : agents.map(a => a.agent_name)).map(name => (
              <option key={name} value={name}>{name}</option>
            ))}
          </UISelect>
          <span className="qf-group">
            <span className="qf-label">IQS</span>
            <input
              type="number"
              value={iqsMin}
              onChange={e => setIqsMin(e.target.value)}
              placeholder="min"
              style={{ height: 32, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 13, fontFamily: 'inherit', outline: 'none', width: 70 }}
            />
            <input
              type="number"
              value={iqsMax}
              onChange={e => setIqsMax(e.target.value)}
              placeholder="max"
              style={{ height: 32, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 13, fontFamily: 'inherit', outline: 'none', width: 70 }}
            />
          </span>
          <PeriodRangeChip value={period} onChange={setPeriod} />
          <UISelect
            value={disputeFilter}
            onChange={e => setDisputeFilter(e.target.value)}
            style={{ height: 32, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: disputeFilter ? 'var(--qa-text)' : 'var(--qa-text-2)', fontSize: 13, fontFamily: 'inherit', outline: 'none', cursor: 'pointer' }}
          >
            <option value="">All Dispute Statuses</option>
            <option value="forwarded_to_tl">Pending TL review</option>
            <option value="reviewed">Reviewed Disputes</option>
            <option value="none">No Dispute</option>
          </UISelect>
          <button type="button" className="qf-chip" disabled={!(selectedAgent || disputeFilter || iqsMin || iqsMax || period.period !== 'all')} onClick={() => { setSelectedAgent(''); setDisputeFilter(''); setIqsMin(''); setIqsMax(''); setPeriod(DEFAULT_PERIOD); }}>
              Reset Filters
            </button>
          <div style={{ flex: 1 }} />
          <ShowingCount shown={paging.pageItems.length} total={paging.total} loading={loading} pageSize={paging.pageSize} onPageSize={paging.setPageSize} />
        </div>

        {/* Replies Table */}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: '12%' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: '28.4%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '8.6%' }} />
            </colgroup>
            <thead>
              <tr>
                <th style={th}>Ticket ID</th>
                <SortTh k="agent" sort={sortR} onSort={toggleSortR} style={th}>Agent</SortTh>
                <SortTh k="intent" sort={sortR} onSort={toggleSortR} style={th}>Disposition</SortTh>
                <SortTh k="iqs" sort={sortR} onSort={toggleSortR} style={{ ...th, textAlign: 'right' }}>IQS</SortTh>
                <SortTh k="date" sort={sortR} onSort={toggleSortR} style={th}>Date</SortTh>
                <SortTh k="dispute" sort={sortR} onSort={toggleSortR} style={th}>Status</SortTh>
                <th style={{ ...th, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>
                    Loading team email replies…
                  </td>
                </tr>
              ) : paging.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>
                    No replies matching selected filters
                  </td>
                </tr>
              ) : (
                paging.pageItems.map((reply) => {
                  const isExpanded = expandedId === reply.message_id;
                  const score = reply.effective_score ?? reply.quality_score;
                  return (
                    <React.Fragment key={reply.message_id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : reply.message_id)}
                        style={{
                          background: isExpanded ? 'var(--accent-weak)' : undefined,
                          cursor: 'pointer',
                        }}
                        onMouseEnter={e => { if (!isExpanded) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                        onMouseLeave={e => { if (!isExpanded) e.currentTarget.style.background = ''; }}
                      >
                        <td style={tdMono}>
                          <TicketLinkButton id={reply.chat_id ?? reply.ticket_id} label={reply.chat_id ?? `${reply.ticket_id.slice(0, 8)}…`} />
                          {reply.dispute_status === 'Raised' && (
                            <span style={{ display: 'block', fontSize: 10, color: '#b45309', fontWeight: 600, marginTop: 2 }}>
                              Pending TL Review
                            </span>
                          )}
                          {(reply.dispute_status === 'Resolved' || reply.dispute_status === 'TL_Resolved') && (
                            <span style={{ display: 'block', fontSize: 10, color: '#16a34a', fontWeight: 600, marginTop: 2 }}>
                              Reviewed
                            </span>
                          )}
                        </td>
                        <td style={{ ...td, fontWeight: 500 }}>
                          {reply.agent_name || 'Unassigned'}
                        </td>
                        <td style={{ ...td, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {intentLabel(reply.intent_l1)}
                        </td>
                        <td style={{ ...tdNum, color: 'var(--qa-text)', fontWeight: 600 }}>
                          {score != null ? Math.round(Number(score)) : <span style={{ color: 'var(--qa-text-3)' }}>—</span>}
                        </td>
                        {(() => {
                          const dt = formatEmailDateTime(reply.sent_at);
                          return (
                            <td style={{ ...td, whiteSpace: 'nowrap' }}>
                              <div style={{ fontSize: 13, color: 'var(--qa-text)' }}>{dt.date}</div>
                              {dt.time && (
                                <div style={{ fontSize: 11, color: 'var(--qa-text-3)', marginTop: 2, fontFamily: MONO }}>
                                  {dt.time}
                                </div>
                              )}
                            </td>
                          );
                        })()}
                        <td style={{ ...td, fontSize: 13 }}>
                          {reply.dispute_status && reply.dispute_status !== 'None' ? (
                            disputeLabel(reply.dispute_status, (reply as any).qa_name || reply.reviewed_by)
                          ) : (
                            <span style={{ color: 'var(--qa-text-3)' }}>—</span>
                          )}
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>
                          <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--qa-text-2)' }}>
                            {isExpanded ? 'Hide ▲' : 'View ▼'}
                          </span>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="eval-panel-row">
                          <td colSpan={7} className="eval-panel-cell" style={{ padding: 0, background: 'var(--qa-gray-50)', borderBottom: '1px solid var(--qa-border)' }}>
                            <EmailSplit
                              conversation={<>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                {/* 1. Customer Core Query (Collapsed/hidden by default, toggle to open) */}
                                <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 10, padding: coreQueryOpen[reply.message_id] ? '10px 14px 14px' : '9px 14px' }}>
                                  <div
                                    onClick={() => setCoreQueryOpen(prev => ({ ...prev, [reply.message_id]: !prev[reply.message_id] }))}
                                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', marginBottom: coreQueryOpen[reply.message_id] ? 10 : 0 }}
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
                                        setCoreQueryOpen(prev => ({ ...prev, [reply.message_id]: !prev[reply.message_id] }));
                                      }}
                                      style={{ fontSize: 11, fontWeight: 600, color: '#334155', padding: '2px 8px', borderRadius: 5, border: '1px solid #e2e8f0', background: '#FFFFFF', cursor: 'pointer' }}
                                    >
                                      {coreQueryOpen[reply.message_id] ? 'Hide ▲' : 'View ▼'}
                                    </button>
                                  </div>
                                  {coreQueryOpen[reply.message_id] && (
                                    <CustomerCoreQueryCard
                                      threadSummary={reply.thread_summary}
                                      customerMessage={reply.customer_message}
                                      subjectLine={reply.subject_line}
                                      customerEmail={reply.customer_email}
                                      parameterScores={reply.parameter_scores}
                                      showHeader={false}
                                    />
                                  )}
                                </div>

                                {/* 2. Inbound Customer Query Card (PCG style) */}
                                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                      <div style={{ width: 28, height: 28, borderRadius: 999, background: '#dbeafe', color: '#1d4ed8', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 12 }}>
                                        {(reply.customer_email || 'C').charAt(0).toUpperCase()}
                                      </div>
                                      <div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                          <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                                            {reply.customer_email ? reply.customer_email.split('@')[0] : 'Customer'}
                                          </span>
                                          <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#dbeafe', color: '#1e40af', border: '1px solid #bfdbfe', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                            Customer
                                          </span>
                                        </div>
                                        {reply.customer_email && (
                                          <div style={{ fontSize: 11, color: '#64748b' }}>{reply.customer_email}</div>
                                        )}
                                      </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <span style={{ fontSize: 10, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                                        Inbound Query
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setHistoryOpen(prev => ({ ...prev, [reply.message_id]: !prev[reply.message_id] }))}
                                        style={{
                                          height: 24, padding: '0 8px', borderRadius: 5, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                                          border: '1px solid #cbd5e1', background: historyOpen[reply.message_id] ? '#0f172a' : '#FFFFFF', color: historyOpen[reply.message_id] ? '#FFFFFF' : '#475569',
                                          display: 'inline-flex', alignItems: 'center', gap: 4,
                                        }}
                                      >
                                        {historyOpen[reply.message_id] ? 'Hide History' : 'History'}
                                      </button>
                                    </div>
                                  </div>

                                  {reply.subject_line && (
                                    <div style={{ fontSize: 12, fontWeight: 600, color: '#1e293b', background: '#FFFFFF', padding: '6px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                                      <span style={{ color: '#94a3b8', fontWeight: 400 }}>Subject: </span>
                                      {reply.subject_line}
                                    </div>
                                  )}

                                  {historyOpen[reply.message_id] && (
                                    <EmailHistoryPanel
                                      customerEmail={reply.customer_email}
                                      chatId={reply.chat_id}
                                      ticketId={reply.ticket_id}
                                      currentMessageId={reply.message_id}
                                      onClose={() => setHistoryOpen(prev => ({ ...prev, [reply.message_id]: false }))}
                                    />
                                  )}

                                  <div style={{ background: '#FFFFFF', padding: '12px 14px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                                    <EmailMessageView
                                      content={reply.customer_message}
                                      fallback="No inbound customer email text recorded."
                                    />
                                  </div>
                                </div>

                                {/* Internal Working Notes (kept in CX format) */}
                                {reply.internal_notes && reply.internal_notes.length > 0 && (
                                  <InternalNotesBlock notes={reply.internal_notes} />
                                )}

                                {/* 3. Agent Outbound Response (PCG style) */}
                                <div style={{ background: '#FFFFFF', border: '1px solid #86efac', borderRadius: 12, padding: '14px 16px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 10, marginBottom: 12 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                      <div style={{ width: 28, height: 28, borderRadius: 999, background: '#d1fae5', color: '#065f46', border: '1px solid #a7f3d0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700 }}>
                                        {(reply.agent_name || 'A').charAt(0).toUpperCase()}
                                      </div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{reply.agent_name || 'Unassigned'}</span>
                                        <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 6px', borderRadius: 4, background: '#d1fae5', color: '#065f46', border: '1px solid #a7f3d0' }}>
                                          IR
                                        </span>
                                      </div>
                                    </div>
                                    <span style={{ fontSize: 11.5, color: '#64748b' }}>
                                      {new Date(reply.sent_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </div>
                                  <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                                    <EmailMessageView
                                      content={reply.agent_reply_text}
                                      fallback="No text content."
                                    />
                                  </div>
                                  {(reply.effective_score ?? reply.quality_score) !== null && (reply.effective_score ?? reply.quality_score) !== undefined && (
                                    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: '#166534' }}>
                                      <span style={{ fontWeight: 500 }}>
                                        ✓ Quality evaluation applied to this reply with full preceding thread context.
                                      </span>
                                      <span style={{ fontWeight: 700 }}>IQS Score: {Math.round(Number(reply.effective_score ?? reply.quality_score))}%</span>
                                    </div>
                                  )}
                                </div>

                                {/* ── Dispute Section (TL, shown when composing or viewing a dispute) ── */}
                                {((reply.dispute_status && reply.dispute_status !== 'None') || disputingId === reply.message_id || (disputeSuccessMsg && disputingId === null && expandedId === reply.message_id) || (disputeError && disputingId === reply.message_id)) && (
                                <div style={{
                                  border: '1px solid var(--qa-border)',
                                  borderRadius: 8,
                                  background: 'var(--qa-card)',
                                  overflow: 'hidden',
                                }}>
                                  {disputeSuccessMsg && disputingId === null && expandedId === reply.message_id && (
                                    <div
                                      style={{
                                        padding: '10px 14px',
                                        fontSize: 12,
                                        color: '#166534',
                                        background: '#f0fdf4',
                                        borderBottom: '1px solid #bbf7d0',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                      }}
                                    >
                                      ✓ {disputeSuccessMsg}
                                    </div>
                                  )}

                                  {disputeError && disputingId === reply.message_id && (
                                    <div
                                      style={{
                                        padding: '10px 14px',
                                        fontSize: 12,
                                        color: '#b91c1c',
                                        background: '#fef2f2',
                                        borderBottom: '1px solid #fecaca',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                      }}
                                    >
                                      ✕ {disputeError}
                                    </div>
                                  )}

                                  {reply.dispute_status && reply.dispute_status !== 'None' ? (
                                    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
                                      <div
                                        style={{
                                          background: reply.dispute_status === 'Resolved' ? '#f0fdf4' : (reply.dispute_status === 'Rejected' ? '#fef2f2' : 'var(--qa-fill-light)'),
                                          border: `1px solid ${reply.dispute_status === 'Resolved' ? '#bbf7d0' : (reply.dispute_status === 'Rejected' ? '#fecaca' : 'var(--qa-border)')}`,
                                          borderRadius: 8,
                                          padding: '12px 14px',
                                          fontSize: 12,
                                          color: reply.dispute_status === 'Resolved' ? '#166534' : (reply.dispute_status === 'Rejected' ? '#991b1b' : 'var(--qa-text)'),
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                                            Dispute Status: {disputeLabel(reply.dispute_status, (reply as any).qa_name || reply.reviewed_by)}
                                          </div>
                                        </div>

                                        {reply.challenged_params && reply.challenged_params.length > 0 && (
                                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0 6px' }}>
                                            <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--qa-text-2)' }}>
                                              Challenged:
                                            </span>
                                            {reply.challenged_params.map(cp => {
                                              const paramDef = emailParams.find(d => d.key === cp.param);
                                              return (
                                                <span
                                                  key={cp.param}
                                                  title={cp.note}
                                                  style={{
                                                    fontSize: 11, fontWeight: 600,
                                                    background: 'var(--qa-card)',
                                                    border: '1px solid var(--qa-border)',
                                                    borderRadius: 4,
                                                    padding: '2px 8px',
                                                    color: 'var(--qa-text)',
                                                  }}
                                                >
                                                  {paramDef?.name || cp.param}
                                                </span>
                                              );
                                            })}
                                          </div>
                                        )}

                                        {reply.dispute_notes && (
                                          <div style={{ marginTop: 4, lineHeight: 1.4, color: 'var(--qa-text-2)' }}>
                                            &ldquo;{reply.dispute_notes}&rdquo;
                                          </div>
                                        )}
                                      </div>

                                      {/* Integrated Dispute Discussion Thread */}
                                      <DisputeThread
                                        flagId={reply.flag_id || reply.message_id}
                                        agentNote={reply.dispute_notes}
                                        agentName={reply.agent_name}
                                        raisedByRole={reply.raised_by_role || (reply.dispute_status === 'Under_Review' ? 'tl' : 'agent')}
                                        raisedByName={reply.flag_author_name || (reply.raised_by_role === 'tl' ? (session?.user?.name || 'Team Lead') : reply.agent_name)}
                                        reviewedBy={reply.reviewed_by}
                                        qaName={(reply as any).qa_name || reply.reviewed_by}
                                        reviewerRole={reply.dispute_status === 'TL_Resolved' ? 'tl' : 'quality'}
                                        flaggedAt={reply.sent_at}
                                        reviewedAt={reply.reviewed_at}
                                        compact
                                      />
                                    </div>
                                  ) : disputingId === reply.message_id ? (
                                    <div style={{ padding: 16 }}>
                                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>
                                          Raise Dispute to QA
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

                                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6, marginBottom: 12 }}>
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
                                                border: `1px solid ${isSelected ? 'var(--marker, #111111)' : 'var(--qa-border)'}`,
                                                background: isSelected ? 'var(--qa-fill-light)' : 'var(--qa-card)',
                                                cursor: 'pointer',
                                                fontSize: 12,
                                                fontWeight: 500,
                                                color: 'var(--qa-text)',
                                              }}
                                            >
                                              <input
                                                type="checkbox"
                                                checked={isSelected}
                                                onChange={() => toggleParamPick(param.key)}
                                                style={{ cursor: 'pointer' }}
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
                                        placeholder="Explain specifically why you think the score should be adjusted for QA review..."
                                        value={disputeNotes}
                                        onChange={(e) => setDisputeNotes(e.target.value)}
                                        style={{
                                          width: '100%',
                                          padding: '8px 12px',
                                          border: '1px solid var(--qa-border)',
                                          borderRadius: 6,
                                          background: 'var(--qa-card)',
                                          color: 'var(--qa-text)',
                                          fontSize: 12,
                                          fontFamily: SANS,
                                          outline: 'none',
                                          resize: 'vertical',
                                          boxSizing: 'border-box',
                                          marginBottom: 10,
                                        }}
                                      />
                                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
                                        <span style={{ fontSize: 11, color: 'var(--qa-text-3)', marginRight: 'auto' }}>
                                          {selectedParams.size} parameter{selectedParams.size === 1 ? '' : 's'} selected
                                        </span>
                                        <button
                                          type="button"
                                          onClick={cancelDisputeComposition}
                                          style={{
                                            height: 32,
                                            padding: '0 14px',
                                            borderRadius: 6,
                                            border: '1px solid var(--qa-border)',
                                            background: 'var(--qa-card)',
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
                                          onClick={() => handleRaiseDispute(reply.message_id)}
                                          disabled={submittingDispute || !disputeNotes.trim() || selectedParams.size === 0}
                                          style={{
                                            height: 32,
                                            padding: '0 16px',
                                            border: 'none',
                                            borderRadius: 6,
                                            background: 'var(--ink, #111111)',
                                            color: 'var(--ink-fg, #FFFFFF)',
                                            fontSize: 12,
                                            fontWeight: 600,
                                            cursor: !disputeNotes.trim() || selectedParams.size === 0 || submittingDispute ? 'not-allowed' : 'pointer',
                                            opacity: !disputeNotes.trim() || selectedParams.size === 0 || submittingDispute ? 0.5 : 1,
                                            fontFamily: SANS,
                                          }}
                                        >
                                          {submittingDispute ? 'Submitting…' : 'Submit Dispute to QA'}
                                        </button>
                                      </div>
                                    </div>
                                  ) : null}
                                </div>
                                )}
                              </div>
                              </>}
                              scoring={<>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                {/* QUALITY SCORE CARD */}
                                <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                    <ScoreRing score={reply.effective_score ?? reply.quality_score} />
                                    <div>
                                      <div style={{ fontSize: 11.5, color: '#64748b' }}>Quality Score</div>
                                      <div style={{ fontSize: 18, fontWeight: 700, color: '#0f172a' }}>
                                        {(reply.effective_score ?? reply.quality_score) !== null && (reply.effective_score ?? reply.quality_score) !== undefined
                                          ? `${Math.round(Number(reply.effective_score ?? reply.quality_score))}%`
                                          : '—'}
                                      </div>
                                    </div>
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    {reply.dispute_status && reply.dispute_status !== 'None' && (
                                      <span style={{
                                        fontSize: 11.5,
                                        fontWeight: 600,
                                        color: reply.dispute_status === 'Resolved' ? '#166534' : (reply.dispute_status === 'Rejected' ? '#991b1b' : '#334155'),
                                        padding: '4px 8px',
                                        borderRadius: 6,
                                        background: '#f8fafc',
                                        border: '1px solid #e2e8f0',
                                      }}>
                                        {disputeLabel(reply.dispute_status, (reply as any).qa_name || reply.reviewed_by)}
                                      </span>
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

                                  {reply.compliance_issues && reply.compliance_issues.length > 0 && (
                                    <div style={{ fontSize: 12, color: '#b91c1c', fontWeight: 600, background: '#fff1f2', border: '1px solid #fecdd3', borderRadius: 6, padding: '8px 10px' }}>
                                      Breaches: {reply.compliance_issues.join(', ')}
                                    </div>
                                  )}

                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {emailParams.map((def) => {
                                      const scores = reply.parameter_scores;
                                      const val = [def.key, ...(def.aliases ?? [])].map(k => scores?.[k]).find(v => v !== undefined);
                                      const reason = scores?.__reasoning?.[def.key];
                                      const isDisputedParam = (reply.challenged_params?.some(cp => cp.param === def.key) ?? false) || (disputingId === reply.message_id && selectedParams.has(def.key));
                                      const norm = String(val ?? '').toLowerCase();
                                      const defaultExpanded = norm === 'no' || norm === 'half' || norm === 'partial';
                                      const paramKey = `${reply.message_id}:${def.key}`;
                                      const isExpanded = expandedParams[paramKey] ?? defaultExpanded;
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
                                            border: isDisputedParam ? '1px solid #0f172a' : '1px solid #e2e8f0',
                                            borderRadius: 8,
                                            overflow: 'hidden',
                                            background: '#FFFFFF',
                                          }}
                                        >
                                          <div
                                            onClick={() => toggleParam(paramKey, defaultExpanded)}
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
                                              <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {def.name}
                                              </span>
                                              <span style={{ fontSize: 11, color: '#94a3b8', flexShrink: 0 }}>({w}%)</span>
                                              {isDisputedParam && (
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

                              </>}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pager page={paging.page} pages={paging.pages} onPage={paging.setPage} />
      </div>
      </>
      )}
    </div>
  );
}
