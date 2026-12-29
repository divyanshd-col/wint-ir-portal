import {
  CSAT_REASON_CATEGORIES,
  CSAT_SIDE_LABELS,
  formatCsatLabel,
  isBadOrCbbCsat,
  type CsatReasonCategoryDef,
  type CsatReasonSide,
} from './csat-reason';

export interface CsatClassificationResult {
  category: string;
  side: CsatReasonSide;
  summary: string;
}

function matchCategory(
  input: string | null | undefined,
  categories: readonly CsatReasonCategoryDef[]
): CsatReasonCategoryDef {
  const norm = String(input || '').trim().toLowerCase();
  const exact = categories.find(
    c => c.label.toLowerCase() === norm || c.id.toLowerCase() === norm
  );
  if (exact) return exact;
  return (
    categories.find(c => c.id === 'others' || c.label.toLowerCase() === 'others') ||
    categories[categories.length - 1] ||
    CSAT_REASON_CATEGORIES[CSAT_REASON_CATEGORIES.length - 1]
  );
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
  categories?: readonly CsatReasonCategoryDef[];
}): Promise<CsatClassificationResult> {
  const activeCats = params.categories && params.categories.length > 0 ? params.categories : CSAT_REASON_CATEGORIES;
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

  const categoryListText = activeCats.map(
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
  const matched = matchCategory(parsed?.category, activeCats);
  const summary = String(parsed?.summary || '').trim().slice(0, 500) ||
    'Customer left a low rating; please review the conversation for context.';

  return {
    category: matched.label,
    side: matched.side,
    summary,
  };
}

/**
 * Safe background hook called when a chat receives a CSAT rating or finishes scoring.
 * Respects the Admin "AI explanation" toggle and live categories from DB.
 * Never throws, never overwrites an existing tag, and runs only for Bad / Could Be Better chats.
 */
export async function maybeTagCsatReasonInBackground(chatId: string): Promise<void> {
  try {
    if (!chatId) return;
    const { query } = await import('./cx/db');
    const { getActiveCsatCategories, getCsatReviewSettings } = await import('./csat-reason-db');

    const settings = await getCsatReviewSettings();
    if (!settings.aiEnabled) return;

    const rows = await query<{
      chat_id: string;
      csat_score: number | null;
      csat_label: string | null;
      csat_reason_category: string | null;
      disposition: string | null;
      transcript: any;
    }>(
      `SELECT id::text AS chat_id,
              csat_score,
              csat_label,
              csat_reason_category,
              tags->>'disposition' AS disposition,
              transcript
       FROM conversations
       WHERE id::text = $1
       LIMIT 1`,
      [chatId]
    );
    const conv = rows[0];
    if (!conv) return;
    if (conv.csat_reason_category) return;
    if (!isBadOrCbbCsat(conv.csat_label, conv.csat_score)) return;
    if (!conv.transcript) return;

    let transcriptText = '';
    if (typeof conv.transcript === 'string') {
      transcriptText = conv.transcript;
    } else if (Array.isArray(conv.transcript)) {
      transcriptText = conv.transcript
        .map((m: any) => `${m?.sender || m?.sender_type || m?.role || 'User'}: ${m?.content || m?.text || m?.message || ''}`)
        .join('\n');
    } else {
      transcriptText = JSON.stringify(conv.transcript);
    }
    if (!transcriptText.trim()) return;

    const categories = await getActiveCsatCategories();
    const res = await classifyCsatReasonWithAI({
      chatId: conv.chat_id,
      csatLabel: conv.csat_label || (conv.csat_score === 1 ? 'bad' : 'could_be_better'),
      disposition: conv.disposition,
      transcriptText,
      categories,
    });

    // Guard against races: only write if still untagged
    await query(
      `UPDATE conversations
       SET csat_reason_category = $2,
           csat_reason_side = $3,
           csat_reason_summary = $4,
           updated_at = NOW()
       WHERE id::text = $1
         AND csat_reason_category IS NULL`,
      [conv.chat_id, res.category, res.side, res.summary]
    );
  } catch (err) {
    console.warn('[csat-reason-ai] background tag skipped:', (err as Error)?.message || err);
  }
}
