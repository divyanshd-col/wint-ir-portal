'use client';

import { useCallback, useEffect, useState } from 'react';
import { ErrorText, Field, Group, INPUT, RowMenu, Section } from './kit';

const driveIdOf = (url: string) => url.match(/\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? url;

/** Settings → Knowledge Base: the Google Docs the assistant reads. */
export default function KnowledgeBaseSection({ initialUrls, initialNames, active, onSaved }: { initialUrls: string[]; initialNames: Record<string, string>; active: boolean; onSaved: (msg: string) => void }) {
  const [docs, setDocs] = useState(initialUrls);
  const [names, setNames] = useState(initialNames);
  const [driveNames, setDriveNames] = useState<Record<string, string>>({});
  const [newUrl, setNewUrl] = useState('');
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ url: string; name: string } | null>(null);
  const [busy, setBusy] = useState<'add' | 'refresh' | null>(null);
  const [error, setError] = useState('');

  const loadDriveNames = useCallback(async () => {
    try {
      const res = await fetch('/api/files');
      if (!res.ok) return;
      const { files = [] } = await res.json();
      setDriveNames(Object.fromEntries(files.map((f: { id: string; name: string }) => [driveIdOf(f.id), f.name])));
    } catch (err) { console.error('[settings] Failed to load doc names from drive:', err); }
  }, []);
  useEffect(() => { if (active) queueMicrotask(() => { void loadDriveNames(); }); }, [active, loadDriveNames]);

  /** Add, rename and remove answer with the new list. */
  const change = async (method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, string>, message: string) => {
    setError('');
    try {
      const res = await fetch('/api/documents', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Could not save'); return false; }
      if (data.knowledgeBaseUrls) setDocs(data.knowledgeBaseUrls);
      setNames(data.knowledgeBaseDocNames || {});
      onSaved(message);
      if (method !== 'PATCH') void loadDriveNames();
      return true;
    } catch { setError('Network error. Try again.'); return false; }
  };

  const add = async () => {
    setBusy('add');
    if (await change('POST', { url: newUrl.trim(), name: newName.trim() }, 'Document added')) { setNewUrl(''); setNewName(''); }
    setBusy(null);
  };

  const refresh = async () => {
    setBusy('refresh'); setError('');
    try {
      const res = await fetch('/api/kb-refresh', { method: 'POST' });
      if (!res.ok) { setError(`Refresh failed: ${(await res.json().catch(() => ({}))).error || res.statusText}`); return; }
      onSaved('Knowledge base refreshed');
      void loadDriveNames();
    } catch { setError('Refresh failed: network error'); } finally { setBusy(null); }
  };

  const nameOf = (url: string) => {
    const id = driveIdOf(url);
    return names[id] || driveNames[id] || `${id.slice(0, id === url ? 40 : 20)}…`;
  };

  return (
    <Section title="Knowledge Base">
      <ErrorText>{error}</ErrorText>
      <Group title={`Documents (${docs.length})`} action={<button type="button" onClick={refresh} disabled={busy === 'refresh'} className="ui-btn ui-btn-sm">{busy === 'refresh' ? 'Refreshing…' : 'Refresh cache'}</button>}>
        {docs.length === 0 && <p className="py-10 text-center text-sm text-[var(--qa-text-3)]">No documents yet. Add a Google Doc below.</p>}
        {docs.map(url => (
          <div key={url} className="flex items-center gap-3 border-b border-[var(--qa-border-sub)] py-2.5">
            {editing?.url === url ? (
              <form className="flex flex-1 flex-wrap items-center gap-2" onSubmit={async e => { e.preventDefault(); if (await change('PATCH', { url, name: editing.name.trim() }, 'Document name saved')) setEditing(null); }}>
                <input
                  type="text" autoFocus aria-label="Document name" value={editing.name} onChange={e => setEditing({ url, name: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setEditing(null); } }} className={`${INPUT} min-w-0 flex-1 basis-48`}
                />
                <button type="submit" className="ui-btn ui-btn-primary">Save</button>
                <button type="button" onClick={() => setEditing(null)} className="ui-btn">Cancel</button>
              </form>
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  <a href={url} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-[var(--qa-text)] hover:underline">{nameOf(url)}</a>
                  <p className="truncate text-xs text-[var(--qa-text-3)]">{url}</p>
                </div>
                <RowMenu label={`Actions for ${nameOf(url)}`} items={[
                  { label: 'Rename', onClick: () => setEditing({ url, name: names[driveIdOf(url)] || '' }) },
                  { label: 'Remove', danger: true, onClick: () => { void change('DELETE', { url }, 'Document removed'); } },
                ]} />
              </>
            )}
          </div>
        ))}
      </Group>

      <Group title="Add a Google Doc">
        <form className="space-y-4 pt-4" onSubmit={e => { e.preventDefault(); void add(); }}>
          <Field label="Link">
            <input type="url" required value={newUrl} onChange={e => setNewUrl(e.target.value)} placeholder="https://docs.google.com/document/d/..." className={`${INPUT} w-full`} />
          </Field>
          <Field label="Name (optional)">
            <input type="text" value={newName} onChange={e => setNewName(e.target.value)} placeholder="KYC Process Guide" className={`${INPUT} w-full`} />
          </Field>
          <button type="submit" disabled={busy === 'add' || !newUrl.trim()} className="ui-btn ui-btn-primary">{busy === 'add' ? 'Adding…' : 'Add document'}</button>
        </form>
      </Group>
    </Section>
  );
}
