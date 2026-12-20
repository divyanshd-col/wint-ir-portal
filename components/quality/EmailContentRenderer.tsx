'use client';

import React, { useState, useEffect } from 'react';
import { maskText, renderMasked } from './mask';
import { renderWithAttachments, attachmentsToHtml } from './attachments';
import { trimEmailBody, stripLogoUrls, legalSegments } from '@/lib/email/ui';

/**
 * Strips HTML tags and decodes common HTML entities for plain-text previews and snippets.
 */
export function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*[\/]?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<\/div>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks if a string looks like HTML content.
 */
export function isHtml(str?: string | null): boolean {
  if (!str) return false;
  // Real markup only: a plain-text address like "Name <name@gmail.com>" must not count as a tag.
  return /<\/?(?:html|head|body|style|p|div|br|span|a|b|i|u|em|strong|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|blockquote|img|hr|pre|font|center)\b[^>]*>/i.test(str);
}

/**
 * Splits a plain-text e-mail into the new message and the quoted history below an "On <date>, <name> wrote:" header
 * (also works on text whose line breaks were already collapsed).
 */
export function splitQuotedReply(text: string): { main: string; quoted: string } {
  const m = /(?:^|\n|(?<=[.!?]\s))\s*On\s+(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+)?(?:\d{1,2}|[A-Z][a-z]{2,8})\b[^\n]{0,200}?\bwrote:/.exec(text)
    ?? /(?:^|\n)\s*-{2,}\s*Original Message\s*-{2,}/i.exec(text);
  if (!m || m.index === undefined) return { main: text, quoted: '' };
  return { main: text.slice(0, m.index).trimEnd(), quoted: text.slice(m.index).trim() };
}

/** Quoted history arrives with its ">" markers flattened onto one line; give every quoted line its own row again. */
export function formatQuoted(q: string): string {
  return stripLogoUrls(q)
    .replace(/<([^<>\s@]+@[^<>\s]+)>/g, '\u27E8$1\u27E9') // keep "<name@mail.com>" intact
    .replace(/<https?:\/\/[^>\s]+>/gi, '') // strip raw <https://...> logo/link URLs
    .replace(/\s*(?:>\s*)+/g, '\n')
    .replace(/(\d+\.)\s*\n\s*/g, '$1 ') // keep "1. KYC Form" on one line
    .replace(/The information in this email is provided for informational purposes only[\s\S]*?investment decision\./gi, '')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\u27E8([^\u27E9]+)\u27E9/g, '<$1>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts a concise 1-2 sentence query summary from a raw customer email message
 * by stripping salutations, quotation headers, and boilerplate.
 */
export function extractConciseQuery(raw?: string | null, fallbackSubject?: string): string {
  if (!raw) return fallbackSubject || 'Customer inquiry';
  let text = stripHtml(raw);

  // 1. Remove device signatures / footers
  text = text.replace(/sent from my (iphone|ipad|android|galaxy|mobile)[\s.,-]*/gi, '');

  // 2. Remove forwarded headers blocks (e.g. 'Begin forwarded message:', 'From: ...', etc.)
  text = text.replace(/begin forwarded message:[\s\S]*?(?=(dear|hi|hello|\b[a-z0-9]))/gi, '');
  text = text.replace(/-+\s*forwarded message\s*-+[\s\S]*?(?=(dear|hi|hello|\b[a-z0-9]))/gi, '');
  text = text.replace(/^[> ]*(from|to|date|subject|cc):[^\n\r]+/gim, '');
  text = splitQuotedReply(text).main;

  // 3. Remove leading greetings / salutations
  text = text.replace(/^\s*(dear\s+[a-z0-9\s]{1,30}|hi\s*[a-z0-9\s]{0,20}|hello\s*[a-z0-9\s]{0,20}|hey\s*[a-z0-9\s]{0,20}|good\s+(morning|afternoon|evening)\s*[a-z0-9\s]{0,20})[,.!:-]*/i, '');

  // Normalize whitespace and trim leftover leading punctuation
  const cleaned = text.replace(/\s+/g, ' ').replace(/^[.,:;!?\s-]+/, '').trim();

  if (!cleaned) return fallbackSubject || 'Customer inquiry';
  // Take first 2 sentences or first 200 chars
  const sentences = cleaned.split(/(?<=[.?!])\s+/);
  const snippet = sentences.slice(0, 2).join(' ');
  return snippet.length > 200 ? snippet.slice(0, 197) + '…' : snippet;
}

/**
 * Client-safe sanitizer for email HTML content.
 */
export function sanitizeEmailHtml(html?: string | null): string {
  if (!html) return '';
  let clean = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi, '')
    .replace(/on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*["']javascript:[^"']*["']/gi, 'href="#"');

  // Remote images load only when scrolled to, and the host learns nothing about the page showing them.
  clean = clean.replace(/<img\b/gi, '<img loading="lazy" decoding="async" referrerpolicy="no-referrer"');
  // Mark the block that opens the legal disclaimer, so it reads the same as in a plain-text e-mail.
  clean = clean.replace(/<(p|div|td)\b([^>]*)>(?=(?:\s|&nbsp;|<(?!\/?(?:p|div|td)\b)[^>]*>)*The information in this email)/gi, '<$1 data-legal$2>');

  clean = clean.replace(/<a\s+(?:[^>]*?\s+)?href="([^"]*)"/gi, (match, href) => {
    return `<a href="${href}" target="_blank" rel="noopener noreferrer"`;
  });

  return clean;
}

