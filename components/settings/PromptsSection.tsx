'use client';

import { useState } from 'react';
import PromptEditor, { PROMPT_READONLY } from './PromptEditor';
import { Badge, Group, MUTED, Segmented } from './kit';
import { CATALOG, CHANNELS, ROLES, type CatalogEntry } from '@/lib/prompt-catalog';
import { buildEmailEvaluationPrompt, buildEmailOutputFormat, DEFAULT_EMAIL_PARAMETERS, type EvaluationParameterConfig } from '@/lib/email/context-builder';

/** Editing from Settings is switched off for now: every prompt is view-only. Set to true to bring back Edit / Reset. */
const EDITING_ENABLED = false;

const KEEP_FORMAT = 'The output format below the editor is locked and added automatically, so an edit here cannot break scoring. If scoring still misbehaves after an edit, use Reset to default.';

interface Props {
  /** 'quality' = IQS and compliance agents per channel; 'chatbot' = the live support chatbot's prompts. */
  area: 'quality' | 'chatbot';
  activeDomain: 'cx' | 'pcg';
  config: {
    systemPrompt?: string; defaultChatPrompt?: string; iqsScoringPrompt?: string; defaultIqsScoringPrompt?: string;
    prompts?: Record<string, { value: string; defaultValue: string }>;
    emailParameters?: EvaluationParameterConfig[];
    /** Hardcoded prompt texts by catalog id (read-only). */
    readOnlyPrompts?: Record<string, string>;
  };
  onSaved: (msg: string) => void;
}

/** Settings → Prompts: every prompt grouped by channel, then by agent (IQS, compliance, assistant, supporting). */
export default function PromptsSection({ area, activeDomain, config, onSaved }: Props) {
  const channels = CHANNELS.filter(c => c.workspace === activeDomain);
  const inArea = (e: CatalogEntry) => (e.area === 'chatbot') === (area === 'chatbot');
  const [channel, setChannel] = useState(channels[0]?.id);

  const editableData = (e: CatalogEntry) =>
    e.field === 'systemPrompt' ? { value: config.systemPrompt || '', defaultValue: config.defaultChatPrompt || '' }
    : e.field === 'iqsScoringPrompt' ? { value: config.iqsScoringPrompt || '', defaultValue: config.defaultIqsScoringPrompt || '' }
    : e.field ? config.prompts?.[e.field] : undefined;

  function body(e: CatalogEntry) {
    if (e.missing) return <Group title={e.title} action={<Badge tone="warn">No separate prompt</Badge>}><p className="pt-4 text-sm text-[var(--qa-text-2)]">{e.missing}</p></Group>;
    if (e.field) {
      const d = editableData(e);
      if (!d) return null;
      const isEmailIqs = e.id === 'email_iqs';
      return (
        <PromptEditor
          title={e.title} description={e.description} note={EDITING_ENABLED ? (e.note ?? KEEP_FORMAT) : e.note} onSaved={onSaved} viewOnly={!EDITING_ENABLED}
          fields={[{ field: e.field, value: d.value, defaultValue: d.defaultValue }]}
          lockedOutput={isEmailIqs ? buildEmailOutputFormat((config.emailParameters ?? DEFAULT_EMAIL_PARAMETERS).map(p => p.key)) : undefined}
          preview={isEmailIqs ? {
            label: 'Preview the full prompt the AI receives (sample email; uses the saved Scoring Rubric and compliance rules)',
            build: texts => buildEmailEvaluationPrompt({
              parameters: config.emailParameters, promptText: { intro: texts.emailPromptIntro, compliance: config.prompts?.emailPromptCompliance?.value },
              ticketId: 'SAMPLE', messageId: 'SAMPLE', agentName: 'Sample Agent', sentAt: '2026-01-01T10:00:00Z',
              customerMessage: "[the investor's latest email appears here]", agentReplyText: "[the agent's reply being scored appears here]",
              historyCount: 0, knowledgeBase: '[knowledge-base excerpts matched to the email appear here]',
            }),
          } : undefined}
        />
      );
    }
    const text = config.readOnlyPrompts?.[e.id];
    return (
      <Group title={e.title} sub={e.description} action={<Badge>Hardcoded</Badge>}>
        <div className="space-y-2 pt-4">
          <textarea readOnly value={text ?? '(prompt text not available)'} rows={16} aria-label={`${e.title} (read-only)`} className={PROMPT_READONLY} />
          <p className={MUTED}>Hardcoded in <code>{e.source}</code>. Changing it needs a code change and deploy.</p>
        </div>
      </Group>
    );
  }

  const visible = (c: string) => CATALOG.filter(e => e.channel === c && inArea(e) && (!e.field || editableData(e)));
  const [selected, setSelected] = useState<Record<string, string>>({});
  const current = (c: string) => selected[c] ?? visible(c)[0]?.id;

  function dot(e: CatalogEntry) {
    const cls = e.missing ? 'bg-amber-400' : e.field ? 'bg-accent' : 'bg-[var(--line-strong)]';
    return <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${cls}`} aria-hidden />;
  }

  return (
    <div className="space-y-5">
      {area === 'quality' && channels.length > 1 && channel && (
        <Segmented label="Channel" options={channels.map(c => [c.id, c.label] as const)} value={channel} onChange={setChannel} />
      )}

      {/* Every channel and prompt stays mounted so unsaved edits survive switching */}
      {channels.map(c => (
        <div key={c.id} className={c.id === channel ? 'flex flex-col md:flex-row gap-6 items-start' : 'hidden'}>
          <nav aria-label={`${c.label} prompts`} className="w-full md:w-64 shrink-0 md:sticky md:top-4 space-y-4">
            {ROLES.map(r => {
              const rows = visible(c.id).filter(e => e.role === r.id);
              if (!rows.length) return null;
              return (
                <div key={r.id}>
                  <h2 className="mb-1 px-3 text-xs font-medium text-[var(--qa-text-3)]">{r.label}</h2>
                  <ul className="space-y-0.5">
                    {rows.map(e => (
                      <li key={e.id}>
                        <button onClick={() => setSelected(m => ({ ...m, [c.id]: e.id }))} aria-current={current(c.id) === e.id}
                          className={`w-full flex gap-2 text-left px-3 py-2 rounded-lg text-sm transition ${current(c.id) === e.id ? 'bg-[var(--sb-selected)] font-medium text-[var(--qa-text)]' : 'text-[var(--qa-text-2)] hover:bg-[var(--sb-hover)]'}`}>
                          {dot(e)}<span className="leading-snug">{e.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <p className="px-3 text-[11px] leading-relaxed text-[var(--qa-text-3)]">
              <span className="inline-block h-2 w-2 rounded-full bg-accent mr-1" />{EDITING_ENABLED ? 'Editable' : 'In Settings'}
              <span className="inline-block h-2 w-2 rounded-full bg-[var(--line-strong)] ml-3 mr-1" />Hardcoded
              <span className="inline-block h-2 w-2 rounded-full bg-amber-400 ml-3 mr-1" />No prompt
            </p>
          </nav>

          <div className="flex-1 min-w-0 w-full">
            {visible(c.id).map(e => (
              <div key={e.id} className={current(c.id) === e.id ? undefined : 'hidden'}>{body(e)}</div>
            ))}
          </div>
        </div>
      ))}
      {channels.every(c => visible(c.id).length === 0) && <p className="text-sm text-[var(--qa-text-3)]">No prompts for this workspace.</p>}
    </div>
  );
}
