'use client';

import React, { useState, useEffect } from 'react';
import EmailMessageView, {
  CustomerCoreQueryCard,
  EmailHistoryPanel,
} from './EmailContentRenderer';
import type { EvaluationParameterConfig, ThreadSummary } from '@/lib/email/context-builder';

const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

// ─── Shared CX Email Compliance Gates Helpers ─────────────────────────────────
export const COMPLIANCE_GATES_LIST = [
  { key: 'G1_no_advice', altKey: 'G1', label: 'G1: Advice (No Investment / Tax Advice)', shortLabel: 'G1 Advice' },
  { key: 'G2_no_fabrication', altKey: 'G2', label: 'G2: Fabrication (No Fabricated Facts)', shortLabel: 'G2 Fabrication' },
  { key: 'G3_identity_first', altKey: 'G3', label: 'G3: Identity (Identity Verified First)', shortLabel: 'G3 Identity' },
];

export interface GateParamState {
  status: 'pass' | 'fail' | 'not_applicable';
  reasoning: string;
  hasBorderline?: boolean;
}

function extractGateReasoning(item: any): string {
  if (!item) return '';
  if (typeof item === 'string') return item;
  if (typeof item !== 'object') return String(item);

  const parts: string[] = [];
  if (item.reasoning && typeof item.reasoning === 'string' && item.reasoning.trim()) {
    parts.push(item.reasoning.trim());
  } else if (item.reason && typeof item.reason === 'string' && item.reason.trim()) {
    parts.push(item.reason.trim());
  } else if (item.note && typeof item.note === 'string' && item.note.trim()) {
    parts.push(item.note.trim());
  } else if (item.why && typeof item.why === 'string' && item.why.trim()) {
    parts.push(item.why.trim());
  }

  if (item.reason_code && typeof item.reason_code === 'string') {
    parts.push(`[Reason code: ${item.reason_code}]`);
  }

  if (Array.isArray(item.evidence) && item.evidence.length > 0) {
    const evText = item.evidence
      .map((ev: any) => {
        if (!ev) return '';
        if (typeof ev === 'string') return ev;
        const turnStr = ev.turn !== undefined && ev.turn !== null ? `Turn ${ev.turn}: ` : '';
        const quoteStr = ev.quote ? `"${ev.quote}"` : '';
        const whyStr = ev.why || ev.note || '';
        if (quoteStr && whyStr) return `${turnStr}${quoteStr} · Note: ${whyStr}`;
        if (quoteStr) return `${turnStr}${quoteStr}`;
        if (whyStr) return `${turnStr}Note: ${whyStr}`;
        return typeof ev === 'object' ? JSON.stringify(ev) : String(ev);
      })
      .filter(Boolean)
      .join('\n');
    if (evText && !parts.some(p => p.includes(evText))) {
      parts.push(evText);
    }
  } else if (item.evidence && typeof item.evidence === 'string' && item.evidence.trim()) {
    parts.push(item.evidence.trim());
  }

  return parts.filter(Boolean).join('\n');
}

