'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  PARAM_ORDER, PARAM_NAMES, WEIGHTS, calculateIQS, ParamScore,
  BOT_PARAM_ORDER, BOT_PARAM_NAMES, BOT_WEIGHTS,
  V3_PARAM_ORDER, V3_PARAM_NAMES, V3_WEIGHTS,
  isV4Evaluation,
} from '@/lib/quality';
import { resolveParamCell } from '@/lib/param-keys';
import { COMPLIANCE_GATES_LIST, resolveChatGateData as resolveGateData, type GateParamState } from '@/components/quality/CxEmailSharedBlocks';
import { ChatPanel, GatesCard, PanelHead, PanelTabs, ParamRow, ParamsCard } from '@/components/quality/ChatPanelParts';
import type { TxMessage } from '@/components/quality/transcript-events';
import { IrDisputeComposeBox } from '@/components/ir/IrDisputeBlocks';

/** The opened row of an agent's own chat: read-only scores, and raising a dispute. Drawn with the same pieces as the team lead's EvalPanel. */
interface IRScorePanelProps {
  chatId: string;
  agentName: string;
  iqsScore: number | null;
  botIqsScore?: number | null;
  closedAt: string;
  parameters: Record<string, any> | null;
  gates?: any;
  mode: 'evaluated' | 'pending' | 'reviewed';
  challengedParams?: { param: string; note: string }[];
  /** The dispute conversation. It gets its own tab beside the parameters, and opens on it. */
  thread?: React.ReactNode;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  colSpan: number;
  flagStatus?: string;
  originalScore?: number | null;
  /** The agent pressed Raise Dispute on this row. */
  disputing?: boolean;
  onCancelDispute?: () => void;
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

const SCORE_VALUE: Record<DisplayScore, number | null> = { Yes: 1, Half: 0.5, No: 0, NA: null };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function IRScorePanel({
  chatId, agentName, iqsScore, botIqsScore, closedAt, parameters, gates, mode, challengedParams = [], thread,
  reviewNote, reviewedBy, reviewedAt, colSpan, flagStatus, originalScore, disputing: composing = false, onCancelDispute, onClose, onDisputeRaised,
}: IRScorePanelProps) {
  const [tab, setTab] = useState<'agent' | 'bot'>('agent');
  const [onThread, setOnThread] = useState(true);
  const threadOpen = !!thread && onThread;
  const isV4 = isV4Evaluation(parameters);
  const activeParamOrder = tab === 'bot'
    ? BOT_PARAM_ORDER
    : (isV4 ? PARAM_ORDER : V3_PARAM_ORDER);
  const activeParamNames = tab === 'bot'
    ? BOT_PARAM_NAMES
    : (isV4 ? PARAM_NAMES : V3_PARAM_NAMES);
  const activeWeights = tab === 'bot'
    ? BOT_WEIGHTS
    : (isV4 ? WEIGHTS : V3_WEIGHTS);
  const params = normalizeParams(parameters, activeParamOrder, tab === 'bot');
  const currentScore = tab === 'bot'
    ? (botIqsScore ?? parameters?.__scores?.bot_iqs ?? null)
    : (iqsScore ?? parameters?.__scores?.agent_iqs ?? null);

  const fallbackScore = (() => {
    const scMap: Record<string, ParamScore> = {};
    for (const [k, v] of Object.entries(params)) {
      scMap[k] = v.score;
    }
    return calculateIQS(scMap, tab === 'bot', isV4);
  })();
  const displayedScore = currentScore ?? fallbackScore;

  const [transcript, setTranscript] = useState<TxMessage[]>([]);
  const [txLoading, setTxLoading] = useState(true);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [disputeDone, setDisputeDone] = useState(false);
  const [error, setError] = useState('');
  const disputing = mode === 'evaluated' && composing && !disputeDone;

  useEffect(() => {
    setTxLoading(true);
    fetch(`/api/quality/transcript?chatId=${encodeURIComponent(chatId)}`)
      .then(r => r.json())
      .then(d => {
        const raw: any[] = d.timedMessages ?? d.messages ?? d.transcript ?? [];
        setTranscript(Array.isArray(raw) ? raw.map(m => ({ ...m, sender: m.sender ?? m.role ?? '', content: m.content ?? m.text ?? '' })) : []);
      })
      .catch(() => {})
      .finally(() => setTxLoading(false));
  }, [chatId]);

  const gatesData = gates || (parameters as any)?.__gates || (parameters as any)?.gates;
  const gateState = useMemo(() => Object.fromEntries(
    COMPLIANCE_GATES_LIST.map(g => [g.key, resolveGateData(gatesData, g.key, g.altKey, parameters)])
  ) as Record<string, GateParamState>, [gatesData, parameters]);

  const togglePick = (key: string) => setPicks(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const canSubmit = picks.size > 0 && note.trim().length > 0;

  const submitDispute = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const challenged = [...picks].map(param => ({ param, note: note.trim() }));
      const res = await fetch('/api/quality/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          challengedParams: challenged,
          agentNote: note.trim(),
          raisedByRole: 'ir',
          originalScore: displayedScore,
        }),
      });
      if (!res.ok) throw new Error('Failed to submit dispute');
      setDisputeDone(true);
      onDisputeRaised?.();
    } catch (e: any) {
      setError(e.message || 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelDisputing = () => { setPicks(new Set()); setNote(''); setError(''); onCancelDispute?.(); };

  const rejected = !!reviewNote?.toLowerCase().includes('reject');
  const outcome = `${rejected ? 'Rejected' : 'Accepted'}${reviewedBy ? ` by ${reviewedBy}` : ''}`;
  const status = mode === 'pending' ? (flagStatus === 'tl_forwarded' ? 'Under Review' : 'Raised') : mode === 'reviewed' ? outcome : disputeDone ? 'Dispute raised' : null;

  return (
    <ChatPanel colSpan={colSpan} messages={transcript} loading={txLoading}>
      <PanelHead score={displayedScore} agentName={agentName} onClose={onClose} action={status && <span className="eval-chip eval-chip-disputed">{status}</span>}>
        <span style={{ fontFamily: 'var(--qa-mono)', color: 'var(--qa-text-2)' }}>{chatId}</span>
        <span>·</span>
        <span>{closedAt ? day(closedAt) : '—'}</span>
      </PanelHead>

      {(mode === 'reviewed' || reviewNote) && (
        <div style={{ margin: '12px 16px 0', padding: '10px 14px', borderRadius: 8, fontSize: 12, lineHeight: 1.5, flexShrink: 0, color: 'var(--qa-text)', background: rejected ? 'var(--fail-soft)' : 'var(--pass-soft)' }}>
          <div style={{ fontWeight: 600, color: rejected ? 'var(--fail)' : 'var(--pass)' }}>
            QA Review: {outcome}{reviewedAt ? ` · ${day(reviewedAt)}` : ''}
            {originalScore != null && displayedScore != null && originalScore !== displayedScore && (
              <span style={{ marginLeft: 8, fontWeight: 500, color: 'var(--qa-text-2)' }}>(Score revised: <s>{originalScore}</s> → <strong>{displayedScore}</strong>)</span>
            )}
          </div>
          {reviewNote && <div>{reviewNote}</div>}
        </div>
      )}

      <PanelTabs active={threadOpen ? 'thread' : tab} bot thread={!!thread} onSelect={t => { setOnThread(t === 'thread'); if (t !== 'thread') setTab(t); }} />
      <div className="eval-scroll-r" style={{ flex: 1, overflowY: 'auto' }}>
        {thread && <div className="eval-thread" hidden={!threadOpen}>{thread}</div>}
        <div hidden={threadOpen}>
          <GatesCard gates={gateState} naNotes />
          <ParamsCard open={paramsOpen || disputing} onToggle={() => setParamsOpen(o => !o)} badge={displayedScore != null ? `IQS ${Math.round(displayedScore)}%` : `${activeParamOrder.length} Parameters`}>
            {activeParamOrder.map(param => {
              const key = `${tab}:${param}`;
              const challenged = mode !== 'evaluated' ? challengedParams.find(c => c.param === key || (tab === 'agent' && c.param === param)) : undefined;
              return (
                <ParamRow
                  key={key}
                  name={activeParamNames[param] || param}
                  weight={activeWeights?.[param] != null ? `${Math.round((activeWeights[param] ?? 0) * 100)}%` : ''}
                  score={SCORE_VALUE[params[param]?.score ?? 'NA']}
                  reasoning={params[param]?.reasoning || ''}
                  tag={challenged && 'Disputed'}
                  note={challenged && { by: 'Your note', text: challenged.note }}
                  picked={picks.has(key)}
                  onPick={disputing ? () => togglePick(key) : undefined}
                />
              );
            })}
          </ParamsCard>
        </div>
      </div>

      {error && <div role="alert" style={{ padding: '8px 16px', fontSize: 12, color: 'var(--fail)', background: 'var(--fail-soft)', flexShrink: 0 }}>{error}</div>}
      {disputing && (
        <IrDisputeComposeBox
          selectedCount={picks.size}
          note={note}
          onNoteChange={setNote}
          onCancel={cancelDisputing}
          onSubmit={submitDispute}
          submitting={submitting}
          helperText="Select parameter(s) to challenge above, then write your reason below."
        />
      )}
    </ChatPanel>
  );
}
