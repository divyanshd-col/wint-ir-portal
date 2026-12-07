'use client';

import { SOURCES, PLATFORM_LABEL, type BondView, type Platform } from '@/lib/bonds/types';
import { EARLY_EXIT, type IsinGroup, type IssuerGroup, type PlatformSummary } from '@/lib/bonds/entity';
import { C, ExternalLink, Muted, inr, months, pct } from './ui';
import { soldText } from '@/lib/bonds/format';

/** Issuer level: best live YTM, then "live offers · best position". */
export function SummaryCell({ s, best }: { s: PlatformSummary; best?: boolean }) {
  if (!s.offers) return <span className={C.muted}>—</span>;
  if (!s.live) return <span className={C.muted}>sold out</span>;
  return (
    <div title={`${s.live} live offer${s.live > 1 ? 's' : ''}${s.bestPosition !== null ? `, best listed #${s.bestPosition}` : ''}`}>
      <span className={`font-semibold ${best ? 'text-[var(--color-text-success)]' : ''}`}>{pct(s.bestYtm)}</span>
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
      {more > 0 && <span className="ml-1 px-1 rounded bg-[var(--color-background-info)] text-[var(--color-text-info)] text-[10px]">+{more}</span>}
      <Muted>{months(held.tenureMonths)}{held.position !== null ? ` · #${held.position}` : ''}{held.status !== 'live' ? ` · ${held.status.replace('_', ' ')}` : ''}</Muted>
    </div>
  );
}

export function CommonSummary({ groups }: { groups: IssuerGroup[] }) {
  const shared = groups.flatMap((g) => g.isins).filter((i) => i.isin && i.byPlatform.wint.live > 0 && SOURCES.some((p) => p !== 'wint' && i.byPlatform[p].live > 0)).length;
  const comp = groups.reduce((n, g) => n + SOURCES.filter((p) => p !== 'wint').reduce((m, p) => m + g.byPlatform[p].live, 0), 0);
  return <Stats items={[
    ['In common', groups.length], ['On all 4', groups.filter((g) => g.livePlatforms.length === 4).length], ['Shared ISINs', shared],
    ['Wint offers', groups.reduce((n, g) => n + g.byPlatform.wint.live, 0)], ['Competitor offers', comp],
  ]} />;
}

export function Stats({ items }: { items: [string, React.ReactNode, string?][] }) {
  return (
    <div className="flex flex-wrap border-b border-[var(--color-border-tertiary)]">
      {items.map(([label, value, tone]) => (
        <div key={label} className="px-4 py-2 border-r last:border-r-0 border-[var(--color-border-tertiary)]">
          <div className={`text-base font-semibold tabular-nums ${tone ?? ''}`}>{value}</div>
          <div className={`text-[11px] ${C.muted}`}>{label}</div>
        </div>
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
    <table className="mt-3 w-full text-xs">
      <thead className={C.muted}>
        <tr className="text-left [&>th]:px-1.5 [&>th]:py-1.5 [&>th]:font-medium">
          <th>Platform</th><th>Type</th><th className="text-right">Tenure</th><th className="text-right">YTM</th><th>Interest</th><th className="text-right">Pos</th><th>Status</th><th className="text-right">Min</th>
        </tr>
      </thead>
      <tbody>
        {offers.map((o) => {
          const sellAnytime = Array.isArray(o.extra?.badges) && (o.extra.badges as string[]).includes('Sell Anytime');
          return (
            <tr key={`${o.platform}|${o.platformBondId}`} className="border-t border-[var(--color-border-tertiary)] align-top [&>td]:px-1.5 [&>td]:py-1.5">
              <td className="whitespace-nowrap"><ExternalLink href={o.url}>{PLATFORM_LABEL[o.platform]}</ExternalLink>{o.platform === 'wint' && o.name && o.name !== o.issuer ? <Muted>{o.name}</Muted> : null}</td>
              <td className="whitespace-nowrap">{EARLY_EXIT.has(o.instrumentType) ? <span className="text-[var(--color-text-info)]">{o.instrumentType}</span> : 'Maturity'}{sellAnytime && <span className={C.muted} title="Grip: sell anytime"> · SA</span>}</td>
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
