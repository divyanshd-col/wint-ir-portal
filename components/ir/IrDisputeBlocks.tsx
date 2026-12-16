'use client';

import React from 'react';
import { DisputeThread } from '@/components/quality/DisputeThread';

const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';

export interface IrDisputeParamOption {
  key: string;
  label: string;
  score?: string | number | null;
}

/**
 * Shared dispute compose box matching the CX Chats (IRScorePanel) template:
 * clean neutral header, Cancel + Submit Dispute buttons, optional parameter
 * checkboxes (when not already in the side accordion), and one shared reason box.
 */
export function IrDisputeComposeBox({
  selectedCount,
  note,
  onNoteChange,
  onCancel,
  onSubmit,
  submitting,
  paramOptions,
  selectedKeys,
  onToggleParam,
  helperText,
}: {
  selectedCount: number;
  note: string;
  onNoteChange: (val: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
  submitting: boolean;
  paramOptions?: IrDisputeParamOption[];
  selectedKeys?: Set<string>;
  onToggleParam?: (key: string) => void;
  helperText?: string;
}) {
  const canSubmit = selectedCount > 0 && note.trim().length > 0;

  return (
    <div
      style={{
        padding: '14px 16px',
        background: 'var(--qa-gray-50, #f8fafc)',
        borderTop: '1px solid var(--qa-border, #e2e8f0)',
        borderBottom: '1px solid var(--qa-border, #e2e8f0)',
        fontFamily: SANS,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--qa-text, #111111)' }}>
            Reason for dispute
          </span>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#2563eb' }}>
            {selectedCount} selected
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              height: 32,
              padding: '0 14px',
              borderRadius: 8,
              background: '#FFFFFF',
              border: '1px solid var(--qa-border, #e2e8f0)',
              fontSize: 13,
              fontWeight: 500,
              color: 'var(--qa-text, #111111)',
              cursor: 'pointer',
              fontFamily: SANS,
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={!canSubmit || submitting}
            style={{
              height: 32,
              padding: '0 16px',
              borderRadius: 8,
              background: '#111111',
              border: '1px solid #111111',
              fontSize: 13,
              fontWeight: 500,
              color: '#FFFFFF',
              cursor: canSubmit && !submitting ? 'pointer' : 'default',
              opacity: canSubmit ? 1 : 0.4,
              fontFamily: SANS,
            }}
          >
            {submitting ? 'Submitting…' : 'Submit Dispute'}
          </button>
        </div>
      </div>

      {helperText && (
        <div
          style={{
            fontSize: 12,
            color: '#1d4ed8',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 6,
            padding: '7px 11px',
            marginBottom: 10,
          }}
        >
          {helperText}
        </div>
      )}

      {paramOptions && paramOptions.length > 0 && onToggleParam && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 6, marginBottom: 10 }}>
          {paramOptions.map((opt) => {
            const checked = selectedKeys?.has(opt.key) ?? false;
            return (
              <label
                key={opt.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: `1px solid ${checked ? '#111111' : 'var(--qa-border, #e2e8f0)'}`,
                  background: checked ? '#f8fafc' : '#FFFFFF',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 500,
                  color: 'var(--qa-text, #111111)',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleParam(opt.key)}
                    style={{ accentColor: '#111111', cursor: 'pointer', flexShrink: 0 }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{opt.label}</span>
                </span>
                {opt.score !== undefined && opt.score !== null && (
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--qa-text-2, #52525b)', flexShrink: 0 }}>
                    {opt.score}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      )}

      <textarea
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        placeholder="Describe what you think is incorrect and why (required)"
        style={{
          width: '100%',
          height: 80,
          border: '1px solid var(--qa-border, #e2e8f0)',
          borderRadius: 8,
          padding: '8px 10px',
          fontFamily: SANS,
          fontSize: 13,
          lineHeight: 1.5,
          color: 'var(--qa-text, #111111)',
          resize: 'none',
          outline: 'none',
          background: '#FFFFFF',
          boxSizing: 'border-box',
        }}
      />
    </div>
  );
}

/**
 * Shared expanded dispute header matching CX Chats (MyQualityChatsPage):
 * Disputed Params chips + DisputeThread conversation timeline.
 */
export function IrDisputeHeaderBlock({
  flagId,
  challengedParams,
  formatParamName,
  agentNote,
  reviewNote,
  agentName,
  raisedByRole = 'agent',
  raisedByName,
  reviewedBy,
  qaName,
  reviewerRole = 'tl',
  flaggedAt,
  reviewedAt,
}: {
  flagId: string;
  challengedParams?: Array<{ param: string; note?: string }>;
  formatParamName?: (paramKey: string) => string;
  agentNote?: string | null;
  reviewNote?: string | null;
  agentName: string;
  raisedByRole?: string;
  raisedByName?: string;
  reviewedBy?: string | null;
  qaName?: string | null;
  reviewerRole?: 'tl' | 'quality';
  flaggedAt?: string | null;
  reviewedAt?: string | null;
}) {
  return (
    <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--qa-border, #e2e8f0)', background: 'var(--qa-gray-50, #f8fafc)' }}>
      {challengedParams && challengedParams.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-2, #52525b)' }}>
            Disputed Params
          </span>
          {challengedParams.map((cp) => (
            <span
              key={cp.param}
              title={cp.note}
              style={{
                fontSize: 11,
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                background: 'var(--qa-fill-light, #f4f4f5)',
                border: '1px solid var(--qa-border, #e2e8f0)',
                borderRadius: 4,
                padding: '2px 6px',
                color: '#52525B',
                cursor: cp.note ? 'help' : 'default',
              }}
            >
              {formatParamName ? formatParamName(cp.param) : cp.param}
            </span>
          ))}
        </div>
      )}

      <DisputeThread
        flagId={flagId}
        agentNote={agentNote ?? undefined}
        reviewNote={reviewNote ?? undefined}
        agentName={agentName}
        raisedByRole={raisedByRole}
        raisedByName={raisedByName || agentName}
        reviewedBy={reviewedBy ?? undefined}
        qaName={qaName ?? undefined}
        reviewerRole={reviewerRole}
        flaggedAt={flaggedAt ?? undefined}
        reviewedAt={reviewedAt ?? undefined}
        compact
      />
    </div>
  );
}
