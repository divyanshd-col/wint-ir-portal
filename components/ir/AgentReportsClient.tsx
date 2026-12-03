'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

const StarIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

interface ReportComment {
  id: string;
  targetKey: string; // e.g. "general", "theme:0", "evidence:103929", "csat"
  text: string;
  highlighted: boolean;
  createdAt: string;
}

interface Report {
  id: string;
  agent_id: number;
  week_start: string;
  week_end: string;
  status: string;
  generated: any; // The GeneratedScorecard JSON
  comments: ReportComment[];
  viewed_at: string | null;
  generated_at: string;
  agent_name?: string;
}

interface Props {
  agentName: string;
  role?: string; // Passed from TL view if viewing an agent's report
  userId?: string;
}

export default function AgentReportsClient({ agentName, role = 'agent' }: Props) {
  const [reports, setReports] = useState<Report[]>([]);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Comment Modal/Form State
  const [commentTarget, setCommentTarget] = useState<{ key: string; label: string } | null>(null);
  const [commentText, setCommentText] = useState('');
  const [isHighlighted, setIsHighlighted] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);

  // Copy Feedback State
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Collapsible Evidence Sections & Pagination (10 per page)
  const [expandedEvidenceSections, setExpandedEvidenceSections] = useState<Record<string, boolean>>({});
  const [evidencePages, setEvidencePages] = useState<Record<string, number>>({});
  const toggleEvidenceSection = (key: string) => {
    setExpandedEvidenceSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const setEvidencePage = (key: string, page: number) => {
    setEvidencePages((prev) => ({ ...prev, [key]: page }));
  };

  const searchParams = useSearchParams();
  const urlAgentParam = searchParams?.get('agent')?.trim() || '';

  // Search Filter State
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAgentFilter, setSelectedAgentFilter] = useState(() => urlAgentParam || 'all');
  const [selectedWeekFilter, setSelectedWeekFilter] = useState('all');
  const [latestSystemWeek, setLatestSystemWeek] = useState<string | null>(null);

  useEffect(() => {
    if (urlAgentParam) {
      setSelectedAgentFilter(urlAgentParam);
      if (reports && reports.length > 0) {
        const match = reports.find((r: any) => r.agent_name?.toLowerCase().trim() === urlAgentParam.toLowerCase());
        if (match) {
          setActiveReportId(match.id);
        }
      }
    }
  }, [urlAgentParam, reports]);

  const fetchReports = async () => {
    try {
      const res = await fetch('/api/ir/reports');
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to fetch reports.');
      }
      const data = await res.json();
      setReports(data.reports || []);
      setLatestSystemWeek(data.latestSystemWeek || null);
      if (data.reports && data.reports.length > 0) {
        const urlAgent = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('agent') : null;
        if (urlAgent) {
          const match = data.reports.find((r: any) => r.agent_name?.toLowerCase() === urlAgent.toLowerCase());
          if (match) {
            setActiveReportId(match.id);
            setSelectedAgentFilter(match.agent_name);
          } else {
            setActiveReportId(data.reports[0].id);
          }
        } else if (!activeReportId) {
          setActiveReportId(data.reports[0].id);
        }
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReports();
  }, []);

  const activeReport = reports.find(r => r.id === activeReportId);

  // Mark as read when report is opened
  useEffect(() => {
    if (activeReport && !activeReport.viewed_at && role === 'agent') {
      fetch('/api/ir/reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId: activeReport.id })
      })
        .then(res => {
          if (res.ok) {
            // Update local status
            setReports(prev => prev.map(r => r.id === activeReport.id ? { ...r, viewed_at: new Date().toISOString() } : r));
          }
        })
        .catch(err => console.error('Failed to mark report as read:', err));
    }
  }, [activeReportId, role]);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(text);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleOpenComment = (targetKey: string, label: string, existing?: ReportComment) => {
    // Only agents can edit/add comments
    if (role !== 'agent') return;
    setCommentTarget({ key: targetKey, label });
    if (existing) {
      setCommentText(existing.text);
      setIsHighlighted(existing.highlighted);
      setEditingCommentId(existing.id);
    } else {
      setCommentText('');
      setIsHighlighted(false);
      setEditingCommentId(null);
    }
  };

  const handleSaveComment = async () => {
    if (!activeReport || !commentTarget) return;

    let updatedComments = [...(activeReport.comments || [])];

    if (editingCommentId) {
      // Edit existing
      updatedComments = updatedComments.map(c => c.id === editingCommentId ? {
        ...c,
        text: commentText,
        highlighted: isHighlighted,
      } : c);
    } else {
      // Add new
      const newComment: ReportComment = {
        id: Math.random().toString(36).substring(2, 9),
        targetKey: commentTarget.key,
        text: commentText,
        highlighted: isHighlighted,
        createdAt: new Date().toISOString()
      };
      updatedComments.push(newComment);
    }

    try {
      const res = await fetch('/api/ir/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: activeReport.id,
          comments: updatedComments
        })
      });

      if (!res.ok) {
        throw new Error('Failed to save comment.');
      }

      // Update local state
      setReports(prev => prev.map(r => r.id === activeReport.id ? { ...r, comments: updatedComments } : r));
      setCommentTarget(null);
      setCommentText('');
      setIsHighlighted(false);
      setEditingCommentId(null);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!activeReport || !window.confirm('Are you sure you want to delete this note?')) return;

    const updatedComments = (activeReport.comments || []).filter(c => c.id !== commentId);

    try {
      const res = await fetch('/api/ir/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: activeReport.id,
          comments: updatedComments
        })
      });

      if (!res.ok) {
        throw new Error('Failed to delete comment.');
      }

      setReports(prev => prev.map(r => r.id === activeReport.id ? { ...r, comments: updatedComments } : r));
    } catch (err: any) {
      alert(err.message);
    }
  };

  const formatDate = (dateStr: string) => {
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
    return new Date(dateStr).toLocaleDateString('en-US', options);
  };

  if (loading) {
    return (
      <div className="flex h-[80vh] items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-indigo-600"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-lg">
          <p className="font-semibold">Error Loading Reports</p>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (reports.length === 0) {
    return (
      <div className="flex flex-col h-[70vh] items-center justify-center p-6 text-center bg-gray-50">
        <svg className="w-16 h-16 text-gray-300 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2z" />
        </svg>
        <h3 className="text-lg font-bold text-gray-800">No Scorecards Available</h3>
        <p className="text-gray-500 mt-2 max-w-md font-medium text-sm leading-relaxed">
          No scorecard was generated for <strong>{agentName}</strong> because you did not handle any evaluated chats in the recent evaluation periods.
        </p>
      </div>
    );
  }

  const uniqueAgents = Array.from(new Set(reports.map(r => r.agent_name).filter(Boolean))) as string[];

  // Build unique list of weeks sorted descending
  const uniqueWeeksMap = new Map<string, string>();
  reports.forEach(r => {
    if (r.week_start && !uniqueWeeksMap.has(r.week_start)) {
      uniqueWeeksMap.set(r.week_start, `${formatDate(r.week_start)} - ${formatDate(r.week_end)}`);
    }
  });
  const uniqueWeeks = Array.from(uniqueWeeksMap.entries()).sort((a, b) => b[0].localeCompare(a[0]));

  const filteredReports = reports.filter(r => {
    const weekRange = `${formatDate(r.week_start)} - ${formatDate(r.week_end)}`.toLowerCase();
    const agentMatch = role !== 'agent' && r.agent_name ? r.agent_name.toLowerCase().includes(searchTerm.toLowerCase()) : true;
    const agentFilterMatch = selectedAgentFilter === 'all' || r.agent_name === selectedAgentFilter;
    const weekFilterMatch = selectedWeekFilter === 'all' || r.week_start === selectedWeekFilter;
    return (weekRange.includes(searchTerm.toLowerCase()) || agentMatch) && agentFilterMatch && weekFilterMatch;
  });

  const isBrowsingHistory = selectedWeekFilter !== 'all' || searchTerm.trim() !== '';
  const visibleSidebarReports = !isBrowsingHistory
    ? (() => {
        if (role === 'agent' || selectedAgentFilter !== 'all') {
          return filteredReports.slice(0, 1);
        }
        const seen = new Set<string>();
        return filteredReports.filter(r => {
          const key = String(r.agent_id || r.agent_name || r.id);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      })()
    : filteredReports;

  // Check if there is a missing report alert to display
  let missingWeekAlert = null;
  if (latestSystemWeek) {
    const targetAgentName = role === 'agent' ? agentName : (selectedAgentFilter !== 'all' ? selectedAgentFilter : null);

    if (targetAgentName) {
      const hasLatestReport = reports.some(r => {
        const isLatestWeek = r.week_start === latestSystemWeek;
        const matchesAgent = role === 'agent' || r.agent_name === targetAgentName;
        return isLatestWeek && matchesAgent;
      });

      if (!hasLatestReport) {
        const start = new Date(latestSystemWeek);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        const weekRangeLabel = `${formatDate(start.toISOString())} - ${formatDate(end.toISOString())}`;

        missingWeekAlert = {
          weekRange: weekRangeLabel,
          agent: targetAgentName
        };
      }
    }
  }

  const scorecard = activeReport?.generated;
  const numbers = scorecard?.numbers;

  return (
    <div className="flex h-[calc(var(--vh100)_-_64px)] overflow-hidden bg-[#F7F7F8]">
      {/* Sidebar List */}
      <aside className="w-72 border-r border-[#E4E4E7] bg-white flex flex-col overflow-y-auto">
        <div className="p-4 border-b border-[#E4E4E7] bg-gray-50 flex items-center justify-between">
          <span className="font-bold text-gray-800 text-sm tracking-wide uppercase">Scorecard History</span>
        </div>

        {/* Agents Dropdown Filter (Admin/TL View) */}
        {role !== 'agent' && uniqueAgents.length > 0 && (
          <div className="p-2 border-b border-[#E4E4E7] bg-white">
            <select
              value={selectedAgentFilter}
              onChange={(e) => setSelectedAgentFilter(e.target.value)}
              className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 font-semibold bg-gray-50 text-gray-700 cursor-pointer"
            >
              <option value="all">All Agents</option>
              {uniqueAgents.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
        )}

        {/* Week Dropdown Filter */}
        {uniqueWeeks.length > 0 && (
          <div className="p-2 border-b border-[#E4E4E7] bg-white">
            <select
              value={selectedWeekFilter}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedWeekFilter(val);
                if (val !== 'all') {
                  const match = reports.find(r => r.week_start === val && (selectedAgentFilter === 'all' || r.agent_name === selectedAgentFilter));
                  if (match) setActiveReportId(match.id);
                } else if (reports[0]) {
                  setActiveReportId(reports[0].id);
                }
              }}
              className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 font-semibold bg-gray-50 text-gray-700 cursor-pointer"
            >
              <option value="all">Latest Week</option>
              {uniqueWeeks.map(([weekStart, label]) => (
                <option key={weekStart} value={weekStart}>{label}</option>
              ))}
            </select>
          </div>
        )}

        {/* Search Input */}
        <div className="p-2 border-b border-[#E4E4E7] bg-white">
          <input
            type="text"
            placeholder={role === 'agent' ? "Search by date (e.g. Jul, 2026)..." : "Search by name or date..."}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 font-medium bg-gray-50 hover:bg-gray-100/50 transition-all text-gray-700 placeholder-gray-400"
          />
        </div>

        <nav className="flex-1 p-2 space-y-1">
          {visibleSidebarReports.length === 0 ? (
            <div className="text-center py-8 text-xs text-gray-400 font-medium">
              No matching scorecards found.
            </div>
          ) : (
            visibleSidebarReports.map((r) => {
              const isSelected = r.id === activeReportId;
              const isUnread = !r.viewed_at;
              const weekRange = `${formatDate(r.week_start)} - ${formatDate(r.week_end)}`;
              const score = r.generated?.unified?.blendedAvgScore ?? r.generated?.numbers?.averageScore;

              return (
                <button
                  key={r.id}
                  onClick={() => setActiveReportId(r.id)}
                  className={`w-full text-left p-3 rounded-lg transition-all duration-200 flex items-center justify-between group border ${isSelected
                      ? 'bg-[var(--accent-weak)] border-[var(--accent-weak)] shadow-sm'
                      : 'hover:bg-[var(--qa-fill-light)] border-transparent'
                    }`}
                >
                  <div className="truncate flex-1 pr-2">
                    <div className="flex items-center gap-1.5">
                      {role !== 'agent' && r.agent_name && (
                        <span className={`font-semibold text-xs block truncate ${isSelected ? 'text-[var(--accent-active)]' : 'text-[var(--qa-text)]'}`}>
                          {r.agent_name}
                        </span>
                      )}
                      {isUnread && role === 'agent' && (
                        <span className="w-2 height-2 min-w-[8px] h-2 rounded-full bg-[var(--accent)] inline-block animate-pulse" title="New unread report" />
                      )}
                    </div>
                    <span className="text-xs text-[var(--qa-text-3)] font-medium block mt-0.5 truncate">{weekRange}</span>
                  </div>
                  {score !== null && score !== undefined && (
                    <span className={`text-sm font-bold font-mono px-2 py-0.5 rounded-md bg-transparent border border-[var(--qa-border)] ${score >= 85
                        ? 'text-[var(--pass)]'
                        : score >= 70
                          ? 'text-[var(--color-text-warning)]'
                          : 'text-[var(--fail)]'
                      }`}>
                      {score}%
                    </span>
                  )}
                </button>
              );
            })
          )}
        </nav>
      </aside>

      {/* Main Scorecard View */}
      <main className="flex-1 overflow-y-auto p-8 relative">
        {missingWeekAlert && (
          <div className="max-w-4xl mx-auto mb-6 bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-xl flex items-start gap-3 shadow-sm animate-fade-in">
            <svg className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <div className="text-sm">
              <span className="font-semibold block text-amber-900">
                Scorecard not generated for {missingWeekAlert.agent === agentName ? 'you' : missingWeekAlert.agent} for the week of {missingWeekAlert.weekRange}
              </span>
              <p className="text-amber-700/90 mt-1 font-medium leading-relaxed">
                Reason: {missingWeekAlert.agent === agentName ? 'You' : missingWeekAlert.agent} did not handle any evaluated chats closed during this period.
              </p>
            </div>
          </div>
        )}

        {activeReport && scorecard && ((scorecard as any).unified ? (
          (() => {
            const u = (scorecard as any).unified;
            return (
              <div className="max-w-4xl mx-auto space-y-8">
                {/* Header info */}
                <div className="flex flex-col md:flex-row md:items-center md:justify-between pb-6 border-b border-[#E4E4E7] gap-4">
                  <div>
                    <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight">
                      {role === 'agent' ? 'My Weekly Scorecard' : `${activeReport.agent_name || agentName} — Weekly Scorecard`}
                    </h1>
                    <p className="text-sm text-gray-500 font-medium mt-1">
                      Week of {formatDate(activeReport.week_start)} to {formatDate(activeReport.week_end)} ({u.totalInteractions} interactions total)
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <span className="text-xs text-gray-400 font-medium font-mono block">
                        Generated every Monday
                      </span>
                      <span className="text-[11px] text-gray-400 font-mono">
                        {new Date(activeReport.generated_at).toLocaleString('en-GB')}
                      </span>
                    </div>
                    {role === 'agent' && (
                      <button
                        onClick={() => handleOpenComment('general', 'General Feedback')}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 hover:border-indigo-500 hover:text-indigo-600 bg-white text-gray-600 text-xs font-semibold shadow-sm transition-all"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 0 1-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                        </svg>
                        General Notes
                      </button>
                    )}
                  </div>
                </div>

                {/* General Report Comments */}
                {renderCommentsForTarget('general', 'General Notes & Feedback')}

                {/* ── 1. THE NUMBERS SECTION (UNIFIED CHATS, CALLS & EMAILS) ─────── */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                      <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">
                        1
                      </span>
                      The Numbers
                    </h2>
                    <span className="text-xs font-semibold text-gray-500">
                      Comprehensive cross-channel evaluation
                    </span>
                  </div>

                  {/* Top Overview Cards Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    {/* Blended IQS Score */}
                    <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                      <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">
                        Blended Avg IQS
                      </span>
                      <span
                        className={`text-3xl font-extrabold font-mono mt-2 ${(u.blendedAvgScore ?? 0) >= 85
                          ? 'text-green-600'
                          : (u.blendedAvgScore ?? 0) >= 70
                            ? 'text-amber-600'
                            : 'text-red-600'
                          }`}
                      >
                        {u.blendedAvgScore != null ? `${u.blendedAvgScore}%` : '—'}
                      </span>
                      <span className="text-[11px] text-gray-500 font-medium mt-1">
                        Blended across evaluated interactions
                      </span>
                    </div>

                    {/* Total Interactions */}
                    <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                      <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">
                        Total Interactions
                      </span>
                      <span className="text-3xl font-extrabold text-gray-900 font-mono mt-2">
                        {u.totalInteractions}
                      </span>
                      <span className="text-[11px] text-gray-500 font-medium mt-1">
                        {u.chats.handled} {u.chats.handled === 1 ? 'Chat' : 'Chats'} · {u.calls.handled} {u.calls.handled === 1 ? 'Call' : 'Calls'} · {u.emails.handled} {u.emails.handled === 1 ? 'Email' : 'Emails'}
                      </span>
                    </div>

                    {/* Below 85 Score */}
                    <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                      <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">
                        Interactions Below 85
                      </span>
                      <span
                        className={`text-3xl font-extrabold font-mono mt-2 ${u.totalBelow85Count > 0 ? 'text-amber-600' : 'text-gray-900'}`}
                      >
                        {u.totalBelow85Count}
                      </span>
                      <span className="text-[11px] text-gray-500 font-medium mt-1">
                        {u.chats.below85Count} {u.chats.below85Count === 1 ? 'Chat' : 'Chats'} · {u.calls.below85Count} {u.calls.below85Count === 1 ? 'Call' : 'Calls'} · {u.emails.below85Count} {u.emails.below85Count === 1 ? 'Email' : 'Emails'}
                      </span>
                    </div>

                    {/* Compliance Breaches */}
                    <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                      <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">
                        Compliance Breaches
                      </span>
                      <span
                        className={`text-3xl font-extrabold font-mono mt-2 ${u.totalComplianceBreaches > 0 ? 'text-red-600 font-bold' : 'text-gray-900'}`}
                      >
                        {u.totalComplianceBreaches}
                      </span>
                      <span className="text-[11px] text-gray-500 font-medium mt-1">
                        {u.totalComplianceBreaches > 0
                          ? `${u.chats.breachesCount} Chats · ${u.calls.breachesCount} Calls · ${u.emails.breachesCount} Emails`
                          : 'Zero compliance breaches'}
                      </span>
                    </div>
                  </div>

                  {/* Channel Breakdown Grid (Chats, Calls, Emails) */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                    {/* Chats Quality Card */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                            </svg>
                          </div>
                          <span className="font-bold text-gray-900 text-sm">Chats Quality</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Chats Handled</span>
                          <span className="font-mono font-extrabold text-lg text-gray-900 mt-0.5 block">
                            {u.chats.handled}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Avg IQS</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${(u.chats.avgScore ?? 0) >= 85
                              ? 'text-green-600'
                              : (u.chats.avgScore ?? 0) >= 70
                                ? 'text-amber-600'
                                : u.chats.avgScore != null
                                  ? 'text-red-600'
                                  : 'text-gray-400'
                              }`}
                          >
                            {u.chats.avgScore != null ? `${u.chats.avgScore}%` : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Below 85 Score</span>
                          <span className="font-mono font-extrabold text-lg text-gray-900 mt-0.5 block">
                            {u.chats.below85Count}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Breaches</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${u.chats.breachesCount > 0 ? 'text-red-600' : 'text-gray-900'}`}
                          >
                            {u.chats.breachesCount}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Calls Quality Card */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                            </svg>
                          </div>
                          <span className="font-bold text-gray-900 text-sm">Calls Quality</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Calls Handled</span>
                          <span className="font-mono font-extrabold text-lg text-gray-900 mt-0.5 block">
                            {u.calls.handled}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Avg IQS</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${(u.calls.avgScore ?? 0) >= 85
                              ? 'text-green-600'
                              : (u.calls.avgScore ?? 0) >= 70
                                ? 'text-amber-600'
                                : u.calls.avgScore != null
                                  ? 'text-red-600'
                                  : 'text-gray-400'
                              }`}
                          >
                            {u.calls.avgScore != null ? `${u.calls.avgScore}%` : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Below 85 Score</span>
                          <span className="font-mono font-extrabold text-lg text-gray-900 mt-0.5 block">
                            {u.calls.below85Count}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Breaches</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${u.calls.breachesCount > 0 ? 'text-red-600' : 'text-gray-900'}`}
                          >
                            {u.calls.breachesCount}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Emails Quality Card */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between space-y-4">
                      <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-purple-50 border border-purple-100 flex items-center justify-center text-purple-600">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                            </svg>
                          </div>
                          <span className="font-bold text-gray-900 text-sm">Emails Quality</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Emails Handled</span>
                          <span className={`font-mono font-extrabold text-lg mt-0.5 block ${u.emails.handled > 0 ? 'text-gray-900' : 'text-gray-400'}`}>
                            {u.emails.handled > 0 ? u.emails.handled : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Avg IQS</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${(u.emails.avgScore ?? 0) >= 85
                              ? 'text-green-600'
                              : (u.emails.avgScore ?? 0) >= 70
                                ? 'text-amber-600'
                                : u.emails.avgScore != null
                                  ? 'text-red-600'
                                  : 'text-gray-400'
                              }`}
                          >
                            {u.emails.avgScore != null ? `${u.emails.avgScore}%` : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Below 85 Score</span>
                          <span className={`font-mono font-extrabold text-lg mt-0.5 block ${u.emails.handled > 0 ? 'text-gray-900' : 'text-gray-400'}`}>
                            {u.emails.handled > 0 ? u.emails.below85Count : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 font-bold block uppercase text-[10px]">Breaches</span>
                          <span
                            className={`font-mono font-extrabold text-lg mt-0.5 block ${u.emails.breachesCount > 0 ? 'text-red-600' : u.emails.handled > 0 ? 'text-gray-900' : 'text-gray-400'}`}
                          >
                            {u.emails.breachesCount}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── 2. 1-ON-1 DISCUSSION POINTS ─────────────────────────────────── */}
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                      <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">
                        2
                      </span>
                      1-on-1 Discussion Points (Areas for Improvement)
                    </h2>
                  </div>

                  {scorecard?.themes && scorecard.themes.length > 0 ? (
                    <div className="space-y-4">
                      {scorecard.themes.map((theme: any, index: number) => {
                        const commentKey = `theme:${index}`;
                        const hasActiveComment = activeReport.comments?.some(c => c.targetKey === commentKey);
                        return (
                          <div
                            key={index}
                            className={`bg-white rounded-2xl border shadow-sm p-6 space-y-4 transition-all hover:shadow-md ${theme.isBreach ? 'border-red-200 bg-red-50/10' : 'border-[#E4E4E7]'}`}
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border tracking-wider bg-emerald-50 text-emerald-700 border-emerald-200">
                                  Chat
                                </span>
                                {theme.isBreach && (
                                  <span className="bg-red-100 text-red-800 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border border-red-200 tracking-wider">
                                    Compliance Breach Root
                                  </span>
                                )}
                                <h4 className="font-bold text-gray-900 text-base">
                                  {theme.pattern}
                                </h4>
                              </div>
                            </div>

                            <div className="grid md:grid-cols-2 gap-4 text-sm text-gray-700">
                              <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Why it Matters</span>
                                <p className="mt-1 text-gray-600 font-medium leading-relaxed">{theme.whyItMatters}</p>
                              </div>
                              <div>
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Actionable Behavior Change</span>
                                <p className="mt-1 text-gray-900 font-bold leading-relaxed">{theme.actionable}</p>
                              </div>
                            </div>

                            <div className="pt-2 flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Evidence:</span>
                              {theme.backingChatIds?.map((cid: string) => (
                                <div key={cid} className="flex items-center bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold px-2 py-1 rounded-md border border-gray-200 font-mono transition-all">
                                  <a href={`https://app.robylon.ai/unified-inbox/share/${cid}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                    Chat #{cid}
                                  </a>
                                  <button
                                    onClick={() => handleCopy(cid)}
                                    className="ml-1.5 text-gray-400 hover:text-indigo-600"
                                    title="Copy Chat ID"
                                  >
                                    {copiedId === cid ? '✓' : 'Copy'}
                                  </button>
                                </div>
                              ))}
                              {role === 'agent' && (
                                <button
                                  onClick={() => handleOpenComment(commentKey, theme.pattern)}
                                  className={`ml-auto text-xs font-semibold px-2.5 py-1 rounded-lg border transition ${hasActiveComment ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}
                                >
                                  + Note
                                </button>
                              )}
                            </div>
                            {renderCommentsForTarget(commentKey, theme.pattern)}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center text-gray-500 font-medium">
                      Fantastic week! No low-scoring themes were identified across your interactions. Keep up the excellent work!
                    </div>
                  )}
                </div>

                {/* ── 3. INTERACTIONS EVIDENCE BREAKDOWN (PCG TEMPLATE) ─────────────── */}
                {(() => {
                  const callsAll: any[] = Array.isArray(u.callsEvidence) ? u.callsEvidence : [];
                  const chatsAll: any[] = Array.isArray(u.chatsEvidence) ? u.chatsEvidence : [];
                  const emailsAll: any[] = Array.isArray(u.emailsEvidence) ? u.emailsEvidence : [];

                  const lowCalls = callsAll.filter((e) => Number(e.score) <= 75);
                  const lowChats = chatsAll.filter((e) => Number(e.score) <= 75);
                  const lowEmails = emailsAll.filter((e) => Number(e.score) <= 75);

                  const highCalls = callsAll.filter((e) => Number(e.score) > 75);
                  const highChats = chatsAll.filter((e) => Number(e.score) > 75);
                  const highEmails = emailsAll.filter((e) => Number(e.score) > 75);

                  const renderChannelTable = (
                    label: string,
                    items: any[],
                    ch: 'call' | 'chat' | 'email',
                    isLow: boolean
                  ) => {
                    const sectionKey = `${isLow ? 'low' : 'high'}-${ch}`;
                    const isExpanded = !!expandedEvidenceSections[sectionKey];
                    const PAGE_SIZE = 10;
                    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
                    const currentPage = Math.min(evidencePages[sectionKey] ?? 0, totalPages - 1);
                    const startIdx = currentPage * PAGE_SIZE;
                    const pageItems = items.slice(startIdx, startIdx + PAGE_SIZE);

                    const badgeLabel = ch === 'call' ? 'Call' : ch === 'email' ? 'Email' : 'Chat';
                    const badgeClass =
                      ch === 'call'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : ch === 'email'
                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    const emptySubject =
                      ch === 'call' ? 'voice calls' : ch === 'email' ? 'emails' : 'chats';

                    return (
                      <div className="bg-white rounded-2xl border border-[#E4E4E7] shadow-sm overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleEvidenceSection(sectionKey)}
                          className={`w-full px-4 py-3 flex items-center justify-between cursor-pointer hover:bg-gray-50 transition ${isExpanded ? 'border-b border-[#E4E4E7]' : ''}`}
                          aria-expanded={isExpanded}
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-gray-800 uppercase tracking-wider">
                              {label}
                            </span>
                            <span className="bg-gray-100 text-gray-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-gray-200">
                              {items.length}
                            </span>
                          </div>
                          <span className={`text-xs text-gray-400 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}>
                            ▾
                          </span>
                        </button>

                        {isExpanded && (
                          items.length > 0 ? (
                            <div>
                              <table className="w-full border-collapse">
                                <thead>
                                  <tr className="bg-gray-50 border-b border-[#E4E4E7] text-xs text-gray-400 font-bold uppercase tracking-wider text-left">
                                    <th className="p-4 w-24">Channel</th>
                                    <th className="p-4">Interaction ID</th>
                                    <th className="p-4 text-center">Score</th>
                                    <th className="p-4">Topic / Category</th>
                                    <th className="p-4">
                                      {isLow ? 'Primary Coaching Point / Issue' : 'Demonstrated Strengths / Best Practice'}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E4E4E7] text-xs text-gray-700">
                                  {pageItems.map((ev, idx) => {
                                    const evId = String(ev.chatId || ev.id || (startIdx + idx));
                                    const displayPrefix = ch === 'call' ? 'Call #' : ch === 'email' ? 'Ticket #' : 'Chat #';
                                    return (
                                      <tr
                                        key={`${sectionKey}-${evId}-${startIdx + idx}`}
                                        className={`transition-all ${isLow ? 'hover:bg-amber-50/30' : 'hover:bg-green-50/30'}`}
                                      >
                                        <td className="p-4 whitespace-nowrap">
                                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${badgeClass}`}>
                                            {badgeLabel}
                                          </span>
                                        </td>
                                        <td className="p-4 font-mono font-bold text-indigo-700 whitespace-nowrap">
                                          <div className="flex items-center gap-1.5">
                                            {ch === 'chat' ? (
                                              <a
                                                href={`https://app.robylon.ai/unified-inbox/share/${evId}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="hover:underline flex items-center gap-1 text-indigo-700 font-bold"
                                              >
                                                <span>{displayPrefix}{evId}</span>
                                                <svg className="w-3.5 h-3.5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                                </svg>
                                              </a>
                                            ) : (
                                              <span>{displayPrefix}{evId}</span>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => handleCopy(evId)}
                                              className="ml-1 text-gray-400 hover:text-indigo-600 p-0.5 cursor-pointer"
                                              title="Copy ID"
                                            >
                                              {copiedId === evId ? (
                                                <svg className="w-3.5 h-3.5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                                                </svg>
                                              ) : (
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1M8 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M8 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m0 0h2a2 2 0 0 1 2 2v3" />
                                                </svg>
                                              )}
                                            </button>
                                          </div>
                                        </td>
                                        <td className="p-4 text-center whitespace-nowrap">
                                          <span
                                            className={`text-xs font-extrabold font-mono px-2 py-0.5 rounded ${
                                              isLow
                                                ? ev.score <= 70
                                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                                                : 'bg-green-50 text-green-700 border border-green-200'
                                            }`}
                                          >
                                            {ev.score}%
                                          </span>
                                        </td>
                                        <td className="p-4 font-semibold text-gray-800 whitespace-nowrap">
                                          {ev.topic}
                                        </td>
                                        <td className="p-4 text-gray-700 font-medium leading-relaxed">
                                          {ev.summary}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>

                              {items.length > PAGE_SIZE && (
                                <div className="px-4 py-3 bg-gray-50 border-t border-[#E4E4E7] flex items-center justify-between text-xs text-gray-500">
                                  <span className="font-medium">
                                    Showing {startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, items.length)} of {items.length}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={currentPage === 0}
                                      onClick={() => setEvidencePage(sectionKey, currentPage - 1)}
                                      className="px-3 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 font-semibold hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                                    >
                                      Previous
                                    </button>
                                    <span className="font-mono text-[11px] font-semibold text-gray-600">
                                      Page {currentPage + 1} of {totalPages}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={currentPage >= totalPages - 1}
                                      onClick={() => setEvidencePage(sectionKey, currentPage + 1)}
                                      className="px-3 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 font-semibold hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
                                    >
                                      Next
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="p-4 text-center text-xs text-gray-500 font-medium">
                              {isLow
                                ? `No low-scoring ${emptySubject} recorded this period (all evaluated ${emptySubject} scored above 75%).`
                                : `No high-scoring ${emptySubject} above 75% recorded this period.`}
                            </div>
                          )
                        )}
                      </div>
                    );
                  };

                  return (
                    <div className="space-y-8">
                      {/* Header */}
                      <div className="flex items-center justify-between">
                        <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                          <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">
                            3
                          </span>
                          Interactions Evidence Breakdown
                        </h2>
                      </div>

                      {/* ── SUBSECTION 3A: LOW-SCORING INTERACTIONS (<= 75%) ── */}
                      <div className="space-y-5">
                        <div className="flex items-center justify-between pb-2 border-b border-gray-200 gap-3 flex-wrap">
                          <div>
                            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block"></span>
                              Low-Scoring Interactions (75% and Below)
                            </h3>
                            <p className="text-xs text-gray-500 mt-0.5">
                              Interactions scoring 75% or below requiring 1-on-1 coaching, process alignment, or quality review.
                            </p>
                          </div>
                          <span className="bg-amber-50 text-amber-800 text-[11px] font-extrabold px-2.5 py-1 rounded-full border border-amber-200 uppercase tracking-wide">
                            Low-Scoring Threshold: &le; 75%
                          </span>
                        </div>

                        {renderChannelTable('Voice Calls (≤ 75%)', lowCalls, 'call', true)}
                        {renderChannelTable('Chats (≤ 75%)', lowChats, 'chat', true)}
                        {renderChannelTable('Emails (≤ 75%)', lowEmails, 'email', true)}
                      </div>

                      {/* ── SUBSECTION 3B: WHAT WENT WELL — HIGH-SCORING INTERACTIONS (> 75%) ── */}
                      <div className="space-y-5 pt-2">
                        <div className="flex items-center justify-between pb-2 border-b border-gray-200 gap-3 flex-wrap">
                          <div>
                            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-green-500 inline-block"></span>
                              What Went Well — High-Scoring Interactions (Above 75%)
                            </h3>
                            <p className="text-xs text-gray-500 mt-0.5">
                              Exemplary interactions scoring above 75% demonstrating strong client communication and quality standards.
                            </p>
                          </div>
                          <span className="bg-green-50 text-green-800 text-[11px] font-extrabold px-2.5 py-1 rounded-full border border-green-200 uppercase tracking-wide">
                            Quality Benchmark: &gt; 75%
                          </span>
                        </div>

                        {renderChannelTable('Voice Calls (> 75%)', highCalls, 'call', false)}
                        {renderChannelTable('Chats (> 75%)', highChats, 'chat', false)}
                        {renderChannelTable('Emails (> 75%)', highEmails, 'email', false)}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()
        ) : (
          <div className="max-w-4xl mx-auto space-y-8">

            {/* Header info */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between pb-6 border-b border-[#E4E4E7]">
              <div>
                <h1 className="text-2xl font-semibold text-gray-900 tracking-tight">
                  IR Weekly Scorecard
                </h1>
                <p className="text-sm text-gray-500 font-medium mt-1">
                  Week of {formatDate(activeReport.week_start)} to {formatDate(activeReport.week_end)}
                </p>
                {role !== 'agent' && activeReport.agent_name && (
                  <p className="text-sm font-semibold text-indigo-700 mt-0.5">
                    Agent Name: {activeReport.agent_name}
                  </p>
                )}
              </div>
              <div className="mt-4 md:mt-0 flex items-center gap-3">
                <span className="text-xs text-gray-400 font-medium font-mono">
                  Generated at {new Date(activeReport.generated_at).toLocaleString()}
                </span>
                {role === 'agent' && (
                  <button
                    onClick={() => handleOpenComment('general', 'General Feedback')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 hover:border-indigo-500 hover:text-indigo-600 bg-white text-gray-600 text-xs font-semibold shadow-sm transition-all"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 0 1-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                    General Notes
                  </button>
                )}
              </div>
            </div>

            {/* General Report Comments */}
            {renderCommentsForTarget('general', 'General Notes & Feedback')}

            {/* 1. Numbers Section */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">1</span>
                  The Numbers
                </h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">

                {/* Chats Handled */}
                <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Chats Handled</span>
                  <span className="text-2xl font-extrabold text-gray-900 font-mono mt-2">{numbers?.chatsHandled ?? 0}</span>
                </div>

                {/* Average score */}
                <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Avg IQS Score</span>
                  <span className={`text-2xl font-extrabold font-mono mt-2 ${numbers?.averageScore !== null && numbers.averageScore >= 85
                      ? 'text-green-600'
                      : numbers?.averageScore !== null && numbers.averageScore >= 70
                        ? 'text-amber-600'
                        : 'text-red-600'
                    }`}>
                    {numbers?.averageScore != null ? `${numbers.averageScore}%` : '—'}
                  </span>
                </div>

                {/* Below 85 */}
                <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Below 85 Score</span>
                  <span className={`text-2xl font-extrabold font-mono mt-2 ${numbers?.below85Count > 0 ? 'text-amber-600' : 'text-gray-900'}`}>
                    {numbers?.below85Count ?? 0}
                  </span>
                </div>

                {/* CSAT Rating */}
                <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col col-span-2 justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">CSAT Metrics</span>
                  <span className="text-xs font-semibold text-gray-800 mt-3 bg-indigo-50 p-1.5 rounded-lg border border-indigo-100 text-center truncate" title={numbers?.csatText}>
                    {numbers?.csatText || 'no ratings'}
                  </span>
                </div>

                {/* Compliance Breaches */}
                <div className="bg-white p-4 rounded-xl border border-[#E4E4E7] shadow-sm flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Breaches</span>
                  <span className={`text-2xl font-extrabold font-mono mt-2 ${numbers?.complianceBreachesCount > 0 ? 'text-red-600 animate-pulse' : 'text-gray-900'}`}>
                    {numbers?.complianceBreachesCount ?? 0}
                  </span>
                </div>
              </div>

            </div>

            {/* 2. What Went Well */}
            <div className="bg-green-50/50 border border-green-200/80 rounded-2xl p-6 relative overflow-hidden">
              <div className="absolute right-0 bottom-0 opacity-10 pointer-events-none transform translate-y-4 translate-x-2">
                <svg className="w-40 h-40 text-green-700" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2l3.09 6.26 6.91.97-5 4.89 1.18 6.88L12 17.77l-6.18 3.25L7 14.12 2 9.23l6.91-.97L12 2z" />
                </svg>
              </div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-extrabold text-green-800 uppercase tracking-wider flex items-center gap-1.5">
                  <StarIcon /> What Went Well
                </h3>
              </div>
              <p className="text-green-950 font-bold text-base leading-relaxed">
                {scorecard?.whatWentWell}
              </p>
            </div>

            {/* 3. Discussion Points for 1-on-1 */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">2</span>
                  1-on-1 Discussion Points
                </h2>
              </div>

              {scorecard?.themes && scorecard.themes.length > 0 ? (
                <div className="space-y-4">
                  {scorecard.themes.map((theme: any, index: number) => {
                    const commentKey = `theme:${index}`;
                    const hasActiveComment = activeReport.comments?.some(c => c.targetKey === commentKey);

                    return (
                      <div
                        key={index}
                        className={`bg-white rounded-2xl border shadow-sm p-6 space-y-4 transition-all hover:shadow-md ${theme.isBreach ? 'border-red-200 bg-red-50/10' : 'border-[#E4E4E7]'
                          }`}
                      >
                        {/* Theme Header */}
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            {theme.isBreach && (
                              <span className="bg-red-100 text-red-800 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border border-red-200 tracking-wider">
                                Compliance Breach Root
                              </span>
                            )}
                            <h4 className="font-bold text-gray-900 text-base">
                              {theme.pattern}
                            </h4>
                          </div>
                        </div>

                        {/* Details */}
                        <div className="grid md:grid-cols-2 gap-4 text-sm text-gray-700">
                          <div>
                            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Why it Matters</span>
                            <p className="mt-1 text-gray-600 font-medium leading-relaxed">{theme.whyItMatters}</p>
                          </div>
                          <div>
                            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Actionable Behavior Change</span>
                            <p className="mt-1 text-gray-900 font-bold leading-relaxed">{theme.actionable}</p>
                          </div>
                        </div>

                        {/* Backing chats */}
                        <div className="pt-2 flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Evidence:</span>
                          {theme.backingChatIds?.map((cid: string) => (
                            <div key={cid} className="flex items-center bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold px-2 py-1 rounded-md border border-gray-200 font-mono transition-all">
                              <a href={`https://app.robylon.ai/unified-inbox/share/${cid}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                Chat #{cid}
                              </a>
                              <button
                                onClick={() => handleCopy(cid)}
                                className="ml-1.5 text-gray-400 hover:text-indigo-600"
                                title="Copy Chat ID"
                              >
                                {copiedId === cid ? (
                                  <svg className="w-3.5 h-3.5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                                  </svg>
                                ) : (
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1M8 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M8 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m0 0h2a2 2 0 0 1 2 2v3" />
                                  </svg>
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center text-gray-500 font-medium">
                  Fantastic week! No low-scoring chat themes were identified. Keep up the excellent work!
                </div>
              )}
            </div>

            {/* 4. Compliance Breaches */}
            {scorecard?.breaches && scorecard.breaches.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                    <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">3</span>
                    Compliance Flags Surfaced
                  </h2>
                </div>
                <div className="bg-amber-50/90 border border-amber-300 text-amber-900 p-4 sm:p-5 rounded-2xl text-sm sm:text-base font-medium leading-relaxed shadow-sm flex items-start gap-3.5">

                  <div>
                    <strong className="font-bold text-amber-950">Note on compliance flags: </strong>
                    <span>These are flagged by the AI classifier for a human to review, not proven violations. The classifier over-fires on ordinary file sharing and Slack URLs.</span>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-[#E4E4E7] shadow-sm overflow-hidden">
                  <div className="divide-y divide-[#E4E4E7]">
                    {scorecard.breaches.map((breach: any, idx: number) => (
                      <div key={idx} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-gray-50 transition-all">
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold px-2 py-0.5 rounded border border-gray-200 font-mono flex items-center gap-1 transition-all">
                              <a href={`https://app.robylon.ai/unified-inbox/share/${breach.chatId}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                Chat #{breach.chatId}
                              </a>
                              <button onClick={() => handleCopy(breach.chatId)} className="text-gray-400 hover:text-indigo-600">
                                {copiedId === breach.chatId ? 'Copied' : 'Copy'}
                              </button>
                            </span>
                            <span className="bg-red-50 text-red-700 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded border border-red-100">
                              Flagged
                            </span>
                            {breach.note && (
                              <span className="text-[10px] text-gray-400 font-medium">
                                {breach.note}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-mono text-gray-700 break-all bg-gray-50 p-2 rounded border border-gray-100 mt-2">
                            {breach.flaggedContent}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          {breach.score !== null && (
                            <span className="text-xs font-bold font-mono px-2 py-0.5 rounded bg-gray-100 text-gray-700 border border-gray-200">
                              IQS Score: {breach.score}%
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            )}

            {/* 5. Full Evidence List */}
            {(() => {
              const hasLowScoring = scorecard?.evidence?.some((ev: any) => Number(ev.score) < 85) ?? false;
              const sectionTitle = hasLowScoring
                ? 'Full Evidence List (Low-Scoring Chats)'
                : 'Full Evidence List (Audited Chats)';
              const summaryColumnTitle = hasLowScoring
                ? 'Primary Coaching Point / Issue'
                : 'Interaction Summary';

              return (
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                      <span className="bg-indigo-100 text-indigo-700 w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold font-mono">
                        {scorecard?.breaches && scorecard.breaches.length > 0 ? 4 : 3}
                      </span>
                      {sectionTitle}
                    </h2>
                  </div>

                  {scorecard?.evidence && scorecard.evidence.length > 0 ? (
                    <div className="bg-white rounded-2xl border border-[#E4E4E7] shadow-sm overflow-hidden">
                      <table className="w-full border-collapse">
                        <thead>
                          <tr className="bg-gray-50 border-b border-[#E4E4E7] text-xs text-gray-400 font-bold uppercase tracking-wider text-left">
                            <th className="p-4">Chat ID</th>
                            <th className="p-4 text-center">Score</th>
                            <th className="p-4">Topic / Disposition</th>
                            <th className="p-4">{summaryColumnTitle}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E4E7] text-sm text-gray-700">
                          {scorecard.evidence.map((ev: any, index: number) => (
                            <tr key={ev.chatId} className="hover:bg-gray-50 transition-all">
                              <td className="p-4 font-mono font-bold text-indigo-600 whitespace-nowrap">
                                <div className="flex items-center gap-1">
                                  <a href={`https://app.robylon.ai/unified-inbox/share/${ev.chatId}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                    #{ev.chatId}
                                  </a>
                                  <button onClick={() => handleCopy(ev.chatId)} className="text-gray-400 hover:text-indigo-600">
                                    {copiedId === ev.chatId ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                              </td>
                              <td className="p-4 text-center whitespace-nowrap">
                                <div className="flex flex-col items-center gap-1">
                                  <span className={`text-xs font-extrabold font-mono px-2 py-0.5 rounded ${ev.score >= 85
                                      ? 'bg-green-50 text-green-700 border border-green-200'
                                      : ev.score >= 70
                                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                        : 'bg-red-50 text-red-700 border border-red-200'
                                    }`}>
                                    {ev.score}%
                                  </span>
                                  {ev.isReviewed && (
                                    <span className="text-[10px] font-semibold text-green-700 bg-green-50 px-1.5 py-0.2 rounded border border-green-200" title={ev.reviewNote || 'Score updated by QA'}>
                                      ✓ QA Updated
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-4 font-semibold text-gray-800 whitespace-nowrap">
                                {ev.topic}
                              </td>
                              <td className="p-4 text-gray-600 font-medium">
                                {ev.summary}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center text-gray-500 font-medium">
                      No audited chats to display this week.
                    </div>
                  )}
                </div>
              );
            })()}

          </div>
        ))}
      </main>

      {/* Floating Comment Modal Dialog */}
      {commentTarget && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in">
          <div className="bg-white rounded-2xl border border-[#E4E4E7] shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-extrabold text-gray-800 text-sm tracking-wide uppercase">
                {editingCommentId ? 'Edit Notes / Flag' : 'Add Note / Flag'}
              </h3>
              <button
                onClick={() => {
                  setCommentTarget(null);
                  setCommentText('');
                  setIsHighlighted(false);
                  setEditingCommentId(null);
                }}
                className="text-gray-400 hover:text-gray-700 text-lg font-bold"
              >
                ×
              </button>
            </div>

            <div>
              <span className="text-[10px] font-extrabold text-indigo-600 uppercase tracking-wider block">Target Section</span>
              <span className="text-xs font-semibold text-gray-800 mt-1 block">
                {commentTarget.label}
              </span>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider block">My Comment / Note</label>
              <textarea
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Type your notes here. Describe what happened so you can discuss it with your TL..."
                rows={4}
                className="w-full p-3 rounded-lg border border-gray-300 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 text-sm text-gray-700 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="highlight-check"
                checked={isHighlighted}
                onChange={(e) => setIsHighlighted(e.target.checked)}
                className="w-4 h-4 rounded text-amber-600 border-gray-300 focus:ring-amber-500"
              />
              <label htmlFor="highlight-check" className="text-xs font-bold text-amber-800 cursor-pointer select-none">
                Highlight / Flag this for 1-on-1 discussion
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setCommentTarget(null);
                  setCommentText('');
                  setIsHighlighted(false);
                  setEditingCommentId(null);
                }}
                className="px-4 py-2 border border-gray-300 text-gray-600 hover:bg-gray-50 text-xs font-bold rounded-lg transition-all"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveComment}
                disabled={!commentText.trim()}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white disabled:bg-indigo-300 text-xs font-bold rounded-lg shadow-sm transition-all"
              >
                Save Note
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Helper to render comments for a specific target key
  function renderCommentsForTarget(targetKey: string, headerText?: string) {
    if (!activeReport) return null;
    const targetComments = (activeReport.comments || []).filter(c => c.targetKey === targetKey);
    if (targetComments.length === 0) return null;

    return (
      <div className="mt-2 space-y-2">
        {headerText && (
          <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider block">
            {headerText}
          </span>
        )}
        {targetComments.map(c => (
          <div
            key={c.id}
            className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-4 transition-all ${c.highlighted
                ? 'bg-amber-50 border-amber-300 text-amber-900 shadow-sm'
                : 'bg-gray-50 border-gray-200 text-gray-700'
              }`}
          >
            <div className="space-y-1">
              {c.highlighted && (
                <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded border border-amber-200 tracking-wider">
                  Highlighted for 1-on-1
                </span>
              )}
              <p className="font-semibold text-xs leading-relaxed whitespace-pre-wrap">{c.text}</p>
              <span className="text-[10px] text-gray-400 font-medium font-mono block">
                {new Date(c.createdAt).toLocaleString()}
              </span>
            </div>
            {role === 'agent' && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => handleOpenComment(c.targetKey, commentTarget?.label || 'Edit Note', c)}
                  className="text-gray-400 hover:text-indigo-600 text-xs font-semibold"
                >
                  Edit
                </button>
                <span className="text-gray-300">|</span>
                <button
                  onClick={() => handleDeleteComment(c.id)}
                  className="text-gray-400 hover:text-red-600 text-xs font-semibold"
                >
                  Delete
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }
}
