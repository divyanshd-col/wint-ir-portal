/**
 * Quality Slack alerts — shared between:
 *   - app/api/quality/score/route.ts  (manual scoring)
 *   - app/api/webhooks/chat/route.ts  (auto-scoring)
 *
 * Each chat gets at most ONE alert per 24 h (deduped via KV).
 * Call-interaction chats are flagged separately and skipped from scoring.
 */

import { getAppConfig, setAppConfig } from './app-config';
import { sendSlackMessage, postSlackMessage } from './slack';
import { storeHasQualityAlert, storeMarkQualityAlert, storeHasBotQualityAlert, storeMarkBotQualityAlert, storeClaimSlotAlert, storeReleaseSlotAlert } from './store';
import { appendQualityAlertToSheet } from './quality-sheet';
import { appendComplianceAlertToSheet } from './compliance-sheet';

const ROBYLON_BASE = 'https://app.robylon.ai/unified-inbox/share';

// ── Call detection ────────────────────────────────────────────────────────────

// Tag patterns — checked against disposition + sub-disposition combined.
// IMPORTANT: keep these specific. "/\bcall\b/i" is intentionally absent because
// dispositions like "Callback Required" or "Call Not Answered" contain "call"
// but do NOT mean a live call occurred — they would cause false positives that
// skip chat scoring entirely.
const CALL_TAG_PATTERNS = [
  /\bphone\s+call\b/i,
  /\bcall\s+back\b/i,
  /\bcallback\b/i,          // "Callback Scheduled" — agent arranged a call
  /\bcall\s+done\b/i,
  /\bcall\s+completed\b/i,
  /\bcall\s+connected\b/i,
];

const CALL_TRANSCRIPT_PATTERNS = [
  // Requests for a call — agent or customer asking for one
  /please\s+call/i,
  /can\s+you\s+call/i,
  /give\s+(me\s+)?a\s+call/i,
  /call\s+me\b/i,
  /arrange\s+a\s+call/i,
  /schedule\s+a\s+call/i,
  // Post-call references — evidence a call already happened
  /talked\s+on\s+(the\s+)?call/i,
  /spoke\s+on\s+(the\s+)?call/i,
  /discussed\s+on\s+(the\s+)?call/i,
  /as\s+(per|discussed\s+(on\s+)?)(our\s+)?call/i,
  /already\s+(spoke|called|talked)\s+(with|to|on)/i,
  /spoke\s+(with|to)\s+(you|the\s+team|our\s+team)/i,
  // Hindi patterns — both explicit call references and post-call phrases
  /call\s+kar/i,
  /call\s+kiya/i,
  /call\s+hua/i,
  /call\s+pe\b/i,
  /call\s+par\b/i,
  /phone\s+pe\s+baat/i,
  /phone\s+par\s+baat/i,
  /baat\s+ki\s+thi/i,
];

export function hasCallInteraction(transcript: string, tags?: any): boolean {
  const disposition    = String(tags?.disposition    || tags || '').toLowerCase();
  const subDisposition = String(tags?.sub_disposition || '').toLowerCase();
  const combined = `${disposition} ${subDisposition}`;

  if (CALL_TAG_PATTERNS.some(p => p.test(combined))) return true;
  if (CALL_TRANSCRIPT_PATTERNS.some(p => p.test(transcript))) return true;
  return false;
}

// ── Critical parameter alert ─────────────────────────────────────────────────

// Callers pass scores in two dialects:
//  - lib/scoring/engine.ts (auto-pipeline): v4 snake_case keys with stringified
//    raw values ('true' | 'false' | '0.5' | 'null')
//  - app/api/quality/score/route.ts (manual v3 path): PascalCase keys with
//    'Yes' | 'No' | 'Half' | 'NA'
// Accept every alias per logical parameter and every "failed" value spelling,
// otherwise the auto-pipeline never fires an alert at all.
const CRITICAL_PARAMS: { keys: string[]; label: string }[] = [
  { keys: ['Accuracy', 'accuracy', 'Technical', 'technical'],                       label: 'Technically / Legally Incorrect' },
  { keys: ['IssueResolution', 'issue_resolution', 'AllQuestions', 'all_questions'], label: 'Issue Not Resolved / Questions Unanswered' },
  { keys: ['Process', 'process'],                                                   label: 'Process Incorrect' },
];

const FAIL_VALUES = new Set(['No', 'no', 'false', '0']);

export const BOT_DEFAULT_TL_SLACK_ID = 'U09LS1TSY5T';

export const BOT_NAMES = new Set(['myra', 'bot', 'wint bot', 'wintbot', 'robylon', 'robylon ai']);

export function isBotAgentName(name?: string | null): boolean {
  if (!name) return false;
  const clean = name.trim().toLowerCase();
  if (BOT_NAMES.has(clean)) return true;
  if (clean.includes('bot') || clean.includes('myra') || clean.includes('robylon')) return true;
  return false;
}

