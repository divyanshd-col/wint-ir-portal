'use client';

import { useState } from 'react';

/**
 * The scrolling body of a call or e-mail evaluation's right pane. With a dispute it gets two tabs and opens
 * on the conversation; `footer` (the submit button) stays under both. A pane with its own padding takes
 * `data-padded`, so the conversation is not padded twice.
 */
export default function DisputePane({ thread, label = 'Parameters', footer, children, ...scroll }: {
  thread?: React.ReactNode;
  label?: string;
  footer?: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const [onThread, setOnThread] = useState(true);
  const open = !!thread && onThread;
  return (
    <>
      {thread && (
        <div role="tablist" className="eval-rtabs">
          <button type="button" role="tab" aria-selected={!open} className="eval-rtab" onClick={() => setOnThread(false)}>{label}</button>
          <button type="button" role="tab" aria-selected={open} className="eval-rtab" onClick={() => setOnThread(true)}>Dispute</button>
        </div>
      )}
      <div {...scroll}>
        {thread ? (
          <>
            <div className="eval-thread" hidden={!open}>{thread}</div>
            <div className="eval-tabbody" hidden={open}>{children}</div>
          </>
        ) : children}
        {footer}
      </div>
    </>
  );
}

/** Which parameters a dispute challenges, shown above its conversation. A chip's tooltip is the note left on it. */
export function DisputedChips({ params, name }: { params?: { param: string; note?: string }[] | null; name: (key: string) => string }) {
  if (!params?.length) return null;
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <span className="stat-label">Disputed</span>
      {params.map(cp => <span key={cp.param} title={cp.note} className="eval-chip eval-chip-disputed">{name(cp.param)}</span>)}
    </div>
  );
}
