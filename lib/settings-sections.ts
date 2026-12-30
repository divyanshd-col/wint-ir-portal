/** Every Settings section once: name, sidebar group, search words, and who sees it where. Pure, so it is unit-tested. */
export interface SettingsSection {
  id: string; label: string; group: '' | 'Quality' | 'Chatbot' | 'People' | 'Connections' | 'pinned';
  /** Words "Search settings" matches besides the name: the settings inside the section. */
  keywords: string;
  /** Only in this workspace. */
  only?: 'cx' | 'pcg';
  /** Kept from admins who only manage PCG: portal-wide settings. */
  shared?: boolean;
  /** Tables need the wide column. */
  wide?: boolean;
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: 'general', label: 'General', group: '', shared: true, keywords: 'qa scoring model llm provider gemini claude anthropic api key routing conversation history call analysis cx dashboard' },
  { id: 'security', label: 'Security', group: '', keywords: 'password' },
  { id: 'prompt', label: 'Quality Prompts', group: 'Quality', wide: true, keywords: 'iqs compliance agents' },
  { id: 'thresholds', label: 'Quality Thresholds', group: 'Quality', only: 'cx', keywords: 'dispute owner pass fail score' },
  { id: 'rubric', label: 'Scoring Rubric', group: 'Quality', only: 'cx', keywords: 'email parameters weights' },
  { id: 'csat-bifurcation', label: 'CSAT Bifurcation', group: 'Quality', only: 'cx', keywords: 'disposition rating' },
  { id: 'csat-review', label: 'CSAT Review', group: 'Quality', only: 'cx', wide: true, keywords: 'ai explanation categories bad could be better reason' },
  { id: 'chatbot', label: 'Chatbot Prompts', group: 'Chatbot', only: 'cx', wide: true, keywords: 'assistant router triage extractor' },
  { id: 'kb', label: 'Knowledge Base', group: 'Chatbot', shared: true, keywords: 'google docs documents refresh cache' },
  { id: 'users', label: 'Users & Permissions', group: 'People', only: 'cx', wide: true, keywords: 'roles permissions skills teams agents tl qa' },
  { id: 'pcg-users', label: 'Users & Permissions', group: 'People', only: 'pcg', wide: true, keywords: 'roles permissions teams agents rm tl' },
  { id: 'integrations', label: 'Integrations', group: 'Connections', shared: true, keywords: 'slack pyannote quality alert sheet bot flag channel' },
  { id: 'pcg-email', label: 'Email Inbox', group: 'Connections', only: 'pcg', keywords: 'mailbox' },
  { id: 'tokens', label: 'Token Usage', group: 'pinned', shared: true, keywords: 'cost spend' },
  { id: 'history', label: 'Change History', group: 'pinned', keywords: 'audit changes restore' },
];

export interface SettingsViewer { isAdmin: boolean; isSuperAdmin: boolean; platformDomain: string; activeDomain: 'cx' | 'pcg' }

export function settingsSections({ isAdmin, isSuperAdmin, platformDomain, activeDomain }: SettingsViewer): SettingsSection[] {
  if (!isAdmin && !isSuperAdmin) return SETTINGS_SECTIONS.filter(s => s.id === 'security');
  const pcgOnly = platformDomain === 'pcg' && !isSuperAdmin;
  return SETTINGS_SECTIONS.filter(s => (!s.only || s.only === (pcgOnly ? 'pcg' : activeDomain)) && !(pcgOnly && s.shared));
}
