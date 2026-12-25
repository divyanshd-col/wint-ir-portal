'use client';

import { Fragment } from 'react';
import { QueueBar, type FilterItem } from './FilterMenu';
import { rowProps } from './rowClick';
import { Pager } from './TablePaging';
import { SortTh, sortRows, type SortState } from './sort';
import * as T from './tableStyles';
import TicketLinkButton from './TicketLinkButton';
import { CsatPill } from './csat';
import { DisputeThread } from './DisputeThread';
import { DisputedChips } from './DisputePane';
import { formatParamLabel, getDisputeClassification } from '@/lib/quality';
import Skeleton from '@/components/shell/Skeleton';

/*
 * The one chat table for IR agents and team leads. The role's own page (components/ir/MyQualityChatsPage,
 * components/tl/QualityChatsPage) decides what is loaded, which filters there are and what the opened row offers.
 * The opened row is IRScorePanel or EvalPanel, both built from ChatPanelParts.
 */

/** One line of the table; `data` is the role's own record, handed back when the row is opened. */
export interface ChatRow<D> {
  key: string;
  chatId: string;
  agentName: string;
  /** The score, or the score before review in the reviewed view. */
  iqs: number | null;
  newIqs?: number | null;
  callIqs: number | null;
  /** Shown when there is no call score. */
  callNote?: string;
  csat?: string | number | null;
  date?: string | null;
  reviewer?: string;
  /** Action (evaluated), Status (raised) or Outcome (reviewed). */
  last: React.ReactNode;
  data: D;
}

export type ChatView = 'evaluated' | 'raised' | 'reviewed';

export function sortChats<D>(rows: ChatRow<D>[], sort: SortState): ChatRow<D>[] {
  return sortRows(rows, sort, { agent: r => r.agentName, iqs: r => r.iqs, newIqs: r => r.newIqs, call: r => r.callIqs, csat: r => r.csat, date: r => r.date });
}

const right: React.CSSProperties = { textAlign: 'right' };
const oneLine: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const quiet = (text: string) => <span style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>{text}</span>;
const score = (value: number | null | undefined, empty: string) => value == null ? quiet(empty) : <span style={T.iqsText}>{value}</span>;

