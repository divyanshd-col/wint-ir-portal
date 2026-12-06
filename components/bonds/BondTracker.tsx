'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FLAG_TEXT, toCsv } from '@/lib/bonds/derive';
import { COMPETITORS, SOURCES, PLATFORM_LABEL, type BondStatus, type BondView, type Competitor, type HistoryPoint, type Platform, type PlatformView, type TrackerData } from '@/lib/bonds/types';
import { compareWithWint, competitorOnly, RESULT_ORDER, type WintComparison } from '@/lib/bonds/compare';
import { NotOnWintTable, WintSummary, WintVsMarketTable, notOnWintCsv, wintCsv } from './WintVsMarket';
import { CommonSummary, CommonWithWintTable, TenureOptions, commonCsv } from './CommonWithWint';
import { commonWithWint, issuerGroups } from '@/lib/bonds/entity';

type Tab = 'common' | 'wint' | 'missing' | 'all' | 'isin' | 'changes';
type WintFilter = 'listed' | 'losing' | 'all' | 'only_wint' | 'different_tenure';
type SortKey = 'platform' | 'issuer' | 'isin' | 'xirrPct' | 'deltaXirrPct' | 'tenureMonths' | 'status' | 'rating' | 'minInvestment' | 'position';

const C = {
  card: 'rounded-2xl border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)]',
  muted: 'text-[var(--color-text-tertiary)]',
  sub: 'text-[var(--color-text-secondary)]',
  btn: 'px-3 py-1.5 rounded-xl text-xs font-semibold border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-background-secondary)] transition disabled:opacity-50',
  input: 'px-3 py-1.5 rounded-xl text-xs border border-[var(--color-border-tertiary)] bg-[var(--color-background-primary)] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30',
};

const fmtIst = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
const pct = (v: number | null, d = 2) => (v === null ? '—' : `${v.toFixed(d)}%`);
const inr = (v: number | null) => (v === null ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`);
const months = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} mo`);

const STATUS_STYLE: Record<BondStatus, string> = {
  live: 'bg-[var(--color-background-success)] text-[var(--color-text-success)]',
  sold_out: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
  coming_soon: 'bg-[var(--color-background-info)] text-[var(--color-text-info)]',
  not_listed: 'bg-[var(--color-background-danger)] text-[var(--color-text-danger)]',
};
const TONE = {
  success: 'bg-[var(--color-background-success)] text-[var(--color-text-success)]',
  warning: 'bg-[var(--color-background-warning)] text-[var(--color-text-warning)]',
  danger: 'bg-[var(--color-background-danger)] text-[var(--color-text-danger)]',
  tertiary: 'bg-[var(--color-background-tertiary)] text-[var(--color-text-secondary)]',
} as const;
const STATUS_TEXT: Record<BondStatus, string> = { live: 'Live', sold_out: 'Sold out', coming_soon: 'Coming soon', not_listed: 'Not listed' };

