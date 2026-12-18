'use client';

import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import ViewHeader from '@/components/ir/ViewHeader';
import MyQualityChatsPage from '@/components/ir/MyQualityChatsPage';
import MyQualityCallsPage from '@/components/ir/MyQualityCallsPage';
import MyQualityEmailsPage from '@/components/ir/MyQualityEmailsPage';
import AgentReportsClient from '@/components/ir/AgentReportsClient';
import AgentAnalyticsDashboard from '@/components/quality/AgentAnalyticsDashboard';
import KeepAliveTab from '@/components/KeepAliveTab';

// ── Icons ─────────────────────────────────────────────────────────────────────

const StarIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

const TrophyIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
    <path d="M4 22h16" />
    <path d="M10 14.66V17c0 .55-.45 1-1 1H7" />
    <path d="M14 14.66V17c0 .55.45 1 1 1h2" />
    <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
  </svg>
);

const DisputeIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);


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

  // Active section: 'quality' | 'performance' | 'disputes'
  const [section, setSection] = useState<'quality' | 'performance' | 'disputes'>(
    querySection && ['quality', 'performance', 'disputes'].includes(querySection)
      ? querySection
      : initialSection
  );

  // Sub-toggles per section
  const [qualityChannel, setQualityChannel] = useState<'chats' | 'calls' | 'emails'>(
    queryChannel && ['chats', 'calls', 'emails'].includes(queryChannel) ? queryChannel : 'chats'
  );

  const [perfSubTab, setPerfSubTab] = useState<'scorecard' | 'analytics'>(
    querySub === 'analytics' ? 'analytics' : 'scorecard'
  );

  const [disputeChannel, setDisputeChannel] = useState<'chats' | 'calls' | 'emails'>(
    queryChannel && ['chats', 'calls', 'emails'].includes(queryChannel) ? queryChannel : 'chats'
  );

  // Sidebar collapse state
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem('wint_sidebar');
      if (saved) setCollapsed(saved === 'collapsed');
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('wint_sidebar', next ? 'collapsed' : 'expanded');
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <div className="quality-shell-container">
      <div className="quality-shell-body">
        {/* Side Panel */}
        <aside className={`quality-shell-sidebar${collapsed ? ' collapsed' : ''}`}>
          <div className="quality-shell-sidebar-head">
            {!collapsed && (
              <div className="quality-shell-sidebar-title">
                IR Agent
              </div>
            )}
            <button
              type="button"
              className="quality-shell-sidebar-toggle"
              onClick={toggleSidebar}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="11 17 6 12 11 7" />
                <polyline points="18 17 13 12 18 7" />
              </svg>
            </button>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSection('performance')}
              className={`quality-shell-sidebar-link w-[calc(100%-24px)] text-left cursor-pointer ${section === 'performance' ? 'active' : ''
                }`}
            >
              <span>
                <TrophyIcon />
              </span>
              <span className="quality-shell-sidebar-label">My Performance</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('quality')}
              className={`quality-shell-sidebar-link w-[calc(100%-24px)] text-left cursor-pointer ${section === 'quality' ? 'active' : ''
                }`}
            >
              <span>
                <StarIcon />
              </span>
              <span className="quality-shell-sidebar-label">Quality</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('disputes')}
              className={`quality-shell-sidebar-link w-[calc(100%-24px)] text-left cursor-pointer ${section === 'disputes' ? 'active' : ''
                }`}
            >
              <span>
                <DisputeIcon />
              </span>
              <span className="quality-shell-sidebar-label">Disputes</span>
            </button>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="quality-shell-main" style={{ padding: 0 }}>
          {/* ══════════════════════════════════════════════════════════════════════
              SECTION 1: QUALITY (Chats, Calls, Emails)
             ══════════════════════════════════════════════════════════════════════ */}
          <KeepAliveTab active={section === 'quality'}>
            <div className="flex flex-col min-h-full">
              {/* Channel Toggle Header */}
              <ViewHeader groups={[{ label: 'Channel', value: qualityChannel, onChange: setQualityChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} right={<>Quality Evaluation &bull; {agentName}</>} />

              {/* Render Selected Channel Evaluation Panel */}
              <div className="p-6">
                <KeepAliveTab active={qualityChannel === 'chats'}>
                  <MyQualityChatsPage agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'calls'}>
                  <MyQualityCallsPage agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
                </KeepAliveTab>
                <KeepAliveTab active={qualityChannel === 'emails'}>
                  <MyQualityEmailsPage agentName={agentName} initialTab="evaluated" mode="evaluated-only" />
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
              <ViewHeader groups={[{ label: 'View', value: perfSubTab, onChange: setPerfSubTab as (v: string) => void, options: [['scorecard', 'Scorecard'], ['analytics', 'Analytics']] }]} right={<>Performance &bull; {agentName}</>} />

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
              <ViewHeader groups={[{ label: 'Disputes Channel', value: disputeChannel, onChange: setDisputeChannel as (v: string) => void, options: [['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] }]} right={<>Dispute Status &amp; Tracking &bull; {agentName}</>} />

              {/* Render Channel's Disputes View */}
              <div className="p-6">
                <KeepAliveTab active={disputeChannel === 'chats'}>
                  <MyQualityChatsPage agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'calls'}>
                  <MyQualityCallsPage agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
                <KeepAliveTab active={disputeChannel === 'emails'}>
                  <MyQualityEmailsPage agentName={agentName} initialTab="disputes" mode="disputes-only" />
                </KeepAliveTab>
              </div>
            </div>
          </KeepAliveTab>


        </main>
      </div>
    </div>
  );
}
