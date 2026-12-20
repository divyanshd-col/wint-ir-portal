/** Shared by the QA, TL and admin CX dashboards, so the same score looks the same on all three. */

export function CsatBadge({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="text-stone-400">—</span>;
  const color = pct >= 30 ? 'text-red-700 bg-red-50 border border-red-200' : pct >= 15 ? 'text-amber-700 bg-amber-50 border border-amber-200' : 'text-emerald-700 bg-emerald-50 border border-emerald-200';
  return <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full tabular-nums ${color}`}>{pct.toFixed(1)}%</span>;
}

export function IqsBadge({ iqs }: { iqs: number | null }) {
  if (iqs == null) return <span className="text-stone-400 font-medium">NIL</span>;
  const color =
    iqs >= 85 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
    iqs >= 70 ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                'bg-red-50 text-red-700 border border-red-200';
  return <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${color}`}>{iqs.toFixed(1)}%</span>;
}