interface EmailMessageViewProps {
  content?: string | null;
  fallback?: string;
  style?: React.CSSProperties;
  className?: string;
}

/**
 * Safely renders email content:
 * - If HTML is detected, renders clean formatted HTML with .email-html-body styling.
 * - If plain text, renders with whiteSpace: pre-wrap.
 */
export default function EmailMessageView({
  content,
  fallback = 'No content available.',
  style,
  className = '',
}: EmailMessageViewProps) {
  const text = trimEmailBody(content);
  const parts = React.useMemo(() => (isHtml(text) ? { main: text, quoted: '' } : splitQuotedReply(text)), [text]);
  const [showQuoted, setShowQuoted] = useState(false);

  if (!text) {
    return (
      <div style={{ color: 'var(--qa-text-3, #A1A1AA)', fontStyle: 'italic', fontSize: 13, ...style }}>
        {fallback}
      </div>
    );
  }

  if (isHtml(text)) {
    const sanitized = sanitizeEmailHtml(attachmentsToHtml(text));
    return (
      <div
        className={`email-html-body ${className}`}
        style={style}
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    );
  }

  return (
    <div
      className={className}
      style={{
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        ...style,
      }}
    >
      {legalSegments(stripLogoUrls(parts.main)).map((s, i) => s.legal
        ? <span key={i} className="email-legal">{s.text.replace(/\*/g, '')}</span>
        : <React.Fragment key={i}>{renderWithAttachments(s.text)}</React.Fragment>)}
      {parts.quoted && (
        <>
          <div>
            <button type="button" className="email-quote-toggle" aria-expanded={showQuoted} title={showQuoted ? 'Hide quoted text' : 'Show quoted text'} onClick={() => setShowQuoted(v => !v)}>
              •••
            </button>
          </div>
          {showQuoted && <div className="email-quoted">{renderWithAttachments(formatQuoted(parts.quoted))}</div>}
        </>
      )}
    </div>
  );
}

// ─── Customer Query / Context Summary Block ───────────────────────────────────

export interface CustomerCoreQueryCardProps {
  threadSummary?: any;
  customerMessage?: string | null;
  subjectLine?: string | null;
  customerEmail?: string | null;
  parameterScores?: any;
  showHeader?: boolean;
  style?: React.CSSProperties;
}

/**
 * Dedicated, prominent card for the customer's core query / intent.
 * Clearly separated from the raw email thread with generous spacing and high readability.
 */
