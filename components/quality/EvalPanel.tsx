'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import {
  PARAM_ORDER, PARAM_NAMES, WEIGHTS, calculateIQS, isJunkDisposition,
  BOT_PARAM_ORDER, BOT_PARAM_NAMES, BOT_WEIGHTS, ParamScore, normalizeScore,
  V3_PARAM_ORDER, V3_PARAM_NAMES, V3_WEIGHTS, isV4Evaluation, getDisputeClassification, formatParamLabel,
} from '@/lib/quality';
import { CallTranscriptCard } from '@/components/CallTranscriptCard';
import { ExpandToggle, ExpandBackdrop } from './PanelExpand';
import { maskText, renderMasked } from './mask';
import { isActivityEvent } from './transcript-events';
import { PASCAL_TO_DB, resolveParamCell } from '@/lib/param-keys';
import { DisputeThread } from '@/components/quality/DisputeThread';
import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { renderWithAttachments } from './attachments';
import { CsatPill } from './csat';
import AutoTextarea from './AutoTextarea';
import AiEvaluationAuditBox, { type AiAuditSelection } from './AiEvaluationAuditBox';

// ── Key maps ──────────────────────────────────────────────────────────────────

// DB score (true/false/null/0.5 or 1.0/0.0/0.5) → display string
function scoreToParamScore(s: any): ParamScore {
  return normalizeScore(s).label;
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface ParamState {
  score:     number | null;
  reasoning: string;
}

export interface EvalPanelProps {
  chatId:        string;
  agentName:     string;
  iqsScore:      number;
  closedAt:      string;
  disposition:   string;
  parameters:    Record<string, { score: any; reasoning: string }>;
  gates?:        any;
  mode:          'submit' | 'resolve' | 'view';
  dispute?: {
    raisedBy:       string;
    raisedByName:   string;
    agentNote:      string;
    challengedParams: { param: string; note: string }[];  // PascalCase param keys
  };
  flagId?:       string;
  mobileNumber?: string | null;
  reviewedBy?:   string | null;
  reviewedAt?:   string | null;
  reviewerRole?: string | null;
  reviewNote?:   string | null;
  allowRaiseDispute?: boolean;
  /** Offers a TL "Override scores" in view mode (pass it only when the chat has no open dispute). */
  allowOverride?: boolean;
  onDisputeRaised?:   () => void;
  onDone:        () => void;
  onClose:       () => void;
  colSpan:       number;
  inset?:        boolean;
  conversationType?: 'bot' | 'agent' | 'hybrid';
}

// ── Message transcript types ──────────────────────────────────────────────────

interface TMessage {
  sender:       string;
  sender_name?: string;
  content:      string;
  timestamp?:   string;
  sender_type?: string;
}

// ── SVG Score Ring ────────────────────────────────────────────────────────────

function ScoreRing({ score }: { score: number | null }) {
  if (score == null) {
    return (
      <svg width="64" height="64" viewBox="0 0 64 64" style={{ flexShrink: 0 }}>
        <circle cx="32" cy="32" r="27" fill="none" stroke="var(--qa-fill-med)" strokeWidth="5" />
        <text x="32" y="33" textAnchor="middle" dominantBaseline="central"
          fontSize="14" fontWeight="700" fill="var(--qa-text-3)" fontFamily="inherit">
          NIL
        </text>
      </svg>
    );
  }
  const RING_C   = 169.6;
  const offset   = ((100 - Math.max(0, Math.min(100, score))) / 100 * RING_C).toFixed(1);
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" style={{ flexShrink: 0 }}>
      <circle cx="32" cy="32" r="27" fill="none" stroke="var(--qa-fill-med)" strokeWidth="5" />
      <circle cx="32" cy="32" r="27" fill="none" stroke="var(--qa-gray-700)" strokeWidth="5"
        strokeLinecap="round" strokeDasharray="169.6" strokeDashoffset={offset}
        transform="rotate(-90 32 32)" style={{ transition: 'stroke-dashoffset 0.3s' }} />
      <text x="32" y="33" textAnchor="middle" dominantBaseline="central"
        fontSize="18" fontWeight="700" fill="var(--qa-text)" fontFamily="inherit">
        {score}
      </text>
    </svg>
  );
}

function ScoreBadge({ score }: { score?: string | number | null | boolean }) {
  const norm = normalizeScore(score ?? null);
  return (
    <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: norm.badgeBg, color: norm.badgeText }}>
      {norm.label}
    </span>
  );
}

// ── History entry ─────────────────────────────────────────────────────────────

interface HistoryEntry {
  chatId: string;
  date: string;
  agentName: string;
  iqs: number | null;
  csat: string;
  disposition: string;
  subDisposition: string;
}

function renderContentWithLinks(text: string, isOutgoing?: boolean) {
  if (!text) return '';
  return renderWithAttachments(text, part => linkifyText(part, isOutgoing));
}

