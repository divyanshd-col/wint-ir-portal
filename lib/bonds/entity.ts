/**
 * Issuer (entity) → ISIN → offers. Investors compare an issuer, a tenure, a YTM and a repayment structure; the ISIN is
 * Wint's identifier, not theirs. So bonds are grouped by issuer first.
 *
 * The issuer comes from the ISIN itself: characters 4–7 of an Indian corporate ISIN (INE549K07JC1 → 549K) are the
 * issuer code NSDL assigns to the company. That merges names platforms spell differently ("Kissht (Si Creva)" and
 * "Si Creva Capital Services", "UGRO" and "U Gro Capital") without guessing. Rows with no public ISIN (some Grip bonds)
 * join through their name, using aliases learned from rows that do have one.
 */
import { COMPETITORS, SOURCES, type BondView, type Competitor, type Platform } from './types';
import { tenureText } from './format';

export const EARLY_EXIT = new Set(['Flexi', 'Auto-sell']);

/** "flexi", "auto-sell" or "maturity": how an offer ends. */
export const offerKind = (o: Pick<BondView, 'instrumentType'>) => (EARLY_EXIT.has(o.instrumentType) ? o.instrumentType.toLowerCase() : 'maturity');

export interface TenureRow {
  /** The displayed tenure ("6M", "2Y 1M"); offers that round to the same label share a row. */
  label: string;
  /** Shortest exact tenure in the row, for ordering. */
  months: number | null;
  kinds: string[];
  offers: BondView[];
}

/** Level 3: an ISIN's listed offers on every platform, one row per displayed tenure, shortest first. */
export function tenureRows(g: Pick<IsinGroup, 'offers'>): TenureRow[] {
  const rows = new Map<string, TenureRow>();
  for (const o of g.offers) {
    if (o.status === 'not_listed') continue;
    const label = tenureText(o.tenureMonths);
    const r = rows.get(label) ?? { label, months: null, kinds: [], offers: [] };
    r.offers.push(o);
    if (o.tenureMonths !== null) r.months = r.months === null ? o.tenureMonths : Math.min(r.months, o.tenureMonths);
    if (!r.kinds.includes(offerKind(o))) r.kinds.push(offerKind(o));
    rows.set(label, r);
  }
  return [...rows.values()].sort((a, b) => (a.months ?? 1e9) - (b.months ?? 1e9));
}

/** `E:549K` for a company ISIN; `GOV:00` (central) or `GOV:<state code>` for government securities. */
export function issuerKeyFromIsin(isin: string): string {
  return isin.startsWith('INE') ? `E:${isin.slice(3, 7)}` : `GOV:${isin.slice(2, 4)}`;
}

const LEGAL = /\b(private|pvt|limited|ltd|llp|co)\b/g;
const clean = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/\bformerly\b/g, ' ').replace(LEGAL, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Every name a row is known by: the name without brackets, and each bracketed name ("Fibe (EarlySalary)" → fibe, earlysalary). */
export function nameAliases(name: string): string[] {
  const out = new Set<string>();
  const outer = clean(name.replace(/\(.*?\)/g, ' '));
  if (outer) out.add(outer);
  for (const m of name.matchAll(/\(([^)]*)\)/g)) { const inner = clean(m[1]); if (inner) out.add(inner); }
  return [...out];
}

/**
 * A platform's product name when it tells you something the issuer name doesn't ("Kissht" for Si Creva Capital
 * Services, "Marwadi Series A MLD"); null when it is just the issuer's name again ("Marwadi Shares and Finance").
 */
export function distinctProductName(name: string | null | undefined, issuer: string): string | null {
  if (!name) return null;
  const n = nameAliases(name)[0] ?? '';
  const i = nameAliases(issuer)[0] ?? '';
  return !n || !i || i.startsWith(n) || n.startsWith(i) ? null : name;
}

export interface PlatformSummary { offers: number; live: number; bestYtm: number | null; bestPosition: number | null }

export interface IsinGroup {
  /** The ISIN, or `<platform>:<id>` for an offer whose ISIN is not public. */
  key: string;
  isin: string | null;
  maturityDate: string | null;
  rating: string | null;
  interestFrequency: string | null;
  principalRepayment: string | null;
  offers: BondView[];
  byPlatform: Record<Platform, PlatformSummary>;
}

export interface IssuerGroup {
  key: string;
  name: string;
  names: string[];
  isins: IsinGroup[];
  byPlatform: Record<Platform, PlatformSummary>;
  ratings: string[];
  interestFrequencies: string[];
  /** Platforms with at least one live offer from this issuer. */
  livePlatforms: Platform[];
}

