'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * State kept in this browser's localStorage. The first render uses `initial` (the server has no storage), then the
 * stored value is loaded and cleaned by `sanitize`, so bad or outdated data falls back to defaults instead of breaking.
 */
export function usePersistentState<T>(key: string, initial: T, sanitize: (raw: unknown) => T): [T, (next: T | ((prev: T) => T)) => void, () => void] {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef(false);
  const initialRef = useRef(initial);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) setValue(sanitize(JSON.parse(raw)));
    } catch { /* unreadable storage: keep defaults */ }
    loaded.current = true;
    // sanitize and key are stable for the page's lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  }, [key, value]);

  const reset = useCallback(() => setValue(initialRef.current), []);
  return [value, setValue, reset];
}
