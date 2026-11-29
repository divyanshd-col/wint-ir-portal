'use client';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { normalizeScore } from '@/lib/quality';
import { DisputeThread } from './DisputeThread';
import ScoreRing from './ScoreRing';
import TicketLinkButton from './TicketLinkButton';
import AutoTextarea from './AutoTextarea';

// Parameter weights for call IQS (v3.1 Spec)
const CALL_IQS_WEIGHTS: Record<string, number> = {
  P1: 20, // Factual correctness
  P2: 15, // All questions addressed
  P3: 15, // Expectation setting & follow-up specificity
  P5: 5,  // Call opening
  P6: 5,  // Call closing
  P7: 5,  // Pre-check, no repeat asks
  P8: 8,  // Simplifying & jargon
  P9: 9,  // Active listening & interruptions
  P10: 6, // Fillers & dead air
  P11: 12 // Energy, warmth, pace (audio)
};

// Canonical 11 PCG Call Quality Parameters across 3 Skill Groups
export const PCG_PARAM_GROUPS = [
  {
    group: 'Group 1: Process Skills',
    weight: '50%',
    params: [
      { key: 'CallOpening', num: 1, name: 'Call Opening', weight: 5, weightStr: '5%' },
      { key: 'CallClosing', num: 2, name: 'Call Closing', weight: 5, weightStr: '5%' },
      { key: 'TechnicalLegal', num: 3, name: 'Technically / Legally Correct', weight: 15, weightStr: '15%' },
      { key: 'AllQuestions', num: 4, name: 'All Questions Addressed', weight: 10, weightStr: '10%' },
      { key: 'Expectation', num: 5, name: 'Expectation Setting', weight: 10, weightStr: '10%' },
      { key: 'Process', num: 6, name: 'Process / Pre-check', weight: 5, weightStr: '5%' },
    ]
  },
  {
    group: 'Group 2: Communication Skills',
    weight: '30%',
    params: [
      { key: 'Grammar', num: 7, name: 'Vocabulary / Sentence Structure / Grammar / Pronunciations', weight: 10, weightStr: '10%' },
      { key: 'Fillers', num: 8, name: 'Fillers, Fumbling & Stammering / Speech Clarity / Avoid Dead Air', weight: 10, weightStr: '10%' },
      { key: 'EnergyTone', num: 9, name: 'Energy Level, Enthusiasm & Tone Modulation', weight: 10, weightStr: '10%' },
    ]
  },
  {
    group: 'Group 3: Customer Service Skills',
    weight: '20%',
    params: [
      { key: 'ActiveListening', num: 10, name: 'Active Listening, Interruptions & Empathy', weight: 10, weightStr: '10%' },
      { key: 'Simplifying', num: 11, name: 'Simplifying Answers', weight: 10, weightStr: '10%' },
    ]
  }
];

export const PCG_CALL_IQS_WEIGHTS: Record<string, number> = {
  CallOpening: 5,
  CallClosing: 5,
  TechnicalLegal: 15,
  AllQuestions: 10,
  Expectation: 10,
  Process: 5,
  Grammar: 10,
  Fillers: 10,
  EnergyTone: 10,
  ActiveListening: 10,
  Simplifying: 10,
};

export const PCG_PARAM_NAMES: Record<string, string> = {
  CallOpening: 'Call Opening',
  CallClosing: 'Call Closing',
  TechnicalLegal: 'Technically / Legally Correct',
  AllQuestions: 'All Questions Addressed',
  Expectation: 'Expectation Setting',
  Process: 'Process / Pre-check',
  Grammar: 'Vocabulary / Sentence Structure / Grammar / Pronunciations',
  Fillers: 'Fillers, Fumbling & Stammering / Speech Clarity / Avoid Dead Air',
  EnergyTone: 'Energy Level, Enthusiasm & Tone Modulation',
  ActiveListening: 'Active Listening, Interruptions & Empathy',
  Simplifying: 'Simplifying Answers',
};

export const PCG_PARAM_ALIASES: Record<string, string[]> = {
  CallOpening: ['CallOpening', 'call_opening', 'P1', 'P5', 'opening', 'CallOpening_reasoning', 'P1_opening'],
  CallClosing: ['CallClosing', 'call_closing', 'P2', 'P6', 'closing', 'CallClosing_reasoning', 'P2_closing'],
  TechnicalLegal: ['TechnicalLegal', 'TechnicallyLegal', 'technically_legally_correct', 'Technical', 'P1', 'P3', 'factual', 'TechnicalLegal_reasoning', 'P3_technical'],
  AllQuestions: ['AllQuestions', 'all_questions_addressed', 'questions', 'P2', 'P4', 'AllQuestions_reasoning', 'P4_questions'],
  Expectation: ['Expectation', 'expectation_setting', 'ExpectationSetting', 'P3', 'P5', 'Expectation_reasoning', 'P5_expectation'],
  Process: ['Process', 'process_precheck', 'PreCheck', 'P6', 'P7', 'Process_reasoning', 'P6_process'],
  Grammar: ['Grammar', 'vocabulary_grammar', 'grammar_pronunciation', 'P7', 'Sentences', 'Grammar_reasoning', 'P7_grammar'],
  Fillers: ['Fillers', 'fillers_dead_air', 'DeadAir', 'P8', 'P10', 'Fillers_reasoning', 'P8_fillers'],
  EnergyTone: ['EnergyTone', 'energy_tone', 'WarmthEnergy', 'Energy', 'P9', 'P11', 'EnergyTone_reasoning', 'P9_energy'],
  ActiveListening: ['ActiveListening', 'active_listening_empathy', 'ActiveListeningInterruptions', 'Empathy', 'P9', 'P10', 'ActiveListening_reasoning', 'P10_listening'],
  Simplifying: ['Simplifying', 'simplifying_answers', 'Jargon', 'P8', 'P11', 'Simplifying_reasoning', 'P11_simplifying'],
};

export interface CallEvalPanelProps {
  callId: string;
  chatId?: string | null;
  mobileNumber?: string | null;
  durationSeconds?: number | null;
  agentName: string;
  iqsScore: number | null;
  calledAt?: string | null;
  disposition?: string | null;
  gates?: any;
  iqsScores?: any;
  mode?: 'submit' | 'view' | 'review' | 'resolve';
  dispute?: any;
  allowRaiseDispute?: boolean;
  allowReevaluate?: boolean;
  onDisputeRaised?: () => void;
  onDone: () => void;
  onClose: () => void;
  colSpan?: number;
  initialSegments?: any[];
  initialRecordingUrl?: string | null;
  standalone?: boolean;
  hideShowChat?: boolean;
  isPcg?: boolean;
  sopTriggers?: any[];
  onOverrideSubmit?: (data: {
    callId: string;
    scores: Record<string, string>;
    reasoning: Record<string, string>;
    gates: any;
    callGateResult: string;
    note: string;
    iqsScore: number | null;
  }) => Promise<boolean | void> | void;
  onReevaluate?: (callId: string, revisedIqs: number) => void;
}

const PARAM_NAMES: Record<string, string> = {
  P1: 'Technically / Legally Correct (P1)',
  P2: 'All Questions Addressed (P2)',
  P3: 'Expectation Setting & Follow-up Specificity (P3)',
  P5: 'Call Opening (P5)',
  P6: 'Call Closing (P6)',
  P7: 'Pre-check, No Repeat Asks (P7)',
  P8: 'Simplifying & Jargon Handling (P8)',
  P9: 'Active Listening & Interruptions (P9)',
  P10: 'Fillers & Dead Air (P10)',
  P11: 'Energy, Warmth, & Pace (P11)'
};

function ScoreBadge({ score }: { score?: string | number | null | boolean }) {
  const norm = normalizeScore(score ?? null);
  return <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: norm.badgeBg, color: norm.badgeText }}>{norm.label}</span>;
}

const PARAM_ALIASES: Record<string, string[]> = {
  P1: ['P1', 'TechnicalLegal', 'Technical', 'factual', 'P1_factual'],
  P2: ['P2', 'AllQuestions', 'questions', 'P2_questions'],
  P3: ['P3', 'Expectation', 'ExpectationSetting', 'P3_expectation'],
  P5: ['P5', 'CallOpening', 'Opening', 'P5_opening'],
  P6: ['P6', 'CallClosing', 'Closing', 'P6_closing'],
  P7: ['P7', 'Process', 'PreCheck', 'P7_process'],
  P8: ['P8', 'Simplifying', 'Jargon', 'P8_simplifying'],
  P9: ['P9', 'ActiveListening', 'ActiveListeningInterruptions', 'P9_active_listening'],
  P10: ['P10', 'Fillers', 'DeadAir', 'FillersDeadAir', 'P10_fillers'],
  P11: ['P11', 'EnergyTone', 'Energy', 'EnergyWarmthPace', 'P11_energy'],
};

function normScoreVal(val: any): string {
  if (val === true || val === 2 || val === '2' || val === 'Yes' || val === 'yes' || val === 'PASS' || val === 'pass') return 'Yes';
  if (val === false || val === 0 || val === '0' || val === 'No' || val === 'no' || val === 'FAIL' || val === 'fail') return 'No';
  if (val === 1 || val === '1' || val === 0.5 || val === '0.5' || val === 'Part' || val === 'part' || val === 'Half' || val === 'half' || val === 'Partial' || val === 'partial') return 'Half';
  if (val === 'NA' || val === 'na' || val === null || val === undefined) return 'NA';
  return String(val);
}

