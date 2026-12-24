'use client';

import { useState } from 'react';
import { SCORING_MODELS, DEFAULT_GEMINI_MODEL } from '@/lib/models';
import { ErrorText, Group, INPUT, Row, SecretRow, Section, Segmented, Switch, useSaveConfig } from './kit';
import type { SafeConfig } from '../SettingsClient';

const SLOTS = [1, 2, 3, 4, 5] as const;

/** Settings → General: scoring model, LLM provider and keys, and the pages that can be switched off. Every control saves on change. */
export default function GeneralSection({ config, onSaved }: { config: SafeConfig; onSaved: (msg: string) => void }) {
  const [v, setV] = useState({
    scoringModel: config.scoringModel || DEFAULT_GEMINI_MODEL,
    llmProvider: config.llmProvider === 'claude' ? 'claude' : 'gemini',
    geminiModel: config.geminiModel || 'gemini-3.5-flash',
    activeGeminiKey: config.activeGeminiKey || 1,
    conversationHistoryEnabled: !!config.conversationHistoryEnabled,
    callAnalysisEnabled: !!config.callAnalysisEnabled,
    cxDashboardEnabled: !!config.cxDashboardEnabled,
  });
  const { error, save } = useSaveConfig(onSaved);
  // Shown at once, and put back if the save is refused.
  const set = async <K extends keyof typeof v>(key: K, value: (typeof v)[K], message: string) => {
    const before = v[key];
    setV(p => ({ ...p, [key]: value }));
    if (!await save({ [key]: value }, message)) setV(p => ({ ...p, [key]: before }));
  };
  const hasGeminiKey = [config.hasGeminiKey, config.hasGeminiKey2, config.hasGeminiKey3, config.hasGeminiKey4, config.hasGeminiKey5];
  const toggle = (key: 'conversationHistoryEnabled' | 'callAnalysisEnabled' | 'cxDashboardEnabled', label: string, hint: string) => (
    <Row label={label} hint={hint}>
      <Switch label={label} checked={v[key]} onChange={() => set(key, !v[key], `${label} turned ${v[key] ? 'off' : 'on'}`)} />
    </Row>
  );

  return (
    <Section title="General">
      <ErrorText>{error}</ErrorText>

      <Group title="Quality scoring">
        <Row label="Scoring model" htmlFor="scoring-model" hint="Used for chat QA (IQS) scoring. Claude models need an Anthropic key; without one scoring falls back to Gemini 3.6 Flash.">
          <select id="scoring-model" value={v.scoringModel} onChange={e => set('scoringModel', e.target.value, 'Scoring model saved')} className={INPUT}>
            {SCORING_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Row>
        <SecretRow label="IQS Gemini key" hint="Only for IQS scoring, so its spend stays separate from chat." field="iqsGeminiApiKey" placeholder="AIza..." configured={!!config.hasIqsGeminiKey} onSaved={onSaved} />
        <SecretRow label="IQS Anthropic key" hint="Only for IQS scoring, so its spend stays separate from chat." field="iqsAnthropicApiKey" placeholder="sk-ant-..." configured={!!config.hasIqsAnthropicKey} onSaved={onSaved} />
      </Group>

      <Group title="LLM provider">
        <Row label="Provider">
          <Segmented label="Provider" options={[['gemini', 'Gemini'], ['claude', 'Claude']] as const} value={v.llmProvider as 'gemini' | 'claude'} onChange={p => set('llmProvider', p, 'Provider saved')} />
        </Row>
        <div hidden={v.llmProvider !== 'gemini'}>
          <Row label="Routing model" htmlFor="routing-model">
            <select id="routing-model" value={v.geminiModel} onChange={e => set('geminiModel', e.target.value, 'Routing model saved')} className={INPUT}>
              <option value="gemini-3-flash-preview">Gemini 3 Flash</option>
              <option value="gemini-3.5-pro">Gemini 3.5 Pro</option>
              <option value="gemini-3.5-flash">Gemini 3.5 Flash (default)</option>
              <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite</option>
              <option value="gemini-2.0-flash">Gemini 2.0 Flash</option>
              <option value="gemini-2.0-flash-lite">Gemini 2.0 Flash Lite</option>
            </select>
          </Row>
          <Row label="API key in use" hint="Five keys can be stored; one is used at a time.">
            <Segmented label="API key in use" options={SLOTS.map(k => [k, String(k)] as const)} value={v.activeGeminiKey as (typeof SLOTS)[number]} onChange={k => set('activeGeminiKey', k, `Now using key ${k}`)} />
          </Row>
          {SLOTS.map(k => (
            <div key={k} hidden={k !== v.activeGeminiKey}>
              <SecretRow label={`Gemini key ${k}`} field={`geminiApiKey${k > 1 ? k : ''}`} placeholder="AIza..." configured={!!hasGeminiKey[k - 1]} onSaved={onSaved} />
            </div>
          ))}
        </div>
        <div hidden={v.llmProvider !== 'claude'}>
          <SecretRow label="Anthropic key" field="anthropicApiKey" placeholder="sk-ant-..." configured={!!config.hasAnthropicKey} onSaved={onSaved} />
        </div>
      </Group>

      <Group title="Features">
        {toggle('conversationHistoryEnabled', 'Conversation history', 'Save the last 5 conversations of each user.')}
        {toggle('callAnalysisEnabled', 'Call Analysis', 'Show the Call Analysis page and its sidebar link.')}
        {toggle('cxDashboardEnabled', 'CX Dashboard', 'Show the CX Dashboard page and its sidebar link.')}
      </Group>
    </Section>
  );
}
