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
