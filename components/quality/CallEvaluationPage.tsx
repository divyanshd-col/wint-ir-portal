'use client';
import { QueueTabs, tabStyle } from '@/components/quality/FilterMenu';
import AgentFilterSelect from './AgentFilterSelect';
import { useState, useEffect, Suspense } from 'react';
import type { OpenTarget } from '@/lib/quality-search';
import { usePageTarget } from '@/components/ir/ViewHeader';
import { useSearchParams } from 'next/navigation';
import CallEvalTable from './CallEvalTable';
import ReviewedCallsTable from './ReviewedCallsTable';
import DisputesTable from './DisputesTable';
import Skeleton from '@/components/shell/Skeleton';

type Tab = 'pending' | 'disputes' | 'reviewed';

interface Props {
  hideDisputes?: boolean;
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

function CallEvaluationTarget(props: Props) {
  const open = usePageTarget(props.open);
  return <CallEvaluationContent key={open && `${open.section}|${open.row}`} {...props} open={open} />;
}

function CallEvaluationContent({ hideDisputes = false, open }: Props) {
  const searchParams = useSearchParams();
  const targetCallId = open?.id || searchParams.get('callId') || searchParams.get('call_id') || '';
  const targetMobile = searchParams.get('mobile') || searchParams.get('phone') || searchParams.get('mobile_number') || '';

  const [dispositions, setDispositions] = useState<string[]>([]);
  const [allDispositions, setAllDispositions] = useState<string[]>([]); // reviewed lists cover every topic
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [disputeCount, setDisputeCount] = useState<number | null>(null);
  const [loadingDisp, setLoadingDisp] = useState(true);
  const [tab, setTab] = useState<Tab>(
    open?.section === 'disputes' && !hideDisputes ? 'disputes' : 'pending'
  );
  const [agentFilter, setAgentFilter] = useState<'all' | 'human_only'>('all');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/cx/qa/disposition-config');
        if (!res.ok) return;
        const data = await res.json();
        const assigned: string[] = data.dispositions ?? [];
        setDispositions(assigned.length ? assigned : (data.availableDispositions ?? []));
        setAllDispositions(data.availableDispositions ?? assigned);
      } finally {
        setLoadingDisp(false);
      }
    })();
  }, []);

  function CountBadge({ count, active }: { count: number; active: boolean }) {
    return (
      <span style={{
        fontSize: 11, padding: '1px 6px', borderRadius: 10, fontWeight: 600, lineHeight: '18px',
        background: active ? 'var(--ink)' : 'var(--qa-fill-light)',
        color: active ? 'var(--ink-fg)' : 'var(--qa-text-2)',
      }}>
        {count}
      </span>
    );
  }

  return (
    <div>
      {/* Page header */}
      <div className="dup-title" style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text)' }}>
          Call Evaluation
        </h1>
      </div>

      <QueueTabs tabs={<>
          <button style={tabStyle(tab === 'pending')} onClick={() => setTab('pending')}>
            Pending Review
            {pendingCount !== null && <CountBadge count={pendingCount} active={tab === 'pending'} />}
          </button>
          {!hideDisputes && (
            <button style={tabStyle(tab === 'disputes')} onClick={() => setTab('disputes')}>
              Disputes
              {disputeCount !== null && disputeCount > 0 && <CountBadge count={disputeCount} active={tab === 'disputes'} />}
            </button>
          )}
          <button style={tabStyle(tab === 'reviewed')} onClick={() => setTab('reviewed')}>
            Reviewed Calls
          </button>
      </>}>

      {/* Tab content */}
      <div style={{ display: tab === 'pending' ? 'block' : 'none' }}>
        <CallEvalTable
          dispositions={loadingDisp ? [] : dispositions}
          onCountChange={setPendingCount}
          agentFilter={agentFilter}
          leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }]} />}
          initialCallId={targetCallId}
          initialMobile={targetMobile}
          onCallNotFound={() => setTab(t => t === 'pending' ? 'reviewed' : t)}
        />
      </div>

      {!hideDisputes && (
        <div style={{ display: tab === 'disputes' ? 'block' : 'none' }}>
          <DisputesTable
            type="calls"
            open={open?.section === 'disputes' ? open : undefined}
            onCountChange={setDisputeCount}
            agentFilter={agentFilter}
            leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }]} />}
            initialMobile={targetMobile}
          />
        </div>
      )}

      <div style={{ display: tab === 'reviewed' ? 'block' : 'none' }}>
        <ReviewedCallsTable
          dispositions={loadingDisp ? [] : allDispositions}
          agentFilter={agentFilter}
          leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }]} />}
          initialCallId={targetCallId}
          initialMobile={targetMobile}
        />
      </div>
    </QueueTabs>
    </div>
  );
}

export default function CallEvaluationPage(props: Props = {}) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500"><Skeleton label="Loading call evaluation" /></div>}>
      <CallEvaluationTarget {...props} />
    </Suspense>
  );
}
