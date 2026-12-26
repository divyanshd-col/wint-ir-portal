'use client';

import { SOURCES, PLATFORM_LABEL, type BondView, type Platform } from '@/lib/bonds/types';
import { EARLY_EXIT, distinctProductName, offerKind, type IsinGroup, type IssuerGroup, type PlatformSummary, type TenureRow } from '@/lib/bonds/entity';
import type { BestPick } from '@/lib/bonds/best';
import { C, ExternalLink, Muted, inr, months, pct } from './ui';
import { soldText } from '@/lib/bonds/format';

/** Best column: the best tenure + YTM combination across platforms (rule in lib/bonds/best.ts). */
export function BestCell({ pick }: { pick: BestPick | null }) {
  if (!pick) return <span className={C.muted}>—</span>;
  const o = pick.offer;
  const kind = offerKind(o);
  const tip = pick.reason === 'shorter'
    ? `Top YTM: ${pct(pick.top.xirrPct)} for ${months(pick.top.tenureMonths)} on ${PLATFORM_LABEL[pick.top.platform]}. This pays ${pick.gapBps} bps less for ${months(pick.top.tenureMonths! - o.tenureMonths!)} shorter.`
    : 'Highest YTM; no shorter option within 0.50%';
  return (
    <div title={tip} className="whitespace-nowrap">
      <span className="font-semibold">{pct(o.xirrPct)}</span><span className={C.sub}> · {months(o.tenureMonths)}</span>
      <Muted>{PLATFORM_LABEL[o.platform]}{kind !== 'maturity' ? ` · ${kind}` : ''}</Muted>
    </div>
  );
}

/** Level 3, first column: the tenure and how the offers in it end. */
export function TenureLabel({ row }: { row: TenureRow }) {
  return <div><span className="font-medium">{row.label}</span><span className={`ml-1.5 text-[11px] ${C.muted}`}>{row.kinds.join(' · ')}</span></div>;
}

/** Level 3, a platform column: that platform's offer at this tenure. */
export function TenureCell({ row, p }: { row: TenureRow; p: Platform }) {
  const offers = row.offers.filter((o) => o.platform === p);
  if (!offers.length) return <span className={C.muted}>—</span>;
  const o = [...offers].sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live') || (b.xirrPct ?? -1) - (a.xirrPct ?? -1))[0];
  const more = offers.length - 1;
  const kind = offerKind(o);
  const sub = [kind !== 'maturity' ? kind : null, o.position !== null ? `#${o.position}` : null, o.status !== 'live' ? o.status.replace('_', ' ') : null].filter(Boolean).join(' · ');
  return (
    <div className={o.status === 'live' ? '' : C.muted} title={offers.map((x) => `${pct(x.xirrPct)} · ${months(x.tenureMonths)} · ${offerKind(x)} · ${x.status.replace('_', ' ')}`).join('\n')}>
      <span className="font-medium">{pct(o.xirrPct)}</span>
      {more > 0 && <span className={`ml-1 text-[11px] ${C.muted}`}>+{more}</span>}
      {sub && <Muted>{sub}</Muted>}
    </div>
  );
}

