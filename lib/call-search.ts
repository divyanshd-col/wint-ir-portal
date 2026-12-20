/** One search box, two things it can match. Anything that looks like a phone number is compared as digits, without the trunk zero. */
export function callSearchTerms(raw: string): { id: string; phone: string } {
  const id = raw.trim();
  const phone = /^[\d\s()+-]+$/.test(id) ? id.replace(/\D/g, '').replace(/^0+/, '') : id;
  return { id, phone: phone || id }; // never empty for a non-empty search: an empty pattern would match every row
}

/** The same rule for rows already in the browser. */
export function matchesCallSearch(raw: string, callId: unknown, phone: unknown): boolean {
  if (!raw.trim()) return true;
  const t = callSearchTerms(raw);
  const num = String(phone ?? '');
  return String(callId ?? '').toLowerCase().includes(t.id.toLowerCase()) || num.includes(t.phone) || num.replace(/\D/g, '').includes(t.phone);
}
