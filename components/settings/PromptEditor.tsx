'use client';

import { useState } from 'react';
import { splitPrompt, joinPrompt } from '@/lib/prompt-overrides';
import { Badge, ErrorText, Group, MUTED, useSaveConfig } from './kit';

/** The text of a prompt; greyed when it is only for reading. */
export const PROMPT_TEXT = 'w-full resize-y rounded-lg border border-[var(--qa-border)] px-4 py-3 font-mono text-[13px] leading-relaxed text-[var(--qa-text)]';
export const PROMPT_READONLY = `${PROMPT_TEXT} bg-[var(--qa-gray-50)] !text-[var(--qa-text-2)]`;
const LABEL = 'mb-1.5 block text-xs font-medium text-[var(--qa-text-2)]';

export interface PromptEditorField { field: string; label?: string; value: string; defaultValue: string }

/** One editable prompt (or a few related blocks) in Settings → Prompts. Shows the saved text or the built-in default,
 *  a "Custom" badge when an override is saved, and Reset to default. Saving text identical to the default clears the override,
 *  so later improvements to the default still reach it. */
export default function PromptEditor({ title, description, note, fields, rows = 28, onSaved, preview, lockedOutput, viewOnly = false }: {
  title: string; description: string; note?: string; fields: PromptEditorField[]; rows?: number; onSaved: (msg: string) => void;
  /** Builds the full text the AI receives from the current (even unsaved) edits; shown read-only under the editor. */
  preview?: { label: string; build: (texts: Record<string, string>) => string };
  /** Fixed output format that lives in code (not part of the saved text); shown read-only below the editors. */
  lockedOutput?: string;
  /** No Edit or Reset buttons: the prompt is shown for reading only. */
  viewOnly?: boolean;
}) {
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.field, splitPrompt(f.value || f.defaultValue).editable])));
  const [saved, setSaved] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(f => [f.field, f.value])));
  const { saving, error, save } = useSaveConfig(onSaved);
  const [editing, setEditing] = useState(false);

  const isCustom = fields.some(f => saved[f.field]?.trim());
  const full = (f: PromptEditorField) => joinPrompt(texts[f.field], splitPrompt(f.defaultValue).locked);
  const dirty = fields.some(f => full(f) !== (saved[f.field]?.trim() ? saved[f.field] : f.defaultValue));

  async function patch(values: Record<string, string>, nextTexts: Record<string, string>, message: string) {
    if (await save(values, message)) { setSaved(values); setTexts(nextTexts); setEditing(false); }
  }

  const onSave = () => patch(
    Object.fromEntries(fields.map(f => [f.field, full(f).trim() === f.defaultValue.trim() ? '' : full(f)])),
    texts, `${title} prompt saved`,
  );
  const onCancel = () => {
    setTexts(Object.fromEntries(fields.map(f => [f.field, splitPrompt(saved[f.field]?.trim() ? saved[f.field] : f.defaultValue).editable])));
    setEditing(false);
  };
  const onReset = () => patch(
    Object.fromEntries(fields.map(f => [f.field, ''])),
    Object.fromEntries(fields.map(f => [f.field, splitPrompt(f.defaultValue).editable])), `${title} prompt reset to default`,
  );

  return (
    <Group title={title} sub={description} action={<Badge tone={isCustom ? 'warn' : 'neutral'}>{isCustom ? 'Custom' : 'Default'}</Badge>}>
      <div className="space-y-4 pt-4">
        {fields.map(f => (
          <div key={f.field}>
            {f.label && <label htmlFor={`prompt-${f.field}`} className={LABEL}>{f.label}</label>}
            <textarea
              id={`prompt-${f.field}`} aria-label={f.label ? undefined : title} value={texts[f.field]} onChange={e => setTexts(t => ({ ...t, [f.field]: e.target.value }))}
              readOnly={!editing} rows={fields.length > 1 ? Math.min(rows, 12) : rows} className={editing ? `${PROMPT_TEXT} bg-[var(--qa-card)]` : PROMPT_READONLY}
            />
            {splitPrompt(f.defaultValue).locked && <LockedBox id={f.field} text={splitPrompt(f.defaultValue).locked} />}
          </div>
        ))}

        {lockedOutput && <LockedBox id="output" text={lockedOutput} />}

        {preview && (
          <details className="rounded-lg border border-[var(--qa-border)]">
            <summary className="cursor-pointer select-none px-4 py-2.5 text-xs font-medium text-[var(--qa-text-2)] hover:text-[var(--qa-text)]">{preview.label}</summary>
            <textarea readOnly value={preview.build(texts)} rows={24} aria-label={preview.label} className={`${PROMPT_READONLY} !rounded-t-none !border-x-0 !border-b-0`} />
          </details>
        )}

        {note && <p className={MUTED}>{note}</p>}
        <ErrorText>{error}</ErrorText>
        {!viewOnly && (
          <div className="flex items-center gap-3">
            {editing ? (
              <>
                <button type="button" onClick={onSave} disabled={saving || !dirty} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
                <button type="button" onClick={onCancel} disabled={saving} className="ui-btn">Cancel</button>
              </>
            ) : <button type="button" onClick={() => setEditing(true)} className="ui-btn">Edit</button>}
            {isCustom && <button type="button" onClick={onReset} disabled={saving} className="ui-btn">Reset to default</button>}
          </div>
        )}
      </div>
    </Group>
  );
}

function LockedBox({ id, text }: { id: string; text: string }) {
  return (
    <div className="mt-3">
      <label htmlFor={`locked-${id}`} className={LABEL}>Output format <span className="font-normal text-[var(--qa-text-3)]">(locked, set in code so scoring cannot break)</span></label>
      <textarea id={`locked-${id}`} readOnly value={text} rows={12} className={PROMPT_READONLY} />
    </div>
  );
}
