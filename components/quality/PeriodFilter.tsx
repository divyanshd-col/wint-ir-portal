'use client';

import { useState } from 'react';
import DateRangePicker from './DateRangePicker';
import type { Period } from '@/lib/email/ui';

export interface PeriodState {
  period: Period;
  customFrom?: string;
  customTo?: string;
}

export const DEFAULT_PERIOD: PeriodState = { period: 'all' };

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const DEFAULT_PRESETS: [Period, string][] = [['all', 'All'], ['7', '7 days'], ['30', '30 days']];

/** The portal's one date filter: preset buttons plus a custom range. Screens with other ranges pass their own `presets`. */
export default function PeriodFilter<P extends string = Period>({
  value,
  onChange,
  showAll = true,
  presets,
  custom = true,
  compact = false,
}: {
  value: { period: P | 'custom'; customFrom?: string; customTo?: string };
  onChange: (v: { period: P | 'custom'; customFrom?: string; customTo?: string }) => void;
  showAll?: boolean;
  presets?: readonly (readonly [P, string])[];
  custom?: boolean;
  /** Narrow side panels: smaller buttons, short "Custom" label. */
  compact?: boolean;
}) {
  const options = presets ?? (DEFAULT_PRESETS.filter(([id]) => showAll || id !== 'all') as unknown as [P, string][]);
  const [showPicker, setShowPicker] = useState(false);
  const on = (active: boolean) => ({
    background: active ? 'var(--qa-fill-med)' : 'transparent',
    color: active ? 'var(--qa-text)' : 'var(--qa-text-3)',
  });
  const base = { height: compact ? 26 : 28, padding: compact ? '0 8px' : '0 12px', border: 0, borderRadius: 999, fontWeight: 500, fontSize: compact ? 12 : 13, cursor: 'pointer', fontFamily: 'inherit' } as const;

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 2, padding: 2, border: '1px solid var(--qa-border)', borderRadius: 17, background: 'var(--qa-card)', boxShadow: 'var(--shadow-card)' }}>
        {options.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={value.period === id}
            onClick={() => { onChange({ period: id }); setShowPicker(false); }}
            style={{ ...base, ...on(value.period === id) }}
          >
            {label}
          </button>
        ))}
        {custom && (
          <button type="button" aria-pressed={value.period === 'custom'} onClick={() => setShowPicker((v) => !v)} style={{ ...base, ...on(value.period === 'custom') }}>
            {value.period === 'custom' && value.customFrom && value.customTo ? `${shortDate(value.customFrom)} – ${shortDate(value.customTo)}` : compact ? 'Custom' : 'Custom range'}
          </button>
        )}
      </div>
      {showPicker && (
        <DateRangePicker
          initialFrom={value.customFrom}
          initialTo={value.customTo}
          onApply={(from, to) => { onChange({ period: 'custom', customFrom: from, customTo: to }); setShowPicker(false); }}
          onCancel={() => setShowPicker(false)}
        />
      )}
    </div>
  );
}