function linkifyText(text: string, isOutgoing?: boolean) {
  if (!text) return '';
  const urlRegex = /(https?:\/\/[^\s\]\)\>]+)/gi;
  const parts = text.split(urlRegex);
  if (parts.length === 1) return text;

  const linkClass = isOutgoing
    ? "underline text-white font-medium hover:opacity-90 break-all"
    : "underline text-blue-600 font-medium hover:text-blue-800 break-all";

  return parts.map((part, index) => {
    if (urlRegex.test(part)) {
      return (
        <a
          key={index}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: isOutgoing ? '#fff' : 'var(--color-text-info)', textDecoration: 'underline' }}
          className={linkClass}
        >
          Link
        </a>
      );
    }
    return part;
  });
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function EvalPanel({
  chatId, agentName, closedAt, disposition,
  parameters, gates, mode, dispute, flagId,
  mobileNumber, reviewedBy, reviewedAt, reviewerRole, reviewNote,
  allowRaiseDispute,
  allowOverride = false, onDisputeRaised,
  onDone, onClose, colSpan, inset, conversationType,
}: EvalPanelProps) {

  // Detect a bot chat by BOT-DISTINCTIVE parameters only. IssueResolution/Accuracy/
  // Personalization are shared between the v4 human and bot rubrics, so keying off
  // them forced every v4 human-only chat onto the bot tab. Look at __bot_parameters
  // when present, otherwise the top level only if there is no __agent_parameters.
  const BOT_ONLY_PARAM_KEYS = [
    'correct_escalation', 'no_repetition', 'clarity',
    'CorrectEscalation', 'NoRepetition', 'Clarity',
  ];
  const botParamsSrc: Record<string, any> = parameters?.__bot_parameters || {};
  const hasBotParams = Object.keys(botParamsSrc).some(k => BOT_ONLY_PARAM_KEYS.includes(k)) || !!parameters?.__bot_parameters || !!(parameters as any)?.__scores?.bot_iqs;
  const isBotChat = conversationType === 'bot';
  const isHybrid = conversationType === 'hybrid';
  const showTabs = isHybrid || hasBotParams || !!parameters?.__agent_parameters || (!!parameters && Object.keys(parameters).length > 0);

  const disputeTarget = getDisputeClassification(dispute?.challengedParams, conversationType);

  const [activeTab, setActiveTab] = useState<'agent' | 'bot'>(() => {
    if (dispute?.challengedParams && dispute.challengedParams.length > 0) {
      if (disputeTarget.type === 'bot') return 'bot';
      if (disputeTarget.type === 'agent') return 'agent';
    }
    return isBotChat ? 'bot' : 'agent';
  });

  const isV4 = isV4Evaluation(parameters);

  function initAgentParams(): Record<string, ParamState> {
    const safeParams = parameters?.__agent_parameters || parameters || {};
    const state: Record<string, ParamState> = {};
    const paramOrderToUse = isV4 ? PARAM_ORDER : V3_PARAM_ORDER;
    for (const pascal of paramOrderToUse) {
      const raw = isV4 ? resolveParamCell(safeParams, pascal) : ((safeParams as any)[PASCAL_TO_DB[pascal] || pascal] ?? (safeParams as any)[pascal] ?? {});
      state[pascal] = { score: normalizeScore(raw.score).value, reasoning: raw.comment ?? raw.reasoning ?? '' };
    }
    return state;
  }

  function initBotParams(): Record<string, ParamState> {
    const botRawParams = parameters?.__bot_parameters || {};
    const safeParams = Object.keys(botRawParams).length ? botRawParams : (parameters?.__agent_parameters || parameters || {});
    const state: Record<string, ParamState> = {};
    for (const pascal of BOT_PARAM_ORDER) {
      const dbKey = PASCAL_TO_DB[pascal] || pascal;
      const raw   = (safeParams as any)[dbKey] ?? (safeParams as any)[pascal] ?? {};
      state[pascal] = { score: normalizeScore(raw.score).value, reasoning: raw.comment ?? raw.reasoning ?? '' };
    }
    return state;
  }

  const [agentParamState, setAgentParamState] = useState<Record<string, ParamState>>(initAgentParams);
  const [botParamState, setBotParamState] = useState<Record<string, ParamState>>(initBotParams);

  const activeParamNames = activeTab === 'bot' ? BOT_PARAM_NAMES : (isV4 ? PARAM_NAMES : V3_PARAM_NAMES);
  const activeWeights = activeTab === 'bot' ? BOT_WEIGHTS : (isV4 ? WEIGHTS : V3_WEIGHTS);
  const currentParamState = activeTab === 'bot' ? botParamState : agentParamState;

  function pctLabel(key: string): string {
    const w = activeWeights[key];
    return w != null ? `${Math.round(w * 100)}%` : '';
  }

  const [overriding, setOverriding] = useState(false);
  const isReadOnly = mode === 'view' && !overriding;

  const [transcript, setTranscript]  = useState<TMessage[] | null>(null);
  const [callRecordings, setCallRecordings] = useState<any[]>([]);
  const [txLoading,  setTxLoading]   = useState(true);
  const [submitting, setSubmitting]  = useState(false);
  const [submitErr,  setSubmitErr]   = useState('');
  const [noteText,   setNoteText]    = useState(reviewNote ?? '');

  const [history,        setHistory]        = useState<HistoryEntry[] | null>(null);
  const [historyOpen,    setHistoryOpen]    = useState(false);
  const [expanded,       setExpanded]       = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);

  const initialNeedsKbUpdate = Boolean(
    (parameters as any)?.__needs_kb_update?.score === true ||
    (parameters as any)?.__needs_kb_update?.score === 'true' ||
    (parameters as any)?.__needs_kb_update === true ||
    (parameters as any)?.needs_kb_update?.score === true
  );
  const [needsKbUpdate, setNeedsKbUpdate] = useState(initialNeedsKbUpdate);
  const initialKbComment = (parameters as any)?.__needs_kb_update?.reasoning || '';
  const [kbComment, setKbComment] = useState<string>(initialKbComment);

  useEffect(() => {
    setNeedsKbUpdate(Boolean(
      (parameters as any)?.__needs_kb_update?.score === true ||
      (parameters as any)?.__needs_kb_update?.score === 'true' ||
      (parameters as any)?.__needs_kb_update === true ||
      (parameters as any)?.needs_kb_update?.score === true
    ));
    setKbComment((parameters as any)?.__needs_kb_update?.reasoning || '');
  }, [chatId, parameters]);

  // Role comes from the login session (the same source the API enforces with); reviewerRole is only a fallback.
  const { data: session, status: sessionStatus } = useSession();
  const userRole = (session?.user as any)?.role as string | undefined;
  const isQA = (userRole || reviewerRole || '').toLowerCase() === 'quality';
  // A TL (resolving a dispute, or overriding) may change any score and compliance breach; the AI's reasons stay read-only (the API enforces the same).
  // While the session loads, resolve mode is locked so there is no editable flash.
  const roleLoading = sessionStatus === 'loading' && mode === 'resolve';
  const aiLocked = isReadOnly || roleLoading || overriding || (mode === 'resolve' && (userRole || reviewerRole || '').toLowerCase() === 'tl');
  const [auditSelection, setAuditSelection] = useState<AiAuditSelection>(null);
  const [auditValid, setAuditValid] = useState(false);
  const [isAiAuditOpen, setIsAiAuditOpen] = useState(false);
  const [isComplianceOpen, setIsComplianceOpen] = useState(false);
  const [isParametersOpen, setIsParametersOpen] = useState(false);

  const canMarkKb = ['admin', 'quality'].includes((userRole || reviewerRole || '').toLowerCase());



  // Dispute creation state (for TL)
  const [disputing, setDisputing] = useState(false);
  const [disputePicks, setDisputePicks] = useState<Set<string>>(new Set());
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeSubmitting, setDisputeSubmitting] = useState(false);
  const [disputeDone, setDisputeDone] = useState(false);
  const [disputeError, setDisputeError] = useState('');

  function toggleDisputePick(pascal: string) {
    setDisputePicks(prev => {
      const next = new Set(prev);
      if (next.has(pascal)) next.delete(pascal); else next.add(pascal);
      return next;
    });
  }

  const activeParamOrder = activeTab === 'bot' ? BOT_PARAM_ORDER : (isV4 ? PARAM_ORDER : V3_PARAM_ORDER);

  async function submitTLDispute() {
    if (disputePicks.size === 0 || !disputeReason.trim() || disputeSubmitting) return;
    setDisputeSubmitting(true);
    setDisputeError('');
    try {
      const challengedParams = [...disputePicks].map(p => ({
        param: `${activeTab}:${p}`,
        note: disputeReason.trim(),
      }));
      const res = await fetch('/api/quality/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          challengedParams,
          agentNote: disputeReason.trim(),
          raisedByRole: 'tl',
        }),
      });
      const d = await res.json();
      if (!res.ok || d.error) throw new Error(d.error ?? 'Failed to submit dispute');
      setDisputeDone(true);
      setDisputing(false);
      onDisputeRaised?.();
    } catch (err: any) {
      setDisputeError(err.message || 'Failed to submit dispute');
    } finally {
      setDisputeSubmitting(false);
    }
  }

  const disputeMap = new Map<string, { note: string }>(
    (dispute?.challengedParams ?? []).map(d => [d.param, { note: d.note }])
  );

  const isJunk = isJunkDisposition(disposition);
  const liveIqs = (() => {
    if (isJunk) return null;
    const scores: Record<string, ParamScore> = {};
    for (const [key, s] of Object.entries(currentParamState)) {
      scores[key] = scoreToParamScore(s.score);
    }
    // currentParamState is keyed by the active generation's PARAM_ORDER (v4 or V3),
    // so pass isV4 to select the matching weight set. The bot tab uses BOT_WEIGHTS.
    return calculateIQS(scores, activeTab === 'bot', isV4, disposition);
  })();

const COMPLIANCE_GATES_LIST = [
  { key: 'G1_no_advice', altKey: 'G1', label: 'G1: Advice (No Investment / Tax Advice)', shortLabel: 'G1 Advice' },
  { key: 'G2_no_fabrication', altKey: 'G2', label: 'G2: Fabrication (No Fabricated Facts)', shortLabel: 'G2 Fabrication' },
  { key: 'G3_identity_first', altKey: 'G3', label: 'G3: Identity (Identity Verified First)', shortLabel: 'G3 Identity' },
];

