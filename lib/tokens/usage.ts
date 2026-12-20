/** Records one Gemini or Claude reply in token_usage_logs, from the usage block the reply itself carries. */

export function usageTokens(reply: any): { provider: 'gemini' | 'anthropic'; inputTokens: number; outputTokens: number } | null {
  const gemini = reply?.usageMetadata;
  // Google bills thinking tokens as output, but reports them apart from the answer's tokens.
  if (gemini) return { provider: 'gemini', inputTokens: gemini.promptTokenCount || 0, outputTokens: (gemini.candidatesTokenCount || 0) + (gemini.thoughtsTokenCount || 0) };
  const claude = reply?.usage;
  if (claude) return { provider: 'anthropic', inputTokens: claude.input_tokens || 0, outputTokens: claude.output_tokens || 0 };
  return null;
}

/** Never throws: a failed record must not break the AI call it describes. */
export async function recordLlmUsage(reply: any, meta: { model: string; feature: string; startedAt?: number; batch?: boolean }): Promise<void> {
  try {
    const usage = usageTokens(reply);
    if (!usage) return;
    const { recordTokenUsage } = await import('./tracker');
    const { startedAt, ...rest } = meta;
    await recordTokenUsage({ ...usage, ...rest, latencyMs: startedAt ? Date.now() - startedAt : undefined });
  } catch (err: any) {
    console.error('[token-usage] Could not record a call:', err?.message || err);
  }
}
