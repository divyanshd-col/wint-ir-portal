'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toCsv } from '@/lib/bonds/derive';
import { PLATFORM_LABEL, type BondView, type HistoryPoint, type Platform, type PlatformView, type TrackerData } from '@/lib/bonds/types';
import { compareWithWint, competitorOnly, type CompareResult } from '@/lib/bonds/compare';
import { commonWithWint, issuerGroups, type IsinGroup, type IssuerGroup } from '@/lib/bonds/entity';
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
import Skeleton from '@/components/shell/Skeleton';

const TABS = [['common', 'Common with Wint'], ['gaps', 'ISIN gaps'], ['missing', 'Not on Wint'], ['all', 'All bonds'], ['same', 'Same ISIN'], ['changes', 'Changes']] as const;
type Tab = (typeof TABS)[number][0];
type GapShow = 'listed' | 'losing' | 'different_tenure' | 'only_wint' | 'all';

interface ViewState { tab: Tab; filters: FilterState; columns: Partial<Record<Tab, ColumnPrefs>>; gapShow: GapShow }
const DEFAULT_VIEW: ViewState = { tab: 'common', filters: DEFAULT_FILTERS, columns: {}, gapShow: 'listed' };

function sanitizeView(raw: unknown): ViewState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const tab = TABS.some(([k]) => k === r.tab) ? (r.tab as Tab) : DEFAULT_VIEW.tab;
  const columns: Partial<Record<Tab, ColumnPrefs>> = {};
  const rc = (r.columns && typeof r.columns === 'object' ? r.columns : {}) as Record<string, unknown>;
  for (const [k] of TABS) { const p = sanitizePrefs(rc[k]); if (p) columns[k] = p; }
  const gapShow = ['listed', 'losing', 'different_tenure', 'only_wint', 'all'].includes(r.gapShow as string) ? (r.gapShow as GapShow) : 'listed';
  return { tab, filters: sanitizeFilters(r.filters), columns, gapShow };
}

const DOT: Record<string, string> = { ok: 'bg-[var(--color-text-success)]', warn: 'bg-[var(--color-text-warning)]', bad: 'bg-[var(--color-text-danger)]', off: 'bg-[var(--color-border-secondary)]' };