function extractReasoning(ev: any): string {
  if (!ev) return '';
  if (typeof ev === 'string') return ev.trim();
  if (Array.isArray(ev)) {
    const parts = ev
      .map(item => {
        if (!item) return '';
        if (typeof item === 'string') return item.trim();
        const text = item.explanation || item.reasoning || item.note || item.why || item.reason || item.comment || item.text || item.quote || '';
        return typeof text === 'string' ? text.trim() : String(text);
      })
      .filter(Boolean);
    return parts.join(' • ');
  }
  if (typeof ev === 'object') {
    const text = ev.explanation || ev.reasoning || ev.note || ev.why || ev.reason || ev.comment || ev.text || ev.quote || '';
    return typeof text === 'string' ? text.trim() : String(text);
  }
  return String(ev).trim();
}

function resolveParamData(raw: any, pKey: string, aliasMap: Record<string, string[]> = PARAM_ALIASES): { score: string; reasoning: string } {
  if (!raw || typeof raw !== 'object') return { score: 'NA', reasoning: '' };
  const aliases = aliasMap[pKey] || [pKey];

  const scoresObj = raw.scores || (raw.__scores ? null : raw);
  const evidenceObj = raw.evidence || raw.reasoning || raw.parameters || {};

  // 1. Check scoresObj
  if (scoresObj && typeof scoresObj === 'object') {
    for (const alias of aliases) {
      if (scoresObj[alias] !== undefined) {
        const val = scoresObj[alias];
        if (typeof val === 'object' && val !== null) {
          const s = val.score !== undefined ? normScoreVal(val.score) : 'NA';
          const r = extractReasoning(val.reasoning || val.evidence || val.note || val.why || val.comment || val);
          return { score: s, reasoning: r };
        }
        const s = normScoreVal(val);
        const ev = evidenceObj[alias] || raw[`${alias}_reasoning`] || raw[`${alias}_evidence`] || raw[`${alias}_note`];
        const r = extractReasoning(ev);
        return { score: s, reasoning: r };
      }
    }
  }

  // 2. Check top level
  for (const alias of aliases) {
    if (raw[alias] !== undefined) {
      const val = raw[alias];
      if (typeof val === 'object' && val !== null) {
        const s = val.score !== undefined ? normScoreVal(val.score) : 'NA';
        const r = extractReasoning(val.reasoning || val.evidence || val.note || val.why || val.comment);
        return { score: s, reasoning: r };
      }
      const ev = evidenceObj[alias] || raw[`${alias}_reasoning`] || raw[`${alias}_evidence`];
      return { score: normScoreVal(val), reasoning: extractReasoning(ev) };
    }
  }

  return { score: 'NA', reasoning: '' };
}

export function calculateCallIqs(
  paramState: Record<string, { score: string; reasoning?: string }>,
  weights: Record<string, number> = CALL_IQS_WEIGHTS,
  disposition?: string | null
): number | null {
  if (disposition && disposition.toLowerCase().includes('junk')) {
    return null;
  }
  let earned = 0;
  let applicable = 0;
  for (const [param, weight] of Object.entries(weights)) {
    const item = paramState[param];
    if (!item) continue;
    const s: any = item.score;
    if (s === 'NA' || s === 'na' || s === null || s === undefined || s === '') continue;
    applicable += weight;
    let numericScore = 0;
    if (s === 'Yes' || s === 'yes' || s === '2' || s === 2 || s === 'PASS' || s === 'pass' || s === true) {
      numericScore = 2;
    } else if (s === 'Half' || s === 'half' || s === 'Part' || s === 'part' || s === 'Partial' || s === 'partial' || s === '1' || s === 1 || s === 0.5 || s === '0.5') {
      numericScore = 1;
    } else if (s === 'No' || s === 'no' || s === '0' || s === 0 || s === 'FAIL' || s === 'fail' || s === false) {
      numericScore = 0;
    } else {
      const parsed = parseFloat(String(s));
      numericScore = isNaN(parsed) ? 0 : parsed;
    }
    earned += weight * (numericScore / 2);
  }
  return applicable === 0 ? null : Math.round((earned / applicable) * 100);
}

const COMPLIANCE_GATES_LIST = [
  { key: 'G1_no_advice', label: 'G1: Advice (No Investment / Tax Advice)', shortLabel: 'G1 Advice' },
  { key: 'G2_no_fabrication', label: 'G2: Fabrication (No Fabricated Facts)', shortLabel: 'G2 Fabrication' },
  { key: 'G3_identity_first', label: 'G3: Identity (Identity Verified First)', shortLabel: 'G3 Identity' },
];

