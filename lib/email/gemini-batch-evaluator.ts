/**
 * lib/email/gemini-batch-evaluator.ts
 *
 * Implements automated batch quality evaluation using Gemini Batch API (`@google/genai`).
 * Handles:
 * - 3:00 PM batch and overnight batch scheduling
 * - Context building (<= 3 vs > 3 emails & merged ticket history)
 * - Submitting Batch jobs via ai.batches.create
 * - Checking & collecting batch results via ai.batches.get
 * - Updating email_reply_evaluations
 * - Triggering compliance alerts for breaches
 */

import { GoogleGenAI } from '@google/genai';
import { query } from '@/lib/cx/db';
import { readConfig } from '@/lib/config';
import { getKbContextForScoring } from '../scoring/engine';
import { buildEmailEvaluationPrompt, calculateEmailIQS, emailWeightMap, missingEmailParameters, resolveEmailParameters, stripQuotedEmailChain, ThreadSummary } from './context-builder';
import { recordItemFailure } from '@/lib/system-health/logger';
import { sendEmailComplianceSlackAlert } from './compliance-alert';
import { recordLlmUsage } from '@/lib/tokens/usage';

const DEFAULT_MODEL = 'gemini-2.5-flash';

interface CxAttachment {
  filename: string;
  contentType: string;
  url?: string;
  inline?: boolean;
  source: 'customer' | 'agent';
}

/**
 * Builds the full ordered preceding thread (customer emails, agent replies,
 * AI replies, internal notes) and extracts attachments + latest customer message.
 */
async function buildCxThreadContext(opts: {
  ticketId: string;
  chatId?: string | null;
  messageId: string;
  sentAt: Date | string;
  subjectLine?: string | null;
  existingCustomerMessage?: string | null;
}): Promise<{
  historyCount: number;
  rawHistory: string;
  latestCustomerMessage: string;
  attachments: CxAttachment[];
}> {
  const ids = Array.from(new Set([opts.chatId, opts.ticketId].filter(Boolean).map(String)));
  const sentIso = new Date(opts.sentAt).toISOString();

  const events = ids.length > 0
    ? await query<any>(
      `SELECT event_type, received_at, payload
         FROM robylon_webhook_payloads
         WHERE source = 'email'
           AND chat_id = ANY($1::text[])
           AND event_type IN ('TICKET_CREATED', 'NEW_MESSAGE', 'REPLY_SENT', 'INTERNAL_NOTE_ADDED')
           AND COALESCE((payload->'data'->'message'->>'created_at')::timestamptz, received_at) <= ($2::timestamptz + INTERVAL '5 seconds')
         ORDER BY COALESCE((payload->'data'->'message'->>'created_at')::timestamptz, received_at) ASC`,
      [ids, sentIso]
    ).catch(() => [])
    : [];

  const turns: string[] = [];
  const attachments: CxAttachment[] = [];
  const seenAttUrls = new Set<string>();
  let latestCustFromEvents = '';

  for (const ev of events) {
    const p = ev.payload || {};
    const msg = p.data?.message || {};
    const evMsgId = String(msg.message_id || p.data?.message_id || p.message_id || p.event_id || '');
    const isCurrentReply = ev.event_type === 'REPLY_SENT' && evMsgId && evMsgId === String(opts.messageId);

    const rawBody = String(msg.content || p.data?.content || p.content || '');
    const cleanBody = stripQuotedEmailChain(rawBody);
    const ts = msg.created_at || p.created_at || ev.received_at;
    const tsStr = ts ? new Date(ts).toISOString() : '';

    let roleLabel = 'AGENT';
    let sourceRole: 'customer' | 'agent' = 'agent';
    if (ev.event_type === 'INTERNAL_NOTE_ADDED') {
      roleLabel = 'INTERNAL NOTE (context only)';
    } else if (ev.event_type === 'NEW_MESSAGE' || ev.event_type === 'TICKET_CREATED') {
      roleLabel = 'CUSTOMER';
      sourceRole = 'customer';
      if (cleanBody) latestCustFromEvents = cleanBody;
    } else if (ev.event_type === 'REPLY_SENT') {
      const handledBy = String(p.handled_by || msg.author_type || '').toUpperCase();
      roleLabel = handledBy === 'AI' ? 'AI BOT' : 'AGENT';
    }

    const rawAtts = Array.isArray(msg.attachments)
      ? msg.attachments
      : (Array.isArray(p.data?.attachments) ? p.data.attachments : []);
    for (const a of rawAtts) {
      if (!a || !a.filename) continue;
      const key = String(a.url || `${a.filename}:${sourceRole}`);
      if (seenAttUrls.has(key)) continue;
      seenAttUrls.add(key);
      attachments.push({
        filename: String(a.filename),
        contentType: String(a.content_type || a.contentType || 'application/octet-stream'),
        url: a.url ? String(a.url) : undefined,
        inline: Boolean(a.inline),
        source: sourceRole,
      });
    }

    if (isCurrentReply || !cleanBody) continue;
    const sender = String(msg.sender || msg.sender_name || p.human_agent_info?.name || (sourceRole === 'customer' ? 'Customer' : 'Agent')).trim();
    turns.push(`[Turn ${turns.length + 1} - ${roleLabel} (${sender}) at ${tsStr}]:\n${cleanBody}`);
  }

  // Cap rawHistory at 18,000 chars keeping the most recent turns if a thread is very long
  let rawHistory = turns.join('\n\n---\n\n');
  if (rawHistory.length > 18000) {
    rawHistory = `[...earlier turns truncated for length...]\n\n` + rawHistory.slice(-18000);
  }

  const existing = String(opts.existingCustomerMessage || '').trim();
  const subj = String(opts.subjectLine || '').trim();
  const latestCustomerMessage =
    (existing && existing !== subj ? existing : '') ||
    latestCustFromEvents ||
    subj ||
    'Customer inquiry';

  return {
    historyCount: turns.length,
    rawHistory,
    latestCustomerMessage,
    attachments,
  };
}