interface GateParamState {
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

  // Evidence list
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

  // Borderline list
  if (Array.isArray(item.borderline) && item.borderline.length > 0) {
    const blText = item.borderline
      .map((bl: any) => {
        if (!bl) return '';
        if (typeof bl === 'string') return `Borderline: ${bl}`;
        const turnStr = bl.turn !== undefined && bl.turn !== null ? `Turn ${bl.turn}: ` : '';
        const quoteStr = bl.quote ? `"${bl.quote}"` : '';
        const whyStr = bl.why || bl.note || '';
        return `Borderline: ${turnStr}${quoteStr} ${whyStr ? `(${whyStr})` : ''}`.trim();
      })
      .filter(Boolean)
      .join('; ');
    if (blText) parts.push(blText);
  }

  return parts.filter(Boolean).join('\n');
}

function matchBreachListForGate(rawList: any[], gateKey: string): any[] {
  return rawList.filter(b => {
    const t = typeof b === 'string'
      ? b.toLowerCase()
      : ((b.type || '') + ' ' + (b.breach_type || '') + ' ' + (b.category || '') + ' ' + (b.note || '') + ' ' + (b.why || '')).toLowerCase();

    if (gateKey === 'G1_no_advice') {
      return t.includes('advice') || t.includes('advisory') || t.includes('guarantee') || t.includes('return') || t.includes('tax') || t.includes('invest');
    }
    if (gateKey === 'G2_no_fabrication') {
      return t.includes('fabricat') || t.includes('mislead') || t.includes('fact') || t.includes('false') || t.includes('inaccurat');
    }
    if (gateKey === 'G3_identity_first') {
      return t.includes('data') || t.includes('identity') || t.includes('privacy') || t.includes('kyc') || t.includes('statement') || t.includes('slack') || t.includes('sheet');
    }
    return false;
  });
}

function findChatBorderlineForGate(params: any, gateKey: string): string {
  if (!params || typeof params !== 'object') return '';
  const rawBorderline: any[] = [
    ...(Array.isArray(params.__borderline_breaches) ? params.__borderline_breaches : []),
    ...(Array.isArray(params.compliance?.borderline) ? params.compliance.borderline : []),
  ];
  if (!rawBorderline.length) return '';
  const matched = matchBreachListForGate(rawBorderline, gateKey);
  if (!matched.length) return '';
  return matched.map(b => {
    if (typeof b === 'string') return `Borderline: ${b}`;
    const q = b.quote ? `"${b.quote}"` : '';
    const n = b.note || b.why || '';
    return `Borderline: ${q}${n ? ` (${n})` : ''}`.trim();
  }).filter(Boolean).join('\n');
}