export function findEmailBreachesForGate(rawBreaches: any[], gateKey: string): string {
  if (!Array.isArray(rawBreaches) || !rawBreaches.length) return '';

  const matched = rawBreaches.filter(b => {
    const t = typeof b === 'string'
      ? b.toLowerCase()
      : ((b.type || '') + ' ' + (b.breach_type || '') + ' ' + (b.category || '') + ' ' + (b.note || '') + ' ' + (b.why || '') + ' ' + (b.reason || '')).toLowerCase();

    if (gateKey === 'G1_no_advice') {
      return (
        t.includes('advice') || t.includes('advisory') || t.includes('guarantee') ||
        t.includes('return') || t.includes('tax') || t.includes('invest') ||
        t.includes('prediction') || t.includes('disclaimer') || t.includes('recommend') ||
        t.includes('c1') || t.includes('c4')
      );
    }
    if (gateKey === 'G2_no_fabrication') {
      return (
        t.includes('fabricat') || t.includes('mislead') || t.includes('fact') ||
        t.includes('false') || t.includes('inaccurat') || t.includes('timeline') ||
        t.includes('withdrawal') || t.includes('maturity') || t.includes('sebi') ||
        t.includes('settlement') || t.includes('c3')
      );
    }
    if (gateKey === 'G3_identity_first') {
      return (
        t.includes('data') || t.includes('identity') || t.includes('privacy') ||
        t.includes('kyc') || t.includes('statement') || t.includes('slack') ||
        t.includes('sheet') || t.includes('pii') || t.includes('client') ||
        t.includes('confidential') || t.includes('unverified') || t.includes('c2')
      );
    }
    return false;
  });

  if (!matched.length) return '';

  return matched.map(b => {
    if (typeof b === 'string') {
      const colonIdx = b.indexOf(':');
      if (colonIdx > 0 && colonIdx < 30) {
        return b.slice(colonIdx + 1).trim();
      }
      return b.trim();
    }
    const q = b.quote ? `"${b.quote}"` : '';
    const n = b.note || b.why || b.reason || '';
    if (q && n) return `${q} · Note: ${n}`;
    return q || (n ? `Note: ${n}` : JSON.stringify(b));
  }).filter(Boolean).join('\n');
}

export function resolveGateData(
  rawGates: any,
  gateKey: string,
  altKey?: string,
  complianceIssues?: string[],
  compliancePassed?: boolean
): GateParamState {
  if (rawGates && typeof rawGates === 'object') {
    const item =
      rawGates[gateKey] ||
      (altKey ? rawGates[altKey] : undefined) ||
      rawGates[gateKey.toLowerCase()] ||
      rawGates[gateKey.split('_')[0]];
    if (item) {
      let status: 'pass' | 'fail' | 'not_applicable' = 'pass';
      if (typeof item === 'object') {
        const s = typeof item.status === 'string' ? item.status.toLowerCase() : '';
        if (s === 'pass' || s === 'yes') {
          status = 'pass';
        } else if (s === 'fail' || s === 'no' || s === 'breach') {
          status = 'fail';
        } else if (s === 'na' || s === 'not_applicable') {
          status = 'not_applicable';
        } else if (item.score === 'Yes' || item.score === true || item.score === 1) {
          status = 'pass';
        } else if (item.score === 'No' || item.score === false || item.score === 0) {
          status = 'fail';
        } else if (item.score === 'NA' || item.score === 'not_applicable') {
          status = 'not_applicable';
        }
      } else if (typeof item === 'string') {
        const s = item.toLowerCase();
        if (s === 'pass' || s === 'yes') status = 'pass';
        else if (s === 'fail' || s === 'no' || s === 'breach') status = 'fail';
        else if (s === 'na' || s === 'not_applicable') status = 'not_applicable';
      } else if (typeof item === 'boolean') {
        status = item ? 'pass' : 'fail';
      }

      let reasoning = extractGateReasoning(item);
      if (!reasoning && status === 'fail' && complianceIssues) {
        reasoning = findEmailBreachesForGate(complianceIssues, gateKey);
      }
      return { status, reasoning };
    }
  }

  const issues = Array.isArray(complianceIssues) ? complianceIssues : [];
  const breachReason = findEmailBreachesForGate(issues, gateKey);
  if (breachReason) {
    return { status: 'fail', reasoning: breachReason };
  }

  if ((compliancePassed === false || issues.length > 0) && gateKey === 'G2_no_fabrication') {
    const g1Matched = findEmailBreachesForGate(issues, 'G1_no_advice');
    const g3Matched = findEmailBreachesForGate(issues, 'G3_identity_first');
    if (!g1Matched && !g3Matched) {
      return {
        status: 'fail',
        reasoning: issues.length > 0 ? issues.join('\n') : 'Compliance breach detected',
      };
    }
  }

  return { status: 'pass', reasoning: '' };
}

