'use client';

import React, { useEffect, useState, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useSession, signOut } from 'next-auth/react';
import { IQSRing, IQSPill } from '@/components/quality/IQSRing';
import { iqsTheme } from '@/lib/quality';
import PcgScorecardView from './PcgScorecardView';
import PcgMemberAnalyticsDashboard from './PcgMemberAnalyticsDashboard';
import PcgTeamAnalyticsDashboard from './PcgTeamAnalyticsDashboard';
import PcgRmPerformanceDashboard from './PcgRmPerformanceDashboard';
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher';
import CallEvalPanel from '@/components/quality/CallEvalPanel';
import { AccountMenu } from '@/components/shell/TopBar';
import { isSamePcgAgent, isPcgAm, isPcgTl } from '@/lib/pcg/canonical-names';
import {
  formatPcgCallIqsScoresForPanel,
  applyPanelOverridesToPcgParameters,
  recalculatePcgCallScores,
} from '@/lib/pcg/call-params';
import SecuritySection from '@/components/settings/SecuritySection';
import PcgQualityParametersView from './PcgQualityParametersView';
import PcgTlCallsView from './PcgTlCallsView';
import PcgPeriodFilter, { type PcgPeriod } from './PcgPeriodFilter';
import PcgChatQualityView from './PcgChatQualityView';
import PcgRmHomeView from './PcgRmHomeView';
import PcgEmailQualityView from './PcgEmailQualityView';
import KeepAliveTab from '@/components/KeepAliveTab';

// Type definitions
interface CallParameter {
  id: string;
  name: string;
  maxScore: number;
  earnedScore: number;
  status: 'Yes' | 'Half' | 'No' | 'NA';
  quote: string;
  explanation?: string;
  reasoning?: string;
  num?: number;
}

interface TranscriptTurn {
  turnIndex?: number;
  speaker: 'RM' | 'Customer';
  text: string;
  time: string;
  segment?: string;
  isPivotTurn?: boolean;
}

interface PCGCall {
  id: string;
  callId: string;
  chatId?: string | null;
  clientName?: string;
  rmName: string;
  tlName: string;
  phoneNumber: string;
  callType: string;
  tag: string | null;
  durationSeconds: number;
  startTime: string | null;
  isAnswered: boolean;
  hasRecording: boolean;
  category: string;
  categoryKey:
  | '13_pitching'
  | 'upselling'
  | 'support'
  | 'hiring'
  | 'telemarketing'
  | 'delivery_logistics'
  | 'wrong_number'
  | 'internal_personal';
  secondaryCategories?: string[];
  allCategories?: string[];
  aiCategoryReasoning?: string | null;
  iqsScore: number | null;
  isEvaluable?: boolean;
  exclusionReason?: string | null;
  callNature?: string | null;
  verdict?: string | null;
  gates: { status: 'PASS' | 'FAIL'; reason?: string;[key: string]: any };
  needsAttention: boolean;
  unansweredBy: 'Customer' | 'RM' | null;
  unansweredReason: string | null;
  parameters: CallParameter[];
  aiCoachingTip: string | null;
  transcriptTurns: TranscriptTurn[];
  disputeStatus: 'none' | 'pending' | 'resolved' | 'overridden';
  disputeReason?: string;
  tlOverrideNote?: string;
  disputeComments?: Array<{
    id: string;
    authorName: string;
    authorRole: string;
    content: string;
    createdAt: string;
  }>;
  sopTriggers?: Array<{
    category: string;
    severity: string;
    direction: string;
    signal: string;
    timestamp: string;
    turn_index?: number;
    quote: string;
  }>;
}

interface RmScorecard {
  rmName: string;
  totalCalls: number;
  answeredCalls?: number;
  connectRate: number;
  clientTotalCalls?: number;
  clientAnsweredCalls?: number;
  clientUnansweredCalls?: number;
  clientUnansweredByRm?: number;
  otherUnansweredCalls?: number;
  clientPickupRate?: number;
  rmPickupRate?: number;
  offHoursClientTotal?: number;
  offHoursClientAnswered?: number;
  offHoursPickupRate?: number;
  pitchScore: number;
  upsellScore: number;
  supportScore: number;
  overallScore: number;
  trend: 'improving' | 'declining' | 'stable';
  complianceFlags: number;
  topWeakness: string;
  prev2WkIqs?: number;
  delta2Wk?: number;
  parameterScores?: Record<string, number>;
}

interface TeamLeadSummary {
  tlName: string;
  teamSize: number;
  totalCalls: number;
  answeredCalls?: number;
  clientTotalCalls?: number;
  clientAnsweredCalls?: number;
  clientUnansweredCalls?: number;
  clientUnansweredByRm?: number;
  otherUnansweredCalls?: number;
  connectRate: number;
  clientPickupRate?: number;
  rmPickupRate?: number;
  offHoursClientTotal?: number;
  offHoursClientAnswered?: number;
  offHoursPickupRate?: number;
  avgScore: number;
  callsUnder85: number;
  rms: string[];
}

export type PcgTab = 'home' | 'quality' | 'my_performance' | 'team_perf' | 'admin_team_perf' | 'disputes_hub' | 'calls' | 'chat_quality' | 'email_quality' | 'tl_calls' | 'team_analytics' | 'rm_performance' | 'member_analytics' | 'scorecard' | 'disputes' | 'security' | 'parameter_definitions';

const PCG_FALLBACK_TL_TEAMS: Record<string, string[]> = {
  Swetha: [
    'Ankita Agarwal',
    'Diya Sharma',
    'Nishtha Veerwani',
    'Sujal Dadwani',
    'Suryansh Sharma',
    'Vaishnavi N J',
    'Vaishnavi Naghat',
    'Vidisha Jaiswal',
    'Vishyata Tulsani',
    'Aditi Verma',
    'Arshnoor Kaur',
    'Bhavnit Singh',
  ],
  'Saiyam Rastogi': [
    'Ayan Kumar Garg',
    'Gaurav Nautiyal',
    'Mahi Agarwal',
    'Nandini',
    'Rukmini Mundhara',
    'Sahil Joshi',
    'Shruti Sharma',
    'Vishal Kumar Yadav',
  ],
  'Tanisha Mittal': [
    'Antara Chakraborty',
    'Deshna Dugar',
    'Harshita Dhona',
    'Keshvi Suresh Thacker',
    'Maniyar Kriya Jignesh',
    'Nischay Manish Jain',
    'Samskrithi Rao N',
  ],
  'Dheeraj Bhojwani': [
    'Ishaan Kapoor',
    'Paritosh Ashiya',
    'Ramita Kapoor',
    'Sargun Singh',
    'Shivam Kumar Baghel',
    'Shrey Jain',
    'Yaashvi Arora',
  ],
  Sravanthi: [
    'Anurag Negi',
    'Mahek Bihani',
    'Mishra Richa Santoshkumar',
    'Shreya Premkumar Mundada',
    'Sreeram',
    'Vidyul Kapoor',
  ],
};

export const getRunoCallUrl = (callId: string | null | undefined) => {
  if (!callId) return 'https://app-call.runo.in';
  return `https://app-call.runo.in/#call/${encodeURIComponent(callId)}`;
};

export const formatCallId = (callId: string | null | undefined, fallbackId: string) => {
  if (!callId) return fallbackId;
  return callId.startsWith('runo-') ? callId.replace('runo-', '') : callId.slice(-6);
};

export const formatCallIqsScores = (call: PCGCall) => {
  return formatPcgCallIqsScoresForPanel(call.parameters);
};

export const formatCallSegments = (call: PCGCall) => {
  if (!call.transcriptTurns || call.transcriptTurns.length === 0) return [];
  const segments: any[] = [];
  call.transcriptTurns.forEach((turn, idx) => {
    const matchingTrigger = (call.sopTriggers || []).find(
      (st) => st.turn_index === (turn.turnIndex || idx + 1) || (turn.time && st.timestamp === turn.time) || (st.quote && turn.text && (turn.text.includes(st.quote) || st.quote.includes(turn.text)))
    );
    segments.push({
      speaker: turn.speaker === 'RM' ? 'IR_EXECUTIVE' : 'INVESTOR',
      text: turn.text,
      ts: turn.time || `0:${(idx * 3 + 3).toString().padStart(2, '0')}`,
      isSopTrigger: Boolean(matchingTrigger),
      sopTrigger: matchingTrigger,
    });
    if (idx < call.transcriptTurns.length - 1) {
      segments.push({
        type: 'dead_air',
        duration: '~1 seconds'
      });
    }
  });
  return segments;
};

const KNOWN_PCG_PARAM_KEYS: Record<string, string> = {
  callopening: 'CallOpening',
  callclosing: 'CallClosing',
  technicallylegallycorrect: 'TechnicalLegal',
  technicallegal: 'TechnicalLegal',
  technical: 'TechnicalLegal',
  allquestionsaddressed: 'AllQuestions',
  allquestions: 'AllQuestions',
  expectationsetting: 'Expectation',
  expectation: 'Expectation',
  processprecheck: 'Process',
  precheck: 'Process',
  process: 'Process',
  vocabularysentencestructuregrammarpronunciations: 'Grammar',
  grammar: 'Grammar',
  fillersfumblingstammeringspeechclarityavoiddeadair: 'Fillers',
  fillersdeadair: 'Fillers',
  fillers: 'Fillers',
  energylevelenthusiasmtonemodulation: 'EnergyTone',
  energytone: 'EnergyTone',
  activelisteninginterruptionsempathy: 'ActiveListening',
  activelistening: 'ActiveListening',
  simplifyinganswers: 'Simplifying',
  simplifying: 'Simplifying',
  p1: 'CallOpening',
  p2: 'CallClosing',
  p3: 'TechnicalLegal',
  p4: 'AllQuestions',
  p5: 'Expectation',
  p6: 'Process',
  p7: 'Grammar',
  p8: 'Fillers',
  p9: 'EnergyTone',
  p10: 'ActiveListening',
  p11: 'Simplifying',
};

