/**
 * One scrape run: Wint and the three competitors in parallel, each on its own (one failing never stops the others).
 * A source that fails, is blocked, or returns nothing keeps its last good data on the page; the next good run replaces it.
 * Kill switch: BOND_SCRAPER_DISABLED=wint,grip,stable_money,groww (any subset) skips those sources with no deploy.
 */
import { logFailure } from '@/lib/system-health/logger';
import { todayIST } from '@/lib/ist';
import { carryForward, parseDisabled, rowKey, sanityFlags, settle } from './derive';
import { scrapeGroww } from './sources/groww';
import { scrapeStableBonds, type StableScrape } from './sources/stablebonds';
import { scrapeGrip, type GripScrape } from './sources/grip';
import { scrapeWint } from './sources/wint';
import { createRun, ensureBondTables, finishRun, latestSuccessfulRows, loadIsinMap, loadStatic, upsertIsinMap, upsertStatic } from './store';
import { SOURCES, PLATFORM_LABEL, type BondRow, type Platform, type PlatformResult, type PlatformRunSummary } from './types';

export interface RunSummary { runId: number; platforms: Partial<Record<Platform, PlatformRunSummary>> }

const morningIst = (now: Date) => {
  const h = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours();
  return h < 12;
};

export async function runBondScrape(trigger: 'cron' | 'manual', now = new Date()): Promise<RunSummary> {
  await ensureBondTables();
  const runId = await createRun(trigger);
  const runDate = todayIST(now);
  const disabled = parseDisabled(process.env.BOND_SCRAPER_DISABLED);
  const gripMap = await loadIsinMap('grip');
  const stableStatic = await loadStatic('stable_money');

  const jobs: Record<Platform, () => Promise<Omit<PlatformResult, 'status'>>> = {
    wint: () => scrapeWint(runDate),
    stable_money: () => scrapeStableBonds(runDate, stableStatic, now.getTime()),
    groww: () => scrapeGroww(runDate, now),
    grip: () => scrapeGrip(gripMap, runDate, { fullSweep: morningIst(now) }),
  };
  const active = SOURCES.filter((p) => !disabled.has(p));
  const outcomes = await Promise.allSettled(active.map((p) => jobs[p]()));

  const summary: Partial<Record<Platform, PlatformRunSummary>> = {};
  const toSave: BondRow[] = [];
  for (const p of SOURCES) {
    if (disabled.has(p)) { summary[p] = { status: 'disabled', count: 0, warnings: [], requests: 0 }; continue; }
    const outcome = outcomes[active.indexOf(p)];
    const res = settle(p, outcome);

    if (res.status === 'ok') {
      const prev = await latestSuccessfulRows(p).catch(() => [] as BondRow[]);
      const prevByKey = new Map(prev.map((r) => [rowKey(r), r]));
      for (const r of res.rows) r.flags = sanityFlags(r, prevByKey.get(rowKey(r)));
      if (p === 'stable_money' && outcome.status === 'fulfilled' && !(outcome.value as StableScrape).complete) {
        // Stable answered short even after every pass: keep last run's missing rows instead of showing them as gone.
        const carried = carryForward(res.rows, prev);
        res.rows.push(...carried);
        if (carried.length) res.warnings.push(`${carried.length} carried from last run`);
      }
      if (prev.length && res.rows.length < prev.length * 0.5) {
        res.warnings.push(`Only ${res.rows.length} bonds, down from ${prev.length} last run: check the page layout`);
      }
      toSave.push(...res.rows);
      if (p === 'grip' && outcome.status === 'fulfilled') {
        await upsertIsinMap('grip', (outcome.value as GripScrape).mapUpdates).catch((err) => res.warnings.push(`ISIN memory not saved: ${err.message}`));
      }
      if (p === 'stable_money' && outcome.status === 'fulfilled') {
        await upsertStatic('stable_money', (outcome.value as StableScrape).staticUpdates).catch((err) => res.warnings.push(`Repayment cache not saved: ${err.message}`));
      }
    }
    summary[p] = { status: res.status, count: res.rows.length, warnings: res.warnings, error: res.error, requests: res.requests };

    if (res.status === 'blocked' || res.status === 'error' || res.status === 'empty') {
      await logFailure({
        source: 'bond-scraper',
        domain: 'system',
        category: 'cron_job',
        severity: res.status === 'error' ? 'error' : 'warn',
        entityType: 'bond_platform',
        entityId: p,
        errorCode: `BOND_SCRAPE_${res.status.toUpperCase()}`,
        errorMessage: `${PLATFORM_LABEL[p]}: ${res.error ?? 'no bonds returned'}`,
        isTransient: res.status !== 'error',
        suggestedAction: res.status === 'blocked'
          ? 'The site refused the request. Do not work around it; leave the platform disabled (BOND_SCRAPER_DISABLED) if it persists.'
          : 'The page or API layout may have changed. The tracker keeps showing the last good data.',
        metadata: { runId, trigger },
        skipSlack: true,
      });
    }
  }

  await finishRun(runId, summary, toSave);
  return { runId, platforms: summary };
}
