'use client';


export type IrDisputeActionState = 'none' | 'pending' | 'reviewed' | 'rejected';

const STATUS_LABEL = { pending: 'Disputed', reviewed: 'Reviewed', rejected: 'Rejected' };

export function IrDisputeActionCell({
  state,
  label,
  onRaiseDispute,
}: {
  state: IrDisputeActionState;
  label?: string;
  onRaiseDispute: () => void;
}) {
  if (state !== 'none') {
    return (
      <span style={{ fontSize: 13, color: 'var(--qa-text-2)', whiteSpace: 'nowrap' }}>
        {label || STATUS_LABEL[state]}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onRaiseDispute();
      }}
      style={{
        height: 28,
        padding: '0 10px',
        fontSize: 12,
        fontWeight: 500,
        background: 'var(--qa-card)',
        color: 'var(--qa-text)',
        border: '1px solid var(--qa-border)',
        borderRadius: 6,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      Raise Dispute
    </button>
  );
}
