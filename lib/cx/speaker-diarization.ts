import { geminiGenerate } from '@/lib/gemini';
import { DEFAULT_GEMINI_MODEL } from '@/lib/models';
import { log } from '@/lib/log';

const ROUTE = 'cx-speaker-diarization';

export type CxSpeakerRole = 'IR_EXECUTIVE' | 'INVESTOR';

export interface CxTranscriptTurn {
  speaker: string;
  text: string;
  start?: number;
  end?: number;
  type?: string;
  translated?: boolean;
  sentiment?: string;
  aggression?: number;
  confidence?: number | null;
  empathy?: number | null;
  talk_speed?: string;
  [key: string]: any;
}

export interface CxSpeakerVerificationResult {
  turns: CxTranscriptTurn[];
  swapped: boolean;
  method: 'deterministic' | 'llm_sanity_check' | 'none';
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

export function normalizeSpeakerRole(speaker: string): CxSpeakerRole {
  const s = String(speaker || '').trim().toUpperCase();
  if (s === 'IR_EXECUTIVE' || s === 'IR EXECUTIVE' || s === 'IR' || s === 'AGENT') {
    return 'IR_EXECUTIVE';
  }
  return 'INVESTOR';
}

/**
 * Normalizes a word phonetically for Indian English / Hindi / regional name matching
 * (e.g. Arpit ~= Arpeet, Vedansh ~= Vidansh, Nishant ~= Nishanth, Samskrithi ~= Sanskriti).
 */
export function phoneticNorm(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/y/g, 'i')
    .replace(/v/g, 'w')
    .replace(/(.)\1+/g, '$1');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[a.length];
}

