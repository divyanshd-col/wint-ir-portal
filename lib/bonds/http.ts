/**
 * Outbound requests for the bond scraper. Every request looks like one ordinary anonymous visitor: a common desktop
 * browser User-Agent, no cookies, no Referer, no custom headers, no login. Calls run on the server only.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 20_000;

/** The site refused us (403/429). We stop for that platform instead of retrying or working around it. */
export class BlockedError extends Error {
  constructor(public readonly url: string, public readonly httpStatus: number) {
    super(`Blocked by ${new URL(url).host} (HTTP ${httpStatus})`);
    this.name = 'BlockedError';
  }
}

export class HttpError extends Error {
  constructor(public readonly url: string, public readonly httpStatus: number) {
    super(`HTTP ${httpStatus} from ${new URL(url).host}${new URL(url).pathname}`);
    this.name = 'HttpError';
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Map a status code to what the scraper should do with it. Pure, so it is unit-tested. */
export function classifyStatus(status: number): 'ok' | 'blocked' | 'retry' | 'fail' {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 403 || status === 429) return 'blocked';
  if (status >= 500) return 'retry';
  return 'fail';
}

export interface RequestCounter { n: number }

async function request(url: string, init: RequestInit, counter?: RequestCounter): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(2_000);
    if (counter) counter.n++;
    try {
      const res = await fetch(url, {
        ...init,
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'User-Agent': USER_AGENT,
          'Accept-Language': 'en-IN,en;q=0.9',
          ...(init.headers as Record<string, string> | undefined),
        },
      });
      const kind = classifyStatus(res.status);
      if (kind === 'ok') return res;
      if (kind === 'blocked') throw new BlockedError(url, res.status);
      lastErr = new HttpError(url, res.status);
      if (kind === 'fail') throw lastErr;
    } catch (err) {
      if (err instanceof BlockedError || (err instanceof HttpError && classifyStatus(err.httpStatus) === 'fail')) throw err;
      lastErr = err; // network error or 5xx: one retry
    }
  }
  throw lastErr;
}

export async function fetchText(url: string, counter?: RequestCounter): Promise<string> {
  const res = await request(url, { method: 'GET', headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } }, counter);
  return res.text();
}

export async function fetchJson<T>(url: string, counter?: RequestCounter): Promise<T> {
  const res = await request(url, { method: 'GET', headers: { Accept: 'application/json' } }, counter);
  return (await res.json()) as T;
}

export async function postJson<T>(url: string, body: unknown, counter?: RequestCounter): Promise<T> {
  const res = await request(
    url,
    { method: 'POST', body: JSON.stringify(body), headers: { Accept: 'application/json', 'Content-Type': 'application/json' } },
    counter,
  );
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new Error(`Expected JSON from ${new URL(url).host}, got "${type}"`);
  return (await res.json()) as T;
}
