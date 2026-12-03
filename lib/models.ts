export const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-6';
export const CAPABLE_GEMINI_MODEL = 'gemini-3-flash-preview';


// Named models selectable for QA (IQS) scoring. The id is sent to the provider as-is.
export const SCORING_MODELS = [
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', provider: 'gemini' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'gemini' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)', provider: 'gemini' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', provider: 'claude' },
  { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', provider: 'claude' },
] as const;

export type ScoringModel = (typeof SCORING_MODELS)[number];

export const isScoringModel = (id: unknown): id is ScoringModel['id'] => SCORING_MODELS.some(m => m.id === id);

// Unset (or unknown) scoringModel falls back to the old behaviour: llmProvider picks the default model.
export function resolveScoringModel(config: { scoringModel?: string; llmProvider?: string }): ScoringModel {
  const named = SCORING_MODELS.find(m => m.id === config.scoringModel);
  if (named) return named;
  const id = config.llmProvider === 'claude' ? DEFAULT_CLAUDE_MODEL : DEFAULT_GEMINI_MODEL;
  return SCORING_MODELS.find(m => m.id === id)!;
}
