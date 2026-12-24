'use client';

import { useEffect, useState } from 'react';
import Skeleton from '@/components/shell/Skeleton';
import { ErrorText, Group, LINK, MUTED, Section } from './kit';

interface Row { id: number; key: string; label: string; action: 'save' | 'restore'; changedBy: string; changedAt: string; oldChars: number | null; newChars: number | null }
type Value = string | Record<string, unknown> | null;
interface Detail { oldValue: Value; newValue: Value }

const show = (v: Value) => (v === null ? null : typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const what = (r: Row) => (r.action === 'restore' ? 'Restored' : r.newChars === null ? 'Reset to default' : 'Saved');
const size = (r: Row) => `${r.oldChars === null ? 'default' : `${r.oldChars.toLocaleString()} chars`} → ${r.newChars === null ? 'default' : `${r.newChars.toLocaleString()} chars`}`;

/** Settings → Change History: every change to a prompt, the email rubric or the thresholds, with the text before and after.
 *  Either side can be restored. A restore is itself recorded, so nothing is ever lost. */
export default function ChangeHistorySection({ workspace, active }: { workspace: 'cx' | 'pcg'; active: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, Detail>>({});
  const [confirm, setConfirm] = useState<{ id: number; side: 'old' | 'new' } | null>(null);
  const [busy, setBusy] = useState(false);

  // Reload the list each time the screen is opened, so changes saved in other sections show up.
  useEffect(() => {
    if (!active) return;
    let live = true;
    fetch(`/api/settings-history?workspace=${workspace}`)
      .then(async r => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || 'Could not load the history'); return b; })
      .then(b => { if (live) { setRows(b.rows); setError(''); } })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [active, workspace]);

  async function open(id: number) {
    setConfirm(null);
    if (openId === id) { setOpenId(null); return; }
    setOpenId(id);
    if (details[id]) return;
    try {
      const r = await fetch(`/api/settings-history?id=${id}`);
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'Could not load this change');
      setDetails(d => ({ ...d, [id]: { oldValue: b.entry.oldValue, newValue: b.entry.newValue } }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load this change'); }
  }

  async function restore(id: number, side: 'old' | 'new') {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/settings-history', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, side }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setError(b.error || 'Could not restore'); return; }
      window.location.reload();   // every editor on the page re-reads the restored value
    } catch { setError('Could not restore'); } finally { setBusy(false); }
  }

  const side = (r: Row, which: 'old' | 'new', value: Value) => {
    const text = show(value);
    const isConfirming = confirm?.id === r.id && confirm.side === which;
    return (
      <div className="min-w-0">
        <p className="mb-1.5 text-xs font-medium text-[var(--qa-text-2)]">{which === 'old' ? 'Before' : 'After'}</p>
        {text === null
          ? <p className="rounded-lg border border-dashed border-[var(--qa-border)] px-3 py-2 text-xs italic text-[var(--qa-text-3)]">Built-in default</p>
          : <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--qa-border)] bg-[var(--qa-gray-50)] p-3 font-mono text-xs text-[var(--qa-text)]">{text}</pre>}
        <div className="mt-2 flex items-center gap-2">
          {isConfirming ? (
            <>
              <span className={MUTED}>Replace the current setting with this?</span>
              <button onClick={() => restore(r.id, which)} disabled={busy} className="ui-btn ui-btn-primary ui-btn-sm">{busy ? 'Restoring…' : 'Yes, restore'}</button>
              <button onClick={() => setConfirm(null)} disabled={busy} className="ui-btn ui-btn-sm">Cancel</button>
            </>
          ) : (
            <button onClick={() => setConfirm({ id: r.id, side: which })} className={LINK}>
              {text === null ? 'Restore the built-in default' : 'Restore this text'}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <Section title="Change History">
      <Group title="Prompts, scoring rubric and thresholds" sub="Every save is recorded with who made it and the text before and after. Open a change to compare, and restore either version. A restore is recorded too. History starts from the first change made after this was added.">
        {error && <div className="pt-4"><ErrorText>{error}</ErrorText></div>}
        {rows === null && !error && <div className="py-6"><Skeleton label="Loading history" /></div>}
        {rows?.length === 0 && <p className="py-10 text-center text-sm text-[var(--qa-text-3)]">No changes recorded yet.</p>}
        {rows?.map(r => {
          const isOpen = openId === r.id; const d = details[r.id];
          return (
            <div key={r.id} className="border-b border-[var(--qa-border-sub)]">
              <button type="button" onClick={() => open(r.id)} aria-expanded={isOpen} className="flex w-full items-center gap-4 rounded-lg px-2 py-3 text-left hover:bg-[var(--qa-gray-50)]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[var(--qa-text)]">{r.label}</span>
                  <span className={`${MUTED} block truncate`}>{what(r)} by {r.changedBy} · {when(r.changedAt)}</span>
                </span>
                <span className={`${MUTED} hidden shrink-0 md:block`}>{size(r)}</span>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`shrink-0 text-[var(--qa-text-3)] transition-transform ${isOpen ? 'rotate-180' : ''}`}><path d="M4 6l4 4 4-4" /></svg>
              </button>
              {isOpen && (
                <div className="px-2 pb-4 pt-1">
                  {d ? <div className="grid gap-4 md:grid-cols-2">{side(r, 'old', d.oldValue)}{side(r, 'new', d.newValue)}</div> : <Skeleton label="Loading history" />}
                </div>
              )}
            </div>
          );
        })}
      </Group>
    </Section>
  );
}
