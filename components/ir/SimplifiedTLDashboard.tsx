'use client';

import React, { useState, useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import ViewHeader, { useChatsOnSidebarClick, useOpenTarget } from '@/components/ir/ViewHeader';
import QualityChatsPage from '@/components/tl/QualityChatsPage';
import TLQualityCallsPage from '@/components/tl/TLQualityCallsPage';
import TLEmailQualityPage from '@/components/tl/TLEmailQualityPage';
import MemberAnalyticsDashboard from '@/components/tl/MemberAnalyticsDashboard';
import TLTeamAnalyticsDashboard from '@/components/tl/TLTeamAnalyticsDashboard';
import AgentReportsClient from '@/components/ir/AgentReportsClient';
import KeepAliveTab from '@/components/KeepAliveTab';

interface Props {
  tlName?: string;
  tlEmail?: string;
  initialSection?: 'performance' | 'disputes' | 'quality';
}

export default function SimplifiedTLDashboard({
  tlName = 'Harsh',
  tlEmail = 'harsh.baid@wintwealth.com',
  initialSection = 'performance',
}: Props) {
  const searchParams = useSearchParams();
  const querySection = searchParams.get('section') as ('performance' | 'disputes' | 'quality') | null;
  const queryChannel = searchParams.get('channel') as ('calls' | 'chats' | 'emails') | null;
  const querySub = searchParams.get('sub') as ('member_analytics' | 'scorecard' | 'team_analytics') | null;

  // Active Section: 'performance' | 'disputes' | 'quality'
  const urlSection = querySection && ['performance', 'disputes', 'quality'].includes(querySection) ? querySection : initialSection;
  const [section, setSection] = useState<'performance' | 'disputes' | 'quality'>(urlSection);

  // Section 1: Team Performance & Scorecard toggles: Team Analytics, Member Analytics, Scorecard
  const [perfSubTab, setPerfSubTab] = useState<'member_analytics' | 'scorecard' | 'team_analytics'>(
    querySub && ['member_analytics', 'scorecard', 'team_analytics'].includes(querySub)
      ? querySub
      : 'team_analytics'
  );
  const [selectedMemberAgent, setSelectedMemberAgent] = useState<string | undefined>(undefined);

  // Section 2: Disputes channel toggles: Chats, Calls, Emails
  const [disputeChannel, setDisputeChannel] = useState<'chats' | 'calls' | 'emails'>(
    urlSection === 'disputes' && queryChannel && ['chats', 'calls', 'emails'].includes(queryChannel)
      ? queryChannel
      : 'chats'
  );

  // Section 3: Quality channel toggles: Chats, Calls, Emails
  const [qualityChannel, setQualityChannel] = useState<'calls' | 'chats' | 'emails'>(
    urlSection === 'quality' && queryChannel && ['calls', 'chats', 'emails'].includes(queryChannel)
      ? queryChannel
      : 'chats'
  );

  // The sidebar (components/tl/TLNav.tsx) changes ?section=. A popup over this page (MCP) changes the path instead,
  // so what is shown only follows the address while we are on /quality.
  const onPage = usePathname() === '/quality';
  if (onPage && section !== urlSection) setSection(urlSection);

  // Keep the address in step with what is on screen, so refresh and Back return to it. `query` is a dependency so that
  // clicking the current section again (which drops the tab from the address) puts the tab back.
  // Deferred: on first load this effect runs before Next starts tracking history, and rewriting the entry then wipes
  // Next's state, which leaves popups stuck open and Back doing nothing.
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
              SECTION 1: TEAM PERFORMANCE & SCORECARD
              Toggles: Member Analytics, Scorecard, Team Analytics
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'performance'}>
            <div className="flex flex-col min-h-full">
              {/* Sticky Sub-Toggle Header */}
              <ViewHeader title="Performance" groups={[{ label: 'View', value: perfSubTab, onChange: setPerfSubTab as (v: string) => void, options: [['team_analytics', 'Team Analytics'], ['member_analytics', 'Member Analytics'], ['scorecard', 'Scorecard']] }]} />

              {/* Render Selected View */}
              <div className="p-6">
                <KeepAliveTab active={perfSubTab === 'member_analytics'}>
                  <MemberAnalyticsDashboard tlName={tlName} initialAgent={selectedMemberAgent} />
                </KeepAliveTab>
                <KeepAliveTab active={perfSubTab === 'scorecard'}>
                  <AgentReportsClient agentName={tlName} role="tl" />
                </KeepAliveTab>
                <KeepAliveTab active={perfSubTab === 'team_analytics'}>
                  <TLTeamAnalyticsDashboard
                    onSelectAgent={(agentName) => {
                      setSelectedMemberAgent(agentName);
                      setPerfSubTab('member_analytics');
                    }}
                  />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>

          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 2: QUALITY
              Toggles: Chats, Calls, Emails
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'quality'}>
            <div className="flex flex-col min-h-full">
              {/* Sticky Sub-Toggle Header */}
              <ViewHeader title="Quality" groups={[{ label: 'Channel', value: qualityChannel, onChange: setQualityChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} />

              {/* Render Selected Channel Quality Evaluation Panel */}
              <div className="p-6">
                <KeepAliveTab active={qualityChannel === 'calls'}>
                  <TLQualityCallsPage key={found.key('quality', 'calls')} open={found.open('quality', 'calls')} mode="evaluated-only" hideHeader initialTab="evaluated" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'chats'}>
                  <QualityChatsPage key={found.key('quality', 'chats')} open={found.open('quality', 'chats')} mode="evaluated-only" hideHeader initialTab="evaluated" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'emails'}>
                  <TLEmailQualityPage key={found.key('quality', 'emails')} open={found.open('quality', 'emails')} mode="evaluated-only" hideHeader initialTab="evaluated" />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>

          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 3: DISPUTES
              Filters: Chats, Calls, Emails
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'disputes'}>
            <div className="flex flex-col min-h-full">
              {/* Sticky Sub-Toggle Header */}
              <ViewHeader title="Disputes" groups={[{ label: 'Channel', value: disputeChannel, onChange: setDisputeChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} />

              {/* Render Selected Channel Disputes */}
              <div className="p-6">
                <KeepAliveTab active={disputeChannel === 'chats'}>
                  <QualityChatsPage key={found.key('disputes', 'chats')} open={found.open('disputes', 'chats')} mode="disputes-only" hideHeader initialTab="disputes" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'calls'}>
                  <TLQualityCallsPage key={found.key('disputes', 'calls')} open={found.open('disputes', 'calls')} mode="disputes-only" hideHeader initialTab="disputes" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'emails'}>
                  <TLEmailQualityPage key={found.key('disputes', 'emails')} open={found.open('disputes', 'emails')} mode="disputes-only" hideHeader initialTab="raised" />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>
        </main>
      </div>
    </div>
  );
}
