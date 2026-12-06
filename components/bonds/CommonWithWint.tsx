'use client';

import { Fragment, useState } from 'react';
import { SOURCES, PLATFORM_LABEL, type BondView, type Platform } from '@/lib/bonds/types';
import { EARLY_EXIT, type IsinGroup, type IssuerGroup, type PlatformSummary } from '@/lib/bonds/entity';
import { toCsv } from '@/lib/bonds/derive';

const muted = 'text-[var(--color-text-tertiary)]';
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`);
const months = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} mo`);
const repay = (i: string | null, p: string | null) => [i ? `Interest ${i.toLowerCase()}` : null, p ? `principal ${p.toLowerCase()}` : null].filter(Boolean).join(', ') || '—';

function SummaryCell({ s, highlight }: { s: PlatformSummary; highlight?: boolean }) {
  if (!s.offers) return <span className={muted}>—</span>;
  if (!s.live) return <span className={muted}>{s.offers} offer{s.offers > 1 ? 's' : ''}, none live</span>;
  return (
    <div>
      <span className={`font-semibold ${highlight ? 'text-[var(--color-text-success)]' : ''}`}>{pct(s.bestYtm)}</span>
      <div className={`text-[10px] ${muted}`}>{s.live} live offer{s.live > 1 ? 's' : ''}{s.bestPosition !== null ? ` · best #${s.bestPosition}` : ''}</div>
    </div>
  );
}