export default function ChatQueue<D>({ view, loading, loadingLabel, emptyText, notice, filters, paging, sort, onSort, dateHead, reviewer = false, openKey, onOpen, children }: {
  view: ChatView;
  loading: boolean;
  loadingLabel: string;
  emptyText: string;
  notice?: React.ReactNode;
  filters: { leading?: React.ReactNode; items: FilterItem[]; onReset: () => void; search: string; onSearch: (v: string) => void; placeholder?: string };
  paging: { pageItems: ChatRow<D>[]; total: number; page: number; pages: number; setPage: (p: number) => void; pageSize: number; setPageSize: (n: number) => void };
  sort: SortState;
  onSort: (key: string) => void;
  /** The date column's title; no title, no column. */
  dateHead?: string;
  /** Adds a Reviewed by column. */
  reviewer?: boolean;
  openKey: string | null;
  onOpen: (key: string | null) => void;
  /** The opened row, a panel that draws its own <tr>. */
  children: (row: ChatRow<D>, colSpan: number) => React.ReactNode;
}) {
  const evaluated = view === 'evaluated';
  // Widths are shares, so they still fill the table when an optional column is left out.
  const widths = [16, evaluated ? 24 : 22, 10, ...(view === 'reviewed' ? [12] : []), 11, ...(evaluated ? [13] : []), ...(dateHead ? [14] : []), ...(reviewer ? [16] : []), 16];
  const sum = widths.reduce((a, b) => a + b, 0);
  const head = (k: string, label: string, style?: React.CSSProperties) => <SortTh k={k} sort={sort} onSort={onSort} style={{ ...T.th, ...style }}>{label}</SortTh>;
  const message = (body: React.ReactNode) => <tr><td colSpan={widths.length} style={{ ...T.td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>{body}</td></tr>;

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
      {notice}
      <QueueBar
        count={loading ? 'Loading…' : `Showing ${paging.pageItems.length} of ${paging.total}`}
        pageSize={paging.pageSize} onPageSize={paging.setPageSize}
        placeholder={view === 'evaluated' ? 'Search ID or phone…' : 'Search chat ID…'}
        {...filters}
      />
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${(w / sum) * 100}%` }} />)}</colgroup>
          <thead>
            <tr>
              <th style={T.th}>Chat ID</th>
              {head('agent', 'Agent')}
              {head('iqs', view === 'reviewed' ? 'Old IQS' : 'IQS', right)}
              {view === 'reviewed' && head('newIqs', 'Updated IQS', right)}
              {head('call', 'Call IQS', right)}
              {evaluated && head('csat', 'CSAT', { paddingLeft: 32 })}
              {dateHead && head('date', dateHead, evaluated ? undefined : { paddingLeft: 32 })}
              {reviewer && <th style={T.th}>Reviewed by</th>}
              <th style={evaluated ? { ...T.th, ...right } : T.th}>{evaluated ? 'Action' : view === 'raised' ? 'Status' : 'Outcome'}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? message(<Skeleton label={loadingLabel} />) : paging.pageItems.length === 0 ? message(emptyText) : paging.pageItems.map(row => {
              const open = openKey === row.key;
              return (
                <Fragment key={row.key}>
                  <tr
                    {...rowProps(() => onOpen(open ? null : row.key))}
                    style={{ background: open ? 'var(--accent-weak)' : undefined }}
                    onMouseEnter={e => { if (!open) e.currentTarget.style.background = 'var(--qa-fill-light)'; }}
                    onMouseLeave={e => { if (!open) e.currentTarget.style.background = ''; }}
                  >
                    <td style={{ ...T.tdMono, ...oneLine }}>{/^\d+$/.test(row.chatId) ? <TicketLinkButton id={row.chatId} /> : row.chatId}</td>
                    <td style={{ ...T.td, ...oneLine, fontWeight: 500 }}>{row.agentName}</td>
                    <td style={T.tdNum}>{score(row.iqs, 'NIL')}</td>
                    {view === 'reviewed' && <td style={T.tdNum}>{score(row.newIqs, '—')}</td>}
                    <td style={T.tdNum}>{score(row.callIqs, row.callNote ?? '—')}</td>
                    {evaluated && <td style={{ ...T.td, paddingLeft: 32 }}><CsatPill value={row.csat} /></td>}
                    {dateHead && <td style={{ ...T.td, whiteSpace: 'nowrap', ...(evaluated ? {} : { paddingLeft: 32 }) }}><T.DateTime value={row.date} /></td>}
                    {reviewer && <td style={{ ...T.td, ...oneLine, fontSize: 13 }} title={row.reviewer}>{row.reviewer}</td>}
                    <td style={{ ...T.td, fontSize: 13, color: 'var(--qa-text-2)', textAlign: evaluated ? 'right' : 'left' }}>{row.last ?? quiet('—')}</td>
                  </tr>
                  {open && children(row, widths.length)}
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

/** The Dispute tab: what was challenged, the conversation, then this role's buttons. */
export function ChatDisputeThread({ challengedParams, conversationType, children, ...thread }: {
  challengedParams: { param: string; note: string }[];
  conversationType?: string;
  children?: React.ReactNode;
} & Omit<React.ComponentProps<typeof DisputeThread>, 'compact'>) {
  return (
    <>
      {challengedParams.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="eval-chip eval-chip-disputed">Target: {getDisputeClassification(challengedParams, conversationType).label}</span>
          <DisputedChips params={challengedParams} name={formatParamLabel} />
        </div>
      )}
      <DisputeThread {...thread} compact />
      {children}
    </>
  );
}
