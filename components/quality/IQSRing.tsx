'use client';

import React from 'react';
import { iqsTheme } from '@/lib/quality';
import ScoreRing from './ScoreRing';

interface IQSRingProps {
  iqs: number;
  size?: number;
}

export function IQSRing({ iqs, size = 56 }: IQSRingProps) {
  return <ScoreRing score={iqs} size={size} color={iqsTheme(iqs).bar} suffix="%" />;
}

interface IQSPillProps {
  iqs: number;
  size?: 'sm' | 'lg';
}

export function IQSPill({ iqs, size = 'sm' }: IQSPillProps) {
  const t = iqsTheme(iqs);
  if (size === 'lg') return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-bold text-sm"
      style={{ background: t.bg, color: t.text }}>
      {iqs}%
      <span className="text-[11px] font-medium opacity-70">{t.label}</span>
    </span>
  );
  return (
    <span className="inline-block px-2 py-0.5 rounded-full text-xs font-bold tabular-nums"
      style={{ background: t.bg, color: t.text }}>{iqs}%</span>
  );
}
