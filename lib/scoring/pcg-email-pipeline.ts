/**
 * lib/scoring/pcg-email-pipeline.ts
 *
 * PCG Email Quality Evaluation Pipeline.
 * Uses the EXACT SAME PCG Knowledge Base engine (`lib/pcg/kb.ts`) as PCG Calls (`pcg-pipeline.ts`)
 * and PCG Chats (`pcg-chat-pipeline.ts`):
 *   - Shared Wint Wealth Drive KBs (bonds, KYC, taxation, liquidity, etc.)
 *   - Excludes CX AIF and CX MLD documents
 *   - Injects PCG-exclusive AIF (`lib/pcg/kb/pcg-aif-kb.txt`) and MLD (`lib/pcg/kb/pcg-mld-kb.txt`) KBs
 *
 * Evaluates strictly the specific outbound reply authored by the agent (RM or AM),
 * passing preceding email replies only as background context.
 */

import { GoogleGenAI } from '@google/genai';
import { readConfig } from '@/lib/config';
import { query } from '@/lib/cx/db';
import { getPcgEmailKbContextForScoring } from '@/lib/pcg/kb';
import { isExcludedFromPcgEmailEvaluation } from '@/lib/pcg/email-db';
import {
  buildEmailEvaluationPrompt,
  calculateEmailIQS,
  emailWeightMap,
  resolveEmailParameters,
  type ThreadSummary,
} from '@/lib/email/context-builder';
import { recordLlmUsage } from '@/lib/tokens/usage';

const DEFAULT_MODEL = 'gemini-2.5-flash';