interface GateParamState {
  status: 'pass' | 'fail' | 'not_applicable';
  reasoning: string;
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

function resolveGateData(rawGates: any, gateKey: string, altKey?: string): GateParamState {
  if (!rawGates || typeof rawGates !== 'object') {
    return { status: 'pass', reasoning: '' };
  }
  const item = rawGates[gateKey] || (altKey ? rawGates[altKey] : undefined) || rawGates[gateKey.toLowerCase()] || rawGates[gateKey.split('_')[0]];
  if (!item) {
    // If rawGates has top-level status === 'FAIL' with reason (e.g. from PCG evaluation)
    const topStatus = String(rawGates.status || rawGates.verdict || '').toUpperCase();
    const reason = rawGates.reason || rawGates.compliance_reason || '';
    if (topStatus === 'FAIL' || topStatus === 'CRITICAL_FAIL' || rawGates.compliance_tripwire === true) {
      const lower = String(reason).toLowerCase();
      const isIdentity = lower.includes('identity') || lower.includes('verif') || lower.includes('otp');
      const isAdvice = lower.includes('advice') || lower.includes('tax') || lower.includes('guarantee') || lower.includes('assured') || lower.includes('promise') || lower.includes('fixed');
      const isFabrication = lower.includes('fabricat') || lower.includes('misrepresent') || lower.includes('ytm') || lower.includes('xirr') || lower.includes('return') || lower.includes('false');

      if (gateKey === 'G3_identity_first' && isIdentity) {
        return { status: 'fail', reasoning: reason };
      }
      if (gateKey === 'G1_no_advice' && isAdvice) {
        return { status: 'fail', reasoning: reason };
      }
      if (gateKey === 'G2_no_fabrication' && (isFabrication || (!isIdentity && !isAdvice))) {
        return { status: 'fail', reasoning: reason };
      }
    }
    return { status: 'pass', reasoning: '' };
  }

  let status: 'pass' | 'fail' | 'not_applicable' = 'pass';
  if (typeof item === 'object') {
    if (item.status === 'pass' || item.status === 'fail' || item.status === 'not_applicable') {
      status = item.status;
    } else if (item.status === 'FAIL' || item.status === 'breach' || item.status === 'BREACH' || item.verdict === 'FAIL') {
      status = 'fail';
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

  const reasoning = extractGateReasoning(item);
  return { status, reasoning };
}

function fmtDuration(secs: number | null | undefined): string {
  if (secs == null) return '—';
  const m = Math.floor(secs / 60), s = Math.floor(secs % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function CallEvalPanel({
  callId,
  chatId,
  mobileNumber,
  durationSeconds,
  agentName,
  iqsScore,
  calledAt,
  disposition,
  gates,
  iqsScores,
  mode = 'submit',
  dispute,
  allowRaiseDispute = false,
  allowReevaluate = false,
  onDisputeRaised,
  onDone = () => { },
  onClose,
  colSpan = 6,
  initialSegments,
  initialRecordingUrl,
  standalone = false,
  hideShowChat = false,
  isPcg = false,
  sopTriggers,
  onOverrideSubmit,
  onReevaluate,
}: CallEvalPanelProps) {
  const activeWeights = isPcg ? PCG_CALL_IQS_WEIGHTS : CALL_IQS_WEIGHTS;
  const activeNames = isPcg ? PCG_PARAM_NAMES : PARAM_NAMES;
  const activeAliases = isPcg ? PCG_PARAM_ALIASES : PARAM_ALIASES;

  const [segments, setSegments] = useState<any[]>(initialSegments || []);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(initialRecordingUrl || null);
  const [durationSecs, setDurationSecs] = useState<number | null>(durationSeconds ?? null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handlePlaybackRateChange = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };
  const [loading, setLoading] = useState(!initialSegments || initialSegments.length === 0);
  const [saving, setSaving] = useState(false);
  const [isReevaluating, setIsReevaluating] = useState(false);
  const [note, setNote] = useState(dispute?.reviewNote || '');
  const [currentGates, setCurrentGates] = useState<any>(gates || null);
  const [currentIqsScores, setCurrentIqsScores] = useState<any>(iqsScores || null);
  const [currentIqs, setCurrentIqs] = useState<number | null>(iqsScore != null && !isNaN(iqsScore) ? iqsScore : null);
  const [paramState, setParamState] = useState<Record<string, { score: string; reasoning: string }>>({});
  const [hasUserEditedParams, setHasUserEditedParams] = useState(false);

  // QA-only AI evaluation audit state (AI accurate vs. AI hallucinated)
  const { data: session } = useSession();
  const sessionUser = session?.user as any;
  const userRole = (sessionUser?.role || '').toLowerCase();
  const userEmail = (sessionUser?.email || '').toLowerCase();
  const userName = (sessionUser?.name || '').toLowerCase();
  const isQA =
    userRole === 'quality' ||
    userRole === 'admin' ||
    sessionUser?.isAdmin ||
    userEmail.includes('sindhu') ||
    userName.includes('sindhu') ||
    userEmail.includes('yashvi') ||
    userName.includes('yashvi');
  const showAiAudit = isQA && !isPcg;

  const [isAiAuditOpen, setIsAiAuditOpen] = useState(false);
  const [isComplianceOpen, setIsComplianceOpen] = useState(false);
  const [isParametersOpen, setIsParametersOpen] = useState(false);
  const [auditSelection, setAuditSelection] = useState<'accurate' | 'hallucinated' | null>(null);
  const [aiHallucinationReason, setAiHallucinationReason] = useState('');
  const [isSavingAiAudit, setIsSavingAiAudit] = useState(false);
  const [aiAuditSaved, setAiAuditSaved] = useState(false);

  const isIssueScore = (score: any): boolean => {
    if (!score) return false;
    const s = String(score).trim().toLowerCase();
    return (
      s === 'no' ||
      s === '0' ||
      s === 'fail' ||
      s === 'false' ||
      s === 'half' ||
      s === 'part' ||
      s === 'partial' ||
      s === '1' ||
      s === '0.5'
    );
  };

  // Parameter reasoning dropdown state:
  // - QA: all parameters expanded by default
  // - IR & TL: No / Half (Partial) expanded by default, others hidden until toggled
  const [paramReasonExpanded, setParamReasonExpanded] = useState<Record<string, boolean>>({});

  const isReasonOpen = (paramKey: string, score?: any): boolean => {
    if (paramReasonExpanded[paramKey] !== undefined) {
      return paramReasonExpanded[paramKey];
    }
    return isQA || isIssueScore(score);
  };

  const toggleParamReason = (paramKey: string, score?: any) => {
    setParamReasonExpanded(prev => {
      const currentlyOpen = prev[paramKey] !== undefined ? prev[paramKey] : (isQA || isIssueScore(score));
      return {
        ...prev,
        [paramKey]: !currentlyOpen,
      };
    });
  };

  useEffect(() => {
    if (!isQA || !callId) return;
    let live = true;
    fetch(`/api/cx/qa/mark-ai-audit?type=call&id=${encodeURIComponent(callId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live || !d) return;
        if (d.ai_hallucinated === true) {
          setAuditSelection('hallucinated');
        } else if (d.ai_hallucinated === false) {
          setAuditSelection('accurate');
        } else {
          setAuditSelection(null);
        }
        if (d.ai_hallucination_reason) {
          setAiHallucinationReason(d.ai_hallucination_reason);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [callId, isQA]);

  const handleSaveAiAudit = async (hallucinated: boolean | null, reasonText?: string) => {
    if (!isQA || !callId) return;
    setIsSavingAiAudit(true);
    setAiAuditSaved(false);
    try {
      const res = await fetch('/api/cx/qa/mark-ai-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'call',
          id: callId,
          ai_hallucinated: hallucinated,
          ai_hallucination_reason: reasonText !== undefined ? reasonText : aiHallucinationReason,
        }),
      });
      if (res.ok) {
        setAiAuditSaved(true);
        setTimeout(() => setAiAuditSaved(false), 2500);
      }
    } catch (err) {
      console.error('Failed to save AI audit:', err);
    } finally {
      setIsSavingAiAudit(false);
    }
  };

  const isJunkCall = Boolean(
    (disposition && disposition.toLowerCase().includes('junk')) ||
    (dispute?.disposition && dispute.disposition.toLowerCase().includes('junk'))
  );

  const displayedIqs = useMemo(() => {
    if (isJunkCall) return null;
    if (hasUserEditedParams) {
      return calculateCallIqs(paramState, activeWeights, disposition);
    }
    return currentIqs != null && !isNaN(currentIqs)
      ? currentIqs
      : (iqsScore != null && !isNaN(iqsScore) ? iqsScore : null);
  }, [isJunkCall, hasUserEditedParams, paramState, currentIqs, iqsScore, activeWeights, disposition]);

  // Compliance Gates state
  const [gateState, setGateState] = useState<Record<string, GateParamState>>(() => {
    const initial: Record<string, GateParamState> = {};
    COMPLIANCE_GATES_LIST.forEach(g => {
      initial[g.key] = resolveGateData(gates || dispute?.gates || dispute?.parameters?.gates, g.key);
    });
    return initial;
  });

  // Raising dispute inline state (for TL or agent)
  const [raisingDispute, setRaisingDispute] = useState(false);
  const [disputeSelectedParams, setDisputeSelectedParams] = useState<Record<string, boolean>>({});
  const [disputeParamNotes, setDisputeParamNotes] = useState<Record<string, string>>({});
  const [agentDisputeNote, setAgentDisputeNote] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  useEffect(() => {
    if (gates) setCurrentGates(gates);
    else if (dispute?.gates) setCurrentGates(dispute.gates);
    else if (dispute?.parameters?.gates) setCurrentGates(dispute.parameters.gates);
  }, [gates, dispute]);

  useEffect(() => {
    const raw = currentGates || gates || dispute?.gates || dispute?.parameters?.gates;
    if (raw) {
      const next: Record<string, GateParamState> = {};
      COMPLIANCE_GATES_LIST.forEach(g => {
        next[g.key] = resolveGateData(raw, g.key);
      });
      setGateState(next);
    }
  }, [currentGates, gates, dispute]);

  const overallGateResult = useMemo(() => {
    const hasFail = Object.values(gateState).some(g => g.status === 'fail');
    return hasFail ? 'FAIL' : 'PASS';
  }, [gateState]);

  const gateFail = overallGateResult === 'FAIL';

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

  useEffect(() => {
    if (iqsScores) setCurrentIqsScores(iqsScores);
    else if (dispute?.parameters) setCurrentIqsScores(dispute.parameters);
  }, [iqsScores, dispute]);

  useEffect(() => {
    if (iqsScore != null && !isNaN(iqsScore)) {
      setCurrentIqs(iqsScore);
    }
  }, [iqsScore]);

  // Initialize parameter state
  useEffect(() => {
    let raw = currentIqsScores || dispute?.parameters || iqsScores;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { }
    }
    const state: Record<string, { score: string; reasoning: string }> = {};

    Object.keys(activeWeights).forEach(p => {
      state[p] = resolveParamData(raw, p, activeAliases);
    });

    setParamState(state);
  }, [currentIqsScores, dispute, iqsScores, activeWeights, activeAliases]);

  const [hasReevaluated, setHasReevaluated] = useState(false);
  const [fetchedChatId, setFetchedChatId] = useState<string | null>(null);
  const [fetchedChatStatus, setFetchedChatStatus] = useState<string | null>(null);
  const [fetchedMobileNumber, setFetchedMobileNumber] = useState<string | null>(null);

  // Load call transcript segments and fallback evaluation details
  useEffect(() => {
    setHasUserEditedParams(false);
    if (initialSegments && initialSegments.length > 0) {
      setSegments(initialSegments);
      setLoading(false);
    }
    if (initialRecordingUrl) {
      setRecordingUrl(initialRecordingUrl);
    }
    if (durationSeconds != null) {
      setDurationSecs(durationSeconds);
    }
    fetch(`/api/call-quality/transcript?callId=${encodeURIComponent(callId)}`)
      .then(r => r.json())
      .then(d => {
        if (d.segments && Array.isArray(d.segments) && d.segments.length > 0) {
          setSegments(d.segments);
        }
        if (d.recordingUrl) setRecordingUrl(d.recordingUrl);
        if (d.durationSeconds != null) setDurationSecs(d.durationSeconds);
        if (d.chatId) setFetchedChatId(d.chatId);
        if (d.chatStatus) setFetchedChatStatus(d.chatStatus);
        if (d.mobileNumber) setFetchedMobileNumber(d.mobileNumber);
        if (d.hasReevaluated || (d.reevalCount && d.reevalCount > 0)) {
          setHasReevaluated(true);
        }
        if (d.gates && (!currentGates || Object.keys(currentGates).length === 0)) {
          setCurrentGates(d.gates);
        }
        if (d.iqsScores && (!currentIqsScores || Object.keys(currentIqsScores).length === 0)) {
          setCurrentIqsScores(d.iqsScores);
        }
        if (d.iqsPercent != null && (currentIqs === null || isNaN(currentIqs))) {
          setCurrentIqs(parseFloat(d.iqsPercent));
        }
      })
      .catch(() => { })
      .finally(() => setLoading(false));
  }, [callId, initialSegments, initialRecordingUrl, durationSeconds]);

  const effectiveChallengedParams = useMemo(() => {
    if (dispute?.challengedParams && Array.isArray(dispute.challengedParams) && dispute.challengedParams.length > 0) {
      return dispute.challengedParams;
    }
    const noteText = dispute?.agentNote || dispute?.disputeReason || '';
    if (typeof noteText === 'string' && noteText.trim()) {
      const raw = noteText.trim();
      if (raw.startsWith('{') || raw.startsWith('[')) {
        try {
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed) ? parsed : (parsed.challengedParams || parsed.params);
          if (Array.isArray(list) && list.length > 0) {
            return list.map((item: any) => ({
              param: typeof item === 'string' ? item : (item.param || item.id || item.name || ''),
              note: typeof item === 'object' ? (item.note || parsed.note || '') : '',
            }));
          }
        } catch {}
      }
      const match = raw.match(/Parameters challenged:\s*([^.\n]+)/i);
      if (match && match[1]) {
        const paramNames = match[1].split(',').map((s: string) => s.trim()).filter(Boolean);
        let extractedNote = '';
        const noteMatch = raw.match(/Parameters challenged:\s*[^.\n]+\.?\s*([\s\S]*)/i);
        if (noteMatch && noteMatch[1]) extractedNote = noteMatch[1].trim();
        return paramNames.map((pName: string) => ({
          param: pName,
          note: extractedNote || 'Challenged parameter score.'
        }));
      }
    }
    return [];
  }, [dispute]);

  const challengedMap = useMemo(() => {
    const map = new Map<string, string>();
    if (effectiveChallengedParams && Array.isArray(effectiveChallengedParams)) {
      for (const cp of effectiveChallengedParams) {
        if (!cp.param) continue;
        const note = cp.note || '';
        const raw = String(cp.param).trim();
        map.set(raw, note);
        map.set(raw.toLowerCase(), note);
        map.set(raw.toLowerCase().replace(/[^a-z0-9]/g, ''), note);

        // Also map through activeAliases
        for (const [key, aliases] of Object.entries(activeAliases)) {
          const keyClean = key.toLowerCase().replace(/[^a-z0-9]/g, '');
          const rawClean = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (
            keyClean === rawClean ||
            aliases.some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '') === rawClean)
          ) {
            map.set(key, note);
          }
        }
        // Also map through activeNames
        for (const [key, name] of Object.entries(activeNames)) {
          const nameClean = name.toLowerCase().replace(/[^a-z0-9]/g, '');
          const rawClean = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (nameClean === rawClean) {
            map.set(key, note);
          }
        }
      }
    }
    return map;
  }, [effectiveChallengedParams, activeAliases, activeNames]);

  const handleScoreChange = (param: string, val: string) => {
    setHasUserEditedParams(true);
    setParamState(prev => {
      const next = {
        ...prev,
        [param]: { ...(prev[param] || { reasoning: '' }), score: val }
      };
      const newScore = calculateCallIqs(next, activeWeights);
      setCurrentIqs(newScore);
      return next;
    });
    if (isIssueScore(val)) {
      setParamReasonExpanded(prev => ({ ...prev, [param]: true }));
    }
  };

  const handleReasoningChange = (param: string, text: string) => {
    setParamState(prev => ({
      ...prev,
      [param]: { ...prev[param], reasoning: text }
    }));
  };

  const [isTranscriptModified, setIsTranscriptModified] = useState(false);
  const [isSavingTranscript, setIsSavingTranscript] = useState(false);

  const handleSwapAllSpeakers = () => {
    setSegments(prev => {
      return prev.map(seg => {
        if (seg.type === 'interruption') {
          const isInterruptedIR = seg.interrupted_speaker === 'IR_EXECUTIVE' || seg.interrupted_speaker === 'IR EXECUTIVE' || (seg.interrupted_speaker || '').toLowerCase().includes('agent') || (seg.interrupted_speaker || '').toLowerCase() === 'rm';
          return {
            ...seg,
            interrupted_speaker: isInterruptedIR ? 'INVESTOR' : 'IR_EXECUTIVE',
            interrupted_by: isInterruptedIR ? 'IR_EXECUTIVE' : 'INVESTOR'
          };
        }
        const isIR = seg.speaker === 'IR_EXECUTIVE' || seg.speaker === 'IR EXECUTIVE' || (seg.speaker || '').toLowerCase().includes('agent') || (seg.speaker || '').toLowerCase() === 'rm' || (seg.role || '').toLowerCase() === 'agent';
        return {
          ...seg,
          speaker: isIR ? 'INVESTOR' : 'IR_EXECUTIVE',
          role: isIR ? 'customer' : 'agent'
        };
      });
    });
    setIsTranscriptModified(true);
  };

  const handleToggleSpeaker = (idx: number) => {
    setSegments(prev => {
      const copy = [...prev];
      const seg = copy[idx];
      if (!seg) return prev;
      const isIR = seg.speaker === 'IR_EXECUTIVE' || seg.speaker === 'IR EXECUTIVE' || (seg.speaker || '').toLowerCase().includes('agent') || (seg.speaker || '').toLowerCase() === 'rm' || (seg.role || '').toLowerCase() === 'agent';
      copy[idx] = {
        ...seg,
        speaker: isIR ? 'INVESTOR' : 'IR_EXECUTIVE',
        role: isIR ? 'customer' : 'agent'
      };
      return copy;
    });
    setIsTranscriptModified(true);
  };

  const handleSaveTranscriptAndReevaluate = async () => {
    if (isSavingTranscript || isReevaluating || saving || hasReevaluated) return;
    setIsSavingTranscript(true);
    try {
      // 1. Save updated segments to call_recordings
      let saveSuccessful = false;
      try {
        const saveRes = await fetch('/api/call-quality/update-transcript', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ call_id: callId, segments })
        });
        const saveData = await saveRes.json();
        if (saveRes.ok && saveData.ok) {
          saveSuccessful = true;
        } else if (saveRes.status === 403) {
          alert(saveData.error || 'Re-evaluation has already been performed once for this call.');
          setIsSavingTranscript(false);
          setHasReevaluated(true);
          return;
        }
      } catch (e) {
        console.warn('Update transcript network error:', e);
      }
      setIsTranscriptModified(false);

      // 2. Re-evaluate quality scores using corrected transcript
      setIsReevaluating(true);
      let evalDone = false;
      let evalErrorMsg = '';
      try {
        const evalRes = await fetch('/api/call-quality/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callId, forceTranscript: false, isPcg })
        });
        const data = await evalRes.json();
        if (evalRes.ok && data.ok) {
          evalDone = true;
          setHasReevaluated(true);
          setIsTranscriptModified(false);
          if (data.gates) setCurrentGates(data.gates);
          if (data.iqsScores) {
            setCurrentIqsScores(data.iqsScores);
            const raw = data.iqsScores;
            const state: Record<string, { score: string; reasoning: string }> = {};
            Object.keys(activeWeights).forEach(p => {
              state[p] = resolveParamData(raw, p, activeAliases);
            });
            setParamState(state);
          }
          let parsedIqs = currentIqs;
          if (data.iqs !== undefined && data.iqs !== null) {
            const parsed = typeof data.iqs === 'number' ? data.iqs : parseFloat(data.iqs);
            if (!isNaN(parsed)) {
              parsedIqs = parsed;
              setCurrentIqs(parsed);
            }
          }
          setHasUserEditedParams(false);
          if (parsedIqs != null) {
            onReevaluate?.(callId, parsedIqs);
          }
          alert('Transcript saved and call quality re-evaluated successfully! (Re-evaluation limit: 1 of 1 used)');
        } else {
          evalErrorMsg = data?.error || `HTTP ${evalRes.status}`;
        }
      } catch (e: any) {
        console.warn('Evaluate call network error:', e);
        evalErrorMsg = e?.message || 'Network error';
      }

      if (!evalDone) {
        alert(`Re-evaluation could not complete: ${evalErrorMsg || 'Backend evaluation failed'}. No scores were altered.`);
      }
    } catch (err: any) {
      alert(`Error saving and re-evaluating: ${err.message}`);
    } finally {
      setIsSavingTranscript(false);
      setIsReevaluating(false);
    }
  };

  const handleReevaluate = async () => {
    if (isReevaluating || saving || isSavingTranscript) return;
    const ok = confirm(`Re-evaluate call ID ${callId}?\n\nThis will re-run the evaluation scoring and parameter calculation for this call.`);
    if (!ok) return;

    setIsReevaluating(true);
    try {
      const res = await fetch('/api/call-quality/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId, forceTranscript: false, isPcg })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setLoading(true);
        try {
          const trRes = await fetch(`/api/call-quality/transcript?callId=${encodeURIComponent(callId)}`);
          const trData = await trRes.json();
          if (trData.segments) setSegments(trData.segments);
          if (trData.recordingUrl) setRecordingUrl(trData.recordingUrl);
        } catch (e) {
          console.error('Failed to reload transcript:', e);
        } finally {
          setLoading(false);
        }

        if (data.gates) setCurrentGates(data.gates);
        if (data.iqsScores) {
          setCurrentIqsScores(data.iqsScores);
          const raw = data.iqsScores;
          const state: Record<string, { score: string; reasoning: string }> = {};
          Object.keys(activeWeights).forEach(p => {
            state[p] = resolveParamData(raw, p, activeAliases);
          });
          setParamState(state);
        }
        if (data.iqs !== undefined && data.iqs !== null) {
          const parsed = typeof data.iqs === 'number' ? data.iqs : parseFloat(data.iqs);
          if (!isNaN(parsed)) setCurrentIqs(parsed);
        }
        setHasUserEditedParams(false);

        alert('Call re-evaluation completed successfully!');
      } else {
        alert(`Re-evaluation failed: ${data.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      alert(`Error re-evaluating call: ${err.message}`);
    } finally {
      setIsReevaluating(false);
    }
  };

  const handleSubmitOverride = async () => {
    if (showAiAudit && !auditSelection) {
      setIsAiAuditOpen(true);
      return;
    }
    setSaving(true);
    const scores: Record<string, string> = {};
    const reasoning: Record<string, string> = {};

    Object.entries(paramState).forEach(([p, val]) => {
      scores[p] = val.score;
      reasoning[p] = val.reasoning;
    });

    const gatesPayload: Record<string, any> = {
      ...(currentGates || {}),
      G1_no_advice: {
        ...(currentGates?.G1_no_advice || {}),
        status: gateState['G1_no_advice']?.status || 'pass',
        reasoning: gateState['G1_no_advice']?.reasoning || '',
        evidence: gateState['G1_no_advice']?.reasoning
          ? [{ note: gateState['G1_no_advice'].reasoning }]
          : (currentGates?.G1_no_advice?.evidence || []),
      },
      G2_no_fabrication: {
        ...(currentGates?.G2_no_fabrication || {}),
        status: gateState['G2_no_fabrication']?.status || 'pass',
        reasoning: gateState['G2_no_fabrication']?.reasoning || '',
        evidence: gateState['G2_no_fabrication']?.reasoning
          ? [{ note: gateState['G2_no_fabrication'].reasoning }]
          : (currentGates?.G2_no_fabrication?.evidence || []),
      },
      G3_identity_first: {
        ...(currentGates?.G3_identity_first || {}),
        status: gateState['G3_identity_first']?.status || 'pass',
        reasoning: gateState['G3_identity_first']?.reasoning || '',
        evidence: gateState['G3_identity_first']?.reasoning
          ? [{ note: gateState['G3_identity_first'].reasoning }]
          : (currentGates?.G3_identity_first?.evidence || []),
      },
      call_gate_result: overallGateResult,
    };

    if (onOverrideSubmit) {
      const computedIqs = calculateCallIqs(paramState, activeWeights) ?? displayedIqs;
      try {
        await onOverrideSubmit({
          callId,
          scores,
          reasoning,
          gates: gatesPayload,
          callGateResult: overallGateResult,
          note,
          iqsScore: computedIqs,
        });
        onDone();
        return;
      } catch (err: any) {
        alert(err.message || 'Failed to save evaluation override');
        return;
      } finally {
        setSaving(false);
      }
    }

    try {
      const res = await fetch('/api/call-quality/override-evaluation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callId,
          scores,
          reasoning,
          gates: gatesPayload,
          callGateResult: overallGateResult,
          note,
          flagId: dispute?.flagId,
          action: mode === 'review' || mode === 'resolve' ? 'resolve' : 'override',
        })
      });
      if (res.ok) {
        onDone();
      } else {
        const d = await res.json();
        alert(d.error || 'Failed to save evaluation');
      }
    } catch {
      alert('Error saving evaluation');
    } finally {
      setSaving(false);
    }
  };

  const handleRaiseDisputeSubmit = async () => {
    const challenged = Object.entries(disputeSelectedParams)
      .filter(([, checked]) => checked)
      .map(([paramKey]) => ({
        param: paramKey,
        note: disputeParamNotes[paramKey] || '',
      }));

    if (challenged.length === 0) {
      alert('Please select at least one parameter to challenge.');
      return;
    }

    setSubmittingDispute(true);
    try {
      if (isPcg) {
        await fetch('/api/admin/pcg-calls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'raise_dispute',
            callId,
            reason: agentDisputeNote,
            challengedParams: challenged,
            agentName,
          }),
        }).catch((err) => console.error('[CallEvalPanel] PCG dispute POST error:', err));
      }

      const res = await fetch('/api/quality/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callId,
          chatId: chatId || callId,
          agentNote: agentDisputeNote,
          challengedParams: challenged,
        }),
      });

