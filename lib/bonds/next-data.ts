/** Pulls the `__NEXT_DATA__` JSON a Next.js page embeds for its first render. */
export function extractNextData(html: string): { page?: string; props?: { pageProps?: Record<string, unknown> } } {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('Page layout changed: no __NEXT_DATA__ block');
  return JSON.parse(m[1]);
}

export function pageProps(html: string): Record<string, unknown> {
  const props = extractNextData(html).props?.pageProps;
  if (!props || typeof props !== 'object') throw new Error('Page layout changed: no pageProps');
  return props;
}

/**
 * Next.js app-router pages stream their data as `self.__next_f.push([1,"…"])` string chunks ("flight" data).
 * Returns those chunks decoded and joined.
 */
export function extractFlight(html: string): string {
  const out: string[] = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try { out.push(JSON.parse(`"${m[1]}"`)); } catch { /* a malformed chunk is skipped */ }
  }
  return out.join('');
}

/** Every JSON object in `text` that starts with `marker` (e.g. `{"productId":`), parsed. Unparseable ones are skipped. */
export function jsonObjectsAt(text: string, marker: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(marker, from);
    if (start === -1) return found;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { end = i + 1; break; }
    }
    if (end === -1) return found;
    try {
      found.push(JSON.parse(text.slice(start, end)));
      from = end; // objects nested inside this one (e.g. a basket's components) are not separate listings
    } catch {
      from = start + marker.length;
    }
  }
}

/** The JSON array that follows the first `"<key>":[` in `text`, parsed; null when absent or unparseable. */
export function jsonArrayAfter(text: string, key: string): unknown[] | null {
  const at = text.indexOf(`"${key}":[`);
  if (at === -1) return null;
  const start = at + key.length + 3;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) {
      try { const v = JSON.parse(text.slice(start, i + 1)); return Array.isArray(v) ? v : null; } catch { return null; }
    }
  }
  return null;
}

export const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const ISIN_RE = /^IN[A-Z0-9]{10}$/;
export const isin = (v: unknown): string | null => {
  const s = str(v)?.toUpperCase();
  return s && ISIN_RE.test(s) ? s : null;
};
