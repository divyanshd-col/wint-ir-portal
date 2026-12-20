import type { ReactNode } from 'react';

/** Label, number, optional note. Tiles with a richer body use the .stat-card / .stat-label / .stat-value classes directly. */
export default function StatCard({ label, value, sub, onClick, active }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; onClick?: () => void; active?: boolean;
}) {
  return (
    <div
      className={`stat-card${onClick ? ' cursor-pointer hover:!border-accent transition' : ''}${active ? ' !border-accent ring-1 ring-accent' : ''}`}
      {...(onClick ? { onClick, role: 'button', tabIndex: 0, onKeyDown: e => { if (e.key === 'Enter') onClick(); } } : {})}
    >
      <p className="stat-label">{label}</p>
      <p className="stat-value mt-1">{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
  );
}