function cleanEmailTextForEval(raw: string, stripQuoted = false): string {
  if (!raw) return '';
  let text = raw;

  if (/<\/?[a-z][\s\S]*?>/i.test(text) || /&(?:nbsp|amp|lt|gt|quot|#39|apos);/i.test(text)) {
    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/(?:&#39;|&apos;)/gi, "'");
  }

  text = text
    .replace(/\s+(?=\d{1,2}\.\s+[A-Z])/g, '\n')
    .replace(/\s+(?=•\s+)/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (stripQuoted) {
    const quoteMatch = text.match(
      /(?:^|\s)(On\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,4}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[\s,./-]+[\s\S]{5,180}?\s+wrote:|-{3,}\s*Original Message\s*-{3,}|From:\s+[^\n]+\s+Sent:\s+)/i
    );
    if (quoteMatch && quoteMatch.index !== undefined) {
      const head = text.slice(0, quoteMatch.index).trim();
      if (head) text = head;
    }
  }

  return text;
}

export interface PcgEmailScoringInput {
  ticketId: string;
  messageId: string;
  agentName: string;
  sentAt: string;
  subjectLine?: string | null;
  customerMessage: string;
  agentReplyText: string;
  historyCount: number;
  rawHistory?: string;
  threadSummary?: ThreadSummary | null;
  mergedTicketSummary?: string | null;
}

export interface PcgEmailScoringResult {
  iqsScore: number | null;
  compliancePassed: boolean;
  complianceReason: string;
  complianceFlags: Array<{
    gate: string;
    label: string;
    status: 'PASS' | 'FAIL' | 'NA';
    reason: string;
  }>;
  parameters: Record<string, any>;
  kbContextUsed: boolean;
  rawParsed: any;
  disposition?: string;
  subDisposition?: string;
  ticketSummary?: string;
  threadSummary?: ThreadSummary | null;
}

/**
 * Builds the PCG email evaluation prompt hydrated with the shared PCG Knowledge Base
 * (same KB corpus used for PCG Calls and PCG Chats).
 */
export async function buildPcgEmailScoringPrompt(input: PcgEmailScoringInput): Promise<{
  prompt: string;
  weights: Record<string, number>;
  kbContext: string;
  parameters: ReturnType<typeof resolveEmailParameters>;
}> {
  const config = await readConfig().catch(() => null);
  const parameters = resolveEmailParameters(config?.emailRubric);
  const weights = emailWeightMap(parameters);

  // Retrieve PCG Knowledge Base (identical corpus to PCG Calls & PCG Chats)
  const kbContext = await getPcgEmailKbContextForScoring(
    input.subjectLine,
    input.customerMessage,
    input.agentReplyText,
    6
  );

  const prompt = buildEmailEvaluationPrompt({
    parameters,
    promptText: {
      intro: config?.emailPromptIntro,
      compliance: config?.emailPromptCompliance,
    },
    knowledgeBase: kbContext,
    ticketId: input.ticketId,
    messageId: input.messageId,
    agentName: input.agentName,
    sentAt: input.sentAt,
    customerMessage: input.customerMessage || input.subjectLine || 'Customer inquiry',
    agentReplyText: input.agentReplyText,
    historyCount: input.historyCount,
    rawHistory: input.rawHistory,
    threadSummary: input.threadSummary,
    mergedTicketSummary: input.mergedTicketSummary,
  });

  return { prompt, weights, kbContext, parameters };
}

/**
 * Evaluates a single PCG outbound email reply with Gemini using the shared PCG KBs.
 * Does NOT touch any database tables.
 */
export async function evaluatePcgEmailReply(
  input: PcgEmailScoringInput
): Promise<PcgEmailScoringResult> {
  const config = await readConfig().catch(() => ({} as any));
  const apiKey =
    config.iqsGeminiApiKey ||
    config.geminiApiKey ||
    process.env.GEMINI_API_KEY ||
    '';

  if (!apiKey) {
    throw new Error('No Gemini API key configured in portal-config or environment');
  }

  const model = config.geminiModel || DEFAULT_MODEL;
  const ai = new GoogleGenAI({ apiKey });

  const { prompt, weights, kbContext, parameters } = await buildPcgEmailScoringPrompt(input);

  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
  });
  await recordLlmUsage(response, { model, feature: 'email_evaluation' });

  const text = response.text || '{}';
  let parsed: any = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const rawParamScores = parsed.parameter_scores || parsed.parameters || {};
  const parameterReasoning = parsed.parameter_reasoning || parsed.parameterReasoning || {};

  const structuredParameters: Record<string, any> = {};
  for (const p of parameters) {
    const rawVal = String(rawParamScores[p.key] || rawParamScores[p.name] || 'no').trim().toLowerCase();
    const scoreVal: 'yes' | 'half' | 'no' | 'na' =
      rawVal === 'yes' || rawVal === 'pass'
        ? 'yes'
        : rawVal === 'half' || rawVal === 'partial'
        ? 'half'
        : rawVal === 'na' || rawVal === 'not_applicable'
        ? 'na'
        : 'no';

    const maxScore = p.defaultWeight;
    const earnedScore = scoreVal === 'yes' ? maxScore : scoreVal === 'half' ? Math.round(maxScore * 0.5 * 10) / 10 : 0;
    const reasoning = parameterReasoning[p.key] || parameterReasoning[p.name] || '';

    structuredParameters[p.key] = {
      name: p.name,
      weight: p.defaultWeight,
      score: scoreVal,
      earnedScore,
      maxScore,
      reasoning,
    };
  }

  const calculatedScore = calculateEmailIQS(rawParamScores, weights);
  const iqsScore = calculatedScore !== null && !isNaN(calculatedScore)
    ? calculatedScore
    : Number(parsed.quality_score ?? 0);

  const normalizeGateStatus = (val: any): 'PASS' | 'FAIL' | 'NA' => {
    const s = String(val || '').trim().toLowerCase();
    if (s === 'fail' || s === 'breach') return 'FAIL';
    if (s === 'na' || s === 'not_applicable' || s === 'n/a') return 'NA';
    return 'PASS';
  };

  const gatesRaw = parsed.compliance_gates || parsed.complianceGates || {};
  const complianceFlags: PcgEmailScoringResult['complianceFlags'] = [
    {
      gate: 'G1_no_advice',
      label: 'G1: Advice (No Investment / Tax Advice)',
      status: normalizeGateStatus(gatesRaw.G1_no_advice?.status ?? gatesRaw.G1?.status),
      reason: String(gatesRaw.G1_no_advice?.reasoning ?? gatesRaw.G1?.reasoning ?? ''),
    },
    {
      gate: 'G2_no_fabrication',
      label: 'G2: Fabrication (No Fabricated Facts)',
      status: normalizeGateStatus(gatesRaw.G2_no_fabrication?.status ?? gatesRaw.G2?.status),
      reason: String(gatesRaw.G2_no_fabrication?.reasoning ?? gatesRaw.G2?.reasoning ?? ''),
    },
    {
      gate: 'G3_identity_first',
      label: 'G3: Identity (Identity Verified First)',
      status: normalizeGateStatus(gatesRaw.G3_identity_first?.status ?? gatesRaw.G3?.status),
      reason: String(gatesRaw.G3_identity_first?.reasoning ?? gatesRaw.G3?.reasoning ?? ''),
    },
  ];

  // NA gates do not trigger a compliance breach
  const compliancePassed = !complianceFlags.some((g) => g.status === 'FAIL');
  const complianceReason = compliancePassed
    ? 'All applicable compliance gates passed.'
    : complianceFlags
        .filter((g) => g.status === 'FAIL')
        .map((g) => `${g.label}: ${g.reason || 'Breach flagged'}`)
        .join(' | ');

  const disposition = String(parsed.disposition || parsed.disposition_l1 || parsed.intent || '').trim() || undefined;
  const subDisposition = String(parsed.sub_disposition || parsed.disposition_l2 || '').trim() || undefined;
  const ticketSummary = String(parsed.ticket_summary || parsed.summary || '').trim() || undefined;
  const threadSummary = parsed.thread_summary && typeof parsed.thread_summary === 'object' ? parsed.thread_summary : null;

  return {
    iqsScore,
    compliancePassed,
    complianceReason,
    complianceFlags,
    parameters: structuredParameters,
    kbContextUsed: Boolean(kbContext),
    rawParsed: parsed,
    disposition,
    subDisposition,
    ticketSummary,
    threadSummary,
  };
}