function Badge({ className, children, title }: { className: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${className}`}>{children}</span>;
}

function ExternalLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <>{children}</>;
  // noreferrer: the competitor's analytics never learn the click came from this portal.
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline decoration-dotted underline-offset-2 hover:text-[var(--accent)]" onClick={(e) => e.stopPropagation()}>{children}</a>;
}

function PlatformCard({ p, live }: { p: PlatformView; live: number }) {
  const st = p.lastAttempt?.status;
  const tone: keyof typeof TONE =
    st === 'ok' && !p.stale ? 'success' : st === 'disabled' ? 'tertiary' : st === 'ok' || st === 'empty' ? 'warning' : st ? 'danger' : 'tertiary';
  const label =
    st === 'ok' ? (p.stale ? 'Stale' : 'OK') : st === 'blocked' ? 'Blocked by site' : st === 'error' ? 'Failed' : st === 'empty' ? 'No bonds returned' : st === 'disabled' ? 'Disabled' : 'Not run yet';
  return (
    <div className={`${C.card} p-4 flex-1 min-w-[220px]`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-sm">{p.label}</span>
        <Badge className={TONE[tone]}>{label}</Badge>
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{live}<span className={`text-xs font-normal ml-1 ${C.muted}`}>live · {p.count} listings in last good run</span></div>
      <div className={`mt-1 text-xs ${C.sub}`}>Last good data: {fmtIst(p.lastSuccessAt)}</div>
      {p.lastAttempt?.error && <div className="mt-1 text-xs text-[var(--color-text-danger)] line-clamp-2" title={p.lastAttempt.error}>{p.lastAttempt.error}</div>}
      {!!p.lastAttempt?.warnings?.length && (
        <div className="mt-1 text-xs text-[var(--color-text-warning)] line-clamp-2" title={p.lastAttempt.warnings.join('\n')}>{p.lastAttempt.warnings[0]}{p.lastAttempt.warnings.length > 1 ? ` (+${p.lastAttempt.warnings.length - 1} more)` : ''}</div>
      )}
    </div>
  );
}

function HistoryPanel({ bond, all, onClose }: { bond: BondView; all: BondView[]; onClose: () => void }) {
  const [points, setPoints] = useState<HistoryPoint[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const q = bond.isin ? `isin=${bond.isin}` : `platform=${bond.platform}&id=${encodeURIComponent(bond.platformBondId)}`;
    fetch(`/api/bonds?${q}`).then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Failed to load history');
      setPoints(j.history);
    }).catch((e) => setErr(e.message));
  }, [bond]);
  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/20" onClick={onClose}>
      <aside className="h-full w-full max-w-3xl overflow-y-auto bg-[var(--color-background-primary)] border-l border-[var(--color-border-tertiary)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">{bond.issuer}</h2>
            <p className={`text-xs ${C.sub}`}>{bond.isin ?? 'No public ISIN'} · {bond.isin ? 'all platforms' : PLATFORM_LABEL[bond.platform]}</p>
          </div>
          <button onClick={onClose} className={C.btn}>Close</button>
        </div>
        {bond.yieldNote && <p className={`mt-3 text-xs ${C.sub}`}>{bond.yieldNote}</p>}
        <TenureOptions bond={bond} all={all} />
        <h3 className="mt-6 text-sm font-semibold">History</h3>
        {err && <p className="mt-4 text-sm text-[var(--color-text-danger)]">{err}</p>}
        {!points && !err && <p className={`mt-4 text-sm ${C.muted}`}>Loading…</p>}
        {points && (
          <table className="mt-4 w-full text-xs">
            <thead className={C.muted}><tr className="text-left"><th className="py-1.5">Run</th><th>Platform</th><th>Offer</th><th className="text-right">YTM</th><th className="text-right">Top tier</th><th className="text-right">Sold</th><th className="text-right">Tenure</th></tr></thead>
            <tbody>
              {[...points].reverse().map((p, i) => (
                <tr key={i} className="border-t border-[var(--color-border-tertiary)]">
                  <td className="py-1.5 whitespace-nowrap">{fmtIst(p.at)}</td>
                  <td>{PLATFORM_LABEL[p.platform]}</td>
                  <td className={C.muted}>{p.platformBondId.includes(':autosell:') ? 'Auto-sell' : p.platformBondId.startsWith('ipo:') ? 'IPO' : 'Standard'}</td>
                  <td className="text-right tabular-nums">{pct(p.xirrPct)}</td>
                  <td className="text-right tabular-nums">{pct(p.xirrMaxPct)}</td>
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

function cmp(a: BondView, b: BondView, key: SortKey): number {
  const av = a[key] as unknown, bv = b[key] as unknown;
  if (av === null || av === undefined) return 1;
  if (bv === null || bv === undefined) return -1;
  return typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
}

export default function BondTracker({ canRun }: { canRun: boolean }) {
  const [data, setData] = useState<TrackerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('common');
  const [platforms, setPlatforms] = useState<Set<Platform>>(new Set(SOURCES));
  const [wintFilter, setWintFilter] = useState<WintFilter>('listed');
  const [competitor, setCompetitor] = useState<Competitor | 'any'>('any');
  const [status, setStatus] = useState<BondStatus | 'all'>('live');
  const [search, setSearch] = useState('');
  const [minYtm, setMinYtm] = useState('');
  const [maxTenure, setMaxTenure] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'xirrPct', dir: -1 });
  const [open, setOpen] = useState<BondView | null>(null);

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
      const parts = Object.entries(j.platforms as Record<string, { status: string; count: number }>).map(([p, s]) => `${PLATFORM_LABEL[p as Platform]}: ${s.status} (${s.count})`);
      setNotice(`Run finished. ${parts.join(' · ')}`);
      await load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  /** Platform, search, yield and tenure filters: shared by every tab. */
  const base = useMemo(() => {
    const q = search.trim().toLowerCase();
    const min = minYtm === '' ? null : Number(minYtm);
    const max = maxTenure === '' ? null : Number(maxTenure);
    return (data?.bonds ?? []).filter((b) =>
      platforms.has(b.platform) &&
      (!q || b.issuer.toLowerCase().includes(q) || (b.isin ?? '').toLowerCase().includes(q) || (b.name ?? '').toLowerCase().includes(q)) &&
      (min === null || (b.xirrPct ?? -Infinity) >= min) &&
      (max === null || (b.tenureMonths ?? Infinity) <= max),
    );
  }, [data, platforms, search, minYtm, maxTenure]);

  const allRows = useMemo(() => {
    const rows = base.filter((b) => status === 'all' || b.status === status);
    return rows.sort((a, b) => cmp(a, b, sort.key) * sort.dir);
  }, [base, status, sort]);

  const changes = useMemo(
    () => base.filter((b) => b.isNew || b.status === 'not_listed' || (b.deltaXirrPct ?? 0) !== 0 || (b.deltaSoldOutPct ?? 0) !== 0)
      .sort((a, b) => Math.abs(b.deltaXirrPct ?? 0) - Math.abs(a.deltaXirrPct ?? 0)),
    [base],
  );

  /** Same ISIN live on two or more competitors (Wint has its own tab). Auto-sell offers are left out: they are different products. */
  const byIsin = useMemo(() => {
    const groups = new Map<string, BondView[]>();
    for (const b of base) {
      if (b.platform === 'wint' || !b.isin || b.status !== 'live' || b.instrumentType === 'Auto-sell') continue;
      groups.set(b.isin, [...(groups.get(b.isin) ?? []), b]);
    }
    return [...groups.entries()]
      .filter(([, rows]) => new Set(rows.map((r) => r.platform)).size >= 2)
      .map(([isin, rows]) => {
        const ytms = rows.map((r) => r.xirrPct).filter((v): v is number => v !== null);
        return { isin, issuer: rows[0].issuer, rows, best: Math.max(...ytms), spread: ytms.length > 1 ? Math.max(...ytms) - Math.min(...ytms) : 0 };
      })
      .sort((a, b) => b.spread - a.spread);
  }, [base]);

  /** Wint vs market: computed from every row (not the platform chips), then narrowed by search, competitor and result. */
  const comparisons = useMemo(() => compareWithWint(data?.bonds ?? []), [data]);
  /** Issuer → ISIN → offers, for the "Common with Wint" view. */
  const groups = useMemo(() => issuerGroups(data?.bonds ?? []), [data]);
  const common = useMemo(() => {
    const q = search.trim().toLowerCase();
    return commonWithWint(groups, competitor).filter((g) => !q || g.names.some((n) => n.toLowerCase().includes(q)) || g.isins.some((i) => (i.isin ?? '').toLowerCase().includes(q)));
  }, [groups, competitor, search]);
  const wintRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const has = (r: WintComparison) => competitor === 'any' ? r.listedOn > 0 : r.competitors[competitor].result !== 'not_listed';
    const resultOf = (r: WintComparison) => competitor === 'any' ? r.result : r.competitors[competitor].result;
    return comparisons
      .filter((r) => r.wint.status !== 'not_listed')
      .filter((r) => !q || r.wint.issuer.toLowerCase().includes(q) || (r.wint.isin ?? '').toLowerCase().includes(q) || (r.wint.name ?? '').toLowerCase().includes(q))
      .filter((r) => wintFilter === 'all' ? true : wintFilter === 'only_wint' ? r.listedOn === 0 : wintFilter === 'listed' ? has(r) : has(r) && resultOf(r) === wintFilter)
      .sort((a, b) => {
        const ga = competitor === 'any' ? a.best?.gapBps : a.competitors[competitor].gapBps;
        const gb = competitor === 'any' ? b.best?.gapBps : b.competitors[competitor].gapBps;
        if (ga != null && gb != null) return gb - ga;
        if (ga != null) return -1;
        if (gb != null) return 1;
        return RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result) || a.wint.issuer.localeCompare(b.wint.issuer);
      });
  }, [comparisons, search, competitor, wintFilter]);
  const missing = useMemo(() => {
    const q = search.trim().toLowerCase();
    return competitorOnly(data?.bonds ?? []).filter((r) =>
      (competitor === 'any' || r.platforms.includes(competitor)) &&
      (!q || r.issuer.toLowerCase().includes(q) || r.isin.toLowerCase().includes(q)));
  }, [data, search, competitor]);

  const exportCsv = () => {
    const rows = tab === 'changes' ? changes : allRows;
    const csv = tab === 'common' ? commonCsv(common) : tab === 'wint' ? wintCsv(wintRows) : tab === 'missing' ? notOnWintCsv(missing) : toCsv(
      ['Platform', 'Issuer', 'Name', 'ISIN', 'Status', 'Sold out %', 'YTM %', 'YTM label', 'Top-tier YTM %', 'Change in YTM (pp)', 'Tenure (months)', 'Maturity date', 'Maturity estimated', 'Rating', 'Min investment (INR)', 'Type', 'New', 'Stale', 'Flags', 'Fetched at (IST)', 'URL'],
      rows.map((b) => [PLATFORM_LABEL[b.platform], b.issuer, b.name, b.isin, STATUS_TEXT[b.status], b.soldOutPct, b.xirrPct, b.yieldLabel, b.xirrMaxPct, b.deltaXirrPct,
        b.tenureMonths, b.maturityDate, b.maturityEstimated, b.rating, b.minInvestment, b.instrumentType, b.isNew, b.stale,
        b.flags.map((f) => FLAG_TEXT[f] ?? f).join('; '), fmtIst(b.fetchedAt), b.url]),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tab === 'common' ? 'common-with-wint' : tab === 'wint' ? 'isin-gaps' : tab === 'missing' ? 'not-on-wint' : `bonds-${tab}`}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const togglePlatform = (p: Platform) =>
    setPlatforms((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n.size ? n : new Set(SOURCES); });
  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'xirrPct' ? -1 : 1 }));
  const th = (key: SortKey, label: string, right = false) => (
    <th className={`py-2 px-2 font-medium cursor-pointer select-none whitespace-nowrap ${right ? 'text-right' : 'text-left'}`} onClick={() => sortBy(key)}>
      {label}{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
    </th>
  );

  const counts: Record<Tab, number> = { common: common.length, wint: wintRows.length, missing: missing.length, all: allRows.length, isin: byIsin.length, changes: changes.length };

  return (
    <div className="min-h-[calc(100vh-var(--topbar-h,56px))] bg-[var(--color-background-secondary)] text-[var(--color-text-primary)]">
      <div className="max-w-[1400px] mx-auto p-6 space-y-5">
        <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Bond Tracker</h1>
            <p className={`text-sm ${C.sub}`}>Wint&apos;s bonds against Stable Money, Groww and Grip. Refreshed at 9:00 AM and 6:00 PM IST. Last run: {fmtIst(data?.lastRunAt ?? null)}</p>
          </div>
          <div className="flex gap-2">
            <button className={C.btn} onClick={load} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
            <button className={C.btn} onClick={exportCsv} disabled={!data || tab === 'isin'} title={tab === 'isin' ? 'This view has no export; the other tabs do' : 'Download what you see as CSV'}>Export CSV</button>
            {canRun && <button className={`${C.btn} !bg-[var(--accent)] !text-white !border-transparent`} onClick={runNow} disabled={running}>{running ? 'Running… (about a minute)' : 'Run now'}</button>}
          </div>
        </header>

        {notice && <div className={`${C.card} px-4 py-2 text-sm`}>{notice}</div>}
        {error && <div className="rounded-xl border border-[var(--color-text-danger)]/30 bg-[var(--color-background-danger)] px-4 py-3 text-sm text-[var(--color-text-danger)]">{error}</div>}

        {data && <div className="flex flex-wrap gap-3">{data.platforms.map((p) => <PlatformCard key={p.platform} p={p} live={data.bonds.filter((b) => b.platform === p.platform && b.status === 'live').length} />)}</div>}

        {data && !data.bonds.length && !loading && (
          <div className={`${C.card} p-8 text-center text-sm ${C.sub}`}>No data yet. The first run happens at the next 9:00 AM or 6:00 PM IST{canRun ? ', or press Run now' : ''}.</div>
        )}

        {data && !!data.bonds.length && (
          <section className={`${C.card} overflow-hidden`}>
            <div className="flex flex-wrap items-center gap-2 p-3 border-b border-[var(--color-border-tertiary)]">
              <div className="flex rounded-xl bg-[var(--color-background-tertiary)] p-1 text-xs font-semibold">
                {([['common', 'Common with Wint'], ['wint', 'ISIN gaps'], ['missing', 'Not on Wint'], ['all', 'All bonds'], ['isin', 'Same ISIN on 2+ competitors'], ['changes', 'Changes since last run']] as [Tab, string][]).map(([k, l]) => (
                  <button key={k} onClick={() => setTab(k)} className={`px-3 py-1.5 rounded-lg transition ${tab === k ? 'bg-[var(--color-background-primary)] shadow-sm text-[var(--color-text-primary)]' : C.sub}`}>
                    {l} <span className={C.muted}>{counts[k]}</span>
                  </button>
                ))}
              </div>
              {(tab === 'common' || tab === 'wint' || tab === 'missing') && (
                <select value={competitor} onChange={(e) => setCompetitor(e.target.value as Competitor | 'any')} className={C.input} aria-label="Competitor">
                  <option value="any">All competitors</option>
                  {COMPETITORS.map((c) => <option key={c} value={c}>{PLATFORM_LABEL[c]}</option>)}
                </select>
              )}
              {tab === 'wint' && (
                <select value={wintFilter} onChange={(e) => setWintFilter(e.target.value as WintFilter)} className={C.input} aria-label="Show">
                  <option value="listed">Also sold by a competitor</option>
                  <option value="losing">Competitor pays more than Wint</option>
                  <option value="different_tenure">Same ISIN, different tenure</option>
                  <option value="only_wint">Only on Wint</option>
                  <option value="all">All Wint bonds</option>
                </select>
              )}
              {(tab === 'all' || tab === 'changes' || tab === 'isin') && <div className="flex gap-1">
                {(tab === 'isin' ? COMPETITORS : SOURCES).map((p) => (
                  <button key={p} onClick={() => togglePlatform(p)} className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition ${platforms.has(p) ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--color-background-success)]' : `border-[var(--color-border-tertiary)] ${C.muted}`}`}>
                    {PLATFORM_LABEL[p]}
                  </button>
                ))}
              </div>}
              {tab === 'all' && (
                <select value={status} onChange={(e) => setStatus(e.target.value as BondStatus | 'all')} className={C.input} aria-label="Status">
                  <option value="live">Live (buyable now)</option>
                  <option value="sold_out">Sold out</option>
                  <option value="coming_soon">Coming soon</option>
                  <option value="not_listed">Not listed any more</option>
                  <option value="all">All statuses</option>
                </select>
              )}
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Issuer or ISIN" className={`${C.input} w-44`} />
              {tab !== 'wint' && tab !== 'missing' && <>
                <input value={minYtm} onChange={(e) => setMinYtm(e.target.value)} placeholder="Min YTM %" inputMode="decimal" className={`${C.input} w-24`} />
                <input value={maxTenure} onChange={(e) => setMaxTenure(e.target.value)} placeholder="Max tenure (mo)" inputMode="decimal" className={`${C.input} w-32`} />
              </>}
            </div>

            {tab === 'common' && <CommonSummary groups={common} all={groups} />}
            {tab === 'wint' && <WintSummary rows={comparisons.filter((r) => r.wint.status !== 'not_listed')} />}
            <div className="overflow-x-auto">
              {tab === 'common' && <CommonWithWintTable groups={common} onOpen={setOpen} />}
              {tab === 'wint' && <WintVsMarketTable rows={wintRows} onOpen={setOpen} />}
              {tab === 'missing' && <NotOnWintTable rows={missing} onOpen={setOpen} />}
              {(tab === 'all' || tab === 'changes') && (
                <table className="w-full text-xs">
                  <thead className={`${C.muted} bg-[var(--color-background-secondary)]`}>
                    <tr>
                      {th('platform', 'Platform')}{th('position', 'Pos.', true)}{th('issuer', 'Issuer')}{th('isin', 'ISIN')}{th('xirrPct', 'YTM', true)}
                      <th className="py-2 px-2 font-medium text-right whitespace-nowrap">Top tier</th>
                      {th('deltaXirrPct', 'Δ vs last run', true)}{th('tenureMonths', 'Tenure', true)}
                      <th className="py-2 px-2 font-medium text-left">Maturity</th>
                      {th('status', 'Status')}{th('rating', 'Rating')}{th('minInvestment', 'Min invest', true)}
                      <th className="py-2 px-2 font-medium text-left">Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(tab === 'all' ? allRows : changes).map((b) => (
                      <tr key={`${b.platform}|${b.platformBondId}`} onClick={() => setOpen(b)} className="border-t border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-secondary)] cursor-pointer">
                        <td className="py-2 px-2 whitespace-nowrap">{PLATFORM_LABEL[b.platform]}</td>
                        <td className="py-2 px-2 text-right tabular-nums" title="Place in this platform's default listing">{b.position !== null ? `#${b.position}` : '—'}</td>
                        <td className="py-2 px-2">
                          <ExternalLink href={b.url}>{b.issuer}</ExternalLink>
                          {b.isNew && <Badge className="ml-1.5 bg-[var(--color-background-info)] text-[var(--color-text-info)]">New</Badge>}
                          {!!b.flags.length && <Badge className="ml-1.5 bg-[var(--color-background-warning)] text-[var(--color-text-warning)]" title={b.flags.map((f) => FLAG_TEXT[f] ?? f).join('\n')}>⚠ {b.flags.length}</Badge>}
                        </td>
                        <td className="py-2 px-2 font-mono whitespace-nowrap">{b.isin ?? <span className={C.muted}>—</span>}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-semibold" title={[b.yieldLabel, b.yieldNote].filter(Boolean).join('. ')}>
                          {pct(b.xirrPct)}<div className={`font-normal text-[10px] ${C.muted}`}>{b.yieldLabel}</div>
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">{pct(b.xirrMaxPct)}</td>
                        <td className={`py-2 px-2 text-right tabular-nums ${(b.deltaXirrPct ?? 0) > 0 ? 'text-[var(--color-text-success)]' : (b.deltaXirrPct ?? 0) < 0 ? 'text-[var(--color-text-danger)]' : C.muted}`}>
                          {b.deltaXirrPct === null || b.deltaXirrPct === 0 ? '—' : `${b.deltaXirrPct > 0 ? '+' : ''}${b.deltaXirrPct.toFixed(2)} pp`}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{months(b.tenureMonths)}</td>
                        <td className="py-2 px-2 whitespace-nowrap" title={b.maturityEstimated ? 'Worked out from the tenure the platform shows' : 'Date given by the platform'}>{b.maturityDate ? `${b.maturityEstimated ? '~' : ''}${b.maturityDate}` : '—'}</td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <Badge className={STATUS_STYLE[b.status]}>{STATUS_TEXT[b.status]}{b.soldOutPct !== null && b.status !== 'not_listed' ? ` · ${b.soldOutPct.toFixed(0)}% sold` : ''}</Badge>
                          {b.stale && <Badge className="ml-1 bg-[var(--color-background-warning)] text-[var(--color-text-warning)]" title={`Last fetched ${fmtIst(b.fetchedAt)}`}>Stale</Badge>}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">{b.rating ?? '—'}</td>
                        <td className="py-2 px-2 text-right tabular-nums">{inr(b.minInvestment)}</td>
                        <td className={`py-2 px-2 whitespace-nowrap ${C.sub}`}>{b.instrumentType}</td>
                      </tr>
                    ))}
                    {!(tab === 'all' ? allRows : changes).length && (
                      <tr><td colSpan={13} className={`py-10 text-center ${C.muted}`}>{tab === 'changes' ? 'No changes since the run before.' : 'No bonds match these filters.'}</td></tr>
                    )}
                  </tbody>
                </table>
              )}

              {tab === 'isin' && (
                <table className="w-full text-xs">
                  <thead className={`${C.muted} bg-[var(--color-background-secondary)]`}>
                    <tr className="text-left">
                      <th className="py-2 px-2 font-medium">ISIN</th><th className="py-2 px-2 font-medium">Issuer</th>
                      {COMPETITORS.map((p) => <th key={p} className="py-2 px-2 font-medium text-right">{PLATFORM_LABEL[p]}</th>)}
                      <th className="py-2 px-2 font-medium text-right">Spread</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byIsin.map((g) => (
                      <tr key={g.isin} className="border-t border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-secondary)] cursor-pointer" onClick={() => setOpen(g.rows[0])}>
                        <td className="py-2 px-2 font-mono">{g.isin}</td>
                        <td className="py-2 px-2">{g.issuer}</td>
                        {COMPETITORS.map((p) => {
                          const r = g.rows.find((x) => x.platform === p);
                          return (
                            <td key={p} className={`py-2 px-2 text-right tabular-nums ${r && r.xirrPct === g.best ? 'font-semibold text-[var(--color-text-success)]' : ''}`}>
                              {r ? <><ExternalLink href={r.url}>{pct(r.xirrPct)}</ExternalLink><div className={`font-normal text-[10px] ${C.muted}`}>{months(r.tenureMonths)}{r.position !== null ? ` · #${r.position}` : ''}{r.yieldLabel !== 'YTM' ? ` · ${r.yieldLabel}` : ''}</div></> : <span className={C.muted}>—</span>}
                            </td>
                          );
                        })}
                        <td className="py-2 px-2 text-right tabular-nums">{(g.spread * 100).toFixed(0)} bps</td>
                      </tr>
                    ))}
                    {!byIsin.length && <tr><td colSpan={6} className={`py-10 text-center ${C.muted}`}>No live ISIN is on two or more platforms with these filters.</td></tr>}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

        <footer className={`text-xs ${C.muted} space-y-1`}>
          <p><b>Common with Wint:</b> issuers are matched by the issuer code inside the ISIN (characters 4–7), so one company listed under different names on different platforms is one row. Expand an issuer for its ISINs; click an ISIN for every tenure option on every platform. <b>Position</b> (#n) is the bond&apos;s place in each platform&apos;s default listing: Wint&apos;s bond list, Groww&apos;s corporate bonds (sorted by popularity), Grip&apos;s explore page, and Stable&apos;s search results with no sort chosen.</p>
          <p><b>ISIN gaps:</b> offers are compared only when the ISIN matches and tenures are within 1 month, so a 90-day Wint flexi is never set against a bond held to maturity. Gap = competitor YTM − Wint YTM; positive means the competitor pays more. Wint&apos;s figure is the <b>base</b> YTM a logged-out visitor sees: on ISINs boosted for competitor-app users (extra YTM in Strapi, not read yet), those users see more than this.</p>
          <p>YTM is shown exactly as each platform displays it, not recalculated. Grip&apos;s headline is its base rate where its public pages show it; &quot;Top tier&quot; is the higher rate for larger investments. Stable Money says its YTM and XIRR are the same thing.</p>
          <p>Tenure is months from the fetch date to maturity (or to the auto-sell date for auto-sell offers). &quot;~&quot; marks a maturity date worked out from a rounded tenure. Data older than 24 hours is marked stale.</p>
        </footer>
      </div>
      {open && <HistoryPanel bond={open} all={data?.bonds ?? []} onClose={() => setOpen(null)} />}
    </div>
  );
}