export const TL_SLACK_MEMBER_MAP: Record<string, string> = {
  harsh: 'U055PU2S4HE',
  'neha chaturvedi': 'U031PCQ0J6A',
  'neha c': 'U031PCQ0J6A',
  neha: 'U031PCQ0J6A',
  yashika: 'U066SA6DEVA',
  puja: 'U06511Q6R46',
  pooja: 'U06511Q6R46',
  kriti: 'U091YMP33DF',
  'kriti patait': 'U091YMP33DF',
  sundar: 'U08TFU5GH51',
  'priya sundar': 'U08TFU5GH51',
  priya: 'U08TFU5GH51',
  vedant: 'U09HZTDQZBP',
  'vedant g': 'U09HZTDQZBP',
  manorathi: 'U05R8PE5UFJ',
  bhavika: 'U09E3MKUE30',
  'bhavika jain': 'U09E3MKUE30',
  sivaranjini: BOT_DEFAULT_TL_SLACK_ID,
  sivranjini: BOT_DEFAULT_TL_SLACK_ID,
  bot: BOT_DEFAULT_TL_SLACK_ID,
  myra: BOT_DEFAULT_TL_SLACK_ID,
  'wint bot': BOT_DEFAULT_TL_SLACK_ID,
  'wintbot': BOT_DEFAULT_TL_SLACK_ID,
  'robylon ai': BOT_DEFAULT_TL_SLACK_ID,
};

export function getTLSlackMention(tlName?: string | null, agentName?: string | null): string {
  // If tlName is missing or N/A, try known agent-to-TL mapping
  let effectiveTL = (tlName || '').trim();
  if ((!effectiveTL || effectiveTL.toUpperCase() === 'N/A') && agentName) {
    const cleanAgent = agentName.trim().toLowerCase();
    if (cleanAgent.includes('hasan')) {
      effectiveTL = 'Vedant G';
    } else if (cleanAgent.includes('nitya') && !cleanAgent.includes('nityaa')) {
      effectiveTL = 'Kriti';
    }
  }

  if (!effectiveTL || effectiveTL.toUpperCase() === 'N/A') return 'N/A';
  if (effectiveTL.startsWith('<@') && effectiveTL.endsWith('>')) return effectiveTL;

  const clean = effectiveTL.toLowerCase();

  // Rishitha and Anusha are no longer team leads — do not tag them in Slack
  if (clean === 'rishitha' || clean === 'anusha') {
    return 'N/A';
  }

  if (TL_SLACK_MEMBER_MAP[clean]) {
    return `<@${TL_SLACK_MEMBER_MAP[clean]}>`;
  }

  for (const [key, id] of Object.entries(TL_SLACK_MEMBER_MAP)) {
    if (clean === key || clean.startsWith(key + ' ') || clean.includes(key)) {
      return `<@${id}>`;
    }
  }

  return effectiveTL;
}

/** Max characters of one quoted piece of evidence in a Slack alert. */
export const ALERT_QUOTE_MAX = 300;
/** Max evidence quotes listed per gate in a call alert (the rest are counted, not printed). */
export const ALERT_EVIDENCE_MAX = 3;
/** Slack shows roughly 4,000 characters of a message; longer ones are split into follow-up messages. Stay under it. */
export const ALERT_TEXT_MAX = 3500;

/** One quote cut to `max` characters at a word boundary, with an ellipsis. Alerts carry excerpts, never whole transcript turns. */
export function clipQuote(text: string | null | undefined, max = ALERT_QUOTE_MAX): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** The evidence of one failed gate as a short string: at most `ALERT_EVIDENCE_MAX` clipped quotes joined with "; ", plus how many were left out. */
export function summariseEvidence(evidence: Array<{ quote?: string; why?: string }> | null | undefined, fallback = 'Call gate requirement failed'): string {
  const list = (evidence ?? []).map((e) => clipQuote(e?.quote || e?.why)).filter(Boolean);
  if (!list.length) return fallback;
  const shown = list.slice(0, ALERT_EVIDENCE_MAX).join('; ');
  return list.length > ALERT_EVIDENCE_MAX ? `${shown}; (+${list.length - ALERT_EVIDENCE_MAX} more in the portal)` : shown;
}

