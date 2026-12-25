'use client';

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
    <div style={{ padding: '14px 16px', background: 'var(--qa-gray-50)', borderTop: '1px solid var(--qa-border)', borderBottom: '1px solid var(--qa-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="card-title">Reason for dispute</span>
          <span style={{ fontSize: 12, color: 'var(--qa-text-2)' }}>{selectedCount} selected</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="ui-btn ui-btn-sm" onClick={onCancel}>Cancel</button>
          <button type="button" className="ui-btn ui-btn-sm ui-btn-primary" onClick={onSubmit} disabled={!canSubmit || submitting}>
            {submitting ? 'Submitting…' : 'Submit Dispute'}
          </button>
        </div>
      </div>

      {helperText && <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--qa-text-2)' }}>{helperText}</p>}

      {paramOptions && paramOptions.length > 0 && onToggleParam && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 6, marginBottom: 10 }}>
          {paramOptions.map(opt => {
            const checked = selectedKeys?.has(opt.key) ?? false;
            return (
              <label
                key={opt.key}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 6, cursor: 'pointer',
                  border: `1px solid ${checked ? 'var(--accent)' : 'var(--qa-border)'}`, background: checked ? 'var(--accent-weak)' : 'var(--qa-card)',
                  fontSize: 12, fontWeight: 500, color: 'var(--qa-text)',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <input type="checkbox" checked={checked} onChange={() => onToggleParam(opt.key)} style={{ accentColor: 'var(--accent)', cursor: 'pointer', flexShrink: 0 }} />
                  <span title={opt.label} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{opt.label}</span>
                </span>
                {opt.score != null && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--qa-text-2)', flexShrink: 0 }}>{opt.score}</span>}
              </label>
            );
          })}
        </div>
      )}

      <textarea
        aria-label="Reason for dispute"
        value={note}
        onChange={e => onNoteChange(e.target.value)}
        placeholder="Describe what you think is incorrect and why (required)"
        style={{ width: '100%', height: 80, resize: 'none', padding: '8px 10px', border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', color: 'var(--qa-text)', fontSize: 13, lineHeight: 1.5 }}
      />
    </div>
  );
}
