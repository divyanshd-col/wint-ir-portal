'use client';

// Icon-only channel swap. The channel is picked by its label, so callers keep their own values.
const line = { fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const ICONS: Record<string, React.ReactNode> = {
  calls: (
    <g {...line} stroke="currentColor">
      <path d="M13 2a9 9 0 0 1 9 9M13 6a5 5 0 0 1 5 5" />
      <path d="M13.83 16.57a1 1 0 0 0 1.22-.3l.35-.47A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.47.35a1 1 0 0 0-.29 1.23 14 14 0 0 0 6.39 6.39" />
    </g>
  ),
  chats: (
    <>
      <path fill="#4fb747" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" />
      <path fill="#fff" d="M8.6 7.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.7.9c-.1.1-.3.3-.1.5.2.4.7 1.1 1.4 1.7 1 .9 1.8 1.1 2 1.3.3.1.4.1.6-.1l.8-1c.2-.2.3-.2.6-.1l1.9.9c.3.1.4.2.5.3 0 .2 0 .7-.2 1.3s-1.3 1.3-1.9 1.3c-.5.1-1.1.1-1.8-.1-.4-.1-1-.3-1.7-.6-3-1.3-4.9-4.3-5-4.5s-1.2-1.6-1.2-3 .7-2.1 1-2.4c.2-.3.5-.4.7-.4z" />
    </>
  ),
  emails: (
    <g {...line} stroke="#3b7ddd">
      <rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="#3b7ddd" fillOpacity=".12" />
      <path d="M3 6.5l9 7 9-7M3.5 18.5l6-6M20.5 18.5l-6-6" />
    </g>
  ),
};

export const isChannelSwitch = (options: [string, string][]) => options.every(([, label]) => label.toLowerCase() in ICONS);

export default function ChannelSwitch({ value, onChange, options }: {
  value: string; onChange: (v: string) => void; options: [string, string][];
}) {
  return (
    <div className="chswap" role="group" aria-label="Channel">
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-label={label} title={label} aria-pressed={value === v} onClick={() => onChange(v)}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">{ICONS[label.toLowerCase()]}</svg>
        </button>
      ))}
    </div>
  );
}
