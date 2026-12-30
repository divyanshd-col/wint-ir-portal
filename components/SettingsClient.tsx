'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { settingsSections, type SettingsSection } from '@/lib/settings-sections';
import { DEFAULT_QUALITY_THRESHOLDS, type QualityThresholds } from '@/lib/quality-thresholds';
import { type EvaluationParameterConfig } from '@/lib/email/context-builder';
import { type CsatBifurcationEntry } from '@/lib/csat-bifurcation';
import { Section } from './settings/kit';
import GeneralSection from './settings/GeneralSection';
import KnowledgeBaseSection from './settings/KnowledgeBaseSection';
import IntegrationsSection from './settings/IntegrationsSection';
import UsersManager from './settings/UsersManager';
import PcgUsersManager from './settings/PcgUsersManager';
import SecuritySection from './settings/SecuritySection';
import QualityThresholdsSection from './settings/QualityThresholdsSection';
import PcgEmailInboxSection from './settings/PcgEmailInboxSection';
import ScoringRubricSection from './settings/ScoringRubricSection';
import CsatBifurcationSection from './settings/CsatBifurcationSection';
import CsatReviewSection from './settings/CsatReviewSection';
import PromptsSection from './settings/PromptsSection';
import ChangeHistorySection from './settings/ChangeHistorySection';

export interface SafeConfig {
  llmProvider?: string;
  geminiModel?: string;
  scoringModel?: string;
  hasGeminiKey?: boolean;
  hasGeminiKey2?: boolean;
  hasGeminiKey3?: boolean;
  hasGeminiKey4?: boolean;
  hasGeminiKey5?: boolean;
  activeGeminiKey?: number;
  hasAnthropicKey?: boolean;
  hasIqsGeminiKey?: boolean;
  hasIqsAnthropicKey?: boolean;
  knowledgeBaseUrls?: string[];
  knowledgeBaseDocNames?: Record<string, string>;
  systemPrompt?: string;
  iqsScoringPrompt?: string;
  defaultChatPrompt?: string;
  defaultIqsScoringPrompt?: string;
  conversationHistoryEnabled?: boolean;
  callAnalysisEnabled?: boolean;
  cxDashboardEnabled?: boolean;
  hasSlackToken?: boolean;
  qualityAlertSheetUrl?: string;
  /** CX workspace only. */
  botFlagChannel?: string;
  hasPyannoteKey?: boolean;
  qualityThresholds?: QualityThresholds;
  disputeOwner?: 'qa' | 'tl';
  csatBifurcationMap?: CsatBifurcationEntry[];
  pcgEmailInboxes?: string[];
  emailParameters?: EvaluationParameterConfig[];
  /** Only the prompts for the workspace the admin is in: field name → saved text and built-in default. */
  prompts?: Record<string, { value: string; defaultValue: string }>;
  /** Hardcoded prompt texts by catalog id, shown read-only. */
  readOnlyPrompts?: Record<string, string>;
}

interface SettingsClientProps {
  config: SafeConfig;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  platformDomain?: string;
  activeDomain?: 'cx' | 'pcg';
  /** Opened over another page: closing goes back to it. A direct visit closes to the home page. */
  inModal?: boolean;
}

const NAV_GROUPS = ['', 'Quality', 'Chatbot', 'People', 'Connections'] as const;

