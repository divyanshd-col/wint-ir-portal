'use client';
import { QueueTabs, tabStyle } from '@/components/quality/FilterMenu';
import AgentFilterSelect from './AgentFilterSelect';

import { useState, useEffect } from 'react';
import type { OpenTarget } from '@/lib/quality-search';
import { usePageTarget } from '@/components/ir/ViewHeader';
import { useSearchParams } from 'next/navigation';
import ChatEvalTable from './ChatEvalTable';
import DisputesTable from './DisputesTable';
import ReviewedChatsTable from './ReviewedChatsTable';
import UnscoredChatsTable from './UnscoredChatsTable';

type Tab = 'pending' | 'disputes' | 'reviewed' | 'unscored';

interface Props {
  role?: string;
  hideDisputes?: boolean;
  /** Opens on this item, chosen in the ⌘K search. */
  open?: OpenTarget;
}

export default function ChatEvaluationPage(props: Props) {
  const open = usePageTarget(props.open);
  return <ChatEvaluation key={open && `${open.section}|${open.row}`} {...props} open={open} />;
}

function ChatEvaluation({ role, hideDisputes = false, open }: Props) {
  const searchParams = useSearchParams();
  const targetChatId = open?.id || searchParams.get('chatId') || searchParams.get('chat_id') || '';
  const initialTabParam = (open?.tab || searchParams.get('tab')) as Tab | null;

  const isAdmin = role === 'admin';
  const [dispositions,   setDispositions]   = useState<string[]>([]);
  const [allDispositions, setAllDispositions] = useState<string[]>([]); // reviewed lists cover every topic
  const [pendingCount,   setPendingCount]   = useState<number | null>(null);
  const [disputeCount,   setDisputeCount]   = useState<number | null>(null);
  const [unscoredCount,  setUnscoredCount]  = useState<number | null>(null);
  const [loadingDisp,    setLoadingDisp]    = useState(true);
  const [tab,            setTab]            = useState<Tab>(
    initialTabParam && ['pending', 'disputes', 'reviewed', 'unscored'].includes(initialTabParam) && !(hideDisputes && initialTabParam === 'disputes')
      ? initialTabParam
      : 'pending'
  );
  const [agentFilter,    setAgentFilter]    = useState<'bot_only' | 'all' | 'human_only' | 'has_calls'>('human_only');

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
          Chat Evaluation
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
          <button style={tabStyle(tab === 'reviewed')} onClick={() => setTab('reviewed')}>Reviewed Chats</button>
          {isAdmin && (
            <button style={tabStyle(tab === 'unscored')} onClick={() => setTab('unscored')}>
              Unscored Chats
              {unscoredCount !== null && unscoredCount > 0 && <CountBadge count={unscoredCount} active={tab === 'unscored'} />}
            </button>
          )}
      </>}>

      {/* Tab content */}
      <div style={{ display: tab === 'pending' ? 'block' : 'none' }}>
        <ChatEvalTable
          dispositions={loadingDisp ? [] : dispositions}
          onCountChange={setPendingCount}
          agentFilter={agentFilter}
          leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }, { value: 'bot_only', label: 'Bot Only' }, { value: 'has_calls', label: 'Has Calls' }]} />}
          initialChatId={targetChatId}
          onChatNotFound={() => setTab(t => t === 'pending' ? 'reviewed' : t)}
        />
      </div>

      {!hideDisputes && (
        <div style={{ display: tab === 'disputes' ? 'block' : 'none' }}>
          <DisputesTable
            type="chats"
            open={open?.section === 'disputes' ? open : undefined}
            onCountChange={setDisputeCount}
            agentFilter={agentFilter}
            leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }, { value: 'bot_only', label: 'Bot Only' }, { value: 'has_calls', label: 'Has Calls' }]} />}
          />
        </div>
      )}

      <div style={{ display: tab === 'reviewed' ? 'block' : 'none' }}>
        <ReviewedChatsTable
          dispositions={loadingDisp ? [] : allDispositions}
          agentFilter={agentFilter}
          leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }, { value: 'bot_only', label: 'Bot Only' }, { value: 'has_calls', label: 'Has Calls' }]} />}
          initialChatId={targetChatId}
        />
      </div>

      {isAdmin && (
        <div style={{ display: tab === 'unscored' ? 'block' : 'none' }}>
          <UnscoredChatsTable
            agentFilter={agentFilter}
            leadingFilter={<AgentFilterSelect value={agentFilter} onChange={v => setAgentFilter(v as typeof agentFilter)} options={[{ value: 'all', label: 'All' }, { value: 'human_only', label: 'Human Only' }, { value: 'bot_only', label: 'Bot Only' }, { value: 'has_calls', label: 'Has Calls' }]} />}
            onCountChange={setUnscoredCount}
          />
        </div>
      )}
    </QueueTabs>
    </div>
  );
}