export async function fireQualityAlert(opts: {
  chatId?: string;
  callId?: string;
  channel?: 'chat' | 'call';
  agentName: string;
  tlName?: string;
  contactPhone?: string;
  scores: Record<string, string>;
  reasoning: Record<string, string>;
  iqs?: number | null;
  csat?: string;
  disposition?: string;
  subDisposition?: string;
  uncertainParameters?: Array<{ parameter: string; question: string }>;
  breaches?: Array<{ type?: string; breach_type?: string; quote?: string; note?: string } | string>;
  complianceFlag?: boolean;
  conversationType?: string;
  isBot?: boolean;
}): Promise<void> {
  let complianceToken = process.env.COMPLIANCE_SLACK_BOT_TOKEN || '';
  let token = process.env.SLACK_BOT_TOKEN || process.env.SLACK_USER_TOKEN || '';
  if (!complianceToken || !token) {
    try {
      const { readConfig } = await import('./config');
      const config = await readConfig();
      if (!complianceToken) complianceToken = (config as any).complianceSlackBotToken || '';
      if (!token) token = (config as any).slackBotToken || config.slackUserToken || '';
    } catch {}
  }
  const complianceChannel = process.env.COMPLIANCE_SLACK_CHANNEL || process.env.QUALITY_SLACK_CHANNEL || 'C0BRLHDDGQ0';
  const qualityChannel = process.env.QUALITY_SLACK_CHANNEL || complianceChannel;

  const failedParams = CRITICAL_PARAMS
    .map(p => {
      const hitKey = p.keys.find(k => FAIL_VALUES.has(String(opts.scores?.[k])));
      return hitKey ? { label: p.label, reasoning: opts.reasoning?.[hitKey] || 'No reasoning provided' } : null;
    })
    .filter((p): p is { label: string; reasoning: string } => p !== null);

  const breachesList: Array<{ type: string; quote: string; note?: string }> = (opts.breaches || []).map(b => {
    if (typeof b === 'string') {
      const idx = b.indexOf(':');
      if (idx !== -1) {
        return { type: b.substring(0, idx).trim(), quote: b.substring(idx + 1).trim() };
      }
      return { type: 'Compliance Breach', quote: b };
    }
    return {
      type: b.type || b.breach_type || 'Compliance Breach',
      quote: b.quote || '',
      note: b.note || '',
    };
  });

  const hasComplianceBreaches = !!(opts.complianceFlag || breachesList.length > 0);
  const accuracyFailure = failedParams.find(p => p.label === 'Technically / Legally Incorrect');
  const isComplianceFailure = hasComplianceBreaches || !!accuracyFailure;

  const hasUncertain = !!(opts.uncertainParameters && opts.uncertainParameters.length > 0);

  // Nothing to report at all — skip everything
  if (!failedParams.length && !hasUncertain && !hasComplianceBreaches) return;

  const isCallAlert = opts.channel === 'call' || !!opts.callId;
  const dedupeKey = opts.callId ? `call_${opts.callId}` : `chat_${opts.chatId}`;

  // Persistent deduplication for calls: check if call already fired an alert in DB
  if (opts.callId) {
    try {
      const { query } = await import('./cx/db');
      const prevCheck = await query<{ compliance_alerted_at: string | null }>(
        `SELECT compliance_alerted_at FROM call_evaluations WHERE call_id = $1`,
        [opts.callId]
      );
      if (prevCheck[0]?.compliance_alerted_at) {
        console.log(`[quality-alert] Skipping duplicate alert for call ${opts.callId} — already alerted in DB at ${prevCheck[0].compliance_alerted_at}`);
        return;
      }
    } catch {}
  }

  // Deduplicate — one alert per interaction per 24 h (via Redis)
  if (await storeHasQualityAlert(dedupeKey)) {
    console.log(`[quality-alert] Skipping duplicate alert for ${dedupeKey}`);
    return;
  }
  await storeMarkQualityAlert(dedupeKey);

  // ── 1. Slack — Compliance Failure Alert ─────────────────────────────────────
  if (isComplianceFailure && (complianceToken || token) && complianceChannel) {
    const chatLink = opts.chatId && /^\d+$/.test(opts.chatId.trim())
      ? `<${ROBYLON_BASE}/${opts.chatId}|${opts.chatId}>`
      : (opts.chatId || '');

    let isBot = opts.isBot === true;
    if (!isBot) {
      if (opts.conversationType) {
        isBot = opts.conversationType === 'bot';
      } else {
        isBot = isBotAgentName(opts.agentName);
      }
    }
    if (!isBot && !opts.conversationType && opts.chatId && !isCallAlert) {
      try {
        const { getConversation, getAgentName } = await import('./robylon/db');
        const conv = await getConversation(opts.chatId);
        if (conv?.conversation_type === 'bot') {
          isBot = true;
        } else if (conv?.agent_id) {
          const name = await getAgentName(conv.agent_id);
          if (isBotAgentName(name)) {
            isBot = true;
          }
        }
      } catch {}
    }

    let tlName = opts.tlName || '';
    if (!tlName && opts.chatId && !isCallAlert) {
      try {
        const { query } = await import('./cx/db');
        const rows = await query<{ tl_name: string | null }>(
          `SELECT a.tl_name FROM conversations c
           JOIN agents a ON a.id = c.agent_id
           WHERE c.id = $1 AND a.tl_name IS NOT NULL
           LIMIT 1`,
          [opts.chatId]
        );
        if (rows[0]?.tl_name) tlName = rows[0].tl_name;
      } catch {}
    }

    if (!tlName && opts.agentName) {
      try {
        const { getAgentTLByName } = await import('./robylon/db');
        tlName = (await getAgentTLByName(opts.agentName)) || '';
      } catch {}
    }

    if (!tlName && opts.agentName) {
      const cleanAgent = opts.agentName.trim().toLowerCase();
      if (cleanAgent.includes('hasan')) {
        tlName = 'Vedant G';
      } else if (cleanAgent.includes('nitya') && !cleanAgent.includes('nityaa')) {
        tlName = 'Kriti';
      }
    }

    const reasons: string[] = [];
    if (breachesList.length > 0) {
      for (const b of breachesList) {
        const noteStr = b.note ? ` (${b.note})` : '';
        const quoteStr = b.quote ? `: "${clipQuote(b.quote, ALERT_QUOTE_MAX * ALERT_EVIDENCE_MAX)}"` : '';
        reasons.push(`• *${b.type.toUpperCase()}*${quoteStr}${noteStr}`);
      }
    }
    if (accuracyFailure && !breachesList.some(b => b.type.toLowerCase().includes('accuracy') || b.type.toLowerCase().includes('technical'))) {
      reasons.push(`• *TECHNICALLY / LEGALLY INCORRECT*: ${accuracyFailure.reasoning}`);
    }

    let tlMention = getTLSlackMention(tlName, opts.agentName);
    if (isBot && (tlMention === 'N/A' || !tlMention)) {
      tlMention = `<@${BOT_DEFAULT_TL_SLACK_ID}>`;
    }

    const lines: string[] = [];
    if (isCallAlert) {
      lines.push(`🚨 *Call Compliance Failure Alert*`);
      lines.push(`Call ID: ${opts.callId || 'Unknown'}`);
      if (opts.chatId) {
        lines.push(`Linked Chat ID: ${chatLink}`);
      }
    } else {
      lines.push(`Chat ID: ${chatLink}`);
    }
    lines.push(`Agent: ${opts.agentName || 'Unknown'}`);
    lines.push(`TL: ${tlMention}`);
    lines.push(`Reason for Compliance failure:`);
    lines.push(reasons.join('\n'));
    if (isCallAlert) {
      lines.push(`_Excerpts only. The full call transcript is in the portal: Quality → Calls, Call ID ${opts.callId || ''}._`);
    }

    // Slack splits very long messages into follow-ups ("goes on in the next thread"): keep the alert to one message.
    let text = lines.join('\n');
    if (text.length > ALERT_TEXT_MAX) {
      const tail = isCallAlert ? lines[lines.length - 1] : '';
      text = `${text.slice(0, ALERT_TEXT_MAX - tail.length - 20).trimEnd()}…\n${tail}`;
    }

    const targetToken = complianceToken || token;
    const sent = await sendSlackMessage(complianceChannel, text, targetToken);
    console.log(`[quality-alert] Compliance failure Slack alert for ${isCallAlert ? `call ${opts.callId}` : `chat ${opts.chatId}`}: ${sent ? 'SUCCESS' : 'FAILED'}`);

    if (opts.callId && sent) {
      try {
        const { query } = await import('./cx/db');
        await query(
          `UPDATE call_evaluations SET compliance_alerted_at = NOW() WHERE call_id = $1 AND compliance_alerted_at IS NULL`,
          [opts.callId]
        );
      } catch {}
    }

    // Auto-append to Compliance Google Sheet (Sheet1)
    appendComplianceAlertToSheet({
      chatId: opts.chatId,
      callId: opts.callId,
      channel: isCallAlert ? 'call' : 'chat',
      agentName: opts.agentName || 'Unknown',
      tl: tlMention,
      contactPhone: opts.contactPhone,
      iqs: opts.iqs,
      disposition: opts.disposition,
      subDisposition: opts.subDisposition,
      breaches: breachesList,
      accuracyFailure,
    }).catch(err => console.error('[quality-alert] Compliance sheet append failed:', err?.message));
  }
  // ── 2. Slack — Non-compliance Quality Parameter Alert ───────────────────────
  else if (failedParams.length && token && qualityChannel) {
    const chatLink = /^\d+$/.test((opts.chatId || '').trim())
      ? `<${ROBYLON_BASE}/${opts.chatId}|${opts.chatId}>`
      : opts.chatId;

    const failLines = failedParams.map(p => `• *${p.label}*\n  ${p.reasoning}`).join('\n');

    const lines = [
      `⚠️ *Quality Flag — Parameter Failure*`,
      `*Chat:* ${chatLink}`,
      opts.contactPhone ? `*Phone:* ${opts.contactPhone}` : null,
      `*Agent:* ${opts.agentName || 'Unknown'}`,
      opts.iqs != null ? `*IQS:* ${opts.iqs}%` : null,
      opts.disposition  ? `*Disposition:* ${opts.disposition}` : null,
      ``,
      `*Failed parameters:*`,
      failLines,
    ].filter((l): l is string => l !== null);

    const sent = await sendSlackMessage(qualityChannel, lines.join('\n'), token, undefined, {
      username: 'Wint Quality Alert',
      icon_emoji: ':warning:',
    });
    console.log(`[quality-alert] Quality parameter Slack alert for chat ${opts.chatId}: ${sent ? 'SUCCESS' : 'FAILED'}`);
  }

  // ── Google Sheet — critical failures + compliance breaches + uncertain chats ─
  const sheetParams = breachesList.length
    ? breachesList.map(b => ({ label: `Compliance Breach (${b.type})`, reasoning: b.quote || b.note || 'Compliance breach' }))
    : failedParams.length
    ? failedParams
    : (opts.uncertainParameters ?? []).map(u => ({ label: u.parameter, reasoning: `Needs QA review: ${u.question}` }));

  appendQualityAlertToSheet({
    chatId:         opts.chatId || (opts.callId ? `CALL_${opts.callId}` : ''),
    agentName:      opts.agentName,
    contactPhone:   opts.contactPhone,
    iqs:            opts.iqs,
    csat:           opts.csat,
    disposition:    opts.disposition,
    subDisposition: opts.subDisposition,
    failedParams:   sheetParams,
  }).catch((err) => console.error('[quality-alert] Sheet append failed:', err?.message));
}

