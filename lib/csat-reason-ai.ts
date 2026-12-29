import {
  CSAT_REASON_CATEGORIES,
  CSAT_SIDE_LABELS,
  formatCsatLabel,
  normalizeCsatCategory,
  type CsatReasonSide,
} from './csat-reason';

export interface CsatClassificationResult {
  category: string;
  side: CsatReasonSide;
  summary: string;
}

/**
 * Server-only helper that uses Gemini to classify why a customer gave a Bad or Could Be Better CSAT rating.
 * Kept separate from lib/csat-reason.ts so client components never pull in server/DB modules.
 */
export async function classifyCsatReasonWithAI(params: {
  chatId: string;
  csatLabel: string;
  disposition?: string | null;
  transcriptText: string;
}): Promise<CsatClassificationResult> {
  const { GoogleGenAI } = await import('@google/genai');
  const { readConfig } = await import('./config');
  const config = await readConfig().catch(() => null);
  const apiKey =
    config?.geminiApiKey ||
    config?.geminiApiKey2 ||
    config?.geminiApiKey3 ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey) {
    throw new Error('Missing Gemini API key in portal config / env for CSAT reason classification');
  }

  const categoryListText = CSAT_REASON_CATEGORIES.map(
    c => `- "${c.label}" (${CSAT_SIDE_LABELS[c.side]}): ${c.description}`
  ).join('\n');

  const prompt = `You are a neutral customer-experience quality analyst for Wint Wealth (fixed-income/bonds investment platform).

A customer rated the chat below as "${formatCsatLabel(params.csatLabel)}".
Disposition: ${params.disposition || 'Unknown'}
Chat ID: ${params.chatId}

Read the conversation carefully and determine the single BEST reason why the customer likely gave this rating.
Choose EXACTLY one category label from the list below. Use "Others" ONLY if none of the specific categories fit.

Categories:
${categoryListText}

Respond ONLY with valid JSON (no markdown fences):
{
  "category": "<exact category label from the list above>",
  "summary": "<1 to 2 short plain-English sentences explaining why the customer likely gave this rating, mentioning clearly whether the agent handled things properly or missed something>"
}

Conversation transcript:
${params.transcriptText.slice(0, 14000)}`;

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });

  const raw = (response.text || '').trim();
  const parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```\s*$/, ''));
  const matched = normalizeCsatCategory(parsed?.category);
  const summary = String(parsed?.summary || '').trim().slice(0, 500) ||
    'Customer left a low rating; please review the conversation for context.';

  return {
    category: matched.label,
    side: matched.side,
    summary,
  };
}
