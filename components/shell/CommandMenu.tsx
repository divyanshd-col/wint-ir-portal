'use client';

import { useEffect, useRef, useState } from 'react';

type Row = { label: string; icon: string; el: HTMLElement };

/** ⌘K: jump to any sidebar row by typing. It lists the rows the sidebar drew and clicks the chosen one, so it can never
 *  offer a page this person's role does not already show, and new rows need nothing here. */
export default function CommandMenu({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    setRows([...document.querySelectorAll<HTMLElement>('.tl-nav-scroll .quality-shell-sidebar-link')].map(el => ({
      label: el.querySelector('.quality-shell-sidebar-label')?.textContent ?? '', icon: el.querySelector('svg')?.outerHTML ?? '', el,
    })));
    return () => dialog?.close();
  }, []);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter(r => words.every(w => r.label.toLowerCase().includes(w)));
  const pick = (row?: Row) => { if (!row) return; onClose(); row.el.click(); };

  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && shown.length) { e.preventDefault(); setAt((at + step + shown.length) % shown.length); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[at]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };

  return (
    <dialog ref={ref} className="cmdk" aria-label="Go to page" onKeyDown={onKey} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} onCancel={e => { e.preventDefault(); onClose(); }}>
      <input
        autoFocus value={query} onChange={e => { setQuery(e.target.value); setAt(0); }} placeholder="Go to…"
        role="combobox" aria-label="Search pages and tools" aria-expanded aria-controls="cmdk-list" aria-activedescendant={shown[at] ? `cmdk-${at}` : undefined}
      />
      {shown.length === 0 ? <p className="cmdk-empty">Nothing matches “{query}”.</p> : (
        <ul id="cmdk-list" className="cmdk-list" role="listbox" aria-label="Pages and tools">
          {shown.map((r, i) => (
            <li key={r.label} id={`cmdk-${i}`} role="option" aria-selected={i === at} className="cmdk-item" ref={el => { if (i === at) el?.scrollIntoView({ block: 'nearest' }); }} onMouseMove={() => setAt(i)} onClick={() => pick(r)}>
              {/* our own sidebar icon, copied as drawn */}
              <span aria-hidden dangerouslySetInnerHTML={{ __html: r.icon }} />
              {r.label}
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