/**
 * End-to-end evaluation runner for a single PCG email reply:
 * 1. Reads the pending reply & preceding context from pcg_email_evaluations / pcg_email_conversations.
 * 2. Evaluates the reply with Gemini against the 7 PCG parameters, 3 compliance tripwires, and shared PCG KBs.
 * 3. Persists the evaluated IQS score, compliance status, and parameter scorecard to the database with `evaluation_status = 'Completed'`.
 */
export async function evaluatePcgEmailReplySync(messageId: string): Promise<any> {
  const rows = await query<any>(
    `SELECT e.*, 
            COALESCE(NULLIF(e.chat_id, ''), c.chat_id) as chat_id, 
            c.transcript as conv_transcript,
            COALESCE(e.preceding_thread_summary, c.thread_summary) as thread_summary
     FROM pcg_email_evaluations e
     LEFT JOIN pcg_email_conversations c ON e.ticket_id = c.ticket_id
     WHERE e.message_id = $1
     LIMIT 1`,
    [messageId]
  );

  if (!rows || rows.length === 0) {
    throw new Error(`PCG email evaluation record not found for message_id: ${messageId}`);
  }
  const row = rows[0];

  // Head of PCG (Indrajit Das) is strictly excluded from quality scoring
  if (isExcludedFromPcgEmailEvaluation(row.rm_name)) {
    await query(
      `UPDATE pcg_email_evaluations SET
        evaluation_status = 'Completed',
        compliance_passed = true,
        compliance_reason = 'Excluded from QA evaluation (Head of PCG)',
        updated_at = NOW()
       WHERE message_id = $1`,
      [messageId]
    );
    return { excluded: true, rmName: row.rm_name };
  }

  // Preceding thread context extraction
  const transcript: any[] =
    Array.isArray(row.thread_replies) && row.thread_replies.length > 0
      ? row.thread_replies
      : Array.isArray(row.conv_transcript)
      ? row.conv_transcript
      : [];

  const replyIdx = transcript.findIndex((t: any) => t.id === messageId);
  const preceding =
    replyIdx >= 0
      ? transcript.slice(0, replyIdx)
      : transcript.filter((t: any) => t.id !== messageId);

  const rawHistory = preceding
    .map((t: any, idx: number) => {
      const isNote = t.direction === 'internal' || t.messageType === 'note';
      const role = isNote
        ? 'INTERNAL NOTE (context only)'
        : t.authorRole
        ? String(t.authorRole).toUpperCase()
        : t.direction === 'inbound'
        ? 'CUSTOMER'
        : 'AGENT';
      const sender = t.authorName || 'Participant';
      const turnBody = cleanEmailTextForEval(String(t.content || t.snippet || ''), true);
      return `[Turn ${idx + 1} - ${role} (${sender})]\n${turnBody}`;
    })
    .join('\n\n---\n\n');

  const cleanCustomerMsg = cleanEmailTextForEval(
    row.customer_message || row.subject_line || 'Customer inquiry',
    true
  );
  const cleanAgentReply = cleanEmailTextForEval(row.agent_reply_text || '', true);

  try {
    const scoringResult = await evaluatePcgEmailReply({
      ticketId: row.ticket_id,
      messageId: row.message_id,
      agentName: row.rm_name,
      sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : new Date().toISOString(),
      subjectLine: row.subject_line,
      customerMessage: cleanCustomerMsg || row.subject_line || 'Customer inquiry',
      agentReplyText: cleanAgentReply,
      historyCount: preceding.length,
      rawHistory,
      threadSummary: row.thread_summary || row.preceding_thread_summary || null,
      mergedTicketSummary: row.ticket_summary,
    });

    const iqsScore = scoringResult.iqsScore ?? 0;
    const verdict =
      iqsScore >= 90
        ? 'excellent'
        : iqsScore >= 80
        ? 'meets_expectations'
        : iqsScore >= 70
        ? 'coaching'
        : 'remediation';

    const strengths: string[] =
      Array.isArray(scoringResult.rawParsed?.strengths) && scoringResult.rawParsed.strengths.length > 0
        ? scoringResult.rawParsed.strengths
        : [
            scoringResult.compliancePassed ? 'Compliance gates verified' : 'Prompt communication',
            iqsScore >= 80 ? 'Clear and structured explanation' : 'Addressed customer inquiry',
          ];

    const areasForImprovement: string[] = Array.isArray(
      scoringResult.rawParsed?.areas_for_improvement
    )
      ? scoringResult.rawParsed.areas_for_improvement
      : Array.isArray(scoringResult.rawParsed?.areasForImprovement)
      ? scoringResult.rawParsed.areasForImprovement
      : [];

    const finalDisposition = scoringResult.disposition || null;
    const finalSubDisposition = scoringResult.subDisposition || null;
    const finalTicketSummary = scoringResult.ticketSummary || null;
    const finalThreadSummary = scoringResult.threadSummary || null;

    await query(
      `UPDATE pcg_email_evaluations SET
        evaluation_status = 'Completed',
        iqs_score = $1,
        verdict = $2,
        compliance_passed = $3,
        compliance_reason = $4,
        compliance_flags = $5::jsonb,
        parameters = $6::jsonb,
        strengths = $7::jsonb,
        areas_for_improvement = $8::jsonb,
        ticket_summary = COALESCE($9, ticket_summary),
        preceding_thread_summary = COALESCE($10::jsonb, preceding_thread_summary),
        intent_l1 = COALESCE($11, intent_l1),
        intent_l2 = COALESCE($12, intent_l2),
        evaluated_at = NOW(),
        updated_at = NOW()
       WHERE message_id = $13`,
      [
        iqsScore,
        verdict,
        scoringResult.compliancePassed,
        scoringResult.complianceReason,
        JSON.stringify(scoringResult.complianceFlags),
        JSON.stringify(scoringResult.parameters),
        JSON.stringify(strengths),
        JSON.stringify(areasForImprovement),
        finalTicketSummary,
        finalThreadSummary ? JSON.stringify(finalThreadSummary) : null,
        finalDisposition,
        finalSubDisposition,
        messageId,
      ]
    );

    // Also persist disposition and thread summary to pcg_email_conversations
    if (row.ticket_id && (finalDisposition || finalThreadSummary)) {
      await query(
        `UPDATE pcg_email_conversations SET
          intent_l1 = COALESCE($1, intent_l1),
          thread_summary = COALESCE($2::jsonb, thread_summary),
          updated_at = NOW()
         WHERE ticket_id = $3`,
        [
          finalDisposition,
          finalThreadSummary ? JSON.stringify(finalThreadSummary) : null,
          row.ticket_id,
        ]
      ).catch(() => {});
    }

    return {
      messageId,
      iqsScore,
      verdict,
      compliancePassed: scoringResult.compliancePassed,
      parameters: scoringResult.parameters,
    };
  } catch (err: any) {
    console.error(`[pcg-email-eval] Failed evaluating ${messageId}:`, err);
    await query(
      `UPDATE pcg_email_evaluations SET
        evaluation_status = 'Failed',
        compliance_reason = $1,
        updated_at = NOW()
       WHERE message_id = $2`,
      [err?.message || 'Evaluation error', messageId]
    ).catch(() => {});
    throw err;
  }
}
