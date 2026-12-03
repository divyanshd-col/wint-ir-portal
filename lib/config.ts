import { storeGetConfig, storeSetConfig } from './store';
import type { QualityThresholds } from './quality-thresholds';
import type { EmailRubric } from './email/context-builder';

export type UserRole = 'agent' | 'admin' | 'quality' | 'tl';

export interface PortalUser {
  username: string;   // kept for legacy credentials users; email for Google users
  password?: string;  // optional — Google OAuth users have no password
  isAdmin?: boolean;  // legacy — derived from role === 'admin'
  role?: UserRole;    // new role field
  email?: string;     // Google email (primary identifier for OAuth users)
  agentName?: string;
  assignedDispositions?: string[]; // QA only — soft default filter; empty/absent = no default
}

export interface PortalConfig {
  geminiApiKey: string;
  geminiApiKey2?: string;
  geminiApiKey3?: string;
  geminiApiKey4?: string;
  geminiApiKey5?: string;
  activeGeminiKey?: 1 | 2 | 3 | 4 | 5;
  anthropicApiKey: string;
  llmProvider: 'gemini' | 'claude';
  geminiModel?: string;
  scoringModel?: string; // QA scoring model id, see SCORING_MODELS in lib/models.ts
  knowledgeBaseUrls: string[];
  users: PortalUser[];
  systemPrompt?: string;
  conversationHistoryEnabled?: boolean;
  // ── Feature flags (absent/false = hidden) ──────────────────────────────────
  callAnalysisEnabled?: boolean;
  cxDashboardEnabled?: boolean;
  slackUserToken?: string;
  qualityAlertSheetUrl?: string; // Apps Script web app URL for quality alert sheet
  isConfigured: boolean;
  // ── Dedicated IQS / quality-scoring keys (for spend tracking) ──────────────
  iqsGeminiApiKey?: string;    // dedicated Gemini key for all IQS scoring
  iqsAnthropicApiKey?: string; // dedicated Anthropic key for IQS scoring (if provider = claude)
  // ── Editable prompts (empty = use hardcoded default) ────────────────────────
  iqsScoringPrompt?: string;
  // Settings → Prompts: call / email / PCG scoring prompts (absent or empty = built-in default)
  callGatesPrompt?: string;
  callIqsPrompt?: string;
  emailPromptIntro?: string;
  emailPromptCompliance?: string;
  pcgQualityPrompt?: string;
  pcgClassificationPrompt?: string;
  pcgTeamAssignments?: Record<string, string>;
  pcgTlAdminAssignments?: Record<string, string>;
  // ── QA disposition mapping ───────────────────────────────────────────────
  qaDispositionMap?: QADispositionEntry[];
  // ── KB document display names (Drive ID → human-readable name) ──────────────
  knowledgeBaseDocNames?: Record<string, string>;
  pyannoteApiKey?: string;
  // ── QA review thresholds (absent = 85 for every channel) ────────────────────
  qualityThresholds?: QualityThresholds;
  // ── Who resolves CX disputes: 'tl' = the agent's TL (QA audits at/below the threshold); absent or 'qa' = TL forwards to QA ──
  disputeOwner?: 'qa' | 'tl';
  // ── Robylon email inboxes that belong to PCG: their events go to pcg_webhook_payloads, not the CX email pipeline.
  //    Absent = the built-in default list (lib/email/inbox.ts); a saved list, even an empty one, replaces it ──
  pcgEmailInboxes?: string[];
  // ── Email scoring rubric edits (only what differs from DEFAULT_EMAIL_PARAMETERS) ─
  emailRubric?: EmailRubric;
  // ── CSAT bifurcation mapping (solvable vs unsolvable dispositions) ─────────
  csatBifurcationMap?: Array<{ disposition: string; subDisposition: string; type: 'solvable' | 'unsolvable' }>;
}

export interface QADispositionEntry {
  email: string;
  dispositions: string[];
}

const DEFAULT_CONFIG: PortalConfig = {
  geminiApiKey: '',
  geminiApiKey2: '',
  geminiApiKey3: '',
  geminiApiKey4: '',
  geminiApiKey5: '',
  activeGeminiKey: 1,
  anthropicApiKey: '',
  llmProvider: 'gemini',
  geminiModel: 'gemini-3.5-flash',
  knowledgeBaseUrls: [],
  users: [],
  systemPrompt: '',
  conversationHistoryEnabled: false,
  isConfigured: false,
  pyannoteApiKey: '',
};

export async function readConfig(): Promise<PortalConfig> {
  // 1. KV store — persists admin changes on Vercel
  const fromKV = await storeGetConfig();
  if (fromKV?.isConfigured) return fromKV;

  // 2. Env vars — initial Vercel setup
  const fromEnv = readFromEnv();
  if (fromEnv.isConfigured) return fromEnv;

  // 3. File — local development
  try {
    const fs = require('fs');
    const path = require('path');
    const CONFIG_PATH = path.join(process.cwd(), 'portal-config.json');
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed.isConfigured) return { ...DEFAULT_CONFIG, ...parsed };
    }
  } catch (err: any) {
    console.error('[config] Failed to read portal-config.json:', err?.message ?? String(err));
  }

  return DEFAULT_CONFIG;
}

function readFromEnv(): PortalConfig {
  const geminiApiKey    = process.env.GEMINI_API_KEY     || '';
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY  || '';
  const llmProvider     = (process.env.LLM_PROVIDER as 'gemini' | 'claude') || 'gemini';
  const urlsRaw         = process.env.KNOWLEDGE_BASE_URLS || '';
  const usersRaw        = process.env.IR_USERS_JSON       || '';
  const iqsGeminiApiKey    = process.env.IQS_GEMINI_API_KEY    || '';
  const iqsAnthropicApiKey = process.env.IQS_ANTHROPIC_API_KEY || '';
  const pyannoteApiKey  = process.env.PYANNOTE_API_KEY || process.env.PYANNOTEAI_API_KEY || '';

  if ((!geminiApiKey && !anthropicApiKey) || !usersRaw) return DEFAULT_CONFIG;

  try {
    const users = JSON.parse(usersRaw);
    const knowledgeBaseUrls = urlsRaw ? urlsRaw.split('|||').filter(Boolean) : [];
    return {
      geminiApiKey, anthropicApiKey, llmProvider, knowledgeBaseUrls, users, isConfigured: true,
      ...(iqsGeminiApiKey    && { iqsGeminiApiKey }),
      ...(iqsAnthropicApiKey && { iqsAnthropicApiKey }),
      pyannoteApiKey,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function writeConfig(config: PortalConfig): Promise<void> {
  // Write to KV (Vercel) and file (local) in parallel
  await Promise.allSettled([
    storeSetConfig(config),
    writeToFile(config),
  ]);
}

async function writeToFile(config: PortalConfig): Promise<void> {
  try {
    const fs = require('fs');
    const path = require('path');
    const CONFIG_PATH = path.join(process.cwd(), 'portal-config.json');
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
  } catch {}
}
