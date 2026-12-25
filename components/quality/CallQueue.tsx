'use client';

import { Fragment } from 'react';
import { QueueBar, type FilterItem } from './FilterMenu';
import { rowProps } from './rowClick';
import { Pager } from './TablePaging';
import { SortTh, sortRows, type SortState } from './sort';
import * as T from './tableStyles';
import TicketLinkButton from './TicketLinkButton';
import Skeleton from '@/components/shell/Skeleton';

/*
 * The one call table for IR agents and team leads. The role's own page (components/ir/MyQualityCallsPage,
 * components/tl/TLQualityCallsPage) decides what is loaded, which filters there are and what the opened row
 * (CallEvalPanel) offers.
 */

/** One line of the table; `data` is the role's own record, handed back when the row is opened. */
export interface CallRow<D> {
  key: string;
  callId: string;
  chatId?: string | null;
  agentName?: string;
  disposition?: string;
  mobile?: string | null;
  /** The score, or the score before review in the reviewed view. */
  iqs: number | null;
  newIqs?: number | null;
  /** An earlier score, struck through before `iqs`. */
  wasIqs?: number | null;
  date?: string | null;
  reviewedAt?: string | null;
  /** What the Status or Outcome column sorts by. */
  status?: string;
  /** Action (evaluated), Status (raised) or Outcome (reviewed). */
  last: React.ReactNode;
  data: D;
}

export type CallView = 'evaluated' | 'raised' | 'reviewed';

export function sortCalls<D>(rows: CallRow<D>[], sort: SortState): CallRow<D>[] {
  return sortRows(rows, sort, {
    agent: r => r.agentName, disp: r => r.disposition, mobile: r => r.mobile, iqs: r => r.iqs, newIqs: r => r.newIqs,
    date: r => r.date, reviewed: r => r.reviewedAt, status: r => r.status,
  });
}

interface Column { key: string; head: string; width: number; sort?: boolean; th?: React.CSSProperties; td: React.CSSProperties; cell: (r: CallRow<unknown>) => React.ReactNode }

const right: React.CSSProperties = { textAlign: 'right' };
const gap: React.CSSProperties = { paddingLeft: 32 }; // keeps the date clear of the right-aligned score before it
const oneLine: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const quiet = (text: string) => <span style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>{text}</span>;
const score = (value: number | null | undefined, empty: string) => value == null ? quiet(empty) : <span style={T.iqsText}>{value}</span>;

function columns(view: CallView, dateHead: string, agent: boolean, reviewed: boolean): Column[] {
  const evaluated = view === 'evaluated';
  const all: (Column | false)[] = [
    { key: 'id', head: 'Call ID', width: 13, td: { ...T.tdMono, ...oneLine }, cell: r => <span title={r.callId}>{r.callId}</span> },
    { key: 'chat', head: 'Linked chat', width: 12, td: { ...T.td, ...oneLine }, cell: r => r.chatId ? <TicketLinkButton id={r.chatId} /> : quiet('—') },
    agent && { key: 'agent', head: 'Agent', width: 14, sort: true, td: { ...T.td, ...oneLine, fontWeight: 500 }, cell: r => r.agentName },
    evaluated && { key: 'disp', head: 'Disposition', width: 17, sort: true, td: T.td, cell: r => r.disposition || quiet('—') },
    { key: 'mobile', head: 'Mobile', width: 13, sort: true, td: { ...T.tdMono, ...oneLine }, cell: r => r.mobile || quiet('—') },
    { key: 'iqs', head: view === 'reviewed' ? 'Old IQS' : 'IQS', width: 9, sort: true, th: right, td: T.tdNum, cell: r => <>
      {r.wasIqs != null && <span style={{ color: 'var(--qa-text-3)' }}><s>{r.wasIqs}</s> → </span>}{score(r.iqs, 'NIL')}
    </> },
    view === 'reviewed' && { key: 'newIqs', head: 'Updated IQS', width: 11, sort: true, th: right, td: T.tdNum, cell: r => score(r.newIqs, '—') },
    { key: 'date', head: dateHead, width: 14, sort: true, th: gap, td: { ...T.td, ...gap, whiteSpace: 'nowrap' }, cell: r => <T.DateTime value={r.date} /> },
    reviewed && { key: 'reviewed', head: 'Reviewed', width: 12, sort: true, td: { ...T.td, whiteSpace: 'nowrap' }, cell: r => <T.DateTime value={r.reviewedAt} /> },
    { key: 'status', head: evaluated ? 'Action' : view === 'raised' ? 'Status' : 'Outcome', width: 13, sort: !evaluated, th: evaluated ? right : undefined,
      td: { ...T.td, fontSize: 13, color: 'var(--qa-text-2)', textAlign: evaluated ? 'right' : 'left' }, cell: r => r.last ?? quiet('—') },
  ];
  return all.filter(c => !!c);
}

export default function CallQueue<D>({ view, loading, loadingLabel, emptyText, notice, filters, paging, sort, onSort, dateHead, agent = false, reviewed = false, openKey, onOpen, children }: {
  view: CallView;
  loading: boolean;
  loadingLabel: string;
  emptyText: string;
  notice?: React.ReactNode;
  filters: { items: FilterItem[]; onReset: () => void; search: string; onSearch: (v: string) => void };
  paging: { pageItems: CallRow<D>[]; total: number; page: number; pages: number; setPage: (p: number) => void; pageSize: number; setPageSize: (n: number) => void };
  sort: SortState;
  onSort: (key: string) => void;
  dateHead: string;
  /** Adds an Agent column. */
  agent?: boolean;
  /** Adds a Reviewed (date) column. */
  reviewed?: boolean;
  openKey: string | null;
  onOpen: (key: string | null) => void;
  /** The opened row, a panel that draws its own <tr>. */
  children: (row: CallRow<D>, colSpan: number) => React.ReactNode;
}) {
  const cols = columns(view, dateHead, agent, reviewed);
  // Widths are shares, so they still fill the table when an optional column is left out.
  const sum = cols.reduce((n, c) => n + c.width, 0);
  const message = (body: React.ReactNode) => <tr><td colSpan={cols.length} style={{ ...T.td, textAlign: 'center', color: 'var(--qa-text-3)', padding: 32 }}>{body}</td></tr>;

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8 }}>
      {notice}
      <QueueBar
        count={loading ? 'Loading…' : `Showing ${paging.pageItems.length} of ${paging.total}`}
        pageSize={paging.pageSize} onPageSize={paging.setPageSize}
        placeholder="Search call ID or phone…"
        {...filters}
      />
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>{cols.map(c => <col key={c.key} style={{ width: `${(c.width / sum) * 100}%` }} />)}</colgroup>
          <thead>
            <tr>
              {cols.map(c => c.sort
                ? <SortTh key={c.key} k={c.key} sort={sort} onSort={onSort} style={{ ...T.th, ...c.th }}>{c.head}</SortTh>
                : <th key={c.key} style={{ ...T.th, ...c.th }}>{c.head}</th>)}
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
                    {cols.map(c => <td key={c.key} style={c.td}>{c.cell(row)}</td>)}
                  </tr>
                  {open && children(row, cols.length)}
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