// ── Call-interaction flag (skip scoring) ────────────────────────────────────

export async function fireCallSkipAlert(opts: {
  chatId: string;
  agentName: string;
  contactPhone?: string;
  reason: string;
}): Promise<void> {
  const token   = process.env.SLACK_BOT_TOKEN      || '';
  const channel = process.env.QUALITY_SLACK_CHANNEL || '';
  if (!token || !channel) return;

  const chatLink = /^\d+$/.test((opts.chatId || '').trim())
    ? `<${ROBYLON_BASE}/${opts.chatId}|${opts.chatId}>`
    : opts.chatId;

  const lines = [
    `📞 *Scoring Skipped — Call Interaction Detected*`,
    `*Chat:* ${chatLink}`,
    opts.contactPhone ? `*Phone:* ${opts.contactPhone}` : null,
    `*Agent:* ${opts.agentName || 'Unknown'}`,
    `*Reason:* ${opts.reason}`,
    ``,
    `This chat involved a phone call. Please review manually — scoring skipped as call content cannot be verified.`,
  ].filter((l): l is string => l !== null);

  sendSlackMessage(channel, lines.join('\n'), token).catch(() => {});
}

// ── KB Change Alert ──────────────────────────────────────────────────────────

export async function fireKbChangeAlert(opts: {
  chatId: string;
  reviewerEmail: string;
  reviewNote?: string;
  agentName?: string;
  disposition?: string;
  subDisposition?: string;
}): Promise<void> {
  let token = process.env.SLACK_BOT_TOKEN || process.env.SLACK_USER_TOKEN || '';
  if (!token) {
    try {
      const { readConfig } = await import('./config');
      const config = await readConfig();
      token = config.slackUserToken || '';
    } catch {}
  }
  const channel = process.env.KB_CHANGE_SLACK_CHANNEL || 'C0BRLHR1KCY';
  if (!token || !channel) {
    console.warn(`[quality-alert] Cannot send KB change alert for chat ${opts.chatId}: token=${!!token}, channel=${channel}`);
    return;
  }

  const chatLink = /^\d+$/.test((opts.chatId || '').trim())
    ? `<${ROBYLON_BASE}/${opts.chatId}|${opts.chatId}>`
    : opts.chatId;

  const lines = [
    `📖 *Knowledge Base (KB) Change Noted by QA*`,
    `*Chat ID:* ${chatLink}`,
    `*QA Reviewer:* ${opts.reviewerEmail || 'Unknown'}`,
    opts.agentName ? `*Agent:* ${opts.agentName}` : null,
    opts.disposition ? `*Disposition:* ${opts.disposition}${opts.subDisposition ? ` (${opts.subDisposition})` : ''}` : null,
    `*KB Change Comment / Details:*`,
    `> ${opts.reviewNote?.trim() ? opts.reviewNote.trim().replace(/\n/g, '\n> ') : '_No specific comment provided_'}`,
  ].filter((l): l is string => l !== null);

  const sent = await sendSlackMessage(channel, lines.join('\n'), token, undefined, {
    username: 'QA KB Change Notifier',
    icon_emoji: ':books:',
  });
  console.log(`[quality-alert] KB change Slack alert for chat ${opts.chatId} to ${channel}: ${sent ? 'SUCCESS' : 'FAILED'}`);
}

