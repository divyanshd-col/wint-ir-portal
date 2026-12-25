'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { createSearch, type Hit, type SearchRole } from '@/lib/quality-search';

type Page = { label: string; icon: string; el: HTMLElement };
type Item = { key: string; group: string; label: string; note?: string; icon?: string; go: () => void };

const KIND = { chats: 'Chat', calls: 'Call', emails: 'Email' } as const;
const day = (iso: string) => {
  const d = new Date(iso);
  return iso && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
};

/** ⌘K: search anything. Pages are the rows the sidebar drew (it clicks the chosen one, so it can never offer a page this
 *  person's role does not already show). With a `role`, it also finds chats, calls, e-mails and disputes: lib/quality-search.ts. */
export default function CommandMenu({ role, onClose }: { role?: SearchRole; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const user = useSession().data?.user;
  const agentName = user?.name || user?.email?.split('@')[0] || '';
  const [pages, setPages] = useState<Page[]>([]);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(''); // by key, so results that arrive later never move the choice
  const [found, setFound] = useState<{ q: string; hits: Hit[]; done: boolean; failed: boolean }>({ q: '', hits: [], done: false, failed: false });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    setPages([...document.querySelectorAll<HTMLElement>('.tl-nav-scroll .quality-shell-sidebar-link')].map(el => ({
      label: el.querySelector('.quality-shell-sidebar-label')?.textContent ?? '', icon: el.querySelector('svg')?.outerHTML ?? '', el,
    })));
    return () => dialog?.close();
  }, []);

  const search = useMemo(() => (role ? createSearch(role, agentName) : null), [role, agentName]);
  const q = query.trim();
  const wanted = search && q.length >= 3 ? q : '';
  useEffect(() => {
    if (!search || !wanted) return;
    const abort = new AbortController();
    const t = setTimeout(async () => {
      setFound({ q: wanted, hits: [], done: false, failed: false });
      const failed = await search(wanted, abort.signal, hits => { if (!abort.signal.aborted) setFound(f => ({ ...f, hits: [...f.hits, ...hits] })); });
      if (!abort.signal.aborted) setFound(f => ({ ...f, done: true, failed }));
    }, 300);
    return () => { clearTimeout(t); abort.abort(); };
  }, [search, wanted]);

  const searching = Boolean(wanted) && (found.q !== wanted || !found.done);
  const hits = wanted && found.q === wanted ? found.hits : [];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown: Item[] = [
    ...pages.filter(p => words.every(w => p.label.toLowerCase().includes(w))).map(p => ({ key: p.label, group: 'Pages', label: p.label, icon: p.icon, go: () => p.el.click() })),
    ...[...hits.filter(h => h.section === 'quality'), ...hits.filter(h => h.section === 'disputes')].map(h => ({
      key: `${h.section}-${h.channel}-${h.tab}-${h.row}`, group: h.section === 'quality' ? 'Quality' : 'Disputes', label: h.title,
      note: [KIND[h.channel], role !== 'agent' && h.agent, day(h.date)].filter(Boolean).join(' · '), go: () => router.push(h.href),
    })),
  ];
  const at = Math.max(0, shown.findIndex(i => i.key === chosen));
  const pick = (item?: Item) => { if (!item) return; onClose(); item.go(); };

  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && shown.length) { e.preventDefault(); setChosen(shown[(at + step + shown.length) % shown.length].key); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };

  const status = searching ? 'Searching chats, calls and emails…'
    : wanted && found.failed ? 'Some lists could not be searched. Try again.'
    : shown.length === 0 ? (role && q.length < 3 ? 'Type at least 3 characters to search chats, calls and emails.' : `Nothing matches “${q}”.`) : '';

  return (
    <dialog ref={ref} className="cmdk" aria-label="Search" onKeyDown={onKey} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} onCancel={e => { e.preventDefault(); onClose(); }}>
      <input
        autoFocus value={query} onChange={e => { setQuery(e.target.value); setChosen(''); }} placeholder={role ? 'Search pages, or a chat, call or email by ID, phone or email address…' : 'Go to…'}
        role="combobox" aria-label="Search" aria-expanded aria-controls="cmdk-list" aria-activedescendant={shown[at] ? `cmdk-${at}` : undefined}
      />
      <div className="cmdk-body">
        {shown.length > 0 && (
          <ul id="cmdk-list" className="cmdk-list" role="listbox" aria-label="Results">
            {shown.map((r, i) => [
              role && r.group !== shown[i - 1]?.group && <li key={r.group} role="presentation" className="cmdk-group">{r.group}</li>,
              <li key={r.key} id={`cmdk-${i}`} role="option" aria-selected={i === at} className="cmdk-item" ref={el => { if (i === at) el?.scrollIntoView({ block: 'nearest' }); }} onMouseMove={() => setChosen(r.key)} onClick={() => pick(r)}>
                {/* our own sidebar icon, copied as drawn */}
                {r.icon && <span aria-hidden dangerouslySetInnerHTML={{ __html: r.icon }} />}
                <b>{r.label}</b>
                {r.note && <small>{r.note}</small>}
              </li>,
            ])}
          </ul>
        )}
        <p className="cmdk-empty" role="status" hidden={!status}>{status}</p>
      </div>
    </dialog>
  );
}