export function CustomerCoreQueryCard({
  threadSummary,
  customerMessage,
  subjectLine,
  customerEmail,
  parameterScores,
  showHeader = true,
  style,
}: CustomerCoreQueryCardProps) {
  // Parse structured thread summary if present
  let summaryObj: any = null;
  if (typeof threadSummary === 'string') {
    try {
      summaryObj = JSON.parse(threadSummary);
    } catch {
      summaryObj = { core_query: threadSummary };
    }
  } else if (typeof threadSummary === 'object' && threadSummary !== null) {
    summaryObj = { ...threadSummary };
  }

  // Check synthesized core_query from thread_summary or parameterScores
  const synthesizedCore = summaryObj?.core_query || parameterScores?.core_query;
  const isAiSynthesized = Boolean(synthesizedCore && String(synthesizedCore).trim());
  const coreQueryText = (
    synthesizedCore ||
    extractConciseQuery(customerMessage, subjectLine || 'Customer inquiry')
  )?.trim();

  const actionsTaken = summaryObj?.actions_taken?.trim();
  const pendingAction = summaryObj?.pending_action?.trim();
  const commitmentsSet = summaryObj?.commitments_set?.trim();
  const hasThreadContext = Boolean(actionsTaken || pendingAction || commitmentsSet);

  const displaySubject = subjectLine && subjectLine !== 'Email Support Request' ? subjectLine : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      {showHeader && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: 'var(--qa-text-3, #71717A)',
            }}>
              Customer Core Query
            </span>
            <span style={{
              fontSize: 10,
              fontWeight: 600,
              padding: '1px 7px',
              borderRadius: 4,
              background: 'var(--qa-fill-light)',
              color: 'var(--qa-text-2)',
              border: '1px solid var(--qa-border)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
            }}>
              {isAiSynthesized ? 'AI Synthesized' : 'Customer Intent'}
            </span>
          </div>

          {displaySubject && (
            <span
              title={displaySubject}
              style={{
                fontSize: 11,
                color: 'var(--qa-text-2, #6B6B6B)',
                maxWidth: 320,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontStyle: 'italic',
              }}
            >
              Subject: {displaySubject}
            </span>
          )}
        </div>
      )}

      {/* Prominent Core Query Card */}
      <div style={{
        background: 'var(--qa-card, #FFFFFF)',
        border: '1px solid var(--qa-border, #E4E4E7)',
        borderLeft: '3px solid var(--line-strong)',
        borderRadius: 8,
        padding: '14px 18px',
        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      }}>
        <div style={{
          fontSize: 13.5,
          lineHeight: 1.6,
          color: 'var(--qa-text, #111111)',
          fontWeight: 500,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}>
          {coreQueryText || (
            <span style={{ fontStyle: 'italic', color: 'var(--qa-text-3, #A1A1AA)' }}>
              No customer query recorded.
            </span>
          )}
        </div>

        {hasThreadContext && (
          <div style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px solid var(--qa-border-sub, #F0F0F2)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}>
            {actionsTaken && (
              <div style={{ display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: 'var(--qa-text-2, #6B6B6B)', minWidth: 125, flexShrink: 0 }}>
                  Actions Taken:
                </span>
                <span style={{ color: 'var(--qa-text-2, #6B6B6B)' }}>{actionsTaken}</span>
              </div>
            )}
            {pendingAction && (
              <div style={{ display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: 'var(--qa-text-2, #6B6B6B)', minWidth: 125, flexShrink: 0 }}>
                  Pending Action:
                </span>
                <span style={{ color: 'var(--qa-text-2, #6B6B6B)' }}>{pendingAction}</span>
              </div>
            )}
            {commitmentsSet && (
              <div style={{ display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: 'var(--qa-text-2, #6B6B6B)', minWidth: 125, flexShrink: 0 }}>
                  Commitments Set:
                </span>
                <span style={{ color: 'var(--qa-text-2, #6B6B6B)' }}>{commitmentsSet}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export interface CustomerEmailThreadCardProps {
  customerMessage?: string | null;
  subjectLine?: string | null;
  customerEmail?: string | null;
  defaultExpanded?: boolean;
  style?: React.CSSProperties;
}

/**
 * Dedicated card for the inbound customer email / thread.
 * Separated cleanly from the core query so reviewers can view the raw email thread
 * with scrollable or collapsible view without cluttering the synthesized intent.
 */
export function CustomerEmailThreadCard({
  customerMessage,
  subjectLine,
  customerEmail,
  defaultExpanded = true,
  style,
}: CustomerEmailThreadCardProps) {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);

  if (!customerMessage) {
    return (
      <div style={{
        background: 'var(--qa-card, #FFFFFF)',
        border: '1px solid var(--qa-border, #E4E4E7)',
        borderRadius: 8,
        padding: '12px 16px',
        color: 'var(--qa-text-3, #71717A)',
        fontSize: 12,
        fontStyle: 'italic',
        ...style,
      }}>
        No inbound email message recorded.
      </div>
    );
  }

  return (
    <div style={{
      background: 'var(--qa-card, #FFFFFF)',
      border: '1px solid var(--qa-border, #E4E4E7)',
      borderRadius: 8,
      overflow: 'hidden',
      boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
      ...style,
    }}>
      {/* Thread subheader / controls */}
      <div style={{
        padding: '8px 14px',
        background: 'var(--qa-gray-50, #FAFAFB)',
        borderBottom: isExpanded ? '1px solid var(--qa-border-sub, #F0F0F2)' : 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: 11,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, color: 'var(--qa-text-2, #6B6B6B)' }}>
            Inbound Message Body
          </span>
          {subjectLine && subjectLine !== 'Email Support Request' && (
            <span
              title={subjectLine}
              style={{
                color: 'var(--qa-text-3, #A1A1AA)',
                maxWidth: 260,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              • {subjectLine}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsExpanded(v => !v)}
          style={{
            background: 'transparent',
            border: 'none',
            padding: 0,
            fontSize: 11,
            fontWeight: 500,
            color: 'var(--qa-text-2)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          {isExpanded ? 'Collapse' : 'Expand'}
        </button>
      </div>

      {/* Email Body */}
      {isExpanded ? (
        <div style={{
          padding: '12px 16px',
          fontSize: 13,
          lineHeight: 1.6,
          color: 'var(--qa-text, #111111)',
        }}>
          <EmailMessageView
            content={customerMessage}
            fallback="No message body available."
          />
        </div>
      ) : (
        <div
          onClick={() => setIsExpanded(true)}
          style={{
            padding: '8px 14px',
            fontSize: 12,
            color: 'var(--qa-text-3, #71717A)',
            cursor: 'pointer',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title="Click to expand"
        >
          {splitQuotedReply(stripHtml(customerMessage)).main.slice(0, 140)}…
        </div>
      )}
    </div>
  );
}

export interface CustomerSummaryBlockProps {
  threadSummary?: any;
  customerMessage?: string | null;
  subjectLine?: string | null;
  customerEmail?: string | null;
  parameterScores?: any;
  style?: React.CSSProperties;
}

/**
 * Renders the customer context cleanly separated:
 * 1. Dedicated CustomerCoreQueryCard for the synthesized core query
 * 2. Dedicated CustomerEmailThreadCard for the inbound message / thread with proper spacing
 */
export function CustomerSummaryBlock({
  threadSummary,
  customerMessage,
  subjectLine,
  customerEmail,
  parameterScores,
  style,
}: CustomerSummaryBlockProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, ...style }}>
      <CustomerCoreQueryCard
        threadSummary={threadSummary}
        customerMessage={customerMessage}
        subjectLine={subjectLine}
        customerEmail={customerEmail}
        parameterScores={parameterScores}
      />
      {customerMessage && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{
            fontSize: 11,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: 'var(--qa-text-3, #71717A)',
          }}>
            Customer Inbound Email
          </div>
          <CustomerEmailThreadCard
            customerMessage={customerMessage}
            subjectLine={subjectLine}
            customerEmail={customerEmail}
          />
        </div>
      )}
    </div>
  );
}

// ─── Internal Notes Component ────────────────────────────────────────────────

export interface InternalNote {
  sender?: string;
  content: string;
  created_at?: string;
}

export function formatNoteDate(ts?: string | number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return String(ts);
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * Safely renders the internal note content, keeping URLs clickable
 * and preserving HTML formatting if sent as HTML by Robylon.
 */
export function renderNoteContent(raw?: string | null) {
  if (!raw) return 'No note content recorded.';

  if (isHtml(raw)) {
    const sanitized = sanitizeEmailHtml(raw);
    return (
      <div
        className="email-internal-note-content"
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    );
  }

  const urlRegex = /(https?:\/\/[^\s\]\)\>]+)/gi;
  const parts = raw.split(urlRegex);
  if (parts.length === 1) {
    return <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{renderMasked(raw)}</span>;
  }

  return (
    <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      {parts.map((part, i) => {
        if (urlRegex.test(part)) {
          return (
            <a
              key={i}
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--qa-text)', textDecoration: 'underline', fontWeight: 600, wordBreak: 'break-all' }}
            >
              {part}
            </a>
          );
        }
        return renderMasked(part);
      })}
    </span>
  );
}

export interface InternalNotesBlockProps {
  notes?: InternalNote[] | null;
  style?: React.CSSProperties;
}

/** Internal notes as collapsed, neutral rows with secrets masked: the same `eval-note` pattern as chat transcripts. */
export function InternalNotesBlock({ notes, style }: InternalNotesBlockProps) {
  if (!notes || notes.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      {notes.map((note, idx) => {
        const when = note.created_at ? ' · ' + formatNoteDate(note.created_at) : '';
        const senderName = (note.sender || 'Agent').trim();
        const preview = maskText(stripHtml(note.content || '')).replace(/\s+/g, ' ').slice(0, 140);
        return (
          <details key={idx} className="eval-note" style={{ marginTop: 0 }}>
            <summary>
              <span style={{ flexShrink: 0 }}>Internal note ({senderName}){when}</span>
              <span className="preview">{preview}</span>
            </summary>
            <div style={{ padding: '4px 12px 10px 28px', fontSize: 12, lineHeight: 1.5, color: 'var(--qa-text)', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
              {renderNoteContent(note.content)}
            </div>
          </details>
        );
      })}
    </div>
  );
}

// ─── Customer History Panel Component ─────────────────────────────────────────

import TicketLinkButton from './TicketLinkButton';
import { iqsTheme } from '@/lib/quality';
import Skeleton from '@/components/shell/Skeleton';

export interface HistoryEntry {
  id: string;
  chatId: string;
  channel: 'email' | 'chat';
  date: string;
  agentName: string;
  subject: string;
  disposition: string;
  subDisposition?: string;
  iqs: number | null;
  status: string;
  csat?: string;
  customerMessage?: string | null;
  agentReply?: string | null;
  messageId?: string | null;
  ticketId?: string | null;
  internalNotes?: InternalNote[];
}

export interface EmailHistoryPanelProps {
  customerEmail?: string | null;
  chatId?: string | null;
  ticketId?: string | null;
  currentMessageId?: string | null;
  onClose?: () => void;
}

export function EmailHistoryPanel({
  customerEmail,
  chatId,
  ticketId,
  currentMessageId,
  onClose,
}: EmailHistoryPanelProps) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [resolvedEmail, setResolvedEmail] = useState<string | null>(customerEmail || null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);

    const params = new URLSearchParams();
    if (customerEmail) params.set('customerEmail', customerEmail);
    if (chatId) params.set('chatId', chatId);
    if (ticketId) params.set('ticketId', ticketId);

    fetch(`/api/quality/history?${params.toString()}`)
      .then(res => res.json())
      .then(data => {
        if (!mounted) return;
        setHistory(data.history || []);
        if (data.customerEmail) setResolvedEmail(data.customerEmail);
      })
      .catch(() => {
        if (!mounted) return;
        setHistory([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [customerEmail, chatId, ticketId]);

  const displayEmail = resolvedEmail || customerEmail;
  const emailCount = history.filter(h => h.channel === 'email').length;
  const chatCount = history.filter(h => h.channel === 'chat').length;

  return (
    <div
      style={{
        background: 'var(--qa-card, #FFFFFF)',
        border: '1px solid var(--qa-border, #E4E4E7)',
        borderRadius: 8,
        overflow: 'hidden',
        marginBottom: 14,
        flexShrink: 0,
        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 14px',
          background: 'var(--qa-gray-50, #FAFAFB)',
          borderBottom: '1px solid var(--qa-border, #E4E4E7)',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-2, #6B6B6B)' }}>
            Customer History ({history.length} interaction{history.length === 1 ? '' : 's'})
          </span>
          {displayEmail && (
            <span style={{ fontSize: 11, color: 'var(--qa-text-3, #A1A1AA)', fontWeight: 500 }}>
              · {displayEmail}
            </span>
          )}
          {history.length > 0 && (
            <span style={{ fontSize: 11, color: 'var(--qa-text-3)' }}>
              · {[emailCount && `${emailCount} email${emailCount === 1 ? '' : 's'}`, chatCount && `${chatCount} chat${chatCount === 1 ? '' : 's'}`].filter(Boolean).join(', ')}
            </span>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close History Panel"
            style={{
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              fontSize: 14,
              color: 'var(--qa-text-3, #A1A1AA)',
              padding: '2px 6px',
              borderRadius: 4,
            }}
          >
            ✕
          </button>
        )}
      </div>

      {/* One scroll for the whole list: rows stack instead of running sideways, and opened messages grow in place. */}
      <div style={{ maxHeight: 420, overflowY: 'auto' }}>
        {loading ? (
          <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--qa-text-3)' }}>
            <Skeleton label="Loading previous customer interactions and threads" />
          </div>
        ) : history.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--qa-text-3)' }}>
            No prior conversation history found for this customer.
          </div>
        ) : history.map((h, i) => {
          const isExpanded = expandedId === h.id;
          const isCurrent = Boolean(
            (currentMessageId && h.messageId === currentMessageId) ||
            (!currentMessageId && ticketId && (h.ticketId === ticketId || h.id === ticketId))
          );
          const theme = h.iqs != null ? iqsTheme(h.iqs) : null;
          return (
            <div key={`${h.id}_${i}`} className={`email-hist${isCurrent ? ' current' : ''}`}>
              <div className="email-hist-head">
                <button type="button" className="email-hist-toggle" aria-expanded={isExpanded} onClick={() => setExpandedId(isExpanded ? null : h.id)}>
                  <span className="email-hist-meta">
                    {isExpanded ? '▼' : '▶'} {h.date || '—'} · {h.channel === 'email' ? 'Email' : 'Chat'} · {h.agentName}
                  </span>
                  <span className="email-hist-subject">{h.subject || h.disposition || 'Support Ticket'}</span>
                  <span className="email-hist-meta">{h.status || h.csat || 'Completed'}{isCurrent ? ' · Current' : ''}</span>
                </button>
                <div className="email-hist-side">
                  {theme && <span className="email-hist-iqs" style={{ color: theme.text, background: theme.bg }}>{h.iqs}</span>}
                  <TicketLinkButton
                    id={h.chatId || h.ticketId || h.id}
                    label={h.chatId && /^\d+$/.test(h.chatId.trim()) ? h.chatId : `${(h.chatId || h.ticketId || h.id).slice(0, 8)}…`}
                  />
                </div>
              </div>

              {isExpanded && (
                <div className="email-hist-body">
                  {h.customerMessage && (
                    <div className="email-hist-msg">
                      <div className="stat-label">Customer</div>
                      <EmailMessageView content={h.customerMessage} />
                    </div>
                  )}
                  {h.internalNotes && h.internalNotes.length > 0 && <InternalNotesBlock notes={h.internalNotes} />}
                  {h.agentReply && (
                    <div className="email-hist-msg">
                      <div className="stat-label">Reply · {h.agentName}</div>
                      <EmailMessageView content={h.agentReply} />
                    </div>
                  )}
                  {!h.customerMessage && !h.agentReply && (
                    <div style={{ color: 'var(--qa-text-3)', fontStyle: 'italic' }}>
                      {h.channel === 'chat'
                        ? `Chat with ${h.agentName || 'Agent'}. Open the ticket ID above for the full Robylon transcript.`
                        : 'No message preview stored for this interaction.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