export function resolveChatGateData(rawGates: any, gateKey: string, altKey?: string, params?: any): GateParamState {
  const matchList = (rawList: any[]): string => {
    if (!Array.isArray(rawList) || !rawList.length) return '';
    const matched = rawList.filter(b => {
      const t = typeof b === 'string'
        ? b.toLowerCase()
        : ((b.type || '') + ' ' + (b.breach_type || '') + ' ' + (b.category || '') + ' ' + (b.note || '') + ' ' + (b.why || '') + ' ' + (b.reason || '')).toLowerCase();
      if (gateKey === 'G1_no_advice') {
        return t.includes('advice') || t.includes('advisory') || t.includes('guarantee') || t.includes('return') || t.includes('tax') || t.includes('invest') || t.includes('prediction') || t.includes('disclaimer') || t.includes('recommend');
      }
      if (gateKey === 'G2_no_fabrication') {
        return t.includes('fabricat') || t.includes('mislead') || t.includes('fact') || t.includes('false') || t.includes('inaccurat') || t.includes('sebi') || t.includes('settlement');
      }
      if (gateKey === 'G3_identity_first') {
        return t.includes('data') || t.includes('identity') || t.includes('privacy') || t.includes('kyc') || t.includes('statement') || t.includes('slack') || t.includes('sheet') || t.includes('pii') || t.includes('client') || t.includes('unverified');
      }
      return false;
    });
    return matched.map(b => {
      if (typeof b === 'string') return b.trim();
      const q = b.quote ? `"${b.quote}"` : '';
      const n = b.note || b.why || b.reason || '';
      if (q && n) return `${q} · Note: ${n}`;
      return q || (n ? `Note: ${n}` : JSON.stringify(b));
    }).filter(Boolean).join('\n');
  };

  const breaches = [
    ...(Array.isArray(params?.compliance?.breaches) ? params.compliance.breaches : []),
    ...(Array.isArray(params?.__compliance?.breaches) ? params.__compliance.breaches : []),
  ];
  const borderlines = [
    ...(Array.isArray(params?.compliance?.borderline) ? params.compliance.borderline : []),
    ...(Array.isArray(params?.__compliance?.borderline) ? params.__compliance.borderline : []),
  ];

  const base = resolveGateData(rawGates, gateKey, altKey);
  if (base.status === 'fail') {
    const reasoning = base.reasoning || matchList(breaches);
    return { status: 'fail', reasoning };
  }
  const breachReason = matchList(breaches);
  if (breachReason) return { status: 'fail', reasoning: breachReason };
  const borderlineReason = base.reasoning || matchList(borderlines);
  const item = rawGates && typeof rawGates === 'object'
    ? (rawGates[gateKey] || (altKey ? rawGates[altKey] : undefined) || rawGates[gateKey.toLowerCase()] || rawGates[gateKey.split('_')[0]])
    : null;
  const hasBorderline = (Array.isArray(item?.borderline) && item.borderline.length > 0) || Boolean(borderlineReason && borderlineReason.includes('Borderline:'));
  return { status: base.status, reasoning: borderlineReason, hasBorderline };
}

// ─── 1. Customer Core Query Toggle Card ───────────────────────────────────────
export function CxEmailCoreQueryToggle({
  isOpen,
  onToggle,
  threadSummary,
  customerMessage,
  subjectLine,
  customerEmail,
  parameterScores,
}: {
  isOpen: boolean;
  onToggle: () => void;
  threadSummary?: ThreadSummary | null;
  customerMessage?: string | null;
  subjectLine?: string | null;
  customerEmail?: string | null;
  parameterScores?: Record<string, any> | null;
}) {
  return (
    <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 10, padding: isOpen ? '10px 14px 14px' : '9px 14px' }}>
      <div
        onClick={onToggle}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', marginBottom: isOpen ? 10 : 0 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#475569' }}>
            Customer Core Query
          </span>
          <span style={{ fontSize: 10, fontWeight: 600, padding: '1px 7px', borderRadius: 4, background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' }}>
            AI Synthesized
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          style={{ fontSize: 11, fontWeight: 600, color: '#334155', padding: '2px 8px', borderRadius: 5, border: '1px solid #e2e8f0', background: '#FFFFFF', cursor: 'pointer' }}
        >
          {isOpen ? 'Hide ▲' : 'View ▼'}
        </button>
      </div>
      {isOpen && (
        <CustomerCoreQueryCard
          threadSummary={threadSummary}
          customerMessage={customerMessage}
          subjectLine={subjectLine}
          customerEmail={customerEmail}
          parameterScores={parameterScores}
          showHeader={false}
        />
      )}
    </div>
  );
}

