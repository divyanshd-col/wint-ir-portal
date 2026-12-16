'use client';

import React from 'react';

export type IrDisputeActionState = 'none' | 'pending' | 'reviewed' | 'rejected';

export function IrDisputeActionCell({
  state,
  label,
  onRaiseDispute,
}: {
  state: IrDisputeActionState;
  label?: string;
  onRaiseDispute: () => void;
}) {
  if (state === 'pending') {
    return (
      <span
        style={{
          fontSize: 11,
          fontWeight: 600,
          padding: '3px 8px',
          borderRadius: 6,
          background: '#fefce8',
          color: '#854d0e',
          border: '1px solid #fef08a',
          whiteSpace: 'nowrap',
        }}
      >
        {label || 'Pending TL Review'}
      </span>
    );
  }

  if (state === 'rejected') {
    return (
      <span
        style={{
          fontSize: 11,
          fontWeight: 600,
          padding: '3px 8px',
          borderRadius: 6,
          background: '#fff1f2',
          color: '#9f1239',
          border: '1px solid #fecdd3',
          whiteSpace: 'nowrap',
        }}
      >
        {label || 'Rejected'}
      </span>
    );
  }

  if (state === 'reviewed') {
    return (
      <span
        style={{
          fontSize: 11,
          fontWeight: 600,
          padding: '3px 8px',
          borderRadius: 6,
          background: '#f0fdf4',
          color: '#166534',
          border: '1px solid #bbf7d0',
          whiteSpace: 'nowrap',
        }}
      >
        {label || 'Reviewed'}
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
        padding: '4px 10px',
        fontSize: 12,
        fontWeight: 600,
        background: 'var(--qa-gray-700, #27272A)',
        color: '#fff',
        border: 'none',
        borderRadius: 6,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      Raise Dispute
    </button>
  );
}
