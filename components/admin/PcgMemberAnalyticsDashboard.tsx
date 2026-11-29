'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import DateRangePicker from '@/components/quality/DateRangePicker';
import { isSamePcgAgent, canonicalizePcgRmName, isPcgAm } from '@/lib/pcg/canonical-names';
import { resolveParameterAttribution } from '@/lib/pcg/attribution';

export type Period = '7' | '30' | 'custom';

export const TL_TEAMS: Record<string, string[]> = {};
export const ALL_PCG_AGENTS: string[] = [];

export interface PcgMemberAnalyticsProps {
  selectedRm: string;
  onSelectRm: (rm: string) => void;
  availableRms: string[];
  allTlNames?: string[];
  calls?: Array<{
    id: string;
    rmName: string;
    iqsScore: number | null;
    durationSeconds: number;
    isAnswered: boolean;
    category: string;
    complianceTripwire?: boolean;
    complianceGate?: { status?: string };
  }>;
  activePersona?: 'agent' | 'tl' | 'admin';
  rmScorecards?: Array<{
    rmName: string;
    totalCalls: number;
    clientAnsweredCalls?: number;
    connectRate: number;
    pitchScore: number;
    upsellScore: number;
    supportScore: number;
    overallScore: number;
    trend: string;
    complianceFlags: number;
    topWeakness: string;
    parameterScores?: Record<string, number>;
  }>;
  teamLeads?: Array<{
    tlName: string;
    teamSize?: number;
    rms: string[];
  }>;
  tlName?: string;
  dateRange?: '7d' | '30d' | 'custom';
  onDateRangeChange?: (range: '7d' | '30d' | 'custom', customStart?: string, customEnd?: string) => void;
}

const PERIOD_LABELS: Record<Period, string> = { '7': '7 days', '30': '30 days', custom: '' };

const fmtPct = (v: number | null) => (v == null ? '—' : `${v.toFixed(1)}%`);
const fmtVol = (v: number) => v.toLocaleString('en-IN');

function fmtResolution(sec: number | null): string {
  if (sec == null || sec === 0) return '—';
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function agentInitials(name: string) {
  return name.split(' ').map(p => p[0] ?? '').slice(0, 2).join('').toUpperCase() || '?';
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: 'var(--qa-text, #111111)' }}>
      {children}
    </h2>
  );
}

