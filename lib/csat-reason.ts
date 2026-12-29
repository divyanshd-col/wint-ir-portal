export type CsatReasonSide = 'our_side' | 'outside_control' | 'other';

export interface CsatReasonCategoryDef {
  id: string;
  label: string;
  side: CsatReasonSide;
  description: string;
}

export const CSAT_SIDE_LABELS: Record<CsatReasonSide, string> = {
  our_side: 'Our Side',
  outside_control: "Outside Agent's Control",
  other: 'Fallback',
};

export const CSAT_REASON_CATEGORIES: readonly CsatReasonCategoryDef[] = [
  // Our Side (Agent / Service)
  {
    id: 'agent_mistake',
    label: 'Agent Mistake / Wrong Info',
    side: 'our_side',
    description: 'Incorrect, incomplete, or missed process/resolution steps on our side.',
  },
  {
    id: 'slow_response',
    label: 'Slow Response / Delay on Our Side',
    side: 'our_side',
    description: 'Long wait time, late reply, or missed follow-up from our team.',
  },
  {
    id: 'tone_communication',
    label: 'Tone / Communication Issue',
    side: 'our_side',
    description: 'Unclear, abrupt, overly scripted, or unhelpful tone/communication.',
  },
  // Outside Agent's Control
  {
    id: 'policy_process',
    label: 'Policy / Process',
    side: 'outside_control',
    description: 'Customer unhappy with a company rule, fee, eligibility, or standard timeline the agent could not change.',
  },
  {
    id: 'product_tech_issue',
    label: 'Product / Tech Issue',
    side: 'outside_control',
    description: 'App, website, or system bug/outage where the agent still guided the customer properly.',
  },
  {
    id: 'external_bank_delay',
    label: 'External / Bank Delay',
    side: 'outside_control',
    description: 'Delay or issue on a bank, issuer, payment gateway, KYC, or third-party partner side.',
  },
  {
    id: 'out_of_scope',
    label: 'Out of Scope / Expectation',
    side: 'outside_control',
    description: 'Customer asked for something we do not offer or disagreed with the final answer.',
  },
  {
    id: 'accidental_unrelated',
    label: 'Accidental / Unrelated Rating',
    side: 'outside_control',
    description: 'Likely wrong tap by mistake, or rating about a past/different issue rather than this chat.',
  },
  // Fallback
  {
    id: 'others',
    label: 'Others',
    side: 'other',
    description: 'Use only when none of the above categories fit.',
  },
] as const;

export function getCsatCategoryByLabel(label: string | null | undefined): CsatReasonCategoryDef | null {
  if (!label) return null;
  const norm = label.trim().toLowerCase();
  return (
    CSAT_REASON_CATEGORIES.find(c => c.label.toLowerCase() === norm || c.id === norm) || null
  );
}

export function normalizeCsatCategory(input: string | null | undefined): CsatReasonCategoryDef {
  return getCsatCategoryByLabel(input) || CSAT_REASON_CATEGORIES[CSAT_REASON_CATEGORIES.length - 1];
}

export function isBadOrCbbCsat(label: string | null | undefined, score?: number | null): boolean {
  const l = String(label || '').trim().toLowerCase();
  if (l === 'bad' || l === 'could_be_better' || l === 'cbb') return true;
  if (score === 1 || score === 3) return true;
  return false;
}

export function formatCsatLabel(label: string | null | undefined, score?: number | null): string {
  const l = String(label || '').trim().toLowerCase();
  if (l === 'bad' || score === 1) return 'Bad';
  if (l === 'could_be_better' || l === 'cbb' || score === 3) return 'Could Be Better';
  if (l === 'good' || score === 5) return 'Good';
  return label ? String(label) : '—';
}
