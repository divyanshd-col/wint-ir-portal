'use client';

import PeriodFilter from '@/components/quality/PeriodFilter';

export type PcgPeriod = '7d' | '30d' | 'all' | 'custom';

const PRESETS = [['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']] as const;

/** The shared date filter with PCG's range ids. */
export default function PcgPeriodFilter({ range, start, end, onChange }: {
  range: PcgPeriod; start: string; end: string; onChange: (range: PcgPeriod, start: string, end: string) => void;
}) {
  return (
    <PeriodFilter<Exclude<PcgPeriod, 'custom'>>
      presets={PRESETS}
      value={{ period: range, customFrom: start, customTo: end }}
      onChange={v => onChange(v.period, v.customFrom ?? start, v.customTo ?? end)}
    />
  );
}