function summarise(offers: BondView[]): Record<Platform, PlatformSummary> {
  const out = {} as Record<Platform, PlatformSummary>;
  for (const p of SOURCES) {
    const mine = offers.filter((o) => o.platform === p && o.status !== 'not_listed');
    const live = mine.filter((o) => o.status === 'live');
    const ytms = live.map((o) => o.xirrPct).filter((v): v is number => v !== null);
    const pos = live.map((o) => o.position).filter((v): v is number => v !== null);
    out[p] = { offers: mine.length, live: live.length, bestYtm: ytms.length ? Math.max(...ytms) : null, bestPosition: pos.length ? Math.min(...pos) : null };
  }
  return out;
}

const mostCommon = (xs: (string | null)[]): string | null => {
  const counts = new Map<string, number>();
  for (const x of xs) if (x) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** Wint's value first (it's our catalogue), else the most common one. */
const preferWint = (offers: BondView[], pick: (o: BondView) => string | null) =>
  offers.filter((o) => o.platform === 'wint').map(pick).find(Boolean) ?? mostCommon(offers.map(pick));

export function issuerGroups(bonds: BondView[]): IssuerGroup[] {
  // Learn name → issuer key from every row that has an ISIN.
  const alias = new Map<string, string>();
  for (const b of bonds) if (b.isin) for (const a of nameAliases(b.issuer)) if (!alias.has(a)) alias.set(a, issuerKeyFromIsin(b.isin));
  const keyOf = (b: BondView) => {
    if (b.isin) return issuerKeyFromIsin(b.isin);
    for (const a of nameAliases(b.issuer)) { const k = alias.get(a); if (k) return k; }
    return `N:${nameAliases(b.issuer)[0] ?? b.issuer}`;
  };

  const byIssuer = new Map<string, BondView[]>();
  for (const b of bonds) byIssuer.set(keyOf(b), [...(byIssuer.get(keyOf(b)) ?? []), b]);

  return [...byIssuer.entries()].map(([key, offers]) => {
    const byIsin = new Map<string, BondView[]>();
    for (const o of offers) {
      const k = o.isin ?? `${o.platform}:${o.platformBondId}`;
      byIsin.set(k, [...(byIsin.get(k) ?? []), o]);
    }
    const isins: IsinGroup[] = [...byIsin.entries()].map(([k, os]) => {
      const held = os.filter((o) => !EARLY_EXIT.has(o.instrumentType));
      const maturity = held.find((o) => o.maturityDate && !o.maturityEstimated)?.maturityDate
        ?? (os.find((o) => o.platform === 'wint')?.extra?.maturityDate as string | undefined)
        ?? held.find((o) => o.maturityDate)?.maturityDate ?? null;
      return {
        key: k,
        isin: os[0].isin,
        maturityDate: maturity,
        rating: mostCommon(os.map((o) => o.rating)),
        interestFrequency: preferWint(os, (o) => o.interestFrequency),
        principalRepayment: preferWint(os, (o) => o.principalRepayment),
        offers: os,
        byPlatform: summarise(os),
      };
    }).sort((a, b) => Number(b.byPlatform.wint.live > 0) - Number(a.byPlatform.wint.live > 0) || (a.maturityDate ?? '9').localeCompare(b.maturityDate ?? '9'));
    const byPlatform = summarise(offers);
    const wintName = mostCommon(offers.filter((o) => o.platform === 'wint').map((o) => o.issuer));
    return {
      key,
      name: wintName ?? mostCommon(offers.map((o) => o.issuer)) ?? key,
      names: [...new Set(offers.map((o) => o.issuer))],
      isins,
      byPlatform,
      // "A+ (Stable)" and "A+" are the same rating; the outlook in brackets is dropped for this list.
      ratings: [...new Set(offers.map((o) => o.rating?.replace(/\s*\(.*\)\s*$/, '').trim()).filter((r): r is string => !!r))],
      interestFrequencies: [...new Set(offers.map((o) => o.interestFrequency).filter((f): f is string => !!f))],
      livePlatforms: SOURCES.filter((p) => byPlatform[p].live > 0),
    };
  });
}

/** Issuers Wint sells that at least one competitor (or the one named) also sells, both live. */
export function commonWithWint(groups: IssuerGroup[], competitor: Competitor | 'any' = 'any'): IssuerGroup[] {
  return groups
    .filter((g) => g.byPlatform.wint.live > 0 && (competitor === 'any' ? COMPETITORS.some((c) => g.byPlatform[c].live > 0) : g.byPlatform[competitor].live > 0))
    .sort((a, b) => b.livePlatforms.length - a.livePlatforms.length
      || (a.byPlatform.wint.bestPosition ?? 1e9) - (b.byPlatform.wint.bestPosition ?? 1e9)
      || a.name.localeCompare(b.name));
}