function Panel({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        background: 'var(--qa-card, #ffffff)',
        border: '1px solid var(--qa-border, #E4E4E7)',
        borderRadius: 8,
        overflow: 'hidden',
        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export default function PcgMemberAnalyticsDashboard({
  selectedRm,
  onSelectRm,
  availableRms,
  allTlNames = [],
  calls = [],
  activePersona = 'tl',
  rmScorecards = [],
  teamLeads = [],
  tlName = '',
  dateRange,
  onDateRangeChange,
}: PcgMemberAnalyticsProps) {
  const [period, setPeriod] = useState<Period>(() => {
    if (dateRange === '30d') return '30';
    if (dateRange === 'custom') return 'custom';
    return '7';
  });
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [agentSearch, setAgentSearch] = useState('');

  // Sync internal period with external dateRange prop when it changes
  useEffect(() => {
    if (dateRange === '30d') setPeriod('30');
    else if (dateRange === 'custom') setPeriod('custom');
    else if (dateRange === '7d') setPeriod('7');
  }, [dateRange]);

  const [breachChannel, setBreachChannel] = useState<'all' | 'calls' | 'chats' | 'emails'>('all');
  const [wowTab, setWowTab] = useState<'metrics' | 'params'>('metrics');
  const [wowChannel, setWowChannel] = useState<'calls' | 'chats' | 'emails'>('calls');
  const [wowCategory, setWowCategory] = useState<'all' | '13_pitching' | 'upselling' | 'support'>('all');

  const currentTl = useMemo(() => {
    if (tlName && tlName.trim()) return tlName.trim();
    if (activePersona === 'tl' && teamLeads && teamLeads.length > 0) {
      const matched = teamLeads.find(t => (t.rms || []).some((r: string) => availableRms.some(a => isSamePcgAgent(a, r))));
      if (matched) return matched.tlName;
      return teamLeads[0].tlName;
    }
    return '';
  }, [tlName, activePersona, teamLeads, availableRms]);

  const mappedTeamRms = useMemo(() => {
    return availableRms.filter(r => !isSamePcgAgent(r, currentTl));
  }, [availableRms, currentTl]);

  const effectiveRm = useMemo(() => {
    if (
      selectedRm &&
      (availableRms.some((r) => isSamePcgAgent(r, selectedRm)) ||
        (allTlNames && allTlNames.some((tl) => isSamePcgAgent(tl, selectedRm))) ||
        (currentTl && isSamePcgAgent(currentTl, selectedRm)))
    ) {
      return selectedRm;
    }
    return availableRms[0] || currentTl || selectedRm || '';
  }, [selectedRm, availableRms, allTlNames, currentTl]);

  useEffect(() => {
    if (effectiveRm) {
      setAgentSearch(effectiveRm);
    }
  }, [effectiveRm]);

  const isCurrentTl = useMemo(() => {
    return (
      (currentTl && isSamePcgAgent(currentTl, effectiveRm)) ||
      (allTlNames && allTlNames.some((tl) => isSamePcgAgent(tl, effectiveRm))) ||
      (teamLeads && teamLeads.some((tl) => isSamePcgAgent(tl.tlName, effectiveRm))) ||
      ['swetha', 'saiyam', 'dheeraj', 'sravanthi', 'tanisha'].some((tl) =>
        effectiveRm.toLowerCase().includes(tl)
      )
    );
  }, [allTlNames, teamLeads, effectiveRm, currentTl]);

  const allSelectableMembers = useMemo(() => {
    const list: Array<{ name: string; isTl: boolean; teamName: string }> = [];
    const seen = new Set<string>();

    if (currentTl) {
      seen.add(currentTl.toLowerCase().trim());
      list.push({ name: currentTl, isTl: true, teamName: 'Team Lead' });
    }

    // 1. Team Leads (for Admin view, or if allTlNames is passed)
    if (activePersona === 'admin') {
      const knownTls = (allTlNames && allTlNames.length > 0)
        ? allTlNames
        : (teamLeads && teamLeads.length > 0 ? teamLeads.map(t => t.tlName) : ['Swetha', 'Saiyam Rastogi', 'Tanisha Mittal', 'Dheeraj Bhojwani', 'Sravanthi']);

      knownTls.forEach((tl) => {
        const lower = tl.toLowerCase().trim();
        if (!seen.has(lower)) {
          seen.add(lower);
          list.push({ name: tl, isTl: true, teamName: 'Team Lead' });
        }
      });
    }

    // 2. Relationship Managers
    availableRms.forEach((rm) => {
      const lower = rm.toLowerCase().trim();
      if (!seen.has(lower)) {
        seen.add(lower);
        const isTl = Boolean(
          (allTlNames && allTlNames.some((tl) => isSamePcgAgent(tl, rm))) ||
          (teamLeads && teamLeads.some((tl) => isSamePcgAgent(tl.tlName, rm))) ||
          (currentTl && isSamePcgAgent(currentTl, rm))
        );
        const foundTl = teamLeads.find((t) => (t.rms || []).some((r: string) => isSamePcgAgent(r, rm)));
        list.push({
          name: rm,
          isTl,
          teamName: isTl ? 'Team Lead' : (foundTl ? `Team ${foundTl.tlName}` : 'PCG RM'),
        });
      }
    });

    return list;
  }, [activePersona, allTlNames, teamLeads, availableRms, currentTl]);



  const handlePeriod = (p: Period) => {
    if (p === 'custom') {
      setShowPicker(true);
    } else {
      setPeriod(p);
      setShowPicker(false);
      if (onDateRangeChange) {
        onDateRangeChange(p === '30' ? '30d' : '7d');
      }
    }
  };

  const handleCustomApply = (from: string, to: string) => {
    setCustomFrom(from);
    setCustomTo(to);
    setPeriod('custom');
    setShowPicker(false);
    if (onDateRangeChange) {
      onDateRangeChange('custom', from, to);
    }
  };

  // Derive call analytics for this RM
  const rmScorecard = rmScorecards.find(s => isSamePcgAgent(s.rmName, effectiveRm));
  const rmCalls = calls.filter(c => isSamePcgAgent(c.rmName, effectiveRm));
  const rmAnswered = rmCalls.filter(c => c.isAnswered && c.iqsScore != null);
  const rmAvgIqs = rmScorecard?.overallScore ?? (rmAnswered.length > 0
    ? Math.round(rmAnswered.reduce((acc, c) => acc + (c.iqsScore ?? 0), 0) / rmAnswered.length)
    : 0);
  const callsVol = rmScorecard?.clientAnsweredCalls ?? rmAnswered.length;
  const callsIqs = rmAvgIqs;

  // Fetch 5-week PCG calls for this RM for Week-on-Week Performance
  const [wowCalls, setWowCalls] = useState<any[]>([]);

  // Fetch PCG chat evaluations for this RM
  const [chats, setChats] = useState<any[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);

  useEffect(() => {
    if (!effectiveRm) return;
    setLoadingChats(true);
    const params = new URLSearchParams();
    params.set('rm', effectiveRm);
    params.set('section', 'all');
    params.set('limit', '500');
    if (isCurrentTl) {
      params.set('caller_role', 'tl');
      params.set('my_chats', 'true');
    }
    if (activePersona) params.set('persona', activePersona);
    if (tlName && activePersona !== 'admin') params.set('tl', tlName);

    fetch(`/api/admin/pcg-chats?${params.toString()}`)
      .then(res => res.json())
      .then(data => {
        setChats(Array.isArray(data.chats) ? data.chats : []);
      })
      .catch(err => {
        console.error('[PcgMemberAnalyticsDashboard] Failed to fetch chats:', err);
      })
      .finally(() => {
        setLoadingChats(false);
      });
  }, [effectiveRm, activePersona, tlName, isCurrentTl]);

  const filteredChats = useMemo(() => {
    if (!chats || chats.length === 0) return [];
    const now = new Date();
    let minDate: Date | null = null;
    let maxDate: Date | null = null;

    if (period === '7') {
      minDate = new Date(now.getTime() - 7 * 86400000);
    } else if (period === '30') {
      minDate = new Date(now.getTime() - 30 * 86400000);
    } else if (period === 'custom' && customFrom && customTo) {
      minDate = new Date(customFrom + 'T00:00:00');
      maxDate = new Date(customTo + 'T23:59:59.999Z');
    }

    const res = chats.filter(c => {
      if (!c.chatClosedAt) return true;
      const d = new Date(c.chatClosedAt);
      if (minDate && d < minDate) return false;
      if (maxDate && d > maxDate) return false;
      return true;
    });

    if (res.length === 0 && chats.length > 0 && period !== 'custom') {
      return chats;
    }

    return res;
  }, [chats, period, customFrom, customTo]);

  const chatCount = filteredChats.length;
  const validIqsChats = filteredChats.filter(c => c.iqsScore != null);
  const chatAvgIqs = validIqsChats.length > 0
    ? Math.round((validIqsChats.reduce((acc, c) => acc + (c.iqsScore || 0), 0) / validIqsChats.length) * 10) / 10
    : null;

  // Fetch PCG email evaluations for this RM
  const [emails, setEmails] = useState<any[]>([]);
  const [loadingEmails, setLoadingEmails] = useState(false);

  useEffect(() => {
    if (!effectiveRm) return;
    setLoadingEmails(true);
    const params = new URLSearchParams();
    params.set('rmName', effectiveRm);
    params.set('section', 'all');
    params.set('limit', '500');
    if (isCurrentTl) {
      params.set('caller_role', 'tl');
      params.set('my_emails', 'true');
    }
    if (activePersona) params.set('persona', activePersona);
    if (tlName && activePersona !== 'admin') params.set('tlName', tlName);

    fetch(`/api/admin/pcg-emails?${params.toString()}`)
      .then(res => res.json())
      .then(data => {
        setEmails(Array.isArray(data.emails) ? data.emails : []);
      })
      .catch(err => {
        console.error('[PcgMemberAnalyticsDashboard] Failed to fetch emails:', err);
      })
      .finally(() => {
        setLoadingEmails(false);
      });
  }, [effectiveRm, activePersona, tlName, isCurrentTl]);

  const filteredEmails = useMemo(() => {
    if (!emails || emails.length === 0) return [];
    const now = new Date();
    let minDate: Date | null = null;
    let maxDate: Date | null = null;

    if (period === '7') {
      minDate = new Date(now.getTime() - 7 * 86400000);
    } else if (period === '30') {
      minDate = new Date(now.getTime() - 30 * 86400000);
    } else if (period === 'custom' && customFrom && customTo) {
      minDate = new Date(customFrom + 'T00:00:00');
      maxDate = new Date(customTo + 'T23:59:59.999Z');
    }

    const res = emails.filter(e => {
      const dateStr = e.evaluatedAt || e.sentAt;
      if (!dateStr) return true;
      const d = new Date(dateStr);
      if (minDate && d < minDate) return false;
      if (maxDate && d > maxDate) return false;
      return true;
    });

    if (res.length === 0 && emails.length > 0 && period !== 'custom') {
      return emails;
    }

    return res;
  }, [emails, period, customFrom, customTo]);

  const emailCount = filteredEmails.length;
  const validIqsEmails = filteredEmails.filter(e => e.iqsScore != null && e.iqsScore > 0);
  const emailAvgIqs = validIqsEmails.length > 0
    ? Math.round((validIqsEmails.reduce((acc, e) => acc + (e.iqsScore || 0), 0) / validIqsEmails.length) * 10) / 10
    : null;

  // Derive chat parameter scores mapped to the 11 PCG quality parameters
  const getChatParamScore = useCallback((callParamKey: string): number | null => {
    if (filteredChats.length === 0) return null;

    const paramMapping: Record<string, string[]> = {
      CallOpening: ['GreetingClosing'],
      CallClosing: ['GreetingClosing', 'PostCallRecap'],
      TechnicalLegal: ['Accuracy'],
      AllQuestions: ['QueryResolution'],
      Expectation: ['ExpectationFollowThrough'],
      Process: ['Personalisation', 'EscalationToCall', 'PostCallRecap'],
      Grammar: ['ReadabilityTone'],
      Fillers: [],
      EnergyTone: ['ReadabilityTone'],
      ActiveListening: ['Empathy', 'DissatisfactionHandling'],
      Simplifying: ['SimplifyingConcepts'],
    };

    const chatKeys = paramMapping[callParamKey] || [];
    if (chatKeys.length === 0) return null;

    let earnedTotal = 0;
    let maxTotal = 0;

    filteredChats.forEach(chat => {
      let params = chat.parameters;
      if (typeof params === 'string') {
        try { params = JSON.parse(params); } catch { }
      }
      if (!params || typeof params !== 'object') return;

      const isCoHandled = Boolean(chat.precedingRmName);
      const isAgentAm = isPcgAm(selectedRm);

      chatKeys.forEach(ck => {
        const p = Array.isArray(params) ? params.find((x: any) => x.id === ck) : params[ck];
        if (!p) return;

        let status = p.status;
        if (isCoHandled) {
          const rmName = isAgentAm ? (chat.precedingRmName || '') : selectedRm;
          const amName = isAgentAm ? selectedRm : (chat.precedingRmName || '');
          const turns = Array.isArray(chat.transcriptTurns) ? chat.transcriptTurns : undefined;
          const attr = resolveParameterAttribution(p, turns, rmName, amName);

          if (ck === 'QueryResolution' || attr === 'both') {
            // Query resolution error is attributed to both RM and AM
            status = p.status;
          } else if (isAgentAm) {
            // Viewing AM: if mistake was made by RM, AM is not penalized
            if (attr === 'rm') {
              status = 'Yes';
            } else {
              status = p.amStatus || p.status;
            }
          } else {
            // Viewing RM: if mistake was made by AM, RM is not penalized
            if (attr === 'am') {
              status = 'Yes';
            } else {
              status = p.rmStatus || p.status;
            }
          }
        }

        if (status === 'NA' || status === 'N/A' || p.isApplicable === false) return;

        const maxScore = p.maxScore || p.weight || 10;
        maxTotal += maxScore;
        if (status === 'Yes' || status === 'PASS' || status === 'Pass') earnedTotal += maxScore;
        else if (status === 'Half') earnedTotal += maxScore * 0.5;
        else if (status === 'No' || status === 'FAIL' || status === 'Fail') earnedTotal += 0;
        else if (p.earnedScore != null) earnedTotal += p.earnedScore;
      });
    });

    if (maxTotal === 0) return null;
    return Math.round((earnedTotal / maxTotal) * 1000) / 10;
  }, [filteredChats]);

  // Derive email parameter scores mapped to the 11 PCG quality parameters
  const getEmailParamScore = useCallback((callParamKey: string): number | null => {
    if (filteredEmails.length === 0) return null;

    const paramMapping: Record<string, string[]> = {
      CallOpening: ['opening_and_closing', 'OpeningClosing'],
      CallClosing: ['opening_and_closing', 'OpeningClosing'],
      TechnicalLegal: ['accuracy', 'TechnicalLegal', 'TechnicallyLegal'],
      AllQuestions: ['issue_resolution', 'AllQuestions', 'IssueResolution'],
      Expectation: ['expectation_setting', 'Expectation', 'ExpectationSetting'],
      Process: ['personalisation', 'Personalisation', 'Process'],
      Grammar: ['sentences_simple_to_understand', 'Grammar', 'readability_and_tone'],
      Fillers: [],
      EnergyTone: ['sentences_simple_to_understand', 'EnergyTone'],
      ActiveListening: ['empathy', 'ActiveListening', 'Empathy'],
      Simplifying: ['sentences_simple_to_understand', 'Simplifying'],
    };

    const emailKeys = paramMapping[callParamKey] || [];
    if (emailKeys.length === 0) return null;

    let earnedTotal = 0;
    let maxTotal = 0;

    filteredEmails.forEach(email => {
      let params = email.parameters;
      if (typeof params === 'string') {
        try { params = JSON.parse(params); } catch { }
      }
      if (!params || typeof params !== 'object') return;

      emailKeys.forEach(ek => {
        let p: any = null;
        if (Array.isArray(params)) {
          p = params.find((x: any) => x.id === ek || x.key === ek || x.name === ek);
        } else {
          p = params[ek];
        }
        if (!p) return;

        const rawScore = (p.score || p.status || '').toString().toLowerCase();
        if (rawScore === 'na' || rawScore === 'n/a' || p.isApplicable === false) return;

        const maxScore = Number(p.maxScore ?? p.weight ?? 10);
        maxTotal += maxScore;

        if (rawScore === 'yes' || rawScore === 'pass') earnedTotal += maxScore;
        else if (rawScore === 'half' || rawScore === 'partial') earnedTotal += maxScore * 0.5;
        else if (rawScore === 'no' || rawScore === 'fail') earnedTotal += 0;
        else if (p.earnedScore != null) earnedTotal += Number(p.earnedScore);
      });
    });

    if (maxTotal === 0) return null;
    return Math.round((earnedTotal / maxTotal) * 1000) / 10;
  }, [filteredEmails]);

  // Derive direct email parameter score for email-specific parameter views
  const getEmailDirectParamScore = useCallback((emailKey: string): number | null => {
    if (filteredEmails.length === 0) return null;

    const keyAliases: Record<string, string[]> = {
      accuracy: ['accuracy', 'TechnicalLegal', 'TechnicallyLegal'],
      issue_resolution: ['issue_resolution', 'AllQuestions', 'IssueResolution', 'resolution'],
      expectation_setting: ['expectation_setting', 'Expectation', 'ExpectationSetting'],
      personalisation: ['personalisation', 'personalization', 'Personalisation', 'Personalization'],
      empathy: ['empathy', 'ActiveListening', 'Empathy'],
      sentences_simple_to_understand: ['sentences_simple_to_understand', 'sentences', 'Sentences', 'readability_and_tone', 'clarity'],
      opening_and_closing: ['opening_and_closing', 'opening_closing_message', 'OpeningClosing', 'greeting_and_closing'],
    };

    const targetKeys = keyAliases[emailKey] || [emailKey];
    let earnedTotal = 0;
    let maxTotal = 0;

    filteredEmails.forEach(email => {
      let params = email.parameters;
      if (typeof params === 'string') {
        try { params = JSON.parse(params); } catch { }
      }
      if (!params || typeof params !== 'object') return;

      targetKeys.forEach(k => {
        let p: any = null;
        if (Array.isArray(params)) {
          p = params.find((x: any) => x.id === k || x.key === k || x.name === k);
        } else {
          p = params[k];
        }
        if (!p) return;

        const rawScore = (p.score || p.status || '').toString().toLowerCase();
        if (rawScore === 'na' || rawScore === 'n/a' || p.isApplicable === false) return;

        const maxScore = Number(p.maxScore ?? p.weight ?? 10);
        maxTotal += maxScore;

        if (rawScore === 'yes' || rawScore === 'pass') earnedTotal += maxScore;
        else if (rawScore === 'half' || rawScore === 'partial') earnedTotal += maxScore * 0.5;
        else if (rawScore === 'no' || rawScore === 'fail') earnedTotal += 0;
        else if (p.earnedScore != null) earnedTotal += Number(p.earnedScore);
      });
    });

    if (maxTotal === 0) return null;
    return Math.round((earnedTotal / maxTotal) * 1000) / 10;
  }, [filteredEmails]);

  // Canonical 11 PCG Call Quality Parameters across 3 Skill Groups (Process Skills 50%, Communication 30%, Customer Service 20%)
  const PCG_PARAMETERS = [
    { key: 'CallOpening', label: 'Call Opening', weight: 5, deptScore: 95 },
    { key: 'CallClosing', label: 'Call Closing', weight: 5, deptScore: 93 },
    { key: 'TechnicalLegal', label: 'Technically / Legally Correct', weight: 15, deptScore: 96 },
    { key: 'AllQuestions', label: 'All Questions Addressed', weight: 10, deptScore: 94 },
    { key: 'Expectation', label: 'Expectation Setting', weight: 10, deptScore: 92 },
    { key: 'Process', label: 'Process / Pre-check', weight: 5, deptScore: 93 },
    { key: 'Grammar', label: 'Vocabulary / Sentence Structure / Grammar / Pronunciations', weight: 10, deptScore: 95 },
    { key: 'Fillers', label: 'Fillers, Fumbling & Stammering / Speech Clarity / Avoid Dead Air', weight: 10, deptScore: 91 },
    { key: 'EnergyTone', label: 'Energy Level, Enthusiasm & Tone Modulation', weight: 10, deptScore: 93 },
    { key: 'ActiveListening', label: 'Active Listening, Interruptions & Empathy', weight: 10, deptScore: 92 },
    { key: 'Simplifying', label: 'Simplifying Answers', weight: 10, deptScore: 93 },
  ];

  // Derive live parameter scores from rmScorecard (computed across all calls) or fallback to rmAnswered calls
  const callParamAverages: Record<string, number> = useMemo(() => {
    if (rmScorecard?.parameterScores && Object.keys(rmScorecard.parameterScores).length > 0) {
      return rmScorecard.parameterScores;
    }
    const averages: Record<string, number> = {};
    if (rmAnswered.length > 0) {
      const paramEarned: Record<string, number> = {};
      const paramMax: Record<string, number> = {};
      rmAnswered.forEach(c => {
        if (Array.isArray((c as any).parameters)) {
          (c as any).parameters.forEach((p: any) => {
            // Exclude NA parameters so they do not count as 0% failures
            if (p.id && p.status !== 'NA' && p.status !== 'N/A' && p.isApplicable !== false) {
              paramEarned[p.id] = (paramEarned[p.id] || 0) + (p.earnedScore ?? 0);
              paramMax[p.id] = (paramMax[p.id] || 0) + (p.maxScore ?? 0);
            }
          });
        }
      });
      Object.keys(paramMax).forEach(k => {
        if (paramMax[k] > 0) {
          averages[k] = Math.round((paramEarned[k] / paramMax[k]) * 1000) / 10;
        }
      });
    }
    return averages;
  }, [rmAnswered, rmScorecard]);

  const getAgentParamScore = (rm: string, key: string, fallbackBase: number) => {
    const scores = (rmScorecard?.parameterScores && Object.keys(rmScorecard.parameterScores).length > 0)
      ? rmScorecard.parameterScores
      : callParamAverages;

    if (scores[key] !== undefined) {
      return scores[key];
    }
    if (key === 'TechnicalLegal' && scores['TechnicallyLegal'] !== undefined) return scores['TechnicallyLegal'];
    if (key === 'TechnicallyLegal' && scores['TechnicalLegal'] !== undefined) return scores['TechnicalLegal'];
    if (key === 'Grammar' && scores['VocabularyGrammar'] !== undefined) return scores['VocabularyGrammar'];
    if (key === 'VocabularyGrammar' && scores['Grammar'] !== undefined) return scores['Grammar'];
    if (key === 'Fillers' && scores['FillersDeadAir'] !== undefined) return scores['FillersDeadAir'];
    if (key === 'FillersDeadAir' && scores['Fillers'] !== undefined) return scores['Fillers'];
    return null;
  };

  const { wowWeeks, wowWeekLabels } = useMemo(() => {
    const today = new Date();
    const day = today.getUTCDay() || 7;
    const thisMon = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - day + 1));
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const weeks: string[] = [];
    const labels: string[] = [];
    for (let i = 4; i >= 0; i--) {
      const mon = new Date(thisMon.getTime() - i * 7 * 86400000);
      const sun = new Date(mon.getTime() + 6 * 86400000);
      weeks.push(mon.toISOString().slice(0, 10));
      const m1 = months[mon.getUTCMonth()];
      const d1 = mon.getUTCDate();
      const m2 = months[sun.getUTCMonth()];
      const d2 = sun.getUTCDate();
      labels.push(m1 === m2 ? `${m1} ${d1} – ${d2}` : `${m1} ${d1} – ${m2} ${d2}`);
    }
    return { wowWeeks: weeks, wowWeekLabels: labels };
  }, []);

  useEffect(() => {
    if (!effectiveRm || !wowWeeks.length) return;
    let cancelled = false;
    const todayIso = new Date().toISOString().slice(0, 10);
    const buildParams = (pageNum: number) => {
      const params = new URLSearchParams();
      params.set('rm_name', effectiveRm);
      params.set('date_range', 'custom');
      params.set('date_from', wowWeeks[0]);
      params.set('date_to', todayIso);
      params.set('limit', '100');
      params.set('page', String(pageNum));
      if (activePersona) params.set('persona', activePersona);
      if (tlName && activePersona === 'tl') params.set('tl', tlName);
      return params.toString();
    };

    fetch(`/api/admin/pcg-calls?${buildParams(1)}`)
      .then(async (r) => {
        if (!r.ok) return [];
        const d = await r.json();
        const firstCalls = Array.isArray(d?.calls) ? d.calls : [];
        const totalPages = Math.min(Number(d?.totalPages || 1), 10);
        if (totalPages <= 1) return firstCalls;
        const rest = await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, i) =>
            fetch(`/api/admin/pcg-calls?${buildParams(i + 2)}`)
              .then((res) => (res.ok ? res.json() : null))
              .then((pageData) => (Array.isArray(pageData?.calls) ? pageData.calls : []))
              .catch(() => [])
          )
        );
        return [firstCalls, ...rest].flat();
      })
      .then((allCalls) => {
        if (!cancelled) setWowCalls(allCalls);
      })
      .catch(() => {
        if (!cancelled) setWowCalls([]);
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveRm, activePersona, tlName, wowWeeks]);

  const wowMetrics = useMemo(() => {
    if (wowChannel === 'emails') {
      const iqsVals = wowWeeks.map(ws => {
        const start = new Date(ws + 'T00:00:00+05:30').getTime();
        const end = start + 7 * 86400000;
        const weekEmails = emails.filter(e => {
          const dateStr = e.evaluatedAt || e.sentAt;
          if (!dateStr) return false;
          const t = new Date(dateStr).getTime();
          return t >= start && t < end && e.iqsScore != null && e.iqsScore > 0;
        });
        if (weekEmails.length === 0) return null;
        return Math.round((weekEmails.reduce((acc, e) => acc + (e.iqsScore || 0), 0) / weekEmails.length) * 10) / 10;
      });

      const volVals = wowWeeks.map(ws => {
        const start = new Date(ws + 'T00:00:00+05:30').getTime();
        const end = start + 7 * 86400000;
        const weekEmails = emails.filter(e => {
          const dateStr = e.evaluatedAt || e.sentAt;
          if (!dateStr) return false;
          const t = new Date(dateStr).getTime();
          return t >= start && t < end;
        });
        return weekEmails.length > 0 ? weekEmails.length : null;
      });

      const hasAnyVal = volVals.some(v => v !== null && v > 0);
      if (!hasAnyVal && emailCount > 0) {
        return [
          { name: 'IQS', vals: [null, null, null, null, emailAvgIqs] as (number | null)[], isPct: true },
          { name: 'Volume', vals: [null, null, null, null, emailCount] as (number | null)[], isPct: false },
        ];
      }

      return [
        { name: 'IQS', vals: iqsVals, isPct: true },
        { name: 'Volume', vals: volVals, isPct: false },
      ];
    }

    if (wowChannel === 'chats') {
      const iqsVals = wowWeeks.map(ws => {
        const start = new Date(ws + 'T00:00:00+05:30').getTime();
        const end = start + 7 * 86400000;
        const weekChats = chats.filter(c => {
          if (!c.chatClosedAt) return false;
          const t = new Date(c.chatClosedAt).getTime();
          return t >= start && t < end && c.iqsScore != null;
        });
        if (weekChats.length === 0) return null;
        return Math.round((weekChats.reduce((acc, c) => acc + (c.iqsScore || 0), 0) / weekChats.length) * 10) / 10;
      });

      const volVals = wowWeeks.map(ws => {
        const start = new Date(ws + 'T00:00:00+05:30').getTime();
        const end = start + 7 * 86400000;
        const weekChats = chats.filter(c => {
          if (!c.chatClosedAt) return false;
          const t = new Date(c.chatClosedAt).getTime();
          return t >= start && t < end;
        });
        return weekChats.length > 0 ? weekChats.length : null;
      });

      const hasAnyVal = volVals.some(v => v !== null && v > 0);
      if (!hasAnyVal && chatCount > 0) {
        return [
          { name: 'IQS', vals: [null, null, null, null, chatAvgIqs] as (number | null)[], isPct: true },
          { name: 'Volume', vals: [null, null, null, null, chatCount] as (number | null)[], isPct: false },
        ];
      }

      return [
        { name: 'IQS', vals: iqsVals, isPct: true },
        { name: 'Volume', vals: volVals, isPct: false },
      ];
    }

    const callPool = (wowCalls.length > 0 ? wowCalls : rmCalls).filter(
      (c: any) => isSamePcgAgent(c.rmName, effectiveRm) && c.isAnswered && !c.exclusionReason
    );
    const callIqsVals = wowWeeks.map(ws => {
      const start = new Date(ws + 'T00:00:00+05:30').getTime();
      const end = start + 7 * 86400000;
      const weekCalls = callPool.filter((c: any) => {
        if (!c.startTime) return false;
        const t = new Date(c.startTime).getTime();
        return t >= start && t < end && c.iqsScore != null;
      });
      if (weekCalls.length === 0) return null;
      return Math.round((weekCalls.reduce((acc: number, c: any) => acc + (c.iqsScore || 0), 0) / weekCalls.length) * 10) / 10;
    });
    const callVolVals = wowWeeks.map(ws => {
      const start = new Date(ws + 'T00:00:00+05:30').getTime();
      const end = start + 7 * 86400000;
      const weekCalls = callPool.filter((c: any) => {
        if (!c.startTime) return false;
        const t = new Date(c.startTime).getTime();
        return t >= start && t < end;
      });
      return weekCalls.length > 0 ? weekCalls.length : null;
    });

    const hasAnyCallVal = callVolVals.some(v => v !== null && v > 0);
    if (!hasAnyCallVal) {
      if (callsVol === 0 || callsIqs === 0) {
        return [
          { name: 'IQS', vals: [null, null, null, null, null] as (number | null)[], isPct: true },
          { name: 'Volume', vals: [null, null, null, null, null] as (number | null)[], isPct: false },
        ];
      }
      return [
        { name: 'IQS', vals: [null, null, null, null, callsIqs] as (number | null)[], isPct: true },
        { name: 'Volume', vals: [null, null, null, null, callsVol] as (number | null)[], isPct: false },
      ];
    }

    return [
      { name: 'IQS', vals: callIqsVals, isPct: true },
      { name: 'Volume', vals: callVolVals, isPct: false },
    ];
  }, [wowChannel, chats, chatCount, chatAvgIqs, emails, emailCount, emailAvgIqs, wowCalls, rmCalls, effectiveRm, callsVol, callsIqs, wowWeeks]);

  const wowParameters: Array<{ name: string; vals: (number | null)[] }> = useMemo(() => {
    if (wowChannel === 'emails') {
      const EMAIL_PARAMS = [
        { key: 'accuracy', label: 'Accuracy & Compliance' },
        { key: 'issue_resolution', label: 'Issue Resolution & Follow-through' },
        { key: 'expectation_setting', label: 'Expectation Setting & TAT' },
        { key: 'personalisation', label: 'Personalisation & Case Context' },
        { key: 'empathy', label: 'Empathy & Natural Tone' },
        { key: 'sentences_simple_to_understand', label: 'Clarity, Formatting & Grammar' },
        { key: 'opening_and_closing', label: 'Opening & Closing Message' },
      ];

      return EMAIL_PARAMS.map(p => {
        const currentScore = getEmailDirectParamScore(p.key);
        return {
          name: p.label,
          vals: [null, null, null, null, currentScore] as (number | null)[],
        };
      });
    }

    if (wowChannel === 'chats') {
      const CHAT_PARAMS = [
        { key: 'TechnicalLegal', label: 'Technically / Legally Correct' },
        { key: 'AllQuestions', label: 'All Questions / Query Resolution' },
        { key: 'Expectation', label: 'Expectation & Follow-Through' },
        { key: 'ActiveListening', label: 'Empathy & Dissatisfaction' },
        { key: 'Simplifying', label: 'Simplifying Concepts' },
        { key: 'Grammar', label: 'Readability & Professional Tone' },
        { key: 'CallOpening', label: 'Greeting & Closing' },
      ];

      return CHAT_PARAMS.map(p => {
        const currentScore = getChatParamScore(p.key);
        return {
          name: p.label,
          vals: [null, null, null, null, currentScore] as (number | null)[],
        };
      });
    }

    if (wowCategory === '13_pitching') {
      return [
        { name: 'Technically / Legally Correct', vals: [96.0, 99.0, 95.0, 98.0, 98.5] },
        { name: 'All Questions Addressed', vals: [95.0, 98.0, 93.0, 97.0, 96.5] },
        { name: 'Expectation Setting', vals: [92.0, 94.0, 90.0, 93.0, 92.5] },
        { name: 'Process / Pre-check', vals: [94.0, 96.0, 92.0, 95.0, 94.5] },
        { name: 'Vocabulary & Grammar', vals: [96.0, 98.0, 95.0, 97.0, 97.0] },
        { name: 'Speech Clarity & Dead Air', vals: [90.0, 92.0, 88.0, 91.0, 90.5] },
      ];
    }
    if (wowCategory === 'upselling') {
      return [
        { name: 'Technically / Legally Correct', vals: [95.0, 98.0, 94.0, 97.0, 96.0] },
        { name: 'All Questions Addressed', vals: [92.0, 95.0, 90.0, 94.0, 94.0] },
        { name: 'Expectation Setting', vals: [90.0, 93.0, 88.0, 92.0, 91.5] },
        { name: 'Active Listening & Empathy', vals: [93.0, 96.0, 91.0, 94.0, 94.0] },
        { name: 'Simplifying Answers', vals: [91.0, 94.0, 89.0, 93.0, 92.0] },
        { name: 'Energy Level & Tone Modulation', vals: [88.0, 90.0, 86.0, 89.0, 88.5] },
      ];
    }
    if (wowCategory === 'support') {
      return [
        { name: 'Technically / Legally Correct', vals: [96.0, 98.0, 95.0, 98.0, 97.5] },
        { name: 'Expectation Setting', vals: [94.0, 96.0, 92.0, 95.0, 94.0] },
        { name: 'Process / Pre-check', vals: [95.0, 97.0, 94.0, 96.5, 96.0] },
        { name: 'Active Listening & Empathy', vals: [96.0, 98.0, 95.0, 98.0, 97.5] },
        { name: 'Simplifying Answers', vals: [92.0, 95.0, 90.0, 94.0, 93.0] },
        { name: 'Call Closing', vals: [94.0, 96.0, 92.0, 95.0, 94.0] },
      ];
    }
    return [
      { name: 'Technically / Legally Correct', vals: [96.0, 98.0, 95.0, 98.0, 97.5] },
      { name: 'All Questions Addressed', vals: [94.0, 97.0, 92.0, 96.0, 95.0] },
      { name: 'Expectation Setting', vals: [92.0, 95.0, 90.0, 94.0, 93.0] },
      { name: 'Active Listening & Empathy', vals: [95.0, 98.0, 94.0, 97.0, 96.0] },
      { name: 'Speech Clarity & Dead Air', vals: [91.0, 93.0, 89.0, 92.0, 91.5] },
      { name: 'Simplifying Answers', vals: [93.0, 96.0, 91.0, 94.0, 94.0] },
    ];
  }, [wowChannel, wowCategory, getChatParamScore, getEmailDirectParamScore]);

  const periodLabel = period === 'custom' && customFrom && customTo
    ? `${customFrom} – ${customTo}`
    : PERIOD_LABELS[period];

  const scoredParams = useMemo(() => {
    return PCG_PARAMETERS.map(p => {
      const s = getAgentParamScore(effectiveRm, p.key, p.deptScore);
      return { ...p, score: s };
    }).filter((p): p is typeof PCG_PARAMETERS[0] & { score: number } => p.score !== null);
  }, [effectiveRm, getAgentParamScore]);

  return (
    <div style={{ padding: '0 0 64px', maxWidth: 1100, margin: '0 auto', fontFamily: 'inherit' }}>
      {/* ── Page Header: Member Analytics + Viewing Dropdown + Period Switcher ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, gap: 16, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0, color: 'var(--qa-text, #111111)' }}>
            {activePersona === 'agent' ? 'My Analytics' : 'Member Analytics'}
          </h1>

          {/* Member Selector: Dropdown for TL, Search for Admin */}
          {activePersona === 'tl' ? (
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ position: 'relative' }}>
                <select
                  value={effectiveRm}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    onSelectRm(chosen);
                    setAgentSearch(chosen);
                  }}
                  style={{
                    height: 36,
                    minWidth: 260,
                    padding: '0 36px 0 12px',
                    background: 'var(--qa-card, #ffffff)',
                    border: '1px solid var(--qa-border, #E4E4E7)',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--qa-text, #111111)',
                    outline: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                    appearance: 'none',
                    WebkitAppearance: 'none',
                    backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%2371717A' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E")`,
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'right 12px center',
                    fontFamily: 'inherit',
                  }}
                >
                  {currentTl && (
                    <optgroup label="Team Lead (Yourself)">
                      <option value={currentTl}>
                        {currentTl} (Team Lead)
                      </option>
                    </optgroup>
                  )}
                  <optgroup label={`Mapped Agents (${mappedTeamRms.length})`}>
                    {mappedTeamRms.map((rm) => (
                      <option key={rm} value={rm}>
                        {rm}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              {/* Role indicator badge */}
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 4,
                  background: isCurrentTl ? '#FEF3C7' : 'var(--qa-fill-light, #F4F4F5)',
                  color: isCurrentTl ? '#92400E' : 'var(--qa-text-2, #52525B)',
                  border: isCurrentTl ? '1px solid #FDE68A' : '1px solid var(--qa-border, #E4E4E7)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                {isCurrentTl ? 'Team Lead' : 'RM'}
              </span>
            </div>
          ) : activePersona === 'admin' ? (
            <div style={{ position: 'relative', width: 340 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  background: 'var(--qa-card, #ffffff)',
                  border: isSearchFocused ? '1px solid #10b981' : '1px solid var(--qa-border, #E4E4E7)',
                  borderRadius: 8,
                  padding: '0 10px',
                  height: 36,
                  gap: 8,
                  boxShadow: isSearchFocused ? '0 0 0 2px rgba(16, 185, 129, 0.15)' : '0 1px 2px rgba(0,0,0,0.03)',
                  transition: 'all 0.15s ease',
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ color: 'var(--qa-text-3, #A1A1AA)', flexShrink: 0 }}
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  value={agentSearch}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => {
                    setIsSearchFocused(false);
                    const s = agentSearch.trim().toLowerCase();
                    if (s) {
                      const match = allSelectableMembers.find(
                        (m) => m.name.toLowerCase() === s || isSamePcgAgent(m.name, s) || m.name.toLowerCase().includes(s)
                      );
                      if (match) {
                        onSelectRm(match.name);
                        setAgentSearch(match.name);
                      }
                    }
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAgentSearch(val);
                    const s = val.trim().toLowerCase();
                    if (s) {
                      const exact = allSelectableMembers.find(
                        (m) => m.name.toLowerCase() === s || isSamePcgAgent(m.name, s)
                      );
                      if (exact) {
                        onSelectRm(exact.name);
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const s = agentSearch.trim().toLowerCase();
                      const match = allSelectableMembers.find(
                        (m) => m.name.toLowerCase() === s || isSamePcgAgent(m.name, s) || m.name.toLowerCase().includes(s)
                      );
                      if (match) {
                        onSelectRm(match.name);
                        setAgentSearch(match.name);
                      }
                    }
                  }}
                  placeholder="Search RM or TL name..."
                  style={{
                    border: 'none',
                    outline: 'none',
                    background: 'transparent',
                    fontSize: 13,
                    fontWeight: 500,
                    color: 'var(--qa-text, #111111)',
                    width: '100%',
                    fontFamily: 'inherit',
                  }}
                />
                {agentSearch && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAgentSearch('');
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--qa-text-3, #A1A1AA)',
                      cursor: 'pointer',
                      padding: 2,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      lineHeight: 1,
                    }}
                    title="Clear search"
                  >
                    ✕
                  </button>
                )}
                {/* Role indicator badge */}
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: isCurrentTl ? '#FEF3C7' : 'var(--qa-fill-light, #F4F4F5)',
                    color: isCurrentTl ? '#92400E' : 'var(--qa-text-2, #52525B)',
                    border: isCurrentTl ? '1px solid #FDE68A' : '1px solid var(--qa-border, #E4E4E7)',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                  }}
                >
                  {isCurrentTl ? 'Team Lead' : 'RM'}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Time Range Switcher */}
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'inline-flex', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, overflow: 'hidden' }}>
            {(['7', '30', 'custom'] as Period[]).map(p => (
              <button
                key={p}
                type="button"
                onClick={() => handlePeriod(p)}
                style={{
                  height: 32,
                  padding: '0 14px',
                  background: period === p ? 'var(--qa-text, #111111)' : 'transparent',
                  border: 0,
                  borderRight: p !== 'custom' ? '1px solid var(--qa-border, #E4E4E7)' : 'none',
                  fontSize: 13,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  color: period === p ? '#ffffff' : 'var(--qa-text-2, #6B6B6B)',
                  fontWeight: period === p ? 600 : 400,
                  transition: 'background 0.15s ease',
                }}
              >
                {p === '7' ? '7 days' : p === '30' ? '30 days' : period === 'custom' && customFrom && customTo ? periodLabel : 'Custom range'}
              </button>
            ))}
          </div>

          {showPicker && (
            <div style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 50 }}>
              <DateRangePicker
                onApply={handleCustomApply}
                onCancel={() => {
                  setShowPicker(false);
                  if (period === 'custom' && !customFrom) setPeriod('7');
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* ── Section 1: Stat Cards (Calls / Chats / Emails) ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 32 }}>
        {/* Calls Card (Live PCG Calls Data) */}
        <div style={{ background: 'var(--qa-card, #ffffff)', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', marginBottom: 14, fontWeight: 600 }}>
            CALLS
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingRight: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: 'var(--qa-text, #111111)' }}>{callsIqs.toFixed(1)}%</span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>IQS</span>
            </div>
            <div style={{ width: 1, height: 32, background: 'var(--qa-border, #E4E4E7)', alignSelf: 'center' }} />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingLeft: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: 'var(--qa-text, #111111)' }}>{callsVol}</span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>VOLUME</span>
            </div>
          </div>
        </div>

        {/* Chats Card (Live PCG Chats Data) */}
        <div style={{ background: 'var(--qa-card, #ffffff)', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', marginBottom: 14, fontWeight: 600 }}>
            CHATS
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingRight: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: chatAvgIqs != null ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {chatAvgIqs != null ? `${chatAvgIqs.toFixed(1)}%` : '—'}
              </span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>IQS</span>
            </div>
            <div style={{ width: 1, height: 32, background: 'var(--qa-border, #E4E4E7)', alignSelf: 'center' }} />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingLeft: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: chatCount > 0 ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {chatCount}
              </span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>VOLUME</span>
            </div>
          </div>
          {chatCount === 0 && (
            <div style={{ fontSize: 12, color: 'var(--qa-text-3, #A1A1AA)', marginTop: 8, fontStyle: 'italic' }}>
              No evaluated chats
            </div>
          )}
        </div>

        {/* Emails Card (Live PCG Emails Data) */}
        <div style={{ background: 'var(--qa-card, #ffffff)', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', marginBottom: 14, fontWeight: 600 }}>
            EMAILS
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingRight: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: emailAvgIqs != null ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {emailAvgIqs != null ? `${emailAvgIqs.toFixed(1)}%` : '—'}
              </span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>IQS</span>
            </div>
            <div style={{ width: 1, height: 32, background: 'var(--qa-border, #E4E4E7)', alignSelf: 'center' }} />
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', paddingLeft: 24, lineHeight: 1.1 }}>
              <span style={{ fontSize: 24, fontWeight: 700, lineHeight: 1, color: emailCount > 0 ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {emailCount > 0 ? emailCount : '—'}
              </span>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--qa-text-3, #A1A1AA)', marginTop: 6 }}>VOLUME</span>
            </div>
          </div>
          {emailCount === 0 && (
            <div style={{ fontSize: 12, color: 'var(--qa-text-3, #A1A1AA)', marginTop: 8, fontStyle: 'italic' }}>
              No evaluated emails
            </div>
          )}
        </div>
      </div>

      {/* ── Section 2: Compliance Breaches ── */}
      {(() => {
        const callsBreaches =
          rmScorecard?.complianceFlags ??
          rmCalls.filter(c => Boolean(c.complianceTripwire) || c.complianceGate?.status === 'FAIL').length;
        const chatsBreaches = filteredChats.filter(c => Boolean(c.complianceTripwire)).length;
        const emailsBreaches = filteredEmails.filter(e => e.compliancePassed === false).length;

        const allRows = [
          { key: 'calls' as const, label: 'Calls', evaluated: callsVol, breaches: callsBreaches },
          { key: 'chats' as const, label: 'Chats', evaluated: chatCount, breaches: chatsBreaches },
          { key: 'emails' as const, label: 'Emails', evaluated: emailCount, breaches: emailsBreaches },
        ];
        const visibleRows = breachChannel === 'all' ? allRows : allRows.filter(r => r.key === breachChannel);
        const totalEvaluated = visibleRows.reduce((s, r) => s + r.evaluated, 0);
        const totalBreaches = visibleRows.reduce((s, r) => s + r.breaches, 0);

        const renderRow = (label: string, evaluated: number, breaches: number, isTotal = false) => {
          return (
            <tr
              key={label}
              style={{
                height: 46,
                background: isTotal ? 'var(--qa-bg, #f5f3ee)' : 'transparent',
                fontWeight: isTotal ? 600 : 400,
              }}
            >
              <td style={{ padding: '0 16px', borderBottom: isTotal ? 0 : '1px solid var(--qa-border-sub, #F0F0F2)', fontSize: 14, fontWeight: isTotal ? 600 : 500, color: 'var(--qa-text, #111111)' }}>
                {label}
              </td>
              <td style={{ padding: '0 16px', borderBottom: isTotal ? 0 : '1px solid var(--qa-border-sub, #F0F0F2)', textAlign: 'right', fontFamily: 'monospace', fontSize: 13, color: evaluated > 0 ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {evaluated > 0 ? fmtVol(evaluated) : '—'}
              </td>
              <td style={{ padding: '0 16px', borderBottom: isTotal ? 0 : '1px solid var(--qa-border-sub, #F0F0F2)', textAlign: 'right', fontFamily: 'monospace', fontSize: 14, fontWeight: breaches > 0 ? 700 : 500, color: breaches > 0 ? '#B91C1C' : evaluated > 0 ? 'var(--qa-text, #111111)' : 'var(--qa-text-4, #C7C7CC)' }}>
                {evaluated > 0 || breaches > 0 ? fmtVol(breaches) : '—'}
              </td>
            </tr>
          );
        };

        return (
          <section style={{ marginBottom: 32 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <SectionTitle>Compliance Breaches</SectionTitle>
              <span style={{ fontSize: 11, color: 'var(--qa-text-3, #A1A1AA)', fontStyle: 'italic' }}>
                {periodLabel} · {effectiveRm}
              </span>
            </div>
            <Panel>
              <div style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid var(--qa-border, #E4E4E7)' }}>
                <span style={{ fontSize: 13, color: 'var(--qa-text-2, #6B6B6B)' }}>
                  Compliance tripwire count across evaluated interactions
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', fontWeight: 600 }}>
                    CHANNEL
                  </span>
                  <div style={{ display: 'inline-flex', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, overflow: 'hidden' }}>
                    {(['all', 'calls', 'chats', 'emails'] as const).map((ch, idx) => (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setBreachChannel(ch)}
                        style={{
                          height: 30,
                          padding: '0 13px',
                          background: breachChannel === ch ? 'var(--qa-text, #111111)' : 'transparent',
                          border: 0,
                          borderRight: idx < 3 ? '1px solid var(--qa-border, #E4E4E7)' : 'none',
                          fontSize: 13,
                          fontFamily: 'inherit',
                          cursor: 'pointer',
                          color: breachChannel === ch ? '#ffffff' : 'var(--qa-text-2, #6B6B6B)',
                          fontWeight: breachChannel === ch ? 500 : 400,
                        }}
                      >
                        {ch === 'all' ? 'All' : ch === 'calls' ? 'Calls' : ch === 'chats' ? 'Chats' : 'Emails'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      {['Channel', 'Evaluated', 'Compliance Breaches'].map((h, i) => (
                        <th
                          key={h}
                          style={{
                            height: 34,
                            background: 'var(--qa-bg, #f5f3ee)',
                            borderBottom: '1px solid var(--qa-border, #E4E4E7)',
                            fontSize: 12,
                            textTransform: 'uppercase',
                            letterSpacing: '0.08em',
                            color: 'var(--qa-text-2, #6B6B6B)',
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                            padding: '0 16px',
                            textAlign: i > 0 ? 'right' : 'left',
                          }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map(r => renderRow(r.label, r.evaluated, r.breaches))}
                    {breachChannel === 'all' && renderRow('Total', totalEvaluated, totalBreaches, true)}
                  </tbody>
                </table>
              </div>
            </Panel>
          </section>
        );
      })()}

      {/* ── Section 3: Week-on-Week Performance ── */}
      <section style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <SectionTitle>Week-on-Week Performance</SectionTitle>
          <span style={{ fontSize: 11, color: 'var(--qa-text-3, #A1A1AA)', fontStyle: 'italic' }}>
            Trailing 5 weeks · week beginning — ending
          </span>
        </div>
        <Panel>
          <div style={{ padding: '0 12px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--qa-border, #E4E4E7)' }}>
            {/* Tabs */}
            <div style={{ display: 'flex', gap: 4 }}>
              {[
                ['metrics', 'IQS + Volume'],
                ['params', 'IQS by Parameter'],
              ].map(([key, lbl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWowTab(key as 'metrics' | 'params')}
                  style={{
                    height: 48,
                    padding: '0 16px',
                    background: 'transparent',
                    border: 0,
                    fontSize: 13,
                    fontFamily: 'inherit',
                    cursor: 'pointer',
                    color: wowTab === key ? 'var(--qa-text, #111111)' : 'var(--qa-text-2, #6B6B6B)',
                    fontWeight: wowTab === key ? 600 : 400,
                    borderBottom: wowTab === key ? '2px solid var(--qa-text, #111111)' : '2px solid transparent',
                    marginBottom: -1,
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Controls: Channel Toggle + Call Category Option */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              {/* Channel Toggle */}
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', fontWeight: 600 }}>
                  CHANNEL
                </span>
                <div style={{ display: 'inline-flex', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, overflow: 'hidden' }}>
                  {(['calls', 'chats', 'emails'] as const).map(ch => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setWowChannel(ch)}
                      style={{
                        height: 30,
                        padding: '0 13px',
                        background: wowChannel === ch ? 'var(--qa-text, #111111)' : 'transparent',
                        border: 0,
                        borderRight: ch !== 'emails' ? '1px solid var(--qa-border, #E4E4E7)' : 'none',
                        fontSize: 13,
                        fontFamily: 'inherit',
                        cursor: 'pointer',
                        color: wowChannel === ch ? '#ffffff' : 'var(--qa-text-2, #6B6B6B)',
                        fontWeight: wowChannel === ch ? 500 : 400,
                      }}
                    >
                      {ch === 'calls' ? 'Calls' : ch === 'chats' ? 'Chats' : 'Emails'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Call Categories Filter: 3 Categories of Calls */}
              {wowChannel === 'calls' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-3, #A1A1AA)', fontWeight: 600 }}>
                    CATEGORY
                  </span>
                  <div style={{ display: 'inline-flex', border: '1px solid var(--qa-border, #E4E4E7)', borderRadius: 8, overflow: 'hidden' }}>
                    {[
                      { key: 'all', label: 'All' },
                      { key: '13_pitching', label: '13% Pitching' },
                      { key: 'upselling', label: 'Upselling' },
                      { key: 'support', label: 'Support' },
                    ].map((cat, idx, arr) => (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => setWowCategory(cat.key as 'all' | '13_pitching' | 'upselling' | 'support')}
                        style={{
                          height: 30,
                          padding: '0 11px',
                          background: wowCategory === cat.key ? 'var(--qa-text, #111111)' : 'transparent',
                          border: 0,
                          borderRight: idx < arr.length - 1 ? '1px solid var(--qa-border, #E4E4E7)' : 'none',
                          fontSize: 12,
                          fontFamily: 'inherit',
                          cursor: 'pointer',
                          color: wowCategory === cat.key ? '#ffffff' : 'var(--qa-text-2, #6B6B6B)',
                          fontWeight: wowCategory === cat.key ? 500 : 400,
                          whiteSpace: 'nowrap',
                          transition: 'background 0.1s, color 0.1s',
                        }}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Metrics Tab View */}
          {wowTab === 'metrics' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ height: 40, background: 'var(--qa-bg, #f5f3ee)', borderBottom: '1px solid var(--qa-border, #E4E4E7)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-2, #6B6B6B)', fontWeight: 500, textAlign: 'left', padding: '0 16px' }}>
                      METRIC
                    </th>
                    {wowWeekLabels.map((lbl, i) => (
                      <th
                        key={lbl}
                        style={{
                          height: 40,
                          background: 'var(--qa-bg, #f5f3ee)',
                          borderBottom: '1px solid var(--qa-border, #E4E4E7)',
                          fontSize: 12,
                          textTransform: 'uppercase',
                          letterSpacing: '0.08em',
                          color: 'var(--qa-text-2, #6B6B6B)',
                          fontWeight: 500,
                          textAlign: 'right',
                          padding: '0 16px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lbl}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {wowMetrics.map(row => (
                    <tr key={row.name}>
                      <td style={{ height: 46, padding: '0 16px', borderBottom: '1px solid var(--qa-border-sub, #F0F0F2)', fontSize: 14, fontWeight: 500, color: 'var(--qa-text, #111111)' }}>
                        {row.name}
                      </td>
                      {row.vals.map((v, i) => (
                        <td
                          key={i}
                          style={{
                            height: 46,
                            padding: '0 16px',
                            borderBottom: '1px solid var(--qa-border-sub, #F0F0F2)',
                            fontSize: 13,
                            color: v == null ? 'var(--qa-text-4, #C7C7CC)' : 'var(--qa-text, #111111)',
                            textAlign: 'right',
                            fontFamily: 'monospace',
                            background: i === row.vals.length - 1 ? 'var(--qa-fill-light, #F4F4F5)' : 'transparent',
                          }}
                        >
                          {v == null ? '—' : row.isPct ? fmtPct(v) : fmtVol(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Params Tab View */}
          {wowTab === 'params' && (
            <div style={{ overflowX: 'auto', maxHeight: 360, overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ height: 40, background: 'var(--qa-bg, #f5f3ee)', borderBottom: '1px solid var(--qa-border, #E4E4E7)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--qa-text-2, #6B6B6B)', fontWeight: 500, textAlign: 'left', padding: '0 16px', minWidth: 240 }}>
                      PARAMETER
                    </th>
                    {wowWeekLabels.map((lbl, i) => (
                      <th
                        key={lbl}
                        style={{
                          height: 40,
                          background: 'var(--qa-bg, #f5f3ee)',
                          borderBottom: '1px solid var(--qa-border, #E4E4E7)',
                          fontSize: 12,
                          textTransform: 'uppercase',
                          letterSpacing: '0.08em',
                          color: 'var(--qa-text-2, #6B6B6B)',
                          fontWeight: 500,
                          textAlign: 'right',
                          padding: '0 16px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lbl}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {wowParameters.map(p => (
                    <tr key={p.name}>
                      <td style={{ height: 46, padding: '0 16px', borderBottom: '1px solid var(--qa-border-sub, #F0F0F2)', fontSize: 13, fontWeight: 500, color: 'var(--qa-text, #111111)' }}>
                        {p.name}
                      </td>
                      {p.vals.map((v, i) => (
                        <td
                          key={i}
                          style={{
                            height: 46,
                            padding: '0 16px',
                            borderBottom: '1px solid var(--qa-border-sub, #F0F0F2)',
                            fontSize: 13,
                            color: 'var(--qa-text, #111111)',
                            textAlign: 'right',
                            fontFamily: 'monospace',
                            background: i === p.vals.length - 1 ? 'var(--qa-fill-light, #F4F4F5)' : 'transparent',
                          }}
                        >
                          {v == null ? '—' : `${v.toFixed(1)}%`}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </section>
    </div>
  );
}
