// Secrets that show up in Robylon internal notes (API keys, JWTs).

export const SECRET_RE = /\b((?:[a-z]{2,4}_(?:live|test)_[A-Za-z0-9]{8,})|(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+))\b/g;
export const maskLabel = (m: string) => (m.startsWith('eyJ') ? 'eyJ' : m.replace(/(_(?:live|test)_).*/, '$1')) + '••••••••';

/** For output: masks every secret. */
export const maskText = (t: string) => t.replace(SECRET_RE, m => maskLabel(m));

/** JSON.stringify replacer for output, so nested values and SQL aliases are covered too. */
export const maskReplacer = (_key: string, value: unknown) => (typeof value === 'string' ? maskText(value) : value);

// For saving: cannot be undone, so only Wint ck_ tokens go. JWTs stay, as they may sign attachment links.
export const redactTokensReplacer = (_key: string, value: unknown) =>
  typeof value === 'string' ? value.replace(/ck_(live|test)_[A-Za-z0-9]{8,}/g, 'ck_$1_REDACTED') : value;