export const normalizeParamKey = (rawKey: string, callParams?: CallParameter[]): string => {
  const clean = (rawKey || '').trim();
  const lowerNoSpaces = clean.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (KNOWN_PCG_PARAM_KEYS[lowerNoSpaces]) {
    return KNOWN_PCG_PARAM_KEYS[lowerNoSpaces];
  }

  if (callParams && callParams.length > 0) {
    const matchedParam = callParams.find(p => {
      const pIdClean = (p.id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const pNameClean = (p.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return pIdClean === lowerNoSpaces || pNameClean === lowerNoSpaces;
    });
    if (matchedParam) return matchedParam.id;
  }

  return clean;
};

export const getCallChallengedParams = (call: PCGCall): Array<{ param: string; note: string }> => {
  const reason = (call.disputeReason || '').trim();
  if (!reason) return [];

  // 1. Try parsing JSON format
  if (reason.startsWith('{') || reason.startsWith('[')) {
    try {
      const parsed = JSON.parse(reason);
      const list = Array.isArray(parsed) ? parsed : (parsed.challengedParams || parsed.params);
      if (Array.isArray(list) && list.length > 0) {
        const results: Array<{ param: string; note: string }> = [];
        const seen = new Set<string>();
        list.forEach((item: any) => {
          const rawKey = typeof item === 'string' ? item : (item.param || item.id || item.name || '');
          const normKey = normalizeParamKey(rawKey, call.parameters);
          if (normKey && !seen.has(normKey)) {
            seen.add(normKey);
            const note = typeof item === 'object' ? (item.note || parsed.note || parsed.reason || '') : (parsed.note || parsed.reason || '');
            results.push({ param: normKey, note });
          }
        });
        return results;
      }
    } catch {}
  }

  // 2. Parse "Parameters challenged: Param1, Param2. Note..." format
  const match = reason.match(/Parameters challenged:\s*([^.\n]+)/i);
  if (match && match[1]) {
    const paramNames = match[1].split(',').map((s) => s.trim()).filter(Boolean);

    let noteText = '';
    const noteMatch = reason.match(/Parameters challenged:\s*[^.\n]+\.?\s*([\s\S]*)/i);
    if (noteMatch && noteMatch[1]) {
      noteText = noteMatch[1].trim();
    }

    const results: Array<{ param: string; note: string }> = [];
    const seen = new Set<string>();
    paramNames.forEach((pName) => {
      const canonicalKey = normalizeParamKey(pName, call.parameters);
      if (canonicalKey && !seen.has(canonicalKey)) {
        seen.add(canonicalKey);
        const fallbackParam = (call.parameters || []).find(p => p.id === canonicalKey);
        const note = noteText || fallbackParam?.quote || 'Challenged parameter score.';
        results.push({ param: canonicalKey, note });
      }
    });

    return results;
  }

  return [];
};

export default function PcgCallsClient() {
  const { data: session } = useSession();
  const userRole = (session?.user as any)?.role || 'admin';
  const isSuperAdmin = Boolean((session?.user as any)?.isSuperAdmin);
  const platformDomain = (session?.user as any)?.platformDomain || 'pcg';
  const loggedInUserName = (session?.user as any)?.name || '';
  const loggedInUserEmail = ((session?.user as any)?.email || '').toLowerCase();

  // Persona switcher: 'agent' | 'tl' | 'admin'
  const defaultPersona: 'agent' | 'tl' | 'admin' =
    userRole === 'agent' ? 'agent' : userRole === 'tl' ? 'tl' : 'admin';
  const [activePersona, setActivePersona] = useState<'agent' | 'tl' | 'admin'>(defaultPersona);

  const isDiyaRm = activePersona === 'agent';

  const isSwethaTl = activePersona === 'tl';

  const isPcgAdmin = activePersona === 'admin';

  const hasUnifiedPcgHome = isDiyaRm || isSwethaTl || isPcgAdmin;

  // SubTab: 'calls' (calls list & analytics) | 'scorecard' (weekly RM scorecard) | 'disputes' (quality disputes)
  const [activeTab, setActiveTab] = useState<PcgTab>('calls');
  const [qualityChannel, setQualityChannel] = useState<'chats' | 'calls' | 'emails'>('chats');
  const [perfSubTab, setPerfSubTab] = useState<'scorecard' | 'analytics'>('scorecard');
  const [tlPerfSubTab, setTlPerfSubTab] = useState<'member_analytics' | 'scorecard'>('member_analytics');
  const [adminPerfSubTab, setAdminPerfSubTab] = useState<'team_analytics' | 'member_analytics' | 'rm_performance'>('team_analytics');
  const [disputesChannel, setDisputesChannel] = useState<'chats' | 'calls' | 'emails'>('chats');

  // Selected RM should lock to logged-in user when user is an agent
  const [selectedRm, setSelectedRm] = useState<string>(
    userRole === 'agent' && loggedInUserName ? loggedInUserName : ''
  );

  // Selected TL should lock to logged-in user when user is a TL
  const [selectedTl, setSelectedTl] = useState<string>(
    userRole === 'tl' && loggedInUserName ? loggedInUserName : ''
  );

  // TL Toggle: show only calls handled by the TL themselves
  const [showMyCallsOnly, setShowMyCallsOnly] = useState(false);

  useEffect(() => {
    if (userRole === 'agent') {
      setActivePersona('agent');
      if (loggedInUserName) setSelectedRm(loggedInUserName);
    } else if (userRole === 'tl') {
      setActivePersona('tl');
      if (loggedInUserName) setSelectedTl(loggedInUserName);
    } else {
      setActivePersona('admin');
    }
  }, [userRole, loggedInUserName]);

  useEffect(() => {
    setShowMyCallsOnly(false);
  }, [activePersona]);

  // For agent and tl, team_analytics, rm_performance and tl_calls are admin-only; parameter_definitions is TL & Admin only
  useEffect(() => {
    if ((activePersona === 'agent' || activePersona === 'tl') && (activeTab === 'team_analytics' || activeTab === 'rm_performance' || activeTab === 'tl_calls')) {
      handleTabChange('calls');
    }
    if (activePersona === 'agent' && activeTab === 'parameter_definitions') {
      handleTabChange('calls');
    }
  }, [activePersona, activeTab]);

  // Sync tab with URL search params
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const personaParam = urlParams.get('persona');
      if (personaParam === 'tl' || personaParam === 'agent' || personaParam === 'admin') {
        setActivePersona(personaParam);
      }
      const tabParam = urlParams.get('tab');
      const disputeTabParam = urlParams.get('disputeTab');
      if (disputeTabParam === 'raised' || disputeTabParam === 'reviewed') {
        setDisputeTab(disputeTabParam);
      }
      if (tabParam === 'disputes_raised') {
        setActiveTab('disputes');
        setDisputeTab('raised');
      } else if (tabParam === 'disputes_reviewed') {
        setActiveTab('disputes');
        setDisputeTab('reviewed');
      } else if (tabParam === 'tl_calls') {
        setActiveTab('calls');
        setActiveCohortToggle('tl');
      } else if (tabParam === 'tl_chats') {
        setActiveTab('chat_quality');
      } else if (tabParam === 'home' || tabParam === 'quality' || tabParam === 'my_performance' || tabParam === 'team_perf' || tabParam === 'admin_team_perf' || tabParam === 'disputes_hub' || tabParam === 'scorecard' || tabParam === 'chat_quality' || tabParam === 'email_quality' || tabParam === 'disputes' || tabParam === 'calls' || tabParam === 'member_analytics' || tabParam === 'team_analytics' || tabParam === 'rm_performance' || tabParam === 'security' || tabParam === 'parameter_definitions') {
        if ((activePersona === 'agent' || activePersona === 'tl') && (tabParam === 'team_analytics' || tabParam === 'rm_performance')) {
          setActiveTab(hasUnifiedPcgHome ? 'home' : 'calls');
        } else if (activePersona === 'agent' && tabParam === 'parameter_definitions') {
          setActiveTab(isDiyaRm ? 'home' : 'calls');
        } else {
          setActiveTab(tabParam as PcgTab);
        }
      } else if (!tabParam && hasUnifiedPcgHome) {
        setActiveTab('home');
      }
      const callIdParam = urlParams.get('callId') || urlParams.get('call_id') || urlParams.get('cid');
      if (callIdParam) {
        handleOpenCallById(callIdParam);
      }
    }
  }, [activePersona]);

  const handleTabChange = (newTab: PcgTab, subTab?: 'raised' | 'reviewed') => {
    setActiveTab(newTab);
    if (subTab) setDisputeTab(subTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', newTab);
      if (subTab) {
        url.searchParams.set('disputeTab', subTab);
      } else {
        url.searchParams.delete('disputeTab');
      }
      window.history.pushState({}, '', url.toString());
    }
  };

  // Server state
  const [calls, setCalls] = useState<PCGCall[]>([]);
  const [disputes, setDisputes] = useState<PCGCall[]>([]);
  const [rmScorecards, setRmScorecards] = useState<RmScorecard[]>([]);
  const [teamLeads, setTeamLeads] = useState<TeamLeadSummary[]>([]);
  const [rms, setRms] = useState<{ name: string; count: number }[]>([]);
  const [departmentStats, setDepartmentStats] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const activeTlName = activePersona === 'tl'
    ? (userRole === 'tl' ? (loggedInUserName || selectedTl) : (selectedTl && selectedTl !== 'all' ? selectedTl : teamLeads[0]?.tlName || 'Saiyam Rastogi'))
    : selectedTl;

  const currentTlTeam = useMemo(() => {
    if (!activeTlName) return teamLeads[0] || null;
    const cleanTl = activeTlName.replace(/^Team\s+/i, '').trim().toLowerCase();
    const found = teamLeads.find((t) => {
      const tLower = t.tlName.toLowerCase().trim();
      return (
        tLower === cleanTl ||
        cleanTl.includes(tLower) ||
        tLower.includes(cleanTl) ||
        t.tlName.toLowerCase() === activeTlName.toLowerCase()
      );
    });
    if (found) {
      const fallback = PCG_FALLBACK_TL_TEAMS[found.tlName] || PCG_FALLBACK_TL_TEAMS[cleanTl] || [];
      const combinedRms = Array.from(new Set([...found.rms, ...fallback])).sort((a, b) => a.localeCompare(b));
      return { ...found, rms: combinedRms, teamSize: combinedRms.length };
    }

    // Fallback to static PCG_FALLBACK_TL_TEAMS so members are instantly available
    for (const [tl, rms] of Object.entries(PCG_FALLBACK_TL_TEAMS)) {
      const tlLower = tl.toLowerCase().trim();
      if (tlLower === cleanTl || cleanTl.includes(tlLower) || tlLower.includes(cleanTl)) {
        return { tlName: tl, teamSize: rms.length, rms };
      }
    }
    return teamLeads[0] || null;
  }, [teamLeads, activeTlName]);

  const teamRms: string[] = useMemo(() => {
    return currentTlTeam?.rms || [];
  }, [currentTlTeam]);

  // Common filters
  const [selectedCategory, setSelectedCategory] = useState<
    | 'all'
    | 'sop_breached'
    | '13_pitching'
    | 'upselling'
    | 'support'
    | 'excluded'
    | 'hiring'
    | 'telemarketing'
    | 'delivery_logistics'
    | 'wrong_number'
    | 'internal_personal'
    | 'tl_analytics'
    | 'rm_performance'
    | 'ai_coaching_insights'
  >('all');

  const [adminGridRmFilter, setAdminGridRmFilter] = useState<string>('all');
  const [adminBannerTlSelect, setAdminBannerTlSelect] = useState<string>('all');
  const [dateRange, setDateRange] = useState<PcgPeriod>('7d');
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date(Date.now() - 7 * 86400000);
    return d.toISOString().split('T')[0];
  });
  const [customEndDate, setCustomEndDate] = useState(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [activeCohortToggle, setActiveCohortToggle] = useState<'rm' | 'tl' | 'team' | null>(null);
  const [selectedRmName, setSelectedRmName] = useState<string>('all');
  const [selectedTlName, setSelectedTlName] = useState<string>('all');
  const [selectedTeamName, setSelectedTeamName] = useState<string>('all');
  const [minIqsFilter, setMinIqsFilter] = useState<string>('');
  const [maxIqsFilter, setMaxIqsFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'answered' | 'unanswered' | 'needs_attention'>('answered');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCallsCount, setTotalCallsCount] = useState(0);
  const [scorecardDefaultChannel, setScorecardDefaultChannel] = useState<'calls' | 'chats' | 'emails'>('calls');

  // Active call view state
  const [activeCallAudit, setActiveCallAudit] = useState<PCGCall | null>(null);
  const activeCallAuditRef = useRef<PCGCall | null>(null);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [expandedDisputeId, setExpandedDisputeId] = useState<string | null>(null);
  const [loadingCallById, setLoadingCallById] = useState<boolean>(false);
  const [callNotFoundNotice, setCallNotFoundNotice] = useState<string | null>(null);

  useEffect(() => {
    activeCallAuditRef.current = activeCallAudit;
  }, [activeCallAudit]);

  // Dispute Section Tab: 'raised' | 'reviewed'
  const [disputeTab, setDisputeTab] = useState<'raised' | 'reviewed'>('raised');
  const [disputeSourceFilter, setDisputeSourceFilter] = useState<'all' | 'rm' | 'am' | 'tl'>('all');
  const [tlAdminMap, setTlAdminMap] = useState<Record<string, string>>({});

  // Inline Agent Dispute state (in drawer below parameters)
  const [isRaisingDispute, setIsRaisingDispute] = useState(false);
  const [disputeSelectedParams, setDisputeSelectedParams] = useState<Record<string, boolean>>({});
  const [disputeParamNotes, setDisputeParamNotes] = useState<Record<string, string>>({});
  const [agentDisputeNote, setAgentDisputeNote] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [disputeFeedback, setDisputeFeedback] = useState<string | null>(null);

  // Inline TL Override state (in drawer below parameters, matching Calls)
  const [overrideParamId, setOverrideParamId] = useState<string>('P1');
  const [overrideNewScore, setOverrideNewScore] = useState<'Yes' | 'Half' | 'No'>('Yes');
  const [overrideNoteInput, setOverrideNoteInput] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);
  const [overrideFeedback, setOverrideFeedback] = useState<string | null>(null);

  // Audio Playback
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);


  useEffect(() => {
    const handler = setTimeout(() => {
      fetchData();
    }, 250);
    return () => clearTimeout(handler);
  }, [selectedCategory, dateRange, customStartDate, customEndDate, statusFilter, page, selectedTl, selectedRm, activeCohortToggle, selectedRmName, selectedTlName, selectedTeamName, searchQuery, minIqsFilter, maxIqsFilter, activePersona, loggedInUserName, showMyCallsOnly]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({
        page: page.toString(),
        limit: '10',
        category: (selectedCategory === 'tl_analytics' || selectedCategory === 'rm_performance' || selectedCategory === 'ai_coaching_insights') ? 'all' : selectedCategory,
        status: statusFilter,
        date_range: dateRange,
        persona: activePersona,
      });
      if (dateRange === 'custom') {
        p.set('date_from', customStartDate);
        p.set('date_to', customEndDate);
      }
      if (activePersona === 'agent' && selectedRm) {
        p.set('rm_name', selectedRm);
      } else if (activePersona === 'tl') {
        const rawTl = loggedInUserName || selectedTl || (session?.user as any)?.name || '';
        const cleanTl = rawTl.replace(/^Team\s+/i, '').trim();
        const matchedTl = teamLeads.find((t) => {
          const tLower = t.tlName.toLowerCase().trim();
          const cLower = cleanTl.toLowerCase().trim();
          return tLower === cLower || cLower.includes(tLower) || tLower.includes(cLower);
        })?.tlName || (
            ['swetha', 'swetha jayakumar'].some((s) => cleanTl.toLowerCase() === s) ? 'Swetha' : cleanTl
          );
        if (matchedTl) p.set('tl_name', matchedTl);
        if (showMyCallsOnly) {
          p.set('caller_role', 'tl');
          p.set('my_calls', 'true');
        } else {
          if (selectedRmName !== 'all') p.set('rm_name', selectedRmName);
        }
      } else if (activePersona === 'admin') {
        if (activeCohortToggle === 'rm') {
          p.set('caller_role', 'rm');
          if (selectedRmName !== 'all') {
            p.set('rm_name', selectedRmName);
          }
        } else if (activeCohortToggle === 'tl') {
          p.set('caller_role', 'tl');
          if (selectedTlName !== 'all') {
            p.set('tl_name', selectedTlName);
          }
        } else if (activeCohortToggle === 'team') {
          p.set('caller_role', 'team');
          if (selectedTeamName !== 'all') {
            p.set('tl_name', selectedTeamName);
          }
        }
      }
      if (searchQuery.trim()) {
        p.set('search', searchQuery.trim());
      }
      if (minIqsFilter.trim() !== '' && minIqsFilter !== 'all') {
        p.set('min_iqs', minIqsFilter.trim());
      }
      if (maxIqsFilter.trim() !== '' && maxIqsFilter !== 'all') {
        p.set('max_iqs', maxIqsFilter.trim());
      }

      const res = await fetch(`/api/admin/pcg-calls?${p.toString()}`);
      if (!res.ok) throw new Error('Failed to load PCG calls');
      const data = await res.json();
      setCalls((prev) => {
        const loaded = data.calls || [];
        const currentAudit = activeCallAuditRef.current || activeCallAudit;
        if (currentAudit && !loaded.some((c: PCGCall) => c.id === currentAudit.id || c.callId === currentAudit.callId)) {
          return [currentAudit, ...loaded];
        }
        return loaded;
      });
      setDisputes(data.disputes || []);
      if (data.tlAdminAssignments) setTlAdminMap(data.tlAdminAssignments);
      setRmScorecards(data.rmScorecards || []);
      const leads = data.teamLeads || [];
      setTeamLeads(leads);
      setDepartmentStats(data.departmentStats || null);
      setRms(data.rms || []);
      setSummary(data.summary || null);
      setTotalPages(data.totalPages || 1);
      setTotalCallsCount(data.total || 0);

      // For admin persona, ensure selectedTl locks to defaultTl or first available team lead with zero lag
      if (activePersona === 'admin' && leads.length > 0) {
        setSelectedTl((prev) => {
          if (prev && leads.some((t: any) => t.tlName.toLowerCase() === prev.toLowerCase())) {
            return prev;
          }
          return data.defaultTl || leads[0].tlName;
        });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // Open Call View for Any Call
  const handleOpenCallView = (call: PCGCall) => {
    setActiveCallAudit(call);
    setIsRaisingDispute(false);
    setDisputeSelectedParams({});
    setDisputeParamNotes({});
    setAgentDisputeNote('');
    setDisputeFeedback(null);
    setOverrideParamId(call.parameters?.[0]?.id || 'P1');
    setOverrideNewScore('Yes');
    setOverrideNoteInput('');
    setOverrideFeedback(null);
    setIsPlaying(false);
  };

  // Close Call Evaluation Drawer
  const handleCloseCallAudit = () => {
    setActiveCallAudit(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('callId');
      window.history.pushState({}, '', url.toString());
    }
  };

  // Open Call View by ID (used by RM Scorecard evidence links & Slack deep links)
  const handleOpenCallById = async (cid: string) => {
    const cleanId = cid.replace(/^#/, '').replace(/^call-/, '').replace(/^runo-/, '').trim();
    if (!cleanId) return;

    handleTabChange('calls');
    setCallNotFoundNotice(null);

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', 'calls');
      url.searchParams.set('callId', cleanId);
      window.history.pushState({}, '', url.toString());
    }

    const found = calls.find(
      (c) =>
        c.id === cleanId ||
        c.callId === cleanId ||
        c.id?.replace(/^call-/, '').replace(/^runo-/, '') === cleanId ||
        c.callId?.replace(/^call-/, '').replace(/^runo-/, '') === cleanId ||
        c.id?.includes(cleanId) ||
        c.callId?.includes(cleanId)
    );

    if (found) {
      setExpandedCallId(found.id);
      handleOpenCallView(found);
      return;
    }

    setLoadingCallById(true);
    try {
      const res = await fetch(`/api/admin/pcg-calls?call_id=${encodeURIComponent(cleanId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.call) {
          setCalls((prev) => [
            data.call,
            ...prev.filter((c) => c.id !== data.call.id && c.callId !== data.call.callId),
          ]);
          setExpandedCallId(data.call.id);
          handleOpenCallView(data.call);
          setCallNotFoundNotice(null);
          return;
        }
      }
      setCallNotFoundNotice(`Call evaluation for ID "${cleanId}" could not be found.`);
    } catch (err) {
      console.error('[PcgCallsClient] Failed to fetch call by ID:', err);
      setCallNotFoundNotice(`Failed to load call evaluation for ID "${cleanId}".`);
    } finally {
      setLoadingCallById(false);
    }
  };

  // Open coaching chat view for a given topic or RM
  const handleOpenCoachingChat = (opts: { rmName?: string; categoryKey?: '13_pitching' | 'upselling' | 'support' }) => {
    setSelectedCategory('all');
    if (opts.rmName) {
      setSelectedRmName(opts.rmName);
      setActiveCohortToggle('rm');
    }
    const match = calls.find(c => {
      const matchRm = !opts.rmName || c.rmName === opts.rmName;
      const matchCat = !opts.categoryKey || c.categoryKey === opts.categoryKey;
      return matchRm && matchCat && (c.aiCoachingTip !== null || c.needsAttention);
    }) || calls.find(c => {
      const matchRm = !opts.rmName || c.rmName === opts.rmName;
      const matchCat = !opts.categoryKey || c.categoryKey === opts.categoryKey;
      return matchRm && matchCat;
    }) || calls[0];

    if (match) {
      handleOpenCallView(match);
    }
  };

  // Action: Agent Raises Dispute Inline
  const handleSubmitDispute = async () => {
    if (!activeCallAudit) return;
    setSubmittingDispute(true);
    const challengedParams = Object.keys(disputeSelectedParams).filter(k => disputeSelectedParams[k]);
    const challengedPrefix = challengedParams.length > 0
      ? `Parameters challenged: ${challengedParams.join(', ')}. `
      : '';
    const reason = (challengedPrefix + (agentDisputeNote || 'Agent requested evaluation review on score.')).trim();

    try {
      await fetch('/api/admin/pcg-calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'raise_dispute',
          callId: activeCallAudit.id,
          reason,
          challengedParams,
          agentName: activeCallAudit.rmName || selectedRm,
        }),
      });
    } catch (e) {
      console.error('Failed to submit dispute API:', e);
    }

    const updatedCall: PCGCall = {
      ...activeCallAudit,
      disputeStatus: 'pending',
      disputeReason: reason,
    };

    setCalls(prev => prev.map(c => c.id === activeCallAudit.id ? updatedCall : c));
    setDisputes(prev => [updatedCall, ...prev.filter(c => c.id !== updatedCall.id)]);
    setActiveCallAudit(updatedCall);
    setSubmittingDispute(false);
    setIsRaisingDispute(false);
    setDisputeFeedback('Dispute submitted to Team Leader for review.');
    fetchData();
    setTimeout(() => setDisputeFeedback(null), 5000);
  };

  // Action: TL Overrides Score Inline (matching Calls)
  const handleSubmitOverride = async () => {
    if (!activeCallAudit) return;
    setSavingOverride(true);

    const updatedParams = activeCallAudit.parameters.map(p => {
      if (p.id === overrideParamId) {
        const earned = overrideNewScore === 'Yes' ? p.maxScore : overrideNewScore === 'Half' ? Math.round(p.maxScore / 2) : 0;
        return {
          ...p,
          status: overrideNewScore,
          earnedScore: earned,
        };
      }
      return p;
    });

    const totalEarned = updatedParams.reduce((acc, p) => acc + p.earnedScore, 0);
    const totalMax = updatedParams.reduce((acc, p) => acc + p.maxScore, 0) || 100;
    const revisedScore = Math.min(100, Math.round((totalEarned / totalMax) * 100));
    const note = overrideNoteInput || 'TL manual parameter score override.';

    try {
      await fetch('/api/admin/pcg-calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'override_parameters',
          callId: activeCallAudit.id,
          parameters: updatedParams,
          newScore: revisedScore,
          tlOverrideNote: note,
        }),
      });
    } catch (e) {
      console.error('Failed to submit override API:', e);
    }

    const updatedCall: PCGCall = {
      ...activeCallAudit,
      parameters: updatedParams,
      iqsScore: revisedScore,
      needsAttention: revisedScore < 85,
      disputeStatus: activeCallAudit.disputeStatus === 'pending' ? 'resolved' : 'overridden',
      tlOverrideNote: note,
    };

    setCalls(prev => prev.map(c => c.id === activeCallAudit.id ? updatedCall : c));
    setDisputes(prev => [updatedCall, ...prev.filter(c => c.id !== updatedCall.id)]);
    setActiveCallAudit(updatedCall);
    setSavingOverride(false);
    setOverrideFeedback('Evaluation override submitted successfully.');
    setOverrideNoteInput('');
    fetchData();
    setTimeout(() => setOverrideFeedback(null), 5000);
  };

  // Action: TL Resolves Dispute Inline
  const handleResolveDispute = async (approve: boolean) => {
    if (!activeCallAudit) return;
    const baseScore = activeCallAudit.iqsScore ?? 80;
    const newScore = approve ? Math.min(100, baseScore + 8) : activeCallAudit.iqsScore;
    const note = approve ? 'Dispute approved by TL (+8 pts revised).' : 'Dispute reviewed and retained by TL.';

    try {
      await fetch('/api/admin/pcg-calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resolve_dispute',
          callId: activeCallAudit.id,
          status: 'resolved',
          newScore,
          tlOverrideNote: note,
        }),
      });
    } catch (e) {
      console.error('Failed to resolve dispute API:', e);
    }

    const updatedCall: PCGCall = {
      ...activeCallAudit,
      disputeStatus: 'resolved',
      iqsScore: newScore,
      needsAttention: newScore != null && newScore < 85,
      tlOverrideNote: note,
    };

    setCalls(prev => prev.map(c => c.id === activeCallAudit.id ? updatedCall : c));
    setDisputes(prev => [updatedCall, ...prev.filter(c => c.id !== updatedCall.id)]);
    setActiveCallAudit(updatedCall);
    setOverrideFeedback(approve ? 'Dispute approved and score updated.' : 'Dispute resolved (original score maintained).');
    fetchData();
    setTimeout(() => setOverrideFeedback(null), 5000);
  };

  // Action: Handle evaluation override from CallEvalPanel
  const handleOverrideFromPanel = async (
    callId: string,
    overrideData: {
      scores: Record<string, string>;
      reasoning: Record<string, string>;
      gates?: any;
      callGateResult?: string;
      note: string;
      iqsScore: number | null;
    }
  ) => {
    const existingCall =
      calls.find(c => c.id === callId || c.callId === callId) ||
      disputes.find(c => c.id === callId || c.callId === callId) ||
      (activeCallAudit && (activeCallAudit.id === callId || activeCallAudit.callId === callId) ? activeCallAudit : undefined);

    const updatedParams = applyPanelOverridesToPcgParameters(
      existingCall?.parameters,
      overrideData.scores,
      overrideData.reasoning
    );
    const recalculated = recalculatePcgCallScores(updatedParams);
    const newIqs = recalculated.iqsScore;
    const note = overrideData.note || 'TL score override from CallEvalPanel.';

    const res = await fetch('/api/admin/pcg-calls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'resolve_dispute',
        callId,
        status: 'resolved',
        newScore: newIqs,
        parameters: updatedParams,
        scores: overrideData.scores,
        reasoning: overrideData.reasoning,
        gates: overrideData.gates,
        callGateResult: overrideData.callGateResult,
        tlOverrideNote: note,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to save evaluation override');
    }

    const applyUpdate = (c: PCGCall): PCGCall => {
      if (c.id === callId || c.callId === callId) {
        return {
          ...c,
          iqsScore: newIqs,
          needsAttention: newIqs < 85 || overrideData.callGateResult === 'FAIL',
          parameters: updatedParams,
          gates: overrideData.gates
            ? {
                ...c.gates,
                ...overrideData.gates,
                status: overrideData.callGateResult === 'FAIL' ? 'FAIL' : 'PASS',
              }
            : c.gates,
          tlOverrideNote: note,
          disputeStatus: c.disputeStatus === 'pending' ? 'resolved' : 'overridden',
        };
      }
      return c;
    };

    const updatedCalls = calls.map(applyUpdate);
    setCalls(updatedCalls);
    setDisputes(prev => prev.map(applyUpdate));
    if (activeCallAudit && (activeCallAudit.id === callId || activeCallAudit.callId === callId)) {
      setActiveCallAudit(applyUpdate(activeCallAudit));
    }
    fetchData();
  };


  // Helper formatting
  const formatDuration = (secs: number) => {
    if (!secs) return '00:00';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const getScoreBadge = (score: number | null | undefined) => {
    if (score == null || score === 0) return <span className="text-zinc-400 text-xs tabular-nums">—</span>;
    return (
      <span className="inline-flex items-center justify-center font-bold text-xs px-2.5 py-0.5 rounded-md border border-zinc-200 bg-zinc-100 text-zinc-900 tabular-nums">
        {score}%
      </span>
    );
  };

  const getDisputeCommentNotification = (comments: any[] | undefined, rmName?: string, isTlCall?: boolean) => {
    if (!Array.isArray(comments) || comments.length === 0) return null;

    const isFromAdmin = (c: any) => {
      const r = (c.authorRole || c.role || '').toLowerCase();
      if (r === 'admin') return true;
      const name = (c.authorName || '').toLowerCase();
      if (name.includes('aahan') || name === 'id' || name.includes('admin')) return true;
      return false;
    };

    const isFromTl = (c: any) => {
      if (isFromAdmin(c)) return false;
      const r = (c.authorRole || c.role || '').toLowerCase();
      if (r === 'tl' || r === 'team lead') return true;
      if (isPcgTl(c.authorName)) return true;
      if (isTlCall && rmName && c.authorName && c.authorName.trim().toLowerCase() === rmName.trim().toLowerCase()) return true;
      return false;
    };

    const isFromAgent = (c: any) => {
      if (isFromAdmin(c) || isFromTl(c)) return false;
      const r = (c.authorRole || c.role || '').toLowerCase();
      if (r === 'agent' || r === 'rm' || r === 'ir') return true;
      if (rmName && c.authorName && c.authorName.trim().toLowerCase() === rmName.trim().toLowerCase()) return true;
      return false;
    };

    if (activePersona === 'agent') {
      const incoming = comments.filter((c) => !isFromAgent(c));
      if (incoming.length === 0) return null;
      return {
        count: incoming.length,
        label: `${incoming.length} TL comment${incoming.length === 1 ? '' : 's'}`,
      };
    }

    if (activePersona === 'tl') {
      if (isTlCall) {
        // For TL viewing their OWN dispute:
        // Incoming comments are from the Admin!
        const incoming = comments.filter((c) => isFromAdmin(c));
        if (incoming.length === 0) return null;
        return {
          count: incoming.length,
          label: `${incoming.length} Admin comment${incoming.length === 1 ? '' : 's'}`,
        };
      } else {
        // For TL reviewing team member's dispute (RM/AM):
        // Incoming comments are from the RM
        const incoming = comments.filter((c) => isFromAgent(c));
        if (incoming.length === 0) return null;
        return {
          count: incoming.length,
          label: `${incoming.length} RM comment${incoming.length === 1 ? '' : 's'}`,
        };
      }
    }

    if (activePersona === 'admin') {
      if (isTlCall) {
        // In Admin DB on a TL dispute:
        // Incoming comments are from the TL!
        const incoming = comments.filter((c) => isFromTl(c));
        if (incoming.length === 0) return null;
        return {
          count: incoming.length,
          label: `${incoming.length} TL comment${incoming.length === 1 ? '' : 's'}`,
        };
      } else {
        // In Admin DB on an RM dispute:
        const incoming = comments.filter((c) => isFromAgent(c));
        if (incoming.length === 0) {
          const tlComments = comments.filter((c) => isFromTl(c));
          if (tlComments.length > 0) {
            return {
              count: tlComments.length,
              label: `${tlComments.length} TL comment${tlComments.length === 1 ? '' : 's'}`,
            };
          }
          return null;
        }
        return {
          count: incoming.length,
          label: `${incoming.length} RM comment${incoming.length === 1 ? '' : 's'}`,
        };
      }
    }

    return null;
  };

  const allDisputedCalls = useMemo(() => {
    const map = new Map<string, PCGCall>();
    (disputes || []).forEach(c => map.set(c.id, c));
    (calls || []).forEach(c => {
      if (c.disputeStatus && c.disputeStatus !== 'none') {
        map.set(c.id, c);
      }
    });
    let list = Array.from(map.values());

    if (activePersona === 'tl') {
      const allowedNames = [
        ...teamRms,
        activeTlName,
        loggedInUserName,
        currentTlTeam?.tlName,
      ].filter(Boolean) as string[];

      list = list.filter((c) => allowedNames.some((m) => isSamePcgAgent(m, c.rmName)));

      if (disputeSourceFilter === 'tl') {
        list = list.filter((c) => isPcgTl(c.rmName) || (activeTlName && isSamePcgAgent(activeTlName, c.rmName)));
      } else if (disputeSourceFilter === 'am') {
        list = list.filter((c) => isPcgAm(c.rmName));
      } else if (disputeSourceFilter === 'rm') {
        list = list.filter((c) => !isPcgTl(c.rmName) && !isPcgAm(c.rmName) && !(activeTlName && isSamePcgAgent(activeTlName, c.rmName)));
      }

      if (selectedRmName && selectedRmName !== 'all') {
        list = list.filter(c => isSamePcgAgent(selectedRmName, c.rmName));
      }
    } else if (activePersona === 'agent') {
      const agentTarget = selectedRm || loggedInUserName;
      if (agentTarget) {
        list = list.filter(c => isSamePcgAgent(agentTarget, c.rmName));
      }
    } else if (activePersona === 'admin') {
      if (disputeSourceFilter === 'tl') {
        list = list.filter(c => teamLeads.some(t => isSamePcgAgent(t.tlName, c.rmName)) || isPcgTl(c.rmName));
      } else if (disputeSourceFilter === 'am') {
        list = list.filter(c => isPcgAm(c.rmName));
      } else if (disputeSourceFilter === 'rm') {
        list = list.filter(c => !isPcgTl(c.rmName) && !isPcgAm(c.rmName) && !teamLeads.some(t => isSamePcgAgent(t.tlName, c.rmName)));
      }
      if (activeCohortToggle === 'tl') {
        if (selectedTlName && selectedTlName !== 'all') {
          list = list.filter(c => isSamePcgAgent(selectedTlName, c.rmName));
        }
      } else if (activeCohortToggle === 'rm') {
        if (selectedRmName && selectedRmName !== 'all') {
          list = list.filter(c => isSamePcgAgent(selectedRmName, c.rmName));
        }
      } else if (activeCohortToggle === 'team') {
        if (selectedTeamName && selectedTeamName !== 'all') {
          const matchedLead = teamLeads.find(t => isSamePcgAgent(t.tlName, selectedTeamName));
          const leadRms = matchedLead?.rms || [];
          if (leadRms.length > 0) {
            list = list.filter(c => leadRms.some(m => isSamePcgAgent(m, c.rmName)));
          }
        }
      }
    }

    return list;
  }, [disputes, calls, activePersona, teamRms, selectedRmName, selectedRm, loggedInUserName, activeCohortToggle, selectedTlName, selectedTeamName, teamLeads, disputeSourceFilter]);

  const disputeRaisedCalls = allDisputedCalls.filter((c) => c.disputeStatus === 'pending');
  const disputeReviewedCalls = allDisputedCalls.filter((c) => c.disputeStatus === 'resolved' || c.disputeStatus === 'overridden');

  // Evaluated calls list for current page (server-filtered and paginated)
  const displayedEvaluatedCalls = calls || [];

  // RM Scorecard lookups & real computed metrics for RM view
  // Metrics represent the selected date range & scope — NEVER the paginated table slice!
  const currentRmScorecard = rmScorecards.find((r) => isSamePcgAgent(r.rmName, selectedRm));
  const rmQualityScore = summary?.avgIqs != null
    ? `${summary.avgIqs}`
    : (currentRmScorecard && currentRmScorecard.overallScore > 0 ? `${currentRmScorecard.overallScore}.0` : null);

  const rmTotalCallsCount = summary?.totalCalls ?? (currentRmScorecard?.totalCalls ?? 0);
  const rmAnsweredCallsCount = summary?.answeredCalls ?? (currentRmScorecard ? (currentRmScorecard.clientAnsweredCalls ?? Math.round((currentRmScorecard.connectRate / 100) * currentRmScorecard.totalCalls)) : 0);
  const rmUnansweredCallsCount = summary?.unansweredCalls ?? Math.max(0, rmTotalCallsCount - rmAnsweredCallsCount);
  const rmClientTotalCalls = summary?.clientTotalCalls ?? currentRmScorecard?.clientTotalCalls ?? rmTotalCallsCount;
  const rmClientAnsweredCalls = summary?.clientAnsweredCalls ?? currentRmScorecard?.clientAnsweredCalls ?? rmAnsweredCallsCount;
  const rmClientUnansweredByRm = summary?.clientUnansweredByRm ?? currentRmScorecard?.clientUnansweredByRm ?? summary?.unansweredByRm ?? 0;
  const rmOtherCallsCount = summary?.otherCategoryCalls ?? Math.max(0, rmTotalCallsCount - rmClientTotalCalls);

  const rmActionablePickupCalls = rmClientAnsweredCalls + rmClientUnansweredByRm;
  const rmCalculatedPickupRate = summary?.rmPickupRate ?? (rmActionablePickupCalls > 0
    ? Math.round((rmClientAnsweredCalls / rmActionablePickupCalls) * 100)
    : 100);
  const rmPickupRate = rmCalculatedPickupRate;
  const rmConnectRate = rmTotalCallsCount > 0
    ? Math.round((rmAnsweredCallsCount / rmTotalCallsCount) * 100)
    : (currentRmScorecard?.connectRate ?? 0);

  // Client pickup rate & unanswered breakdown for RM (Filtered by Client Identity)
  const rmClientPickupRate = summary?.clientPickupRate ?? currentRmScorecard?.clientPickupRate ?? currentRmScorecard?.connectRate ?? 0;
  const rmClientUnansweredCalls = summary?.clientUnansweredCalls ?? currentRmScorecard?.clientUnansweredCalls ?? 0;
  const rmOtherUnansweredCalls = summary?.otherUnansweredCalls ?? currentRmScorecard?.otherUnansweredCalls ?? 0;
  const rmOffHoursPickupRate = summary?.offHoursPickupRate ?? currentRmScorecard?.offHoursPickupRate ?? 0;
  const rmOffHoursClientAnswered = summary?.offHoursClientAnswered ?? currentRmScorecard?.offHoursClientAnswered ?? 0;
  const rmOffHoursClientTotal = summary?.offHoursClientTotal ?? currentRmScorecard?.offHoursClientTotal ?? 0;

  const rmRankIndex = rmScorecards.findIndex(
    (s) => isSamePcgAgent(s.rmName, selectedRm)
  );
  const rmRankDisplay = rmRankIndex >= 0 ? `#${rmRankIndex + 1}` : '—';

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const handlePeriodChange = (range: PcgPeriod, from: string, to: string) => {
    setDateRange(range);
    setCustomStartDate(from);
    setCustomEndDate(to);
    setPage(1);
  };

  const getDateRangeLabel = () => {
    const fmt = (d: Date) => {
      const day = d.getDate();
      const month = MONTH_NAMES[d.getMonth()] || 'Oct';
      const year = d.getFullYear();
      return { day, month, year, str: `${day} ${month} ${year}` };
    };

    const fmtRange = (start: Date, end: Date) => {
      const s = fmt(start);
      const e = fmt(end);
      if (s.year === e.year && s.month === e.month) {
        return `${s.day} – ${e.day} ${e.month} ${e.year}`;
      }
      if (s.year === e.year) {
        return `${s.day} ${s.month} – ${e.day} ${e.month} ${e.year}`;
      }
      return `${s.str} – ${e.str}`;
    };

    if (dateRange === 'all') {
      return {
        full: 'All Time (Oct 13+)',
        short: 'All Time',
        datesOnly: 'Oct 13 onwards',
      };
    }
    if (dateRange === '7d') {
      const end = new Date();
      const start = new Date(Date.now() - 7 * 86400000);
      const rangeStr = fmtRange(start, end);
      return {
        full: `${rangeStr} (Last 7 Days)`,
        short: 'Last 7 Days',
        datesOnly: rangeStr,
      };
    }
    if (dateRange === '30d') {
      const end = new Date();
      const start = new Date(Date.now() - 30 * 86400000);
      const rangeStr = fmtRange(start, end);
      return {
        full: `${rangeStr} (Last 30 Days)`,
        short: 'Last 30 Days',
        datesOnly: rangeStr,
      };
    }
    if (dateRange === 'custom') {
      if (customStartDate && customEndDate) {
        const [sy, sm, sd] = customStartDate.split('-').map(Number);
        const [ey, em, ed] = customEndDate.split('-').map(Number);
        const start = new Date(sy, (sm || 1) - 1, sd || 1);
        const end = new Date(ey, (em || 1) - 1, ed || 1);
        const rangeStr = fmtRange(start, end);
        return {
          full: `${rangeStr} (Custom Range)`,
          short: rangeStr,
          datesOnly: rangeStr,
        };
      }
      return {
        full: 'Custom Range',
        short: 'Custom',
        datesOnly: 'Custom Range',
      };
    }
    return {
      full: 'Last 7 Days',
      short: 'Last 7 Days',
      datesOnly: 'Last 7 Days',
    };
  };

  const activeDateInfo = getDateRangeLabel();

  const dynamicTlAvgIqs = (() => {
    const answeredCalls = calls.filter((c) => c.isAnswered && c.iqsScore != null && c.iqsScore > 0);
    if (answeredCalls.length > 0) {
      return (answeredCalls.reduce((acc, c) => acc + (c.iqsScore || 0), 0) / answeredCalls.length).toFixed(1);
    }
    return '—';
  })();

  const allKnownRms: string[] = useMemo(() => {
    const set = new Set<string>();
    teamLeads.forEach((t) => {
      if (t.tlName) set.add(t.tlName);
      (t.rms || []).forEach((r: string) => set.add(r));
    });
    rms.forEach((r) => set.add(r.name));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [teamLeads, rms]);

  // When activePersona is 'tl' and teamRms is loaded, ensure selectedRm is set to a team member or the TL themselves
  useEffect(() => {
    if (activePersona === 'tl' && teamRms.length > 0) {
      const isSelectedInTeam = teamRms.some(
        (name: string) => isSamePcgAgent(name, selectedRm)
      ) || (activeTlName && isSamePcgAgent(activeTlName, selectedRm));
      if (!isSelectedInTeam) {
        setSelectedRm(teamRms[0]);
      }
    }
  }, [activePersona, teamRms, selectedRm, activeTlName]);

  const teamRmScorecards: RmScorecard[] = useMemo(() => {
    return rmScorecards.filter((r) =>
      teamRms.some((name: string) => isSamePcgAgent(name, r.rmName))
    );
  }, [rmScorecards, teamRms]);

  const availableRmsForTable: { name: string; count: number }[] = useMemo(() => {
    if (activePersona === 'tl') {
      const teamSet = new Set(teamRms.map((r: string) => r.toLowerCase()));
      const matchedRms = rms.filter((r) => teamSet.has(r.name.toLowerCase()));
      const existingNames = new Set(matchedRms.map((r) => r.name.toLowerCase()));
      const zeroCountRms = teamRms
        .filter((name: string) => !existingNames.has(name.toLowerCase()))
        .map((name: string) => ({ name, count: 0 }));
      const combined = [...matchedRms, ...zeroCountRms];
      return combined.sort((a, b) => a.name.localeCompare(b.name));
    }
    if (activePersona === 'admin' && activeCohortToggle === 'team' && selectedTeamName !== 'all') {
      const selectedAdminTeam = teamLeads.find(
        (t) => t.tlName.toLowerCase() === selectedTeamName.toLowerCase()
      );
      if (selectedAdminTeam) {
        const set = new Set(selectedAdminTeam.rms.map((r: string) => r.toLowerCase()));
        return (rms.length > 0 ? rms : allKnownRms.map((name: string) => ({ name, count: 0 }))).filter((r: { name: string; count: number }) =>
          set.has(r.name.toLowerCase())
        );
      }
    }
    return rms.length > 0 ? rms : allKnownRms.map((name: string) => ({ name, count: 0 }));
  }, [activePersona, teamRms, rms, allKnownRms, activeCohortToggle, selectedTeamName, teamLeads]);

  const renderDisputesTable = () => (
    <div className="bg-white rounded-xl border border-[#E4E4E7] overflow-hidden shadow-sm">
      <div className="p-4 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4 bg-[#FAFAFB]/60">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-[#111111]">
              {activePersona === 'agent'
                ? (disputeTab === 'raised' ? 'My Quality Disputes Raised' : 'My Quality Disputes Reviewed')
                : (disputeTab === 'raised' ? 'Team Quality Disputes Raised' : 'Team Quality Disputes Reviewed')}
            </h3>
          </div>
          <p className="text-xs text-[#71717A] mt-0.5">
            {disputeTab === 'raised'
              ? (activePersona === 'agent'
                ? 'Track call evaluations you challenged and review decisions made by your Team Leader.'
                : 'Review agent disputes challenging AI scores, audit evidence, and record override decisions.')
              : (activePersona === 'agent'
                ? 'Track call evaluations that were previously challenged and review decisions made by your Team Leader.'
                : 'Review historical disputes that have been resolved or overridden.')}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Dispute Source Filter for Admins & Team Leads */}
          {(activePersona === 'admin' || activePersona === 'tl') && (
            <div className="inline-flex items-center p-1 bg-[#F4F4F5] rounded-xl border border-[#E4E4E7]">
              <span className="text-[11px] font-semibold text-[#71717A] px-2">Disputes:</span>
              {(['all', 'rm', 'am', 'tl'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setDisputeSourceFilter(src)}
                  className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all ${
                    disputeSourceFilter === src
                      ? 'bg-white text-[#111111] shadow-sm font-bold'
                      : 'text-[#71717A] hover:text-[#111111]'
                  }`}
                >
                  {src === 'all' ? 'All' : src === 'rm' ? 'RMs' : src === 'am' ? 'AMs' : activePersona === 'tl' ? 'TLs (My Disputes)' : 'Team Leads'}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: DISPUTE RAISED TABLE */}
      {disputeTab === 'raised' && (
        <div className="overflow-x-auto">
          {disputeRaisedCalls.length === 0 ? (
            <div className="p-10 text-center text-zinc-400 text-xs">
              No disputes currently raised or pending review.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAFAFB] border-b border-[#E4E4E7] text-[#6B6B6B] font-semibold uppercase tracking-wider">
                  {activePersona !== 'agent' && <th className="py-3 px-4">Call ID</th>}
                  {activePersona !== 'agent' && <th className="py-3 px-4">RM Name</th>}
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">{activePersona === 'agent' ? 'Client Name' : 'Customer Phone'}</th>
                  <th className="py-3 px-4">Current IQS</th>
                  <th className="py-3 px-4">Dispute Justification</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2]">
                {disputeRaisedCalls.map((call) => {
                  const isExpanded = expandedDisputeId === call.id;
                  const isTlCall = teamLeads.some(t => isSamePcgAgent(t.tlName, call.rmName)) || isPcgTl(call.rmName);
                  const cleanRm = (call.rmName || '').trim().toLowerCase();
                  const assignedAdmin = tlAdminMap[cleanRm] || 'Aahan';
                  const isMappedAdmin = Boolean(
                    loggedInUserName && (
                      loggedInUserName.trim().toLowerCase() === assignedAdmin.trim().toLowerCase() ||
                      loggedInUserName.toLowerCase().includes(assignedAdmin.toLowerCase()) ||
                      assignedAdmin.toLowerCase().includes(loggedInUserName.toLowerCase())
                    )
                  );
                  const canOverride = activePersona === 'tl'
                    ? !isTlCall
                    : activePersona === 'admin'
                      ? (isTlCall && isMappedAdmin)
                      : false;

                  return (
                    <React.Fragment key={call.id}>
                      <tr
                        className={`hover:bg-zinc-50 transition-colors ${activePersona === 'tl' ? 'cursor-pointer' : ''}`}
                        onClick={() => {
                          if (activePersona === 'tl') {
                            setExpandedDisputeId(isExpanded ? null : call.id);
                          }
                        }}
                      >
                        {activePersona !== 'agent' && (
                          <td className="py-3 px-4">
                            <a
                              href={getRunoCallUrl(call.callId || call.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open in Runo CRM`}
                              className="inline-flex items-center gap-1 font-bold tabular-nums text-zinc-900 hover:text-black hover:underline group cursor-pointer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span>#{formatCallId(call.callId, call.id)}</span>
                              <svg className="w-3 h-3 text-zinc-400 group-hover:text-black transition-colors shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                              </svg>
                            </a>
                          </td>
                        )}
                        {activePersona !== 'agent' && (
                          <td className="py-3 px-4">
                            <div className="font-semibold text-zinc-800">{call.rmName}</div>
                          </td>
                        )}
                        <td className="py-3 px-4">
                          <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-zinc-100 text-zinc-700 border border-zinc-200">
                            {call.category}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {activePersona === 'agent' ? (
                            <span className="font-semibold text-zinc-900">{call.clientName || 'Investor Client'}</span>
                          ) : (
                            <span className="tabular-nums text-zinc-600 font-normal">{call.phoneNumber}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">{getScoreBadge(call.iqsScore)}</td>
                        <td className="py-3 px-4">
                          <div className="text-zinc-800 font-medium max-w-xs truncate" title={call.disputeReason}>
                            "{call.disputeReason || 'Agent challenged parameter score.'}"
                          </div>
                          {(() => {
                            const notif = getDisputeCommentNotification(call.disputeComments, call.rmName, isTlCall);
                            if (!notif) return null;
                            return (
                              <div className="mt-1 flex items-center gap-1">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                                  </svg>
                                  <span>{notif.label}</span>
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-zinc-100 text-zinc-800 border border-zinc-300">
                            {isTlCall ? `Pending Review (${assignedAdmin})` : 'Pending TL Review'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => {
                              setExpandedDisputeId(isExpanded ? null : call.id);
                            }}
                            className="px-3.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white font-semibold transition-colors text-xs shadow-sm inline-flex items-center gap-1"
                          >
                            <span>{isExpanded ? 'Hide' : canOverride ? 'Review & Override' : 'View Dispute'}</span>
                            <span className="text-[10px]">{isExpanded ? '▲' : '▼'}</span>
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <CallEvalPanel
                          callId={call.callId || call.id.toString()}
                          hideShowChat={true}
                          isPcg={true}
                          sopTriggers={call.sopTriggers}
                          mobileNumber={call.phoneNumber}
                          agentName={call.rmName}
                          iqsScore={call.iqsScore}
                          calledAt={call.startTime || '2026-10-18T14:04:00.000Z'}
                          disposition={call.category}
                          gates={call.gates}
                          iqsScores={formatCallIqsScores(call)}
                          initialSegments={formatCallSegments(call)}
                          initialRecordingUrl={`/api/admin/pcg-calls/audio?id=${encodeURIComponent(call.id)}`}
                          mode={canOverride ? 'submit' : 'view'}
                          allowReevaluate={canOverride}
                          dispute={{
                            flagId: call.callId || call.id,
                            agentName: call.rmName,
                            agentNote: call.disputeReason,
                            raisedBy: isTlCall ? 'TL' : 'agent',
                            raisedByRole: isTlCall ? 'tl' : 'agent',
                            raisedByName: call.rmName,
                            raisedAt: call.startTime,
                            challengedParams: getCallChallengedParams(call)
                          }}
                          colSpan={activePersona === 'agent' ? 6 : 8}
                          onDone={() => setExpandedDisputeId(null)}
                          onClose={() => setExpandedDisputeId(null)}
                          onOverrideSubmit={async (overrideData) => {
                            await handleOverrideFromPanel(call.callId || call.id.toString(), overrideData);
                          }}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* TAB 2: DISPUTE REVIEWED TABLE */}
      {disputeTab === 'reviewed' && (
        <div className="overflow-x-auto">
          {disputeReviewedCalls.length === 0 ? (
            <div className="p-10 text-center text-zinc-400 text-xs">
              No reviewed disputes recorded yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAFAFB] border-b border-[#E4E4E7] text-[#6B6B6B] font-semibold uppercase tracking-wider">
                  {activePersona !== 'agent' && <th className="py-3 px-4">Call ID</th>}
                  {activePersona !== 'agent' && <th className="py-3 px-4">RM Name</th>}
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">{activePersona === 'agent' ? 'Client Name' : 'Customer Phone'}</th>
                  <th className="py-3 px-4">Revised IQS</th>
                  <th className="py-3 px-4">TL Resolution Note</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2]">
                {disputeReviewedCalls.map((call) => {
                  const isExpanded = expandedDisputeId === call.id;
                  const isTlCall = teamLeads.some(t => isSamePcgAgent(t.tlName, call.rmName)) || isPcgTl(call.rmName);
                  const cleanRm = (call.rmName || '').trim().toLowerCase();
                  const assignedAdmin = tlAdminMap[cleanRm] || 'Aahan';

                  return (
                    <React.Fragment key={call.id}>
                      <tr
                        className={`hover:bg-zinc-50 transition-colors ${activePersona === 'tl' ? 'cursor-pointer' : ''}`}
                        onClick={() => {
                          if (activePersona === 'tl') {
                            setExpandedDisputeId(isExpanded ? null : call.id);
                          }
                        }}
                      >
                        {activePersona !== 'agent' && (
                          <td className="py-3 px-4">
                            <a
                              href={getRunoCallUrl(call.callId || call.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open in Runo CRM`}
                              className="inline-flex items-center gap-1 font-bold tabular-nums text-zinc-900 hover:text-black hover:underline group cursor-pointer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span>#{formatCallId(call.callId, call.id)}</span>
                              <svg className="w-3 h-3 text-zinc-400 group-hover:text-black transition-colors shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                              </svg>
                            </a>
                          </td>
                        )}
                        {activePersona !== 'agent' && (
                          <td className="py-3 px-4">
                            <div className="font-semibold text-zinc-800">{call.rmName}</div>
                          </td>
                        )}
                        <td className="py-3 px-4">
                          <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-zinc-100 text-zinc-700 border border-zinc-200">
                            {call.category}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {activePersona === 'agent' ? (
                            <span className="font-semibold text-zinc-900">{call.clientName || 'Investor Client'}</span>
                          ) : (
                            <span className="tabular-nums text-zinc-600 font-normal">{call.phoneNumber}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">{getScoreBadge(call.iqsScore)}</td>
                        <td className="py-3 px-4">
                          <div className="text-zinc-700 font-medium max-w-xs truncate" title={call.tlOverrideNote || call.disputeReason}>
                            "{call.tlOverrideNote || call.disputeReason || 'Dispute reviewed and resolved.'}"
                          </div>
                          {(() => {
                            const notif = getDisputeCommentNotification(call.disputeComments, call.rmName, isTlCall);
                            if (!notif) return null;
                            return (
                              <div className="mt-1 flex items-center gap-1">
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                                  </svg>
                                  <span>{notif.label}</span>
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-zinc-100 text-zinc-800 border border-zinc-300">
                            <span>✓</span> Reviewed &amp; Resolved
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => {
                              setExpandedDisputeId(isExpanded ? null : call.id);
                            }}
                            className="px-3.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white font-semibold transition-colors text-xs shadow-sm inline-flex items-center gap-1"
                          >
                            <span>{isExpanded ? 'Hide' : 'View Details'}</span>
                            <span className="text-[10px]">{isExpanded ? '▲' : '▼'}</span>
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <CallEvalPanel
                          callId={call.callId || call.id.toString()}
                          hideShowChat={true}
                          isPcg={true}
                          sopTriggers={call.sopTriggers}
                          mobileNumber={call.phoneNumber}
                          agentName={call.rmName}
                          iqsScore={call.iqsScore}
                          calledAt={call.startTime || '2026-10-18T14:04:00.000Z'}
                          disposition={call.category}
                          gates={call.gates}
                          iqsScores={formatCallIqsScores(call)}
                          initialSegments={formatCallSegments(call)}
                          initialRecordingUrl={`/api/admin/pcg-calls/audio?id=${encodeURIComponent(call.id)}`}
                          mode="view"
                          allowReevaluate={activePersona === 'tl'}
                          dispute={{
                            flagId: call.callId || call.id,
                            agentName: call.rmName,
                            agentNote: call.disputeReason,
                            reviewNote: call.tlOverrideNote,
                            raisedBy: isTlCall ? 'TL' : 'agent',
                            raisedByRole: isTlCall ? 'tl' : 'agent',
                            raisedByName: call.rmName,
                            raisedAt: call.startTime,
                            challengedParams: getCallChallengedParams(call)
                          }}
                          colSpan={activePersona !== 'agent' ? 8 : 6}
                          onDone={() => setExpandedDisputeId(null)}
                          onClose={() => setExpandedDisputeId(null)}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );


  return (
    <div className="min-h-screen bg-[#f5f3ee] text-[#111111] flex flex-col font-sans">
      {/* ── TOP HEADER (GLOBAL) ─────────────────────────────────────────── */}
      <header className="bg-[var(--tb-bg)] border-b border-[var(--tb-border)] px-6 py-3.5 sticky top-0 z-30 flex flex-wrap items-center justify-between gap-4 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center text-white font-bold text-sm">
            W
          </div>
          <div>
            <h1 className="text-base font-bold text-[#111111] leading-none">PCG Analytics</h1>
          </div>
        </div>

        {/* Global Date Selector, Workspace Switcher, User Profile */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Global Date Selector */}
          {/* Calls and TL Calls have the period filter in the page itself, Team / Member Analytics their own period controls;
              Scorecard, RM Performance, Security and Parameters do not use a date range. Only Disputes still relies on this one. */}
          {(activeTab === 'disputes' || (activeTab === 'disputes_hub' && disputesChannel === 'calls')) && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#71717A] font-semibold">Date Range:</span>
              <select
                value={dateRange}
                onChange={(e) => {
                  setDateRange(e.target.value as any);
                  setPage(1);
                }}
                className="text-xs font-semibold border border-[#E4E4E7] rounded-lg px-3 py-1.5 bg-white text-[#111111] outline-none shadow-sm cursor-pointer"
              >
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="custom">Custom Range</option>
              </select>

              {dateRange === 'custom' && (
                <div className="flex items-center gap-1.5 bg-white border border-[#E4E4E7] px-2 py-1 rounded-lg shadow-sm">
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => {
                      setCustomStartDate(e.target.value);
                      setPage(1);
                    }}
                    className="text-xs tabular-nums font-medium bg-zinc-50 border border-[#E4E4E7] rounded px-2 py-1 text-[#111111] outline-none cursor-pointer"
                  />
                  <span className="text-xs text-[#71717A] font-medium">to</span>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => {
                      setCustomEndDate(e.target.value);
                      setPage(1);
                    }}
                    className="text-xs tabular-nums font-medium bg-zinc-50 border border-[#E4E4E7] rounded px-2 py-1 text-[#111111] outline-none cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 ml-2">
            {hasUnifiedPcgHome && (
              <button
                type="button"
                onClick={() => handleTabChange('home')}
                aria-label="Home"
                title="Home"
                className="w-8 h-8 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center text-gray-700 cursor-pointer transition"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                  <polyline points="9 22 9 12 15 12 15 22" />
                </svg>
              </button>
            )}
            <AccountMenu
              name={loggedInUserName}
              email={session?.user?.email ?? ''}
              role={userRole}
              roleLabel={userRole === 'agent' ? 'RM' : userRole === 'tl' ? 'Team Lead' : 'Admin'}
              showSecurity={hasUnifiedPcgHome}
              settingsHref={isPcgAdmin ? '/settings?section=pcg-users' : undefined}
            />
          </div>
        </div>
      </header>

      {hasUnifiedPcgHome && activeTab === 'home' ? (
        <PcgRmHomeView
          rmName={loggedInUserName || (isPcgAdmin ? 'Admin' : isSwethaTl ? 'Swetha' : 'Diya Sharma')}
          rmEmail={loggedInUserEmail}
          sidebarTitle={isPcgAdmin ? 'PCG ADMIN TOOLS' : isSwethaTl ? 'PCG TL TOOLS' : 'PCG RM TOOLS'}
          onOpenAnalytics={() => {
            if (isPcgAdmin) {
              setAdminPerfSubTab('team_analytics');
              handleTabChange('admin_team_perf');
            } else if (isSwethaTl) {
              setTlPerfSubTab('member_analytics');
              handleTabChange('team_perf');
            } else {
              setPerfSubTab('analytics');
              handleTabChange('my_performance');
            }
          }}
          onOpenQuality={() => {
            setQualityChannel(isSwethaTl || isPcgAdmin ? 'calls' : 'chats');
            handleTabChange('quality');
          }}
        />
      ) : (
      /* ── BODY: SIDEBAR + MAIN CONTENT (EXACT CX TL REPLICATION) ───────── */
      <div className="flex flex-1 min-h-[calc(var(--vh100)_-_65px)] bg-[#f5f3ee]">
        {/* Left Sidebar Panel (Replicated from CX TL with Call Quality & RM Scorecard) */}
        <aside
          className="w-[240px] shrink-0 bg-[var(--sb-bg)] border-r border-[var(--sb-border)] py-4 select-none"
        >
          {/* Workspace switcher at the top of the sidebar (same spot as the CX sidebar) */}
          {(isSuperAdmin || platformDomain === 'both') && (
            <div className="pl-4 pr-3 pb-1">
              <WorkspaceSwitcher />
            </div>
          )}

          {/* Section Title */}
          <div
            className="quality-shell-sidebar-title"
          >
            {activePersona === 'admin' ? 'Admin' : activePersona === 'tl' ? 'Team Lead' : 'Agent'}
          </div>

          {hasUnifiedPcgHome ? (
            activeTab === 'admin_team_perf' || (isPcgAdmin && activeTab === 'scorecard') ? (
              <>
                <button
                  type="button"
                  onClick={() => handleTabChange('admin_team_perf')}
                  className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'admin_team_perf' ? ' active' : ''}`}
                >
                  <span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="20" x2="18" y2="10" />
                      <line x1="12" y1="20" x2="12" y2="4" />
                      <line x1="6" y1="20" x2="6" y2="14" />
                    </svg>
                  </span>
                  <span className="quality-shell-sidebar-label">Team Performance</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleTabChange('scorecard')}
                  className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'scorecard' ? ' active' : ''}`}
                >
                  <span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                    </svg>
                  </span>
                  <span className="quality-shell-sidebar-label">Scorecard</span>
                </button>
              </>
            ) : activeTab === 'my_performance' || activeTab === 'team_perf' ? (
              <>
                <button
                  type="button"
                  onClick={() => handleTabChange(isSwethaTl ? 'team_perf' : 'my_performance')}
                  className="quality-shell-sidebar-link quality-shell-sidebar-btn active"
                  style={{ height: 'auto', minHeight: 38, paddingTop: 8, paddingBottom: 8, paddingRight: 12, textAlign: 'left', lineHeight: 1.25, whiteSpace: 'normal' }}
                >
                  <span style={{ flexShrink: 0 }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="20" x2="18" y2="10" />
                      <line x1="12" y1="20" x2="12" y2="4" />
                      <line x1="6" y1="20" x2="6" y2="14" />
                    </svg>
                  </span>
                  <span className="quality-shell-sidebar-label" style={{ whiteSpace: 'normal' }}>
                    {isSwethaTl ? 'Team Performance & Scorecard' : 'My Performance'}
                  </span>
                </button>
              </>
            ) : (
              <>
                {/* 1. Quality */}
                <button
                  type="button"
                  onClick={() => handleTabChange('quality')}
                  className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'quality' ? ' active' : ''}`}
                >
                  <span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </span>
                  <span className="quality-shell-sidebar-label">Quality</span>
                </button>

                {/* 2. Disputes */}
                <button
                  type="button"
                  onClick={() => {
                    setDisputeTab('raised');
                    handleTabChange('disputes_hub');
                  }}
                  className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'disputes_hub' ? ' active' : ''}`}
                >
                  <span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                      <line x1="4" y1="22" x2="4" y2="15" />
                    </svg>
                  </span>
                  <span className="quality-shell-sidebar-label">Disputes</span>
                </button>

                {/* 3. Quality Parameters (TL & Admin) */}
                {(isSwethaTl || isPcgAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleTabChange('parameter_definitions')}
                    className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'parameter_definitions' ? ' active' : ''}`}
                  >
                    <span>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
                        <path d="M8 7h8" />
                        <path d="M8 11h8" />
                        <path d="M8 15h5" />
                      </svg>
                    </span>
                    <span className="quality-shell-sidebar-label">Quality Parameters</span>
                  </button>
                )}
              </>
            )
          ) : (
          <>
          {/* 2. Member Analytics / My Analytics Navigation Link */}
          <button
            type="button"
            onClick={() => handleTabChange('member_analytics')}
            className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'member_analytics' ? ' active' : ''}`}
          >
            <span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            </span>
            <span className="quality-shell-sidebar-label">{activePersona === 'agent' ? 'My Analytics' : 'Member Analytics'}</span>
          </button>

          {/* 3. Call Quality Navigation Link */}
          <button
            type="button"
            onClick={() => handleTabChange('calls')}
            className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'calls' || activeTab === 'disputes' ? ' active' : ''}`}
          >
            <span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3-8.63 2 2 0 0 1 2-2.18h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
            </span>
            <span className="quality-shell-sidebar-label">Call Quality</span>
          </button>

          {/* 3c. Chat Quality Navigation Link */}
          <button
            type="button"
            onClick={() => handleTabChange('chat_quality')}
            className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'chat_quality' ? ' active' : ''}`}
          >
            <span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
              </svg>
            </span>
            <span className="quality-shell-sidebar-label">Chat Quality</span>
          </button>

          {/* 3d. Email Quality Navigation Link */}
          <button
            type="button"
            onClick={() => handleTabChange('email_quality')}
            className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'email_quality' ? ' active' : ''}`}
          >
            <span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                <polyline points="22,6 12,13 2,6" />
              </svg>
            </span>
            <span className="quality-shell-sidebar-label">Email Quality</span>
          </button>

          {/* 4. RM Scorecard Navigation Link */}
          <button
            type="button"
            onClick={() => handleTabChange('scorecard')}
            className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'scorecard' ? ' active' : ''}`}
          >
            <span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
            </span>
            <span className="quality-shell-sidebar-label">{activePersona === 'agent' ? 'My Scorecard' : 'RM Scorecard'}</span>
          </button>

          {/* 6. Quality Parameter Definitions Navigation Link (For TL) */}
          {activePersona === 'tl' && (
            <button
              type="button"
              onClick={() => handleTabChange('parameter_definitions')}
              className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'parameter_definitions' ? ' active' : ''}`}
            >
              <span>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
                  <path d="M8 7h8" />
                  <path d="M8 11h8" />
                  <path d="M8 15h5" />
                </svg>
              </span>
              <span className="quality-shell-sidebar-label">Quality Parameters</span>
            </button>
          )}

          {/* Bottom section: Security */}
          {!hasUnifiedPcgHome && (
          <div className="mt-4 pt-3 border-t border-[var(--sb-border)]">
            <button
              type="button"
              onClick={() => handleTabChange('security')}
              className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeTab === 'security' ? ' active' : ''}`}
            >
              <span>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </span>
              <span className="quality-shell-sidebar-label">Security</span>
            </button>
          </div>
          )}
          </>
          )}
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 p-6 md:p-8 overflow-y-auto min-w-0 max-w-7xl">
          {loadingCallById && (
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 text-blue-800 rounded-lg text-sm flex items-center gap-2 animate-pulse">
              <span className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin inline-block"></span>
              <span>Loading requested call evaluation...</span>
            </div>
          )}
          {callNotFoundNotice && (
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-sm flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span>⚠️</span>
                <span>{callNotFoundNotice}</span>
              </div>
              <button
                onClick={() => setCallNotFoundNotice(null)}
                className="text-amber-700 hover:text-amber-950 font-bold text-xs px-2 py-1 rounded hover:bg-amber-100"
              >
                ✕ Dismiss
              </button>
            </div>
          )}
          {activeTab === 'admin_team_perf' && isPcgAdmin ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-4">
                <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                  {([
                    ['team_analytics', 'Team Analytics'],
                    ['member_analytics', 'Member Analytics'],
                    ['rm_performance', 'RM Performance'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAdminPerfSubTab(key)}
                      className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        adminPerfSubTab === key
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {adminPerfSubTab === 'team_analytics' ? (
                <PcgTeamAnalyticsDashboard
                  activePersona={activePersona}
                  selectedTl={activeTlName}
                  onSelectTl={(tl) => setSelectedTl(tl as any)}
                  onSelectRm={(rm) => setSelectedRm(rm)}
                  onSwitchToMemberAnalytics={() => setAdminPerfSubTab('member_analytics')}
                  teamLeads={teamLeads}
                  rmScorecards={rmScorecards}
                  departmentStats={departmentStats}
                  dateRange={dateRange === 'all' ? '30d' : dateRange}
                  customStart={customStartDate}
                  customEnd={customEndDate}
                  onDateRangeChange={(range, from, to) => {
                    setDateRange(range);
                    if (from && to) {
                      setCustomStartDate(from);
                      setCustomEndDate(to);
                    }
                  }}
                />
              ) : adminPerfSubTab === 'member_analytics' ? (
                <div className="pt-2">
                  <PcgMemberAnalyticsDashboard
                    selectedRm={selectedRm}
                    onSelectRm={(rm) => setSelectedRm(rm)}
                    availableRms={allKnownRms}
                    allTlNames={teamLeads.map((t) => t.tlName)}
                    calls={calls}
                    activePersona={activePersona}
                    rmScorecards={rmScorecards}
                    teamLeads={teamLeads}
                    tlName={activeTlName}
                    dateRange={dateRange === 'all' ? '30d' : dateRange}
                    onDateRangeChange={(range, from, to) => {
                      setDateRange(range);
                      if (from && to) {
                        setCustomStartDate(from);
                        setCustomEndDate(to);
                      }
                    }}
                  />
                </div>
              ) : (
                <PcgRmPerformanceDashboard
                  activePersona={activePersona}
                  onSelectRm={(rm) => {
                    setSelectedRm(rm);
                    setAdminPerfSubTab('member_analytics');
                  }}
                  onOpenScorecard={(rm, ch) => {
                    setSelectedRm(rm);
                    if (ch) setScorecardDefaultChannel(ch);
                    handleTabChange('scorecard');
                  }}
                  rmScorecards={rmScorecards}
                  teamLeads={teamLeads}
                />
              )}
            </div>
          ) : activeTab === 'team_perf' && isSwethaTl ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-4">
                <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                  {([
                    ['member_analytics', 'Member Analytics'],
                    ['scorecard', 'Scorecards'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTlPerfSubTab(key)}
                      className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        tlPerfSubTab === key
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {tlPerfSubTab === 'member_analytics' ? (
                <div className="pt-2">
                  <PcgMemberAnalyticsDashboard
                    selectedRm={selectedRm}
                    onSelectRm={(rm) => setSelectedRm(rm)}
                    availableRms={activeTlName ? [activeTlName, ...teamRms] : teamRms}
                    allTlNames={teamLeads.map((t) => t.tlName)}
                    calls={calls}
                    activePersona={activePersona}
                    rmScorecards={rmScorecards}
                    teamLeads={teamLeads}
                    tlName={activeTlName}
                    dateRange={dateRange === 'all' ? '30d' : dateRange}
                    onDateRangeChange={(range, from, to) => {
                      setDateRange(range);
                      if (from && to) {
                        setCustomStartDate(from);
                        setCustomEndDate(to);
                      }
                    }}
                  />
                </div>
              ) : (
                <PcgScorecardView
                  activePersona={activePersona}
                  selectedRm={selectedRm}
                  onSelectRm={(rm) => setSelectedRm(rm)}
                  selectedTl={activeTlName}
                  onSelectTl={(tl) => setSelectedTl(tl)}
                  onOpenCallView={(cid) => handleOpenCallById(cid)}
                  onOpenChatView={() => {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  }}
                  onSwitchToCallsTab={() => {
                    setQualityChannel('calls');
                    handleTabChange('quality');
                  }}
                  onSwitchToChatQuality={() => {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  }}
                  allowedRms={teamRms}
                  defaultChannel={scorecardDefaultChannel}
                />
              )}
            </div>
          ) : activeTab === 'my_performance' && isDiyaRm ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                  {([
                    ['scorecard', 'Scorecard'],
                    ['analytics', 'Analytics'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPerfSubTab(key)}
                      className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        perfSubTab === key
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {perfSubTab === 'scorecard' ? (
                <PcgScorecardView
                  activePersona={activePersona}
                  selectedRm={selectedRm}
                  onSelectRm={(rm) => setSelectedRm(rm)}
                  selectedTl={activeTlName}
                  onSelectTl={(tl) => setSelectedTl(tl)}
                  onOpenCallView={(cid) => handleOpenCallById(cid)}
                  onOpenChatView={() => {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  }}
                  onSwitchToCallsTab={() => {
                    setQualityChannel('calls');
                    handleTabChange('quality');
                  }}
                  onSwitchToChatQuality={() => {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  }}
                  defaultChannel={scorecardDefaultChannel}
                />
              ) : (
                <PcgMemberAnalyticsDashboard
                  selectedRm={selectedRm}
                  onSelectRm={(rm) => setSelectedRm(rm)}
                  availableRms={[selectedRm]}
                  allTlNames={teamLeads.map((t) => t.tlName)}
                  calls={calls}
                  activePersona={activePersona}
                  rmScorecards={rmScorecards}
                  teamLeads={teamLeads}
                  tlName={activeTlName}
                  dateRange={dateRange === 'all' ? '30d' : dateRange}
                  onDateRangeChange={(range, from, to) => {
                    setDateRange(range);
                    if (from && to) {
                      setCustomStartDate(from);
                      setCustomEndDate(to);
                    }
                  }}
                />
              )}
            </div>
          ) : activeTab === 'quality' && hasUnifiedPcgHome && qualityChannel !== 'calls' ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                  {(isSwethaTl || isPcgAdmin
                    ? ([['calls', 'Calls'], ['chats', 'Chats'], ['emails', 'Emails']] as const)
                    : ([['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] as const)
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setQualityChannel(key)}
                      className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        qualityChannel === key
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <KeepAliveTab active={qualityChannel === 'chats'}>
                <PcgChatQualityView
                  key="quality-chats"
                  activePersona={activePersona}
                  selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                  selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                  loggedInUserName={loggedInUserName}
                  teamRms={teamRms}
                  qualityOnly={true}
                />
              </KeepAliveTab>
              <KeepAliveTab active={qualityChannel === 'emails'}>
                <PcgEmailQualityView
                  key="quality-emails"
                  activePersona={activePersona}
                  selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                  selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                  loggedInUserName={loggedInUserName}
                  teamRms={teamRms}
                  qualityOnly={true}
                />
              </KeepAliveTab>
            </div>
          ) : activeTab === 'disputes_hub' && hasUnifiedPcgHome && disputesChannel !== 'calls' ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                  {([
                    ['chats', 'Chats'],
                    ['calls', 'Calls'],
                    ['emails', 'Emails'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDisputesChannel(key)}
                      className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        disputesChannel === key
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <KeepAliveTab active={disputesChannel === 'chats'}>
                <PcgChatQualityView
                  key="disputes-chats"
                  activePersona={activePersona}
                  selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                  selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                  loggedInUserName={loggedInUserName}
                  teamRms={teamRms}
                  disputesOnly={true}
                />
              </KeepAliveTab>
              <KeepAliveTab active={disputesChannel === 'emails'}>
                <PcgEmailQualityView
                  key="disputes-emails"
                  activePersona={activePersona}
                  selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                  selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                  loggedInUserName={loggedInUserName}
                  teamRms={teamRms}
                  disputesOnly={true}
                />
              </KeepAliveTab>
            </div>
          ) : activeTab === 'security' ? (
            <div>
              <SecuritySection />
            </div>
          ) : activeTab === 'parameter_definitions' ? (
            <div>
              <PcgQualityParametersView />
            </div>
          ) : activeTab === 'chat_quality' ? (
            <div>
              <PcgChatQualityView
                activePersona={activePersona}
                selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                loggedInUserName={loggedInUserName}
                teamRms={teamRms}
              />
            </div>
          ) : activeTab === 'email_quality' ? (
            <div>
              <PcgEmailQualityView
                activePersona={activePersona}
                selectedRm={activePersona === 'agent' ? selectedRm : undefined}
                selectedTl={activePersona === 'tl' ? activeTlName : undefined}
                loggedInUserName={loggedInUserName}
                teamRms={teamRms}
              />
            </div>
          ) : activeTab === 'scorecard' ? (
            <div>
              <PcgScorecardView
                activePersona={activePersona}
                selectedRm={selectedRm}
                onSelectRm={(rm) => setSelectedRm(rm)}
                selectedTl={activeTlName}
                onSelectTl={(tl) => setSelectedTl(tl)}
                onOpenCallView={(cid) => handleOpenCallById(cid)}
                onOpenChatView={() => {
                  if (hasUnifiedPcgHome) {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  } else {
                    handleTabChange('chat_quality');
                  }
                }}
                onSwitchToCallsTab={() => {
                  if (hasUnifiedPcgHome) {
                    setQualityChannel('calls');
                    handleTabChange('quality');
                  } else {
                    handleTabChange('calls');
                  }
                }}
                onSwitchToChatQuality={() => {
                  if (hasUnifiedPcgHome) {
                    setQualityChannel('chats');
                    handleTabChange('quality');
                  } else {
                    handleTabChange('chat_quality');
                  }
                }}
                allowedRms={activePersona === 'tl' ? teamRms : undefined}
                defaultChannel={scorecardDefaultChannel}
              />
            </div>
          ) : activeTab === 'team_analytics' ? (
            <div>
              <PcgTeamAnalyticsDashboard
                activePersona={activePersona}
                selectedTl={activeTlName}
                onSelectTl={(tl) => setSelectedTl(tl as any)}
                onSelectRm={(rm) => setSelectedRm(rm)}
                onSwitchToMemberAnalytics={() => handleTabChange('member_analytics')}
                teamLeads={teamLeads}
                rmScorecards={rmScorecards}
                departmentStats={departmentStats}
                dateRange={dateRange === 'all' ? '30d' : dateRange}
                customStart={customStartDate}
                customEnd={customEndDate}
                onDateRangeChange={(range, from, to) => {
                  setDateRange(range);
                  if (from && to) {
                    setCustomStartDate(from);
                    setCustomEndDate(to);
                  }
                }}
              />
            </div>
          ) : activeTab === 'rm_performance' ? (
            <div>
              <PcgRmPerformanceDashboard
                activePersona={activePersona}
                onSelectRm={(rm) => {
                  setSelectedRm(rm);
                  handleTabChange('member_analytics');
                }}
                onOpenScorecard={(rm, ch) => {
                  setSelectedRm(rm);
                  if (ch) setScorecardDefaultChannel(ch);
                  handleTabChange('scorecard');
                }}
                rmScorecards={rmScorecards}
                teamLeads={teamLeads}
              />
            </div>
          ) : activeTab === 'member_analytics' ? (
            <div>
              <PcgMemberAnalyticsDashboard
                selectedRm={selectedRm}
                onSelectRm={(rm) => setSelectedRm(rm)}
                availableRms={activePersona === 'admin' ? allKnownRms : activePersona === 'tl' ? (activeTlName ? [activeTlName, ...teamRms] : teamRms) : [selectedRm]}
                allTlNames={teamLeads.map((t) => t.tlName)}
                calls={calls}
                activePersona={activePersona}
                rmScorecards={rmScorecards}
                teamLeads={teamLeads}
                tlName={activeTlName}
                dateRange={dateRange === 'all' ? '30d' : dateRange}
                onDateRangeChange={(range, from, to) => {
                  setDateRange(range);
                  if (from && to) {
                    setCustomStartDate(from);
                    setCustomEndDate(to);
                  }
                }}
              />
            </div>
          ) : activeTab === 'tl_calls' ? (
            <div>
              <PcgTlCallsView
                onOpenCallDrawer={(cid) => handleOpenCallById(cid)}
                globalDateRange={dateRange}
                globalCustomStartDate={customStartDate}
                globalCustomEndDate={customEndDate}
                onPeriodChange={handlePeriodChange}
              />
            </div>

          ) : (
            <div className="space-y-6">
              {hasUnifiedPcgHome && activeTab === 'quality' && (
                <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                  <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                    {(isSwethaTl || isPcgAdmin
                      ? ([['calls', 'Calls'], ['chats', 'Chats'], ['emails', 'Emails']] as const)
                      : ([['chats', 'Chats'], ['calls', 'Calls'], ['emails', 'Emails']] as const)
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setQualityChannel(key)}
                        className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          qualityChannel === key
                            ? 'bg-zinc-900 text-white shadow-xs'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {hasUnifiedPcgHome && activeTab === 'disputes_hub' && (
                <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                  <div className="inline-flex items-center p-1 bg-white border border-[#E4E4E7] rounded-xl shadow-2xs">
                    {([
                      ['chats', 'Chats'],
                      ['calls', 'Calls'],
                      ['emails', 'Emails'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDisputesChannel(key)}
                        className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          disputesChannel === key
                            ? 'bg-zinc-900 text-white shadow-xs'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {/* Call Quality View Header / Switcher: Evaluated Calls / Disputes Raised / Disputes Reviewed */}
              {(!hasUnifiedPcgHome || activeTab === 'disputes_hub') && (
              <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#E4E4E7]">
                <div className="flex items-center gap-2">
                  {/* 1. Evaluated Calls */}
                  {!hasUnifiedPcgHome && (
                  <button
                    onClick={() => {
                      handleTabChange('calls');
                      setExpandedDisputeId(null);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
                      activeTab === 'calls'
                        ? 'bg-zinc-900 text-white font-bold shadow-sm'
                        : 'bg-white text-zinc-700 hover:bg-zinc-100 border border-[#E4E4E7]'
                    }`}
                  >
                    <span>Evaluated Calls</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        activeTab === 'calls'
                          ? 'bg-zinc-700 text-white'
                          : 'bg-zinc-100 text-zinc-700'
                      }`}
                    >
                      {totalCallsCount || summary?.evaluatedCalls || calls.length}
                    </span>
                  </button>
                  )}

                  {/* 2. Disputes Raised */}
                  <button
                    onClick={() => {
                      if (hasUnifiedPcgHome) {
                        setDisputeTab('raised');
                      } else {
                        handleTabChange('disputes', 'raised');
                      }
                      setExpandedDisputeId(null);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
                      (activeTab === 'disputes' || activeTab === 'disputes_hub') && disputeTab === 'raised'
                        ? 'bg-zinc-900 text-white font-bold shadow-sm'
                        : 'bg-white text-zinc-700 hover:bg-zinc-100 border border-[#E4E4E7]'
                    }`}
                  >
                    <span>Disputes Raised</span>
                    {disputeRaisedCalls.length > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white animate-pulse">
                        {disputeRaisedCalls.length}
                      </span>
                    ) : (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          (activeTab === 'disputes' || activeTab === 'disputes_hub') && disputeTab === 'raised'
                            ? 'bg-zinc-700 text-white'
                            : 'bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        0
                      </span>
                    )}
                  </button>

                  {/* 3. Disputes Reviewed */}
                  <button
                    onClick={() => {
                      if (hasUnifiedPcgHome) {
                        setDisputeTab('reviewed');
                      } else {
                        handleTabChange('disputes', 'reviewed');
                      }
                      setExpandedDisputeId(null);
                    }}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
                      (activeTab === 'disputes' || activeTab === 'disputes_hub') && disputeTab === 'reviewed'
                        ? 'bg-zinc-900 text-white font-bold shadow-sm'
                        : 'bg-white text-zinc-700 hover:bg-zinc-100 border border-[#E4E4E7]'
                    }`}
                  >
                    <span>Disputes Reviewed</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        (activeTab === 'disputes' || activeTab === 'disputes_hub') && disputeTab === 'reviewed'
                          ? 'bg-zinc-700 text-white'
                          : 'bg-zinc-100 text-zinc-700'
                      }`}
                    >
                      {disputeReviewedCalls.length}
                    </span>
                  </button>
                </div>
              </div>
              )}

              {(activeTab === 'disputes' || activeTab === 'disputes_hub') ? (
                <div className="space-y-6">
                  {/* Persona Header for Disputes - Only for Admin */}
                  {activePersona === 'admin' && (
                    <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-xl border border-[#E4E4E7]">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider bg-zinc-100 text-zinc-700">
                            Executive Console
                          </span>
                          <h2 className="text-lg font-bold text-[#111111]">
                            Organization Disputes Console
                          </h2>
                        </div>
                        <p className="text-xs text-[#71717A] mt-1">
                          Review agent disputes challenging AI scores, audit audio evidence and transcript turns, and submit binding override decisions.
                        </p>
                      </div>
                    </div>
                  )}
                  {renderDisputesTable()}
                </div>
              ) : (
                <div className="space-y-6">
                  {/* ── 2. TOP METRIC CARDS ────────────────────────────────────────────── */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <span className="text-[11px] font-bold text-[#71717A] uppercase tracking-wider">
                        {activePersona === 'agent'
                          ? 'My Call Quality Overview'
                          : activePersona === 'tl'
                            ? `Team ${activeTlName || 'Lead'} Performance Overview`
                            : activeCohortToggle === 'rm'
                              ? (selectedRmName !== 'all' ? `${selectedRmName} Performance Overview` : 'RM Performance Overview')
                              : activeCohortToggle === 'tl'
                                ? (selectedTlName !== 'all' ? `${selectedTlName} Performance Overview` : 'Team Leads Performance Overview')
                                : activeCohortToggle === 'team'
                                  ? (selectedTeamName !== 'all' ? `Team ${selectedTeamName} Performance Overview` : 'All Teams Performance Overview')
                                  : 'Organization Performance Overview'}
                      </span>
                      <PcgPeriodFilter range={dateRange} start={customStartDate} end={customEndDate} onChange={handlePeriodChange} />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Card 1: Quality Score / IQS */}
                      <div className="bg-white p-4 rounded-xl border border-[#E4E4E7]">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold text-[#71717A] uppercase tracking-wider">
                            {activePersona === 'agent'
                              ? 'My Quality Score'
                              : activePersona === 'tl'
                                ? 'Team Avg IQS'
                                : activeCohortToggle === 'rm'
                                  ? 'Agent Avg IQS'
                                  : activeCohortToggle === 'tl'
                                    ? 'TL Avg IQS'
                                    : activeCohortToggle === 'team'
                                      ? 'Team Avg IQS'
                                      : 'Org Avg IQS'}
                          </p>
                          <span className="text-[10px] font-semibold text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded">
                            {activeDateInfo.short}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-2xl font-bold tabular-nums text-[#111111]">
                            {activePersona === 'agent'
                              ? (rmQualityScore ? `${rmQualityScore}%` : '—')
                              : (summary?.avgIqs != null ? `${summary.avgIqs}%` : '—')}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#71717A] mt-1">
                          {activePersona === 'admin'
                            ? `100% AI Automated audits · ${activeDateInfo.datesOnly}`
                            : activeDateInfo.datesOnly}
                        </p>
                      </div>

                      {/* Card 2: RM Pickup Rate */}
                      <div className="bg-white p-4 rounded-xl border border-[#E4E4E7]">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold text-[#71717A] uppercase tracking-wider">
                            RM Pickup Rate
                          </p>
                          <span className="text-[10px] font-semibold text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded">
                            {activeDateInfo.short}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-2xl font-bold tabular-nums text-[#111111]">
                            {activePersona === 'agent'
                              ? rmCalculatedPickupRate
                              : (summary?.rmPickupRate ?? 100)}%
                          </span>
                          <span className="text-xs text-[#71717A]">pickup</span>
                        </div>
                        <p className="text-[11px] text-[#71717A] mt-1">
                          {activePersona === 'agent'
                            ? `${rmClientAnsweredCalls} valid client calls answered by RM · ${rmClientUnansweredByRm} valid client calls unanswered by RM`
                            : `${summary?.clientAnsweredCalls ?? 0} valid client calls answered by RM · ${summary?.clientUnansweredByRm ?? 0} valid client calls unanswered by RM`}
                        </p>
                      </div>

                      {/* Card 3: Off-Hours & Weekend Responsiveness */}
                      <div className="bg-white p-4 rounded-xl border border-[#E4E4E7]">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold text-[#71717A] uppercase tracking-wider">
                            Off-Hours & Weekends
                          </p>
                          <span className="text-[10px] font-semibold text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded" title="Mon–Fri before 10am / after 7pm & all day Sat/Sun">
                            Off-Hours
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          {(activePersona === 'agent' ? rmOffHoursClientTotal : (summary?.offHoursClientTotal ?? 0)) > 0 ? (
                            <>
                              <span className="text-2xl font-bold tabular-nums text-[#111111]">
                                {activePersona === 'agent'
                                  ? rmOffHoursPickupRate
                                  : (summary?.offHoursPickupRate ?? 0)}%
                              </span>
                              <span className="text-xs text-[#71717A]">answered</span>
                            </>
                          ) : (
                            <>
                              <span className="text-2xl font-bold tabular-nums text-[#71717A]">
                                —
                              </span>
                              <span className="text-xs text-[#71717A]">no calls</span>
                            </>
                          )}
                        </div>
                        <p className="text-[11px] text-[#71717A] mt-1">
                          {(activePersona === 'agent' ? rmOffHoursClientTotal : (summary?.offHoursClientTotal ?? 0)) > 0
                            ? (activePersona === 'agent'
                              ? `${rmOffHoursClientAnswered} of ${rmOffHoursClientTotal} valid client calls answered`
                              : `${summary?.offHoursClientAnswered ?? 0} of ${summary?.offHoursClientTotal ?? 0} valid client calls answered`)
                            : 'No off-hours or weekend calls received'}
                        </p>
                      </div>
                    </div>
                  </div>






                  {/* 5C. ADMIN VIEW: ON-DEMAND OVERALL TEAM ANALYTICS, RM PERFORMANCE & AI COACHING */}
                  {activePersona === 'admin' && (
                    <div className="space-y-5">
                      {/* 1. Overall Team Leadership Comparison Banner (Only opened when selected from Category Tab) */}
                      {selectedCategory === 'tl_analytics' && (
                        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden p-5 space-y-4 animate-in fade-in duration-200">
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                            <div>
                              <div className="flex items-center gap-2">

                                <h3 className="text-sm font-bold text-gray-900">Overall Team Leadership Analytics</h3>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-300">
                                  Active Category View
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">
                                Comparative voice call quality, pickup rates, and volume across Team Leaders
                              </p>
                            </div>

                            {/* Dropdown to Choose TL */}
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-gray-500">Select Team Lead:</span>
                              <select
                                value={adminBannerTlSelect}
                                onChange={(e) => setAdminBannerTlSelect(e.target.value)}
                                className="text-xs font-bold bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-gray-800 outline-none focus:border-zinc-900 shadow-sm"
                              >
                                <option value="all">All Team Leads</option>
                                {teamLeads.map((tl) => (
                                  <option key={tl.tlName} value={tl.tlName}>
                                    Team {tl.tlName} ({tl.rms.length} Relationship Managers)
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          {/* Team Lead Comparison Cards Filtered by Dropdown */}
                          <div className={`grid gap-4 ${adminBannerTlSelect === 'all' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 max-w-xl'}`}>
                            {teamLeads.length === 0 ? (
                              <div className="col-span-full py-6 text-center text-xs text-gray-500 bg-white rounded-xl border border-dashed border-zinc-200">
                                No team analytics data recorded for this period.
                              </div>
                            ) : (
                              teamLeads
                                .filter((tl) => adminBannerTlSelect === 'all' || tl.tlName.toLowerCase() === adminBannerTlSelect.toLowerCase())
                                .map((tl) => (
                                  <div key={tl.tlName} className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 space-y-3">
                                    <div className="flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <span className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center font-bold text-xs">
                                          {tl.tlName[0]}
                                        </span>
                                        <div>
                                          <h4 className="text-sm font-bold text-zinc-900">Team {tl.tlName}</h4>
                                          <p className="text-[11px] text-zinc-500">{tl.teamSize} Relationship Managers</p>
                                        </div>
                                      </div>
                                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-900 border border-zinc-200">
                                        Team IQS: {tl.avgScore ? `${tl.avgScore}%` : '—'}
                                      </span>
                                    </div>

                                    <div className="grid grid-cols-4 gap-2 text-center pt-1 border-t border-zinc-200">
                                      <div className="bg-white p-2 rounded-lg border border-zinc-100">
                                        <span className="text-[10px] uppercase font-bold text-zinc-400 block">Total Calls</span>
                                        <span className="text-sm font-bold tabular-nums text-zinc-900">{tl.totalCalls}</span>
                                      </div>
                                      <div className="bg-white p-2 rounded-lg border border-zinc-100">
                                        <span className="text-[10px] uppercase font-bold text-zinc-400 block">RM Pickup</span>
                                        <span className="text-sm font-bold tabular-nums text-zinc-900">{tl.rmPickupRate ?? tl.clientPickupRate ?? tl.connectRate}%</span>
                                      </div>
                                      <div className="bg-white p-2 rounded-lg border border-zinc-100">
                                        <span className="text-[10px] uppercase font-bold text-zinc-400 block">Off-Hours</span>
                                        <span className="text-sm font-bold tabular-nums text-zinc-900">{tl.offHoursPickupRate != null ? `${tl.offHoursPickupRate}%` : '—'}</span>
                                      </div>
                                      <div className="bg-white p-2 rounded-lg border border-zinc-100">
                                        <span className="text-[10px] uppercase font-bold text-zinc-400 block">&lt;85% Attn</span>
                                        <span className="text-sm font-bold tabular-nums text-zinc-900">
                                          {tl.callsUnder85}
                                        </span>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                                      <span className="text-[10px] text-zinc-400 font-semibold uppercase">Team RMs:</span>
                                      {tl.rms.map((rm) => (
                                        <button
                                          key={rm}
                                          onClick={() => { setSelectedRm(rm); setActivePersona('agent'); }}
                                          className="px-2 py-0.5 rounded text-[11px] font-semibold bg-white border border-zinc-200 text-zinc-700 hover:border-zinc-400 hover:text-zinc-900 transition-colors"
                                        >
                                          {rm}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                ))
                            )}
                          </div>
                        </div>
                      )}

                      {/* 2. Team-Wide RM Performance Grid Banner (Only opened when selected from Category Tab) */}
                      {selectedCategory === 'rm_performance' && (
                        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden space-y-4 p-5 animate-in fade-in duration-200">
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                            <div>
                              <div className="flex items-center gap-2">

                                <h3 className="text-sm font-bold text-gray-900">Team-Wide RM Performance Grid</h3>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-300">
                                  Active Category View
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 mt-0.5">
                                Complete scorecards across all {rmScorecards.length} Relationship Managers
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              {/* Dropdown to select RMs */}
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-gray-500">Filter RM:</span>
                                <select
                                  value={adminGridRmFilter}
                                  onChange={(e) => setAdminGridRmFilter(e.target.value)}
                                  className="text-xs font-bold bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-gray-800 outline-none focus:border-zinc-900 shadow-sm"
                                >
                                  <option value="all">All {rmScorecards.length} Active RMs</option>
                                  {rmScorecards.map((rm) => (
                                    <option key={rm.rmName} value={rm.rmName}>{rm.rmName}</option>
                                  ))}
                                </select>
                              </div>

                              {/* Open RM Scorecards Button (Moved from TL analytics) */}
                              <button
                                onClick={() => setActiveTab('scorecard')}
                                className="text-xs font-bold text-zinc-900 hover:text-black bg-zinc-100 hover:bg-zinc-200 px-3.5 py-1.5 rounded-lg border border-zinc-300 transition-all flex items-center gap-1.5 shadow-sm"
                              >
                                <span>Open RM Scorecards</span>
                                <span>→</span>
                              </button>
                            </div>
                          </div>

                          {/* Filtered Grid of RMs */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                            {rmScorecards.length === 0 ? (
                              <div className="col-span-full py-8 text-center text-xs text-gray-500 bg-white rounded-xl border border-dashed border-zinc-200">
                                No RM call scorecards recorded for this period.
                              </div>
                            ) : (
                              rmScorecards
                                .filter((rm) => adminGridRmFilter === 'all' || rm.rmName.toLowerCase() === adminGridRmFilter.toLowerCase())
                                .map((rm) => {
                                  const assignedTlObj = teamLeads.find((tl) =>
                                    tl.rms.some((n) => n.toLowerCase() === rm.rmName.toLowerCase())
                                  );
                                  const tlAssignment = assignedTlObj?.tlName || 'PCG';
                                  return (
                                    <div
                                      key={rm.rmName}
                                      onClick={() => { setSelectedRm(rm.rmName); setActiveTab('scorecard'); }}
                                      className="bg-white rounded-2xl border border-zinc-200 hover:border-zinc-400 hover:shadow-md transition-all p-4 flex items-start gap-3 cursor-pointer group"
                                    >
                                      <div className="w-12 h-12 rounded-full border border-zinc-300 bg-zinc-50 flex items-center justify-center font-bold text-xs text-zinc-900 shrink-0 tabular-nums">
                                        {rm.overallScore ? `${rm.overallScore}%` : '—'}
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-1">
                                          <p className="font-bold text-sm text-zinc-900 group-hover:text-zinc-700 transition-colors truncate">
                                            {rm.rmName}
                                          </p>
                                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 shrink-0">
                                            Team {tlAssignment}
                                          </span>
                                        </div>
                                        <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">{rm.totalCalls} calls • {rm.clientPickupRate ?? rm.connectRate}% pickup</p>
                                        <p className="text-[11px] text-zinc-700 font-medium truncate mt-1">
                                          Focus: {rm.topWeakness}
                                        </p>
                                      </div>
                                    </div>
                                  );
                                })
                            )}
                          </div>
                        </div>
                      )}

                      {/* 3. Team Coaching Insights (Dedicated Admin Section) */}
                      {selectedCategory === 'ai_coaching_insights' && (
                        <div className="bg-white rounded-2xl border border-[#E4E4E7] shadow-sm overflow-hidden p-6 space-y-6 animate-in fade-in duration-200">
                          {/* Header */}
                          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F0F0F2] pb-4">
                            <div>
                              <div className="flex items-center gap-2.5">
                                <h3 className="text-base font-bold text-gray-900">
                                  Team Coaching Insights
                                </h3>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-800 border border-zinc-300">
                                  100% Team Coverage
                                </span>
                              </div>
                              <p className="text-xs text-gray-500 mt-1 max-w-2xl leading-relaxed">
                                Executive intelligence on AI coaching interventions delivered across all relationship managers, coaching topic concentration, trajectory improvement, and focus queues.
                              </p>
                            </div>
                          </div>

                          {calls.filter(c => c.aiCoachingTip).length === 0 ? (
                            <div className="p-8 text-center bg-zinc-50/50 rounded-xl border border-dashed border-zinc-200 space-y-2">
                              <p className="text-sm font-semibold text-zinc-800">No AI coaching tips recorded yet for this period.</p>
                              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                                Automated coaching recommendations, parameter weakness trends, and improvement trajectories will appear dynamically as call evaluations are scored.
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-6">
                              {/* Diagnostic KPI Cards */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                                <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 space-y-1.5">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 block">
                                    Team Members Coached
                                  </span>
                                  <div className="text-2xl font-bold tabular-nums text-gray-900">
                                    {new Set(calls.filter(c => c.aiCoachingTip).map(c => c.rmName)).size} RMs
                                  </div>
                                </div>

                                <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 space-y-1.5">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 block">
                                    Total AI Coaching Insights
                                  </span>
                                  <div className="text-2xl font-bold tabular-nums text-gray-900">
                                    {calls.filter(c => c.aiCoachingTip).length} Insights
                                  </div>
                                </div>

                                <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 space-y-1.5">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 block">
                                    Calls Under 85%
                                  </span>
                                  <div className="text-2xl font-bold tabular-nums text-zinc-900">
                                    {calls.filter(c => c.iqsScore != null && c.iqsScore < 85).length} Calls
                                  </div>
                                </div>

                                <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/50 space-y-1.5">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 block">
                                    Compliance Flags
                                  </span>
                                  <div className="text-2xl font-bold tabular-nums text-zinc-900">
                                    {calls.filter(c => c.gates?.status === 'FAIL').length} Flags
                                  </div>
                                </div>
                              </div>

                              {/* Recent Coaching Recommendations */}
                              <div className="space-y-3">
                                <h4 className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                                  Recent Coaching Recommendations
                                </h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {calls.filter(c => c.aiCoachingTip).slice(0, 6).map((call) => (
                                    <div key={call.id} className="p-4 rounded-xl border border-[#E4E4E7] bg-white space-y-2">
                                      <div className="flex items-center justify-between">
                                        <span className="font-bold text-xs text-gray-900">{call.rmName}</span>
                                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
                                          {call.category}
                                        </span>
                                      </div>
                                      <p className="text-xs text-zinc-600 italic">"{call.aiCoachingTip}"</p>
                                      <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-500">
                                        <span>Score: {call.iqsScore ? `${call.iqsScore}%` : '—'}</span>
                                        <button
                                          onClick={() => {
                                            setSelectedRm(call.rmName);
                                            setActiveTab('scorecard');
                                          }}
                                          className="font-bold text-zinc-900 hover:underline cursor-pointer"
                                        >
                                          View RM Scorecard →
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}



                  {/* ── 4. CATEGORY FILTER PILLS ────────────────────────────────────────── */}
                  <div className="flex flex-col gap-2 bg-white p-3 rounded-xl border border-[#E4E4E7]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-[#71717A] font-semibold mr-1">Call Category:</span>
                        <button
                          onClick={() => {
                            setSelectedCategory('all');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${selectedCategory === 'all'
                            ? 'bg-[#111111] text-white shadow-sm'
                            : 'bg-[#F4F4F5] text-[#71717A] hover:text-[#111111]'
                            }`}
                        >
                          All Evaluated ({summary?.evaluatedCalls ?? summary?.answeredCalls ?? totalCallsCount})
                        </button>
                        <button
                          onClick={() => {
                            setSelectedCategory('13_pitching');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${selectedCategory === '13_pitching'
                            ? 'bg-[#111111] text-white shadow-sm'
                            : 'bg-[#F4F4F5] text-[#71717A] hover:text-[#111111]'
                            }`}
                        >
                          13% Club / Pitching {summary?.categoryCounts?.pitching ? `(${summary.categoryCounts.pitching})` : ''}
                        </button>
                        <button
                          onClick={() => {
                            setSelectedCategory('upselling');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${selectedCategory === 'upselling'
                            ? 'bg-[#111111] text-white shadow-sm'
                            : 'bg-[#F4F4F5] text-[#71717A] hover:text-[#111111]'
                            }`}
                        >
                          Upselling Calls {summary?.categoryCounts?.upselling ? `(${summary.categoryCounts.upselling})` : ''}
                        </button>
                        <button
                          onClick={() => {
                            setSelectedCategory('support');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${selectedCategory === 'support'
                            ? 'bg-[#111111] text-white shadow-sm'
                            : 'bg-[#F4F4F5] text-[#71717A] hover:text-[#111111]'
                            }`}
                        >
                          General / Support {summary?.categoryCounts?.support ? `(${summary.categoryCounts.support})` : ''}
                        </button>
                        <button
                          onClick={() => {
                            setSelectedCategory('sop_breached');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${selectedCategory === 'sop_breached'
                            ? 'bg-red-700 text-white shadow-sm font-bold'
                            : 'bg-red-50 text-red-800 hover:bg-red-100 border border-red-200'
                            }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${selectedCategory === 'sop_breached' ? 'bg-white' : 'bg-red-600'}`}></span>
                          <span>SOP Breached</span>
                          {summary?.categoryCounts?.sopBreached != null && summary.categoryCounts.sopBreached > 0 && (
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${selectedCategory === 'sop_breached' ? 'bg-red-900 text-white' : 'bg-red-200 text-red-900'}`}>
                              {summary.categoryCounts.sopBreached}
                            </span>
                          )}
                        </button>
                        <div className="h-4 w-px bg-zinc-200 mx-1 hidden sm:block" />
                        <button
                          onClick={() => {
                            setSelectedCategory('excluded');
                            setMinIqsFilter('');
                            setMaxIqsFilter('');
                            setSearchQuery('');
                            setPage(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory)
                            ? 'bg-amber-600 text-white shadow-sm font-bold'
                            : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200'
                            }`}
                        >
                          <span>Excluded Calls</span>
                          {summary?.categoryCounts?.excluded != null && (
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) ? 'bg-amber-700 text-white' : 'bg-amber-200 text-amber-900'}`}>
                              {summary.categoryCounts.excluded}
                            </span>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Excluded Sub-Category Filter Bar */}
                    {['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) && (
                      <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center gap-1.5 animate-in fade-in duration-200">
                        <span className="text-[11px] text-zinc-500 font-medium mr-1">Filter Exclusion:</span>
                        <button
                          onClick={() => { setSelectedCategory('excluded'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'excluded' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          All Excluded ({summary?.categoryCounts?.excluded ?? 0})
                        </button>
                        <button
                          onClick={() => { setSelectedCategory('hiring'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'hiring' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          Hiring / Interviews ({summary?.categoryCounts?.hiring ?? 0})
                        </button>
                        <button
                          onClick={() => { setSelectedCategory('internal_personal'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'internal_personal' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          Internal / Colleague ({summary?.categoryCounts?.internalPersonal ?? 0})
                        </button>
                        <button
                          onClick={() => { setSelectedCategory('delivery_logistics'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'delivery_logistics' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          Courier &amp; Delivery ({summary?.categoryCounts?.delivery ?? 0})
                        </button>
                        <button
                          onClick={() => { setSelectedCategory('telemarketing'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'telemarketing' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          Telemarketing &amp; Spam ({summary?.categoryCounts?.telemarketing ?? 0})
                        </button>
                        <button
                          onClick={() => { setSelectedCategory('wrong_number'); setMinIqsFilter(''); setMaxIqsFilter(''); setSearchQuery(''); setPage(1); }}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${selectedCategory === 'wrong_number' ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
                        >
                          Wrong Number ({summary?.categoryCounts?.wrongNumber ?? 0})
                        </button>
                      </div>
                    )}
                  </div>

                  {/* ── 6. CALLS AUDIT LIST ────────────────────────────────────────────── */}
                  {selectedCategory !== 'ai_coaching_insights' && (
                    <div id="pcg-calls-table" className="bg-white rounded-xl border border-[#E4E4E7] overflow-hidden">

                      <div className="p-4 border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-bold text-[#111111]">
                            {['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory)
                              ? 'Excluded Non-Client Calls (Zero IQS Penalty)'
                              : activePersona === 'agent'
                                ? 'My Evaluated Calls'
                                : statusFilter === 'needs_attention'
                                  ? 'Attention Queue (<85% IQS Calls)'
                                  : 'Evaluated Call Audits'}
                          </h3>
                        </div>

                        <div className="flex items-center gap-2.5 flex-wrap">
                          {/* Team Member filter strictly for Team Lead view (hidden for Admin) */}
                          {activePersona === 'tl' && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                id="tl-my-calls-toggle"
                                onClick={() => {
                                  setShowMyCallsOnly((prev) => !prev);
                                  setPage(1);
                                }}
                                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer border ${
                                  showMyCallsOnly
                                    ? 'bg-zinc-900 text-white border-zinc-900 shadow-2xs font-bold'
                                    : 'bg-white text-zinc-700 border-[#E4E4E7] hover:bg-zinc-50 hover:text-zinc-900 shadow-2xs'
                                }`}
                              >
                                My calls
                              </button>

                              {!showMyCallsOnly && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs text-[#71717A] font-medium">Team Member:</span>
                                  <select
                                    id="table-agent-filter"
                                    value={selectedRmName}
                                    onChange={(e) => {
                                      setSelectedRmName(e.target.value);
                                      setPage(1);
                                    }}
                                    className="text-xs font-semibold border border-[#E4E4E7] rounded-lg px-2.5 py-1.5 bg-zinc-50 text-gray-800 outline-none shadow-2xs focus:border-[#111111] cursor-pointer"
                                  >
                                    <option value="all">All Team Members</option>
                                    {availableRmsForTable.map((r: { name: string; count: number }) => (
                                      <option key={r.name} value={r.name}>
                                        {r.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Min IQS, Max IQS, and Search Filters (Evaluated Calls only - hidden on Excluded Calls) */}
                          {!['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) && (
                            <>
                              {/* Min IQS Input */}
                              <input
                                id="table-min-iqs-input"
                                type="number"
                                min={0}
                                max={100}
                                placeholder="Min IQS"
                                value={minIqsFilter}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '') {
                                    setMinIqsFilter('');
                                    setPage(1);
                                  } else {
                                    const n = parseFloat(val);
                                    if (!isNaN(n)) {
                                      if (n < 0) setMinIqsFilter('0');
                                      else if (n > 100) setMinIqsFilter('100');
                                      else setMinIqsFilter(val);
                                      setPage(1);
                                    }
                                  }
                                }}
                                className={`w-24 text-xs border rounded-lg px-3 py-1.5 outline-none shadow-2xs bg-white text-zinc-900 placeholder:text-zinc-400 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${minIqsFilter !== ''
                                  ? 'border-[#111111] ring-1 ring-[#111111]'
                                  : 'border-[#E4E4E7] focus:border-[#111111]'
                                  }`}
                              />

                              {/* Max IQS Input */}
                              <input
                                id="table-max-iqs-input"
                                type="number"
                                min={0}
                                max={100}
                                placeholder="Max IQS"
                                value={maxIqsFilter}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '') {
                                    setMaxIqsFilter('');
                                    setPage(1);
                                  } else {
                                    const n = parseFloat(val);
                                    if (!isNaN(n)) {
                                      if (n < 0) setMaxIqsFilter('0');
                                      else if (n > 100) setMaxIqsFilter('100');
                                      else setMaxIqsFilter(val);
                                      setPage(1);
                                    }
                                  }
                                }}
                                className={`w-24 text-xs border rounded-lg px-3 py-1.5 outline-none shadow-2xs bg-white text-zinc-900 placeholder:text-zinc-400 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${maxIqsFilter !== ''
                                  ? 'border-[#111111] ring-1 ring-[#111111]'
                                  : 'border-[#E4E4E7] focus:border-[#111111]'
                                  }`}
                              />

                              {(minIqsFilter !== '' || maxIqsFilter !== '') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMinIqsFilter('');
                                    setMaxIqsFilter('');
                                    setPage(1);
                                  }}
                                  title="Reset IQS filters"
                                  className="text-[11px] font-semibold text-zinc-600 hover:text-black underline px-1 py-1 cursor-pointer"
                                >
                                  Reset IQS
                                </button>
                              )}

                              <input
                                type="text"
                                placeholder={activePersona === 'agent' ? "Search Client Name..." : activeCohortToggle === 'tl' ? "Search Client or TL Name..." : "Search Client or RM Name..."}
                                value={searchQuery}
                                onChange={(e) => {
                                  setSearchQuery(e.target.value);
                                  setPage(1);
                                }}
                                className="text-xs border border-[#E4E4E7] rounded-lg px-3 py-1.5 w-52 outline-none focus:border-[#111111] shadow-2xs bg-white"
                              />
                            </>
                          )}
                        </div>
                      </div>

                      {loading ? (
                        <div className="p-12 text-center text-zinc-400 text-xs">Loading PCG calls data...</div>
                      ) : displayedEvaluatedCalls.length === 0 ? (
                        <div className="p-12 text-center text-zinc-400 text-xs">No calls match the selected filters.</div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-[#FAFAFB] border-b border-[#E4E4E7] text-[#6B6B6B] font-semibold uppercase tracking-wider">
                                {activePersona !== 'agent' && <th className="py-3 px-4">{activeCohortToggle === 'tl' ? 'Team Lead' : activeCohortToggle === 'rm' ? 'RM Name' : activeCohortToggle === 'team' ? 'Team / RM' : 'Caller / RM'}</th>}
                                <th className="py-3 px-4">{['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) ? 'Caller / Contact' : 'Client Name'}</th>
                                <th className="py-3 px-4">Call Category</th>
                                <th className="py-3 px-4">{['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) ? 'Evaluation Status' : 'IQS Score'}</th>
                                <th className="py-3 px-4">{['excluded', 'hiring', 'telemarketing', 'delivery_logistics', 'wrong_number', 'internal_personal'].includes(selectedCategory) ? 'Exclusion Reason / Quote' : 'Compliance Mistake'}</th>
                                <th className="py-3 px-4 text-center">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F0F0F2]">
                              {displayedEvaluatedCalls.map((call) => {
                                const isExpanded = expandedCallId === call.id;
                                return (
                                  <React.Fragment key={call.id}>
                                    <tr
                                      onClick={() => {
                                        setExpandedCallId(isExpanded ? null : call.id);
                                      }}
                                      className={`hover:bg-zinc-50 transition-colors cursor-pointer ${call.needsAttention ? 'bg-zinc-50' : ''
                                        } ${isExpanded ? 'bg-zinc-50 font-medium' : ''}`}
                                    >
                                      {activePersona !== 'agent' && (
                                        <td className="py-3 px-4 font-semibold text-zinc-800">
                                          <div className="flex items-center gap-1.5">
                                            <span>{call.rmName}</span>
                                            {['tanisha mittal', 'swetha', 'sravanthi', 'dheeraj bhojwani', 'saiyam rastogi'].some(t => t.toLowerCase() === call.rmName?.toLowerCase()) && (
                                              <span className="text-[10px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider bg-slate-100 text-slate-700 border border-slate-200">
                                                TL
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                      )}

                                      <td className="py-3 px-4">
                                        <span className="font-semibold text-zinc-900">{call.clientName || 'Investor Client'}</span>
                                      </td>

                                      <td className="py-3 px-4">
                                        <div className="flex flex-col gap-1 items-start">
                                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold ${call.isEvaluable === false
                                            ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                            : 'bg-zinc-100 text-zinc-800 border border-zinc-200'
                                            }`}>
                                            {call.isEvaluable === false && <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>}
                                            {call.category}
                                          </span>
                                          {call.sopTriggers && call.sopTriggers.length > 0 && (
                                            <span
                                              title={`SOP Flag: ${call.sopTriggers[0].category} — "${call.sopTriggers[0].quote}"`}
                                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200"
                                            >
                                              <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse"></span>
                                              <span>{call.sopTriggers[0].category}</span>
                                            </span>
                                          )}
                                          {call.secondaryCategories && call.secondaryCategories.length > 0 && (
                                            <span
                                              title={call.aiCategoryReasoning || `Also discussed: ${call.secondaryCategories.join(', ')}`}
                                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-100 text-zinc-700 border border-zinc-200 shadow-2xs"
                                            >
                                              <span className="font-bold text-zinc-500">+</span>
                                              <span>{call.secondaryCategories.join(', ')}</span>
                                            </span>
                                          )}
                                        </div>
                                      </td>

                                      <td className="py-3 px-4">
                                        {call.isEvaluable === false ? (
                                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-zinc-100 text-zinc-600 border border-zinc-200" title="Excluded from IQS quality scorecard">
                                            Excluded
                                          </span>
                                        ) : (
                                          getScoreBadge(call.iqsScore)
                                        )}
                                      </td>

                                      <td className="py-3 px-4 font-semibold">
                                        {call.isEvaluable === false ? (
                                          <div className="text-xs font-normal text-zinc-600 max-w-xs truncate" title={call.exclusionReason || 'Non-client interaction'}>
                                            {call.exclusionReason || 'Non-client interaction'}
                                          </div>
                                        ) : call.gates.status === 'PASS' ? (
                                          <span className="text-zinc-600 font-medium" title="No compliance mistake detected">No</span>
                                        ) : (
                                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold text-red-700 bg-red-50 border border-red-200" title={call.gates.reason || 'Compliance violation detected'}>Yes</span>
                                        )}
                                      </td>

                                      {/* Actions */}
                                      <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          onClick={() => {
                                            setExpandedCallId(isExpanded ? null : call.id);
                                          }}
                                          className="px-3 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white font-semibold transition-colors text-xs shadow-sm inline-flex items-center gap-1.5"
                                        >
                                          <span>{isExpanded ? 'Hide' : (activePersona === 'tl' && !showMyCallsOnly) ? 'Review' : 'View Details'}</span>
                                          <span className="text-[10px] opacity-70">
                                            {isExpanded ? '▲' : '▼'}
                                          </span>
                                        </button>
                                      </td>
                                    </tr>

                                    {isExpanded && (
                                      call.isEvaluable === false ? (
                                        <tr className="bg-zinc-50/80 border-b border-zinc-200">
                                          <td colSpan={activePersona !== 'agent' ? 6 : 5} className="p-4">
                                            <div className="bg-white rounded-xl border border-zinc-200 p-4 shadow-2xs space-y-3 max-w-3xl mx-auto">
                                              {/* Top info row: Category badge, RM, Call ID, Close */}
                                              <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-900 border border-amber-200">
                                                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                                                    Excluded Non-Client Call • {call.category}
                                                  </span>
                                                  <span className="text-xs text-zinc-500 font-mono">
                                                    ID: {call.callId}
                                                  </span>
                                                </div>
                                                <button
                                                  onClick={() => setExpandedCallId(null)}
                                                  className="text-xs text-zinc-500 hover:text-zinc-900 font-semibold px-2 py-1 rounded hover:bg-zinc-100 transition-colors cursor-pointer"
                                                >
                                                  ✕ Close
                                                </button>
                                              </div>

                                              {/* Call Recording Audio Player */}
                                              <div className="bg-zinc-50 rounded-lg p-3.5 border border-zinc-200">
                                                <div className="flex items-center justify-between mb-2">
                                                  <span className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider flex items-center gap-1.5">
                                                    <span>🔊</span> Call Recording
                                                  </span>
                                                  <span className="text-xs text-zinc-500 font-mono">
                                                    Duration: {formatDuration(call.durationSeconds)}
                                                  </span>
                                                </div>
                                                <audio
                                                  src={`/api/admin/pcg-calls/audio?id=${encodeURIComponent(call.id)}`}
                                                  controls
                                                  className="w-full h-10 outline-none"
                                                  preload="metadata"
                                                />
                                              </div>

                                              {/* Reason & Exclusion Details */}
                                              <div className="flex flex-col sm:flex-row gap-3 items-start justify-between text-xs pt-1">
                                                <div className="space-y-1 flex-1">
                                                  <div className="font-semibold text-zinc-700">Reason for Exclusion:</div>
                                                  <div className="text-zinc-600 bg-amber-50/50 p-2.5 rounded-lg border border-amber-100 text-[11px] leading-relaxed">
                                                    {call.exclusionReason || 'Identified as non-investor conversation during opening triage and excluded from quality evaluation.'}
                                                  </div>
                                                </div>
                                                <div className="bg-zinc-50 p-2.5 rounded-lg border border-zinc-100 text-[11px] space-y-1 shrink-0 min-w-[200px]">
                                                  <div><span className="text-zinc-400">Agent:</span> <span className="font-semibold text-zinc-800">{call.rmName}</span></div>
                                                  <div><span className="text-zinc-400">Number:</span> <span className="font-mono text-zinc-800">{call.phoneNumber || '—'}</span></div>
                                                  <div><span className="text-zinc-400">IQS Impact:</span> <span className="font-semibold text-emerald-600">None (Excluded)</span></div>
                                                </div>
                                              </div>
                                            </div>
                                          </td>
                                        </tr>
                                      ) : (
                                        <CallEvalPanel
                                          callId={call.callId || call.id.toString()}
                                          hideShowChat={true}
                                          isPcg={true}
                                          sopTriggers={call.sopTriggers}
                                          mobileNumber={call.phoneNumber}
                                          agentName={call.rmName}
                                          iqsScore={call.iqsScore ?? 0}
                                          calledAt={call.startTime || '2026-10-18T14:04:00.000Z'}
                                          disposition={call.category}
                                          gates={call.gates}
                                          iqsScores={formatCallIqsScores(call)}
                                          initialSegments={formatCallSegments(call)}
                                          initialRecordingUrl={`/api/admin/pcg-calls/audio?id=${encodeURIComponent(call.id)}`}
                                          mode={activePersona === 'tl' && !showMyCallsOnly ? 'submit' : 'view'}
                                          allowRaiseDispute={activePersona === 'agent' || (activePersona === 'tl' && showMyCallsOnly)}
                                          allowReevaluate={activePersona === 'tl' && !showMyCallsOnly}
                                          dispute={
                                            call.disputeStatus && call.disputeStatus !== 'none'
                                              ? {
                                                  flagId: call.callId || call.id,
                                                  agentName: call.rmName,
                                                  agentNote: call.disputeReason,
                                                  reviewNote: call.tlOverrideNote,
                                                  raisedBy: (teamLeads.some(t => isSamePcgAgent(t.tlName, call.rmName)) || isPcgTl(call.rmName)) ? 'TL' : 'agent',
                                                  raisedByRole: (teamLeads.some(t => isSamePcgAgent(t.tlName, call.rmName)) || isPcgTl(call.rmName)) ? 'tl' : 'agent',
                                                  raisedByName: call.rmName,
                                                  raisedAt: call.startTime,
                                                  challengedParams: getCallChallengedParams(call),
                                                }
                                              : undefined
                                          }
                                          colSpan={activePersona !== 'agent' ? 6 : 5}
                                          onDone={() => setExpandedCallId(null)}
                                          onClose={() => setExpandedCallId(null)}
                                          onDisputeRaised={() => fetchData()}
                                          onOverrideSubmit={async (overrideData) => {
                                            handleOverrideFromPanel(call.callId || call.id.toString(), overrideData);
                                            setExpandedCallId(null);
                                          }}
                                          onReevaluate={(cid, revisedIqs) => {
                                            setCalls((prev) =>
                                              prev.map((c) =>
                                                c.id === call.id || c.callId === call.id
                                                  ? { ...c, iqsScore: revisedIqs, needsAttention: revisedIqs < 85 }
                                                  : c
                                              )
                                            );
                                          }}
                                        />
                                      )
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Pagination Controls */}
                      {totalPages > 1 && (
                        <div className="p-3.5 border-t border-[#E4E4E7] bg-[#FAFAFB] flex items-center justify-between">
                          <button
                            disabled={page <= 1}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#E4E4E7] bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                          >
                            ← Previous
                          </button>
                          <span className="text-xs text-[#71717A]">
                            Page <span className="font-semibold text-zinc-900">{page}</span> of{' '}
                            <span className="font-semibold text-zinc-900">{totalPages}</span>
                          </span>
                          <button
                            disabled={page >= totalPages}
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#E4E4E7] bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                          >
                            Next →
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
      )}

      {/* ── SLIDE-OVER CALL VIEW & EVALUATION DRAWER ───────────────────────── */}
      {activeCallAudit && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-sm">
          <div className="w-full max-w-5xl xl:max-w-6xl bg-[#f8fafc] h-full shadow-2xl flex flex-col overflow-y-auto p-4 animate-in slide-in-from-right duration-200">
            {activeCallAudit.isAnswered ? (
              <CallEvalPanel
                standalone={true}
                callId={activeCallAudit.callId || activeCallAudit.id.toString()}
                hideShowChat={true}
                isPcg={true}
                sopTriggers={activeCallAudit.sopTriggers}
                mobileNumber={activeCallAudit.phoneNumber}
                agentName={activeCallAudit.rmName}
                iqsScore={activeCallAudit.iqsScore}
                calledAt={activeCallAudit.startTime || '2026-10-18T14:04:00.000Z'}
                disposition={activeCallAudit.category}
                gates={activeCallAudit.gates}
                iqsScores={formatCallIqsScores(activeCallAudit)}
                initialSegments={formatCallSegments(activeCallAudit)}
                initialRecordingUrl={`/api/admin/pcg-calls/audio?id=${encodeURIComponent(activeCallAudit.id)}`}
                mode={activePersona === 'tl' && !showMyCallsOnly ? 'submit' : 'view'}
                allowRaiseDispute={activePersona === 'agent' || (activePersona === 'tl' && showMyCallsOnly)}
                allowReevaluate={activePersona === 'tl' && !showMyCallsOnly}
                dispute={
                  activeCallAudit.disputeStatus && activeCallAudit.disputeStatus !== 'none'
                    ? {
                        flagId: activeCallAudit.callId || activeCallAudit.id,
                        agentName: activeCallAudit.rmName,
                        agentNote: activeCallAudit.disputeReason,
                        reviewNote: activeCallAudit.tlOverrideNote,
                        raisedBy: (teamLeads.some(t => isSamePcgAgent(t.tlName, activeCallAudit.rmName)) || isPcgTl(activeCallAudit.rmName)) ? 'TL' : 'agent',
                        raisedByRole: (teamLeads.some(t => isSamePcgAgent(t.tlName, activeCallAudit.rmName)) || isPcgTl(activeCallAudit.rmName)) ? 'tl' : 'agent',
                        raisedByName: activeCallAudit.rmName,
                        raisedAt: activeCallAudit.startTime,
                        challengedParams: getCallChallengedParams(activeCallAudit),
                      }
                    : undefined
                }
                onDone={handleCloseCallAudit}
                onClose={handleCloseCallAudit}
                onDisputeRaised={() => fetchData()}
                onOverrideSubmit={async (overrideData) => {
                  await handleOverrideFromPanel(activeCallAudit.callId || activeCallAudit.id.toString(), overrideData);
                }}
                onReevaluate={(cid, revisedIqs) => {
                  setCalls((prev) =>
                    prev.map((c) =>
                      c.id === activeCallAudit.id || c.callId === activeCallAudit.id
                        ? { ...c, iqsScore: revisedIqs, needsAttention: revisedIqs < 85 }
                        : c
                    )
                  );
                  setActiveCallAudit((prev) =>
                    prev ? { ...prev, iqsScore: revisedIqs, needsAttention: revisedIqs < 85 } : null
                  );
                }}
              />
            ) : (
              <div className="p-6 bg-white rounded-xl border border-zinc-200 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-200 pb-3">
                  <h3 className="font-bold text-base text-zinc-900">
                    Call Evaluation Panel — ID: {formatCallId(activeCallAudit.callId, activeCallAudit.id)} ({activeCallAudit.rmName})
                  </h3>
                  <button
                    onClick={handleCloseCallAudit}
                    className="w-7 h-7 rounded border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-zinc-900 text-sm font-bold"
                  >
                    ✕
                  </button>
                </div>
                <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200 space-y-2">
                  <div className="flex items-center gap-2 text-zinc-900 font-bold text-xs uppercase tracking-wider">
                    Dialer Disconnect Diagnostic
                  </div>
                  <p className="text-xs font-semibold text-zinc-900">
                    Party Disconnected: {activeCallAudit.unansweredBy === 'RM' ? 'RM Disconnected Early (<5s)' : 'Customer Rang Out / No Pickup'}
                  </p>
                  <p className="text-xs text-zinc-700">
                    Reason: <span className="font-mono font-bold text-zinc-900">{activeCallAudit.unansweredReason}</span>
                  </p>
                  <p className="text-[11px] text-zinc-600">
                    Dialer placed outbound call to {activeCallAudit.phoneNumber}. Customer handset did not bridge voice connection, hence no conversation audio or IQS scorecard was generated.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
