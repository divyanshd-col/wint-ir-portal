'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { roleLabel } from '@/components/roster/ui';
import { Avatar, Button, EmptyState, ErrorState, Field, Ico, Legend, LoadingState, LopTag, PageHeader, StatusBadge, cx, fd } from '../ui';
import { api } from './api';
import { addDaysIso, sdtIso } from './format';

type St = 'off' | 'hol' | 'leave' | 'taken' | 'pend' | 'lop' | 'work' | 'none';
interface Half { agents: number; agentLimit: number | null; tls: number; tlLimit: number | null }
interface Data {
  from: string; to: string; today: string; scope: 'team' | 'all';
  days: { day: string; holiday: string | null; first: Half; second: Half }[];
  people: { userId: number; name: string; role: string; tlUserId: number | null; tlName: string | null; pattern: number | null; skills: string[]; cells?: Record<string, [St, St]> }[];
  offs: Record<string, { userId: number; name: string; role: string; tlName: string | null; half: 'full' | 'first' | 'second'; status: string; lop: boolean }[]>;
  weekoffs: Record<string, number[]>; hidden: Record<string, number>; teams: { userId: number; name: string }[]; skills: string[];
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const wd = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const monthShift = (m: string, n: number) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthEnd = (m: string) => addDaysIso(`${monthShift(m, 1)}-01`, -1);
const mondayOf = (iso: string) => addDaysIso(iso, -((wd(iso) + 6) % 7));
const red = { color: 'var(--red-300)', boxShadow: 'inset 0 0 0 1px var(--red-600)' };
const isFull = (h: Half) => (h.agentLimit !== null && h.agents >= h.agentLimit) || (h.tlLimit !== null && h.tls >= h.tlLimit && h.tlLimit > 0);

function HalfCount({ h, which }: { h: Half; which: 'first' | 'second' }) {
  const full = isFull(h);
  return <div className={cx('h', full ? 'k-full' : h.agents > 0 ? 'k-leave' : 'k-work')} title={`${which === 'first' ? 'First' : 'Second'} half: ${h.agents}${h.agentLimit !== null ? ` of ${h.agentLimit}` : ''} agents, ${h.tls}${h.tlLimit !== null ? ` of ${h.tlLimit}` : ''} TLs off`}><em>{which === 'first' ? '1st' : '2nd'}</em><b>{h.agents}{h.agentLimit !== null ? `/${h.agentLimit}` : ''}{h.tls > 0 ? <span style={{ fontWeight: 500, opacity: 0.85 }}>{' · TL ' + h.tls}</span> : ''}</b></div>;
}

function DayPanel({ d, day, ids, empty, today }: { d: Data; day: string | null; ids: Set<number>; empty: boolean; today: string }) {
  if (!day) return <div className="card"><div className="b14 mut">Click a day to see who’s off.</div></div>;
  const info = d.days.find(x => x.day === day); if (!info) return <div className="card"><div className="b14 mut">That day isn’t on screen.</div></div>;
  const offs = (d.offs[day] ?? []).filter(o => ids.has(o.userId));
  const wo = (d.weekoffs[day] ?? []).filter(id => ids.has(id)).length; const hidden = d.scope === 'team' ? d.hidden[day] ?? 0 : 0;
  void today;
  return (
    <div className="card col" style={{ gap: 14 }}>
      <div><div className="ov">Day detail</div><div className="h2s">{fd(day)}</div>{info.holiday && <div className="sm12" style={{ color: 'var(--purple-300)' }}>Public holiday · {info.holiday}. Uses the {WD[wd(day)]} limit.</div>}</div>
      <div className="grid2" style={{ gap: 10 }}>{(['first', 'second'] as const).map(h => { const x = info[h]; const a = x.agentLimit !== null && x.agents >= x.agentLimit; return (
        <div key={h} className="offc"><div className="sm12 mut">{h === 'first' ? 'First half' : 'Second half'}</div>
          <div className="row" style={{ gap: 6 }}><b className="qd" style={{ fontSize: 20, color: a ? 'var(--red-300)' : '#fff' }}>{x.agents}{x.agentLimit !== null ? ` of ${x.agentLimit}` : ''}</b><span className="sm12">agents</span>{a && <span className="tag" style={red}>Full</span>}</div>
          <div className="sm12 mut">{x.tls}{x.tlLimit !== null ? ` of ${x.tlLimit}` : ''} TLs off</div></div>); })}</div>
      <div className="col" style={{ gap: 0 }}>
        {empty || !offs.length ? <div className="b14 mut" style={{ padding: '8px 0' }}>{empty ? 'No one matches these filters.' : hidden > 0 ? 'No one from your team is off on this day.' : 'No one is off on this day.'}</div> : offs.map(o => (
          <div key={o.userId} className="offrow"><Avatar sm name={o.name} /><div style={{ flex: 1, minWidth: 0 }}><div className="b14" style={{ fontWeight: 600 }}>{o.name}</div><div className="sm12 mut">{o.half === 'full' ? 'Full day' : o.half === 'first' ? 'First half' : 'Second half'} · {roleLabel(o.role)}{o.tlName ? ` · ${o.tlName.split(' ')[0]}’s team` : ''}</div></div>{o.lop ? <LopTag /> : null}<StatusBadge status={o.status} /></div>))}
      </div>
      {hidden > 0 && <div className="sm12 mut">{offs.length && !empty ? 'Also off: ' : 'Off from other teams: '}{hidden === 1 ? '1 person' : `${hidden} people`}{offs.length && !empty ? ' from other teams' : ''}. Counts are for the whole CX team.</div>}
      <div className="sm12 mut">On week-off this day: {wo} of {ids.size} people in this view.</div>
    </div>
  );
}

const TXT: Record<St, string> = { off: 'Off', hol: 'Hol', leave: 'Leave', taken: 'Leave', pend: 'Wait', lop: 'LOP', work: '', none: '' };
const LBL: Record<St, string> = { off: 'Week-off', hol: 'Holiday', leave: 'Approved leave', taken: 'Taken', pend: 'Waiting for approval', lop: 'LOP', work: 'Working', none: 'No roster type set' };

/** Team calendar (prototype page-calendar.jsx): month and week, each day split into first and second half, against the daily limits. */
export default function TeamCalendarScreen() {
  const [view, setView] = useState<'month' | 'week'>('month');
  const [month, setMonth] = useState<string | null>(null); const [wk, setWk] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [f, setF] = useState({ team: '', role: '', skill: '' });
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  useEffect(() => { queueMicrotask(() => { void api<{ today: string }>('/api/leave/me').then(m => { const t = m.ok ? m.data.today : new Date().toISOString().slice(0, 10); setMonth(t.slice(0, 7)); setWk(mondayOf(t)); }); }); }, []);
  const range = useMemo(() => (view === 'month' && month ? { from: `${month}-01`, to: monthEnd(month), cells: false } : view === 'week' && wk ? { from: wk, to: addDaysIso(wk, 6), cells: true } : null), [view, month, wk]);
  const load = useCallback(async () => { if (!range) return; const r = await api<Data>(`/api/leave/team-calendar?from=${range.from}&to=${range.to}${range.cells ? '&cells=1' : ''}`); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, [range]);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const people = useMemo(() => (d?.people ?? []).filter(p => (!f.team || String(p.tlUserId) === f.team || String(p.userId) === f.team) && (!f.role || p.role === f.role) && (!f.skill || p.skills.includes(f.skill))), [d, f]);
  const ids = useMemo(() => new Set(people.map(p => p.userId)), [people]);
  const head = <PageHeader title="Team calendar" sub={d?.scope === 'team' ? 'Your team’s leave. Day counts include the whole CX team.' : 'Everyone’s leave, split into first and second half.'} />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load the team calendar" body={error} onRetry={load} /></div></div>;
  if (!d || !range) return <div className="page">{head}<div className="card flush"><LoadingState rows={8} /></div></div>;
  const today = d.today; const empty = people.length === 0;
  const nav = (dir: number) => { if (view === 'month' && month) setMonth(monthShift(month, dir)); else if (wk) setWk(addDaysIso(wk, 7 * dir)); setSel(null); };
  const label = view === 'month' && month ? `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : wk ? `${sdtIso(wk)} – ${fd(addDaysIso(wk, 6))}` : '';
  const dayOf = (day: string) => d.days.find(x => x.day === day);
  const lead = view === 'month' && month ? wd(`${month}-01`) : 0;
  const filtered = !!(f.team || f.role || f.skill);
  return (
    <div className="page">
      {head}
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="iconbtn" aria-label="Previous" onClick={() => nav(-1)}><span style={{ transform: 'rotate(180deg)', display: 'grid' }}><Ico n="chev" /></span></button>
          <span className="h2s" style={{ minWidth: 280 }}>{label}</span>
          <button type="button" className="iconbtn" aria-label="Next" onClick={() => nav(1)}><Ico n="chev" /></button>
        </div>
        <div className="seg" role="group" aria-label="Calendar view">{(['month', 'week'] as const).map(k => <button key={k} type="button" aria-pressed={view === k} className={view === k ? 'on' : ''} onClick={() => { setView(k); setSel(null); }}>{k === 'month' ? 'Month' : 'Week'}</button>)}</div>
      </div>
      <div className="row" style={{ gap: 12, marginBottom: 16, alignItems: 'flex-end' }}>
        {d.scope === 'all' && <Field label="TL team"><select className="input" aria-label="TL team" style={{ width: 200 }} value={f.team} onChange={e => setF({ ...f, team: e.target.value })}><option value="">All teams</option>{d.teams.map(t => <option key={t.userId} value={t.userId}>{t.name}’s team</option>)}</select></Field>}
        <Field label="Role"><select className="input" aria-label="Role" style={{ width: 160 }} value={f.role} onChange={e => setF({ ...f, role: e.target.value })}><option value="">All roles</option>{['agent', 'tl', 'quality'].map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></Field>
        <Field label="Skill"><select className="input" aria-label="Skill" style={{ width: 160 }} value={f.skill} onChange={e => setF({ ...f, skill: e.target.value })}><option value="">All skills</option>{d.skills.map(s => <option key={s}>{s}</option>)}</select></Field>
        {filtered && <Button kind="tertiary" size="sm" onClick={() => setF({ team: '', role: '', skill: '' })}>Clear filters</Button>}
        <span className="spacer" /><span className="sm12 mut" style={{ maxWidth: 300, textAlign: 'right' }}>Counts are always for the whole CX team. Filters change the names shown.</span>
      </div>
      {view === 'month' ? (
        <div className="calgrid">
          <div>
            <div className="tcal">
              {WD.map(w => <div key={w} className="calw">{w}</div>)}
              {Array.from({ length: lead }).map((_, i) => <div key={'b' + i} />)}
              {d.days.map(x => (
                <button key={x.day} type="button" className="calbtn" onClick={() => setSel(x.day)} aria-label={fd(x.day)} style={{ width: '100%' }}>
                  <div className={cx('dc', 'tdc', x.day === today && 'today', sel === x.day && 'sel')}>
                    <div className="dn"><span className="d">{Number(x.day.slice(8))}</span>{x.holiday ? <small style={{ color: 'var(--purple-300)' }}>{x.holiday}</small> : <small>{WD[wd(x.day)]}</small>}</div>
                    <HalfCount h={x.first} which="first" /><HalfCount h={x.second} which="second" />
                  </div>
                </button>))}
            </div>
            <div style={{ marginTop: 12 }}><Legend items={[['k-work', 'Under the limit'], ['k-leave', 'Someone off'], ['k-full', 'Full (agents or TLs at the limit)'], ['k-hol', 'Holiday']]} /></div>
            <div className="sm12 mut" style={{ marginTop: 6 }}>Each half shows agents off of the agent limit, then “TL 1” when a TL spot is taken.</div>
          </div>
          <DayPanel d={d} day={sel} ids={ids} empty={empty} today={today} />
        </div>
      ) : (
        <>
          {empty ? <div className="card"><EmptyState title="No one matches these filters" body="Try a different team, role or skill." action="Clear filters" onAction={() => setF({ team: '', role: '', skill: '' })} /></div> : (
            <div className="card flush" style={{ overflowX: 'auto' }}>
              <table className="tbl wk"><thead><tr><th style={{ width: 200 }}>Person</th>{d.days.map(x => (
                <th key={x.day} className={cx(sel === x.day && 'on')} onClick={() => setSel(x.day)} style={{ cursor: 'pointer' }}>
                  <div>{WD[wd(x.day)]} {Number(x.day.slice(8))} {MON3[Number(x.day.slice(5, 7)) - 1]}</div>
                  <div className="sm12" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>{(['first', 'second'] as const).map(h => { const c = x[h]; const hit = c.agentLimit !== null && c.agents >= c.agentLimit; return <span key={h} style={{ color: hit ? 'var(--red-300)' : 'var(--muted)', marginRight: 6 }}>{h === 'first' ? '1st' : '2nd'} {c.agents}{c.agentLimit !== null ? `/${c.agentLimit}` : ''}</span>; })}</div>
                  {x.holiday && <div className="sm12" style={{ color: 'var(--purple-300)', textTransform: 'none', letterSpacing: 0 }}>{x.holiday}</div>}
                </th>))}</tr></thead>
                <tbody>{people.map(p => (
                  <tr key={p.userId}><td><div className="b14" style={{ fontWeight: 600 }}>{p.name}</div><div className="sm12 mut">{roleLabel(p.role)}{p.pattern ? ` · Type ${p.pattern}` : ''}</div></td>
                    {d.days.map(x => <td key={x.day} className="wkc">{([0, 1] as const).map(i => { const c = p.cells?.[x.day]?.[i] ?? 'work'; return <div key={i} className={'k-' + (c === 'none' ? 'work' : c)} title={`${i === 0 ? 'First half' : 'Second half'}: ${LBL[c]}`}>{TXT[c]}</div>; })}</td>)}</tr>))}</tbody></table>
            </div>)}
          <div style={{ marginTop: 12 }}><Legend items={[['k-off', 'Week-off'], ['k-hol', 'Holiday'], ['k-leave', 'Approved'], ['k-taken', 'Taken'], ['k-pend', 'Waiting'], ['k-lop', 'LOP']]} /></div>
          {sel && dayOf(sel) && <div style={{ marginTop: 16, maxWidth: 520 }}><DayPanel d={d} day={sel} ids={ids} empty={empty} today={today} /></div>}
        </>)}
    </div>
  );
}
