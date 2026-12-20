import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-guard';
import { query } from '@/lib/cx/db';
import { getCxBenchmarks, getAgentWeeks } from '@/lib/cx/benchmark';
import { getCompositeRankings } from '@/lib/cx/composite';
import { prevWeek } from '@/lib/cx/week';

export async function GET(req: NextRequest) {
  const { session, response } = await requireRole('admin');
  if (response) return response;

  const { searchParams } = new URL(req.url);
  const weekStart = searchParams.get('week_start');

  // If no week_start, return simple agent list with tl/qa assignment columns
  if (!weekStart) {
    const agents = await query(`SELECT id, name, tl_name, qa_name, status FROM agents ORDER BY name`);
    return NextResponse.json(agents);
  }

  const teamId    = searchParams.get('team_id');
  const tlId      = searchParams.get('tl_id');
  const qaId      = searchParams.get('qa_id');

  let agentQuery = `
    SELECT a.agent_id, u.name,
           t.team_name, tlu.name AS tl_name, qau.name AS qa_name
    FROM cx_agents a
    JOIN cx_users u   ON u.user_id = a.user_id
    JOIN cx_teams t   ON t.team_id = a.team_id
    JOIN cx_users tlu ON tlu.user_id = t.tl_id
    JOIN cx_users qau ON qau.user_id = a.qa_id
    WHERE a.status = 'active'
  `;
  const params: unknown[] = [];
  if (teamId) { params.push(teamId); agentQuery += ` AND a.team_id = $${params.length}`; }
  if (tlId)   { params.push(tlId);   agentQuery += ` AND t.tl_id = $${params.length}`; }
  if (qaId)   { params.push(qaId);   agentQuery += ` AND a.qa_id = $${params.length}`; }

  const agents = await query<{ agent_id: string; name: string; team_name: string; tl_name: string; qa_name: string }>(agentQuery, params);
  if (!agents.length) return NextResponse.json([]);

  const prevW = prevWeek(weekStart);
  const [benchmarks, allComposites, stats] = await Promise.all([
    getCxBenchmarks([weekStart]),
    getCompositeRankings(weekStart),
    getAgentWeeks(agents.map(a => a.agent_id), [weekStart, prevW]),
  ]);
  const cx = benchmarks[weekStart];
  const compositeMap = Object.fromEntries(allComposites.map(r => [r.agentId, r]));

  const rows = agents.map(agent => {
    const aid = agent.agent_id;
    const { qa, csat, volume: vol } = stats(aid, weekStart);
    const { qa: qaP, csat: csatP, volume: volP } = stats(aid, prevW);

    const comp = compositeMap[aid];
    return {
      agent_id:        aid,
      name:            agent.name,
      team_name:       agent.team_name,
      tl_name:         agent.tl_name,
      qa_name:         agent.qa_name,
      qa_score:        qa,
      csat_avg:        csat,
      volume:          vol,
      composite_score: comp?.composite ?? null,
      rank:            comp?.rank ?? null,
      wow_delta: {
        qa:     qa   != null && qaP   != null ? parseFloat((qa   - qaP).toFixed(2))   : null,
        csat:   csat != null && csatP != null ? parseFloat((csat - csatP).toFixed(2)) : null,
        volume: parseFloat((vol - volP).toFixed(0)),
      },
      delta_vs_cx: {
        qa:     qa   != null && cx.qa     != null ? parseFloat((qa   - cx.qa).toFixed(2))   : null,
        csat:   csat != null && cx.csat   != null ? parseFloat((csat - cx.csat).toFixed(2)) : null,
        volume: vol  != null && cx.volume != null ? parseFloat((vol  - cx.volume).toFixed(2)) : null,
      },
    };
  });

  return NextResponse.json(rows);
}

export async function PATCH(req: NextRequest) {
  const { session, response } = await requireRole('admin');
  if (response) return response;

  const { agent_id, agent_name, new_name, tl_name, qa_name } = await req.json();
  const targetName = (new_name || agent_name || '').trim();
  if (!targetName && !agent_id) {
    return NextResponse.json({ error: 'agent_name or agent_id required' }, { status: 400 });
  }

  const { upsertAgent, mergeAgentDuplicates } = await import('@/lib/robylon/db');

  let primaryId: number | null = agent_id ?? null;
  if (!primaryId && agent_name) {
    primaryId = await upsertAgent(agent_name);
  }

  if (primaryId) {
    if (new_name) {
      await query(`UPDATE agents SET name = $1 WHERE id = $2`, [new_name.trim(), primaryId]);
    }
    if (tl_name !== undefined) {
      await query(`UPDATE agents SET tl_name = $1 WHERE id = $2`, [tl_name || null, primaryId]);
    }
    if (qa_name !== undefined) {
      await query(`UPDATE agents SET qa_name = $1 WHERE id = $2`, [qa_name || null, primaryId]);
    }
    await mergeAgentDuplicates(primaryId, targetName || agent_name);
  }

  return NextResponse.json({ ok: true });
}