/** Issuer level: best live YTM, then "live offers · best position". */
export function SummaryCell({ s, best }: { s: PlatformSummary; best?: boolean }) {
  if (!s.offers) return <span className={C.muted}>—</span>;
  if (!s.live) return <span className={C.muted}>sold out</span>;
  return (
    <div title={`${s.live} live offer${s.live > 1 ? 's' : ''}${s.bestPosition !== null ? `, best listed #${s.bestPosition}` : ''}`}>
      <span className={best ? 'font-semibold' : ''}>{pct(s.bestYtm)}</span>
      <Muted>{s.live}{s.bestPosition !== null ? ` · #${s.bestPosition}` : ''}</Muted>
    </div>
  );
}

/** ISIN level: the hold-to-maturity offer, with "+n" when there are more tenure options. */
export function IsinCell({ g, p }: { g: IsinGroup; p: Platform }) {
  const offers = g.offers.filter((o) => o.platform === p && o.status !== 'not_listed');
  if (!offers.length) return <span className={C.muted}>—</span>;
  const held = offers.find((o) => !EARLY_EXIT.has(o.instrumentType)) ?? offers[0];
  const more = offers.length - 1;
  return (
    <div className={held.status === 'live' ? '' : C.muted} title={offers.map((o) => `${pct(o.xirrPct)} · ${months(o.tenureMonths)} · ${EARLY_EXIT.has(o.instrumentType) ? o.instrumentType : 'maturity'} · ${o.status.replace('_', ' ')}`).join('\n')}>
      <span className="font-semibold">{pct(held.xirrPct)}</span>
      {more > 0 && <span className={`ml-1 text-[11px] ${C.muted}`} title={`${more} more tenure option${more > 1 ? 's' : ''}`}>+{more}</span>}
      <Muted>{months(held.tenureMonths)}{held.position !== null ? ` · #${held.position}` : ''}{held.status !== 'live' ? ` · ${held.status.replace('_', ' ')}` : ''}</Muted>
    </div>
  );
}

export function CommonSummary({ groups }: { groups: IssuerGroup[] }) {
  const shared = groups.flatMap((g) => g.isins).filter((i) => i.isin && i.byPlatform.wint.live > 0 && SOURCES.some((p) => p !== 'wint' && i.byPlatform[p].live > 0)).length;
  const comp = groups.reduce((n, g) => n + SOURCES.filter((p) => p !== 'wint').reduce((m, p) => m + g.byPlatform[p].live, 0), 0);
  return <Stats items={[
    ['issuers in common', groups.length], ['on all 4', groups.filter((g) => g.livePlatforms.length === 4).length], ['shared ISINs', shared],
    ['Wint offers', groups.reduce((n, g) => n + g.byPlatform.wint.live, 0)], ['competitor offers', comp],
  ]} />;
}

export function Stats({ items }: { items: [string, React.ReactNode, string?][] }) {
  return (
    <div className={`flex flex-wrap gap-x-5 gap-y-1 px-4 py-2.5 text-xs border-b border-[var(--color-border-tertiary)] ${C.sub}`}>
      {items.map(([label, value, tone]) => (
        <span key={label}><span className={`font-medium tabular-nums text-[var(--color-text-primary)] ${tone ?? ''}`}>{value}</span> {label}</span>
      ))}
    </div>
  );
}

/** Level 3: every offer of one ISIN (or one no-ISIN bond) on every platform, shortest tenure first. */
export function TenureOptions({ bond, all }: { bond: BondView; all: BondView[] }) {
  const offers = all
    .filter((b) => (bond.isin ? b.isin === bond.isin : b.platform === bond.platform && b.platformBondId === bond.platformBondId))
    .sort((a, b) => (a.tenureMonths ?? 1e9) - (b.tenureMonths ?? 1e9) || SOURCES.indexOf(a.platform) - SOURCES.indexOf(b.platform));
  return (
    <table className="mt-2 w-full text-xs">
      <thead className={C.muted}>
        <tr className="text-left text-[11px] [&>th]:px-1.5 [&>th]:py-1.5 [&>th]:font-medium">
          <th>Platform</th><th>Type</th><th className="text-right">Tenure</th><th className="text-right">YTM</th><th>Interest</th><th className="text-right" title="Place in the platform’s default listing">Rank</th><th>Status</th><th className="text-right" title="Minimum investment">Min invest</th>
        </tr>
      </thead>
      <tbody>
        {offers.map((o) => {
          const sellAnytime = Array.isArray(o.extra?.badges) && (o.extra.badges as string[]).includes('Sell Anytime');
          return (
            <tr key={`${o.platform}|${o.platformBondId}`} className="border-t border-[var(--color-border-tertiary)] align-top [&>td]:px-1.5 [&>td]:py-1.5">
              <td className="whitespace-nowrap"><ExternalLink href={o.url}>{PLATFORM_LABEL[o.platform]}</ExternalLink>{o.platform === 'wint' && distinctProductName(o.name, o.issuer) ? <Muted>{o.name}</Muted> : null}</td>
              <td className="whitespace-nowrap">{EARLY_EXIT.has(o.instrumentType) ? o.instrumentType : 'Maturity'}{sellAnytime && <span className={C.muted} title="Grip: sell anytime"> · SA</span>}</td>
              <td className="text-right tabular-nums whitespace-nowrap">{months(o.tenureMonths)}<Muted>{o.maturityEstimated ? '~' : ''}{o.maturityDate ?? ''}</Muted></td>
              <td className="text-right tabular-nums" title={[o.yieldLabel, o.yieldNote].filter(Boolean).join(' · ')}><span className="font-semibold">{pct(o.xirrPct)}</span>{o.xirrMaxPct !== null && <Muted>top {pct(o.xirrMaxPct)}</Muted>}</td>
              <td className="whitespace-nowrap">{o.interestFrequency ?? '—'}{o.principalRepayment && o.principalRepayment !== 'At maturity' ? <Muted>principal {o.principalRepayment.toLowerCase()}</Muted> : null}</td>
              <td className="text-right tabular-nums">{o.position !== null ? `#${o.position}` : '—'}</td>
              <td className="whitespace-nowrap">{o.status.replace('_', ' ')}{o.soldOutPct !== null ? <Muted>{soldText(o.soldOutPct)} sold</Muted> : null}</td>
              <td className="text-right tabular-nums">{inr(o.minInvestment)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