/** One platform's offers for an ISIN: the hold-to-maturity offer up front, early-exit options counted. */
function IsinCell({ g, p }: { g: IsinGroup; p: Platform }) {
  const offers = g.offers.filter((o) => o.platform === p && o.status !== 'not_listed');
  if (!offers.length) return <span className={muted}>—</span>;
  const held = offers.find((o) => !EARLY_EXIT.has(o.instrumentType)) ?? offers[0];
  const more = offers.length - 1;
  return (
    <div className={held.status === 'live' ? '' : muted} title={offers.map((o) => `${pct(o.xirrPct)} for ${months(o.tenureMonths)} (${EARLY_EXIT.has(o.instrumentType) ? o.instrumentType.toLowerCase() : 'to maturity'}, ${o.status.replace('_', ' ')})`).join('\n')}>
      <span className="font-semibold">{pct(held.xirrPct)}</span>
      {held.position !== null && <span className={`ml-1 text-[10px] ${muted}`}>#{held.position}</span>}
      <div className={`text-[10px] ${muted}`}>
        {months(held.tenureMonths)}{EARLY_EXIT.has(held.instrumentType) ? ` · ${held.instrumentType.toLowerCase()}` : ''}{held.status !== 'live' ? ` · ${held.status.replace('_', ' ')}` : ''}
        {more > 0 && <span className="ml-1 px-1 rounded bg-[var(--color-background-info)] text-[var(--color-text-info)]">+{more} tenure option{more > 1 ? 's' : ''}</span>}
      </div>
    </div>
  );
}

export function CommonSummary({ groups, all }: { groups: IssuerGroup[]; all: IssuerGroup[] }) {
  const isinsShared = groups.flatMap((g) => g.isins).filter((i) => i.isin && i.byPlatform.wint.live > 0 && SOURCES.some((p) => p !== 'wint' && i.byPlatform[p].live > 0)).length;
  const wintOffers = groups.reduce((n, g) => n + g.byPlatform.wint.live, 0);
  const compOffers = groups.reduce((n, g) => n + SOURCES.filter((p) => p !== 'wint').reduce((m, p) => m + g.byPlatform[p].live, 0), 0);
  const wintIssuers = all.filter((g) => g.byPlatform.wint.live > 0).length;
  const stat = (label: string, value: React.ReactNode) => (
    <div className="px-4 py-2 border-r last:border-r-0 border-[var(--color-border-tertiary)]">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className={`text-[11px] ${muted}`}>{label}</div>
    </div>
  );
  return (
    <div className="flex flex-wrap border-b border-[var(--color-border-tertiary)]">
      {stat(`of Wint's ${wintIssuers} issuers are also sold elsewhere`, groups.length)}
      {stat('on all 4 platforms', groups.filter((g) => g.livePlatforms.length === 4).length)}
      {stat('ISINs sold by Wint and a competitor', isinsShared)}
      {stat('Wint live offers on these issuers', wintOffers)}
      {stat('competitor live offers on these issuers', compOffers)}
    </div>
  );
}

export function CommonWithWintTable({ groups, onOpen }: { groups: IssuerGroup[]; onOpen: (b: BondView) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <table className="w-full text-xs">
      <thead className={`${muted} bg-[var(--color-background-secondary)]`}>
        <tr className="text-left">
          <th className="py-2 px-2 font-medium w-6" />
          <th className="py-2 px-2 font-medium">Issuer</th>
          <th className="py-2 px-2 font-medium">Rating</th>
          {SOURCES.map((p) => <th key={p} className="py-2 px-2 font-medium text-right">{PLATFORM_LABEL[p]}</th>)}
          <th className="py-2 px-2 font-medium">Interest paid</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => {
          const best = Math.max(...SOURCES.map((p) => g.byPlatform[p].bestYtm ?? -1));
          const isOpen = open.has(g.key);
          return (
            <Fragment key={g.key}>
              <tr onClick={() => toggle(g.key)} className="border-t border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-secondary)] cursor-pointer align-top">
                <td className={`py-2 px-2 ${muted}`}>{isOpen ? '▾' : '▸'}</td>
                <td className="py-2 px-2" title={g.names.length > 1 ? `Also listed as: ${g.names.join(' · ')}` : undefined}>
                  <span className="font-medium">{g.name}</span>
                  <div className={`text-[10px] ${muted}`}>{g.isins.length} ISIN{g.isins.length > 1 ? 's' : ''} · on {g.livePlatforms.length} platforms</div>
                </td>
                <td className="py-2 px-2 whitespace-nowrap">{g.ratings.slice(0, 2).join(', ') || '—'}</td>
                {SOURCES.map((p) => (
                  <td key={p} className="py-2 px-2 text-right tabular-nums">
                    <SummaryCell s={g.byPlatform[p]} highlight={g.byPlatform[p].bestYtm === best && best > 0} />
                  </td>
                ))}
                <td className="py-2 px-2">{g.interestFrequencies.join(', ') || '—'}</td>
              </tr>
              {isOpen && g.isins.map((i) => (
                <tr key={i.key} onClick={() => onOpen(i.offers.find((o) => o.platform === 'wint') ?? i.offers[0])}
                  className="bg-[var(--color-background-secondary)]/60 border-t border-dashed border-[var(--color-border-tertiary)] hover:bg-[var(--color-background-tertiary)] cursor-pointer align-top">
                  <td />
                  <td className="py-2 px-2 pl-4">
                    <span className="font-mono">{i.isin ?? 'ISIN not public'}</span>
                    <div className={`text-[10px] ${muted}`}>matures {i.maturityDate ?? '—'} · click for all tenure options</div>
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap">{i.rating ?? '—'}</td>
                  {SOURCES.map((p) => <td key={p} className="py-2 px-2 text-right tabular-nums"><IsinCell g={i} p={p} /></td>)}
                  <td className="py-2 px-2">{repay(i.interestFrequency, i.principalRepayment)}</td>
                </tr>
              ))}
            </Fragment>
          );
        })}
        {!groups.length && <tr><td colSpan={8} className={`py-10 text-center ${muted}`}>No issuer matches these filters.</td></tr>}
      </tbody>
    </table>
  );
}

