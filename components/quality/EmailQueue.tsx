'use client';

import { Fragment, useState } from 'react';
import { QueueBar, type FilterItem } from '@/components/quality/FilterMenu';
import { rowProps } from '@/components/quality/rowClick';
import { Pager } from '@/components/quality/TablePaging';
import { SortTh, sortRows, type SortState } from '@/components/quality/sort';
import * as T from '@/components/quality/tableStyles';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import ScoreRing from '@/components/quality/ScoreRing';
import EmailSplit from '@/components/quality/EmailSplit';
import { DisputedChips } from '@/components/quality/DisputePane';
import { DisputeThread } from '@/components/quality/DisputeThread';
import { holdPage } from '@/components/quality/holdPage';
import { InternalNotesBlock, type InternalNote } from '@/components/quality/EmailContentRenderer';
import { CxEmailCoreQueryToggle, CxEmailInboundCard, CxEmailOutboundCard, CxEmailScoreCard, CxEmailComplianceBanner } from '@/components/quality/CxEmailSharedBlocks';
import Skeleton from '@/components/shell/Skeleton';
import { intentLabel, type EmailOutcomeItem } from '@/lib/email/ui';
import { scoreChange } from '@/lib/score-change';

/*
 * The one e-mail queue for IR agents and team leads: table, paging and the opened row. The role's own page
 * (components/ir/MyQualityEmailsPage, components/tl/TLEmailQualityPage) decides what is loaded, which filters
 * there are and which actions are offered, and passes them in.
 */

export interface EmailItem extends EmailOutcomeItem {
  id: number;
  ticket_id: string;
  message_id: string;
  chat_id?: string;
  intent_l1?: string | null;
  customer_email?: string;
  agent_name: string;
  sent_at: string;
  subject_line?: string;
  customer_message?: string;
  agent_reply_text?: string;
  qa_override_score?: number | null;
  compliance_issues?: string[];
  parameter_scores?: Record<string, any>;
  dispute_notes?: string;
  flag_id?: string;
  flag_raised_at?: string | null;
  flag_author_name?: string;
  raised_by_role?: string;
  challenged_params?: { param: string; note?: string }[];
  reviewed_by?: string;
  reviewed_at?: string;
  updated_at?: string;
  qa_name?: string;
  thread_summary?: any;
  internal_notes?: InternalNote[];
  /** The reply that was scored, as it was sent. */
  evaluated_reply?: {
    sentAt: string;
    authorName: string;
    authorRole: 'customer' | 'agent' | 'ai';
    /** Only when it is not agent_reply_text. */
    content?: string;
    attachments?: Array<{ filename: string; contentType: string; url?: string; inline?: boolean }>;
  };
}

export type EmailView = 'evaluated' | 'raised' | 'reviewed';

export const isDisputed = (item: EmailItem) => !!item.dispute_status && item.dispute_status !== 'None';
export const isPendingDispute = (item: EmailItem) => item.dispute_status === 'Raised' || item.dispute_status === 'Under_Review';
const currentScore = (item: EmailItem) => item.effective_score ?? item.quality_score ?? null;
/** What the IQS column shows. Only a reviewed dispute has a before and an after. */
const scoresIn = (view: EmailView, item: EmailItem) =>
  view === 'reviewed' ? scoreChange(item.quality_score, currentScore(item)) : { old: currentScore(item), updated: null };

export function sortEmails(items: EmailItem[], sort: SortState, view: EmailView, dateOf: (item: EmailItem) => string | null | undefined = i => i.sent_at) {
  return sortRows(items, sort, {
    date: dateOf,
    agent: i => i.agent_name,
    intent: i => i.intent_l1,
    iqs: i => scoresIn(view, i).old,
    newIqs: i => scoresIn(view, i).updated,
    dispute: i => i.dispute_status ?? '',
  });
}