function findChatBreachesForGate(params: any, gateKey: string): string {
  if (!params || typeof params !== 'object') return '';
  const rawBreaches: any[] = [
    ...(Array.isArray(params.__breaches) ? params.__breaches : []),
    ...(Array.isArray(params.breaches) ? params.breaches : []),
    ...(Array.isArray(params.compliance?.breaches) ? params.compliance.breaches : []),
    ...(Array.isArray(params.__compliance?.breaches) ? params.__compliance.breaches : []),
    ...(Array.isArray(params.breach_mentions) ? params.breach_mentions : []),
  ];

  if (!rawBreaches.length) return '';

  const matched = matchBreachListForGate(rawBreaches, gateKey);

  if (!matched.length) return '';

  return matched.map(b => {
    if (typeof b === 'string') {
      // e.g. "misleading_error: The refund process may take 5–7 working days..."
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

function resolveGateData(rawGates: any, gateKey: string, altKey?: string, params?: any): GateParamState {
  if (!rawGates || typeof rawGates !== 'object') {
    const breachReason = params ? findChatBreachesForGate(params, gateKey) : '';
    if (breachReason) return { status: 'fail', reasoning: breachReason };
    const borderlineReason = params ? findChatBorderlineForGate(params, gateKey) : '';
    return { status: 'pass', reasoning: borderlineReason, hasBorderline: Boolean(borderlineReason) };
  }
  const item = rawGates[gateKey] || (altKey ? rawGates[altKey] : undefined) || rawGates[gateKey.toLowerCase()] || rawGates[gateKey.split('_')[0]];
  if (!item) {
    const breachReason = params ? findChatBreachesForGate(params, gateKey) : '';
    if (breachReason) return { status: 'fail', reasoning: breachReason };
    const borderlineReason = params ? findChatBorderlineForGate(params, gateKey) : '';
    return { status: 'pass', reasoning: borderlineReason, hasBorderline: Boolean(borderlineReason) };
  }

  let status: 'pass' | 'fail' | 'not_applicable' = 'pass';
  if (typeof item === 'object') {
    if (item.status === 'pass' || item.status === 'fail' || item.status === 'not_applicable') {
      status = item.status;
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
    else if (s === 'fail' || s === 'no') status = 'fail';
    else if (s === 'na' || s === 'not_applicable') status = 'not_applicable';
  } else if (typeof item === 'boolean') {
    status = item ? 'pass' : 'fail';
  }

  let reasoning = extractGateReasoning(item);
  if (!reasoning && params && status === 'fail') {
    reasoning = findChatBreachesForGate(params, gateKey);
  }
  if (!reasoning && params && status === 'pass') {
    reasoning = findChatBorderlineForGate(params, gateKey);
  }
  const hasBorderline = (Array.isArray(item?.borderline) && item.borderline.length > 0) || Boolean(reasoning && reasoning.includes('Borderline:'));
  return { status, reasoning, hasBorderline };
}

  const gatesData = gates || (parameters as any)?.__gates || (parameters as any)?.gates;

  const initialGateState = useMemo(() => {
    const initial: Record<string, GateParamState> = {};
    COMPLIANCE_GATES_LIST.forEach(g => {
      initial[g.key] = resolveGateData(gatesData, g.key, g.altKey, parameters);
    });
    return initial;
  }, [gatesData, parameters]);

  const [gateState, setGateState] = useState<Record<string, GateParamState>>(initialGateState);

  useEffect(() => {
    setGateState(initialGateState);
  }, [initialGateState]);

  const overallGateResult = useMemo(() => {
    const hasFail = Object.values(gateState).some(g => g.status === 'fail');
    return hasFail ? 'FAIL' : 'PASS';
  }, [gateState]);
  // Any breach turns the gates card and footer red; while evaluating, the displayed Agent IQS drops to 0 (stored IQS is unchanged).
  const gateFail = overallGateResult === 'FAIL';
  const zeroed = gateFail && activeTab === 'agent' && !isReadOnly;
  const shownIqs = zeroed ? 0 : liveIqs;

  const handleGateStatusChange = (gateKey: string, status: 'pass' | 'fail' | 'not_applicable') => {
    setGateState(prev => ({
      ...prev,
      [gateKey]: { ...(prev[gateKey] || { reasoning: '' }), status }
    }));
  };

  const handleGateReasoningChange = (gateKey: string, reasoning: string) => {
    setGateState(prev => ({
      ...prev,
      [gateKey]: { ...(prev[gateKey] || { status: 'pass' }), reasoning }
    }));
  };

  const isModified = (() => {
    let mod = false;
    if (needsKbUpdate !== initialNeedsKbUpdate || (needsKbUpdate && kbComment.trim() !== initialKbComment.trim())) mod = true;

    // Check compliance gates modified
    const gatesChanged = COMPLIANCE_GATES_LIST.some(g => {
      const orig = initialGateState[g.key];
      const cur = gateState[g.key];
      if (!orig || !cur) return false;
      return orig.status !== cur.status || (orig.reasoning || '').trim() !== (cur.reasoning || '').trim();
    });
    if (gatesChanged) mod = true;

    const checkAgent = conversationType !== 'bot' || parameters?.__agent_parameters || activeTab === 'agent';
    if (checkAgent) {
      const paramOrderToUse = isV4 ? PARAM_ORDER : V3_PARAM_ORDER;
      for (const pascal of paramOrderToUse) {
        const orig = initAgentParams()[pascal];
        if (orig) {
          const cur  = agentParamState[pascal];
          if (cur && (cur.score !== orig.score || (cur.reasoning ?? '').trim() !== (orig.reasoning ?? '').trim())) mod = true;
        }
      }
    }
    const checkBot = isHybrid || isBotChat || parameters?.__bot_parameters || activeTab === 'bot';
    if (checkBot) {
      for (const pascal of BOT_PARAM_ORDER) {
        const orig = initBotParams()[pascal];
        const cur  = botParamState[pascal];
        if (cur && (cur.score !== orig.score || (cur.reasoning ?? '').trim() !== (orig.reasoning ?? '').trim())) mod = true;
      }
    }
    return mod;
  })();

  const primaryLabel = mode === 'resolve'
    ? (isModified ? 'Override & Resolve' : 'Resolve')
    : 'Submit Evaluation Override';


  // Fetch transcript on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/quality/transcript?chatId=${encodeURIComponent(chatId)}`);
        if (!res.ok) throw new Error('Failed');
        const data = await res.json();
        if (!cancelled) {
          setTranscript(Array.isArray(data) ? data : (data.timedMessages ?? data.messages ?? []));
          setCallRecordings(data.callRecordings || []);
        }
      } catch {
        if (!cancelled) {
          setTranscript([]);
          setCallRecordings([]);
        }
      } finally {
        if (!cancelled) setTxLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [chatId]);

  // Fetch history lazily when user opens the panel
  function loadHistory() {
    if (history !== null || historyLoading) return;
    setHistoryLoading(true);
    fetch(`/api/quality/history?chatId=${encodeURIComponent(chatId)}`)
      .then(r => r.json())
      .then(d => setHistory(d.history ?? []))
      .catch(() => setHistory([]))
      .finally(() => setHistoryLoading(false));
  }

  // Update a single param
  function setScore(pascal: string, score: number | null) {
    if (activeTab === 'bot') setBotParamState(prev => ({ ...prev, [pascal]: { ...prev[pascal], score } }));
    else setAgentParamState(prev => ({ ...prev, [pascal]: { ...prev[pascal], score } }));
  }
  function setReasoning(pascal: string, reasoning: string) {
    if (activeTab === 'bot') setBotParamState(prev => ({ ...prev, [pascal]: { ...prev[pascal], reasoning } }));
    else setAgentParamState(prev => ({ ...prev, [pascal]: { ...prev[pascal], reasoning } }));
  }

  // Reset to original
  function reset() {
    setAgentParamState(initAgentParams());
    setBotParamState(initBotParams());
    setGateState(initialGateState);
    setSubmitErr('');
  }

  // Submit evaluation
  async function submit() {
    if (isQA && !isReadOnly && !auditValid) {
      setIsAiAuditOpen(true);
      setSubmitErr('Please select AI Accurate, or AI Needs Correction with at least one reason, before submitting.');
      return;
    }
    let noteToUse = noteText.trim();
    if (mode === 'resolve' && !noteToUse) {
      const promptNote = prompt('Enter a resolution note explaining the decision for Agent & TL:');
      if (promptNote === null) return; // User cancelled prompt
      noteToUse = promptNote.trim();
      if (noteToUse) setNoteText(noteToUse);
    }

    setSubmitting(true);
    setSubmitErr('');
    try {
      const action = mode === 'resolve' ? 'resolve'
        : (isModified ? 'override' : 'submit');

      const body: any = { action, flagId };
      if (noteToUse) body.note = noteToUse;

      if (isModified || needsKbUpdate !== initialNeedsKbUpdate || needsKbUpdate) {
        const params: Record<string, any> = {};
        
        const checkAgent = conversationType !== 'bot' || parameters?.__agent_parameters || activeTab === 'agent';
        if (checkAgent) {
          const paramOrderToUse = isV4 ? PARAM_ORDER : V3_PARAM_ORDER;
          for (const pascal of paramOrderToUse) {
            const dbKey = PASCAL_TO_DB[pascal] || pascal;
            if (agentParamState[pascal]) {
              params[dbKey] = { score: agentParamState[pascal].score, reasoning: agentParamState[pascal].reasoning };
            }
          }
        }
        
        const checkBot = isHybrid || isBotChat || parameters?.__bot_parameters || activeTab === 'bot';
        if (checkBot) {
          const botParams: Record<string, { score: number | null; reasoning: string }> = {};
          for (const pascal of BOT_PARAM_ORDER) {
            const dbKey = PASCAL_TO_DB[pascal] || pascal;
            botParams[dbKey] = { score: botParamState[pascal].score, reasoning: botParamState[pascal].reasoning };
          }
          if (isBotChat && !parameters?.__agent_parameters) {
            Object.assign(params, botParams);
          } else {
            params['__bot_parameters'] = botParams as any;
          }
        }
        
        params['__needs_kb_update'] = { score: needsKbUpdate, reasoning: kbComment.trim() || noteToUse || '' } as any;

        // Include __gates
        const gatesPayload: Record<string, any> = {
          ...(gatesData || {}),
          G1_no_advice: {
            status: gateState['G1_no_advice']?.status || 'pass',
            reasoning: gateState['G1_no_advice']?.reasoning || '',
            evidence: gateState['G1_no_advice']?.reasoning ? [{ note: gateState['G1_no_advice'].reasoning }] : (gatesData?.G1_no_advice?.evidence || []),
          },
          G2_no_fabrication: {
            status: gateState['G2_no_fabrication']?.status || 'pass',
            reasoning: gateState['G2_no_fabrication']?.reasoning || '',
            evidence: gateState['G2_no_fabrication']?.reasoning ? [{ note: gateState['G2_no_fabrication'].reasoning }] : (gatesData?.G2_no_fabrication?.evidence || []),
          },
          G3_identity_first: {
            status: gateState['G3_identity_first']?.status || 'pass',
            reasoning: gateState['G3_identity_first']?.reasoning || '',
            evidence: gateState['G3_identity_first']?.reasoning ? [{ note: gateState['G3_identity_first'].reasoning }] : (gatesData?.G3_identity_first?.evidence || []),
          },
          gate_result: overallGateResult,
          chat_gate_result: overallGateResult,
        };
        params['__gates'] = gatesPayload;

        const rawExistingBreaches: any[] = [
          ...(Array.isArray((parameters as any)?.__breaches) ? (parameters as any).__breaches : []),
          ...(Array.isArray((parameters as any)?.breaches) ? (parameters as any).breaches : []),
        ];
        const survivingBreaches = overallGateResult === 'PASS' ? [] : rawExistingBreaches.filter(b => {
          const t = typeof b === 'string'
            ? b.toLowerCase()
            : ((b.type || '') + ' ' + (b.breach_type || '') + ' ' + (b.category || '') + ' ' + (b.note || '') + ' ' + (b.why || '')).toLowerCase();
          const isG1 = t.includes('advice') || t.includes('advisory') || t.includes('guarantee') || t.includes('return') || t.includes('tax') || t.includes('invest');
          const isG2 = t.includes('fabricat') || t.includes('mislead') || t.includes('fact') || t.includes('false') || t.includes('inaccurat');
          const isG3 = t.includes('data') || t.includes('identity') || t.includes('privacy') || t.includes('kyc') || t.includes('statement') || t.includes('slack') || t.includes('sheet');
          if (isG1 && gateState['G1_no_advice']?.status === 'pass') return false;
          if (isG2 && gateState['G2_no_fabrication']?.status === 'pass') return false;
          if (isG3 && gateState['G3_identity_first']?.status === 'pass') return false;
          return true;
        });
        params['__breaches'] = survivingBreaches;
        params['breaches'] = survivingBreaches;

        body.parameters = params;
      }

      const res = await fetch(`/api/cx/qa/review/${encodeURIComponent(chatId)}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? 'Failed');
      onDone();
    } catch (e: any) {
      setSubmitErr(e.message ?? 'Submit failed');
    } finally {
      setSubmitting(false);
    }
  }

  // ── Date formatting ───────────────────────────────────────────────────────
  function fmtDate(iso: string) {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatTranscriptDate(ts?: string | number | null): string {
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

  // ── Transcript helpers ────────────────────────────────────────────────────
  const BOT_NAMES  = new Set(['bot', 'myra', 'wint bot', 'wintbot', 'robylon', 'robylon ai']);
  const USER_NAMES = new Set(['user', 'customer', 'visitor']);
  function senderType(s: string): 'user' | 'bot' | 'agent' | 'system' | 'internal_note' {
    const sl = (s || '').toLowerCase();
    if (sl === 'private note' || sl === 'internal note') return 'internal_note';
    if (sl === 'system' || sl === 'activity') return 'system';
    if (USER_NAMES.has(sl))  return 'user';
    if (BOT_NAMES.has(sl))   return 'bot';
    return 'agent';
  }

  // ── Styles ────────────────────────────────────────────────────────────────
  const td: React.CSSProperties = {
    padding: 0, borderBottom: '1px solid var(--qa-border)',
    background: 'var(--qa-gray-50)',
  };
  const panelWrap: React.CSSProperties = {
    width: inset ? 'auto' : '100%', maxWidth: '100%',
    border: '1px solid var(--qa-border)', borderRadius: 8,
    background: 'var(--qa-card)',
    margin: inset ? '16px 20px' : '16px auto', boxSizing: 'border-box',
  };

  return (
    <tr className="eval-panel-row">
      <td colSpan={colSpan} className="eval-panel-cell" style={{ ...td, maxWidth: 0, overflow: 'hidden' }}>
        {expanded && <ExpandBackdrop onClick={() => setExpanded(false)} />}
        <div className={`eval-wrap${expanded ? ' is-expanded' : ''}`} style={panelWrap}>

          {/* ── TRANSCRIPT ── */}
          <div className="eval-pane">
            {/* Right header */}
            <div style={{
              padding: '0 12px', borderBottom: '1px solid var(--qa-border)',
              display: 'flex', alignItems: 'center', gap: 6, height: 52, flexShrink: 0,
              minWidth: 0, overflow: 'hidden',
            }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)', marginRight: 4, flexShrink: 0 }}>Transcript</span>
              {/* History toggle */}
              <button
                onClick={() => {
                  const next = !historyOpen;
                  setHistoryOpen(next);
                  if (next) loadHistory();
                }}
                title="Previous conversations"
                style={{
                  height: 28, padding: '0 10px', border: '1px solid var(--qa-border)', borderRadius: 8,
                  background: historyOpen ? 'var(--ink)' : 'var(--qa-card)',
                  color: historyOpen ? 'var(--ink-fg)' : 'var(--qa-text-2)',
                  cursor: 'pointer', fontSize: 12, fontFamily: 'inherit',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 3h18v4H3z"/><path d="M3 9h18v4H3z"/><path d="M3 15h10v4H3z"/>
                </svg>
                History
              </button>
              <ExpandToggle expanded={expanded} onToggle={() => setExpanded(e => !e)} />
              {/* Reset button (only for editing modes) */}
              {!isReadOnly && (
                <button onClick={reset} title="Reset to original" style={{
                  width: 28, height: 28, border: '1px solid var(--qa-border)', borderRadius: 8,
                  background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>
                  </svg>
                </button>
              )}
              {/* Disputed params — truncates so it never pushes the action buttons off */}
              <div style={{
                flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8,
                overflow: 'hidden', whiteSpace: 'nowrap',
              }}>
                {dispute && dispute.challengedParams.length > 0 && (
                  <>
                    <span style={{
                      height: 18, padding: '0 7px', borderRadius: 999, flexShrink: 0,
                      background: 'var(--ink)', color: 'var(--ink-fg)',
                      fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
                      letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center',
                    }}>
                      {dispute.raisedBy} disputed
                    </span>
                    <span
                      title={dispute.challengedParams.map(d => formatParamLabel(d.param) || d.param).join(' · ')}
                      style={{ fontSize: 12, fontWeight: 600, color: 'var(--qa-text)', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    >
                      {dispute.challengedParams.map(d => formatParamLabel(d.param) || d.param).join(' · ')}
                    </span>

                  </>
                )}
              </div>
              {allowOverride && userRole === 'tl' && mode === 'view' && !overriding && (
                <button type="button" onClick={() => setOverriding(true)} style={{ height: 28, padding: '0 10px', borderRadius: 6, fontFamily: 'inherit', fontSize: 12, fontWeight: 500, border: '1px solid var(--qa-border)', background: 'var(--qa-card)', color: 'var(--qa-text)', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  Override scores
                </button>
              )}
              {/* Raise dispute button for TL */}
              {allowRaiseDispute && mode === 'view' && (
                disputeDone ? (
                  <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 600, padding: '0 8px' }}>
                    ✓ Dispute Sent to QA
                  </span>
                ) : !disputing ? (
                  <button
                    onClick={() => setDisputing(true)}
                    style={{
                      height: 32, padding: '0 12px', borderRadius: 8,
                      fontFamily: 'inherit', fontSize: 12, fontWeight: 500,
                      border: '1px solid var(--qa-border)', background: 'var(--qa-card)',
                      color: 'var(--qa-text)', cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>
                    </svg>
                    Raise Dispute to QA
                  </button>
                ) : null
              )}
            </div>

            {/* History panel */}
            {historyOpen && (
              <div style={{ borderBottom: '1px solid var(--qa-border)', flexShrink: 0, maxHeight: 180, overflowY: 'auto' }}>
                {historyLoading ? (
                  <div style={{ padding: '12px 16px', fontSize: 13, color: 'var(--qa-text-3)' }}>Loading history…</div>
                ) : !history?.length ? (
                  <div style={{ padding: '12px 16px', fontSize: 13, color: 'var(--qa-text-3)' }}>No previous conversations found</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: 'var(--qa-gray-50)' }}>
                        {['Date', 'Chat ID', 'Agent', 'Disposition', 'IQS', 'CSAT'].map(h => (
                          <th key={h} style={{ padding: '6px 12px', textAlign: 'left', color: 'var(--qa-text-3)', fontWeight: 500, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h, i) => (
                        <tr key={i} style={{ borderTop: '1px solid var(--qa-border-sub)' }}>
                          <td style={{ padding: '6px 12px', color: 'var(--qa-text-2)', whiteSpace: 'nowrap' }}>{h.date}</td>
                          <td style={{ padding: '6px 12px', fontFamily: 'ui-monospace, monospace' }}>
                            {h.chatId && /^\d+$/.test(h.chatId.trim()) ? (
                              <TicketLinkButton id={h.chatId} label={h.chatId} />
                            ) : (
                              h.chatId
                            )}
                          </td>
                          <td style={{ padding: '6px 12px', color: 'var(--qa-text)' }}>{h.agentName}</td>
                          <td style={{ padding: '6px 12px', color: 'var(--qa-text-2)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.disposition}</td>
                          <td style={{ padding: '6px 12px' }}>
                            {h.iqs != null ? (
                              <span style={{
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                minWidth: 30, height: 18, borderRadius: 4, fontSize: 11,
                                fontFamily: 'ui-monospace, monospace',
                                background: 'var(--qa-fill-light)', color: 'var(--qa-text-2)',
                                border: '1px solid var(--qa-border)',
                              }}>{h.iqs}</span>
                            ) : <span style={{ color: 'var(--qa-text-3)' }}>—</span>}
                          </td>
                          <td style={{ padding: '6px 12px' }}>
                            <CsatPill value={h.csat} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Transcript */}
            <div className="eval-scroll-t" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '16px 14px', display: 'flex', flexDirection: 'column', gap: 0, minWidth: 0 }}>
              {txLoading ? (
                <div style={{ color: 'var(--qa-text-3)', fontSize: 13, textAlign: 'center', marginTop: 40 }}>
                  Loading transcript…
                </div>
              ) : (!transcript?.length && !callRecordings?.length) ? (
                <div style={{ color: 'var(--qa-text-3)', fontSize: 13, textAlign: 'center', marginTop: 40 }}>
                  No transcript available
                </div>
              ) : (
                (() => {
                  // Merge messages and calls chronologically
                  const items = [
                    ...(transcript || []).map(m => ({
                      type: 'message' as const,
                      timestamp: m.timestamp,
                      time: m.timestamp ? new Date(m.timestamp).getTime() : 0,
                      data: m,
                    })),
                    ...(callRecordings || []).map(c => ({
                      type: 'call' as const,
                      timestamp: c.calledAt,
                      time: c.calledAt ? new Date(c.calledAt).getTime() : 0,
                      data: c,
                    })),
                  ];

                  // Sort by time ascending
                  items.sort((a, b) => a.time - b.time);

                  return items.map((item, idx) => {
                    if (item.type === 'call') {
                      const rec = item.data;
                      return (
                        <div key={`call-${rec.id}`} className="my-4 shrink-0 text-left" style={{ width: '100%' }}>
                          <CallTranscriptCard
                            rec={{
                              id: rec.id,
                              label: `Call #${rec.id} (${rec.language || 'English'})`,
                              calledAt: rec.calledAt,
                              durationSeconds: rec.durationSeconds,
                              recordingUrl: rec.recordingUrl,
                              segments: rec.segments || [],
                              interruptionCount: rec.interruptionCount || 0,
                              deadAirCount: rec.deadAirCount || 0,
                              endReason: rec.endReason,
                            }}
                            index={idx}
                          />
                        </div>
                      );
                    }

                    const msg = item.data;
                    const type = isActivityEvent(msg.sender_type ?? msg.sender, msg.content) ? 'system' : senderType(msg.sender_type ?? msg.sender);
                    
                    // Determine gap based on previous item
                    let gap = 16;
                    if (idx > 0) {
                      const prevItem = items[idx - 1];
                      if (prevItem.type === 'message') {
                        const prevType = isActivityEvent(prevItem.data.sender_type ?? prevItem.data.sender, prevItem.data.content) ? 'system' : senderType(prevItem.data.sender_type ?? prevItem.data.sender);
                        gap = prevType === type ? 8 : 16;
                      }
                    }

                    if (type === 'system') {
                      const systemTime = msg.timestamp
                        ? '  •  ' + formatTranscriptDate(msg.timestamp)
                        : '';
                      return (
                        <div key={idx} style={{ marginTop: gap + 'px', textAlign: 'center' }}>
                          <div style={{
                            background: 'var(--qa-gray-50)', border: '1px solid var(--qa-border-sub)',
                            borderRadius: 8, fontSize: 12, fontStyle: 'italic',
                            color: 'var(--qa-text-2)', padding: '8px 14px', display: 'inline-block',
                            maxWidth: '90%', lineHeight: 1.5,
                            wordBreak: 'break-word', overflowWrap: 'anywhere',
                          }}>
                            {msg.content}{systemTime}
                          </div>
                        </div>
                      );
                    }

                    if (type === 'internal_note') {
                      const noteTime = msg.timestamp ? ' · ' + formatTranscriptDate(msg.timestamp) : '';
                      const noteText = String(msg.content ?? '');
                      return (
                        <details key={idx} className="eval-note">
                          <summary>
                            <span style={{ flexShrink: 0 }}>Robylon AI note{noteTime}</span>
                            <span className="preview">{maskText(noteText)}</span>
                          </summary>
                          <pre>{renderMasked(noteText)}</pre>
                        </details>
                      );
                    }

                    const isRight = type === 'agent' || type === 'bot';
                    const label   = (msg.sender_name ?? msg.sender) + (msg.timestamp
                      ? ' · ' + formatTranscriptDate(msg.timestamp)
                      : '');
                    return (
                      <div key={idx} style={{
                        marginTop: gap + 'px',
                        display: 'flex', flexDirection: 'column',
                        maxWidth: '76%', minWidth: 0,
                        alignSelf: isRight ? 'flex-end' : 'flex-start',
                        alignItems: isRight ? 'flex-end' : 'flex-start',
                        wordBreak: 'break-word', overflowWrap: 'anywhere',
                      }}>
                        <span style={{ fontSize: 11, color: 'var(--qa-text-3)', marginBottom: 4 }}>{label}</span>
                        <div style={{
                          padding: '10px 16px', borderRadius: 18, fontSize: 13, lineHeight: 1.5,
                          wordBreak: 'break-word', overflowWrap: 'anywhere',
                          ...(isRight ? { background: 'var(--tx-agent-bg)', color: 'var(--tx-agent-fg)' }
                            : { background: 'var(--tx-cust-bg)', color: 'var(--tx-cust-fg)' }),
                        }}>
                          {renderContentWithLinks(msg.content, type === 'agent')}
                        </div>
                      </div>
                    );
                  });
                })()
              )}
            </div>
          </div>

          {/* ── SCORING ── */}
          <div className="eval-pane">
            {/* Head */}
            <div style={{ padding: 16, borderBottom: '1px solid var(--qa-border)', flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <ScoreRing score={shownIqs} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {agentName}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--qa-text-3)', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: '0 8px' }}>
                    <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)' }}>{chatId}</span>
                    <span>·</span>
                    <span>{fmtDate(closedAt)}</span>
                    <span>·</span>
                    <span>{disposition}</span>
                    {mobileNumber && (
                      <>
                        <span>·</span>
                        <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)' }}>{mobileNumber}</span>
                      </>
                    )}
                    {dispute && (
                      <>
                        <span>·</span>
                        <span style={{ fontWeight: 500, color: 'var(--qa-text)' }}>
                          Disputed by {dispute.raisedBy} ({dispute.raisedByName})
                        </span>
                        <span style={{
                          fontSize: 10, fontWeight: 700,
                          background: disputeTarget.badgeBg, color: disputeTarget.badgeText,
                          border: `1px solid ${disputeTarget.badgeBorder}`,
                          borderRadius: 4, padding: '1px 6px', marginLeft: 4,
                          display: 'inline-block', verticalAlign: 'middle',
                        }}>
                          {disputeTarget.label}
                        </span>
                      </>
                    )}
                    {mode === 'view' && reviewedBy && (
                      <>
                        <span>·</span>
                        <span>Reviewed by <strong style={{ color: 'var(--qa-text)' }}>{reviewedBy}</strong></span>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button" onClick={onClose} aria-label="Close evaluation" title="Close"
                  style={{
                    marginLeft: 'auto', alignSelf: 'flex-start', flexShrink: 0,
                    width: 28, height: 28, border: '1px solid var(--qa-border)', borderRadius: 8,
                    background: 'var(--qa-card)', color: 'var(--qa-text-2)', cursor: 'pointer',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>

            </div>



            {/* Param list */}
            {showTabs ? (
              <div role="tablist" style={{ display: 'flex', gap: 4, padding: '8px 16px 0', borderBottom: '1px solid var(--qa-border)' }}>
                <button type="button" role="tab" aria-selected={activeTab === 'agent'} className="eval-rtab" onClick={() => setActiveTab('agent')}>
                  Agent Parameters
                </button>
                <button type="button" role="tab" aria-selected={activeTab === 'bot'} className="eval-rtab" onClick={() => setActiveTab('bot')}>
                  Bot Parameters
                </button>
              </div>
            ) : (
              <div style={{
                fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em',
                color: 'var(--qa-text-3)', padding: '16px 16px 4px',
              }}>
                Parameter Scores
              </div>
            )}
            <div className="eval-scroll-r" style={{ flex: 1, overflowY: 'auto' }}>
              {isQA && !isReadOnly && (
                <AiEvaluationAuditBox
                  type="chat"
                  id={chatId}
                  open={isAiAuditOpen}
                  onOpenChange={setIsAiAuditOpen}
                  onSelectionChange={setAuditSelection}
                  onValidChange={setAuditValid}
                  style={{ margin: '12px 16px 0' }}
                />
              )}
              {/* Compliance Gates (collapsible, hidden by default) */}
              <div
                style={{
                  margin: '12px 16px',
                  borderRadius: 8,
                  border: '1px solid var(--qa-border, #e5e7eb)',
                  background: 'var(--qa-card, #ffffff)',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => setIsComplianceOpen((prev) => !prev)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: isComplianceOpen ? 'var(--qa-fill-light, #f9fafb)' : 'var(--qa-card, #ffffff)',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#4b5563"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        transform: isComplianceOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                    <h4 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #111827)' }}>
                      Compliance Gates
                    </h4>
                    {!gateFail && Object.values(gateState).some(g => g.status !== 'fail' && (g.hasBorderline || g.reasoning?.includes('Borderline:'))) && (
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 600,
                          background: '#fef3c7',
                          color: '#92400e',
                          border: '1px solid #f59e0b',
                        }}
                      >
                        Needs Manual Check (Borderline)
                      </span>
                    )}
                  </div>
                  <span className={`eval-chip ${gateFail ? 'fail' : 'pass'}`}>
                    {gateFail ? 'BREACHED' : 'PASS'}
                  </span>
                </button>

                {isComplianceOpen && (
                  <div className={`eval-gates${gateFail ? ' failed' : ''}`} style={{ borderTop: '1px solid var(--qa-border, #e5e7eb)', margin: 0, borderRadius: 0 }}>
                    {COMPLIANCE_GATES_LIST.map(g => {
                      const gItem = gateState[g.key] || { status: 'pass', reasoning: '' };
                      return (
                        <div key={g.key} className="eval-gate">
                          <div style={{ minWidth: 0 }}>
                            <b>{g.shortLabel}</b>
                            <small>{g.label.split('(')[1]?.replace(')', '') || g.label}</small>
                            {(gItem.hasBorderline || gItem.reasoning?.includes('Borderline:')) && gItem.status !== 'fail' && (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginLeft: 8,
                                  padding: '2px 8px',
                                  borderRadius: 999,
                                  fontSize: 11,
                                  fontWeight: 600,
                                  background: '#fef3c7',
                                  color: '#92400e',
                                  border: '1px solid #f59e0b',
                                }}
                              >
                                Needs Manual Check (Borderline)
                              </span>
                            )}
                          </div>
                          <div className="eval-seg gate" role="group" aria-label={`${g.shortLabel} result`}>
                            {([
                              { label: 'Pass', val: 'pass' as const },
                              { label: 'Breach', val: 'fail' as const },
                              { label: 'NA', val: 'not_applicable' as const },
                            ]).map(opt => (
                              <button
                                key={opt.val} type="button" data-v={opt.val}
                                aria-pressed={gItem.status === opt.val}
                                disabled={isReadOnly || roleLoading}
                                onClick={() => !(isReadOnly || roleLoading) && handleGateStatusChange(g.key, opt.val)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {/* Reason for compliance gate (shown for breach, or borderline/manual check for QA & TL) */}
                          {(gItem.status === 'fail' || gItem.hasBorderline || gItem.reasoning?.includes('Borderline:')) && (
                            (isReadOnly || roleLoading) ? (
                              gItem.reasoning ? (
                                <div className="eval-gate-extra eval-reason" style={gItem.status !== 'fail' ? { background: '#fffbeb', borderColor: '#f59e0b', color: '#92400e' } : undefined}>
                                  <strong>{gItem.status === 'fail' ? 'Reason: ' : 'Manual Check (Borderline): '}</strong>{gItem.reasoning}
                                </div>
                              ) : null
                            ) : (
                              <div className="eval-gate-extra">
                                <div className="eval-reason-label" style={gItem.status !== 'fail' ? { color: '#92400e' } : undefined}>
                                  {gItem.status === 'fail' ? 'Reason for Breach:' : 'Borderline — Needs Manual QA Check:'}
                                </div>
                                <AutoTextarea
                                  className="eval-reason-input"
                                  value={gItem.reasoning}
                                  onChange={e => handleGateReasoningChange(g.key, e.target.value)}
                                  placeholder="Specify reason / citation for this compliance breach…"
                                  rows={2}
                                />
                              </div>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Parameters (collapsible, hidden by default) */}
              <div
                style={{
                  margin: '0 16px 12px',
                  borderRadius: 8,
                  border: '1px solid var(--qa-border, #e5e7eb)',
                  background: 'var(--qa-card, #ffffff)',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => setIsParametersOpen((prev) => !prev)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: isParametersOpen ? 'var(--qa-fill-light, #f9fafb)' : 'var(--qa-card, #ffffff)',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#4b5563"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{
                        transform: isParametersOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                    <h4 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #111827)' }}>
                      Parameters
                    </h4>
                  </div>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-800 border border-gray-200">
                    {shownIqs != null ? `IQS ${shownIqs}%` : `${activeParamOrder.length} Parameters`}
                  </span>
                </button>

                {isParametersOpen && (
                  <div style={{ borderTop: '1px solid var(--qa-border, #e5e7eb)' }}>
                    {activeParamOrder.map(pascal => {
                const st       = currentParamState[pascal];
                const pickKey  = `${activeTab}:${pascal}`;
                const disputed = (dispute?.challengedParams ?? []).find(c =>
                  c.param === pickKey || (activeTab === 'agent' && c.param === pascal) || c.param.toLowerCase() === pickKey.toLowerCase()
                );
                const paramReadOnly = aiLocked;
                const scoreLocked = isReadOnly || roleLoading;
                return (
                  <div key={pascal} style={{
                    padding: '14px 16px',
                    borderBottom: '1px solid var(--qa-border-sub)',
                    ...(disputed ? {
                      background: 'var(--qa-gray-50)',
                      boxShadow: 'inset 3px 0 0 var(--qa-gray-700)',
                    } : {}),
                  }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
                      {disputing && (
                        <input
                          type="checkbox"
                          checked={disputePicks.has(pascal)}
                          onChange={() => toggleDisputePick(pascal)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: 'var(--qa-gray-700)' }}
                        />
                      )}
                      <span style={{ fontSize: 13, fontWeight: 500, flex: 1, minWidth: 0 }}>
                        {activeParamNames[pascal]}<span className="eval-weight">{pctLabel(pascal)}</span>
                        {disputed && (
                          <span style={{
                            marginLeft: 8, height: 18, padding: '0 7px', borderRadius: 999,
                            background: 'var(--ink)', color: 'var(--ink-fg)',
                            fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
                            letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center',
                            verticalAlign: 'middle',
                          }}>
                            {dispute?.raisedBy} disputes
                          </span>
                        )}
                      </span>
                      {/* Yes / Half / No / NA */}
                      <div className="eval-seg" role="group" aria-label={`${activeParamNames[pascal]} score`}>
                        {([1.0, 0.5, 0.0, null] as const).map((val, i) => {
                          const label = val === 1.0 ? 'Yes' : val === 0.5 ? 'Half' : val === 0.0 ? 'No' : 'NA';
                          return (
                            <button key={i} type="button" aria-pressed={st.score === val} disabled={scoreLocked} onClick={() => !scoreLocked && setScore(pascal, val)}>
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Reasoning */}
                    {(st.reasoning || !paramReadOnly) && (
                      <AutoTextarea
                        value={st.reasoning}
                        onChange={e => !paramReadOnly && setReasoning(pascal, e.target.value)}
                        readOnly={paramReadOnly}
                        placeholder={paramReadOnly ? '' : 'Add reasoning…'}
                        rows={st.reasoning ? undefined : 1}
                        style={{
                          marginTop: 8, width: '100%', resize: paramReadOnly ? 'none' : 'vertical',
                          border: '1px solid transparent', borderRadius: 6,
                          padding: '6px 8px', fontSize: 12, color: 'var(--qa-text-2)',
                          lineHeight: 1.5, fontFamily: 'inherit',
                          background: 'transparent', outline: 'none',
                          transition: 'background 0.12s, border-color 0.12s',
                          cursor: paramReadOnly ? 'default' : 'text',
                        }}
                        onFocus={e => {
                          if (!paramReadOnly) {
                            e.target.style.background = 'var(--qa-card)';
                            e.target.style.borderColor = 'var(--qa-text)';
                          }
                        }}
                        onBlur={e => {
                          e.target.style.background = 'transparent';
                          e.target.style.borderColor = 'transparent';
                        }}
                      />
                    )}

                    {/* Dispute claim */}
                    {disputed && (
                      <div style={{
                        marginTop: 8, fontSize: 12, color: 'var(--qa-text-2)',
                        background: 'var(--qa-card)', border: '1px solid var(--qa-border)',
                        borderRadius: 6, padding: '8px 10px', lineHeight: 1.5,
                      }}>
                        <div style={{
                          height: 18, padding: '0 7px', borderRadius: 999,
                          background: 'var(--ink)', color: 'var(--ink-fg)',
                          fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
                          letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center',
                          marginBottom: 4,
                        }}>
                          {dispute?.raisedBy} note
                        </div>
                        <div>{disputed.note}</div>
                      </div>
                    )}
                  </div>
                );
              })}
                  </div>
                )}
              </div>

              {/* Submit evaluation override button placed directly below Parameters */}
              <div style={{ margin: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {submitErr && <div className="eval-foot-err" role="alert">{submitErr}</div>}
                {canMarkKb && (
                  <>
                    <label className="eval-kb">
                      <input type="checkbox" checked={needsKbUpdate} onChange={e => setNeedsKbUpdate(e.target.checked)} />
                      Mark for KB change
                    </label>
                    {needsKbUpdate && (
                      <input
                        type="text" className="eval-kb-comment" placeholder="Comment on KB update needed..."
                        value={kbComment} onChange={e => setKbComment(e.target.value)}
                      />
                    )}
                  </>
                )}
                {(mode === 'submit' || mode === 'resolve' || isModified || needsKbUpdate !== initialNeedsKbUpdate) && (
                  <button
                    type="button"
                    className="eval-submit"
                    onClick={submit}
                    disabled={submitting || (isQA && !isReadOnly && !auditValid)}
                    style={{
                      width: '100%',
                      opacity: submitting || (isQA && !isReadOnly && !auditValid) ? 0.45 : 1,
                      cursor: submitting || (isQA && !isReadOnly && !auditValid) ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {submitting ? 'Saving…' : gateFail && mode === 'submit' ? 'Submit Evaluation Override' : primaryLabel}
                  </button>
                )}
              </div>
            </div>

            {/* Dispute composer for TL */}
            {disputing && (
              <div style={{ padding: '12px 16px', borderTop: '1px solid var(--qa-border)', background: 'var(--qa-gray-50)', flexShrink: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)', marginBottom: 6 }}>
                  Reason for Dispute (QA Review)
                </div>
                <AutoTextarea
                  value={disputeReason}
                  onChange={e => setDisputeReason(e.target.value)}
                  placeholder="Explain why you disagree with the score on selected parameters…"
                  rows={3}
                  style={{
                    width: '100%', resize: 'vertical',
                    border: '1px solid var(--qa-border)', borderRadius: 6,
                    padding: '6px 8px', fontSize: 12, color: 'var(--qa-text)',
                    lineHeight: 1.5, fontFamily: 'inherit',
                    background: 'var(--qa-card)', outline: 'none',
                  }}
                />
                {disputeError && (
                  <div style={{ fontSize: 12, color: '#b91c1c', marginTop: 6 }}>{disputeError}</div>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: 'var(--qa-text-3)', marginRight: 'auto' }}>
                    {disputePicks.size} parameter{disputePicks.size === 1 ? '' : 's'} selected
                  </span>
                  <button
                    onClick={() => { setDisputing(false); setDisputePicks(new Set()); setDisputeReason(''); setDisputeError(''); }}
                    style={{
                      height: 30, padding: '0 12px', borderRadius: 6, border: '1px solid var(--qa-border)',
                      background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 12, cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={submitTLDispute}
                    disabled={disputePicks.size === 0 || !disputeReason.trim() || disputeSubmitting}
                    style={{
                      height: 30, padding: '0 14px', borderRadius: 6, border: 'none',
                      background: 'var(--ink)', color: 'var(--ink-fg)', fontSize: 12, fontWeight: 500,
                      cursor: disputePicks.size === 0 || !disputeReason.trim() || disputeSubmitting ? 'not-allowed' : 'pointer',
                      opacity: disputePicks.size === 0 || !disputeReason.trim() || disputeSubmitting ? 0.6 : 1,
                    }}
                  >
                    {disputeSubmitting ? 'Sending to QA…' : 'Submit Dispute to QA'}
                  </button>
                </div>
              </div>
            )}


            {isReadOnly && reviewNote && (
              <div style={{ padding: '12px 16px', borderTop: '1px solid var(--qa-border-sub)', flexShrink: 0 }}>
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3)', marginBottom: 4 }}>
                  Review Note
                </div>
                <div style={{ fontSize: 12, color: 'var(--qa-text-2)', lineHeight: 1.5 }}>{reviewNote}</div>
              </div>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}
