'use client';

import React, { useState } from 'react';
import ParamScoreRow from '@/components/quality/ParamScoreRow';
import OverrideSwitch from '@/components/quality/OverrideSwitch';
import { normalizeParamScoreValue, type EvaluationParameterConfig, type ParameterScoreValue } from '@/lib/email/context-builder';

/**
 * A TL correcting the AI's parameter scores on an evaluated email. `children` draws the Parameters card with the
 * override switch on it and, while the switch is on, the editor in place of the read-only rows.
 * Only the changed scores are sent; the server recomputes the IQS.
 */
export default function EmailScoreOverride({ messageId, parameterScores, emailParams, onSaved, children }: {
  messageId: string;
  parameterScores?: Record<string, any> | null;
  emailParams: EvaluationParameterConfig[];
  onSaved: () => void;
  children: (card: { headerRight: React.ReactNode; editor: React.ReactNode }) => React.ReactNode;
}) {
  const [changes, setChanges] = useState<Record<string, ParameterScoreValue> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Older evaluations store some parameters under an alias.
  const stored = (map: Record<string, any> | null | undefined, def: EvaluationParameterConfig) =>
    [def.key, ...(def.aliases ?? [])].map(k => map?.[k]).find(v => v !== undefined);
  const original = (def: EvaluationParameterConfig) => normalizeParamScoreValue(stored(parameterScores, def));
  const changed = Object.fromEntries(emailParams.filter(d => changes && d.key in changes && changes[d.key] !== original(d)).map(d => [d.key, changes?.[d.key]]));
  const nothing = Object.keys(changed).length === 0;

  async function save() {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/email-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit_review', messageId, parameterScores: changed }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Could not save the override');
      setChanges(null);
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not save the override');
    } finally {
      setSaving(false);
    }
  }

  const editor = changes && (
    <>
      <div style={{ border: '1px solid var(--qa-border)', borderRadius: 8, background: 'var(--qa-card)', overflow: 'hidden' }}>
        {emailParams.map((def, i) => (
          <ParamScoreRow
            key={def.key}
            name={def.name}
            description={def.description}
            value={changes[def.key] ?? original(def)}
            allowNA={def.allowNA}
            weight={def.defaultWeight}
            reason={stored(parameterScores?.__reasoning, def) ?? ''}
            onChange={v => setChanges(prev => ({ ...prev, [def.key]: v as ParameterScoreValue }))}
            last={i === emailParams.length - 1}
          />
        ))}
      </div>
      {error && <div role="alert" style={{ fontSize: 12, color: 'var(--fail)' }}>{error}</div>}
      <button type="button" className="ui-btn ui-btn-sm" onClick={save} disabled={nothing || saving} style={{ alignSelf: 'flex-start' }}>
        {saving ? 'Saving…' : 'Save override'}
      </button>
    </>
  );

  return children({
    headerRight: <OverrideSwitch on={!!changes} disabled={saving} onChange={on => { setChanges(on ? {} : null); setError(''); }} />,
    editor,
  });
}