// ── BOT Parameter Evaluation Failure Alert ─────────────────────────────────

function isParamNoValue(val: any): boolean {
  if (val === undefined || val === null) return false;
  if (val === false || val === 0) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'no' || s === 'false' || s === '0';
  }
  if (typeof val === 'object' && val !== null) {
    return isParamNoValue(val.score);
  }
  return false;
}

function cleanReasoningText(val: any): string | undefined {
  if (val === undefined || val === null) return undefined;
  const str = String(val).trim();
  const low = str.toLowerCase();
  if (low === 'false' || low === 'true' || low === '0' || low === '1' || low === 'no' || low === 'yes') {
    return undefined;
  }
  return str || undefined;
}

export function checkBotFailure(scores: Record<string, any>, reasoning?: Record<string, string>): {
  isFailure: boolean;
  issueResolutionReasoning?: string;
  correctEscalationReasoning?: string;
} {
  if (!scores || typeof scores !== 'object') return { isFailure: false };

  const issueResKey = ['issue_resolution', 'IssueResolution', 'all_questions'].find(k => k in scores);
  const correctEscKey = ['correct_escalation', 'CorrectEscalation'].find(k => k in scores);

  if (!issueResKey || !correctEscKey) return { isFailure: false };

  const issueResCell = scores[issueResKey];
  const correctEscCell = scores[correctEscKey];

  if (isParamNoValue(issueResCell) && isParamNoValue(correctEscCell)) {
    const getReasoning = (cell: any, key: string) => {
      if (typeof cell === 'object' && cell?.reasoning) return cleanReasoningText(cell.reasoning);
      if (reasoning?.[key]) return cleanReasoningText(reasoning[key]);
      return cleanReasoningText(cell);
    };
    return {
      isFailure: true,
      issueResolutionReasoning: getReasoning(issueResCell, issueResKey),
      correctEscalationReasoning: getReasoning(correctEscCell, correctEscKey),
    };
  }

  return { isFailure: false };
}

