'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { roleLabel, type CellKind, type Person as RosterPerson, type Pattern } from '@/components/roster/ui';
import { MarkExtraDialog } from '../roster/RosterDialogs';
import { Avatar, BalanceCard, Button, CopyId, DataTable, EmptyState, ErrorState, Field, LoadingState, LopTag, PageHeader, QDays, StatusBadge, cx, fd, type Col } from '../ui';
import { api } from './api';
import { fr, halfLabel, sdt } from './format';

type Half = 'full' | 'first' | 'second';
interface Row { userId: number; name: string; role: string; tlUserId: number | null; tlName: string | null; pattern: number | null; skills: string[]; balance: number; held: number; available: number; nextLeave: { start: string; end: string; startHalf: Half; endHalf: Half } | null }
interface List { people: Row[]; teams: { userId: number; name: string }[]; scope: 'team' | 'all'; skills: string[] }
interface Detail {
  today: string; person: { userId: number; name: string; role: string; email: string; tlUserId: number | null; tlName: string | null; addedOn: string; pattern: number | null; patternLabel: string | null; offWeekdays: number[]; skills: string[] };
  balance: number; held: number; available: number; requests: { leave_id: string; status: string; start_date: string; end_date: string; start_half: Half; end_half: Half; days: number; lop: boolean }[];
  roster: { days: string[]; cells: CellKind[] }; patterns: Pattern[];
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const wd = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay();
const NextLeave = ({ l }: { l: Row['nextLeave'] }) => !l ? <span className="mut">–</span> : <span className="sm12" style={{ whiteSpace: 'nowrap' }}>{l.start === l.end ? fd(l.start) : `${sdt(l.start)} – ${fd(l.end)}`}{l.startHalf !== 'full' && l.start === l.end ? <span className="mut"> · {l.startHalf === 'first' ? 'First half' : 'Second half'}</span> : null}</span>;
const NONE = { q: '', tl: '', role: '', skill: '' };

function TeamList({ onOpen }: { onOpen: (id: number) => void }) {
  const [d, setD] = useState<List | null>(null); const [error, setError] = useState<string | null>(null); const [f, setF] = useState(NONE);
  const load = useCallback(async () => { const r = await api<List>('/api/leave/team'); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const rows = useMemo(() => (d?.people ?? []).filter(p => (!f.q.trim() || f.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => p.name.toLowerCase().includes(w))) && (!f.tl || String(p.tlUserId) === f.tl) && (!f.role || p.role === f.role) && (!f.skill || p.skills.includes(f.skill))), [d, f]);
  if (error) return <div className="card"><ErrorState title="Couldn’t load the team" body={error} onRetry={load} /></div>;
  if (!d) return <div className="card flush"><LoadingState rows={8} /></div>;
  if (!d.people.length) return <div className="card"><EmptyState title="No one in your team yet" body="People show here once HR, the Sr TL or the Manager adds them with you as their TL." /></div>;
  const cols: Col<Row & Record<string, unknown>>[] = [
    { key: 'name', label: 'Person', sortable: true, sort: p => p.name, render: p => <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><Avatar sm name={p.name} /><div><div style={{ fontWeight: 600 }}>{p.name}</div><div className="sm12 mut">{roleLabel(p.role)}</div></div></div> },
    { key: 'tl', label: 'TL', w: 130, render: p => <span className="sm12">{p.tlName ?? '–'}</span> },
    { key: 'available', label: 'Available', r: true, w: 96, sortable: true, sort: p => p.available, render: p => <QDays v={p.available} /> },
    { key: 'held', label: 'Pending', r: true, w: 84, render: p => p.held ? <QDays v={p.held} /> : <span className="mut">–</span> },
    { key: 'pattern', label: 'Roster type', w: 110, render: p => p.pattern ? <span className="sm12">Type {p.pattern}</span> : <span className="sm12 mut">Not set</span> },
    { key: 'skills', label: 'Skills', w: 170, render: p => <span className="row" style={{ gap: 4 }}>{p.skills.length ? p.skills.map(s => <span key={s} className="chip">{s}</span>) : <span className="mut">–</span>}</span> },
    { key: 'next', label: 'Next leave', w: 170, render: p => <NextLeave l={p.nextLeave} /> },
  ];
  return (
    <>
      <div className="row" style={{ gap: 12, marginBottom: 16, alignItems: 'flex-end' }}>
        <Field label="Search"><input className="input" aria-label="Search" style={{ width: 220 }} placeholder="Name" maxLength={60} value={f.q} onChange={e => setF({ ...f, q: e.target.value })} /></Field>
        {d.scope === 'all' && <Field label="TL team"><select className="input" aria-label="TL team" style={{ width: 190 }} value={f.tl} onChange={e => setF({ ...f, tl: e.target.value })}><option value="">All teams</option>{d.teams.map(t => <option key={t.userId} value={t.userId}>{t.name}’s team</option>)}</select></Field>}
        <Field label="Role"><select className="input" aria-label="Role" style={{ width: 150 }} value={f.role} onChange={e => setF({ ...f, role: e.target.value })}><option value="">All roles</option>{['agent', 'tl', 'quality'].map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</select></Field>
        <Field label="Skill"><select className="input" aria-label="Skill" style={{ width: 150 }} value={f.skill} onChange={e => setF({ ...f, skill: e.target.value })}><option value="">All skills</option>{d.skills.map(s => <option key={s}>{s}</option>)}</select></Field>
        {(f.q || f.tl || f.role || f.skill) && <Button kind="tertiary" size="sm" onClick={() => setF(NONE)}>Clear filters</Button>}
      </div>
      {rows.length ? <DataTable columns={cols} rows={rows as (Row & Record<string, unknown>)[]} onRow={p => onOpen(p.userId)} foot={<><span>{rows.length} of {d.people.length} people · click a row to open</span><span>Balances in quarter days</span></>} />
        : <div className="card"><EmptyState title="No one matches these filters" body="Try a different name, team, role or skill." action="Clear filters" onAction={() => setF(NONE)} /></div>}
    </>
  );
}

const CELL: Record<string, string> = { work: 'k-work', off: 'k-off', extra: 'k-extra', leave: 'k-leave', 'leave-half': 'k-leave', lop: 'k-lop', 'lop-half': 'k-lop', hol: 'k-hol', none: 'k-work' };
const CELLT: Record<string, string> = { off: 'Off', extra: 'Extra', leave: 'Leave', 'leave-half': 'Leave ½', lop: 'LOP', 'lop-half': 'LOP ½', hol: 'Hol', work: '', none: '' };

function PersonDetail({ id }: { id: number }) {
  const [d, setD] = useState<Detail | null>(null); const [error, setError] = useState<string | null>(null); const [mark, setMark] = useState(false); const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<Detail>(`/api/leave/team/${id}`); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, [id]);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const back = <Link className="b14" href="/leave/team">‹ Team</Link>;
  if (error) return <div className="col" style={{ gap: 20 }}>{back}<div className="card"><ErrorState title="Person not found" body={error === 'Person not found.' ? 'There’s no one with that ID in the people you can see.' : error} onRetry={load} /></div></div>;
  if (!d) return <div className="col" style={{ gap: 20 }}>{back}<div className="card flush"><LoadingState rows={6} /></div></div>;
  const p = d.person;
  const asRoster: RosterPerson = { userId: p.userId, name: p.name, role: p.role, tlUserId: p.tlUserId, tlName: p.tlName, pattern: p.pattern, cells: d.roster.cells, balance: d.balance, channels: p.skills, canEdit: true };
  return (
    <div className="col" style={{ gap: 20 }}>
      {back}
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div className="row" style={{ gap: 14, flexWrap: 'nowrap' }}><Avatar name={p.name} /><div><h2 className="dh">{p.name}</h2><div className="sm12 mut">{roleLabel(p.role)}{p.tlName ? ` · ${p.tlName}’s team` : ''} · added {fd(p.addedOn)} · {p.email}</div></div></div>
        <div className="row"><Button kind="secondary" size="sm" onClick={() => setMark(true)}>Mark extra day</Button><Link className="btn btn-secondary sm" href={`/leave/apply-on-behalf?person=${p.userId}`}>Apply on behalf</Link><Link className="btn btn-primary sm" href={`/leave/statement?userId=${p.userId}`}>Open statement</Link></div>
      </div>
      <div className="grid4">
        <BalanceCard label="Available" neg={d.available < 0} note="Held days are not included"><QDays v={d.available} size={36} /></BalanceCard>
        <BalanceCard label="Pending" note="Held for requests waiting for a decision"><QDays v={d.held} size={36} /></BalanceCard>
        <BalanceCard label="Roster type" note={p.patternLabel ?? 'Not set'}><span className="qd" style={{ fontSize: 36, lineHeight: '40px' }}>{p.pattern ?? '–'}</span></BalanceCard>
        <BalanceCard label="Skills" note="Information only"><div className="row" style={{ gap: 4, marginTop: 8 }}>{p.skills.length ? p.skills.map(s => <span key={s} className="chip">{s}</span>) : <span className="sm12 mut">None set</span>}</div></BalanceCard>
      </div>
      <div className="card flush"><div style={{ padding: '16px 20px 8px' }}><span className="ov">Requests</span></div>
        {d.requests.length ? <table className="tbl"><thead><tr><th style={{ width: 130 }}>Leave ID</th><th>Dates</th><th style={{ width: 200 }}>Full or half</th><th className="r" style={{ width: 80 }}>Days</th><th style={{ width: 220 }}>Status</th></tr></thead>
          <tbody>{d.requests.map(r => <tr key={r.leave_id}><td><CopyId id={r.leave_id} /></td><td><Link href={`/leave/requests?req=${r.leave_id}`}>{fr(r.start_date, r.end_date)}</Link></td><td className="sm12">{halfLabel(r.start_date, r.end_date, r.start_half, r.end_half)}</td><td className="r"><QDays v={r.days} /></td><td><span className="row" style={{ gap: 6 }}><StatusBadge status={r.status} />{r.lop && <LopTag />}</span></td></tr>)}</tbody></table>
          : <div style={{ padding: '0 20px 20px' }} className="b14 mut">No requests in the last three months.</div>}</div>
      <div className="card flush"><div style={{ padding: '16px 20px 8px' }} className="row"><span className="ov">Roster</span><span className="spacer" /><Link className="sm12" href="/roster">Open Roster ›</Link></div>
        <table className="tbl rt"><thead><tr>{d.roster.days.map(x => <th key={x} className={cx('rc', x === d.today && 'today')}><div>{WD[wd(x)]}</div><div>{Number(x.slice(8))} {MON[Number(x.slice(5, 7)) - 1]}</div></th>)}</tr></thead>
          <tbody><tr>{d.roster.days.map((x, i) => { const c = d.roster.cells[i]; return <td key={x} className={cx('rc', CELL[c], x === d.today && 'today', x < d.today && 'past')}>{CELLT[c]}</td>; })}</tr></tbody></table></div>
      {mark && <MarkExtraDialog person={asRoster} patterns={d.patterns} today={d.today} onClose={() => setMark(false)} onDone={m => { setMark(false); setToast(m); setTimeout(() => setToast(null), 3000); void load(); }} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** Team and people (prototype page-team.jsx): the list, and one person's page with balances, requests and roster. */
export default function TeamScreen({ person }: { person: number | null }) {
  const router = useRouter();
  return (
    <div className="page">
      {person === null && <PageHeader title="Team" sub="Click a person to see their statement, requests and roster." />}
      {person === null ? <TeamList onOpen={id => router.push(`/leave/team?person=${id}`)} /> : <PersonDetail key={person} id={person} />}
    </div>
  );
}
