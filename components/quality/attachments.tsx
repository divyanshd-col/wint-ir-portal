'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../shell/Modal';

// Robylon renders files inline as "[Attachment: <file name> - <https url>]" and pictures as "[Image: <https url>]".
// A name never holds a URL, or it would run on into the next marker.
const ATTACH_RE = /\[(Attachment|Image):\s*(?:((?:(?!https?:\/\/).)+?)\s+-\s+)?(https?:\/\/[^\s\]]+)\s*\]/g;
const HAS_MARKER = /\[(?:Attachment|Image):/;

const PICTURE = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" />
  </svg>
);

const CLIP = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M21.4 11.1l-9.2 9.2a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5" />
  </svg>
);

/** A clickable attachment: paperclip, file name, opens in a new tab. */
export function AttachmentChip({ name, url, kind = 'Attachment' }: { name: string; url: string; kind?: 'Attachment' | 'Image' }) {
  return (
    <a className="attachment-chip" href={url} target="_blank" rel="noopener noreferrer" title={`Open ${name}`} onClick={e => e.stopPropagation()}>
      {kind === 'Image' ? PICTURE : CLIP}
      <span className="attachment-name">{name}</span>
      <span aria-hidden="true" className="attachment-arrow">↗</span>
    </a>
  );
}

const PICTURE_URL = /\.(?:jpe?g|png|gif|webp|avif|bmp)(?:[?#]|$)/i;

/** A picture shown in the message; pressing it opens it large on the same page. One that will not load stays a link.
 *  Its host must be in img-src (next.config.ts). */
function AttachmentImage({ name, url }: { name: string; url: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <AttachmentChip kind="Image" name={name} url={url} />;
  return (
    // Portalled events still bubble through React: a press in the dialog must not reach the row behind it.
    <span onClick={e => e.stopPropagation()}>
      <button type="button" className="attachment-image" onClick={() => setOpen(true)} aria-label={`Open ${name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- customer files: not to be copied through our image cache */}
        <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </button>
      {open && createPortal(
        <Modal wide title={name} sub={<a href={url} target="_blank" rel="noopener noreferrer" className="hover:underline">Open in new tab ↗</a>} onClose={() => setOpen(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={name} referrerPolicy="no-referrer" className="mx-auto max-w-full rounded-lg object-contain" style={{ maxHeight: 'calc(var(--vh100) * 0.75)' }} />
        </Modal>, document.body)}
    </span>
  );
}

/** Splits text around attachment markers; `renderRest` renders the plain stretches (e.g. to linkify URLs). */
export function renderWithAttachments(text: string, renderRest: (s: string) => React.ReactNode = s => s): React.ReactNode {
  if (!text || !HAS_MARKER.test(text)) return renderRest(text);
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(ATTACH_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(<React.Fragment key={`t${at}`}>{renderRest(text.slice(last, at))}</React.Fragment>);
    const name = (m[2] || m[1]).trim();
    out.push(PICTURE_URL.test(m[3]) ? <AttachmentImage key={`a${at}`} name={name} url={m[3]} /> : <AttachmentChip key={`a${at}`} kind={m[1] as 'Attachment' | 'Image'} name={name} url={m[3]} />);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(<React.Fragment key="tend">{renderRest(text.slice(last))}</React.Fragment>);
  return out;
}

/** The files a message does not already link to in its text, so none is listed twice. */
export function attachmentsNotInText<A extends { filename: string; url?: string }>(files: A[] | null | undefined, text: string | null | undefined): A[] {
  const body = (text ?? '').replace(/&amp;/g, '&');
  return (files ?? []).filter(f => !(f.url && body.includes(f.url)) && !body.includes(`[Attachment: ${f.filename} - `));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// An HTML converter may already have wrapped the URL in an anchor.
const ATTACH_HTML_RE = /\[(Attachment|Image):\s*(?:((?:(?!https?:\/\/).)+?)\s+-\s+)?(?:<a\b[^>]*>)?(https?:\/\/[^\s\]<"]+)(?:<\/a>)?\s*\]/g;
const CLIP_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.1l-9.2 9.2a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5"/></svg>';

const PICTURE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';

/** Same markers inside an HTML e-mail body: swap them for an anchor before the HTML is sanitised (href first: the sanitiser rewrites from there). */
export function attachmentsToHtml(html: string): string {
  if (!HAS_MARKER.test(html)) return html;
  return html.replace(ATTACH_HTML_RE, (_m, kind: string, name: string | undefined, url: string) =>
    `<a href="${esc(url)}" class="attachment-chip" target="_blank" rel="noopener noreferrer">${kind === 'Image' ? PICTURE_SVG : CLIP_SVG}<span class="attachment-name">${esc((name || kind).replace(/<[^>]*>/g, ''))}</span><span class="attachment-arrow">↗</span></a>`);
}
