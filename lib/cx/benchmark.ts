import { query } from './db';

export interface CxBenchmark {
  qa: number | null;
  csat: number | null;
  volume: number | null;
}

/**
 * CX benchmark per week (keyed by YYYY-MM-DD):
 * Mean across active agents who had ≥1 ticket that week.
 * Three separate averages — not a composite.
 * One query for any number of weeks; a week with no tickets gets all nulls.
 */
export async function getCxBenchmarks(weeks: string[]): Promise<Record<string, CxBenchmark>> {
  const sql = `
    WITH active_with_tickets AS (
      SELECT DISTINCT t.week_start, t.agent_id
      FROM cx_tickets t
      JOIN cx_agents a ON a.agent_id = t.agent_id
      WHERE t.week_start = ANY($1::date[]) AND a.status = 'active'
    ),
    qa_scores AS (
      SELECT DISTINCT ON (qa.agent_id, qa.week_start)
        qa.week_start, qa.agent_id, qa.score
      FROM cx_qa_audits qa
      JOIN active_with_tickets awt ON awt.agent_id = qa.agent_id AND awt.week_start = qa.week_start
      ORDER BY qa.agent_id, qa.week_start, qa.audited_at DESC
    ),
    csat_scores AS (
      SELECT c.week_start, c.agent_id, AVG(c.rating) AS csat_avg
      FROM cx_csat_responses c
      JOIN active_with_tickets awt ON awt.agent_id = c.agent_id AND awt.week_start = c.week_start
      GROUP BY c.week_start, c.agent_id
    ),
    volume_scores AS (
      SELECT t.week_start, t.agent_id, COUNT(t.ticket_id)::FLOAT AS vol
      FROM cx_tickets t
      JOIN active_with_tickets awt ON awt.agent_id = t.agent_id AND awt.week_start = t.week_start
      GROUP BY t.week_start, t.agent_id
    )
    SELECT
      awt.week_start::text AS week_start,
      AVG(qs.score)        AS qa_avg,
      AVG(cs.csat_avg)     AS csat_avg,
      AVG(vs.vol)          AS vol_avg
    FROM active_with_tickets awt
    LEFT JOIN qa_scores     qs ON qs.agent_id = awt.agent_id AND qs.week_start = awt.week_start
    LEFT JOIN csat_scores   cs ON cs.agent_id = awt.agent_id AND cs.week_start = awt.week_start
    LEFT JOIN volume_scores vs ON vs.agent_id = awt.agent_id AND vs.week_start = awt.week_start
    GROUP BY awt.week_start
  `;
  const rows = await query<{ week_start: string; qa_avg: string; csat_avg: string; vol_avg: string }>(sql, [weeks]);
  const byWeek = new Map(rows.map(r => [r.week_start, r]));
  return Object.fromEntries(weeks.map(w => {
    const r = byWeek.get(w);
    return [w, {
      qa:     r?.qa_avg   != null ? parseFloat(r.qa_avg)   : null,
      csat:   r?.csat_avg != null ? parseFloat(r.csat_avg) : null,
      volume: r?.vol_avg  != null ? parseFloat(r.vol_avg)  : null,
    }];
  }));
}

export interface AgentWeek {
  qa: number | null;
  csat: number | null;
  volume: number;
}

/** Latest QA score, mean CSAT and ticket count for every agent × week, in three queries. */
export async function getAgentWeeks(agentIds: string[], weeks: string[]) {
  type Row = { agent_id: string; week_start: string; v: string };
  const params = [agentIds, weeks];
  const where = 'WHERE agent_id = ANY($1) AND week_start = ANY($2::date[])';
  const [qa, csat, vol] = await Promise.all([
    query<Row>(`SELECT DISTINCT ON (agent_id, week_start) agent_id, week_start::text AS week_start, score AS v
      FROM cx_qa_audits ${where} ORDER BY agent_id, week_start, audited_at DESC`, params),
    query<Row>(`SELECT agent_id, week_start::text AS week_start, AVG(rating) AS v FROM cx_csat_responses ${where} GROUP BY 1, 2`, params),
    query<Row>(`SELECT agent_id, week_start::text AS week_start, COUNT(ticket_id) AS v FROM cx_tickets ${where} GROUP BY 1, 2`, params),
  ]);
  const index = (rows: Row[]) => new Map(rows.map(r => [`${r.agent_id}|${r.week_start}`, parseFloat(r.v)]));
  const q = index(qa), c = index(csat), v = index(vol);
  return (agentId: string, week: string): AgentWeek => {
    const k = `${agentId}|${week}`;
    return { qa: q.get(k) ?? null, csat: c.get(k) ?? null, volume: v.get(k) ?? 0 };
  };
}