// ─── 2. Inbound Customer Email Card ───────────────────────────────────────────
export function CxEmailInboundCard({
  customerEmail,
  subjectLine,
  customerMessage,
  chatId,
  ticketId,
  messageId,
  showHistoryButton = true,
  historyOpen = false,
  onToggleHistory,
  onCloseHistory,
}: {
  customerEmail?: string | null;
  subjectLine?: string | null;
  customerMessage?: string | null;
  chatId?: string | null;
  ticketId?: string | null;
  messageId?: string;
  showHistoryButton?: boolean;
  historyOpen?: boolean;
  onToggleHistory?: () => void;
  onCloseHistory?: () => void;
}) {
  return (
    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 28, height: 28, borderRadius: 999, background: '#dbeafe', color: '#1d4ed8', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 12 }}>
            {(customerEmail || 'C').charAt(0).toUpperCase()}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                {customerEmail ? customerEmail.split('@')[0] : 'Customer'}
              </span>
              <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: '#dbeafe', color: '#1e40af', border: '1px solid #bfdbfe', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Customer
              </span>
            </div>
            {customerEmail && (
              <div style={{ fontSize: 11, color: '#64748b' }}>{customerEmail}</div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 10, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Inbound Query
          </span>
          {showHistoryButton && onToggleHistory && (
            <button
              type="button"
              onClick={onToggleHistory}
              style={{
                height: 24, padding: '0 8px', borderRadius: 5, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                border: '1px solid #cbd5e1', background: historyOpen ? '#0f172a' : '#FFFFFF', color: historyOpen ? '#FFFFFF' : '#475569',
                display: 'inline-flex', alignItems: 'center', gap: 4,
              }}
            >
              {historyOpen ? 'Hide History' : 'History'}
            </button>
          )}
        </div>
      </div>

      {subjectLine && (
        <div style={{ fontSize: 12, fontWeight: 600, color: '#1e293b', background: '#FFFFFF', padding: '6px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }}>
          <span style={{ color: '#94a3b8', fontWeight: 400 }}>Subject: </span>
          {subjectLine}
        </div>
      )}

      {showHistoryButton && historyOpen && onCloseHistory && (
        <EmailHistoryPanel
          customerEmail={customerEmail}
          chatId={chatId}
          ticketId={ticketId}
          currentMessageId={messageId}
          onClose={onCloseHistory}
        />
      )}

      <div style={{ background: '#FFFFFF', padding: '12px 14px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
        <EmailMessageView
          content={customerMessage}
          fallback="No inbound customer email text recorded."
        />
      </div>
    </div>
  );
}

// ─── 3. Outbound Agent Reply Card ─────────────────────────────────────────────
export function CxEmailOutboundCard({
  authorName,
  role = 'agent',
  sentAt,
  content,
  attachments,
  isHighlighted = true,
  footerText,
}: {
  authorName: string;
  role?: 'agent' | 'ai' | 'customer';
  sentAt?: string | null;
  content?: string | null;
  attachments?: Array<{ filename: string; url?: string }>;
  isHighlighted?: boolean;
  footerText?: string | null;
}) {
  const safeAuthor = authorName || 'Unassigned';
  const roleLabel = role === 'customer' ? 'Customer' : role === 'ai' ? 'AI' : 'IR';

  return (
    <div
      style={{
        background: '#FFFFFF',
        border: isHighlighted ? '1px solid #86efac' : '1px solid var(--qa-border, #e2e8f0)',
        borderRadius: 12,
        padding: '14px 16px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: 10, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 28, height: 28, borderRadius: 999,
            background: role === 'customer' ? '#f1f5f9' : '#d1fae5',
            color: role === 'customer' ? '#334155' : '#065f46',
            border: role === 'customer' ? '1px solid #cbd5e1' : '1px solid #a7f3d0',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 12, fontWeight: 700,
          }}>
            {safeAuthor.charAt(0).toUpperCase()}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{safeAuthor}</span>
            <span style={{
              fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 6px', borderRadius: 4,
              background: role === 'customer' ? '#f1f5f9' : role === 'ai' ? 'var(--alt-bg)' : '#d1fae5',
              color: role === 'customer' ? '#475569' : role === 'ai' ? 'var(--alt-fg)' : '#065f46',
              border: role === 'customer' ? '1px solid #e2e8f0' : role === 'ai' ? '1px solid var(--alt-bd)' : '1px solid #a7f3d0',
            }}>
              {roleLabel}
            </span>
          </div>
        </div>
        {sentAt && (
          <span style={{ fontSize: 11.5, color: '#64748b' }}>
            {new Date(sentAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      <EmailMessageView
        content={content}
        fallback="No text reply content recorded."
      />

      {attachments && attachments.length > 0 && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #f1f5f9', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {attachments.map((att, aIdx) => (
            <a
              key={aIdx}
              href={att.url || '#'}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                fontSize: 11, fontWeight: 500, padding: '3px 8px', borderRadius: 5,
                background: '#f8fafc', border: '1px solid #e2e8f0', color: '#334155', textDecoration: 'none',
              }}
            >
              📎 {att.filename}
            </a>
          ))}
        </div>
      )}

      {footerText && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f5f9', fontSize: 11, color: '#166534', fontWeight: 500 }}>
          {footerText}
        </div>
      )}
    </div>
  );
}

// ─── 4. Quality Score Card ────────────────────────────────────────────────────
export function CxEmailScoreCard({
  score,
  originalAiScore,
  isOverridden,
  scoreRing,
  rightAction,
}: {
  score: number | null | undefined;
  originalAiScore?: number | null;
  isOverridden?: boolean;
  scoreRing: React.ReactNode;
  rightAction?: React.ReactNode;
}) {
  return (
    <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {scoreRing}
        <div>
          <div style={{ fontSize: 11.5, color: '#64748b' }}>Quality Score</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#0f172a' }}>
            {score !== null && score !== undefined ? `${Math.round(Number(score))}%` : '—'}
          </div>
          {isOverridden && originalAiScore !== null && originalAiScore !== undefined && (
            <div style={{ fontSize: 11, color: 'var(--alt-fg)', fontWeight: 600 }}>
              Adjusted from {Math.round(Number(originalAiScore))}%
            </div>
          )}
        </div>
      </div>
      {rightAction && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {rightAction}
        </div>
      )}
    </div>
  );
}

