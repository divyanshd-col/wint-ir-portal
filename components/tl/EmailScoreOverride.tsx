'use client';

import React, { useState } from 'react';
import ParamScoreRow from '@/components/quality/ParamScoreRow';
import { normalizeParamScoreValue, type EvaluationParameterConfig, type ParameterScoreValue } from '@/lib/email/context-builder';

/**
 * A TL correcting the AI's parameter scores on an evaluated email. Shows the read-only breakdown (children) until
 * "Override scores" is pressed. Only the changed scores are sent; the server recomputes the IQS.
 */
export default function EmailScoreOverride({ messageId, parameterScores, emailParams, onSaved, children }: {
  messageId: string;
  parameterScores?: Record<string, any> | null;
  emailParams: EvaluationParameterConfig[];
  onSaved: () => void;
  children: React.ReactNode;
}) {
  const [changes, setChanges] = useState<Record<string, ParameterScoreValue> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const btn: React.CSSProperties = { height: 28, padding: '0 10px', borderRadius: 6, fontFamily: 'inherit', fontSize: 12, fontWeight: 500, border: '1px solid var(--qa-border)', background: 'var(--qa-card)', color: 'var(--qa-text)', cursor: 'pointer' };

  if (!changes) {
    return (
      <>
        {children}
        <button type="button" onClick={() => setChanges({})} style={{ ...btn, alignSelf: 'flex-start' }}>Override scores</button>
      </>
    );
  }

  // Older evaluations store some parameters under an alias.
  const stored = (map: Record<string, any> | null | undefined, def: EvaluationParameterConfig) =>
    [def.key, ...(def.aliases ?? [])].map(k => map?.[k]).find(v => v !== undefined);
  const original = (def: EvaluationParameterConfig) => normalizeParamScoreValue(stored(parameterScores, def));
  const changed = Object.fromEntries(emailParams.filter(d => d.key in changes && changes[d.key] !== original(d)).map(d => [d.key, changes[d.key]]));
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

  return (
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
      {error && <div role="alert" style={{ fontSize: 12, color: '#991b1b' }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={save} disabled={nothing || saving} style={{ ...btn, opacity: nothing || saving ? 0.45 : 1, cursor: nothing || saving ? 'not-allowed' : 'pointer' }}>
          {saving ? 'Saving…' : 'Save override'}
        </button>
        <button type="button" onClick={() => { setChanges(null); setError(''); }} disabled={saving} style={btn}>Cancel</button>
      </div>
    </>
  );
}
