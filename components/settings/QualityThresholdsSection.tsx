'use client';

import { useState } from 'react';
import { DEFAULT_QUALITY_THRESHOLDS, type QualityThresholds } from '@/lib/quality-thresholds';
import type { DisputeOwner } from '@/lib/dispute-owner';
import { ErrorText, Group, INPUT, MUTED, Row, Section, useSaveConfig } from './kit';

const ROWS: { key: keyof QualityThresholds; label: string; rule: string }[] = [
  { key: 'chatReview', label: 'Chats', rule: 'Chats with an IQS at or below this go to QA review. Chats with no IQS but a bad CSAT go too.' },
  { key: 'callReview', label: 'Calls', rule: 'Calls with an IQS at or below this go to QA review. Calls with a critical compliance failure always go.' },
  { key: 'emailReview', label: 'Emails', rule: 'Emails with an IQS at or below this go to QA review. Emails with no score or a compliance failure always go.' },
];

/** Settings → Quality Thresholds: the IQS at or below which a chat, call or email lands in the QA Pending Review queue. */
const OWNER_OPTIONS: { value: DisputeOwner; label: string; rule: string }[] = [
  { value: 'qa', label: 'QA', rule: 'IR raises a dispute, the TL forwards it to QA, and QA changes the scores.' },
  { value: 'tl', label: 'Team lead', rule: "The TL of the agent reviews the dispute and changes the scores. QA still audits items at or below the review threshold above. A TL resolves only their own team's disputes, never one they raised." },
];

export default function QualityThresholdsSection({ initial, initialDisputeOwner = 'qa', onSaved }: { initial: QualityThresholds; initialDisputeOwner?: DisputeOwner; onSaved: (msg: string) => void }) {
  const [owner, setOwner] = useState<DisputeOwner>(initialDisputeOwner);
  const [savedOwner, setSavedOwner] = useState<DisputeOwner>(initialDisputeOwner);
  const ownerSave = useSaveConfig(onSaved);
  const saveOwner = async () => { if (await ownerSave.save({ disputeOwner: owner }, 'Dispute owner saved')) setSavedOwner(owner); };

  const [vals, setVals] = useState<Record<keyof QualityThresholds, string>>({
    chatReview: String(initial.chatReview), callReview: String(initial.callReview), emailReview: String(initial.emailReview),
  });
  const [saved, setSaved] = useState<QualityThresholds>(initial);
  const { saving, error, save: patch } = useSaveConfig(onSaved);

  const num = (k: keyof QualityThresholds) => (vals[k].trim() === '' ? NaN : Number(vals[k]));
  const invalid = ROWS.some(r => !(num(r.key) >= 0 && num(r.key) <= 100));
  const dirty = ROWS.some(r => num(r.key) !== saved[r.key]);

  async function save(next: QualityThresholds) {
    if (!await patch({ qualityThresholds: next }, 'Quality thresholds saved')) return;
    setSaved(next);
    setVals({ chatReview: String(next.chatReview), callReview: String(next.callReview), emailReview: String(next.emailReview) });
  }

  return (
    <Section title="Quality Thresholds">
      <Group title="QA review threshold" sub="The IQS (0–100) at or below which an item appears in QA Pending Review. Applies straight away; nothing already stored is changed.">
        {ROWS.map(r => (
          <Row key={r.key} label={r.label} hint={r.rule} htmlFor={`thr-${r.key}`}>
            <input
              id={`thr-${r.key}`} type="number" min={0} max={100} step={1} value={vals[r.key]}
              onChange={e => setVals(v => ({ ...v, [r.key]: e.target.value }))} className={`${INPUT} w-24 text-right`}
            />
          </Row>
        ))}
        <div className="flex flex-wrap items-center gap-3 pt-4">
          <button
            type="button" onClick={() => save({ chatReview: num('chatReview'), callReview: num('callReview'), emailReview: num('emailReview') })}
            disabled={saving || invalid || !dirty} className="ui-btn ui-btn-primary"
          >{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" onClick={() => save(DEFAULT_QUALITY_THRESHOLDS)} disabled={saving} className="ui-btn">Reset all to 85</button>
          <ErrorText>{invalid ? 'Each value must be a number from 0 to 100.' : error}</ErrorText>
        </div>
      </Group>

      <Group title="Dispute owner" sub="Who reviews and resolves CX disputes (chats, calls and emails). Applies straight away; disputes already raised move with the setting and nothing stored is changed. PCG is not affected.">
        <div role="radiogroup" aria-label="Dispute owner">
          {OWNER_OPTIONS.map(o => (
            <label key={o.value} className="flex cursor-pointer items-start gap-3 border-b border-[var(--qa-border-sub)] py-4">
              <input type="radio" name="dispute-owner" value={o.value} checked={owner === o.value} onChange={() => setOwner(o.value)} className="mt-1 accent-accent" />
              <span>
                <span className="text-sm font-medium text-[var(--qa-text)]">{o.label}</span>
                <span className={`${MUTED} mt-0.5 block`}>{o.rule}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-4">
          <button type="button" onClick={saveOwner} disabled={ownerSave.saving || owner === savedOwner} className="ui-btn ui-btn-primary">{ownerSave.saving ? 'Saving…' : 'Save'}</button>
          <ErrorText>{ownerSave.error}</ErrorText>
        </div>
      </Group>

      <p className={MUTED}>The colour bands (green from 85, amber from 70) and the report cut-offs are separate and are not changed here.</p>
    </Section>
  );
}
