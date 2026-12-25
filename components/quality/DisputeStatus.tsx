import { EMAIL_OUTCOMES } from '@/lib/email/ui';

/** How a chat or call dispute stands. The outcome names are the same as for e-mail. */
export const DISPUTE_OUTCOMES = EMAIL_OUTCOMES;

interface DisputeLike {
  status?: string | null;
  reviewNote?: string | null;
  parameters?: any;
}

const scoreWasChanged = ({ reviewNote, parameters }: DisputeLike) => {
  const note = (reviewNote || '').toLowerCase();
  return (Array.isArray(parameters?.__answerChanges) && parameters.__answerChanges.length > 0) || note.includes('score updated') || note.includes('score changed');
};

export function isDisputeRejected(status?: string | null, reviewNote?: string | null, parameters?: any): boolean {
  if ((status || '').toLowerCase() === 'rejected') return true;
  const hasAnswerChanges = Array.isArray(parameters?.__answerChanges) && parameters.__answerChanges.length > 0;
  if (hasAnswerChanges) return false;
  const note = (reviewNote || '').toLowerCase();
  return note.includes('reject') || note.includes('declined');
}

/** How a dispute ended, or null while it is open. The Outcome column and its filter both use this. */
export function disputeOutcome(d: DisputeLike): keyof typeof DISPUTE_OUTCOMES | null {
  if (d.status === 'cancelled') return 'cancelled';
  if (d.status !== 'rejected' && d.status !== 'reviewed' && d.status !== 'tl_resolved') return null;
  if (isDisputeRejected(d.status, d.reviewNote, d.parameters)) return 'rejected';
  return scoreWasChanged(d) ? 'score_updated' : 'reviewed';
}

export function DisputeStatusPill({ status, raisedByRole, reviewNote, parameters }: {
  status: string;
  raisedByRole?: string;
  reviewNote?: string | null;
  parameters?: any;
}) {
  const outcome = disputeOutcome({ status, reviewNote, parameters });
  const label = outcome ? DISPUTE_OUTCOMES[outcome]
    : status === 'pending' || status === 'ir_pending_tl' ? 'Disputed'
    : status === 'tl_forwarded' ? ((raisedByRole || '').toLowerCase() === 'tl' ? 'Dispute raised by TL' : 'Forwarded to QA')
    : status;
  return <span style={{ fontSize: 13, color: 'var(--qa-text-2)' }}>{label}</span>;
}
