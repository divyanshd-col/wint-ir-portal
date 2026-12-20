'use client';

import TicketLinkButton from '@/components/quality/TicketLinkButton';
import { ExpandToggle, ExpandBackdrop } from '@/components/quality/PanelExpand';
import { renderContentWithLinks } from '@/components/quality/TranscriptBubbles';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { CSSProperties } from 'react';
import {
  PARAM_ORDER, PARAM_NAMES, WEIGHTS, calculateIQS, ParamScore,
  BOT_PARAM_ORDER, BOT_PARAM_NAMES, BOT_WEIGHTS,
  V3_PARAM_ORDER, V3_PARAM_NAMES, V3_WEIGHTS,
  isV4Evaluation, getDisputeClassification, formatParamLabel,
} from '@/lib/quality';
import { resolveParamCell } from '@/lib/param-keys';
import { DisputeThread } from '@/components/quality/DisputeThread';
import { COMPLIANCE_GATES_LIST, resolveChatGateData as resolveGateData, type GateParamState } from '@/components/quality/CxEmailSharedBlocks';
import { isActivityEvent } from '@/components/quality/transcript-events';
import ScoreRing from '@/components/quality/ScoreRing';
import { maskText, renderMasked } from '@/components/quality/mask';
import Skeleton from '@/components/shell/Skeleton';

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

interface ChallengedParam {
  param: string;
  note: string;
}

interface TranscriptMsg {
  role: 'user' | 'assistant' | 'bot' | 'system' | 'note';
  content: string;
  timestamp?: string;
}

interface IRScorePanelProps {
  chatId: string;
  agentName: string;
  iqsScore: number | null;
  botIqsScore?: number | null;
  closedAt: string;
  parameters: Record<string, any> | null;
  gates?: any;
  mode: 'evaluated' | 'pending' | 'reviewed';
  challengedParams?: ChallengedParam[];
  agentNote?: string;
  reviewNote?: string;
  reviewedBy?: string;
  flaggedAt?: string;
  reviewedAt?: string;
  colSpan: number;
  flagId?: string;
  flagStatus?: string;
  originalScore?: number | null;
  initialDisputing?: boolean;
  hideRaiseDisputeButton?: boolean;
  onClose: () => void;
  onDisputeRaised?: () => void;
}

// Resolves each canonical parameter (v3 or v4) via the shared, backward-compatible
// key resolver — a chat scored under any historical key dialect still displays.
// (Deliberately NOT a v4→v3 KEY_MAP: folding v4 params onto v3 names is the drift
// this branch removed, and it collapses 0.5 half-scores to NA.)
type DisplayScore = 'Yes' | 'No' | 'NA' | 'Half';

function normalizeParams(raw: Record<string, any> | null, paramOrder: string[], isBot: boolean) {
  if (!raw) return {} as Record<string, { score: DisplayScore; reasoning: string }>;
  const safe = isBot
    ? (raw.__bot_parameters || (raw.__agent_parameters ? {} : raw))
    : (raw.__agent_parameters || raw);
  const out: Record<string, { score: DisplayScore; reasoning: string }> = {};
  for (const pascal of paramOrder) {
    const cell = resolveParamCell(safe, pascal);
    // v4 uses 0.5 for half credit — surface it as 'Half' rather than collapsing to NA.
    const sc: DisplayScore = cell.score === true || cell.score === 1 || cell.score === 'Yes'
      ? 'Yes'
      : cell.score === 0.5 || cell.score === 'Half'
      ? 'Half'
      : cell.score === false || cell.score === 0 || cell.score === 'No'
      ? 'No'
      : 'NA';
    out[pascal] = { score: sc, reasoning: cell.comment ?? cell.reasoning ?? '' };
  }
  return out;
}

