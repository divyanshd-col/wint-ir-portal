'use client';

import React from 'react';
import { CallTranscriptCard } from '@/components/CallTranscriptCard';
import { renderWithAttachments } from './attachments';
import { maskText, renderMasked } from './mask';
import { buildStream, hasSystemNotes, type TxMessage } from './transcript-events';

/** The chat transcript of an evaluation, for reviewers and IR agents alike. Styles: `.tx-*` in app/globals.css. */

interface CallRec {
  id: string;
  recordingUrl?: string | null;
  durationSeconds: number | null;
  calledAt: string | null;
  language: string | null;
  segments: any[];
  interruptionCount: number;
  deadAirCount: number;
  endReason?: string | null;
}

// split() with a capture group puts the URLs at the odd positions.
const linkify = (text: string) => text.split(/(https?:\/\/[^\s\]\)\>]+)/gi).map((part, i) =>
  i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">Link</a> : part);

const Lookup = ({ data }: { data: string[] }) => (
  <details className="tx-data">
    <summary>Looked up data{data.length > 1 && ` (${data.length})`} · view</summary>
    <pre>{renderMasked(data.join('\n\n'))}</pre>
  </details>
);

export function SystemNotesToggle({ messages, on, onToggle }: { messages: TxMessage[]; on: boolean; onToggle: () => void }) {
  if (!hasSystemNotes(messages)) return null;
  return (
    <button type="button" className="ui-btn ui-btn-sm" aria-pressed={on} onClick={onToggle} title="Show every bot note, including tags, dates and tokens"
      style={on ? { background: 'var(--ink)', color: 'var(--ink-fg)' } : undefined}>
      System notes
    </button>
  );
}

export default function TranscriptStream({ messages, calls = [], showSystem = false }: { messages: TxMessage[]; calls?: CallRec[]; showSystem?: boolean }) {
  return (
    <div className="tx-stream">
      {buildStream(messages, calls, showSystem).map((row, i) => {
        switch (row.type) {
          case 'day':
            return <div key={i} className="tx-day">{row.label}</div>;
          case 'event':
            return <div key={i} className="tx-event">{maskText(row.text)}{row.time && ` · ${row.time}`}</div>;
          case 'note':
            return (
              <details key={i} className="eval-note">
                <summary>
                  <span style={{ flexShrink: 0 }}>Robylon AI note{row.time && ` · ${row.time}`}</span>
                  <span className="preview">{maskText(row.text)}</span>
                </summary>
                <pre>{renderMasked(row.text)}</pre>
              </details>
            );
          case 'data':
            return <div key={i} className="tx-msg tx-first tx-bot"><Lookup data={row.data} /></div>;
          case 'call': {
            const rec = row.call;
            return (
              <div key={`call-${rec.id}`} className="my-4 text-left">
                <CallTranscriptCard
                  rec={{
                    ...rec,
                    label: `Call #${rec.id} (${rec.language || 'English'})`,
                    segments: rec.segments || [],
                    interruptionCount: rec.interruptionCount || 0,
                    deadAirCount: rec.deadAirCount || 0,
                  }}
                  index={i}
                />
              </div>
            );
          }
          default:
            return (
              <div key={i} className={`tx-msg tx-${row.speaker}${row.first ? ' tx-first' : ''}`}>
                {row.first && <span className="tx-who">{row.name}{row.time && ` · ${row.time}`}</span>}
                {row.data.length > 0 && <Lookup data={row.data} />}
                <div className="tx-text" title={row.time}>{renderWithAttachments(maskText(row.text), linkify)}</div>
              </div>
            );
        }
      })}
    </div>
  );
}