/** Downloads up to 4 PDF/image attachments (<= 4MB each) as Gemini inlineData parts. */
async function fetchMultimodalAttachments(attachments: CxAttachment[]): Promise<any[]> {
  const candidates = attachments
    .filter((a) => a.url && /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf)$/i.test(a.contentType))
    .slice(-4);

  const parts: any[] = [];
  for (const att of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(att.url!, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) continue;
      if (/pdf/i.test(att.contentType) && buf.subarray(0, 5).toString('ascii') !== '%PDF-') continue;
      parts.push({ text: `[Attachment: ${att.filename} (${att.contentType}) from ${att.source}]` });
      parts.push({ inlineData: { mimeType: att.contentType, data: buf.toString('base64') } });
    } catch {
      // Best-effort attachment fetch
    }
  }
  return parts;
}

/** Persists the 4-part thread_summary and ticket_summary onto email_conversations. */
async function persistCxThreadSummary(ticketId: string, parsed: any): Promise<void> {
  if (!ticketId) return;
  const ts = parsed?.thread_summary && typeof parsed.thread_summary === 'object' ? parsed.thread_summary : {};
  const coreQuery = String(ts.core_query || parsed?.core_query || parsed?.customer_query_summary || '').trim();
  const actionsTaken = String(ts.actions_taken || '').trim();
  const pendingAction = String(ts.pending_action || '').trim();
  const commitmentsSet = String(ts.commitments_set || '').trim();
  const ticketSummary = String(parsed?.ticket_summary || parsed?.summary || '').trim();

  if (!coreQuery && !ticketSummary) return;

  await query(
    `UPDATE email_conversations
     SET thread_summary = jsonb_build_object(
       'core_query', COALESCE(NULLIF($1::text, ''), thread_summary->>'core_query', ''),
       'actions_taken', COALESCE(NULLIF($2::text, ''), thread_summary->>'actions_taken', ''),
       'pending_action', COALESCE(NULLIF($3::text, ''), thread_summary->>'pending_action', ''),
       'commitments_set', COALESCE(NULLIF($4::text, ''), thread_summary->>'commitments_set', ''),
       'ticket_summary', COALESCE(NULLIF($5::text, ''), thread_summary->>'ticket_summary', '')
     ),
     updated_at = NOW()
     WHERE id = $6`,
    [coreQuery, actionsTaken, pendingAction, commitmentsSet, ticketSummary, ticketId]
  ).catch(err => console.warn(`[gemini-batch] Failed to update thread_summary for ticket ${ticketId}:`, err.message));
}

