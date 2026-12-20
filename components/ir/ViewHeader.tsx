'use client';

import ChannelSwitch, { isChannelSwitch } from '@/components/shell/ChannelSwitch';
import type { ReactNode } from 'react';

/** Page header: the title (with the channel switch beside it) and, for other choices, a row of underline tabs. */
export default function ViewHeader({ title, groups = [], right }: {
  title?: string;
  right?: ReactNode;
  groups?: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }[];
}) {
  const channels = groups.filter(g => isChannelSwitch(g.options));
  const tabs = groups.filter(g => !isChannelSwitch(g.options));
  return (
    <div className="page-head">
      <div className="page-head-row">
        {title && <h2>{title}</h2>}
        {channels.map(g => <ChannelSwitch key={g.label} value={g.value} onChange={g.onChange} options={g.options} />)}
        {right && <div className="page-head-right">{right}</div>}
      </div>
      {tabs.map(({ label, value, onChange, options }) => (
        <div key={label} className="page-tabs page-head-tabs" role="group" aria-label={label}>
          {options.map(([v, text]) => (
            <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
          ))}
        </div>
      ))}
    </div>
  );
}
