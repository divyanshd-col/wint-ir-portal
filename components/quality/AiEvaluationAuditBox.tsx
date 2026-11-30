'use client';

import React, { useEffect, useState } from 'react';

export type AiAuditSelection = 'accurate' | 'hallucinated' | null;

export interface AiAuditReasonOption {
  label: string;
  description: string;
}

export function getAiAuditReasonOptions(type: 'call' | 'chat' | 'email'): AiAuditReasonOption[] {
  const firstOption: AiAuditReasonOption =
    type === 'call'
      ? {
          label: 'Speaker or Transcript Mix-Up',
          description: 'Customer and agent swapped, misheard words, or missing audio',
        }
      : type === 'chat'
        ? {
            label: 'Chat / Speaker Context Mix-Up',
            description: 'AI blamed the agent for what the customer or bot said, or missed earlier messages in the chat',
          }
        : {
            label: 'Missed Prior Email Thread Context',
            description: "AI evaluated the agent's reply without taking context from previous email replies in the thread",
          };

  return [
    firstOption,
    {
      label: 'False Compliance Alert',
      description: "AI flagged a rule break that didn't happen",
    },
    {
      label: 'Missed Compliance Breach',
      description: 'Agent broke a rule, but AI marked it Pass',
    },
    {
      label: 'Scored Too Harshly',
      description: 'Agent did it right, but AI deducted points',
    },
    {
      label: 'Scored Too Leniently / Inflated',
      description: 'Agent missed things, but AI still gave full marks',
    },
    {
      label: 'Misunderstood Product or Policy',
      description: "AI misread Wint's rules/knowledge base or invented details",
    },
  ];
}

export function parseStoredAuditReasons(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

interface AiEvaluationAuditBoxProps {
  type: 'call' | 'chat' | 'email';
  id: string;
  onSelectionChange?: (selection: AiAuditSelection) => void;
  onValidChange?: (isValid: boolean) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  style?: React.CSSProperties;
}

export default function AiEvaluationAuditBox({
  type,
  id,
  onSelectionChange,
  onValidChange,
  open: controlledOpen,
  onOpenChange,
  style,
}: AiEvaluationAuditBoxProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [auditSelection, setAuditSelection] = useState<AiAuditSelection>(null);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const options = getAiAuditReasonOptions(type);

  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    if (controlledOpen === undefined) setInternalOpen(next);
  };

  const computeValid = (sel: AiAuditSelection, reasons: string[]) =>
    sel === 'accurate' || (sel === 'hallucinated' && reasons.length > 0);

  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`/api/cx/qa/mark-ai-audit?type=${type}&id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live || !d) return;
        const sel: AiAuditSelection =
          d.ai_hallucinated === true ? 'hallucinated' : d.ai_hallucinated === false ? 'accurate' : null;
        const parsedReasons = parseStoredAuditReasons(d.ai_hallucination_reason);
        setAuditSelection(sel);
        setSelectedReasons(parsedReasons);
        onSelectionChange?.(sel);
        onValidChange?.(computeValid(sel, parsedReasons));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, id]);

  const saveAudit = async (hallucinated: boolean | null, reasonsList: string[]) => {
    if (!id) return;
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch('/api/cx/qa/mark-ai-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          id,
          ai_hallucinated: hallucinated,
          ai_hallucination_reason: hallucinated ? reasonsList.join(' | ') : '',
        }),
      });
      if (res.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } catch (err) {
      console.error('[AiEvaluationAuditBox] Failed to save AI audit:', err);
    } finally {
      setSaving(false);
    }
  };

  const toggleReason = (label: string) => {
    const next = selectedReasons.includes(label)
      ? selectedReasons.filter((r) => r !== label)
      : [...selectedReasons, label];
    setSelectedReasons(next);
    onValidChange?.(computeValid(auditSelection, next));
    saveAudit(true, next);
  };

  const isComplete = computeValid(auditSelection, selectedReasons);

  return (
    <div
      style={{
        marginBottom: 12,
        borderRadius: 8,
        border: '1px solid #e5e7eb',
        background: '#ffffff',
        boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
        overflow: 'hidden',
        ...style,
      }}
    >
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        style={{
          width: '100%',
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: isOpen ? '#f9fafb' : '#ffffff',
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
              transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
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
          {auditSelection === 'accurate' ? (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '2px 8px',
                borderRadius: 4,
                background: '#f3f4f6',
                color: '#374151',
                border: '1px solid #e5e7eb',
              }}
            >
              AI Accurate
            </span>
          ) : auditSelection === 'hallucinated' ? (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '2px 8px',
                borderRadius: 4,
                background: isComplete ? '#111827' : '#fef2f2',
                color: isComplete ? '#ffffff' : '#b91c1c',
                border: isComplete ? '1px solid #111827' : '1px solid #fecaca',
              }}
            >
              {selectedReasons.length > 0
                ? `AI Needs Correction (${selectedReasons.length})`
                : 'Select reason(s)'}
            </span>
          ) : (
            <span style={{ fontSize: 11, fontWeight: 500, color: '#6b7280' }}>
              Required · Select AI accuracy
            </span>
          )}
          {saved && (
            <span style={{ fontSize: 11, fontWeight: 600, color: '#111827' }}>
              ✓ Saved
            </span>
          )}
        </div>
      </button>

      {isOpen && (
        <div
          style={{
            padding: '12px 14px',
            borderTop: '1px solid #e5e7eb',
            background: '#fafafa',
          }}
        >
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
                  const next: AiAuditSelection = e.target.checked ? 'accurate' : null;
                  setAuditSelection(next);
                  setSelectedReasons([]);
                  onSelectionChange?.(next);
                  onValidChange?.(computeValid(next, []));
                  saveAudit(e.target.checked ? false : null, []);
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
                  const next: AiAuditSelection = e.target.checked ? 'hallucinated' : null;
                  setAuditSelection(next);
                  onSelectionChange?.(next);
                  const nextReasons = e.target.checked ? selectedReasons : [];
                  if (!e.target.checked) setSelectedReasons([]);
                  onValidChange?.(computeValid(next, nextReasons));
                  saveAudit(e.target.checked ? true : null, nextReasons);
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
                AI Needs Correction
              </span>
            </label>
          </div>

          {auditSelection === 'hallucinated' && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#4b5563', marginBottom: 8 }}>
                Select all that apply <span style={{ color: '#dc2626' }}>*</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {options.map((opt) => {
                  const checked = selectedReasons.includes(opt.label);
                  return (
                    <label
                      key={opt.label}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 6,
                        border: checked ? '1px solid #111827' : '1px solid #e5e7eb',
                        background: checked ? '#f3f4f6' : '#ffffff',
                        cursor: 'pointer',
                        userSelect: 'none',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={saving}
                        onChange={() => toggleReason(opt.label)}
                        style={{ width: 14, height: 14, marginTop: 2, accentColor: '#111827', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: '#111827' }}>
                          {opt.label}
                        </span>
                        <span style={{ fontSize: 11, color: '#6b7280', lineHeight: 1.35 }}>
                          {opt.description}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