/** What an admin edited in Settings (Scoring Rubric + Prompts): the seven parameters and the two instruction blocks. */
async function loadEmailParameters() {
  const config = await readConfig().catch(() => null);
  return { config, parameters: resolveEmailParameters(config?.emailRubric), promptText: { intro: config?.emailPromptIntro, compliance: config?.emailPromptCompliance } };
}

/** Low temperature: the same email should get (nearly) the same score every time it is evaluated. */
const EVAL_GENERATION = { responseMimeType: 'application/json', temperature: 0.1 };

/** A blank or partial AI answer (#517). Thrown instead of saving it as Completed with IQS 0, so the reply is scored again. */
function blankOutputError(missing: string[], rawText: string): Error {
  return new Error(`AI returned no verdict for: ${missing.join(', ')}. Raw output: ${String(rawText).slice(0, 300)}`);
}

const KB_MAX_CHARS = 15_000;

/** Knowledge-base excerpts for this email, found the same way as for chats and calls (subject + start of the customer's message).
 *  Never throws: no excerpt just means the prompt says none was found. */
async function emailKnowledgeBase(config: any, subject: string | null | undefined, customerMessage: string | null | undefined): Promise<string> {
  const query = `${subject || ''} ${(customerMessage || '').replace(/\s+/g, ' ').slice(0, 400)}`.trim();
  if (!query) return '';
  const kb = await getKbContextForScoring(query, '', '', config, true);
  // The shared retriever can return ~70k characters for one query; keep the prompt (and the Gemini cost per email) bounded.
  return kb.length > KB_MAX_CHARS ? `${kb.slice(0, KB_MAX_CHARS)}\n[…excerpt shortened]` : kb;
}

async function getGeminiClient(): Promise<{ ai: GoogleGenAI; model: string }> {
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
  return { ai: new GoogleGenAI({ apiKey }), model };
}

/**
 * 1. Submits all pending replies to Gemini Batch API.
 * Called at 3:00 PM and Overnight (or manually via admin API).
 */