const WIDTHS: Record<EmailView, number[]> = {
  evaluated: [12, 17, 30, 9, 15, 17],
  raised: [16, 32, 12, 18, 22],
  reviewed: [16, 28, 12, 13, 15, 16],
};
const dash = <span style={{ color: 'var(--qa-text-3)' }}>—</span>;
const oneLine: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const Score = ({ value }: { value: number | string | null }) => value == null ? dash : <span style={T.iqsText}>{Math.round(Number(value))}</span>;

export default function EmailQueue({ view, loading, loadingLabel, emptyText, notice, filters, paging, sort, onSort, agentFallback = 'Unassigned', dateHead = 'Date', dateOf = i => i.sent_at, lastCell, openId, onOpen, children }: {
  view: EmailView;
  loading: boolean;
  loadingLabel: string;
  emptyText: string;
  /** An error or message above the filter bar. */
  notice?: React.ReactNode;
  filters: { items: FilterItem[]; onReset: () => void; search: string; onSearch: (v: string) => void; placeholder: string };
  paging: { pageItems: EmailItem[]; total: number; page: number; pages: number; setPage: (p: number) => void; pageSize: number; setPageSize: (n: number) => void };
  sort: SortState;
  onSort: (key: string) => void;
  agentFallback?: string;
  dateHead?: string;
  dateOf?: (item: EmailItem) => string | null | undefined;
  /** Action (evaluated), Status (raised) or Outcome (reviewed). */
  lastCell: (item: EmailItem) => React.ReactNode;
  openId: string | null;
  onOpen: (id: string | null) => void;
  /** The opened row: an <EmailDetail> with this role's actions. */
  children: (item: EmailItem) => React.ReactNode;
}) {
  const evaluated = view === 'evaluated';
  const cols = WIDTHS[view];
  const right: React.CSSProperties = { textAlign: 'right' };
  const head = (k: string, label: string, style?: React.CSSProperties) => <SortTh k={k} sort={sort} onSort={onSort} style={{ ...T.th, ...style }}>{label}</SortTh>;
  const message = (body: React.ReactNode) => <tr><td colSpan={cols.length} style={{ ...T.td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>{body}</td></tr>;

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
      {notice}
      <QueueBar
        count={loading ? 'Loading…' : `Showing ${paging.pageItems.length} of ${paging.total}`}
        pageSize={paging.pageSize} onPageSize={paging.setPageSize}
        {...filters}
      />
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>{cols.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
          <thead>
            <tr>
              <th style={T.th}>Ticket ID</th>
              {head('agent', 'Agent')}
              {evaluated && head('intent', 'Disposition')}
              {head('iqs', view === 'reviewed' ? 'Old IQS' : 'IQS', right)}
              {view === 'reviewed' && head('newIqs', 'Updated IQS', right)}
              {head('date', dateHead)}
              {evaluated ? head('dispute', 'Action', right) : <th style={T.th}>{view === 'raised' ? 'Status' : 'Outcome'}</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? message(<Skeleton label={loadingLabel} />) : paging.pageItems.length === 0 ? message(emptyText) : paging.pageItems.map(item => {
              const open = openId === item.message_id;
              const { old, updated } = scoresIn(view, item);
              return (
                <Fragment key={item.message_id}>
                  <tr
                    {...rowProps(() => onOpen(open ? null : item.message_id))}
                    style={{ background: open ? 'var(--accent-weak)' : undefined }}
                    onMouseEnter={e => { if (!open) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                    onMouseLeave={e => { if (!open) e.currentTarget.style.background = ''; }}
                  >
                    <td style={T.tdMono}><TicketLinkButton id={item.chat_id ?? item.ticket_id} label={item.chat_id ?? `${item.ticket_id.slice(0, 8)}…`} /></td>
                    <td style={{ ...T.td, ...oneLine, fontWeight: 500 }}>{item.agent_name || agentFallback}</td>
                    {evaluated && <td style={{ ...T.td, ...oneLine }}>{intentLabel(item.intent_l1)}</td>}
                    <td style={T.tdNum}><Score value={old} /></td>
                    {view === 'reviewed' && <td style={T.tdNum}><Score value={updated} /></td>}
                    <td style={{ ...T.td, whiteSpace: 'nowrap' }}><T.DateTime value={dateOf(item)} /></td>
                    <td style={{ ...T.td, fontSize: 13, color: 'var(--qa-text-2)', textAlign: evaluated ? 'right' : 'left' }}>{lastCell(item) ?? dash}</td>
                  </tr>
                  {open && (
                    <tr className="eval-panel-row" ref={holdPage}>
                      <td colSpan={cols.length} className="eval-panel-cell">{children(item)}</td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={paging.page} pages={paging.pages} onPage={paging.setPage} />
    </div>
  );
}

/** The opened row: conversation left, score and parameters right, and a Dispute tab when `thread` is given. */
export function EmailDetail({ item, reply, showOriginalScore = false, scoreAction, thread, params, onClose, children }: {
  item: EmailItem;
  /** The evaluated reply, when the role sees more than its text (author, attachments). */
  reply?: { authorName?: string; role?: 'agent' | 'ai' | 'customer'; sentAt?: string; content?: string; attachments?: Array<{ filename: string; url?: string }> };
  showOriginalScore?: boolean;
  scoreAction?: React.ReactNode;
  thread?: React.ReactNode;
  params: React.ReactNode;
  onClose: () => void;
  /** Below the parameters, e.g. the box for writing a dispute. */
  children?: React.ReactNode;
}) {
  const [queryOpen, setQueryOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const score = currentScore(item);
  return (
    <EmailSplit
      conversation={<>
        <CxEmailCoreQueryToggle
          isOpen={queryOpen}
          onToggle={() => setQueryOpen(v => !v)}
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
        {!!item.internal_notes?.length && <InternalNotesBlock notes={item.internal_notes} />}
        <CxEmailOutboundCard
          authorName={reply?.authorName || item.agent_name || 'Unassigned'}
          role={reply?.role ?? 'agent'}
          sentAt={reply?.sentAt || item.sent_at}
          content={reply?.content || item.agent_reply_text}
          attachments={reply?.attachments}
          isHighlighted
          footerText={score !== null ? `✓ Quality evaluation applied to this reply with full preceding thread context. · IQS Score: ${Math.round(Number(score))}%` : null}
        />
      </>}
      header={
        <CxEmailScoreCard
          onClose={onClose}
          score={score}
          originalAiScore={showOriginalScore ? item.quality_score : undefined}
          isOverridden={showOriginalScore && item.qa_override_score != null}
          scoreRing={<ScoreRing score={score} />}
          rightAction={scoreAction}
        />
      }
      thread={thread}
      scoring={<>
        <CxEmailComplianceBanner parameterScores={item.parameter_scores} complianceIssues={item.compliance_issues} compliancePassed={item.compliance_passed} />
        {params}
        {children}
      </>}
    />
  );
}

/** The Dispute tab: what was challenged, the conversation, then this role's buttons. */
export function EmailDisputeThread({ item, emailParams, raisedByRole, raisedByName, children }: {
  item: EmailItem;
  emailParams: { key: string; name: string }[];
  raisedByRole: string;
  raisedByName: string;
  children?: React.ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <DisputedChips params={item.challenged_params} name={k => emailParams.find(d => d.key === k)?.name || k} />
      <DisputeThread
        flagId={item.flag_id || item.message_id}
        agentNote={item.dispute_notes}
        agentName={item.agent_name}
        raisedByRole={raisedByRole}
        raisedByName={raisedByName}
        reviewedBy={item.reviewed_by}
        qaName={item.qa_name || item.reviewed_by}
        reviewerRole={item.dispute_status === 'TL_Resolved' ? 'tl' : 'quality'}
        flaggedAt={item.sent_at}
        reviewedAt={item.reviewed_at}
        compact
      />
      {children}
    </div>
  );
}
