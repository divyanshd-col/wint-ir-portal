'use client';
import React, { useState } from 'react';
import type { DispositionRow } from './QAAnalyticsDashboard';

interface Props {
  rows:        DispositionRow[];
  loading:     boolean;
  periodLabel: string;
  totalChatIQS?: number | null;
  totalCallIQS?: number | null;
}

function fmt(v: number | null, suffix = '%') {
  if (v == null) return '—';
  return `${v}${suffix}`;
}

function fmtIQS(v: number | null) {
  return v == null ? '—' : String(v);
}

function fmtTime(secs: number | null) {
  if (secs == null) return '—';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.round(secs % 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2,'0')}m`;
  return `${m}m ${s.toString().padStart(2,'0')}s`;
}

type SortCol = 'count' | 'csatChat' | 'csatCall' | 'aiChatCsat' | 'pctDeflected' | 'iqsChat' | 'iqsCall' | 'resolutionSecs';

// Email CSAT and IQS are not tracked per intent, so they have no column rather than a column of dashes.
const COLUMNS: { col: Exclude<SortCol, 'count'>; group?: 'CSAT' | 'IQS'; label: string; format: (v: number | null) => string }[] = [
  { col: 'csatChat',       group: 'CSAT', label: 'Chats',           format: fmt },
  { col: 'csatCall',       group: 'CSAT', label: 'Calls',           format: fmt },
  { col: 'aiChatCsat',     group: 'CSAT', label: 'AI Chat',         format: fmt },
  { col: 'iqsChat',        group: 'IQS',  label: 'Chats',           format: fmtIQS },
  { col: 'iqsCall',        group: 'IQS',  label: 'Calls',           format: fmtIQS },
  { col: 'pctDeflected',                  label: '% Deflected',     format: fmt },
  { col: 'resolutionSecs',                label: 'Resolution Time', format: fmtTime },
];

function downloadCSV(rows: DispositionRow[]) {
  const lines = [['Intent', 'Count', 'Count %', ...COLUMNS.map(c => c.group ? `${c.group} · ${c.label}` : c.label)].join(',')];
  const add = (label: string, r: DispositionRow | DispositionRow['children'][number]) =>
    lines.push([`"${label}"`, r.count, fmt(r.pct), ...COLUMNS.map(c => c.format(r[c.col]))].join(','));

  for (const row of rows) {
    add(row.disposition, row);
    for (const child of row.children) add(`  ${child.subDisposition}`, child);
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = 'qa-by-disposition.csv'; a.click();
  URL.revokeObjectURL(url);
}

const DownloadIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/>
  </svg>
);

export default function DispositionTreeTable({ rows, loading, periodLabel, totalChatIQS, totalCallIQS }: Props) {
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const [sortCol, setSortCol]   = useState<SortCol>('count');
  const [sortDir, setSortDir]   = useState<'desc' | 'asc'>('desc');

  function toggle(key: string) {
    setOpenKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSort(col: SortCol) {
    if (sortCol === col) {
      setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    } else {
      setSortCol(col);
      setSortDir('desc');
    }
  }

  const compare = (a: { [k in SortCol]: number | null }, b: { [k in SortCol]: number | null }) => {
    const av = a[sortCol] ?? -Infinity;
    const bv = b[sortCol] ?? -Infinity;
    return sortDir === 'desc' ? bv - av : av - bv;
  };
  const sortedRows = [...rows].sort(compare);

  const th: React.CSSProperties = {
    position: 'sticky', top: 0, zIndex: 2,
    height: 32, background: 'var(--qa-gray-50)', borderBottom: '1px solid var(--qa-border)',
    fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-2)',
    fontWeight: 500, textAlign: 'left', padding: '0 12px', whiteSpace: 'nowrap',
  };
  const td: React.CSSProperties = {
    padding: '0 12px', borderBottom: '1px solid var(--qa-border-sub)',
    fontSize: 14, color: 'var(--qa-text)', verticalAlign: 'middle', height: 48,
  };
  const tdNum: React.CSSProperties = { ...td, textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontSize: 13, whiteSpace: 'nowrap' };
  const tdChild: React.CSSProperties = { ...td, height: 44, paddingLeft: 44, color: 'var(--qa-text-2)', fontSize: 13 };
  const tdChildNum: React.CSSProperties = { ...tdNum, height: 44 };
  const columnCount = COLUMNS.length + 2;

  const sortHeader = (col: SortCol, label: string, extra?: React.CSSProperties, rowSpan?: number) => (
    <th key={col} rowSpan={rowSpan} aria-sort={sortCol === col ? (sortDir === 'desc' ? 'descending' : 'ascending') : undefined}
      style={{ ...th, textAlign: 'right', ...extra }}>
      <button type="button" onClick={() => handleSort(col)}
        style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', textTransform: 'inherit', letterSpacing: 'inherit', cursor: 'pointer' }}>
        {label}
        <span aria-hidden style={{ marginLeft: 4, fontSize: 10, opacity: sortCol === col ? 1 : 0.25 }}>
          {sortCol !== col ? '⇅' : sortDir === 'desc' ? '↓' : '↑'}
        </span>
      </button>
    </th>
  );

  // Weighted by count, only over rows that have the metric. Junk is excluded from IQS.
  function total(col: (typeof COLUMNS)[number]['col']): number | null {
    if (col === 'iqsChat' && totalChatIQS != null) return totalChatIQS;
    if (col === 'iqsCall' && totalCallIQS != null) return totalCallIQS;
    if (col === 'pctDeflected') {
      const all = rows.reduce((s, r) => s + r.count, 0);
      const deflected = rows.reduce((s, r) => s + (r.pctDeflected != null ? r.pctDeflected / 100 * r.count : 0), 0);
      return all ? Math.round(deflected / all * 1000) / 10 : null;
    }
    const valid = rows.filter(r => r[col] != null && !(col.startsWith('iqs') && r.disposition.toLowerCase().includes('junk')));
    const weight = valid.reduce((s, r) => s + r.count, 0);
    return weight ? Math.round(valid.reduce((s, r) => s + (r[col] as number) * r.count, 0) / weight * 10) / 10 : null;
  }

  const totStyle: React.CSSProperties = {
    ...td, position: 'sticky', bottom: 0, zIndex: 2,
    background: 'var(--qa-gray-50)', fontWeight: 600, borderTop: '1px solid var(--qa-border)',
  };
  const totNumStyle: React.CSSProperties = { ...totStyle, textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontSize: 13 };
  const share = (count: number, pct: React.ReactNode) => (
    <>{count.toLocaleString()} <span style={{ color: 'var(--qa-text-3)', fontSize: 12 }}>{pct}</span></>
  );
  const hover = {
    onMouseEnter: (e: React.MouseEvent<HTMLTableRowElement>) => (e.currentTarget.style.background = 'var(--qa-fill-light)'),
    onMouseLeave: (e: React.MouseEvent<HTMLTableRowElement>) => (e.currentTarget.style.background = ''),
  };

  return (
    <div style={{ background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 8, overflow: 'hidden' }}>
      {/* Panel header */}
      <div style={{
        padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: '1px solid var(--qa-border)',
      }}>
        <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--qa-text)' }}>CSAT and IQS by intent · {periodLabel}</span>
        <button
          onClick={() => downloadCSV(rows)}
          disabled={loading || !rows.length}
          title="Export as CSV"
          aria-label="Export as CSV"
          style={{
            width: 28, height: 28, border: '1px solid var(--qa-border)', borderRadius: 6,
            background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <DownloadIcon />
        </button>
      </div>

      <div style={{ maxHeight: 480, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th rowSpan={2} style={{ ...th, width: '24%' }}>Intent</th>
              {sortHeader('count', 'Count', undefined, 2)}
              <th colSpan={3} scope="colgroup" style={{ ...th, textAlign: 'center' }}>CSAT</th>
              <th colSpan={2} scope="colgroup" style={{ ...th, textAlign: 'center' }}>IQS</th>
              {COLUMNS.filter(c => !c.group).map(c => sortHeader(c.col, c.label, undefined, 2))}
            </tr>
            <tr>
              {COLUMNS.filter(c => c.group).map(c => sortHeader(c.col, c.label, { top: 32 }))}
            </tr>
          </thead>

          <tbody>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  {Array.from({ length: columnCount }).map((_, j) => (
                    <td key={j} style={j === 0 ? td : tdNum}>
                      <div className="animate-pulse motion-reduce:animate-none" style={{ height: 12, background: 'var(--qa-fill-light)', borderRadius: 4, width: j === 0 ? '60%' : '40%' }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columnCount} style={{ ...td, textAlign: 'center', color: 'var(--qa-text-3)', padding: '32px 16px' }}>
                  No data for this period
                </td>
              </tr>
            ) : (
              <>
                {sortedRows.map(row => {
                  const isOpen = openKeys.has(row.disposition);
                  const hasChildren = row.children.length > 0;

                  return (
                    <React.Fragment key={row.disposition}>
                      {/* Parent row */}
                      <tr onClick={() => hasChildren && toggle(row.disposition)} style={{ cursor: hasChildren ? 'pointer' : 'default' }} {...hover}>
                        <td style={td}>
                          {hasChildren ? (
                            // the click bubbles to the row, which toggles
                            <button type="button" aria-expanded={isOpen} style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                              <span aria-hidden style={{
                                display: 'inline-block', width: 10, marginRight: 10, fontSize: 10,
                                color: 'var(--qa-text-2)',
                                transform: isOpen ? 'rotate(90deg)' : 'none',
                                transition: 'transform 0.15s',
                              }}>▶</span>
                              {row.disposition}
                            </button>
                          ) : row.disposition}
                        </td>
                        <td style={tdNum}>{share(row.count, fmt(row.pct))}</td>
                        {COLUMNS.map(c => <td key={c.col} style={tdNum}>{c.format(row[c.col])}</td>)}
                      </tr>

                      {/* Child rows, sorted by the same column */}
                      {isOpen && [...row.children].sort(compare).map(child => (
                        <tr key={`${row.disposition}:${child.subDisposition}`} {...hover}>
                          <td style={tdChild}>{child.subDisposition}</td>
                          <td style={tdChildNum}>{share(child.count, fmt(child.pct))}</td>
                          {COLUMNS.map(c => <td key={c.col} style={tdChildNum}>{c.format(child[c.col])}</td>)}
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}

                {/* Total row */}
                <tr>
                  <td style={totStyle}>Total</td>
                  <td style={totNumStyle}>{share(rows.reduce((s, r) => s + r.count, 0), '100%')}</td>
                  {COLUMNS.map(c => <td key={c.col} style={totNumStyle}>{c.format(total(c.col))}</td>)}
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