// Outline icons for the settings nav, same stroke style as the main sidebar (sized to 16px by .quality-shell-sidebar-link svg).
const SECTION_ICON_PATHS: Record<string, React.ReactNode> = {
  'pcg-email': <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  general:      <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  kb:           <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>,
  chatbot:      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  prompt:       <><polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" /></>,
  users:        <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.9" /><path d="M16 3.1a4 4 0 0 1 0 7.8" /></>,
  'pcg-users':  <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.9" /><path d="M16 3.1a4 4 0 0 1 0 7.8" /></>,
  tokens:       <><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>,
  integrations: <><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>,
  thresholds:   <><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></>,
  rubric:       <><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M9 14l2 2 4-4" /></>,
  'csat-bifurcation': <><path d="M16 3h5v5" /><path d="M8 21H3v-5" /><path d="M21 3l-7.5 7.5" /><path d="M3 21l7.5-7.5" /></>,
  'csat-review': <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><path d="M9 10h6M9 14h3" /></>,
  history:      <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>,
  security:     <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
};
const SectionIcon = ({ id }: { id: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {SECTION_ICON_PATHS[id]}
  </svg>
);

export default function SettingsClient({ config, isAdmin = false, isSuperAdmin = false, platformDomain = 'cx', activeDomain = 'cx', inModal = false }: SettingsClientProps) {
  // Workspaces stay separate: PCG settings never show in the CX workspace, nor the other way round.
  const sections = settingsSections({ isAdmin, isSuperAdmin, platformDomain, activeDomain });
  const home = activeDomain === 'pcg' && sections.some(s => s.id === 'pcg-users') ? 'pcg-users' : sections[0].id;
  const [activeId, setActiveId] = useState(home);
  const [search, setSearch] = useState('');
  const router = useRouter();
  const close = () => (inModal ? router.back() : router.push('/'));

  // /settings?section=… opens on that section.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('section');
    const allowed = settingsSections({ isAdmin, isSuperAdmin, platformDomain, activeDomain });
    if (wanted && wanted !== 'tokens' && allowed.some(s => s.id === wanted)) queueMicrotask(() => setActiveId(wanted));
  }, [isAdmin, isSuperAdmin, platformDomain, activeDomain]);

  const [toast, setToast] = useState<string | null>(null);
  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 3000); };

  const needle = search.trim().toLowerCase();
  const found = sections.filter(s => `${s.label} ${s.keywords}`.toLowerCase().includes(needle));
  const pinned = found.filter(s => s.group === 'pinned');
  const firstMatch = found.find(s => s.id !== 'tokens');
  const active = sections.find(s => s.id === activeId);

  const navRow = (s: SettingsSection) => {
    const inner = <><span><SectionIcon id={s.id} /></span><span className="quality-shell-sidebar-label">{s.label}</span></>;
    // Token usage is a page of its own. A plain link: a full load also takes the Settings popup away.
    if (s.id === 'tokens') return (
      // eslint-disable-next-line @next/next/no-html-link-for-pages
      <a key={s.id} href="/tokens" className="quality-shell-sidebar-link settings-out" aria-label={s.label}>
        {inner}
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 11l6-6M6 5h5v5" /></svg>
      </a>
    );
    return (
      <button key={s.id} type="button" onClick={() => setActiveId(s.id)} aria-label={s.label} aria-current={activeId === s.id ? 'page' : undefined} className={`quality-shell-sidebar-link quality-shell-sidebar-btn${activeId === s.id ? ' active' : ''}`}>
        {inner}
      </button>
    );
  };
  /** Sections stay mounted while hidden, so unsaved edits survive moving between them. */
  const pane = (id: string, node: ReactNode) => sections.some(s => s.id === id) && <div key={id} hidden={activeId !== id}>{node}</div>;

  return (
    <div className={`settings-shell font-sans antialiased${inModal ? '' : ' page'}`}>
      {/* The sidebar classes keep the rows identical to the main sidebar, including the icon strip on phones. */}
      <aside className="quality-shell-sidebar in-modal settings-nav">
        <button type="button" onClick={close} className="quality-shell-sidebar-link quality-shell-sidebar-btn" aria-label="Back to app">
          <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M19 12H5M12 19l-7-7 7-7" /></svg></span>
          <span className="quality-shell-sidebar-label">Back to app</span>
        </button>
        <input
          type="search"
          className="settings-search"
          placeholder="Search settings"
          aria-label="Search settings"
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && firstMatch) setActiveId(firstMatch.id);
            // Esc clears the search first; only an empty box lets Esc close Settings.
            if (e.key === 'Escape' && search) { e.preventDefault(); setSearch(''); }
          }}
        />
        <nav className="settings-nav-list" aria-label="Settings sections">
          {NAV_GROUPS.map(g => {
            const rows = found.filter(s => s.group === g);
            return rows.length > 0 && <div key={g} className="contents">{g && <div className="quality-shell-sidebar-title">{g}</div>}{rows.map(navRow)}</div>;
          })}
          {found.length === 0 && <p className="settings-empty">No settings match.</p>}
        </nav>
        {pinned.length > 0 && <div className="settings-nav-pinned">{pinned.map(navRow)}</div>}
      </aside>

      <main className="settings-panel">
        <div className={`mx-auto w-full ${active?.wide ? 'max-w-6xl' : 'max-w-3xl'}`}>
          {pane('general', <GeneralSection config={config} onSaved={showToast} />)}
          {pane('kb', <KnowledgeBaseSection initialUrls={config.knowledgeBaseUrls ?? []} initialNames={config.knowledgeBaseDocNames ?? {}} active={activeId === 'kb'} onSaved={showToast} />)}
          {pane('prompt', (
            <Section title="Quality Prompts" sub="The IQS and compliance agents, by channel, shown for reading. Editing from Settings is switched off for now.">
              <PromptsSection area="quality" activeDomain={activeDomain} config={config} onSaved={showToast} />
            </Section>
          ))}
          {pane('chatbot', (
            <Section title="Chatbot Prompts" sub="The prompts behind the live support chatbot: the assistant that briefs agents, and the router, triage and extractor stages. View only for now.">
              <PromptsSection area="chatbot" activeDomain="cx" config={config} onSaved={showToast} />
            </Section>
          ))}
          {pane('thresholds', <QualityThresholdsSection initial={config.qualityThresholds ?? DEFAULT_QUALITY_THRESHOLDS} initialDisputeOwner={config.disputeOwner ?? 'qa'} onSaved={showToast} />)}
          {config.emailParameters && pane('rubric', <ScoringRubricSection initial={config.emailParameters} onSaved={showToast} />)}
          {pane('csat-bifurcation', <CsatBifurcationSection initial={config.csatBifurcationMap ?? []} onSaved={showToast} />)}
          {pane('csat-review', <CsatReviewSection onSaved={showToast} />)}
          {pane('integrations', <IntegrationsSection config={config} onSaved={showToast} />)}
          {pane('pcg-email', <PcgEmailInboxSection initial={config.pcgEmailInboxes ?? []} onSaved={showToast} />)}
          {pane('history', <ChangeHistorySection workspace={activeDomain} active={activeId === 'history'} />)}
          {/* Mounted only while open: they load the current users each time. */}
          {activeId === 'users' && <UsersManager showToast={showToast} isSuperAdmin={isSuperAdmin} />}
          {activeId === 'pcg-users' && <PcgUsersManager showToast={showToast} isSuperAdmin={isSuperAdmin} />}
          {activeId === 'security' && <SecuritySection onSuccess={() => showToast('Password updated')} />}
        </div>
      </main>

      {toast && <div role="status" className="motion-toast fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[var(--ink)] px-5 py-3 text-sm font-medium text-[var(--ink-fg)] shadow-xl">{toast}</div>}
    </div>
  );
}
