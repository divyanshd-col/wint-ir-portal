'use client';

import ChannelSwitch, { isChannelSwitch } from '@/components/shell/ChannelSwitch';
import { useState } from 'react';

/** A sidebar link carries no ?channel=, so following one starts Quality and Disputes on chats again. Judged only
 *  when the address changes on this page, so it never undoes a pick made on screen or a popup opening over it. */
export function useChatsOnSidebarClick(onPage: boolean, query: string, reset: () => void) {
  const [seen, setSeen] = useState(query);
  if (!onPage || query === seen) return;
  setSeen(query);
  if (!new URLSearchParams(query).has('channel')) reset();
}

/** Page header: the title (with the channel switch beside it) and, for other choices, a row of underline tabs. */
export default function ViewHeader({ title, groups = [] }: {
  title?: string;
  groups?: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }[];
}) {
  const channels = groups.filter(g => isChannelSwitch(g.options));
  const tabs = groups.filter(g => !isChannelSwitch(g.options));
  return (
    <div className="page-head">
      <div className="page-head-row">
        {title && <h2>{title}</h2>}
        {channels.map(g => <ChannelSwitch key={g.label} value={g.value} onChange={g.onChange} options={g.options} />)}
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
