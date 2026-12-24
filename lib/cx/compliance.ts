/**
 * SQL for "this chat failed compliance", matching what its gates card shows: a stored gate verdict wins;
 * older rows without gates fail on any recorded breach. `alias` is the iqs_scores table.
 */
export const chatComplianceFailedSql = (alias: string) => `(
  CASE WHEN jsonb_typeof(${alias}.parameters->'__gates') = 'object'
    THEN ${alias}.parameters->'__gates'->>'gate_result' = 'FAIL'
      OR ${alias}.parameters->'__gates'->>'chat_gate_result' = 'FAIL'
      OR EXISTS (SELECT 1 FROM jsonb_each(${alias}.parameters->'__gates') g WHERE lower(g.value->>'status') = 'fail')
    ELSE jsonb_typeof(${alias}.parameters->'__breaches') = 'array' AND ${alias}.parameters->'__breaches' <> '[]'::jsonb
  END
)`;

/** SQL for "this call failed compliance": the stored verdict, or any gate shown as failed. `alias` is the call_evaluations table. */
export const callComplianceFailedSql = (alias: string) => `(
  ${alias}.call_gate_result = 'FAIL'
  OR CASE WHEN jsonb_typeof(${alias}.gates) = 'object'
    THEN EXISTS (SELECT 1 FROM jsonb_each(${alias}.gates) g WHERE lower(g.value->>'status') = 'fail')
    ELSE FALSE
  END
)`;