function SourceCard({ p, live }: { p: PlatformView; live: number }) {
  const st = p.lastAttempt?.status;
  const tone = st === 'ok' && !p.stale ? 'ok' : st === 'disabled' || !st ? 'off' : st === 'ok' || st === 'empty' ? 'warn' : 'bad';
  const issues = [p.lastAttempt?.error, ...(p.lastAttempt?.warnings ?? []), p.stale ? 'Data older than 24 h' : null].filter(Boolean) as string[];
  return (
    <div className={`${C.card} px-3 py-2 flex-1 min-w-[160px]`} title={st ? `Last run: ${st}` : 'Not run yet'}>
      <div className="flex items-center gap-1.5 text-xs font-semibold">
        <span className={`w-2 h-2 rounded-full ${DOT[tone]}`} />{p.label}
        {issues.length > 0 && <span className="ml-auto text-[var(--color-text-warning)] cursor-help" title={issues.join('\n')}>⚠</span>}
      </div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{live}<span className={`text-xs font-normal ${C.muted}`}> / {p.count}</span></div>
      <Muted>{fmtIst(p.lastSuccessAt)}</Muted>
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
      <aside className="h-full w-full max-w-3xl overflow-y-auto bg-[var(--color-background-primary)] border-l border-[var(--color-border-tertiary)] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">{bond.issuer}</h2>
            <Muted>{bond.isin ?? PLATFORM_LABEL[bond.platform]}</Muted>
          </div>
          <button onClick={onClose} className={C.btn}>✕</button>
        </div>
        <TenureOptions bond={bond} all={all} />
        <h3 className="mt-5 text-xs font-semibold">History</h3>
        {err && <p className="mt-2 text-xs text-[var(--color-text-danger)]">{err}</p>}
        {!points && !err && <p className={`mt-2 text-xs ${C.muted}`}><Skeleton label="Loading history" /></p>}
        {points && (
          <table className="mt-2 w-full text-xs">
            <thead className={C.muted}><tr className="text-left [&>th]:py-1 [&>th]:font-medium"><th>Run</th><th>Platform</th><th className="text-right">YTM</th><th className="text-right">Sold</th><th className="text-right">Tenure</th></tr></thead>
            <tbody>
              {[...points].reverse().map((p, i) => (
                <tr key={i} className="border-t border-[var(--color-border-tertiary)] [&>td]:py-1">
                  <td className="whitespace-nowrap">{fmtIst(p.at)}</td>
                  <td>{PLATFORM_LABEL[p.platform]}{p.platformBondId.includes(':autosell:') || p.platformBondId.includes(':flexi:') ? <span className={C.muted}> · early exit</span> : null}</td>
                  <td className="text-right tabular-nums">{pct(p.xirrPct)}</td>
                  <td className="text-right tabular-nums">{p.soldOutPct === null ? '—' : `${p.soldOutPct.toFixed(0)}%`}</td>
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
  '#n — place in the platform’s default listing',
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
  const defsFor: Record<Tab, ColumnDef<any, any>[]> = { common: commonColumns, gaps: gapColumns, missing: missingColumns, all: bondColumns, same: sameIsinColumns, changes: bondColumns };
  const prefs = view.columns[tab] ?? null;
  const cols = resolveColumns(defsFor[tab], prefs);

  const setPrefs = (p: Partial<ColumnPrefs>) =>
    setView((v) => ({ ...v, columns: { ...v.columns, [tab]: { order: cols.ordered.map((c) => c.id), hidden: [...cols.hidden], sort: prefs?.sort ?? null, ...p } } }));
  const onSort = (id: string) => setPrefs({ sort: prefs?.sort?.id === id ? (prefs.sort.dir === -1 ? { id, dir: 1 } : null) : { id, dir: -1 } });
  const resetColumns = () => setView((v) => { const c = { ...v.columns }; delete c[tab]; return { ...v, columns: c }; });

  const exportCsv = () => {
    const rows: unknown[] = tab === 'gaps' ? gaps : tab === 'missing' ? missing : tab === 'all' ? allRows : tab === 'same' ? same : changes;
    const { head, body } = tab === 'common'
      ? tableCsvRows(cols.visible as ColumnDef<IssuerGroup, IsinGroup>[], common, (g) => g.isins)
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
        return <DataTable<IssuerGroup, IsinGroup> {...common_} rows={common} rowKey={(g) => g.key}
          expandable={{
            isOpen: (g) => expanded.has(g.key),
            toggle: (g) => setExpanded((s) => { const n = new Set(s); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; }),
            children: (g) => g.isins, childKey: (i) => i.key,
            onChildClick: (i) => setOpen(i.offers.find((o) => o.platform === 'wint') ?? i.offers[0]),
          }} />;
      case 'gaps': return <DataTable {...common_} rows={gaps} rowKey={(r) => r.wint.platformBondId} onRowClick={(r) => setOpen(r.wint)} />;
      case 'missing': return <DataTable {...common_} rows={missing} rowKey={(r) => r.isin} onRowClick={(r) => setOpen(r.best)} />;
      case 'same': return <DataTable {...common_} rows={same} rowKey={(r) => r.isin} onRowClick={(r) => setOpen(r.rows[0])} />;
      default: return <DataTable {...common_} rows={tab === 'all' ? allRows : changes} rowKey={(b) => `${b.platform}|${b.platformBondId}`} onRowClick={setOpen} />;
    }
  })();

  return (
    <div className="min-h-[calc(100vh-var(--topbar-h,56px))] bg-[var(--color-background-secondary)] text-[var(--color-text-primary)]">
      <div className="max-w-[1400px] mx-auto p-5 space-y-4">
        <header className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Bond Tracker</h1>
            <Muted>Updated {fmtIst(data?.lastRunAt ?? null)}</Muted>
          </div>
          <div className="flex gap-2">
            <button className={C.btn} onClick={load} disabled={loading}>{loading ? '…' : 'Refresh'}</button>
            <button className={C.btn} onClick={exportCsv} disabled={!data}>CSV</button>
            {canRun && <button className={`${C.btn} !bg-[var(--accent)] !text-white !border-transparent`} onClick={runNow} disabled={running}>{running ? 'Running…' : 'Run now'}</button>}
          </div>
        </header>

        {notice && <div className={`${C.card} px-3 py-2 text-xs`}>{notice}</div>}
        {error && <div className="rounded-xl bg-[var(--color-background-danger)] px-3 py-2 text-xs text-[var(--color-text-danger)]">{error}</div>}
        {data && <div className="flex flex-wrap gap-2">{data.platforms.map((p) => <SourceCard key={p.platform} p={p} live={bonds.filter((b) => b.platform === p.platform && b.status === 'live').length} />)}</div>}
        {data && !bonds.length && !loading && <div className={`${C.card} p-6 text-center text-xs ${C.sub}`}>No data yet{canRun ? ' — press Run now' : ''}.</div>}

        {data && !!bonds.length && (
          <section className={`${C.card}`}>
            <div className="flex flex-wrap items-center gap-2 p-2.5 border-b border-[var(--color-border-tertiary)]">
              <div className="flex rounded-xl bg-[var(--color-background-tertiary)] p-1 text-xs font-semibold">
                {TABS.map(([k, l]) => (
                  <button key={k} onClick={() => setView((v) => ({ ...v, tab: k }))} className={`px-2.5 py-1 rounded-md transition ${tab === k ? 'bg-[var(--color-background-primary)] shadow-sm' : C.sub}`}>
                    {l} <span className={C.muted}>{counts[k]}</span>
                  </button>
                ))}
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                {tab === 'gaps' && (
                  <select value={view.gapShow} onChange={(e) => setView((v) => ({ ...v, gapShow: e.target.value as GapShow }))} className={C.input} aria-label="Show">
                    <option value="listed">Also elsewhere</option>
                    <option value="losing">They pay more</option>
                    <option value="different_tenure">Diff. tenure</option>
                    <option value="only_wint">Only Wint</option>
                    <option value="all">All</option>
                  </select>
                )}
                <ColumnPicker columns={cols.ordered} hidden={cols.hidden} onChange={(order, hidden) => setPrefs({ order, hidden })} onReset={resetColumns} />
                <Popover align="right" button={() => <button className={`${C.chip} ${C.chipOff}`} aria-label="Legend">ⓘ</button>} className="w-80">
                  <ul className="space-y-1">{LEGEND.map((l) => <li key={l}>{l}</li>)}</ul>
                </Popover>
              </div>
              <div className="w-full">
                <FilterBar value={filters} onChange={(f) => setView((v) => ({ ...v, filters: f }))} interestOptions={interestOptions} showStatus={tab === 'all'} />
              </div>
            </div>
            {tab === 'common' && <CommonSummary groups={common} />}
            {tab === 'gaps' && <GapSummary rows={comparisons} />}
            <div className="overflow-x-auto">{table}</div>
          </section>
        )}
      </div>
      {open && <Panel bond={open} all={bonds} onClose={() => setOpen(null)} />}
    </div>
  );
}
