'use client';

/**
 * Call playback: a one-row player across the top of the evaluation and, in the left pane, the call written as a
 * script that follows the audio. Click a line, a timeline dot or a score's time to play from there.
 * Keys, with the player or transcript focused: Space play/pause, ← → 10 seconds. Styles: `.cp-*` in app/globals.css.
 */

import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { END_REASONS } from '@/components/CallTranscriptCard';
import Skeleton from '@/components/shell/Skeleton';
import { activeStart, callScript, isAgentLine, quietRanges, skippable, type CallLine, type Quiet } from './call-timing';

export interface CallMoment { at: number; label: string; lost: boolean }
export interface CallControls { seek: (seconds: number) => void }

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The times a score cites, as links that play from there. */
export function JumpTimes({ times, onJump }: { times?: number[]; onJump: (at: number) => void }) {
  if (!times?.length) return null;
  return (
    <span className="cp-jumps">
      {times.map(at => (
        <button key={at} type="button" onClick={() => onJump(at)} title="Play from here">{clock(at)}</button>
      ))}
    </span>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const PLAY = 'M7 5l12 7-12 7z';
const PAUSE = 'M8 5v14M16 5v14';
const SEARCH = 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4';
const MORE = 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z';

interface Props {
  callId: string;
  audioSrc: string | null;
  /** The full-width row above both panes. */
  playerSlot: HTMLElement | null;
  duration: number | null;
  segments: any[];
  lines: CallLine[];
  moments: CallMoment[];
  /** What to call our side in the script. */
  agentName: string;
  sopTriggers?: any[] | null;
  endReason?: string | null;
  loading: boolean;
  banner?: React.ReactNode;
  /** The panel's own entries for the "…" menu. */
  menu?: React.ReactNode;
  onSwitchSpeaker?: (segmentIndex: number) => void;
  controls: React.Ref<CallControls>;
}

export default function CallPlayback({ callId, audioSrc, playerSlot, duration, segments, lines, moments, agentName, sopTriggers, endReason, loading, banner, menu, onSwitchSpeaker, controls }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<number, HTMLDivElement>());
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [rate, setRate] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [skip, setSkip] = useState(true);
  const [quiet, setQuiet] = useState<Quiet[]>([]);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [match, setMatch] = useState(-1);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [unfolded, setUnfolded] = useState<number[]>([]);

  const total = length || duration || lines.reduce((max, l) => Math.max(max, l.end), 0);
  const pct = (s: number) => `${Math.min(100, Math.max(0, (s / (total || 1)) * 100))}%`;
  const jumpable = useMemo(() => skippable(quiet, lines), [quiet, lines]);
  const blocks = useMemo(() => callScript(segments, lines, !fixing), [segments, lines, fixing]);
  const who = (agent: boolean) => (agent ? agentName : 'Investor');

  // Silences come from the recording: the transcript has no end times. If it cannot be read, there is just no skipping.
  useEffect(() => {
    let cancelled = false;
    setQuiet([]);
    if (!audioSrc) return;
    (async () => {
      try {
        const res = await fetch(audioSrc);
        if (!res.ok) return;
        const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await res.arrayBuffer());
        if (!cancelled) setQuiet(quietRanges(sound.getChannelData(0), sound.sampleRate));
      } catch { /* unsupported format */ }
    })();
    return () => { cancelled = true; };
  }, [audioSrc]);

  // Close the menu on a click elsewhere or Escape (caught first, so Escape does not also leave the expanded view).
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: Event) => { if (!menuBox.current?.contains(e.target as Node)) setMenuOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuOpen(false); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [menuOpen]);

  const play = () => { void audio.current?.play().catch(() => {}); };
  const toggle = () => { if (audio.current?.paused) play(); else audio.current?.pause(); };
  const moveTo = (s: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = Math.max(0, s);
    setTime(a.currentTime);
  };
  // Line times are whole seconds, so start a touch early rather than clip the first word.
  const seek = (s: number) => { moveTo(s - 0.5); play(); };
  useImperativeHandle(controls, () => ({ seek }));
  const playLine = (l: CallLine) => { if (audioSrc && !window.getSelection()?.toString()) seek(l.start); };

  const onTimeUpdate = () => {
    const a = audio.current!;
    const q = skip && !a.paused && jumpable.find(([from, to]) => a.currentTime >= from + 1 && a.currentTime < to - 1);
    if (q) a.currentTime = q[1] - 0.5;
    setTime(a.currentTime);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (['TEXTAREA', 'SELECT'].includes(el.tagName) || (el.tagName === 'INPUT' && el.type !== 'range')) return;
    if (e.key === ' ' && el.tagName !== 'BUTTON' && el.tagName !== 'A') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      moveTo(time + (e.key === 'ArrowLeft' ? -10 : 10));
    }
  };

  // Keep the line being spoken in view, scrolling only the transcript.
  const now = time > 0 ? activeStart(lines, time + 0.5) : null;
  const scrollTo = (idx: number) => {
    const el = rows.current.get(idx), b = box.current;
    if (el && b && (el.offsetTop < b.scrollTop || el.offsetTop + el.offsetHeight > b.scrollTop + b.clientHeight)) b.scrollTop = el.offsetTop - b.clientHeight / 3;
  };
  useEffect(() => {
    const line = lines.find(l => l.start === now);
    if (line) scrollTo(line.idx);
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = query.trim().toLowerCase();
  const matches = (l: CallLine) => !!needle && l.text.toLowerCase().includes(needle);
  const found = needle ? lines.filter(matches).map(l => l.idx) : [];
  const step = (by: number) => {
    if (!found.length) return;
    const next = match < 0 ? 0 : (match + by + found.length) % found.length;
    setMatch(next);
    scrollTo(found[next]);
  };
  const closeSearch = () => { setSearching(false); setQuery(''); setMatch(-1); };
  const mark = (text: string) => (!needle ? text : text.split(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
    .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part)));

  const triggerFor = (l: CallLine) => {
    const seg = segments[l.idx];
    const hit = seg.sopTrigger || sopTriggers?.find((st: any) => st.timestamp === seg.ts || (st.quote && (l.text.includes(st.quote) || st.quote.includes(l.text))));
    return hit || (seg.isSopTrigger ? {} : null);
  };

  const player = audioSrc && (
    <div className="cp-player" tabIndex={-1}>
      <audio ref={audio} src={audioSrc} preload="metadata"
        onTimeUpdate={onTimeUpdate}
        onPlay={() => { setPlaying(true); if (audio.current) audio.current.playbackRate = rate; }}
        onPause={() => setPlaying(false)}
        onEmptied={() => { setPlaying(false); setFailed(false); }}
        onError={() => setFailed(true)}
        onLoadedMetadata={() => {
          const a = audio.current!;
          a.playbackRate = rate;
          if (Number.isFinite(a.duration)) setLength(a.duration);
        }} />
      <div className="cp-row">
        <button type="button" className="cp-icon cp-play" onClick={toggle} title="Play or pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
          <Icon d={playing ? PAUSE : PLAY} />
        </button>
        <span className="cp-time">{clock(time)} / {clock(total)}</span>
        <div className="cp-track">
          <div className="cp-rail">
            <i style={{ width: pct(time) }} />
            {jumpable.map(([from, to]) => <s key={from} style={{ left: pct(from), width: pct(to - from) }} />)}
          </div>
          {/* A native slider on top gives click, drag and keyboard seeking. */}
          <input type="range" min={0} max={Math.ceil(total)} step={1} value={Math.floor(time)} aria-label="Position in the call" aria-valuetext={clock(time)}
            onChange={e => moveTo(Number(e.target.value))} />
          {/* Lost marks come last so they sit on top of passed ones at the same moment. */}
          {[...moments].sort((a, b) => Number(a.lost) - Number(b.lost)).map((m, i) => (
            <button key={i} type="button" className={m.lost ? 'cp-mark lost' : 'cp-mark'} style={{ left: pct(m.at) }}
              title={`${m.label} · ${clock(m.at)}`} aria-label={`Play ${m.label} at ${clock(m.at)}`} onClick={() => seek(m.at)} />
          ))}
        </div>
        <button type="button" className="cp-icon cp-rate" title="Playback speed" aria-label={`Playback speed ${rate}x`}
          onClick={() => { const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(next); if (audio.current) audio.current.playbackRate = next; }}>
          {rate}x
        </button>
        <button type="button" className="cp-icon" title="Search this call" aria-label="Search this call" aria-expanded={searching}
          onClick={() => (searching ? closeSearch() : setSearching(true))}>
          <Icon d={SEARCH} />
        </button>
        <div className="cp-menu" ref={menuBox}>
          <button type="button" className="cp-icon" title="More" aria-label="More options" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}>
            <Icon d={MORE} />
          </button>
          {/* Kept mounted while closed: the expand control in it listens for Escape. */}
          <div className="cp-pop" hidden={!menuOpen} onClick={e => { if ((e.target as HTMLElement).closest('a, button')) setMenuOpen(false); }}>
            {jumpable.length > 0 && (
              <label title={`${jumpable.length} silences of 3 seconds or more, ${clock(jumpable.reduce((s, [from, to]) => s + to - from, 0))} in all`}>
                <input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} /> Skip silences
              </label>
            )}
            {onSwitchSpeaker && (
              <label><input type="checkbox" checked={fixing} onChange={e => setFixing(e.target.checked)} /> Fix speaker labels</label>
            )}
            <a href={audioSrc} download={`call-${callId}`}>Download recording</a>
            {menu}
          </div>
        </div>
      </div>
      {searching && (
        <div className="cp-row">
          <input type="search" autoFocus value={query} placeholder="Search this call" aria-label="Search this call"
            onChange={e => { setQuery(e.target.value); setMatch(-1); }}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
              if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); }
            }} />
          {needle && <span className="cp-count">{found.length ? `${match < 0 ? found.length : `${match + 1} of ${found.length}`} found · Enter for next` : 'Not found'}</span>}
        </div>
      )}
      {failed && <span className="cp-count" role="alert">Recording could not be loaded</span>}
    </div>
  );

  return (
    <div className="cp" tabIndex={-1} onKeyDown={onKeyDown}>
      {/* The player sits across both panes. Its keys still reach onKeyDown: React events bubble through portals. */}
      {player && playerSlot && createPortal(player, playerSlot)}

      <div ref={box} className="eval-scroll-t cp-scroll">
        {banner}
        {loading ? (
          <p style={{ color: 'var(--qa-text-3)', fontSize: 13, padding: '0 8px' }}><Skeleton label="Loading transcript" /></p>
        ) : segments.length === 0 ? (
          <p style={{ color: 'var(--qa-text-3)', fontSize: 13, fontStyle: 'italic', padding: '0 8px' }}>No segments recorded</p>
        ) : (
          <div className="cp-script">
            {blocks.map(block => {
              if (block.kind === 'marker') {
                const seg = block.seg;
                if (seg.type === 'dead_air') return <div key={block.idx} className="cp-note">{seg.duration ? `${seg.duration} of silence` : 'Silence'}</div>;
                return (
                  <div key={block.idx} className="cp-note lost">
                    {who(isAgentLine({ speaker: seg.interrupted_speaker ?? 'IR_EXECUTIVE' }))} interrupted by {who(isAgentLine({ speaker: seg.interrupted_by }))}
                  </div>
                );
              }
              const all = [...block.lines, ...block.short];
              const open = unfolded.includes(block.idx) || block.short.some(matches);
              const trigger = block.lines.map(triggerFor).find(Boolean);
              return (
                <div key={block.idx} ref={el => { all.forEach(l => { if (el) rows.current.set(l.idx, el); }); }}
                  className={`cp-turn${all.some(l => l.start === now) ? ' now' : ''}${trigger ? ' sop' : ''}`}>
                  <button type="button" className="cp-at" disabled={!audioSrc} onClick={() => seek(block.start)} title="Play from here">{clock(block.start)}</button>
                  <div style={{ minWidth: 0 }}>
                    <div className={block.agent ? 'cp-who agent' : 'cp-who'}>
                      {who(block.agent)}
                      {fixing && onSwitchSpeaker && (
                        <button type="button" className="cp-switch" onClick={() => onSwitchSpeaker(block.idx)}>⇄ Switch to {who(!block.agent)}</button>
                      )}
                    </div>
                    {trigger && <div className="cp-trigger">SOP trigger: {trigger.category || 'Monitoring Alert'} · {(trigger.severity || 'critical').toUpperCase()}</div>}
                    <p>
                      {block.lines.map(l => (
                        <React.Fragment key={l.idx}>
                          <span className={l.start === now && all.length > 1 ? 'cp-say now' : 'cp-say'} onClick={() => playLine(l)}>{mark(l.text)}</span>{' '}
                        </React.Fragment>
                      ))}
                      {block.short.length > 0 && (
                        <button type="button" className="cp-more" aria-expanded={open}
                          onClick={() => setUnfolded(u => (u.includes(block.idx) ? u.filter(i => i !== block.idx) : [...u, block.idx]))}>
                          +{block.short.length} short {block.short.length === 1 ? 'reply' : 'replies'}
                        </button>
                      )}
                    </p>
                    {open && block.short.map(l => (
                      <div key={l.idx} className="cp-aside" onClick={() => playLine(l)}>{clock(l.start)} · {who(l.agent)}: {mark(l.text)}</div>
                    ))}
                  </div>
                </div>
              );
            })}
            {endReason && (() => {
              const r = END_REASONS[endReason] ?? { label: endReason, cls: 'text-slate-600 bg-white border-slate-300' };
              return (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
                  <span className={`text-[11px] font-bold border px-3 py-1 rounded-full ${r.cls}`} title={`call_end_reason: ${endReason}`}>
                    Call ended · {r.label}
                  </span>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
