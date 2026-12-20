'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toCsv } from '@/lib/bonds/derive';
import { PLATFORM_LABEL, type BondView, type HistoryPoint, type Platform, type PlatformView, type TrackerData } from '@/lib/bonds/types';
import { compareWithWint, competitorOnly, type CompareResult } from '@/lib/bonds/compare';
import { commonWithWint, issuerGroups, tenureRows, type IsinGroup, type IssuerGroup, type TenureRow } from '@/lib/bonds/entity';
import { applyFilters, DEFAULT_FILTERS, sanitizeFilters, type FilterState } from '@/lib/bonds/filters';
import { resolveColumns, sanitizePrefs, type ColumnPrefs } from '@/lib/bonds/columnState';
import { DataTable, tableCsvRows, type ColumnDef } from './table/DataTable';
import { ColumnPicker } from './table/ColumnPicker';
import { FilterBar } from './FilterBar';
import { usePersistentState } from './usePersistentState';
import { CommonSummary, TenureOptions } from './CommonWithWint';
import { GapSummary } from './WintVsMarket';
import { bondColumns, commonColumns, gapColumns, missingColumns, sameIsinColumns, type SameIsinRow } from './columns';
import { C, Muted, Popover, fmtIst, months, pct } from './ui';
import { soldText } from '@/lib/bonds/format';
import Skeleton from '@/components/shell/Skeleton';

const TABS = [
  ['common', 'Shared issuers', 'Issuers Wint sells that others also sell'],
  ['gaps', 'Who pays more', 'Each Wint bond vs the same bond elsewhere'],
  ['missing', 'Not on Wint', 'Bonds others sell that Wint doesn’t'],
  ['all', 'All bonds', 'Every bond on all 4 platforms'],
  ['same', 'Sold by 2+', 'Same bond on 2+ competitors'],
  ['changes', 'Since last run', 'New, gone and YTM moves'],
] as const;
type Tab = (typeof TABS)[number][0];
type GapShow = 'listed' | 'losing' | 'different_tenure' | 'only_wint' | 'all';

interface ViewState { tab: Tab; filters: FilterState; columns: Partial<Record<Tab, ColumnPrefs>>; gapShow: GapShow }
const DEFAULT_VIEW: ViewState = { tab: 'common', filters: DEFAULT_FILTERS, columns: {}, gapShow: 'listed' };

const toggleKey = (s: Set<string>, k: string) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; };

function sanitizeView(raw: unknown): ViewState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const tab = TABS.some(([k]) => k === r.tab) ? (r.tab as Tab) : DEFAULT_VIEW.tab;
  const columns: Partial<Record<Tab, ColumnPrefs>> = {};
  const rc = (r.columns && typeof r.columns === 'object' ? r.columns : {}) as Record<string, unknown>;
  for (const [k] of TABS) { const p = sanitizePrefs(rc[k]); if (p) columns[k] = p; }
  const gapShow = ['listed', 'losing', 'different_tenure', 'only_wint', 'all'].includes(r.gapShow as string) ? (r.gapShow as GapShow) : 'listed';
  return { tab, filters: sanitizeFilters(r.filters), columns, gapShow };
}

