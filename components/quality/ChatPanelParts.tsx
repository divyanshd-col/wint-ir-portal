'use client';

import { useState } from 'react';
import { ExpandToggle, ExpandBackdrop } from './PanelExpand';
import TranscriptStream, { SystemNotesToggle } from './TranscriptBubbles';
import type { TxMessage } from './transcript-events';
import { COMPLIANCE_GATES_LIST, CloseButton, type GateParamState } from './CxEmailSharedBlocks';
import AutoTextarea from './AutoTextarea';
import ScoreRing from './ScoreRing';
import { holdPage } from './holdPage';
import Skeleton from '@/components/shell/Skeleton';

/*
 * The opened row of a chat, in pieces. The agent's panel (components/ir/IRScorePanel) and the one team leads and
 * QA use (EvalPanel) are both built from these, so they look the same. What a role may see or change is decided
 * in the panel: a card without its change handlers is read-only.
 */

/** The row itself: transcript on the left, `children` (score and parameters) on the right. */
export function ChatPanel({ colSpan, messages, calls, loading, headStart, headEnd, belowHead, children }: {
  colSpan: number;
  messages: TxMessage[];
  calls?: any[];
  loading: boolean;
  headStart?: React.ReactNode;
  headEnd?: React.ReactNode;
  belowHead?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showSystem, setShowSystem] = useState(false);
  const empty = !messages.length && !calls?.length;
  return (
    <tr className="eval-panel-row" ref={holdPage}>
      <td colSpan={colSpan} className="eval-panel-cell" style={{ maxWidth: 0, overflow: 'hidden' }}>
        {expanded && <ExpandBackdrop onClick={() => setExpanded(false)} />}
        <div className={`eval-wrap${expanded ? ' is-expanded' : ''}`}>
          <div className="eval-pane">
            <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--qa-border)', display: 'flex', alignItems: 'center', gap: 6, minHeight: 52, flexShrink: 0, minWidth: 0, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)', marginRight: 4, flexShrink: 0 }}>Transcript</span>
              {headStart}
              <SystemNotesToggle messages={messages} on={showSystem} onToggle={() => setShowSystem(v => !v)} />
              <ExpandToggle expanded={expanded} onToggle={() => setExpanded(e => !e)} />
              {headEnd}
            </div>
            {belowHead}
            <div className="eval-scroll-t" style={{ flex: 1, minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', padding: '16px 14px', display: 'flex', flexDirection: 'column' }}>
              {loading || empty ? (
                <div style={{ color: 'var(--qa-text-3)', fontSize: 13, textAlign: 'center', marginTop: 40 }}>
                  {loading ? <Skeleton label="Loading transcript" /> : 'No transcript available'}
                </div>
              ) : <TranscriptStream messages={messages} calls={calls} showSystem={showSystem} />}
            </div>
          </div>
          <div className="eval-pane">{children}</div>
        </div>
      </td>
    </tr>
  );
}

/** Score ring, agent, and one line of details (`children`). */
export function PanelHead({ score, agentName, action, onClose, children }: {
  score: number | null;
  agentName: string;
  action?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div style={{ padding: 16, borderBottom: '1px solid var(--qa-border)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14 }}>
      <ScoreRing score={score} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--qa-text)' }}>{agentName || '—'}</div>
        <div style={{ fontSize: 12, color: 'var(--qa-text-3)', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: '0 8px' }}>{children}</div>
      </div>
      {action}
      <CloseButton onClick={onClose} />
    </div>
  );
}

export type PanelTab = 'agent' | 'bot' | 'thread';

export function PanelTabs({ active, onSelect, bot, thread }: { active: PanelTab; onSelect: (t: PanelTab) => void; bot: boolean; thread: boolean }) {
  const tab = (key: PanelTab, label: string) => (
    <button type="button" role="tab" aria-selected={active === key} className="eval-rtab" onClick={() => onSelect(key)}>{label}</button>
  );
  return (
    <div role="tablist" className="eval-rtabs">
      {tab('agent', bot ? 'Agent Parameters' : 'Parameters')}
      {bot && tab('bot', 'Bot Parameters')}
      {thread && tab('thread', 'Dispute')}
    </div>
  );
}

const card: React.CSSProperties = { borderRadius: 8, border: '1px solid var(--qa-border)', background: 'var(--qa-card)', overflow: 'hidden' };

function CardToggle({ open, onToggle, title, note, children }: { open: boolean; onToggle: () => void; title: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} style={{ flex: 1, minWidth: 0, width: '100%', padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--qa-text-2)' }}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 0.2s ease' }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text)' }}>{title}</span>
        {note}
      </span>
      {children}
    </button>
  );
}

