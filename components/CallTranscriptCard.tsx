'use client';

import { useMemo, useState, useRef } from 'react';
import CallPlayback, { type CallControls } from '@/components/quality/CallPlayback';
import { callLines } from '@/components/quality/call-timing';

export interface CallTranscriptRec {
  id: string;
  label: string;
  calledAt: string | null;
  durationSeconds: number | null;
  recordingUrl?: string | null;
  segments: any[];
  interruptionCount: number;
  deadAirCount: number;
  endReason?: string | null;
}

// Robylon call_end_reason → who cut the call
export const END_REASONS: Record<string, { label: string; cls: string }> = {
  CUSTOMER_HANGUP: { label: 'Customer hung up', cls: 'text-slate-600 bg-white border-slate-300' },
  INTERNAL_ERROR: { label: 'Dropped: system error', cls: 'text-red-600 bg-red-50 border-red-200' },
};

export function CallTranscriptCard({
  rec, index, defaultOpen,
}: {
  rec: CallTranscriptRec;
  index: number;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen ?? index === 0);
  const [playerSlot, setPlayerSlot] = useState<HTMLDivElement | null>(null);
  const controls = useRef<CallControls>(null);
  const lines = useMemo(() => callLines(rec.segments, rec.durationSeconds), [rec.segments, rec.durationSeconds]);

  const callDate = rec.calledAt
    ? new Date(rec.calledAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
    : null;

  return (
    <div className="bg-white rounded-2xl border border-amber-100 shadow-sm overflow-hidden">
      {/* Header */}
      <button
        className="w-full px-5 py-3 flex items-center gap-3 bg-amber-50/60 hover:bg-amber-50 transition text-left"
        onClick={() => setOpen(o => !o)}
      >
        <span className="text-amber-600 font-bold text-sm">{rec.label}</span>
        {callDate && <span className="text-xs text-slate-500">{callDate}</span>}
        {Boolean(rec.durationSeconds) && (
          <span className="text-xs text-slate-400">{Math.round(rec.durationSeconds! / 60)}m {rec.durationSeconds! % 60}s</span>
        )}
        <div className="flex items-center gap-2.5 ml-auto text-[11px] text-slate-500">
          {rec.id && (
            <a
              href={`/quality/call-evaluation?callId=${encodeURIComponent(rec.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300/80 transition-colors shrink-0 ml-1 shadow-2xs cursor-pointer"
              title="Open call evaluation in new tab"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                <polyline points="15 3 21 3 21 9"></polyline>
                <line x1="10" y1="14" x2="21" y2="3"></line>
              </svg>
              Show Evaluation
            </a>
          )}
        </div>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" className={`shrink-0 ml-1 transition-transform ${open ? 'rotate-180' : ''}`}><path d="M1 3l4 4 4-4"/></svg>
      </button>

      {/* The same player and script as the call review page. */}
      {open && (
        <div className="call-embed">
          <div ref={setPlayerSlot} />
          <CallPlayback
            callId={rec.id}
            audioSrc={rec.recordingUrl ? `/api/quality/audio-proxy?url=${encodeURIComponent(rec.recordingUrl)}` : null}
            playerSlot={playerSlot}
            duration={rec.durationSeconds}
            segments={rec.segments}
            lines={lines}
            moments={[]}
            agentName="IR Executive"
            endReason={rec.endReason}
            loading={false}
            controls={controls}
          />
        </div>
      )}
    </div>
  );
}
