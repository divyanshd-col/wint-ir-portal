import test from 'node:test';
import assert from 'node:assert/strict';
import { disputeOutcome, isDisputeRejected } from '../components/quality/DisputeStatus';

const changed = { __answerChanges: [{ param: 'Accuracy' }] };

test('disputeOutcome - open disputes have none; closed ones say how they ended', () => {
  for (const status of ['pending', 'ir_pending_tl', 'tl_forwarded']) assert.equal(disputeOutcome({ status, reviewNote: 'rejected' }), null);
  assert.equal(disputeOutcome({ status: 'reviewed' }), 'reviewed');
  assert.equal(disputeOutcome({ status: 'tl_resolved', reviewNote: 'Score updated to 90' }), 'score_updated');
  assert.equal(disputeOutcome({ status: 'reviewed', reviewNote: 'Rejected: scoring is right' }), 'rejected');
  assert.equal(disputeOutcome({ status: 'rejected', parameters: changed }), 'rejected');
  assert.equal(disputeOutcome({ status: 'cancelled', reviewNote: 'rejected' }), 'cancelled');
});

test('a changed answer beats the word "reject" in the note', () => {
  assert.equal(isDisputeRejected('reviewed', 'partly rejected', changed), false);
  assert.equal(disputeOutcome({ status: 'reviewed', reviewNote: 'partly rejected', parameters: changed }), 'score_updated');
});
