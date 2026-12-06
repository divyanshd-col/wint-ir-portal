'use client';

import { activeFilterCount, DEFAULT_FILTERS, OFFER_TYPES, RATING_BANDS, STATUSES, UNKNOWN, type FilterState } from '@/lib/bonds/filters';
import { SOURCES, PLATFORM_LABEL, type BondStatus } from '@/lib/bonds/types';
import { C, Popover } from './ui';

const STATUS_LABEL: Record<BondStatus, string> = { live: 'Live', sold_out: 'Sold out', coming_soon: 'Coming soon', not_listed: 'Not listed' };

function Multi<T extends string>({ label, options, value, onChange, show = (x) => x }: {
  label: string; options: readonly T[]; value: T[]; onChange: (v: T[]) => void; show?: (x: T) => string;
}) {
  const on = value.length > 0;
  const text = on ? `${label}: ${value.length <= 2 ? value.map(show).join(', ') : `${value.length}`}` : label;
  return (
    <Popover button={(open) => <button className={`${C.chip} ${on || open ? C.chipOn : C.chipOff}`}>{text} ▾</button>}>
      {options.map((o) => (
        <label key={o} className="flex items-center gap-2 px-1 py-0.5 cursor-pointer">
          <input type="checkbox" checked={value.includes(o)} onChange={() => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o])} />
          {show(o)}
        </label>
      ))}
      {on && <button className={`mt-1 w-full ${C.btn}`} onClick={() => onChange([])}>Any</button>}
    </Popover>
  );
}

function Range({ label, unit, min, max, onChange }: {
  label: string; unit: string; min: number | null; max: number | null; onChange: (min: number | null, max: number | null) => void;
}) {
  const on = min !== null || max !== null;
  const text = on ? `${label} ${min ?? '…'}–${max ?? '…'}${unit}` : label;
  const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s));
  return (
    <Popover button={(open) => <button className={`${C.chip} ${on || open ? C.chipOn : C.chipOff}`}>{text} ▾</button>}>
      <div className="flex items-center gap-1">
        <input className={`${C.input} w-16`} inputMode="decimal" placeholder="min" defaultValue={min ?? ''} onChange={(e) => onChange(num(e.target.value), max)} />
        <span className={C.muted}>–</span>
        <input className={`${C.input} w-16`} inputMode="decimal" placeholder="max" defaultValue={max ?? ''} onChange={(e) => onChange(min, num(e.target.value))} />
        <span className={C.muted}>{unit}</span>
      </div>
    </Popover>
  );
}

function Top({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const on = value !== null;
  return (
    <Popover button={(open) => <button className={`${C.chip} ${on || open ? C.chipOn : C.chipOff}`} title="Place in the platform's default listing">{on ? `Top ${value}` : 'Position'} ▾</button>}>
      <div className="flex items-center gap-1">
        <span className={C.muted}>Top</span>
        <input className={`${C.input} w-16`} inputMode="numeric" placeholder="e.g. 10" defaultValue={value ?? ''}
          onChange={(e) => { const n = Number(e.target.value); onChange(e.target.value.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null); }} />
      </div>
    </Popover>
  );
}

/** One filter bar for every tab. `showStatus` is false on tabs that judge status themselves. */
export function FilterBar({ value, onChange, interestOptions, showStatus }: {
  value: FilterState; onChange: (f: FilterState) => void; interestOptions: string[]; showStatus: boolean;
}) {
  const set = (p: Partial<FilterState>) => onChange({ ...value, ...p });
  const active = activeFilterCount(value);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input value={value.search} onChange={(e) => set({ search: e.target.value })} placeholder="Issuer or ISIN" className={`${C.input} w-40`} />
      <Multi label="Platform" options={SOURCES} value={value.platforms} onChange={(platforms) => set({ platforms })} show={(p) => PLATFORM_LABEL[p]} />
      <Multi label="Rating" options={RATING_BANDS} value={value.ratings} onChange={(ratings) => set({ ratings })} />
      <Range label="YTM" unit="%" min={value.ytmMin} max={value.ytmMax} onChange={(ytmMin, ytmMax) => set({ ytmMin, ytmMax })} />
      <Range label="Tenure" unit=" mo" min={value.tenureMin} max={value.tenureMax} onChange={(tenureMin, tenureMax) => set({ tenureMin, tenureMax })} />
      <Multi label="Interest" options={[...interestOptions, UNKNOWN]} value={value.interest} onChange={(interest) => set({ interest })} />
      <Multi label="Type" options={OFFER_TYPES} value={value.types} onChange={(types) => set({ types })} />
      {showStatus && <Multi label="Status" options={STATUSES} value={value.statuses} onChange={(statuses) => set({ statuses })} show={(s) => STATUS_LABEL[s]} />}
      <Top value={value.positionMax} onChange={(positionMax) => set({ positionMax })} />
      {active > 0 && <button className={`${C.chip} ${C.chipOff}`} onClick={() => onChange({ ...DEFAULT_FILTERS })}>Clear ({active})</button>}
    </div>
  );
}
