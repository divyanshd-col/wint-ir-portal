'use client';

import ChannelSwitch, { isChannelSwitch } from '@/components/shell/ChannelSwitch';
import { useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { readTarget, type OpenTarget } from '@/lib/quality-search';

/** A sidebar link carries no ?channel=, so following one starts Quality and Disputes on chats again. Judged only
 *  when the address changes on this page, so it never undoes a pick made on screen or a popup opening over it. */
export function useChatsOnSidebarClick(onPage: boolean, query: string, reset: () => void) {
  const [seen, setSeen] = useState(query);
  if (!onPage || query === seen) return;
  setSeen(query);
  if (!new URLSearchParams(query).has('channel')) reset();
}

/** An item chosen in the ⌘K search arrives in the address (?open=). Returns the list it belongs to and, for that list, a fresh `key`:
 *  the list starts again with the item in its search box and its row open, so no earlier filter can hide it. A sidebar click forgets the item. */
export function useOpenTarget(onPage: boolean, query: string, onTarget: (t: OpenTarget) => void) {
  const [state, setState] = useState(() => ({ seen: query, n: 0, target: readTarget(query) }));
  if (onPage && query !== state.seen) {
    const next = readTarget(query);
    setState({ seen: query, n: state.n + (next ? 1 : 0), target: next ?? (new URLSearchParams(query).has('channel') ? state.target : null) });
    if (next) onTarget(next);
  }
  const open = (section: OpenTarget['section'], channel: OpenTarget['channel']) =>
    state.target?.section === section && state.target.channel === channel ? state.target : undefined;
  return { open, key: (section: OpenTarget['section'], channel: OpenTarget['channel']) => (open(section, channel) ? `open-${state.n}` : 'list') };
}

/** The same for the evaluation pages admins open directly (/quality/chat-evaluation …), where nothing above them reads the address. */
export function usePageTarget(open?: OpenTarget): OpenTarget | undefined {
  const own = (usePathname() ?? '').endsWith('-evaluation'), query = useSearchParams().toString();
  return open ?? (own ? readTarget(query) ?? undefined : undefined);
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