function formatSlackMrkdwn(text: string): string {
  return text
    // Replace standard markdown bold **text** with Slack mrkdwn *text*
    .replace(/\*\*(.*?)\*\*/g, '*$1*')
    // Normalize any bullet points at the start of a line to Slack bullet •
    .replace(/^\s*[*•-]\s+/gm, '• ')
    .trim();
}

async function generateBotChatSummary(opts: {
  chatId: string;
  transcriptText: string;
  botFailure: {
    issueResolutionReasoning?: string;
    correctEscalationReasoning?: string;
  };
  reasoning?: Record<string, string>;
}): Promise<string> {
  const { transcriptText } = opts;

  // 1. Try Gemini quick summary of what happened
  try {
    const { readConfig } = await import('./config');
    const config = await readConfig();
    const { geminiGenerate, getIQSGeminiKeys } = await import('./gemini');
    const keys = getIQSGeminiKeys(config);
    if (keys.length > 0) {
      const prompt = `You are an AI Quality Analyst for Wint Wealth customer support.
An AI bot failed to resolve this customer chat and failed to escalate appropriately.
Analyze the following conversation transcript and summarize what happened in 2-3 concise bullet points formatted for Slack:
• *Customer Query:* [What specific question/need the customer had]
• *Bot Response:* [What the bot responded and why it failed to resolve the issue]
• *Outcome:* [How the conversation ended or why escalation failed]

Important formatting rules for Slack:
- Use single asterisks for bold (e.g. *Customer Query:*), NEVER double asterisks (**).
- Start each line with the bullet character •
- Keep it under 60 words total. Do not include greetings, introductions, or markdown code fences.

Chat Transcript:
${transcriptText.slice(0, 4000)}`;

      const summary = await geminiGenerate(keys, 'gemini-3.6-flash', [{ role: 'user', parts: [{ text: prompt }] }], {}, 15000);
      if (summary?.trim()) {
        const formattedSummary = formatSlackMrkdwn(summary);
        return `📋 *What happened:*\n\n${formattedSummary}`;
      }
    }
  } catch (err) {
    console.warn('[quality-alert] Failed to generate AI summary for bot failure, falling back to evaluator reasoning:', err);
  }

  // 2. Fallback if LLM times out: attach only summary of what happened based on evaluator reasoning
  const issueReason = cleanReasoningText(opts.reasoning?.issue_resolution) ||
                      cleanReasoningText(opts.reasoning?.IssueResolution) ||
                      cleanReasoningText(opts.reasoning?.all_questions) ||
                      cleanReasoningText(opts.botFailure.issueResolutionReasoning) ||
                      'Bot failed to resolve customer query.';

  const escReason = cleanReasoningText(opts.reasoning?.correct_escalation) ||
                    cleanReasoningText(opts.reasoning?.CorrectEscalation) ||
                    cleanReasoningText(opts.botFailure.correctEscalationReasoning) ||
                    'Bot failed to escalate to a human agent.';

  return [
    `📋 *What happened:*`,
    ``,
    `• *Issue:* ${issueReason}`,
    `• *Escalation:* ${escReason}`,
  ].join('\n');
}

const BOT_FLAG_IDENTITY = { username: 'Wint BOT Quality Alert', icon_emoji: ':robot_face:' };

async function botFlagTarget(): Promise<{ token: string; channel: string }> {
  let token = process.env.BOT_FAIL_SLACK_BOT_TOKEN || process.env.BOT_SLACK_BOT_TOKEN || process.env.SLACK_BOT_TOKEN || process.env.SLACK_USER_TOKEN || '';
  if (!token) {
    try {
      const { readConfig } = await import('./config');
      const config = await readConfig();
      token = config.slackUserToken || '';
    } catch {}
  }
  return { token, channel: await getBotFlagChannel() };
}

export async function getBotFlagChannel(): Promise<string> {
  return (await getAppConfig('BOT_FAIL_SLACK_CHANNEL')) || process.env.BOT_SLACK_CHANNEL || 'C0BRE1U3X62';
}