export function extractAgentNameTokens(agentName: string): string[] {
  const ignore = new Set(['team', 'admin', 'cx', 'ir', 'unassigned', 'unknown', 'kumar', 'singh', 'sharma', 'patel', 'gupta', 'jain', 'agarwal']);
  const tokens = String(agentName || '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((t) => t.length >= 3 && !ignore.has(t));
  const first = String(agentName || '').toLowerCase().split(/[^a-z]+/)[0];
  if (first && first.length >= 3 && !tokens.includes(first)) {
    tokens.unshift(first);
  }
  return tokens;
}

export function tokenMatchesAgentName(word: string, agentTokens: string[]): boolean {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (clean.length < 3) return false;
  const pWord = phoneticNorm(clean);
  for (const tok of agentTokens) {
    const pTok = phoneticNorm(tok);
    if (clean === tok || pWord === pTok) return true;
    if (pWord.length >= 4 && pTok.length >= 4 && levenshtein(pWord, pTok) <= 1) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic role-signal scoring across CX transcript turns.
 * Identifies whether the Wint Wealth IR self-introduction cues appear on
 * turns labeled IR_EXECUTIVE or turns labeled INVESTOR.
 */
export function detectDeterministicCxSpeakerSwap(
  turns: CxTranscriptTurn[],
  agentName: string
): {
  irScoreForCurrentIr: number;
  irScoreForCurrentInvestor: number;
  cuesForCurrentIr: string[];
  cuesForCurrentInvestor: string[];
} {
  const agentTokens = extractAgentNameTokens(agentName);
  let irScoreForCurrentIr = 0;
  let irScoreForCurrentInvestor = 0;
  const cuesForCurrentIr: string[] = [];
  const cuesForCurrentInvestor: string[] = [];

  // Examine the opening 16 turns + closing 4 turns for intro and sign-off cues
  const inspected = turns.length <= 20 ? turns : [...turns.slice(0, 16), ...turns.slice(-4)];

  for (let idx = 0; idx < inspected.length; idx++) {
    const turn = inspected[idx];
    const text = String(turn.text || '').trim();
    if (!text) continue;
    const lower = text.toLowerCase();

    let selfIrPoints = 0;
    let selfIrReason = '';
    let addressingIrPoints = 0;
    let addressingIrReason = '';

    // 1. Check for customer asking a question vs IR self-intro
    // Exclude customer questions like "Is this Wint Wealth?", "Who is calling from Wint?", "Are you from Wint Wealth?"
    const isCustomerInquiry =
      /^(is this|is it|are you|who is|where are you)\b.*\b(wint|wint wealth)\b/i.test(text) ||
      /\b(was|were|she|he|they|someone|somebody|lady|guy|person|agent)\s+(was\s+)?(calling|speaking)\s+from\s+wint/i.test(text) ||
      /\b(is this call from wint|are you calling from wint)\b/i.test(text);

    // First-person Wint Wealth statement intro:
    // "I'm speaking from Wint Wealth", "This is [Name] calling from Wint Wealth", "I'm calling from Wint Wealth"
    const firstPersonWint =
      !isCustomerInquiry &&
      (/\b(i'm|i am|this is|myself|my name is)\b[^.?!]{0,45}\b(from|with)\s+wint(\s+wealth)?\b/i.test(text) ||
        /\b(i'm|i am)\s+(calling|speaking)\s+from\s+wint(\s+wealth)?\b/i.test(text) ||
        /\b(speaking|calling)\s+from\s+wint(\s+wealth)?\b/i.test(text) ||
        /\bthis\s+side\b.*\b(from\s+wint|wint wealth)\b/i.test(text) ||
        /\b(i'm|i am|this is)\b[^.?!]{0,35}\byour\s+(customer\s+support|ir|executive|representative)\b/i.test(text));

    if (firstPersonWint) {
      selfIrPoints += 8;
      selfIrReason = `first-person Wint Wealth intro ("${text.slice(0, 60)}")`;
    }

    // 2. First-person self-introduction with agent's name ("I'm Nishant", "This is Arpit", "Nishant speaking")
    if (agentTokens.length > 0) {
      const selfIntroPatterns = [
        /\b(?:i'm|i am|this is|my name is|myself)\s+([a-z]{3,20})\b/gi,
        /\b([a-z]{3,20})\s+(?:here|speaking|calling|this side|from wint)\b/gi,
      ];
      for (const re of selfIntroPatterns) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(lower)) !== null) {
          if (tokenMatchesAgentName(m[1], agentTokens)) {
            selfIrPoints += 10;
            selfIrReason = `IR name self-intro "${m[0]}"`;
            break;
          }
        }
        if (selfIrPoints >= 10) break;
      }

      // 3. Addressing the other speaker by the agent's name ("Hi Arpit" / "Yes Nishant, go ahead")
      if (selfIrPoints === 0) {
        const words = lower.split(/[^a-z']+/).filter(Boolean);
        for (let i = 0; i < words.length; i++) {
          if (!tokenMatchesAgentName(words[i], agentTokens)) continue;
          const prev = words[i - 1] || '';
          const prev2 = words[i - 2] || '';
          const next = words[i + 1] || '';
          // Skip if preceded by self-intro words
          if (['am', "i'm", 'is', 'myself', 'name'].includes(prev)) continue;
          if (prev2 === 'this' && prev === 'is') continue;
          const directBefore = ['hi', 'hello', 'hey', 'yes', 'yeah', 'okay', 'ok', 'thanks', 'thank', 'tell', 'listen'].includes(prev);
          const directAfter = ['huh', 'yes', 'yeah', 'go', 'tell', 'please', 'actually', 'ji', 'sir', 'right'].includes(next);
          if (directBefore || directAfter) {
            addressingIrPoints += 6;
            addressingIrReason = `addressed IR by name "${words[i]}"`;
            break;
          }
        }
      }
    }

    const currentRole = normalizeSpeakerRole(turn.speaker);
    if (selfIrPoints > 0) {
      if (currentRole === 'IR_EXECUTIVE') {
        irScoreForCurrentIr += selfIrPoints;
        cuesForCurrentIr.push(`Turn ${idx} [IR_EXECUTIVE]: ${selfIrReason}`);
      } else {
        irScoreForCurrentInvestor += selfIrPoints;
        cuesForCurrentInvestor.push(`Turn ${idx} [INVESTOR]: ${selfIrReason}`);
      }
    }

    if (addressingIrPoints > 0) {
      // If IR_EXECUTIVE addressed the other speaker as the agent name, the other speaker is actually the IR
      if (currentRole === 'IR_EXECUTIVE') {
        irScoreForCurrentInvestor += addressingIrPoints;
        cuesForCurrentInvestor.push(`Turn ${idx} [IR_EXECUTIVE]: ${addressingIrReason}`);
      } else {
        irScoreForCurrentIr += addressingIrPoints;
        cuesForCurrentIr.push(`Turn ${idx} [INVESTOR]: ${addressingIrReason}`);
      }
    }
  }

  return {
    irScoreForCurrentIr,
    irScoreForCurrentInvestor,
    cuesForCurrentIr,
    cuesForCurrentInvestor,
  };
}

export function swapAllCxTurns(turns: CxTranscriptTurn[]): CxTranscriptTurn[] {
  return turns.map((t) => {
    const current = normalizeSpeakerRole(t.speaker);
    const newRole = current === 'IR_EXECUTIVE' ? 'INVESTOR' : 'IR_EXECUTIVE';
    return {
      ...t,
      speaker: newRole,
    };
  });
}

/**
 * Two-stage post-transcription speaker verification & auto-swap guard for CX calls:
 *  1. Deterministic check (0 LLM cost): detects agent name / Wint Wealth self-introductions.
 *  2. Text-only LLM sanity check (only when deterministic check is inconclusive).
 */
export async function verifyAndFixCxSpeakerLabels(
  turns: CxTranscriptTurn[],
  opts: {
    agentName: string;
    callId: string;
    geminiKeys?: string[];
  }
): Promise<CxSpeakerVerificationResult> {
  if (!Array.isArray(turns) || turns.length < 2) {
    return {
      turns,
      swapped: false,
      method: 'none',
      confidence: 'low',
      reason: 'Too few turns to verify speaker roles.',
    };
  }

  // Stage A: Deterministic role check (0 LLM cost)
  const det = detectDeterministicCxSpeakerSwap(turns, opts.agentName);

  if (
    det.irScoreForCurrentInvestor >= 6 &&
    (det.irScoreForCurrentIr === 0 || det.irScoreForCurrentInvestor >= det.irScoreForCurrentIr + 6)
  ) {
    const reason = `Auto-swapped IR_EXECUTIVE ⇄ INVESTOR (deterministic: investorScore=${det.irScoreForCurrentInvestor} vs irScore=${det.irScoreForCurrentIr}; ${det.cuesForCurrentInvestor.join('; ')})`;
    log.info(ROUTE, `[Call ${opts.callId}] ${reason}`);
    return {
      turns: swapAllCxTurns(turns),
      swapped: true,
      method: 'deterministic',
      confidence: 'high',
      reason,
    };
  }

  if (det.irScoreForCurrentIr >= 6 && det.irScoreForCurrentInvestor === 0) {
    const reason = `Speaker labels confirmed (deterministic: irScore=${det.irScoreForCurrentIr}; ${det.cuesForCurrentIr.join('; ')})`;
    log.info(ROUTE, `[Call ${opts.callId}] ${reason}`);
    return {
      turns,
      swapped: false,
      method: 'deterministic',
      confidence: 'high',
      reason,
    };
  }

  // Stage B: Ambiguous call -> fast text-only LLM sanity check
  if (!opts.geminiKeys || opts.geminiKeys.length === 0) {
    return {
      turns,
      swapped: false,
      method: 'none',
      confidence: 'low',
      reason: 'Deterministic check inconclusive and no Gemini keys available for sanity check.',
    };
  }

  try {
    const speechTurns = turns.filter((t) => t.type === 'turn' || t.speaker);
    const excerptTurns = speechTurns.length <= 24 ? speechTurns : [...speechTurns.slice(0, 16), ...speechTurns.slice(-8)];
    const transcriptExcerpt = excerptTurns
      .map((t, i) => `Turn ${i} [${normalizeSpeakerRole(t.speaker)}]: ${t.text}`)
      .join('\n');

    const verifyPrompt = `You are a QA Speaker Diarization Auditor for Wint Wealth Customer Support (CX).
All CX calls are OUTBOUND from Wint Wealth to the customer.
Review this call transcript between a Wint Wealth IR Executive ("IR_EXECUTIVE", named "${opts.agentName || 'Wint Wealth IR'}") and an Investor ("INVESTOR").

TRANSCRIPT EXCERPT:
${transcriptExcerpt}

TASK:
Determine whether the "IR_EXECUTIVE" and "INVESTOR" speaker labels are CORRECT or COMPLETELY_SWAPPED across the call.
Look for clear role clues:
- The IR_EXECUTIVE represents Wint Wealth, introduces themselves as calling from Wint Wealth, explains fixed-income bonds/FDs/KYC/account issues, or answers customer inquiries.
- The INVESTOR is the client asking about their own money, KYC, coupon payout, bond status, or app login problems.
- Note: If an investor asks "Is this Wint Wealth?", that is an INVESTOR question.

Be conservative: ONLY return "COMPLETELY_SWAPPED" with "high" confidence when the evidence is unmistakable.

Return valid JSON only:
{
  "verdict": "CORRECT" | "COMPLETELY_SWAPPED" | "UNCERTAIN",
  "confidence": "high" | "medium" | "low",
  "reason": "Concise 1-sentence explanation citing a specific turn."
}`;

    const raw = await geminiGenerate(
      opts.geminiKeys,
      DEFAULT_GEMINI_MODEL,
      [{ role: 'user', parts: [{ text: verifyPrompt }] }],
      { responseMimeType: 'application/json' },
      30_000
    );

    const parsed = JSON.parse(raw.replace(/```json/g, '').replace(/```/g, '').trim());
    const verdict = String(parsed.verdict || 'UNCERTAIN').toUpperCase();
    const confidence = String(parsed.confidence || 'low').toLowerCase() as 'high' | 'medium' | 'low';
    const reason = String(parsed.reason || '').trim();

    if (verdict === 'COMPLETELY_SWAPPED' && confidence === 'high') {
      log.info(ROUTE, `[Call ${opts.callId}] Auto-swapped IR_EXECUTIVE ⇄ INVESTOR via LLM sanity check: ${reason}`);
      return {
        turns: swapAllCxTurns(turns),
        swapped: true,
        method: 'llm_sanity_check',
        confidence: 'high',
        reason,
      };
    }

    log.info(ROUTE, `[Call ${opts.callId}] LLM speaker sanity check result: ${verdict} (${confidence}) — ${reason}`);
    return {
      turns,
      swapped: false,
      method: 'llm_sanity_check',
      confidence,
      reason: reason || `LLM verification returned ${verdict}`,
    };
  } catch (err: any) {
    log.warn(ROUTE, `[Call ${opts.callId}] Speaker sanity check failed (${err?.message || err}); preserving original labels.`);
    return {
      turns,
      swapped: false,
      method: 'none',
      confidence: 'low',
      reason: `Sanity check error: ${err?.message || err}`,
    };
  }
}

/**
 * Post-transcription boundary auditor:
 * Detects and splits any turn where two different speakers' dialogue was accidentally merged
 * into one segment (e.g. an investor's follow-up question glued to the end of an IR explanation,
 * or an IR's answer glued to the start of an investor turn).
 * Preserves original wording and timestamps; only splits merged turns at sentence boundaries.
 */
export async function auditAndSplitMixedCxTurns(
  turns: CxTranscriptTurn[],
  opts: {
    agentName: string;
    callId: string;
    geminiKeys?: string[];
  }
): Promise<{ turns: CxTranscriptTurn[]; modified: boolean }> {
  if (!Array.isArray(turns) || turns.length < 2 || !opts.geminiKeys || opts.geminiKeys.length === 0) {
    return { turns, modified: false };
  }

  // Only audit if there is at least one multi-sentence turn (> 100 chars) where merging could occur
  const hasLongTurn = turns.some((t) => String(t.text || '').length > 100);
  if (!hasLongTurn) {
    return { turns, modified: false };
  }

  try {
    const compactTurns = turns.map((t, idx) => ({
      idx,
      speaker: normalizeSpeakerRole(t.speaker),
      text: String(t.text || '').trim(),
    }));

    const auditPrompt = `You are a QA Transcript Boundary Auditor for Wint Wealth Customer Support (CX).
Review this call transcript between a Wint Wealth IR Executive ("IR_EXECUTIVE", named "${opts.agentName || 'Wint Wealth IR'}") and a Customer ("INVESTOR").

CURRENT TURNS:
${JSON.stringify(compactTurns)}

TASK:
Check EVERY turn for two specific errors:
1. MIXED-SPEAKER TURN: Did one turn accidentally merge BOTH speakers' dialogue together?
   - Example A: An IR_EXECUTIVE turn explains something and ends with a customer's question (e.g. "...repayment structure and returns. How many months do you want to pay for?").
   - Example B: An INVESTOR turn starts with the IR's answer (e.g. "Ma'am, there are some bonds from 30 to 90 days... So for the 90-day ones, how does it work?").
   - When this happens, SPLIT that turn into separate turns with the exact wording preserved and assign each part to the true speaker ("IR_EXECUTIVE" or "INVESTOR").
2. MISLABELED SINGLE TURN: Is an individual turn assigned to the wrong speaker based on conversational context (e.g., an IR saying "Ma'am, ..." labeled INVESTOR, or a customer asking a product question labeled IR_EXECUTIVE)? If so, fix its speaker label.

RULES:
- Do NOT rewrite, summarize, or drop any spoken words. Keep the exact text.
- Only split or relabel turns where there is a clear speaker error. If a turn is already clean, keep it as-is.
- Merge nothing; only split/relabel where needed.

Return valid JSON only:
{
  "modified": true | false,
  "turns": [
    { "sourceIdx": 0, "speaker": "INVESTOR" | "IR_EXECUTIVE", "text": "exact text..." }
  ]
}`;

    const raw = await geminiGenerate(
      opts.geminiKeys,
      DEFAULT_GEMINI_MODEL,
      [{ role: 'user', parts: [{ text: auditPrompt }] }],
      { responseMimeType: 'application/json' },
      45_000
    );

    const parsed = JSON.parse(raw.replace(/```json/g, '').replace(/```/g, '').trim());
    if (!parsed?.modified || !Array.isArray(parsed.turns) || parsed.turns.length === 0) {
      return { turns, modified: false };
    }

    const rebuilt: CxTranscriptTurn[] = [];
    for (const item of parsed.turns) {
      const text = String(item?.text || '').trim();
      if (!text) continue;
      const srcIdx = typeof item.sourceIdx === 'number' && turns[item.sourceIdx] ? item.sourceIdx : 0;
      const base = turns[srcIdx];
      const speaker = normalizeSpeakerRole(item.speaker);
      rebuilt.push({
        ...base,
        speaker,
        text,
        confidence: speaker === 'IR_EXECUTIVE' ? (base.confidence ?? 8) : null,
        empathy: speaker === 'IR_EXECUTIVE' ? (base.empathy ?? 8) : null,
      });
    }

    if (rebuilt.length === 0) {
      return { turns, modified: false };
    }

    log.info(ROUTE, `[Call ${opts.callId}] Boundary auditor refined transcript: ${turns.length} -> ${rebuilt.length} turns.`);
    return { turns: rebuilt, modified: true };
  } catch (err: any) {
    log.warn(ROUTE, `[Call ${opts.callId}] Boundary audit failed (${err?.message || err}); preserving turns.`);
    return { turns, modified: false };
  }
}