const isBorderline = (g: GateParamState) => g.status !== 'fail' && !!(g.hasBorderline || g.reasoning?.includes('Borderline:'));
const borderlineChip = <span className="eval-chip" style={{ background: 'var(--color-background-warning)', color: 'var(--color-text-warning)', border: '1px solid var(--color-border-warning)' }}>Needs Manual Check (Borderline)</span>;

/** Compliance gates, folded by default. Read-only without `onStatus` and `onReason`. */
export function GatesCard({ gates, naNotes = false, onStatus, onReason }: {
  gates: Record<string, GateParamState>;
  /** Also show the note left on a gate marked NA. */
  naNotes?: boolean;
  onStatus?: (key: string, status: GateParamState['status']) => void;
  onReason?: (key: string, reasoning: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const all = Object.values(gates);
  const failed = all.some(g => g.status === 'fail');
  return (
    <div style={{ ...card, margin: '12px 16px' }}>
      <div style={{ background: open ? 'var(--qa-fill-light)' : undefined }}>
        <CardToggle open={open} onToggle={() => setOpen(o => !o)} title="Compliance Gates" note={!failed && all.some(isBorderline) && borderlineChip}>
          <span className={`eval-chip ${failed ? 'fail' : 'pass'}`}>{failed ? 'BREACHED' : 'PASS'}</span>
        </CardToggle>
      </div>
      {open && (
        <div className={`eval-gates${failed ? ' failed' : ''}`} style={{ borderTop: '1px solid var(--qa-border)', margin: 0, borderRadius: 0 }}>
          {COMPLIANCE_GATES_LIST.map(g => {
            const gate: GateParamState = gates[g.key] || { status: 'pass', reasoning: '' };
            const fail = gate.status === 'fail';
            const borderline = isBorderline(gate);
            const na = naNotes && gate.status === 'not_applicable';
            return (
              <div key={g.key} className="eval-gate">
                <div style={{ minWidth: 0 }}>
                  <b>{g.shortLabel}</b>
                  <small>{g.label.split('(')[1]?.replace(')', '') || g.label}</small>
                  {borderline && <> {borderlineChip}</>}
                </div>
                <div className="eval-seg gate" role="group" aria-label={`${g.shortLabel} result`}>
                  {([['Pass', 'pass'], ['Breach', 'fail'], ['NA', 'not_applicable']] as const).map(([label, val]) => (
                    <button key={val} type="button" data-v={val} aria-pressed={gate.status === val} disabled={!onStatus} onClick={() => onStatus?.(g.key, val)}>{label}</button>
                  ))}
                </div>
                {onReason && (fail || borderline) ? (
                  <div className="eval-gate-extra">
                    <div className="eval-reason-label" style={fail ? undefined : { color: 'var(--color-text-warning)' }}>{fail ? 'Reason for Breach:' : 'Borderline — Needs Manual QA Check:'}</div>
                    <AutoTextarea className="eval-reason-input" value={gate.reasoning} onChange={e => onReason(g.key, e.target.value)} placeholder="Specify reason / citation for this compliance breach…" rows={2} />
                  </div>
                ) : gate.reasoning && (fail || borderline || na) ? (
                  <div className="eval-gate-extra eval-reason" style={fail ? undefined : { background: 'var(--color-background-warning)', borderColor: 'var(--color-border-warning)', color: 'var(--color-text-warning)' }}>
                    <strong>{fail ? 'Reason: ' : borderline ? 'Manual Check (Borderline): ' : 'Note: '}</strong>{gate.reasoning}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The fold-out list of parameters. `action` sits beside the title (the team lead's override switch). */
export function ParamsCard({ open, onToggle, badge, action, children }: { open: boolean; onToggle: () => void; badge: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ ...card, margin: '0 16px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', background: open ? 'var(--qa-fill-light)' : undefined }}>
        <CardToggle open={open} onToggle={onToggle} title="Parameters">
          <span className="eval-chip eval-chip-disputed">{badge}</span>
        </CardToggle>
        {action}
      </div>
      {open && <div style={{ borderTop: '1px solid var(--qa-border)' }}>{children}</div>}
    </div>
  );
}

const darkTag: React.CSSProperties = { background: 'var(--ink)', color: 'var(--ink-fg)', display: 'inline-block' };

/** One parameter: 1 Yes, 0.5 Half, 0 No, null NA. Read-only without `onScore` / `onReasoning`; `onPick` adds a checkbox for raising a dispute. */
export function ParamRow({ name, weight, score, reasoning, tag, note, picked = false, onPick, onScore, onReasoning }: {
  name: string;
  weight: string;
  score: number | null;
  reasoning: string;
  tag?: string;
  /** What was written about this parameter in the dispute. */
  note?: { by: string; text: string };
  picked?: boolean;
  onPick?: () => void;
  onScore?: (score: number | null) => void;
  onReasoning?: (text: string) => void;
}) {
  const marked = !!tag || picked;
  const title = <>{name}<span className="eval-weight">{weight}</span>{tag && <span className="eval-chip" style={{ ...darkTag, marginLeft: 8 }}>{tag}</span>}</>;
  return (
    <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--qa-border-sub)', ...(marked ? { background: 'var(--qa-gray-50)', boxShadow: 'inset 3px 0 0 var(--qa-gray-700)' } : {}) }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' }}>
        {onPick ? (
          <label style={{ fontSize: 13, fontWeight: 500, flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <input type="checkbox" checked={picked} onChange={onPick} style={{ width: 15, height: 15, flexShrink: 0, accentColor: 'var(--accent)' }} />
            <span>{title}</span>
          </label>
        ) : <span style={{ fontSize: 13, fontWeight: 500, flex: 1, minWidth: 0 }}>{title}</span>}
        <div className="eval-seg" role="group" aria-label={`${name} score`}>
          {([['Yes', 1], ['Half', 0.5], ['No', 0], ['NA', null]] as const).map(([label, val]) => (
            <button key={label} type="button" aria-pressed={score === val} disabled={!onScore} onClick={() => onScore?.(val)}>{label}</button>
          ))}
        </div>
      </div>
      {(reasoning || onReasoning) && (
        <AutoTextarea
          aria-label={`${name} reasoning`}
          value={reasoning}
          onChange={e => onReasoning?.(e.target.value)}
          readOnly={!onReasoning}
          placeholder={onReasoning ? 'Add reasoning…' : ''}
          style={{ marginTop: 8, width: '100%', border: '1px solid transparent', borderRadius: 6, padding: '6px 8px', fontSize: 12, color: 'var(--qa-text-2)', lineHeight: 1.5, fontFamily: 'inherit', background: 'transparent', outline: 'none', cursor: onReasoning ? 'text' : 'default' }}
          onFocus={e => { if (onReasoning) { e.target.style.background = 'var(--qa-card)'; e.target.style.borderColor = 'var(--qa-text)'; } }}
          onBlur={e => { e.target.style.background = 'transparent'; e.target.style.borderColor = 'transparent'; }}
        />
      )}
      {note && (
        <div style={{ marginTop: 8, fontSize: 12, color: 'var(--qa-text-2)', background: 'var(--qa-card)', border: '1px solid var(--qa-border)', borderRadius: 6, padding: '8px 10px', lineHeight: 1.5 }}>
          <span className="eval-chip" style={{ ...darkTag, marginBottom: 4 }}>{note.by}</span>
          <div>{note.text}</div>
        </div>
      )}
    </div>
  );
}