/** Settings → Integrations. Posts to the new channel before saving: a failed alert is never re-sent, so a channel the bot cannot reach is refused. */
export async function saveBotFlagChannel(channel: string, updatedBy: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[CG][A-Z0-9]{8,}$/.test(channel)) return { ok: false, error: 'Enter a Slack channel ID, such as C0123ABCDEF' };
  const { token } = await botFlagTarget();
  if (!token) return { ok: false, error: 'No Slack bot token is set on this server' };
  const post = await postSlackMessage(channel, 'Bot flag alerts will be posted in this channel.', token, undefined, BOT_FLAG_IDENTITY);
  if (!post.ok) {
    return { ok: false, error: ['not_in_channel', 'channel_not_found'].includes(post.error || '')
      ? 'The bot cannot post there. Check the ID and invite the bot-flag app to the channel.'
      : `Slack refused the test message (${post.error || 'unknown error'}), so nothing was saved.` };
  }
  await setAppConfig('BOT_FAIL_SLACK_CHANNEL', channel, updatedBy);
  return { ok: true };
}

function botFlagChatLink(chatId: string): string {
  return /^\d+$/.test((chatId || '').trim()) ? `<${ROBYLON_BASE}/${chatId}|${chatId}>` : chatId;
}

export async function fireBotQualityAlert(opts: {
  chatId: string;
  agentName?: string;
  contactPhone?: string;
  scores?: Record<string, any>;
  reasoning?: Record<string, string>;
  iqs?: number | null;
  disposition?: string;
  subDisposition?: string;
  conversationType?: string;
  isTransferred?: boolean;
  transcript?: string;
}): Promise<boolean> {
  // 1. Guard against transferred chats or human agent chats explicitly passed
  if (opts.isTransferred || opts.conversationType === 'hybrid' || opts.conversationType === 'agent' || (opts.conversationType && opts.conversationType !== 'bot')) {
    console.log(`[quality-alert] Skipping BOT alert for transferred/agent chat ${opts.chatId} (type=${opts.conversationType}, transferred=${opts.isTransferred})`);
    return false;
  }

  // 2. Fallback check: verify conversation_type from DB if not provided
  if (!opts.conversationType && opts.chatId) {
    try {
      const { getConversation } = await import('./robylon/db');
      const conv = await getConversation(opts.chatId);
      if (conv?.conversation_type && conv.conversation_type !== 'bot') {
        console.log(`[quality-alert] Skipping BOT alert for transferred/agent chat ${opts.chatId} (db conversation_type=${conv.conversation_type})`);
        return false;
      }
    } catch (e) {
      console.warn(`[quality-alert] Could not fetch conversation_type for chat ${opts.chatId}:`, e);
    }
  }

  const botFailure = checkBotFailure(opts.scores || {}, opts.reasoning);
  if (!botFailure.isFailure) return false;

  // 3. Ensure transcript is available — do not trigger if no transcript is found
  let transcriptText = opts.transcript?.trim() || '';
  if (!transcriptText && opts.chatId) {
    try {
      const { getConversation } = await import('./robylon/db');
      const conv = await getConversation(opts.chatId);
      if (conv?.transcript) {
        if (typeof conv.transcript === 'string') {
          transcriptText = conv.transcript.trim();
        } else if (Array.isArray(conv.transcript)) {
          const { transcriptFromJsonb } = await import('./scoring/transcript');
          transcriptText = transcriptFromJsonb(conv.transcript).trim();
        } else if (typeof conv.transcript === 'object' && Array.isArray((conv.transcript as any).messages)) {
          const { transcriptFromJsonb } = await import('./scoring/transcript');
          transcriptText = transcriptFromJsonb((conv.transcript as any).messages).trim();
        }
      }
    } catch (e) {
      console.warn(`[quality-alert] Could not fetch transcript for chat ${opts.chatId}:`, e);
    }
  }

  if (!transcriptText) {
    console.log(`[quality-alert] Skipping BOT alert for chat ${opts.chatId} — transcript is not available`);
    return false;
  }

  const { token, channel } = await botFlagTarget();
  if (!token || !channel) return false;

  if (await storeHasBotQualityAlert(opts.chatId)) {
    console.log(`[quality-alert] Skipping duplicate BOT alert for chat ${opts.chatId}`);
    return false;
  }
  await storeMarkBotQualityAlert(opts.chatId);

  const messageText = `Bot failed to resolve this chat : ${botFlagChatLink(opts.chatId)}`;

  const postResult = await postSlackMessage(channel, messageText, token, undefined, BOT_FLAG_IDENTITY);

  const sent = postResult.ok;
  console.log(`[quality-alert] BOT quality failure Slack alert for chat ${opts.chatId} to ${channel}: ${sent ? 'SUCCESS' : 'FAILED'}`);

  // Post summary of what happened in thread if parent message succeeded
  if (sent && postResult.ts) {
    try {
      const summaryText = await generateBotChatSummary({
        chatId: opts.chatId,
        transcriptText,
        reasoning: opts.reasoning,
        botFailure,
      });

      await postSlackMessage(channel, summaryText, token, undefined, {
        ...BOT_FLAG_IDENTITY,
        thread_ts: postResult.ts,
      });
      console.log(`[quality-alert] Posted bot failure thread summary for chat ${opts.chatId}`);
    } catch (threadErr) {
      console.error(`[quality-alert] Failed to post bot failure thread summary for chat ${opts.chatId}:`, threadErr);
    }
  }

  return sent;
}



