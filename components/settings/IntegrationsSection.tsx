'use client';

import { useState } from 'react';
import { Badge, ErrorText, Field, Group, INPUT, SecretRow, Section, useSaveConfig } from './kit';
import type { SafeConfig } from '../SettingsClient';

/** Settings → Integrations. */
export default function IntegrationsSection({ config, onSaved }: { config: SafeConfig; onSaved: (msg: string) => void }) {
  const [url, setUrl] = useState(config.qualityAlertSheetUrl || '');
  const [saved, setSaved] = useState(url);
  const { saving, error, save } = useSaveConfig(onSaved);
  return (
    <Section title="Integrations">
      <Group title="Keys and tokens">
        <SecretRow label="Slack token" hint="Slack is searched when the knowledge base has no match." field="slackUserToken" placeholder="xoxp-... user token" configured={!!config.hasSlackToken} onSaved={onSaved} />
        <SecretRow label="Pyannote API key" hint="Separates the speakers in call transcripts." field="pyannoteApiKey" placeholder="API key" configured={!!config.hasPyannoteKey} onSaved={onSaved} />
      </Group>

      <Group
        title="Quality alert sheet" action={<Badge tone={saved ? 'good' : 'neutral'}>{saved ? 'Active' : 'Not set'}</Badge>}
        sub="When a chat fails a critical quality parameter, a row is added to a Google Sheet alongside the Slack alert. Uses a Google Apps Script web app; no service account needed."
      >
        <form className="space-y-4 pt-4" onSubmit={async e => { e.preventDefault(); if (await save({ qualityAlertSheetUrl: url.trim() }, 'Quality alert sheet saved')) setSaved(url.trim()); }}>
          <div className="rounded-lg bg-[var(--sunk)] p-4 text-xs text-[var(--qa-text-2)]">
            <p className="font-medium text-[var(--qa-text)]">Setup (one time)</p>
            <ol className="mt-1 list-inside list-decimal space-y-0.5">
              <li>Open your Google Sheet, then <strong>Extensions → Apps Script</strong></li>
              <li>Paste the Apps Script from the docs and save</li>
              <li>Click <strong>Deploy → New deployment → Web app</strong></li>
              <li>Set <em>Execute as</em> to Me and <em>Who has access</em> to Anyone</li>
              <li>Copy the deployment URL and paste it below</li>
            </ol>
          </div>
          <Field label="Apps Script deployment URL">
            <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/.../exec" className={`${INPUT} w-full`} />
          </Field>
          <ErrorText>{error}</ErrorText>
          <button type="submit" disabled={saving || !url.trim() || url.trim() === saved} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
        </form>
      </Group>
    </Section>
  );
}
