/** The score ring used everywhere: whole number in the middle, colours from theme tokens so it works in light and dark. */
export default function ScoreRing({ score, size = 64, color = 'var(--qa-gray-700)', suffix = '' }: {
  score: number | string | null | undefined;
  size?: number;
  /** Ring stroke, for screens that band scores by colour. */
  color?: string;
  suffix?: string;
}) {
  const has = score != null && score !== '';
  const val = has ? Math.round(Number(score)) : 0;
  const r = 27;
  const circ = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" style={{ flexShrink: 0 }} role="img" aria-label={has ? `IQS ${val}${suffix}` : 'No score yet'}>
      <circle cx={32} cy={32} r={r} stroke="var(--qa-border)" strokeWidth={5} fill="none" />
      {has && (
        <circle
          cx={32} cy={32} r={r}
          stroke={color} strokeWidth={5} fill="none" strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ - (Math.max(0, Math.min(100, val)) / 100) * circ}
          transform="rotate(-90 32 32)" className="motion-ring" style={{ transition: 'stroke-dashoffset 0.3s', '--ring-from': circ } as React.CSSProperties}
        />
      )}
      <text x={32} y={33} textAnchor="middle" dominantBaseline="central" fontSize={suffix ? 16 : 18} fontWeight={500} fill="var(--card-ink)" style={{ fontFamily: 'var(--font-newsreader), Georgia, serif' }}>
        {has ? `${val}${suffix}` : '—'}
      </text>
    </svg>
  );
}