// ── Missed call-slot bookings ────────────────────────────────────────────────
// Robylon's booking workflow leaves internal notes in the transcript. These are
// the only reliable booked / not-booked signal: the bot's own confirmation text
// changes wording and language. Renaming them in Robylon breaks this check.
const SLOTS_OFFERED = 'Available slots - ';
const SLOT_CHECKED = 'Check - [';
const SLOT_TAKEN = 'Slot already booked';
const PICK_BUTTON = 'Select this Slot';
// Slots shown before this are never alerted (no backfill). Move it forward if the deploy slips.
const SLOT_ALERTS_FROM = Date.parse('2026-12-16T00:00:00+05:30');

type StoredMessage = { sender_type?: string; content?: string; timestamp?: string };

export type MissedCallSlot = {
  reason: string;
  offeredAt: string;
  pickedReply?: string;
  customerLines: string[];
};

/** A call slot was offered and the chat ended without a booking. */
export function detectMissedCallSlot(messages: StoredMessage[]): MissedCallSlot | null {
  let offer = -1;
  let pending = false;
  let taken = false;
  messages.forEach((m, i) => {
    if (m.sender_type === 'customer') return;
    const text = m.content || '';
    if (text.startsWith(SLOTS_OFFERED)) { offer = i; pending = true; taken = false; }
    else if (text.startsWith(SLOT_CHECKED)) { pending = false; taken = false; }
    else if (text.startsWith(SLOT_TAKEN)) { pending = true; taken = true; }
  });
  if (!pending || offer < 0) return null;

  // Unparseable dates compare false, so they alert.
  const offeredAt = messages[offer].timestamp || '';
  if (Date.parse(offeredAt) < SLOT_ALERTS_FROM) return null;

  const after = messages.slice(offer + 1);
  const pick = after.map(m => m.content).lastIndexOf(PICK_BUTTON);
  const pickedReply = pick < 0 ? undefined
    : after.slice(pick + 1).find(m => m.sender_type === 'bot' && /\d{1,2}:\d{2}/.test(m.content || ''))?.content;

  return {
    reason: taken ? 'Slot was already taken'
      : messages[offer].content!.startsWith(`${SLOTS_OFFERED}[]`) ? 'No slots available'
      : pick >= 0 ? "Picked a time, didn't finish"
      : 'Never picked a time',
    offeredAt,
    pickedReply,
    customerLines: messages
      .filter(m => m.sender_type === 'customer' && m.content && m.content !== PICK_BUTTON)
      .slice(-3)
      .map(m => m.content!),
  };
}

/** Slack reads <...> as mentions and links, so chat text must be escaped. Attachment URLs stay in Robylon. */
function slackQuote(text: string): string {
  return clipQuote(text.replace(/\[(Image|Video|Audio|Document|File):[^\]]*\]/gi, '[$1 attached]')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatMissedCallSlot(missed: MissedCallSlot): string {
  return [
    `• *Reason:* ${missed.reason}`,
    ...(missed.pickedReply ? [`• *Bot said:* ${slackQuote(missed.pickedReply)}`] : []),
    ...(missed.customerLines.length ? ['• *Customer wrote:*', ...missed.customerLines.map(line => `> ${slackQuote(line)}`)] : []),
  ].join('\n');
}

export async function fireCallSlotMissedAlert(opts: {
  chatId: string;
  messages: StoredMessage[];
}): Promise<boolean> {
  const missed = detectMissedCallSlot(opts.messages);
  if (!missed) return false;

  const { token, channel } = await botFlagTarget();
  if (!token || !channel) return false;
  if (!(await storeClaimSlotAlert(opts.chatId, missed.offeredAt))) return false;

  const text = `Call slot not booked, please call back : ${botFlagChatLink(opts.chatId)}`;
  const send = () => postSlackMessage(channel, text, token, undefined, BOT_FLAG_IDENTITY);
  // The webhook drops redelivered events, so a failed post has to be retried here.
  let post = await send();
  for (const waitMs of [2000, 5000]) {
    if (post.ok) break;
    await new Promise(resolve => setTimeout(resolve, waitMs));
    post = await send();
  }
  console.log(`[quality-alert] Missed call-slot alert for chat ${opts.chatId} to ${channel}: ${post.ok ? 'SUCCESS' : 'FAILED'}`);
  if (!post.ok) {
    // Lets a later close of the same chat try again.
    await storeReleaseSlotAlert(opts.chatId, missed.offeredAt);
    return false;
  }

  // One flag per chat: stops the quality-failure alert posting it again after scoring.
  await storeMarkBotQualityAlert(opts.chatId);
  if (post.ts) {
    await postSlackMessage(channel, formatMissedCallSlot(missed), token, undefined, {
      ...BOT_FLAG_IDENTITY,
      thread_ts: post.ts,
    });
  }
  return true;
}
