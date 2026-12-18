'use client';

import { useEffect, useState, ReactNode } from 'react';

/**
 * Lazy-mounts a tab panel on first visit and keeps it mounted in memory
 * (hidden via display: none) so switching back to visited tabs is instant.
 */
export default function KeepAliveTab({ active, children }: { active: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(active);
  useEffect(() => {
    if (active) setMounted(true);
  }, [active]);

  if (!mounted) return null;
  return <div style={{ display: active ? undefined : 'none' }}>{children}</div>;
}