export default function IRScorePanel({
  chatId, agentName, iqsScore, botIqsScore, closedAt, parameters, gates, mode,
  challengedParams = [], agentNote, reviewNote, reviewedBy, flaggedAt, reviewedAt, colSpan, flagId,
  originalScore, initialDisputing = false, hideRaiseDisputeButton = false, onClose, onDisputeRaised, flagStatus,
}: IRScorePanelProps) {
  const [activeTab, setActiveTab] = useState<'agent' | 'bot'>('agent');
  const isV4 = isV4Evaluation(parameters);
  const activeParamOrder = activeTab === 'bot'
    ? BOT_PARAM_ORDER
    : (isV4 ? PARAM_ORDER : V3_PARAM_ORDER);
  const activeParamNames = activeTab === 'bot'
    ? BOT_PARAM_NAMES
    : (isV4 ? PARAM_NAMES : V3_PARAM_NAMES);
  const activeWeights = activeTab === 'bot'
    ? BOT_WEIGHTS
    : (isV4 ? WEIGHTS : V3_WEIGHTS);
  const params = normalizeParams(parameters, activeParamOrder, activeTab === 'bot');
  const currentScore = activeTab === 'bot'
    ? (botIqsScore ?? parameters?.__scores?.bot_iqs ?? null)
    : (iqsScore ?? parameters?.__scores?.agent_iqs ?? null);

  const fallbackScore = (() => {
    const scMap: Record<string, ParamScore> = {};
    for (const [k, v] of Object.entries(params)) {
      scMap[k] = v.score;
    }
    return calculateIQS(scMap, activeTab === 'bot', isV4);
  })();
  const displayedScore = currentScore ?? fallbackScore;

  const [transcript, setTranscript] = useState<TranscriptMsg[]>([]);
  const [txLoading, setTxLoading] = useState(true);
  const [isComplianceOpen, setIsComplianceOpen] = useState(false);
  const [isParametersOpen, setIsParametersOpen] = useState(Boolean(initialDisputing));
  const [disputing, setDisputing] = useState(Boolean(initialDisputing));
  useEffect(() => {
    if (initialDisputing) {
      setDisputing(true);
      setIsParametersOpen(true);
    }
  }, [initialDisputing]);

  const gatesData = gates || (parameters as any)?.__gates || (parameters as any)?.gates;
  const gateState = useMemo(() => {
    const map: Record<string, GateParamState> = {};
    COMPLIANCE_GATES_LIST.forEach(g => {
      map[g.key] = resolveGateData(gatesData, g.key, g.altKey, parameters);
    });
    return map;
  }, [gatesData, parameters]);
  const gateFail = useMemo(() => Object.values(gateState).some(g => g.status === 'fail'), [gateState]);
  const hasBorderline = useMemo(
    () => !gateFail && Object.values(gateState).some(g => g.status !== 'fail' && (g.hasBorderline || g.reasoning?.includes('Borderline:'))),
    [gateState, gateFail]
  );
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [sharedNote, setSharedNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [disputeDone, setDisputeDone] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setActiveTab('agent');
  }, [chatId]);

  useEffect(() => {
    setTxLoading(true);
    fetch(`/api/quality/transcript?chatId=${encodeURIComponent(chatId)}`)
      .then(r => r.json())
      .then(d => {
        const raw: any[] = d.timedMessages ?? d.messages ?? d.transcript ?? [];
        const msgs: TranscriptMsg[] = Array.isArray(raw) ? raw.map(m => ({
          role: /^(private|internal) note$/i.test(m.sender ?? '') ? 'note' : m.role ?? (isActivityEvent(m.sender, m.content ?? m.text) ? 'system' : m.sender === 'user' ? 'user' : m.sender === 'bot' ? 'bot' : 'assistant'),
          content: m.content ?? m.text ?? '',
          timestamp: m.timestamp,
        })) : [];
        setTranscript(msgs);
      })
      .catch(() => {})
      .finally(() => setTxLoading(false));
  }, [chatId]);

  const togglePick = useCallback((param: string) => {
    const pickKey = `${activeTab}:${param}`;
    setPicks(prev => {
      const next = new Set(prev);
      if (next.has(pickKey)) next.delete(pickKey); else next.add(pickKey);
      return next;
    });
  }, [activeTab]);

  const startDisputing = useCallback(() => {
    setDisputing(true);
    setIsParametersOpen(true);
    setPicks(new Set());
  }, []);

  const canSubmit = picks.size > 0 && sharedNote.trim().length > 0;

  const submitDispute = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const challenged = [...picks].map(p => ({ param: p, note: sharedNote.trim() }));
      const res = await fetch('/api/quality/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          challengedParams: challenged,
          agentNote: sharedNote.trim(),
          raisedByRole: 'ir',
          originalScore: displayedScore,
        }),
      });
      if (!res.ok) throw new Error('Failed to submit dispute');
      setDisputeDone(true);
      setDisputing(false);
      onDisputeRaised?.();
    } catch (e: any) {
      setError(e.message || 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelDisputing = () => { setDisputing(false); setPicks(new Set()); setSharedNote(''); };

  const date = closedAt ? new Date(closedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const isRejected = reviewNote?.toLowerCase().includes('reject');

  const pendingStatusLabel = flagStatus === 'tl_forwarded' ? 'Under Review' : 'Raised';
  const reviewedOutcome = isRejected ? 'Rejected' : 'Accepted';

  return (
    <tr style={{ background: 'var(--qa-gray-50)' }}>
      <td colSpan={colSpan} className="eval-panel-cell" style={{ padding: '0 16px 16px', maxWidth: 0 }}>
        {expanded && <ExpandBackdrop onClick={() => setExpanded(false)} />}
        <div className={`eval-wrap${expanded ? ' is-expanded' : ''}`} style={{ border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)' }}>
          {/* ── Left: transcript (same layout as the call panel) ── */}
          <div className="eval-pane">
            <div style={{ height: 52, padding: '0 12px', borderBottom: '1px solid var(--qa-border)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>Transcript</span>
              <TicketLinkButton id={chatId} label={`Chat ${chatId}`} />
              <ExpandToggle expanded={expanded} onToggle={() => setExpanded(e => !e)} />
            </div>

            {/* Transcript */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
              {txLoading ? (
                <div style={{ textAlign: 'center', color: 'var(--qa-text-3)', fontSize: 13, marginTop: 40 }}><Skeleton label="Loading transcript" /></div>
              ) : transcript.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--qa-text-3)', fontSize: 13, marginTop: 40 }}>No transcript available</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {transcript.map((msg, i) => {
                    const isAgent = msg.role === 'assistant' || msg.role === 'bot';
                    const isUser = msg.role === 'user';
                    const isSystem = msg.role === 'system';

                    const formatTs = (ts?: string) => {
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
                    };

                    // Private notes: collapsed and secrets masked, as in the QA chat view
                    if (msg.role === 'note') {
                      return (
                        <details key={i} className="eval-note">
                          <summary>
                            <span style={{ flexShrink: 0 }}>Robylon AI note{msg.timestamp ? ' · ' + formatTs(msg.timestamp) : ''}</span>
                            <span className="preview">{maskText(msg.content)}</span>
                          </summary>
                          <pre>{renderMasked(msg.content)}</pre>
                        </details>
                      );
                    }

                    if (isSystem) {
                      const systemTime = msg.timestamp
                        ? '  •  ' + formatTs(msg.timestamp)
                        : '';
                      return (
                        <div key={i} style={{ marginTop: i === 0 ? 0 : 8 }}>
                          <div style={{
                            background: 'var(--qa-gray-50)', border: '1px solid var(--qa-border-sub)', borderRadius: 8,
                            fontSize: 12, fontStyle: 'italic', color: 'var(--qa-text-2)',
                            textAlign: 'center', padding: '8px 14px', lineHeight: 1.5,
                          }}>
                            {msg.content}{systemTime}
                          </div>
                        </div>
                      );
                    }

                    const timeStr = msg.timestamp ? formatTs(msg.timestamp) : '';
                    const roleLabel = isUser ? 'INVESTOR' : msg.role === 'assistant' ? 'IR EXECUTIVE' : 'BOT';

                    return (
                      <div key={i} style={{ marginTop: i === 0 ? 0 : 8, display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-start' : 'flex-end' }}>
                        <div style={{ fontSize: 11, color: 'var(--qa-text-3)', marginBottom: 4 }}>
                          {roleLabel}{timeStr ? ` · ${timeStr}` : ''}
                        </div>
                        <div style={{
                          background: isUser ? 'var(--tx-cust-bg)' : 'var(--tx-agent-bg)',
                          color: isUser ? 'var(--tx-cust-fg)' : 'var(--tx-agent-fg)',
                          padding: '10px 14px', borderRadius: 18,
                          fontSize: 13, lineHeight: 1.5, maxWidth: '76%', overflowWrap: 'anywhere',
                        }}>
                          {renderContentWithLinks(maskText(msg.content), !isUser)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ── Right: score and parameters ── */}
          <div className="eval-pane">
            {/* Header */}
            <div style={{
              padding: 16, borderBottom: '1px solid var(--qa-border)', flexShrink: 0,
              display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 200 }}>
                <ScoreRing score={displayedScore} />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--qa-text)' }}>{agentName || '—'}</div>
                  <div style={{ fontSize: 12, color: 'var(--qa-text-3)', marginTop: 6 }}>
                    <span style={{ fontFamily: MONO }}>{chatId?.slice(0, 14)}</span>
                    {' · '}{date}
                  </div>
                </div>
              </div>

              {/* Dispute actions */}
              {mode === 'evaluated' && !disputeDone && !disputing && !hideRaiseDisputeButton && (
                <button
                  style={{
                    height: 32, padding: '0 16px', borderRadius: 8,
                    background: '#FFFFFF', border: '1px solid var(--qa-border)',
                    fontSize: 13, fontWeight: 500, color: 'var(--qa-text)', cursor: 'pointer', fontFamily: SANS,
                  }}
                  onClick={startDisputing}
                >
                  Raise Dispute
                </button>
              )}
              {mode === 'evaluated' && disputeDone && (
                <span style={{ fontSize: 13, color: 'var(--qa-text-3)' }}>Dispute raised</span>
              )}
              {mode === 'pending' && (
                <span style={{ fontSize: 13, color: 'var(--qa-text-3)' }}>{pendingStatusLabel}</span>
              )}
              {mode === 'reviewed' && (
                <span style={{ fontSize: 13, color: 'var(--qa-text-3)' }}>{reviewedOutcome}{reviewedBy ? ` by ${reviewedBy}` : ''}</span>
              )}

              {error && !disputing && <span style={{ fontSize: 12, color: '#DC2626' }}>{error}</span>}

              {/* Close */}
              <button
                style={{
                  width: 28, height: 28, border: '1px solid var(--qa-border)', borderRadius: 8,
                  background: '#FFFFFF', color: 'var(--qa-text-2)', cursor: 'pointer',
                  fontSize: 16, lineHeight: 1,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontFamily: SANS,
                }}
                onClick={onClose}
              >
                ×
              </button>
            </div>

            {/* QA Review / Resolution Banner */}
            {(mode === 'reviewed' || reviewNote) && (
              <div style={{
                margin: '12px 16px',
                padding: '10px 14px',
                borderRadius: 8,
                background: isRejected ? '#fef2f2' : '#f0fdf4',
                border: `1px solid ${isRejected ? '#fecaca' : '#bbf7d0'}`,
                fontSize: 12,
                color: isRejected ? '#991b1b' : '#166534',
                flexShrink: 0,
              }}>
                <div style={{ fontWeight: 600, marginBottom: reviewNote ? 4 : 0 }}>
                  QA Review: {reviewedOutcome}{reviewedBy ? ` by ${reviewedBy}` : ''}{reviewedAt ? ` · ${new Date(reviewedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}
                  {originalScore != null && displayedScore != null && originalScore !== displayedScore && (
                    <span style={{ marginLeft: 8, fontWeight: 500, color: 'var(--qa-text-2, #6B6B6B)' }}>
                      (Score revised: <span style={{ textDecoration: 'line-through' }}>{originalScore}</span> → <strong style={{ color: '#166534' }}>{displayedScore}</strong>)
                    </span>
                  )}
                </div>
                {reviewNote && <div style={{ color: isRejected ? '#7f1d1d' : '#14532d', lineHeight: 1.4 }}>{reviewNote}</div>}
              </div>
            )}

            {/* Dispute compose area */}
            {mode === 'evaluated' && disputing && (
              <div style={{
                flexShrink: 0, padding: '14px 16px',
                borderBottom: '1px solid var(--qa-border)', background: 'var(--qa-gray-50)',
              }}>
                <div style={{ fontSize: 13, color: 'var(--qa-text-2)', marginBottom: 8 }}>Reason for dispute</div>
                <textarea
                  ref={textareaRef}
                  style={{
                    width: '100%', height: 80, border: '1px solid var(--qa-border)', borderRadius: 8,
                    padding: '8px 10px', fontFamily: SANS, fontSize: 13, lineHeight: 1.5,
                    color: 'var(--qa-text)', resize: 'none', outline: 'none', background: '#FFFFFF',
                    boxSizing: 'border-box',
                  }}
                  placeholder="Describe what you think is incorrect and why (required)"
                  value={sharedNote}
                  onChange={e => setSharedNote(e.target.value)}
                  onFocus={e => { e.target.style.borderColor = '#111111'; }}
                  onBlur={e => { e.target.style.borderColor = 'var(--qa-border)'; }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  {error && <span style={{ fontSize: 12, color: '#DC2626' }}>{error}</span>}
                  {disputing && (
                    <>
                      <button
                        style={{
                          height: 32, padding: '0 16px', borderRadius: 8,
                          background: '#FFFFFF', border: '1px solid var(--qa-border)',
                          fontSize: 13, fontWeight: 500, color: 'var(--qa-text)', cursor: 'pointer', fontFamily: SANS,
                        }}
                        onClick={cancelDisputing}
                      >
                        Cancel
                      </button>
                      <button
                        style={{
                          height: 32, padding: '0 16px', borderRadius: 8,
                          background: '#111111', border: '1px solid #111111',
                          fontSize: 13, fontWeight: 500, color: '#fff',
                          cursor: canSubmit ? 'pointer' : 'default', fontFamily: SANS,
                          opacity: canSubmit ? 1 : 0.4,
                        }}
                        onClick={submitDispute}
                        disabled={!canSubmit || submitting}
                      >
                        {submitting ? 'Submitting…' : 'Submit Dispute'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Tab header */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 16px 0', borderBottom: '1px solid var(--qa-border)', flexShrink: 0,
            }}>
              <div style={{ display: 'flex', gap: 16 }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('agent')}
                  style={{
                    fontSize: 12, fontWeight: 600, paddingBottom: 8,
                    color: activeTab === 'agent' ? 'var(--qa-text)' : 'var(--qa-text-3)',
                    borderTop: 'none', borderLeft: 'none', borderRight: 'none',
                    borderBottom: activeTab === 'agent' ? '2px solid var(--qa-text)' : '2px solid transparent',
                    background: 'none', cursor: 'pointer', fontFamily: SANS,
                  }}
                >
                  Agent Parameters
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('bot')}
                  style={{
                    fontSize: 12, fontWeight: 600, paddingBottom: 8,
                    color: activeTab === 'bot' ? 'var(--qa-text)' : 'var(--qa-text-3)',
                    borderTop: 'none', borderLeft: 'none', borderRight: 'none',
                    borderBottom: activeTab === 'bot' ? '2px solid var(--qa-text)' : '2px solid transparent',
                    background: 'none', cursor: 'pointer', fontFamily: SANS,
                  }}
                >
                  Bot Parameters
                </button>
              </div>
              {disputing && (
                <span style={{ fontSize: 11, color: '#2563eb', fontWeight: 600, paddingBottom: 8 }}>
                  {picks.size} selected for dispute
                </span>
              )}
            </div>

            {disputing && (
              <div style={{
                fontSize: 12, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe',
                borderRadius: 6, padding: '8px 12px', margin: '4px 16px 8px', flexShrink: 0,
              }}>
                Select the parameter(s) to challenge below, and write your reason above.
              </div>
            )}



            {/* Compliance Gates + Collapsible Parameters */}
            <div style={{ flex: 1, overflowY: 'auto' }}>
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
                    {hasBorderline && (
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
                      const isFail = gItem.status === 'fail';
                      const isNA = gItem.status === 'not_applicable';
                      return (
                        <div key={g.key} className="eval-gate">
                          <div style={{ minWidth: 0 }}>
                            <b>{g.shortLabel}</b>
                            <small>{g.label.split('(')[1]?.replace(')', '') || g.label}</small>
                            {(gItem.hasBorderline || gItem.reasoning?.includes('Borderline:')) && !isFail && (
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
                                key={opt.val}
                                type="button"
                                data-v={opt.val}
                                aria-pressed={gItem.status === opt.val}
                                disabled
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                          {(isFail || isNA || gItem.hasBorderline || gItem.reasoning?.includes('Borderline:')) && gItem.reasoning && (
                            <div className="eval-gate-extra">
                              <div className="eval-reason-label">{isFail ? 'Reason for Breach:' : 'Compliance Note:'}</div>
                              <div className="eval-reason-readonly">{gItem.reasoning}</div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Parameters (collapsible, hidden by default unless disputing) */}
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
                    background: (isParametersOpen || disputing) ? 'var(--qa-fill-light, #f9fafb)' : 'var(--qa-card, #ffffff)',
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
                        transform: (isParametersOpen || disputing) ? 'rotate(180deg)' : 'rotate(0deg)',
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
                    {displayedScore != null ? `IQS ${Math.round(displayedScore)}%` : `${activeParamOrder.length} Parameters`}
                  </span>
                </button>

                {(isParametersOpen || disputing) && (
                <div style={{ borderTop: '1px solid var(--qa-border, #e5e7eb)' }}>
                {(() => {
                  return activeParamOrder.map((param, idx) => {
                  const entry = params[param];
                  const score = entry?.score || 'NA';
                  const reasoning = entry?.reasoning || '';
                  const pickKey = `${activeTab}:${param}`;
                  const dispChallenge = challengedParams.find(c => c.param === pickKey || (activeTab === 'agent' && c.param === param));
                  const isPicked = picks.has(pickKey);
                  const weight = activeWeights?.[param] != null ? `${Math.round((activeWeights[param] ?? 0) * 100)}%` : '';
                  const isLast = idx === activeParamOrder.length - 1;

                  const rowStyle: CSSProperties = {
                    padding: '14px 16px',
                    borderBottom: isLast ? 'none' : '1px solid var(--qa-border-sub)',
                    cursor: disputing ? 'pointer' : 'default',
                    background: isPicked ? 'var(--qa-gray-50)' : 'transparent',
                    boxShadow: isPicked ? 'inset 3px 0 0 var(--qa-gray-700)' : 'none',
                    transition: 'background 0.1s',
                  };

                  return (
                    <div
                      key={param}
                      style={rowStyle}
                      onClick={disputing ? () => togglePick(param) : undefined}
                      onMouseEnter={disputing ? e => { if (!isPicked) (e.currentTarget as HTMLElement).style.background = 'var(--qa-fill-light)'; } : undefined}
                      onMouseLeave={disputing ? e => { (e.currentTarget as HTMLElement).style.background = isPicked ? 'var(--qa-gray-50)' : 'transparent'; } : undefined}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {disputing && (
                          <input
                            type="checkbox"
                            checked={isPicked}
                            onChange={() => togglePick(param)}
                            onClick={e => e.stopPropagation()}
                            style={{ cursor: 'pointer', width: 16, height: 16, accentColor: '#111111' }}
                          />
                        )}
                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--qa-text)', flex: '0 1 auto' }}>
                          {activeParamNames[param] || param}
                        </span>
                      {dispChallenge && (mode === 'pending' || mode === 'reviewed') && (
                        <span style={{
                          height: 18, padding: '0 7px', borderRadius: 999,
                          background: '#2D2D31', color: '#fff',
                          fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
                          display: 'inline-flex', alignItems: 'center',
                        }}>
                          Disputed
                        </span>
                      )}
                      {isPicked && mode === 'evaluated' && (
                        <span style={{
                          height: 18, padding: '0 7px', borderRadius: 999,
                          background: '#2D2D31', color: '#fff',
                          fontSize: 10, fontWeight: 600, textTransform: 'uppercase',
                          display: 'inline-flex', alignItems: 'center',
                        }}>
                          Disputing
                        </span>
                      )}
                      {weight && (
                        <span style={{ fontSize: 11, color: 'var(--qa-text-3)', fontFamily: MONO, marginLeft: 'auto', flexShrink: 0 }}>
                          {weight}
                        </span>
                      )}
                      <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                        {(['Yes', 'Half', 'No', 'NA'] as const).map(opt => {
                          const selected = score === opt;
                          let bg = '#FFFFFF';
                          let color = '#D4D4D8';
                          let border = '1px solid var(--qa-fill-light)';

                          if (selected) {
                            if (opt === 'Yes') {
                              bg = '#DCFCE7';
                              color = '#15803D';
                              border = '1px solid #86EFAC';
                            } else if (opt === 'No') {
                              bg = '#FEE2E2';
                              color = '#B91C1C';
                              border = '1px solid #FCA5A5';
                            } else {
                              bg = 'var(--qa-fill-light)';
                              color = '#52525B';
                              border = '1px solid var(--qa-border)';
                            }
                          }

                          return (
                            <button
                              key={opt}
                              disabled
                              style={{
                                height: 28, padding: '0 9px', borderRadius: 8,
                                border,
                                background: bg,
                                color,
                                fontSize: 12, fontFamily: SANS, cursor: 'default',
                                fontWeight: selected ? 600 : 400,
                              }}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {reasoning && (
                      <div style={{
                        marginTop: 8, fontSize: 12, color: '#3F3F46', lineHeight: 1.5,
                        background: '#F8FAFC', padding: '8px 10px', borderRadius: 6,
                        border: '1px solid #E2E8F0',
                      }}>
                        {reasoning}
                      </div>
                    )}
                    {dispChallenge && (mode === 'pending' || mode === 'reviewed') && (
                      <div style={{
                        marginTop: 10, fontSize: 12, color: 'var(--qa-text-2)',
                        background: '#FFFFFF', border: '1px solid var(--qa-border)',
                        borderRadius: 6, padding: '8px 10px',
                        display: 'flex', flexDirection: 'column', gap: 4,
                      }}>
                        Your note: {dispChallenge.note}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
                </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}