export async function submitPendingEmailBatchJob(options?: {
  cutoffTime?: string; // Optional ISO timestamp cutoff
  limit?: number;
}): Promise<{
  success: boolean;
  batchJobName?: string;
  count: number;
  message?: string;
}> {
  const { ai, model } = await getGeminiClient();
  const email = await loadEmailParameters();

  // Fetch pending replies
  let sql = `
    SELECT e.id, e.ticket_id, e.message_id, e.agent_id, e.agent_name, e.sent_at,
           e.customer_message, e.agent_reply_text,
           c.chat_id, c.subject_line, c.thread_summary, c.merged_into_ticket_id, c.status as ticket_status
    FROM email_reply_evaluations e
    JOIN email_conversations c ON e.ticket_id = c.id
    WHERE e.evaluation_status = 'Pending'
      AND e.sent_at >= NOW() - INTERVAL '7 days'
  `;
  const params: any[] = [];

  if (options?.cutoffTime) {
    params.push(options.cutoffTime);
    sql += ` AND e.sent_at <= $${params.length}`;
  }

  sql += ` ORDER BY e.sent_at ASC`;
  if (options?.limit) {
    params.push(options.limit);
    sql += ` LIMIT $${params.length}`;
  }

  const pendingRows = await query(sql, params);

  if (!pendingRows || pendingRows.length === 0) {
    return {
      success: true,
      count: 0,
      message: 'No pending email replies waiting for evaluation.',
    };
  }

  // Build inlined requests with respective ticket contexts
  const inlinedRequests: any[] = [];
  const processedMessageIds: string[] = [];

  // Performance optimization: Pre-fetch prior replies for all tickets in batch in a single query
  const ticketIds = Array.from(new Set(pendingRows.map((r: any) => r.ticket_id)));
  const allPriorReplies = await query(
    `SELECT ticket_id, agent_name, agent_reply_text, sent_at
     FROM email_reply_evaluations
     WHERE ticket_id = ANY($1::varchar[])
     ORDER BY sent_at ASC`,
    [ticketIds]
  ).catch(() => []);

  const priorRepliesByTicket = new Map<string, any[]>();
  for (const pr of (allPriorReplies || [])) {
    const list = priorRepliesByTicket.get(pr.ticket_id) || [];
    list.push(pr);
    priorRepliesByTicket.set(pr.ticket_id, list);
  }

  for (const row of pendingRows) {
    // 1. Build full ordered thread history, attachments, and latest customer message
    const ctx = await buildCxThreadContext({
      ticketId: row.ticket_id,
      chatId: row.chat_id,
      messageId: row.message_id,
      sentAt: row.sent_at,
      subjectLine: row.subject_line,
      existingCustomerMessage: row.customer_message,
    });

    // 2. Fetch merged ticket context if any
    let mergedContext: string | null = null;
    if (row.ticket_status === 'MERGED' || row.merged_into_ticket_id) {
      mergedContext = `Ticket merged into ${row.merged_into_ticket_id || 'primary ticket'}`;
    }

    const promptText = buildEmailEvaluationPrompt({
      parameters: email.parameters,
      promptText: email.promptText,
      knowledgeBase: await emailKnowledgeBase(email.config, row.subject_line, ctx.latestCustomerMessage),
      ticketId: row.ticket_id,
      messageId: row.message_id,
      agentName: row.agent_name || 'Agent',
      sentAt: new Date(row.sent_at).toISOString(),
      customerMessage: ctx.latestCustomerMessage,
      agentReplyText: row.agent_reply_text || '',
      historyCount: ctx.historyCount,
      rawHistory: ctx.rawHistory,
      threadSummary: row.thread_summary as ThreadSummary | null,
      mergedTicketSummary: mergedContext,
      attachments: ctx.attachments,
    });

    inlinedRequests.push({
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      metadata: {
        message_id: String(row.message_id),
        ticket_id: String(row.ticket_id),
        agent_name: String(row.agent_name || 'Unknown'),
        agent_id: row.agent_id ? String(row.agent_id) : '',
        sent_at: new Date(row.sent_at).toISOString(),
      },
      config: EVAL_GENERATION,
    });

    processedMessageIds.push(row.message_id);
  }

  // Submit Batch Job to Gemini
  console.log(`[gemini-batch] Submitting ${inlinedRequests.length} email replies to model ${model}…`);
  const batchJob = await ai.batches.create({
    model,
    src: inlinedRequests,
  });

  const batchJobName = batchJob.name || `batches/${Date.now()}`;
  console.log(`[gemini-batch] Created Batch Job: ${batchJobName} (State: ${batchJob.state})`);

  // Update rows in database to In_Batch
  await query(
    `UPDATE email_reply_evaluations
     SET evaluation_status = 'In_Batch',
         batch_job_id = $1,
         updated_at = NOW()
     WHERE message_id = ANY($2::text[])`,
    [batchJobName, processedMessageIds]
  );

  return {
    success: true,
    batchJobName,
    count: inlinedRequests.length,
    message: `Batch job submitted successfully with ${inlinedRequests.length} evaluations.`,
  };
}

/**
 * 2. Checks all active batch jobs and collects finished results.
 */
