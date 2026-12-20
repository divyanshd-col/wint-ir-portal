/** Loading bars exactly one text line tall, so the row or card holding them keeps its size. */
export default function Skeleton({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" aria-label={label} className="flex h-[1lh] w-full items-center justify-center gap-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map(i => (
        <span key={i} className="h-2.5 w-1/5 max-w-36 animate-pulse rounded motion-reduce:animate-none" style={{ background: 'var(--qa-fill-med)' }} />
      ))}
    </span>
  );
}
