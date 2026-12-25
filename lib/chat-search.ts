/** What a chat search looks for: part of an email address, a phone number, or (null) only a chat ID. Chat IDs are 6 digits, so fewer than 7 digits
 *  is never a phone number: every ID typed would otherwise bring up strangers' chats. */
export function chatContactTerm(raw: string): { kind: 'email' | 'phone'; value: string; whole: boolean } | null {
  const q = raw.trim().toLowerCase();
  if (q.includes('@')) return { kind: 'email', value: q, whole: /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(q) };
  if (!/^[\d\s()+-]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, '').replace(/^0+/, '');
  return digits.length < 7 ? null : { kind: 'phone', value: digits.slice(-10), whole: digits.length >= 10 }; // the last 10: stored numbers carry 91 or not
}

/** The email the investor's chat came with. */
const EMAIL_SQL = `LOWER(c.raw_payload->'requester_info'->>'email')`;

/** SQL for "this chat (alias c) belongs to that phone number or email", or null when the search is only an ID. `wholeOnly` is for IR agents, who are
 *  not shown an investor's phone on a chat: they can look up a number or address they already have, not work one out piece by piece. */
export function chatContactSql(raw: string, addParam: (v: string) => string, { wholeOnly = false } = {}): string | null {
  const t = chatContactTerm(raw);
  if (!t || (wholeOnly && !t.whole)) return null;
  if (t.kind === 'phone') return `c.contact_id IN (SELECT id FROM contacts WHERE phone LIKE ${addParam(`%${t.value}${t.whole ? '' : '%'}`)})`;
  if (wholeOnly) return `${EMAIL_SQL} = ${addParam(t.value)}`;
  return `${EMAIL_SQL} LIKE ${addParam(`${t.value.replace(/[\\%_]/g, '\\$&')}%`)}`;
}

/** What a chat list's search box matches: the chat ID, or the investor's phone. One agent's own chats (`wholeOnly`) are few enough to look through by
 *  email too; across all chats that takes over 20 seconds without an index on the address, so there an email is only tried as an ID (and finds nothing). */
export function chatSearchSql(raw: string, byId: () => string, addParam: (v: string) => string, opts?: { wholeOnly?: boolean }): string {
  const email = chatContactTerm(raw)?.kind === 'email';
  if (email && !opts?.wholeOnly) return byId();
  const contact = chatContactSql(raw, addParam, opts);
  if (!contact) return byId();
  return email ? contact : `(${byId()} OR ${contact})`;
}