/** Level 3: every offer of one ISIN (or one no-ISIN bond) on every platform, shortest tenure first. */
export function TenureOptions({ bond, all }: { bond: BondView; all: BondView[] }) {
  const offers = all
    .filter((b) => (bond.isin ? b.isin === bond.isin : b.platform === bond.platform && b.platformBondId === bond.platformBondId))
    .sort((a, b) => (a.tenureMonths ?? 1e9) - (b.tenureMonths ?? 1e9) || SOURCES.indexOf(a.platform) - SOURCES.indexOf(b.platform));
  return (
    <div className="mt-4">
      <h3 className="text-sm font-semibold">All tenure options</h3>
      <p className={`text-[11px] ${muted}`}>Every offer of this {bond.isin ? 'ISIN' : 'bond'} on every platform, shortest tenure first. Position = place in that platform&apos;s default listing.</p>
      <table className="mt-2 w-full text-xs">
        <thead className={muted}>
          <tr className="text-left [&>th]:px-1.5 [&>th]:font-medium">
            <th className="py-1.5">Platform</th><th>Offer</th><th className="text-right">Tenure</th><th className="text-right">YTM</th>
            <th>Repayment</th><th className="text-right">Pos.</th><th>Status</th><th className="text-right">Min</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => {
            const badges = Array.isArray(o.extra?.badges) ? (o.extra.badges as string[]) : [];
            return (
              <tr key={`${o.platform}|${o.platformBondId}`} className="border-t border-[var(--color-border-tertiary)] align-top [&>td]:px-1.5">
                <td className="py-1.5 whitespace-nowrap">{o.url ? <a href={o.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline decoration-dotted">{PLATFORM_LABEL[o.platform]}</a> : PLATFORM_LABEL[o.platform]}</td>
                <td>
                  {EARLY_EXIT.has(o.instrumentType) ? <span className="text-[var(--color-text-info)]">{o.instrumentType}</span> : 'To maturity'}
                  {badges.includes('Sell Anytime') && <span className={`ml-1 ${muted}`}>· sell anytime</span>}
                </td>
                <td className="text-right tabular-nums whitespace-nowrap">{months(o.tenureMonths)}<div className={`text-[10px] ${muted}`}>{o.maturityEstimated ? '~' : ''}{o.maturityDate ?? ''}</div></td>
                <td className="text-right tabular-nums" title={o.yieldNote ?? undefined}><span className="font-semibold">{pct(o.xirrPct)}</span>{o.xirrMaxPct !== null && <div className={`text-[10px] ${muted}`}>top tier {pct(o.xirrMaxPct)}</div>}<div className={`text-[10px] ${muted}`}>{o.yieldLabel}</div></td>
                <td className="whitespace-nowrap">{o.interestFrequency ?? '—'}{o.principalRepayment ? <div className={`text-[10px] ${muted}`}>principal {o.principalRepayment.toLowerCase()}</div> : null}</td>
                <td className="text-right tabular-nums">{o.position !== null ? `#${o.position}` : '—'}</td>
                <td className="whitespace-nowrap">{o.status.replace('_', ' ')}{o.soldOutPct !== null ? ` · ${o.soldOutPct.toFixed(0)}%` : ''}</td>
                <td className="text-right tabular-nums">{o.minInvestment !== null ? `₹${Math.round(o.minInvestment).toLocaleString('en-IN')}` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function commonCsv(groups: IssuerGroup[]): string {
  return toCsv(
    ['Issuer', 'ISIN', 'Maturity', 'Rating', 'Interest', 'Principal', 'Platform', 'Offer', 'Tenure (months)', 'YTM %', 'YTM label', 'Position', 'Status', '% sold', 'URL'],
    groups.flatMap((g) => g.isins.flatMap((i) => i.offers.map((o) => [
      g.name, i.isin, i.maturityDate, i.rating, o.interestFrequency ?? i.interestFrequency, o.principalRepayment ?? i.principalRepayment,
      PLATFORM_LABEL[o.platform], EARLY_EXIT.has(o.instrumentType) ? o.instrumentType : 'To maturity', o.tenureMonths, o.xirrPct, o.yieldLabel,
      o.position, o.status, o.soldOutPct, o.url,
    ]))),
  );
}
