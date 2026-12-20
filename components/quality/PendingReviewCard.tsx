import React from 'react';

interface Props {
  data:    { total: number; chats: number; calls: number } | null;
  loading: boolean;
}

export default function PendingReviewCard({ data, loading }: Props) {
  const total  = data?.total  ?? 0;
  const chats  = data?.chats  ?? 0;
  const calls  = data?.calls  ?? 0;

  return (
    <div className="stat-card" style={{ minHeight: 132 }}>
      <div className="stat-label" style={{ marginBottom: 12 }}>
        Pending Review
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', width: '100%' }}>
        {loading ? (
          <div className="animate-pulse motion-reduce:animate-none" style={{ width: 80, height: 40, background: 'var(--qa-fill-light)', borderRadius: 4 }} />
        ) : (
          <span className="stat-value stat-value-md">
            {total.toLocaleString()}
          </span>
        )}

        {/* Channel split */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {[
            { label: 'Chats', value: chats },
            { label: 'Calls', value: calls },
          ].map((ch, i) => (
            <React.Fragment key={ch.label}>
              {i > 0 && <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--qa-border)', margin: '2px 0' }} />}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.1 }}>
                <span className="stat-value stat-value-sm">
                  {loading ? '—' : ch.value.toLocaleString()}
                </span>
                <span className="stat-label" style={{ marginTop: 2 }}>
                  {ch.label}
                </span>
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
