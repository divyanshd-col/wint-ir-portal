'use client';

import { useState } from 'react';
import { DEFAULT_EMAIL_PARAMETERS, type EvaluationParameterConfig } from '@/lib/email/context-builder';
import { ErrorText, Field, Group, INPUT, MUTED, Section, useSaveConfig } from './kit';

interface Row { key: string; name: string; weight: string; description: string; instructions: string }

const toRows = (params: EvaluationParameterConfig[]): Row[] =>
  params.map(p => ({ key: p.key, name: p.name, weight: String(p.defaultWeight), description: p.description, instructions: p.instructions }));


/** Settings → Scoring Rubric: the email QA parameters (name, weight, help text, and what the evaluator is told). */
export default function ScoringRubricSection({ initial, onSaved }: { initial: EvaluationParameterConfig[]; onSaved: (msg: string) => void }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const [saved, setSaved] = useState<string>(() => JSON.stringify(toRows(initial)));
  const [open, setOpen] = useState<string | null>(null);
  const { saving, error, save: patch } = useSaveConfig(onSaved);

  const set = (key: string, patch: Partial<Row>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const total = rows.reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
  const totalOk = Math.abs(total - 100) < 0.001;
  const badWeight = rows.some(r => r.weight.trim() === '' || !(Number(r.weight) >= 0 && Number(r.weight) <= 100));
  const empty = rows.some(r => !r.name.trim() || !r.description.trim() || !r.instructions.trim());
  const dirty = JSON.stringify(rows) !== saved;

  async function save(payload: Record<string, unknown>, next: Row[], message: string) {
    if (!await patch({ emailRubric: payload }, message)) return;
    setRows(next); setSaved(JSON.stringify(next));
  }

  const onSave = () => save(
    Object.fromEntries(rows.map(r => [r.key, { name: r.name, weight: Number(r.weight), description: r.description, instructions: r.instructions }])),
    rows, 'Scoring rubric saved',
  );
  const onReset = () => save({}, toRows(DEFAULT_EMAIL_PARAMETERS), 'Scoring rubric reset to defaults');

  return (
    <Section title="Scoring Rubric">
      <Group title="Email QA parameters" sub={<>
        Each email reply is scored Yes / Half / No / N/A on these parameters, and the IQS is their weighted average (N/A is left out).
        The weights must add up to 100. The instructions are exactly what the AI evaluator is told. Changes apply to emails evaluated
        after you save; scores already stored are not recalculated.
      </>}>
        {rows.map((r, i) => {
          const isOpen = open === r.key;
          return (
            <div key={r.key} className="space-y-4 border-b border-[var(--qa-border-sub)] py-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className={`${MUTED} w-4 text-right`}>{i + 1}</span>
                <input aria-label={`${r.name} name`} value={r.name} onChange={e => set(r.key, { name: e.target.value })} className={`${INPUT} min-w-0 flex-1 basis-48`} />
                <label className={`${MUTED} flex items-center gap-2`}>
                  Weight
                  <input
                    aria-label={`${r.name} weight`} type="number" min={0} max={100} step={1} value={r.weight}
                    onChange={e => set(r.key, { weight: e.target.value })} className={`${INPUT} w-20 text-right`}
                  />
                </label>
                <button type="button" onClick={() => setOpen(isOpen ? null : r.key)} aria-expanded={isOpen} className="ui-btn ui-btn-sm w-20">{isOpen ? 'Hide' : 'Edit text'}</button>
              </div>
              {isOpen && (
                <div className="space-y-4 pb-2 pl-7">
                  <Field label="Help text shown to QA, TLs and agents">
                    <textarea value={r.description} onChange={e => set(r.key, { description: e.target.value })} rows={2} className={`${INPUT} w-full`} />
                  </Field>
                  <Field label="Instructions to the AI evaluator">
                    <textarea value={r.instructions} onChange={e => set(r.key, { instructions: e.target.value })} rows={14} className={`${INPUT} w-full font-mono !text-xs leading-relaxed`} />
                  </Field>
                </div>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <p className={`text-sm font-medium ${totalOk ? 'text-[var(--pass)]' : 'text-[var(--fail)]'}`}>Total weight: {Math.round(total * 100) / 100} / 100</p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onReset} disabled={saving} className="ui-btn">Reset to defaults</button>
            <button type="button" onClick={onSave} disabled={saving || !dirty || !totalOk || badWeight || empty} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
        <ErrorText>{error || (empty && 'Name, help text and instructions cannot be empty.')}</ErrorText>
      </Group>

      <p className={MUTED}>Chat and call weights and rubrics are still defined in code and are not editable here yet.</p>
    </Section>
  );
}