      if (res.ok) {
        alert('Dispute raised successfully!');
        setRaisingDispute(false);
        setDisputeSelectedParams({});
        setDisputeParamNotes({});
        setAgentDisputeNote('');
        onDisputeRaised?.();
        onDone();
      } else {
        const d = await res.json();
        alert(d.error || 'Failed to raise dispute');
      }
    } catch (e: any) {
      alert(`Error raising dispute: ${e.message}`);
    } finally {
      setSubmittingDispute(false);
    }
  };

  const isReadOnly = mode === 'view';
  const isReviewMode = mode === 'review' || mode === 'resolve';
  const effectiveChatId = chatId || fetchedChatId;
  const effectiveChatStatus = fetchedChatStatus || (mode === 'submit' ? 'pending' : mode === 'view' ? 'reviewed' : 'pending');
  const qaChatTab = effectiveChatStatus === 'reviewed' ? 'reviewed' : 'pending';

  const pathname = usePathname() || '';
  const chatSectionUrl = effectiveChatId
    ? pathname.startsWith('/agent')
      ? `/agent/quality-chats?chatId=${encodeURIComponent(effectiveChatId)}`
      : pathname.startsWith('/tl')
        ? `/tl/quality-chats?chatId=${encodeURIComponent(effectiveChatId)}`
        : `/quality/chat-evaluation?chatId=${encodeURIComponent(effectiveChatId)}&tab=${qaChatTab}`
    : '#';

  const callDateStr = calledAt
    ? new Date(calledAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
    : '';

  const effectiveMobile = mobileNumber || fetchedMobileNumber;

  const panelWrap: React.CSSProperties = {
    width: '100%', maxWidth: '100%',
    border: '1px solid var(--qa-border)', borderRadius: 8,
    background: 'var(--qa-card)',
    margin: '16px auto', boxSizing: 'border-box',
  };
  const hasBanners = Boolean((effectiveChallengedParams && effectiveChallengedParams.length > 0) || dispute?.flagId || raisingDispute);

  const panelContent = (
    <>
      {hasBanners && (
        <div style={{ padding: '16px 16px 0' }}>
          {/* Disputed Params banner */}
          {effectiveChallengedParams && effectiveChallengedParams.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-2)' }}>
                Disputed Params:
              </span>
              {effectiveChallengedParams.map((cp: any) => {
                const resolvedName = activeNames[cp.param] || (function () {
                  const rawClean = String(cp.param).toLowerCase().replace(/[^a-z0-9]/g, '');
                  for (const [k, v] of Object.entries(activeNames)) {
                    if (k.toLowerCase().replace(/[^a-z0-9]/g, '') === rawClean) return v;
                  }
                  for (const [k, aliases] of Object.entries(activeAliases)) {
                    if (aliases.some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '') === rawClean)) {
                      return activeNames[k] || k;
                    }
                  }
                  return cp.param;
                })();
                return (
                  <span
                    key={cp.param}
                    title={cp.note}
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                      background: 'var(--qa-fill-light)',
                      border: '1px solid var(--qa-border)',
                      borderRadius: 4,
                      padding: '2px 8px',
                      color: 'var(--qa-text-2)',
                      cursor: cp.note ? 'help' : 'default',
                    }}
                  >
                    {resolvedName && resolvedName !== cp.param ? `${cp.param}: ${resolvedName}` : cp.param}
                  </span>
                );
              })}
            </div>
          )}

          {/* Dispute Thread & Activity (When reviewing dispute or viewing existing dispute) */}
          {dispute?.flagId && (
            <div style={{ marginBottom: 16 }}>
              <DisputeThread
                flagId={dispute.flagId}
                agentNote={dispute.agentNote}
                reviewNote={dispute.reviewNote || note}
                agentName={dispute.agentName || agentName}
                raisedByRole={dispute.raisedByRole || (dispute.raisedBy === 'TL' ? 'tl' : 'agent')}
                raisedByName={dispute.raisedByName}
                reviewedBy={dispute.reviewedBy || dispute.resolvedBy || dispute.qaName}
                reviewerRole="quality"
                flaggedAt={dispute.flaggedAt || dispute.raisedAt}
                reviewedAt={dispute.reviewedAt}
              />
            </div>
          )}

          {/* Inline Raise Dispute Form */}
          {raisingDispute && (
            <div style={{ padding: 16, background: 'var(--sunk)', border: '1px solid var(--line-strong)', borderRadius: 8, marginBottom: 16 }}>
              <h4 style={{ margin: '0 0 8px 0', fontSize: 14, fontWeight: 600, color: 'var(--qa-text)' }}>
                Raise Dispute on Call {callId}
              </h4>
              <p style={{ fontSize: 12, color: 'var(--qa-text-2)', marginBottom: 12 }}>
                Select parameters to challenge and add brief justification:
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 8, marginBottom: 12 }}>
                {Object.keys(activeNames).map(pKey => {
                  const isChecked = Boolean(disputeSelectedParams[pKey]);
                  return (
                    <div key={pKey} style={{ padding: 8, background: 'var(--qa-card)', border: `1px solid ${isChecked ? 'var(--marker)' : 'var(--qa-border)'}`, borderRadius: 6 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={e => setDisputeSelectedParams(prev => ({ ...prev, [pKey]: e.target.checked }))}
                        />
                        {activeNames[pKey]}
                      </label>
                      {isChecked && (
                        <input
                          type="text"
                          placeholder="Reason for challenge…"
                          value={disputeParamNotes[pKey] || ''}
                          onChange={e => setDisputeParamNotes(prev => ({ ...prev, [pKey]: e.target.value }))}
                          style={{ width: '100%', marginTop: 6, padding: '4px 6px', fontSize: 11, border: '1px solid var(--qa-border)', borderRadius: 4 }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              <AutoTextarea
                placeholder="Overall explanation note…"
                value={agentDisputeNote}
                onChange={e => setAgentDisputeNote(e.target.value)}
                style={{ width: '100%', height: 48, padding: 8, fontSize: 12, border: '1px solid var(--qa-border)', borderRadius: 6, marginBottom: 10 }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  disabled={submittingDispute}
                  onClick={handleRaiseDisputeSubmit}
                  style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: 'var(--qa-text)', color: 'var(--ink-fg)', border: 0, borderRadius: 6, cursor: 'pointer' }}
                >
                  {submittingDispute ? 'Submitting…' : 'Submit Dispute'}
                </button>
                <button
                  onClick={() => setRaisingDispute(false)}
                  style={{ padding: '6px 14px', fontSize: 12, background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 6, cursor: 'pointer' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="eval-wrap" style={panelWrap}>
        <div className="eval-pane">
          <div style={{ height: 52, padding: '0 12px', borderBottom: '1px solid var(--qa-border)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, minWidth: 0 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)', flexShrink: 0 }}>Transcript</span>
            {!hideShowChat && effectiveChatId && <TicketLinkButton id={effectiveChatId} label={`Chat ${effectiveChatId}`} />}
            <div style={{ flex: 1 }} />
            {allowRaiseDispute && mode === 'view' && !dispute && !raisingDispute && (
              <button
                onClick={() => setRaisingDispute(true)}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: '1px solid var(--marker)',
                  background: 'var(--sunk)',
                  color: 'var(--qa-text)',
                  cursor: 'pointer',
                }}
              >
                Raise Dispute
              </button>
            )}
            {allowReevaluate && (
              hasReevaluated ? (
                <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--qa-text-2)', background: 'var(--qa-fill-light)', padding: '3px 8px', borderRadius: 4 }}>
                  ✓ Re-evaluation used
                </span>
              ) : (
                <button
                  onClick={handleSwapAllSpeakers}
                  disabled={loading || segments.length === 0 || isSavingTranscript || isReevaluating}
                  title="Swap IR Executive and Investor speakers across the entire transcript"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--line-strong)',
                    background: 'var(--qa-gray-50)',
                    color: 'var(--qa-gray-700)',
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: (loading || segments.length === 0 || isSavingTranscript || isReevaluating) ? 'not-allowed' : 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  ⇄ Swap All Speakers ({isPcg ? 'RM' : 'IR'} ⇋ Investor)
                </button>
              )
            )}
          </div>

          {recordingUrl && (
            <div style={{
              padding: '10px 14px',
              background: 'var(--qa-gray-50)',
              borderBottom: '1px solid var(--qa-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              flexShrink: 0,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--qa-text-3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Audio Recording</span>
                  {durationSecs != null && (
                    <span style={{ fontSize: 11, fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)', fontWeight: 500 }}>
                      {fmtDuration(durationSecs)}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 10, color: 'var(--qa-text-3)', fontWeight: 600, marginRight: 2 }}>SPEED:</span>
                  {([1, 1.5, 2] as const).map(rate => {
                    const active = playbackRate === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => handlePlaybackRateChange(rate)}
                        style={{
                          height: 22,
                          padding: '0 6px',
                          fontSize: 11,
                          fontWeight: 600,
                          borderRadius: 4,
                          border: `1px solid ${active ? 'var(--marker, #111111)' : 'var(--qa-border)'}`,
                          background: active ? 'var(--ink, #111111)' : 'var(--qa-card)',
                          color: active ? 'var(--ink-fg, #ffffff)' : 'var(--qa-text-2)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {rate}x
                      </button>
                    );
                  })}
                </div>
              </div>
              <audio
                ref={audioRef}
                src={recordingUrl.startsWith('/') ? recordingUrl : `/api/quality/audio-proxy?url=${encodeURIComponent(recordingUrl)}`}
                controls
                preload="metadata"
                onPlay={() => {
                  if (audioRef.current) audioRef.current.playbackRate = playbackRate;
                }}
                onLoadedMetadata={() => {
                  if (audioRef.current) audioRef.current.playbackRate = playbackRate;
                }}
                style={{ width: '100%', height: 32 }}
              />
            </div>
          )}

          <div className="eval-scroll-t" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 16 }}>
            {allowReevaluate && !hasReevaluated && isTranscriptModified && (
              <div style={{
                padding: '10px 14px',
                background: 'var(--sunk)',
                border: '1px solid var(--line-strong)',
                borderRadius: 8,
                marginBottom: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap'
              }}>
                <span style={{ fontSize: 12, color: 'var(--qa-text)', fontWeight: 500 }}>
                  Diarization / speakers modified. Click below to save and re-run quality scoring.
                </span>
                <button
                  onClick={handleSaveTranscriptAndReevaluate}
                  disabled={isSavingTranscript || isReevaluating}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background: 'var(--ink)',
                    color: 'var(--ink-fg)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: (isSavingTranscript || isReevaluating) ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6
                  }}
                >
                  {isSavingTranscript ? 'Saving transcript…' : isReevaluating ? 'Re-evaluating…' : 'Save & Re-evaluate Call'}
                </button>
              </div>
            )}

            {loading ? (
              <p style={{ color: 'var(--qa-text-3)', fontSize: 13 }}>Loading transcript…</p>
            ) : segments.length === 0 ? (
              <p style={{ color: 'var(--qa-text-3)', fontSize: 13, fontStyle: 'italic' }}>No segments recorded</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {segments.map((seg, idx) => {
                  if (seg.type === 'interruption') {
                    return (
                      <div key={idx} style={{ padding: '6px 12px', background: 'var(--fail-soft)', color: 'var(--fail)', borderRadius: 8, fontSize: 12, border: '1px solid var(--fail-soft)' }}>
                        <b>{seg.interrupted_speaker || (isPcg ? 'RM' : 'IR EXECUTIVE')}</b> interrupted by <b>{seg.interrupted_by || 'INVESTOR'}</b>
                      </div>
                    );
                  }
                  if (seg.type === 'dead_air') {
                    return (
                      <div key={idx} style={{ padding: '6px 12px', background: 'var(--qa-gray-50)', color: 'var(--qa-text-2)', borderRadius: 8, fontSize: 12, border: '1px solid var(--qa-fill-light)' }}>
                        Dead air: {seg.duration || '2+ seconds'}
                      </div>
                    );
                  }

                  const textContent = (seg.text || seg.message || seg.translation || seg.content || '').trim();
                  if (!textContent) return null;

                  const isIR = seg.speaker === 'IR_EXECUTIVE' || seg.speaker === 'IR EXECUTIVE' || (seg.speaker || '').toLowerCase().includes('agent') || (seg.speaker || '').toLowerCase() === 'rm' || (seg.role || '').toLowerCase() === 'agent' || seg.sender === 'agent';
                  const isSopTurn = Boolean(seg.isSopTrigger || (sopTriggers && sopTriggers.some((st: any) => st.timestamp === seg.ts || (st.quote && textContent && (textContent.includes(st.quote) || st.quote.includes(textContent))))));
                  const matchedTrigger = seg.sopTrigger || (sopTriggers && sopTriggers.find((st: any) => st.timestamp === seg.ts || (st.quote && textContent && (textContent.includes(st.quote) || st.quote.includes(textContent)))));

                  return (
                    <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignSelf: isIR ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
                      {isSopTurn && (
                        <div style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 8px',
                          marginBottom: 4,
                          borderRadius: 6,
                          background: '#FEF2F2',
                          border: '1px solid #FECACA',
                          color: '#DC2626',
                          fontSize: 10,
                          fontWeight: 700,
                          alignSelf: isIR ? 'flex-end' : 'flex-start',
                        }}>
                          <span>⚡ SOP Trigger: {matchedTrigger?.category || 'Monitoring Alert'}</span>
                          <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, background: '#DC2626', color: '#fff', textTransform: 'uppercase' }}>
                            {matchedTrigger?.severity || 'CRITICAL'}
                          </span>
                        </div>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2, alignSelf: isIR ? 'flex-end' : 'flex-start' }}>
                        <span style={{ fontSize: 10, color: 'var(--qa-text-3)' }}>
                          {isIR ? (isPcg ? 'RM' : 'IR EXECUTIVE') : 'INVESTOR'} · {seg.ts || seg.timestamp || ''}
                        </span>
                        {allowReevaluate && !hasReevaluated && (
                          <button
                            onClick={() => handleToggleSpeaker(idx)}
                            title={`Switch speaker to ${isIR ? 'INVESTOR' : (isPcg ? 'RM' : 'IR EXECUTIVE')}`}
                            style={{
                              border: '1px solid var(--qa-border)',
                              background: 'var(--qa-gray-50)',
                              color: 'var(--qa-text-2)',
                              borderRadius: 4,
                              padding: '1px 5px',
                              fontSize: 10,
                              cursor: 'pointer',
                              lineHeight: 1
                            }}
                          >
                            ⇄ Switch
                          </button>
                        )}
                      </div>
                      <div style={{
                        padding: '10px 14px',
                        borderRadius: 12,
                        background: isSopTurn ? '#FFF1F2' : (isIR ? 'var(--bubble-self-bg)' : 'var(--qa-fill-light)'),
                        color: isSopTurn ? '#991B1B' : (isIR ? 'var(--bubble-self-fg)' : 'var(--qa-text)'),
                        border: isSopTurn ? '2px solid #EF4444' : undefined,
                        boxShadow: isSopTurn ? '0 0 0 2px rgba(239, 68, 68, 0.15)' : undefined,
                        fontSize: 13,
                        lineHeight: '18px'
                      }}>
                        {textContent}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="eval-pane">
          <div style={{ padding: 16, borderBottom: '1px solid var(--qa-border)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <ScoreRing score={displayedIqs != null && !isNaN(displayedIqs) ? displayedIqs : null} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{agentName}</div>
                <div style={{ fontSize: 12, color: 'var(--qa-text-3)', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: '0 8px' }}>
                  <span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)' }}>{callId}</span>
                  {callDateStr && (<><span>·</span><span>{callDateStr}</span></>)}
                  {durationSecs != null && (<><span>·</span><span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)' }}>{fmtDuration(durationSecs)}</span></>)}
                  {disposition && (<><span>·</span><span>{disposition}</span></>)}
                  {effectiveMobile && (<><span>·</span><span style={{ fontFamily: 'ui-monospace, monospace', color: 'var(--qa-text-2)' }}>{effectiveMobile}</span></>)}
                </div>
              </div>
              <button
                type="button" onClick={onClose} aria-label="Close evaluation" title="Close"
                style={{
                  marginLeft: 'auto', flexShrink: 0,
                  width: 28, height: 28, border: 0, background: 'none',
                  color: 'var(--qa-text-3)', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 18, lineHeight: 1, borderRadius: 6
                }}
              >
                ✕
              </button>
            </div>
          </div>

          <div className="eval-scroll-s" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 16 }}>
            {/* QA-only AI Evaluation Audit Dropdown (CX only; hidden for PCG) */}
            {showAiAudit && (
              <div
                style={{
                  marginBottom: 12,
                  borderRadius: 8,
                  border: '1px solid #e5e7eb',
                  background: '#ffffff',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                  overflow: 'hidden',
                }}
              >
                {/* Dropdown Toggle Header (default hidden/collapsed) */}
                <button
                  type="button"
                  onClick={() => setIsAiAuditOpen((prev) => !prev)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: isAiAuditOpen ? '#f9fafb' : '#ffffff',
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
                        transform: isAiAuditOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>
                      AI Evaluation Audit <span style={{ color: '#dc2626' }}>*</span>
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {auditSelection ? (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                          padding: '2px 8px',
                          borderRadius: 4,
                          background: auditSelection === 'hallucinated' ? '#111827' : '#f3f4f6',
                          color: auditSelection === 'hallucinated' ? '#ffffff' : '#374151',
                          border: auditSelection === 'hallucinated' ? '1px solid #111827' : '1px solid #e5e7eb',
                        }}
                      >
                        {auditSelection === 'hallucinated' ? 'AI Hallucinated' : 'AI Accurate'}
                      </span>
                    ) : (
                      <span style={{ fontSize: 11, fontWeight: 500, color: '#6b7280' }}>
                        Required · Select AI accuracy
                      </span>
                    )}
                    {aiAuditSaved && (
                      <span style={{ fontSize: 11, fontWeight: 600, color: '#111827' }}>
                        ✓ Saved
                      </span>
                    )}
                  </div>
                </button>

                {/* Collapsible Content */}
                {isAiAuditOpen && (
                  <div
                    style={{
                      padding: '12px 14px',
                      borderTop: '1px solid #e5e7eb',
                      background: '#fafafa',
                    }}
                  >
                    {/* Checkboxes: AI Accurate & AI Hallucinated */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          cursor: 'pointer',
                          userSelect: 'none',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={auditSelection === 'accurate'}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAuditSelection('accurate');
                              handleSaveAiAudit(false, '');
                            } else {
                              setAuditSelection(null);
                              handleSaveAiAudit(null, '');
                            }
                          }}
                          style={{ width: 15, height: 15, accentColor: '#111827', cursor: 'pointer' }}
                        />
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: auditSelection === 'accurate' ? 600 : 500,
                            color: '#111827',
                          }}
                        >
                          AI Accurate
                        </span>
                      </label>

                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          cursor: 'pointer',
                          userSelect: 'none',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={auditSelection === 'hallucinated'}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAuditSelection('hallucinated');
                              handleSaveAiAudit(true, aiHallucinationReason);
                            } else {
                              setAuditSelection(null);
                              handleSaveAiAudit(null, '');
                            }
                          }}
                          style={{ width: 15, height: 15, accentColor: '#111827', cursor: 'pointer' }}
                        />
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: auditSelection === 'hallucinated' ? 600 : 500,
                            color: '#111827',
                          }}
                        >
                          AI Hallucinated
                        </span>
                      </label>
                    </div>

                    {/* Reason box: ONLY visible when AI Hallucinated is selected */}
                    {auditSelection === 'hallucinated' && (
                      <div style={{ marginTop: 12 }}>
                        <textarea
                          value={aiHallucinationReason}
                          onChange={(e) => setAiHallucinationReason(e.target.value)}
                          onBlur={() => handleSaveAiAudit(true, aiHallucinationReason)}
                          placeholder="State reason why this evaluation was marked as AI hallucinated..."
                          rows={2}
                          style={{
                            width: '100%',
                            padding: '7px 10px',
                            fontSize: 12,
                            borderRadius: 6,
                            border: '1px solid #d1d5db',
                            background: '#ffffff',
                            color: '#111827',
                            fontFamily: 'inherit',
                            resize: 'vertical',
                            outline: 'none',
                            boxSizing: 'border-box',
                          }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                          <button
                            type="button"
                            disabled={isSavingAiAudit}
                            onClick={() => handleSaveAiAudit(true, aiHallucinationReason)}
                            style={{
                              padding: '4px 12px',
                              fontSize: 11,
                              fontWeight: 600,
                              borderRadius: 6,
                              background: '#111827',
                              color: '#ffffff',
                              border: 'none',
                              cursor: isSavingAiAudit ? 'not-allowed' : 'pointer',
                              opacity: isSavingAiAudit ? 0.6 : 1,
                              transition: 'background 0.15s ease',
                            }}
                          >
                            {isSavingAiAudit ? 'Saving…' : 'Save Reason'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {/* SOP Communication Alert Card */}
            {sopTriggers && sopTriggers.length > 0 && (
              <div style={{
                marginBottom: 20,
                padding: 14,
                borderRadius: 10,
                background: '#FEF2F2',
                border: '1.5px solid #F87171',
                boxShadow: '0 2px 6px rgba(220, 38, 38, 0.08)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#DC2626', display: 'inline-block' }}></span>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#991B1B', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      SOP Communication Alert
                    </span>
                  </div>
                  <span style={{
                    padding: '3px 10px',
                    borderRadius: 9999,
                    fontSize: 10,
                    fontWeight: 800,
                    background: sopTriggers[0]?.severity === 'CRITICAL' ? '#DC2626' : sopTriggers[0]?.severity === 'MEDIUM' ? '#D97706' : '#6B7280',
                    color: '#FFFFFF',
                    letterSpacing: '0.05em'
                  }}>
                    {sopTriggers[0]?.severity || 'CRITICAL'}
                  </span>
                </div>

                {sopTriggers.map((trig: any, tIdx: number) => (
                  <div key={tIdx} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                      <span style={{ fontWeight: 600, color: '#991B1B', minWidth: 90 }}>Category:</span>
                      <span style={{ fontWeight: 700, color: '#111827' }}>{trig.category}</span>
                    </div>
                    {trig.signal && (
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <span style={{ fontWeight: 600, color: '#991B1B', minWidth: 90 }}>Signal:</span>
                        <span style={{ color: '#374151' }}>{trig.signal}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                      <span style={{ fontWeight: 600, color: '#991B1B', minWidth: 90 }}>Direction:</span>
                      <span style={{ fontWeight: 700, color: '#1E40AF', background: '#DBEAFE', padding: '1px 6px', borderRadius: 4, fontSize: 11 }}>
                        {trig.direction || (trig.speaker === 'Customer' ? 'Customer said this to RM' : 'RM said this to customer')}
                      </span>
                    </div>
                    <div style={{
                      marginTop: 6,
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: '#FFFFFF',
                      border: '1px solid #FECACA',
                      fontSize: 12,
                      fontStyle: 'italic',
                      color: '#1F2937',
                      lineHeight: '18px'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ fontWeight: 700, fontStyle: 'normal', color: '#DC2626', fontSize: 11 }}>
                          Turn {trig.turn_index || ''} · {trig.timestamp || ''}
                        </span>
                      </div>
                      "{trig.quote}"
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Compliance Gates Collapsible Section */}
            <div
              style={{
                marginBottom: 12,
                borderRadius: 8,
                border: '1px solid var(--qa-border, #e5e7eb)',
                background: 'var(--qa-card, #ffffff)',
                boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                overflow: 'hidden',
              }}
            >
              {/* Dropdown Toggle Header (default hidden/collapsed) */}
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
                </div>

                <span className={`eval-chip ${gateFail ? 'fail' : 'pass'}`}>
                  {gateFail ? 'BREACHED' : 'PASS'}
                </span>
              </button>

              {/* Collapsible Content */}
              {isComplianceOpen && (
                <div
                  style={{
                    padding: 14,
                    borderTop: '1px solid var(--qa-border, #e5e7eb)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    background: 'var(--qa-gray-50, #fafafa)',
                  }}
                >
                  {COMPLIANCE_GATES_LIST.map(g => {
                    const gItem = gateState[g.key] || { status: 'pass', reasoning: '' };
                    return (
                      <div key={g.key} className="eval-gate">
                        <div style={{ minWidth: 0 }}>
                          <b>{g.shortLabel}</b>
                          <small>{g.label.split('(')[1]?.replace(')', '') || g.label}</small>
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
                              disabled={isReadOnly}
                              onClick={() => !isReadOnly && handleGateStatusChange(g.key, opt.val)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {/* Reason for compliance gate (shown only in case of breach) */}
                        {gItem.status === 'fail' && (
                          isReadOnly ? (
                            gItem.reasoning ? (
                              <div className="eval-gate-extra eval-reason">
                                <strong>Reason: </strong>{gItem.reasoning}
                              </div>
                            ) : null
                          ) : (
                            <div className="eval-gate-extra">
                              <div className="eval-reason-label">Reason for Breach:</div>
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

            {/* Parameters Collapsible Section */}
            <div
              style={{
                marginBottom: 12,
                borderRadius: 8,
                border: '1px solid var(--qa-border, #e5e7eb)',
                background: 'var(--qa-card, #ffffff)',
                boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                overflow: 'hidden',
              }}
            >
              {/* Dropdown Toggle Header (default hidden/collapsed) */}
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
                  {displayedIqs != null ? `IQS ${displayedIqs}%` : '10 Parameters'}
                </span>
              </button>

              {/* Collapsible Content */}
              {isParametersOpen && (
                <div
                  style={{
                    padding: 14,
                    borderTop: '1px solid var(--qa-border, #e5e7eb)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    background: 'var(--qa-gray-50, #fafafa)',
                  }}
                >
                  {isPcg ? (
                PCG_PARAM_GROUPS.map(grp => (
                  <div key={grp.group} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 4, borderBottom: '1px solid var(--qa-border)' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--qa-text-2)' }}>
                        {grp.group}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--qa-text)', background: 'var(--qa-fill-light)', padding: '1px 6px', borderRadius: 4, border: '1px solid var(--qa-border)' }}>
                        {grp.weight}
                      </span>
                    </div>
                    {grp.params.map(def => {
                      const p = def.key;
                      const item = paramState[p] || { score: 'NA', reasoning: '' };
                      const isChallenged = challengedMap.has(p);
                      const challengedNote = challengedMap.get(p);

                      return (
                        <div
                          key={p}
                          style={{
                            padding: 10,
                            background: isChallenged ? '#fffbeb' : 'var(--qa-gray-50)',
                            border: `1px solid ${isChallenged ? 'var(--marker)' : 'var(--qa-border-sub)'}`,
                            borderRadius: 8
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--qa-text)' }}>
                              {def.num}. {def.name} <span style={{ fontSize: 10, color: 'var(--qa-text-3)' }}>({def.weightStr})</span>
                            </span>
                            {isReadOnly ? (
                              <ScoreBadge score={item.score} />
                            ) : (
                              <div style={{ display: 'flex', gap: 4 }}>
                                {['Yes', 'No', 'NA'].map(val => (
                                  <button
                                    key={val}
                                    onClick={() => handleScoreChange(p, val)}
                                    style={{
                                      padding: '2px 8px',
                                      borderRadius: 4,
                                      fontSize: 11,
                                      fontWeight: item.score === val ? 700 : 500,
                                      border: '1px solid var(--qa-border)',
                                      background: item.score === val ? 'var(--ink)' : 'var(--qa-card)',
                                      color: item.score === val ? 'var(--ink-fg)' : 'var(--qa-text)',
                                      cursor: 'pointer'
                                    }}
                                  >
                                    {val}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {isChallenged && (
                            <div style={{ margin: '4px 0', padding: '4px 6px', background: 'var(--sunk)', border: '1px solid var(--line-strong)', borderRadius: 4, fontSize: 11, color: 'var(--qa-text)' }}>
                              <strong>Challenged by {dispute?.raisedByRole === 'tl' || dispute?.raisedBy === 'TL' ? 'Team Lead' : 'Agent'}:</strong> {challengedNote || 'No specific note'}
                            </div>
                          )}

                          {/* Dropdown toggle for reasoning: default open for No & Partial, closed for Yes & NA */}
                          {(() => {
                            const isOpen = isReasonOpen(p, item.score);
                            const hasReasonContent = Boolean(item.reasoning && item.reasoning.trim());
                            if (isReadOnly && !hasReasonContent) return null;

                            return (
                              <>
                                <div style={{ display: 'flex', alignItems: 'center', marginTop: 4 }}>
                                  <button
                                    type="button"
                                    onClick={() => toggleParamReason(p, item.score)}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 4,
                                      padding: '2px 4px',
                                      background: 'transparent',
                                      border: 'none',
                                      borderRadius: 4,
                                      cursor: 'pointer',
                                      fontSize: 11,
                                      fontWeight: 500,
                                      color: 'var(--qa-text-3, #6b7280)',
                                    }}
                                  >
                                    <svg
                                      width="10"
                                      height="10"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2.2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      style={{
                                        transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                        transition: 'transform 0.15s ease',
                                      }}
                                    >
                                      <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                    <span>{isOpen ? 'Hide reason' : 'Show reason'}</span>
                                  </button>
                                </div>

                                {isOpen && (
                                  isReadOnly ? (
                                    item.reasoning ? (
                                      <div style={{ fontSize: 11, color: 'var(--qa-text-2)', marginTop: 4, padding: '4px 6px', background: 'var(--qa-card, #fff)', borderRadius: 4, border: '1px solid var(--qa-border-sub)' }}>
                                        {item.reasoning}
                                      </div>
                                    ) : null
                                  ) : (
                                    <AutoTextarea
                                      value={item.reasoning}
                                      onChange={e => handleReasoningChange(p, e.target.value)}
                                      placeholder={`Reasoning or transcript quote for ${def.name}…`}
                                      style={{
                                        width: '100%',
                                        minHeight: 36,
                                        fontSize: 11,
                                        border: '1px solid var(--qa-border)',
                                        borderRadius: 6,
                                        padding: '6px 8px',
                                        outline: 'none',
                                        resize: 'vertical',
                                        fontFamily: 'inherit',
                                        marginTop: 4,
                                      }}
                                    />
                                  )
                                )}
                              </>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                ))
              ) : (
                Object.keys(CALL_IQS_WEIGHTS).map(p => {
                  const item = paramState[p] || { score: 'NA', reasoning: '' };
                  const isChallenged = challengedMap.has(p);
                  const challengedNote = challengedMap.get(p);

                  return (
                    <div
                      key={p}
                      style={{
                        padding: 10,
                        background: isChallenged ? '#fffbeb' : 'var(--qa-gray-50)',
                        border: `1px solid ${isChallenged ? 'var(--marker)' : 'var(--qa-border-sub)'}`,
                        borderRadius: 8
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--qa-text)' }}>
                          {PARAM_NAMES[p]} <span style={{ fontSize: 10, color: 'var(--qa-text-3)' }}>({CALL_IQS_WEIGHTS[p]}%)</span>
                        </span>
                        {isReadOnly ? (
                          <ScoreBadge score={item.score} />
                        ) : (
                          <div style={{ display: 'flex', gap: 4 }}>
                            {['Yes', 'Half', 'No', 'NA'].map(val => (
                              <button
                                key={val}
                                onClick={() => handleScoreChange(p, val)}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: 4,
                                  fontSize: 11,
                                  fontWeight: item.score === val ? 700 : 500,
                                  border: '1px solid var(--qa-border)',
                                  background: item.score === val ? 'var(--ink)' : 'var(--qa-card)',
                                  color: item.score === val ? 'var(--ink-fg)' : 'var(--qa-text)',
                                  cursor: 'pointer'
                                }}
                              >
                                {val === 'Half' ? 'Partial' : val}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {isChallenged && (
                        <div style={{ margin: '4px 0', padding: '4px 6px', background: 'var(--sunk)', border: '1px solid var(--line-strong)', borderRadius: 4, fontSize: 11, color: 'var(--qa-text)' }}>
                          <strong>Challenged by {dispute?.raisedByRole === 'tl' || dispute?.raisedBy === 'TL' ? 'Team Lead' : 'Agent'}:</strong> {challengedNote || 'No specific note'}
                        </div>
                      )}

                      {/* Dropdown toggle for reasoning: default open for No & Partial, closed for Yes & NA */}
                      {(() => {
                        const isOpen = isReasonOpen(p, item.score);
                        const hasReasonContent = Boolean(item.reasoning && item.reasoning.trim());
                        if (isReadOnly && !hasReasonContent) return null;

                        return (
                          <>
                            <div style={{ display: 'flex', alignItems: 'center', marginTop: 4 }}>
                              <button
                                type="button"
                                onClick={() => toggleParamReason(p, item.score)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  padding: '2px 4px',
                                  background: 'transparent',
                                  border: 'none',
                                  borderRadius: 4,
                                  cursor: 'pointer',
                                  fontSize: 11,
                                  fontWeight: 500,
                                  color: 'var(--qa-text-3, #6b7280)',
                                }}
                              >
                                <svg
                                  width="10"
                                  height="10"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  style={{
                                    transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                    transition: 'transform 0.15s ease',
                                  }}
                                >
                                  <polyline points="6 9 12 15 18 9" />
                                </svg>
                                <span>{isOpen ? 'Hide reason' : 'Show reason'}</span>
                              </button>
                            </div>

                            {isOpen && (
                              isReadOnly ? (
                                item.reasoning ? (
                                  <div style={{ fontSize: 11, color: 'var(--qa-text-2)', marginTop: 4, padding: '4px 6px', background: 'var(--qa-card, #fff)', borderRadius: 4, border: '1px solid var(--qa-border-sub)' }}>
                                    {item.reasoning}
                                  </div>
                                ) : null
                              ) : (
                                <AutoTextarea
                                  value={item.reasoning}
                                  onChange={e => handleReasoningChange(p, e.target.value)}
                                  placeholder="Reasoning for this parameter score…"
                                  style={{
                                    width: '100%',
                                    minHeight: 36,
                                    fontSize: 11,
                                    border: '1px solid var(--qa-border)',
                                    borderRadius: 6,
                                    padding: '6px 8px',
                                    outline: 'none',
                                    resize: 'vertical',
                                    fontFamily: 'inherit',
                                    marginTop: 4,
                                  }}
                                />
                              )
                            )}
                          </>
                        );
                      })()}
                    </div>
                  );
                })
              )}
                </div>
              )}
            </div>

            {/* Submit evaluation override button placed directly below the 3 sections */}
            {!isReadOnly && (
              <div style={{ marginTop: 0 }}>
                <button
                  type="button"
                  disabled={saving || (showAiAudit && !auditSelection)}
                  onClick={handleSubmitOverride}
                  className="eval-submit"
                  style={{
                    width: '100%',
                    opacity: saving || (showAiAudit && !auditSelection) ? 0.45 : 1,
                    cursor: saving || (showAiAudit && !auditSelection) ? 'not-allowed' : 'pointer',
                  }}
                >
                  {saving ? 'Saving…' : (isReviewMode ? 'Resolve Dispute & Submit Review' : 'Submit Evaluation Override')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );

  if (standalone) {
    return (
      <div className="eval-panel-cell" style={{ padding: 0, background: 'var(--qa-gray-50)', borderRadius: 8 }}>
        {panelContent}
      </div>
    );
  }

  return (
    <tr className="eval-panel-row">
      <td colSpan={colSpan} className="eval-panel-cell" style={{ padding: 0, background: 'var(--qa-gray-50)', borderBottom: '1px solid var(--qa-border)' }}>
        {panelContent}
      </td>
    </tr>
  );
}