// ─── 5. Read-Only Compliance Gates Banner (IR & TL, matching PCG Emails) ─────
export function CxEmailComplianceBanner({
  parameterScores,
  complianceIssues,
  compliancePassed,
}: {
  parameterScores?: Record<string, any> | null;
  complianceIssues?: string[] | null;
  compliancePassed?: boolean;
}) {
  const rawGates = (parameterScores as any)?.__compliance_gates || (parameterScores as any)?.compliance_gates || null;
  const gates = COMPLIANCE_GATES_LIST.map(g => ({
    ...g,
    data: resolveGateData(rawGates, g.key, g.altKey, complianceIssues ?? undefined, compliancePassed),
  }));
  const hasBreach =
    compliancePassed === false ||
    (Array.isArray(complianceIssues) && complianceIssues.length > 0) ||
    gates.some(g => g.data.status === 'fail');

  const [open, setOpen] = useState(hasBreach);

  return (
    <div
      style={{
        background: hasBreach ? '#fff1f2' : '#FFFFFF',
        border: hasBreach ? '1px solid #fecdd3' : '1px solid #e2e8f0',
        borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          width: '100%',
          padding: '11px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'transparent',
          border: 'none',
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: SANS,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: hasBreach ? '#9f1239' : '#475569' }}>
            Compliance Gates
          </span>
          <span style={{ fontSize: 11, color: '#94a3b8' }}>{open ? '▲' : '▼'}</span>
        </div>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 999,
            background: hasBreach ? '#ffe4e6' : '#dcfce7',
            color: hasBreach ? '#9f1239' : '#166534',
            border: hasBreach ? '1px solid #fecdd3' : '1px solid #bbf7d0',
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
          }}
        >
          {hasBreach ? 'GATE BREACHED' : 'GATES PASS'}
        </span>
      </button>

      {open && (
        <div style={{ padding: '0 16px 14px', display: 'flex', flexDirection: 'column', gap: 8, borderTop: hasBreach ? '1px solid #fecdd3' : '1px solid #f1f5f9' }}>
          <div style={{ paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {gates.map(g => {
              const isFail = g.data.status === 'fail';
              const isNA = g.data.status === 'not_applicable';
              const chip = isFail
                ? { label: 'BREACH', bg: '#ffe4e6', color: '#9f1239', border: '#fecdd3' }
                : isNA
                  ? { label: 'NA', bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' }
                  : { label: 'PASS', bg: '#dcfce7', color: '#166534', border: '#bbf7d0' };

              return (
                <div
                  key={g.key}
                  style={{
                    background: '#FFFFFF',
                    border: isFail ? '1px solid #fecdd3' : '1px solid #e2e8f0',
                    borderRadius: 8,
                    padding: '8px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#0f172a' }}>{g.shortLabel}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 5, background: chip.bg, color: chip.color, border: `1px solid ${chip.border}` }}>
                      {chip.label}
                    </span>
                  </div>
                  {g.data.reasoning && (
                    <div style={{ fontSize: 11.5, color: isFail ? '#881337' : '#475569', lineHeight: 1.45 }}>
                      {g.data.reasoning}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {Array.isArray(complianceIssues) && complianceIssues.length > 0 && (
            <div style={{ background: '#FFFFFF', border: '1px solid #fecdd3', borderRadius: 8, padding: '8px 10px' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: '#9f1239', textTransform: 'uppercase', marginBottom: 4 }}>
                Flagged Issues
              </div>
              <ul style={{ margin: '0 0 0 16px', padding: 0, fontSize: 11.5, color: '#881337', lineHeight: 1.45 }}>
                {complianceIssues.map((iss, idx) => (
                  <li key={idx}>{iss}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── 6. Email Quality Parameters Accordion ────────────────────────────────────
export function CxEmailParamsAccordion({
  emailParams,
  parameterScores,
  expandedParams,
  onToggleParam,
  paramKeyPrefix = '',
  challengedParams,
  isSelectingDispute = false,
  selectedDisputeParams,
  onToggleDisputeParam,
  headerRight,
  editor,
}: {
  emailParams: EvaluationParameterConfig[];
  parameterScores?: Record<string, any> | null;
  expandedParams: Record<string, boolean>;
  onToggleParam: (stateKey: string, defaultExpanded: boolean) => void;
  paramKeyPrefix?: string;
  challengedParams?: Array<{ param: string }> | null;
  isSelectingDispute?: boolean;
  selectedDisputeParams?: Set<string>;
  onToggleDisputeParam?: (paramKey: string) => void;
  headerRight?: React.ReactNode;
  /** Shown in place of the read-only rows (the TL's override). */
  editor?: React.ReactNode;
}) {
  const [sectionOpen, setSectionOpen] = useState(false);
  const editing = !!editor;
  useEffect(() => { if (editing) setSectionOpen(true); }, [editing]);
  const isSectionOpen = sectionOpen || isSelectingDispute;

  return (
    <div style={{ background: '#FFFFFF', border: '1px solid #e2e8f0', borderRadius: 12, padding: isSectionOpen ? '14px 16px' : '11px 16px', display: 'flex', flexDirection: 'column', gap: isSectionOpen ? 10 : 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button
        type="button"
        onClick={() => setSectionOpen(v => !v)}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: 'transparent',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          textAlign: 'left',
          fontFamily: SANS,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#475569' }}>
            Parameters
          </span>
          <span style={{ fontSize: 11, color: '#94a3b8' }}>{isSectionOpen ? '▲' : '▼'}</span>
        </div>
        <span style={{ fontSize: 11.5, fontWeight: 600, color: '#64748b' }}>100% Total Weight</span>
      </button>
      {headerRight}
      </div>

      {isSectionOpen && (editor || (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {emailParams.map((def) => {
          const val = [def.key, ...(def.aliases ?? [])].map(k => parameterScores?.[k]).find(v => v !== undefined);
          const reason = (parameterScores as any)?.__reasoning?.[def.key];
          const isChallenged = challengedParams?.some(cp => cp.param === def.key) ?? false;
          const isPicked = isSelectingDispute && (selectedDisputeParams?.has(def.key) ?? false);
          const norm = String(val ?? '').toLowerCase();
          const defaultExpanded = norm === 'no' || norm === 'half' || norm === 'partial';
          const stateKey = paramKeyPrefix ? `${paramKeyPrefix}:${def.key}` : def.key;
          const isExpanded = expandedParams[stateKey] ?? defaultExpanded;
          const w = def.defaultWeight;
          const badge = norm === 'yes'
            ? { label: `YES (${w}/${w})`, bg: '#dcfce7', color: '#166534', border: '#bbf7d0' }
            : norm === 'half' || norm === 'partial'
              ? { label: `HALF (${w / 2}/${w})`, bg: '#fef3c7', color: '#92400e', border: '#fde68a' }
              : norm === 'no'
                ? { label: `NO (0/${w})`, bg: '#ffe4e6', color: '#9f1239', border: '#fecdd3' }
                : { label: 'NA', bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' };

          return (
            <div
              key={def.key}
              style={{
                border: (isPicked || isChallenged) ? '1px solid #0f172a' : '1px solid #e2e8f0',
                borderRadius: 8,
                overflow: 'hidden',
                background: '#FFFFFF',
              }}
            >
              <div
                onClick={() => onToggleParam(stateKey, defaultExpanded)}
                style={{
                  padding: '8px 12px',
                  background: '#f8fafc',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  {isSelectingDispute && onToggleDisputeParam && (
                    <input
                      type="checkbox"
                      checked={isPicked}
                      onChange={() => onToggleDisputeParam(def.key)}
                      onClick={e => e.stopPropagation()}
                      style={{ cursor: 'pointer', width: 14, height: 14, accentColor: '#111111' }}
                    />
                  )}
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {def.name}
                  </span>
                  <span style={{ fontSize: 11, color: '#94a3b8', flexShrink: 0 }}>({w}%)</span>
                  {isChallenged && (
                    <span style={{ fontSize: 9.5, fontWeight: 700, padding: '1px 5px', borderRadius: 999, background: '#2D2D31', color: '#fff', textTransform: 'uppercase' }}>
                      Disputed
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 5,
                    background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`,
                  }}>
                    {badge.label}
                  </span>
                  <span style={{ fontSize: 10, color: '#94a3b8' }}>{isExpanded ? '▲' : '▼'}</span>
                </div>
              </div>
              {isExpanded && (
                <div style={{ padding: '10px 12px', borderTop: '1px solid #f1f5f9', fontSize: 12, color: '#334155', lineHeight: 1.55, background: '#FFFFFF' }}>
                  {reason ? (
                    <><strong style={{ color: '#0f172a' }}>Reasoning: </strong>{reason}</>
                  ) : (
                    <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>No detailed reasoning recorded for this parameter.</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      ))}
    </div>
  );
}
