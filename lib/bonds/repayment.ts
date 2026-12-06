/** Each platform words payment frequency differently ("Semi Annually", "Half Yearly", "Multiple Payouts"…): one vocabulary. */
const MAP: [RegExp, string][] = [
  [/^month/i, 'Monthly'],
  [/^quarter/i, 'Quarterly'],
  [/^(half|semi)[\s-]*(year|annual)/i, 'Half-yearly'],
  [/^(annual|yearly)/i, 'Annually'],
  [/^(at|on)\s*maturity|^cumulative|^bullet/i, 'At maturity'],
  [/^near\s*maturity/i, 'Near maturity'],
  [/^(staggered|multiple)/i, 'Staggered'],
];

export function normFrequency(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  for (const [re, out] of MAP) if (re.test(s)) return out;
  return s; // keep an unusual value (e.g. Wint's "Last 2M") as the platform wrote it
}