/** One quiet line: live bonds per source and when data last arrived; a ⚠ (tooltip) only where a source had trouble. */
function SourceLine({ data, bonds }: { data: TrackerData; bonds: BondView[] }) {
  return (
    <div className={`mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${C.sub}`}>
      {data.platforms.map((p: PlatformView) => {
        const live = bonds.filter((b) => b.platform === p.platform && b.status === 'live').length;
        const issues = [p.lastAttempt?.error, ...(p.lastAttempt?.warnings ?? []), p.stale ? 'Data older than 24 h' : null, p.lastAttempt?.status === 'disabled' ? 'Disabled' : null].filter(Boolean) as string[];
        return (
          <span key={p.platform} title={`${live} live · ${p.count} listed · ${fmtIst(p.lastSuccessAt)}`}>
            {p.label} <span className="font-medium text-[var(--color-text-primary)] tabular-nums">{live}</span>
            {issues.length > 0 && <span className={`ml-1 cursor-help ${C.muted}`} title={issues.join('\n')}>⚠</span>}
          </span>
        );
      })}
      <span className={C.muted}>Updated {fmtIst(data.lastRunAt)}</span>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className={`${C.card} p-4 space-y-3`} aria-busy="true" aria-label="Loading">
      {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-4 rounded bg-[var(--color-background-tertiary)] animate-pulse" style={{ width: `${92 - (i % 3) * 14}%` }} />)}
    </div>
  );
}

function Panel({ bond, all, onClose }: { bond: BondView; all: BondView[]; onClose: () => void }) {
  const [points, setPoints] = useState<HistoryPoint[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const q = bond.isin ? `isin=${bond.isin}` : `platform=${bond.platform}&id=${encodeURIComponent(bond.platformBondId)}`;
    fetch(`/api/bonds?${q}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Failed');
      setPoints(j.history);
    }).catch((e) => setErr(e.message));
  }, [bond]);
  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/45" onClick={onClose}>
      <aside className="h-full w-full max-w-3xl overflow-y-auto bg-[var(--color-background-primary)] border-l border-[var(--color-border-tertiary)] px-6 py-5 shadow-[0_0_32px_rgba(0,0,0,0.08)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">{bond.issuer}</h2>
            <Muted>{bond.isin ?? PLATFORM_LABEL[bond.platform]}</Muted>
          </div>
          <button onClick={onClose} className={C.btn} aria-label="Close">✕</button>
        </div>
        <h3 className={`mt-6 text-xs font-medium ${C.sub}`}>Tenure options</h3>
        <TenureOptions bond={bond} all={all} />
        <h3 className={`mt-8 text-xs font-medium ${C.sub}`}>History</h3>
        {err && <p className={`mt-2 text-xs ${C.sub}`}>Couldn&apos;t load history: {err}</p>}
        {!points && !err && <p className={`mt-2 text-xs ${C.muted}`}><Skeleton label="Loading history" /></p>}
        {points && (
          <table className="mt-2 w-full text-xs">
            <thead className={C.muted}><tr className="text-left text-[11px] [&>th]:py-1.5 [&>th]:font-medium [&>th]:px-1.5"><th>Run</th><th>Platform</th><th className="text-right">YTM</th><th className="text-right">Sold</th><th className="text-right">Tenure</th></tr></thead>
            <tbody>
              {[...points].reverse().map((p, i) => (
                <tr key={i} className="border-t border-[var(--color-border-tertiary)] [&>td]:py-1.5 [&>td]:px-1.5">
                  <td className="whitespace-nowrap">{fmtIst(p.at)}</td>
                  <td>{PLATFORM_LABEL[p.platform]}{p.platformBondId.includes(':autosell:') || p.platformBondId.includes(':flexi:') ? <span className={C.muted}> · early exit</span> : null}</td>
                  <td className="text-right tabular-nums">{pct(p.xirrPct)}</td>
                  <td className="text-right tabular-nums">{soldText(p.soldOutPct)}</td>
                  <td className="text-right tabular-nums">{months(p.tenureMonths)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </aside>
    </div>
  );
}

const LEGEND = [
  'Rank #n = place in the platform’s default listing',
  'Gap = competitor − Wint, in bps (+ means they pay more)',
  'Wint YTM = base, as a logged-out visitor sees it',
  'Offers compared only at the same ISIN and tenure (±1 mo)',
  'Issuers matched by the issuer code in the ISIN',
  '~ date = estimated · ⏱ = older than 24 h · * = Grip top-tier rate',
];

export default function BondTracker({ canRun }: { canRun: boolean }) {
  const [data, setData] = useState<TrackerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<BondView | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedIsins, setExpandedIsins] = useState<Set<string>>(new Set());
  const [view, setView] = usePersistentState<ViewState>('bondTracker.v1', DEFAULT_VIEW, sanitizeView);
  const { tab, filters } = view;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch('/api/bonds', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Failed to load');
      setData(j);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const runNow = async () => {
    setRunning(true);
    setNotice(null);
    try {
      const r = await fetch('/api/bonds', { method: 'POST' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Run failed');
      setNotice(Object.entries(j.platforms as Record<string, { status: string; count: number }>).map(([p, s]) => `${PLATFORM_LABEL[p as Platform]} ${s.status === 'ok' ? s.count : s.status}`).join(' · '));
      await load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const bonds = useMemo(() => data?.bonds ?? [], [data]);
  /** Comparison tabs: Wint always kept, status judged inside the comparison. */
  const cmpBonds = useMemo(() => applyFilters(bonds, filters, { ignoreStatus: true, keepWint: true }), [bonds, filters]);
  const common = useMemo(() => commonWithWint(issuerGroups(cmpBonds)), [cmpBonds]);
  const comparisons = useMemo(() => compareWithWint(cmpBonds).filter((r) => r.wint.status !== 'not_listed'), [cmpBonds]);
  const gaps = useMemo(() => {
    const keep = (r: (typeof comparisons)[number]) =>
      view.gapShow === 'all' ? true : view.gapShow === 'only_wint' ? r.listedOn === 0 : view.gapShow === 'listed' ? r.listedOn > 0 : r.result === (view.gapShow as CompareResult);
    return comparisons.filter(keep).sort((a, b) => (b.best?.gapBps ?? -1e9) - (a.best?.gapBps ?? -1e9));
  }, [comparisons, view.gapShow]);
  const missing = useMemo(() => competitorOnly(cmpBonds), [cmpBonds]);
  const allRows = useMemo(() => [...applyFilters(bonds, filters)].sort((a, b) => (b.xirrPct ?? -1) - (a.xirrPct ?? -1)), [bonds, filters]);
  const changes = useMemo(() => applyFilters(bonds, filters, { ignoreStatus: true })
    .filter((b) => b.isNew || b.status === 'not_listed' || (b.deltaXirrPct ?? 0) !== 0 || (b.deltaSoldOutPct ?? 0) !== 0)
    .sort((a, b) => Math.abs(b.deltaXirrPct ?? 0) - Math.abs(a.deltaXirrPct ?? 0)), [bonds, filters]);
  const same = useMemo<SameIsinRow[]>(() => {
    const groups = new Map<string, BondView[]>();
    for (const b of applyFilters(bonds, filters)) {
      if (b.platform === 'wint' || !b.isin || b.status !== 'live' || b.instrumentType === 'Auto-sell') continue;
      groups.set(b.isin, [...(groups.get(b.isin) ?? []), b]);
    }
    return [...groups.entries()].filter(([, rs]) => new Set(rs.map((r) => r.platform)).size >= 2).map(([isin, rs]) => {
      const y = rs.map((r) => r.xirrPct).filter((x): x is number => x !== null);
      return { isin, issuer: rs[0].issuer, rows: rs, best: Math.max(...y), spread: y.length > 1 ? Math.max(...y) - Math.min(...y) : 0 };
    }).sort((a, b) => b.spread - a.spread);
  }, [bonds, filters]);
  const interestOptions = useMemo(() => [...new Set(bonds.map((b) => b.interestFrequency).filter((x): x is string => !!x))].sort(), [bonds]);

  const counts: Record<Tab, number> = { common: common.length, gaps: gaps.length, missing: missing.length, all: allRows.length, same: same.length, changes: changes.length };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const defsFor: Record<Tab, ColumnDef<any, any, any>[]> = { common: commonColumns, gaps: gapColumns, missing: missingColumns, all: bondColumns, same: sameIsinColumns, changes: bondColumns };
  const prefs = view.columns[tab] ?? null;
  const cols = resolveColumns(defsFor[tab], prefs);

  const setPrefs = (p: Partial<ColumnPrefs>) =>
    setView((v) => ({ ...v, columns: { ...v.columns, [tab]: { order: cols.ordered.map((c) => c.id), hidden: [...cols.hidden], sort: prefs?.sort ?? null, ...p } } }));
  const onSort = (id: string) => setPrefs({ sort: prefs?.sort?.id === id ? (prefs.sort.dir === -1 ? { id, dir: 1 } : null) : { id, dir: -1 } });
  const resetColumns = () => setView((v) => { const c = { ...v.columns }; delete c[tab]; return { ...v, columns: c }; });

  const exportCsv = () => {
    const rows: unknown[] = tab === 'gaps' ? gaps : tab === 'missing' ? missing : tab === 'all' ? allRows : tab === 'same' ? same : changes;
    const { head, body } = tab === 'common'
      ? tableCsvRows(cols.visible as ColumnDef<IssuerGroup, IsinGroup, TenureRow>[], common, (g) => g.isins)
      : tableCsvRows(cols.visible, rows);
    const url = URL.createObjectURL(new Blob([toCsv(head, body)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `bonds-${tab}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const table = (() => {
    const common_ = { columns: cols.visible, sort: prefs?.sort ?? null, onSort, empty: 'Nothing matches.' };
    switch (tab) {
      case 'common':
        return <DataTable<IssuerGroup, IsinGroup, TenureRow> {...common_} rows={common} rowKey={(g) => g.key}
          expandable={{
            isOpen: (g) => expanded.has(g.key),
            toggle: (g) => setExpanded((s) => toggleKey(s, g.key)),
            children: (g) => g.isins, childKey: (i) => i.key,
            grand: {
              isOpen: (i, g) => expandedIsins.has(`${g.key}|${i.key}`),
              toggle: (i, g) => setExpandedIsins((s) => toggleKey(s, `${g.key}|${i.key}`)),
              items: (i) => tenureRows(i),
              key: (t) => t.label,
              onClick: (t) => setOpen(t.offers.find((o) => o.platform === 'wint') ?? t.offers[0]),
            },
          }} />;
      case 'gaps': return <DataTable {...common_} rows={gaps} rowKey={(r) => r.wint.platformBondId} onRowClick={(r) => setOpen(r.wint)} />;
      case 'missing': return <DataTable {...common_} rows={missing} rowKey={(r) => r.isin} onRowClick={(r) => setOpen(r.best)} />;
      case 'same': return <DataTable {...common_} rows={same} rowKey={(r) => r.isin} onRowClick={(r) => setOpen(r.rows[0])} />;
      default: return <DataTable {...common_} rows={tab === 'all' ? allRows : changes} rowKey={(b) => `${b.platform}|${b.platformBondId}`} onRowClick={setOpen} />;
    }
  })();

  return (
    <div className="min-h-[calc(100vh-var(--topbar-h,56px))] bg-[var(--color-background-secondary)] text-[var(--color-text-primary)]">
      <main className="max-w-[1400px] mx-auto px-6 py-6 space-y-4">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Bond Tracker</h1>
            {data && <SourceLine data={data} bonds={bonds} />}
          </div>
          <div className="flex items-center gap-1">
            <button className={C.btn} onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
            <button className={C.btn} onClick={exportCsv} disabled={!data}>Export CSV</button>
            {canRun && <button className={`${C.btnPrimary} ml-1`} onClick={runNow} disabled={running}>{running ? 'Running…' : 'Run now'}</button>}
          </div>
        </header>

        {notice && <p className={`text-xs ${C.sub}`}>{notice}</p>}
        {error && <p className={`text-xs ${C.sub}`}>⚠ {error}</p>}
        {!data && loading && <TableSkeleton />}
        {data && !bonds.length && !loading && <p className={`py-10 text-center text-xs ${C.sub}`}>No data yet{canRun ? '. Press Run now.' : '.'}</p>}

        {data && !!bonds.length && (
          <section className={C.card}>
            <div className="flex flex-wrap items-center gap-x-5 px-4 border-b border-[var(--color-border-tertiary)]" role="tablist">
              {TABS.map(([k, l, tip]) => (
                <button key={k} role="tab" aria-selected={tab === k} title={tip} onClick={() => setView((v) => ({ ...v, tab: k }))}
                  className={`relative h-11 text-[13px] whitespace-nowrap transition-colors focus:outline-none focus-visible:underline ${tab === k
                    ? 'font-medium text-[var(--color-text-primary)] after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-[var(--accent)]'
                    : `${C.sub} hover:text-[var(--color-text-primary)]`}`}>
                  {l}<span className={`ml-1.5 text-[11px] tabular-nums ${C.muted}`}>{counts[k]}</span>
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1">
                <ColumnPicker columns={cols.ordered} hidden={cols.hidden} onChange={(order, hidden) => setPrefs({ order, hidden })} onReset={resetColumns} />
                <Popover align="right" button={() => <button className={`${C.chip} ${C.chipOff}`} aria-label="How to read this page">ⓘ</button>} className="w-80">
                  <ul className="space-y-1.5 p-1">{LEGEND.map((l) => <li key={l}>{l}</li>)}</ul>
                </Popover>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[var(--color-border-tertiary)]">
              <FilterBar value={filters} onChange={(f) => setView((v) => ({ ...v, filters: f }))} interestOptions={interestOptions} showStatus={tab === 'all'} />
              <div className="ml-auto">
                {tab === 'gaps' && (
                  <select value={view.gapShow} onChange={(e) => setView((v) => ({ ...v, gapShow: e.target.value as GapShow }))} className={C.input} aria-label="Show">
                    <option value="listed">Also elsewhere</option>
                    <option value="losing">They pay more</option>
                    <option value="different_tenure">Diff. tenure</option>
                    <option value="only_wint">Only Wint</option>
                    <option value="all">All</option>
                  </select>
                )}
              </div>
            </div>
            {tab === 'common' && <CommonSummary groups={common} />}
            {tab === 'gaps' && <GapSummary rows={comparisons} />}
            <div className="overflow-auto max-h-[calc(100vh-230px)]">{table}</div>
          </section>
        )}
      </main>
      {open && <Panel bond={open} all={bonds} onClose={() => setOpen(null)} />}
    </div>
  );
}
