'use client';

import React, { useState, useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import ViewHeader, { useChatsOnSidebarClick, useOpenTarget } from '@/components/ir/ViewHeader';
import MyQualityChatsPage from '@/components/ir/MyQualityChatsPage';
import MyQualityCallsPage from '@/components/ir/MyQualityCallsPage';
import MyQualityEmailsPage from '@/components/ir/MyQualityEmailsPage';
import AgentReportsClient from '@/components/ir/AgentReportsClient';
import AgentAnalyticsDashboard from '@/components/quality/AgentAnalyticsDashboard';
import KeepAliveTab from '@/components/KeepAliveTab';

interface Props {
  agentName?: string;
  agentEmail?: string;
  initialSection?: 'quality' | 'performance' | 'disputes';
}

export default function SimplifiedAgentDashboard({
  agentName = 'Dhanush',
  agentEmail = 'dhanush@wintwealth.com',
  initialSection = 'quality',
}: Props) {
  const searchParams = useSearchParams();
  const querySection = searchParams.get('section') as ('quality' | 'performance' | 'disputes') | null;
  const queryChannel = searchParams.get('channel') as ('chats' | 'calls' | 'emails') | null;
  const querySub = searchParams.get('sub') as string | null;

  const urlSection = querySection && ['quality', 'performance', 'disputes'].includes(querySection)
    ? querySection
    : initialSection;
  const [section, setSection] = useState(urlSection);

  // Sub-toggles per section
  const [qualityChannel, setQualityChannel] = useState<'chats' | 'calls' | 'emails'>(
    urlSection === 'quality' && queryChannel && ['chats', 'calls', 'emails'].includes(queryChannel) ? queryChannel : 'chats'
  );

  const [perfSubTab, setPerfSubTab] = useState<'scorecard' | 'analytics'>(
    querySub === 'analytics' ? 'analytics' : 'scorecard'
  );

  const [disputeChannel, setDisputeChannel] = useState<'chats' | 'calls' | 'emails'>(
    urlSection === 'disputes' && queryChannel && ['chats', 'calls', 'emails'].includes(queryChannel) ? queryChannel : 'chats'
  );

  // The sidebar (components/tl/TLNav.tsx) changes ?section=. What is shown only follows the address while we are on /quality.
  const onPage = usePathname() === '/quality';
  if (onPage && section !== urlSection) setSection(urlSection);

  // Keep the address in step with what is on screen, so refresh and Back return to it. Deferred, and keyed on `query`,
  // for the reasons given in SimplifiedTLDashboard.tsx.
  const query = searchParams.toString();
  useChatsOnSidebarClick(onPage, query, () => { setQualityChannel('chats'); setDisputeChannel('chats'); });
  const found = useOpenTarget(onPage, query, t => (t.section === 'quality' ? setQualityChannel : setDisputeChannel)(t.channel));
  useEffect(() => {
    if (!onPage) return;
    const tab = section === 'performance' ? `sub=${perfSubTab}` : `channel=${section === 'quality' ? qualityChannel : disputeChannel}`;
    const t = setTimeout(() => window.history.replaceState(null, '', `/quality?section=${section}&${tab}`));
    return () => clearTimeout(t);
  }, [onPage, query, section, perfSubTab, qualityChannel, disputeChannel]);

  return (
    <div className="quality-shell-container">
      <div className="quality-shell-body">
        {/* Main Content Area */}
        <main className="quality-shell-main page-panel" style={{ padding: 0 }}>
          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 1: QUALITY (Chats, Calls, Emails)
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'quality'}>
            <div className="flex flex-col min-h-full">
              {/* Channel Toggle Header */}
              <ViewHeader title="Quality" groups={[{ label: 'Channel', value: qualityChannel, onChange: setQualityChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} />

              {/* Render Selected Channel Evaluation Panel */}
              <div className="p-6">
                <KeepAliveTab active={qualityChannel === 'chats'}>
                  <MyQualityChatsPage key={found.key('quality', 'chats')} open={found.open('quality', 'chats')} agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'calls'}>
                  <MyQualityCallsPage key={found.key('quality', 'calls')} open={found.open('quality', 'calls')} agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'emails'}>
                  <MyQualityEmailsPage key={found.key('quality', 'emails')} open={found.open('quality', 'emails')} agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>

          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 2: MY PERFORMANCE (Scorecard, Analytics)
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'performance'}>
            <div className="flex flex-col min-h-full">
              {/* Sub-toggle Header */}
              <ViewHeader title="Performance" groups={[{ label: 'View', value: perfSubTab, onChange: setPerfSubTab as (v: string) => void, options: [['scorecard', 'Scorecard'], ['analytics', 'Analytics']] }]} />

              {/* Render Scorecard or Analytics */}
              <div className="p-6">
                <KeepAliveTab active={perfSubTab === 'scorecard'}>
                  <AgentReportsClient agentName={agentName} role="agent" />
                </KeepAliveTab>
                <KeepAliveTab active={perfSubTab === 'analytics'}>
                  <AgentAnalyticsDashboard userEmail={agentEmail} selfAgentName={agentName} />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>

          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 3: DISPUTES (Chats, Calls, Emails)
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'disputes'}>
            <div className="flex flex-col min-h-full">
              {/* Channel Toggle Header */}
              <ViewHeader title="Disputes" groups={[{ label: 'Disputes Channel', value: disputeChannel, onChange: setDisputeChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} />

              {/* Render Channel's Disputes View */}
              <div className="p-6">
                <KeepAliveTab active={disputeChannel === 'chats'}>
                  <MyQualityChatsPage key={found.key('disputes', 'chats')} open={found.open('disputes', 'chats')} agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'calls'}>
                  <MyQualityCallsPage key={found.key('disputes', 'calls')} open={found.open('disputes', 'calls')} agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'emails'}>
                  <MyQualityEmailsPage key={found.key('disputes', 'emails')} open={found.open('disputes', 'emails')} agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>


        </main>
      </div>
    </div>
  );
}
