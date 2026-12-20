'use client';

import React from 'react';
import { Switch } from '@/components/roster/ui';

/** "Override" on a score card (chat, call, email). Turning it off drops whatever was changed and not saved. */
export default function OverrideSwitch({ on, disabled, onChange, style }: { on: boolean; disabled?: boolean; onChange: (on: boolean) => void; style?: React.CSSProperties }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--qa-text-2)', cursor: 'pointer', whiteSpace: 'nowrap', ...style }}>
      Override
      <Switch label="Override scores" on={on} disabled={disabled} onChange={onChange} />
    </label>
  );
}
