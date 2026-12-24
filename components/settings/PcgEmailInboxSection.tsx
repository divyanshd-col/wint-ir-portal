'use client';

import { useState } from 'react';
import { ErrorText, Group, INPUT, MUTED, Section, useSaveConfig } from './kit';

/** Settings → PCG → Email Inbox: the Robylon inboxes that belong to PCG. Their emails are stored in the PCG tables and never enter the CX email pipeline. */
export default function PcgEmailInboxSection({ initial, onSaved }: { initial: string[]; onSaved: (msg: string) => void }) {
  const [text, setText] = useState(initial.join('\n'));
  const [saved, setSaved] = useState(initial.join('\n'));
  const { saving, error, save: patch } = useSaveConfig(onSaved);

  async function save() {
    if (!await patch({ pcgEmailInboxes: text }, 'PCG email inboxes saved')) return;
    const clean = text.split(/[\n,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    const next = Array.from(new Set(clean)).join('\n');
    setText(next); setSaved(next);
  }

  return (
    <Section title="Email Inbox">
      <Group title="PCG email inboxes" sub={<>
        Robylon sends every email event to one webhook. Emails sent to an inbox listed here are stored for PCG (as received) and skip the CX email
        processing, scoring and SLA reports. Every other inbox stays CX. One address per line.
      </>}>
        <div className="space-y-4 pt-4">
          <textarea
            value={text} onChange={e => setText(e.target.value)} rows={4} spellCheck={false} aria-label="PCG email inboxes"
            placeholder="one inbox address per line" className={`${INPUT} w-full max-w-md font-mono`}
          />
          <p className={MUTED}>
            Until a list is saved here, PCG&apos;s three built-in inboxes apply. A saved list replaces them, so keep every PCG inbox on it. An inbox that carries most of the CX emails is refused, because it would move them out of CX.
          </p>
          <ErrorText>{error}</ErrorText>
          <button type="button" onClick={save} disabled={saving || text === saved} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </Group>
    </Section>
  );
}