export async function collectAndProcessEmailBatchResults(targetJobName?: string): Promise<{
  activeJobsCount: number;
  completedJobsCount: number;
  evaluatedRepliesCount: number;
  details: any[];
}> {
  const { ai, model } = await getGeminiClient();
  const emailWeights = emailWeightMap((await loadEmailParameters()).parameters);

  // Find all distinct batch jobs currently In_Batch
  let jobsToPoll: string[] = [];
  if (targetJobName) {
    jobsToPoll = [targetJobName];
  } else {
    const rows = await query(
      `SELECT DISTINCT batch_job_id 
       FROM email_reply_evaluations 
       WHERE evaluation_status = 'In_Batch' AND batch_job_id IS NOT NULL`
    );
    jobsToPoll = (rows || []).map((r: any) => r.batch_job_id);
  }

  if (jobsToPoll.length === 0) {
    return {
      activeJobsCount: 0,
      completedJobsCount: 0,
      evaluatedRepliesCount: 0,
      details: [],
    };
  }

  let completedJobsCount = 0;
  let evaluatedRepliesCount = 0;
  const details: any[] = [];

  for (const jobName of jobsToPoll) {
    try {
      const job = await ai.batches.get({ name: jobName });
      const stateStr = String(job.state);
      console.log(`[gemini-batch] Polled job ${jobName}: State = ${stateStr}`);

      if (stateStr === 'JOB_STATE_SUCCEEDED' || stateStr === 'SUCCEEDED') {
        completedJobsCount++;
        const inlinedResponses: any[] =
          (job as any).dest?.inlinedResponses ||
          (job as any).inlinedResponses ||
          [];

        // A job can be collected again (asked for by name, or after a run that died), so count only replies still waiting.
        const waiting = new Set((await query(
          `SELECT message_id FROM email_reply_evaluations WHERE batch_job_id = $1 AND evaluation_status = 'In_Batch'`,
          [jobName]
        ) || []).map((r: any) => r.message_id));
        const jobModel = String((job as any).model || model).replace(/^models\//, '');

        for (const item of inlinedResponses) {
          if (waiting.has(item.metadata?.message_id)) await recordLlmUsage(item.response, { model: jobModel, feature: 'email_evaluation', batch: true });
          const messageId = item.metadata?.message_id;
          if (!messageId) continue;

          try {
            if (item.error) {
              console.error(`[gemini-batch] Item error for message ${messageId}:`, item.error);
              await query(
                `UPDATE email_reply_evaluations
                 SET evaluation_status = 'Failed',
                     qa_notes = $1,
                     updated_at = NOW()
                 WHERE message_id = $2`,
                [JSON.stringify(item.error), messageId]
              );
              continue;
            }

            const rawText =
              item.response?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';

            let parsedResult: any = {};
            try {
              parsedResult = JSON.parse(rawText);
            } catch {
              const cleaned = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
              try {
                parsedResult = JSON.parse(cleaned);
              } catch {
                const firstBrace = rawText.indexOf('{');
                const lastBrace = rawText.lastIndexOf('}');
                if (firstBrace !== -1 && lastBrace > firstBrace) {
                  try {
                    parsedResult = JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
                  } catch {
                    parsedResult = {};
                  }
                }
              }
            }

            const coreQuery = String(parsedResult.core_query || parsedResult.customer_query_summary || '').trim();
            const rawParamScores = parsedResult.parameter_scores || {};
            const parameterReasoning = parsedResult.parameter_reasoning || {};
            const parameterScores: any = {
              ...rawParamScores,
              ...(Object.keys(parameterReasoning).length > 0 ? { __reasoning: parameterReasoning } : {}),
              ...(coreQuery ? { core_query: coreQuery } : {}),
            };
            const ticketId = item.metadata?.ticket_id;
            let emailIntent: string | null = null;
            let isJunkEmail = false;
            if (ticketId) {
              const tRows = await query<{ intent_l1: string }>(`SELECT intent_l1 FROM email_conversations WHERE id = $1 LIMIT 1`, [ticketId]);
              emailIntent = tRows[0]?.intent_l1 || null;
              if (emailIntent && emailIntent.toLowerCase().includes('junk')) {
                isJunkEmail = true;
              }
            }
            const missing = missingEmailParameters(rawParamScores);
            if (missing.length && !isJunkEmail) {
              const err = blankOutputError(missing, rawText);
              console.error(`[gemini-batch] ${messageId}: ${err.message}`);
              const rec = await recordItemFailure({ source: 'cron:email-batch-collect', domain: 'email', entityType: 'email', entityId: messageId, err });
              // Back in the queue for the next run; Failed for good once the retry limit is reached.
              await query(
                `UPDATE email_reply_evaluations SET evaluation_status = $1, updated_at = NOW() WHERE message_id = $2`,
                [rec.markedFailed ? 'Failed' : 'Pending', messageId]
              );
              continue;
            }
            const calculatedScore = calculateEmailIQS(rawParamScores, emailWeights, emailIntent);
            const qualityScore = isJunkEmail || calculatedScore === null
              ? null
              : (calculatedScore !== null && !isNaN(calculatedScore) && Object.keys(rawParamScores).length > 0
                ? calculatedScore
                : Number(parsedResult.quality_score ?? 0));
            const compliancePassed = Boolean(parsedResult.compliance_passed ?? true);
            const complianceIssues = Array.isArray(parsedResult.compliance_issues)
              ? parsedResult.compliance_issues
              : [];
            const summaryNote = parsedResult.summary || '';

            await query(
              `UPDATE email_reply_evaluations
               SET quality_score = $1,
                   compliance_passed = $2,
                   compliance_issues = $3,
                   parameter_scores = $4,
                   qa_notes = COALESCE(qa_notes, $5),
                   evaluation_status = 'Completed',
                   review_status = 'pending',
                   evaluated_at = NOW(),
                   updated_at = NOW()
               WHERE message_id = $6`,
              [
                qualityScore,
                compliancePassed,
                complianceIssues,
                JSON.stringify(parameterScores),
                summaryNote || null,
                messageId,
              ]
            );

            // Persist 4-part thread_summary and ticket_summary to email_conversations
            await persistCxThreadSummary(ticketId, parsedResult);

            evaluatedRepliesCount++;

            // Step 4 of Implementation Plan: Compliance Slack Alert on failure
            if (!compliancePassed || complianceIssues.length > 0) {
              const replySnippet = item.metadata?.agent_reply_text || '';
              await sendEmailComplianceSlackAlert({
                ticketId: item.metadata?.ticket_id || 'Unknown',
                messageId,
                agentName: item.metadata?.agent_name || 'Agent',
                agentId: item.metadata?.agent_id ? Number(item.metadata.agent_id) : undefined,
                qualityScore,
                complianceIssues,
                replySnippet,
                evaluatedAt: new Date().toISOString(),
              }).catch(err => console.warn(`[gemini-batch] Slack alert failed for ${messageId}:`, err.message));
            }
          } catch (itemErr: any) {
            console.error(`[gemini-batch] Error processing evaluation for ${messageId}:`, itemErr.message);
            await query(
              `UPDATE email_reply_evaluations
               SET evaluation_status = 'Failed',
                   qa_notes = $1,
                   updated_at = NOW()
               WHERE message_id = $2`,
              [`Failed processing evaluation: ${itemErr.message}`, messageId]
            );
          }
        }

        details.push({ jobName, state: stateStr, processedReplies: inlinedResponses.length });
      } else if (
        stateStr === 'JOB_STATE_FAILED' ||
        stateStr === 'FAILED' ||
        stateStr === 'JOB_STATE_CANCELLED' ||
        stateStr === 'CANCELLED'
      ) {
        await query(
          `UPDATE email_reply_evaluations
           SET evaluation_status = 'Failed',
               qa_notes = $1,
               updated_at = NOW()
           WHERE batch_job_id = $2 AND evaluation_status = 'In_Batch'`,
          [`Batch Job terminated with state: ${stateStr}`, jobName]
        );
        details.push({ jobName, state: stateStr, error: 'Job failed on Gemini' });
      } else {
        // Still pending or running
        details.push({ jobName, state: stateStr, message: 'Still in progress' });
      }
    } catch (err: any) {
      console.error(`[gemini-batch] Error polling job ${jobName}:`, err?.message || err);
      details.push({ jobName, error: err?.message || String(err) });
    }
  }

  return {
    activeJobsCount: jobsToPoll.length,
    completedJobsCount,
    evaluatedRepliesCount,
    details,
  };
}

/**
 * 3. Synchronous on-demand evaluation fallback for a single reply
 * Useful when QA triggers immediate re-evaluation from portal UI.
 */
export async function evaluateSingleReplySync(messageId: string): Promise<any> {
  const { ai, model } = await getGeminiClient();
  const email = await loadEmailParameters();

  const rows = await query(
    `SELECT e.*, c.chat_id, c.subject_line, c.thread_summary, c.merged_into_ticket_id, c.intent_l1
     FROM email_reply_evaluations e
     JOIN email_conversations c ON e.ticket_id = c.id
     WHERE e.message_id = $1`,
    [messageId]
  );

  if (!rows || rows.length === 0) {
    throw new Error(`Reply message ${messageId} not found`);
  }

  const row = rows[0];
  const ctx = await buildCxThreadContext({
    ticketId: row.ticket_id,
    chatId: row.chat_id,
    messageId: row.message_id,
    sentAt: row.sent_at,
    subjectLine: row.subject_line,
    existingCustomerMessage: row.customer_message,
  });

  const promptText = buildEmailEvaluationPrompt({
    parameters: email.parameters,
    promptText: email.promptText,
    knowledgeBase: await emailKnowledgeBase(email.config, row.subject_line, ctx.latestCustomerMessage),
    ticketId: row.ticket_id,
    messageId: row.message_id,
    agentName: row.agent_name || 'Agent',
    sentAt: new Date(row.sent_at).toISOString(),
    customerMessage: ctx.latestCustomerMessage,
    agentReplyText: row.agent_reply_text || '',
    historyCount: ctx.historyCount,
    rawHistory: ctx.rawHistory,
    threadSummary: row.thread_summary as ThreadSummary | null,
    mergedTicketSummary: row.merged_into_ticket_id ? `Merged into ${row.merged_into_ticket_id}` : null,
    attachments: ctx.attachments,
  });

  const attachmentParts = await fetchMultimodalAttachments(ctx.attachments);
  const parts: any[] = [{ text: promptText }, ...attachmentParts];

  let response: any;
  try {
    response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts }],
      config: EVAL_GENERATION,
    });
  } catch (genErr: any) {
    const msg = String(genErr?.message || genErr || '');
    if (
      attachmentParts.length > 0 &&
      /no pages|INVALID_ARGUMENT|Unable to process|Could not process/i.test(msg)
    ) {
      console.warn(
        `[email-eval] Retrying ${messageId} without attachments after Gemini rejected attachment: ${msg.slice(0, 160)}`
      );
      response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        config: EVAL_GENERATION,
      });
    } else {
      throw genErr;
    }
  }
  await recordLlmUsage(response, { model, feature: 'email_evaluation' });

  const text = response.text || '{}';
  let parsed: any = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const coreQuery = String(parsed.core_query || parsed.customer_query_summary || '').trim();
  const rawParamScores = parsed.parameter_scores || {};
  const parameterReasoning = parsed.parameter_reasoning || {};
  const parameterScores: any = {
    ...rawParamScores,
    ...(Object.keys(parameterReasoning).length > 0 ? { __reasoning: parameterReasoning } : {}),
    ...(coreQuery ? { core_query: coreQuery } : {}),
  };
  const ticketId = row.ticket_id;
  const isJunkEmail = Boolean(row.intent_l1 && row.intent_l1.toLowerCase().includes('junk'));
  // Callers record the failure and leave the reply Pending, so the cron scores it again.
  const missing = missingEmailParameters(rawParamScores);
  if (missing.length && !isJunkEmail) throw blankOutputError(missing, text);
  const calculatedScore = calculateEmailIQS(rawParamScores, emailWeightMap(email.parameters), row.intent_l1);
  const qualityScore = isJunkEmail || calculatedScore === null
    ? null
    : (calculatedScore !== null && !isNaN(calculatedScore) && Object.keys(rawParamScores).length > 0
      ? calculatedScore
      : Number(parsed.quality_score ?? 0));
  const compliancePassed = Boolean(parsed.compliance_passed ?? true);
  const complianceIssues = Array.isArray(parsed.compliance_issues)
    ? parsed.compliance_issues
    : [];
  const summaryNote = parsed.summary || '';

  await query(
    `UPDATE email_reply_evaluations
     SET quality_score = $1,
         compliance_passed = $2,
         compliance_issues = $3,
         parameter_scores = $4,
         qa_notes = COALESCE(qa_notes, $5),
         evaluation_status = 'Completed',
         review_status = 'pending',
         evaluated_at = NOW(),
         updated_at = NOW()
     WHERE message_id = $6`,
    [
      qualityScore,
      compliancePassed,
      complianceIssues,
      JSON.stringify(parameterScores),
      summaryNote || null,
      messageId,
    ]
  );

  // Persist 4-part thread_summary and ticket_summary to email_conversations
  await persistCxThreadSummary(row.ticket_id, parsed);

  if (!compliancePassed || complianceIssues.length > 0) {
    await sendEmailComplianceSlackAlert({
      ticketId: row.ticket_id,
      messageId,
      agentName: row.agent_name || 'Agent',
      agentId: row.agent_id ? Number(row.agent_id) : undefined,
      qualityScore,
      complianceIssues,
      replySnippet: row.agent_reply_text || '',
      evaluatedAt: new Date().toISOString(),
    });
  }

  return parsed;
}
