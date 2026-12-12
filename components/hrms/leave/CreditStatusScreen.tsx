'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { roleLabel } from '@/components/roster/ui';
import { Banner, DataTable, ErrorState, LoadingState, PageHeader, q, type Col } from '../ui';
import { HRMS_CHANGED } from '../HrmsShell';
import { api, whenIst } from './api';

interface Run { id: number; kind: string; period: string; run_at: string; due: number; done: number; amount: number | null; status: 'ok' | 'partial' | 'failed'; note: string | null; holidayName?: string | null }
interface Person { userId: number; name: string; role: string; tlName: string | null; monthly: { state: 'credited' | 'missing'; amount: number | null; at: string | null }; holiday: { state: 'credited' | 'week-off' | 'leave' | 'missing' | 'none'; amount: number | null } | null }
interface Status { yearly: number | null; period: string; check: Run | null; runs: { monthly: Run | null; conversion: Run | null; holiday: Run | null }; holiday: { day: string; name: string } | null; people: Person[] }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const red = { color: 'var(--red-300)', boxShadow: 'inset 0 0 0 1px var(--red-600)' };

/** Credit status (prototype page-ops.jsx CreditStatus): the last runs, the 9 am check with Retry, and who has their credit. */
export default function CreditStatusScreen() {
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<Status>('/api/leave/credit-status'); if (r.ok) { setS(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const retry = async () => { setRetrying(true); setProblem(null); const r = await api('/api/leave/credit-status/retry', 'POST'); setRetrying(false); if (!r.ok) setProblem(r.error); await load(); window.dispatchEvent(new Event(HRMS_CHANGED)); };
  const head = <PageHeader title="Credit status" sub="Monthly credit runs at 12:00 am IST on the 1st. Holiday credit runs at 12:00 am IST the day after each holiday. A check runs at 9:00 am IST." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load credit status" body={error} onRetry={load} /></div></div>;
  if (!s) return <div className="page">{head}<div className="card flush"><LoadingState rows={6} /></div></div>;

  const c = s.check;
  const split = c?.note ? (/^([\s\S]*?credited\.)\s*([\s\S]*)$/.exec(c.note) ?? [null, c.note, '']) : null;
  const banner = retrying ? <Banner kind="info"><b>Retrying.</b> Adding any missing credits, then checking for LOP that should convert.</Banner>
    : !c ? <Banner kind="info" action="Run the check now" onAction={retry}><b>The 9:00 am check hasn’t run yet.</b> It runs every morning. You can run it now: it only fills gaps, so nobody is credited twice.</Banner>
    : c.status === 'ok' ? <Banner kind="ok"><b>{split![1]}</b> {split![2]}</Banner>
      : <Banner kind="error" action="Retry" onAction={retry}><b>{split![1]}</b> {split![2]}</Banner>;

  const monthlyDue = s.people.length;
  const cards: { k: string; t: string; run: Run | null; amt: string; unit: string }[] = [
    { k: 'monthly', t: 'Monthly credit', run: s.runs.monthly, amt: s.runs.monthly?.amount != null ? `+${q(s.runs.monthly.amount)} each` : '', unit: 'credited' },
    { k: 'conversion', t: 'LOP conversion check', run: s.runs.conversion, amt: 'LOP turned into leave, earliest first', unit: 'checked' },
    { k: 'holiday', t: `Holiday credit${s.holiday ? ` · ${s.holiday.name}` : ''}`, run: s.runs.holiday, amt: '+1 full day, +0.5 half day', unit: 'credited' },
  ];
  const monthHead = `Monthly credit, 1 ${MON[Number(s.period.slice(5, 7)) - 1]}`;
  const cols: Col<Person & Record<string, unknown>>[] = [
    { key: 'name', label: 'Person', render: p => <span style={{ fontWeight: 600 }}>{p.name}</span> },
    { key: 'role', label: 'Role', w: 150, render: p => <span className="sm12">{roleLabel(p.role)}</span> },
    { key: 'tl', label: 'TL', w: 160, render: p => <span className="sm12">{p.tlName ?? '–'}</span> },
    { key: 'monthly', label: monthHead, w: 220, render: p => p.monthly.state === 'missing'
      ? <span className="row" style={{ gap: 6 }}><span className="tag" style={red}>{retrying ? 'Retrying' : 'Missing'}</span></span>
      : <span className="sm12" style={{ color: 'var(--green-400)' }}>+{q(p.monthly.amount ?? 0)} · {p.monthly.at && p.monthly.at.slice(0, 10) !== `${s.period}-01` && new Date(p.monthly.at).getTime() - Date.parse(`${s.period}-01T00:00:00+05:30`) > 3600000 ? `retry, ${short(whenIsoDay(p.monthly.at))}` : '12:00 am IST'}</span> },
    ...(s.holiday ? [{ key: 'holiday', label: `Holiday credit, ${short(s.holiday.day)}`, w: 180, render: (p: Person) => {
      const h = p.holiday; if (!h) return null;
      return h.state === 'credited' ? <span className="sm12" style={{ color: 'var(--green-400)' }}>+{q(h.amount ?? 0)}</span>
        : h.state === 'week-off' ? <span className="sm12 mut">Week-off, none</span> : h.state === 'leave' ? <span className="sm12 mut">On leave, none</span>
        : h.state === 'missing' ? <span className="tag" style={red}>{retrying ? 'Retrying' : 'Missing'}</span> : <span className="sm12 mut">No roster, none</span>;
    } }] : []),
  ];
  const rows = [...s.people.filter(p => p.monthly.state === 'missing' || p.holiday?.state === 'missing'), ...s.people.filter(p => !(p.monthly.state === 'missing' || p.holiday?.state === 'missing'))];

  return (
    <div className="page">
      {head}
      {s.yearly === null && <div style={{ marginBottom: 12 }}><Banner kind="warn"><b>The yearly leave count isn’t set.</b> Nobody can be credited until it is. Set it in Controls.</Banner></div>}
      {problem && <div style={{ marginBottom: 12 }}><Banner kind="error">{problem}</Banner></div>}
      <div style={{ marginBottom: 20 }}>{banner}</div>
      <div className="grid3" style={{ marginBottom: 20 }}>
        {cards.map(x => {
          const r = x.run; const short_ = r && x.k !== 'conversion' && r.done < r.due;
          return (
            <div key={x.k} className="card col" style={{ gap: 6 }}>
              <div className="ov">{x.t}</div>
              {r ? <>
                <div className="row" style={{ gap: 8, alignItems: 'baseline' }}><span className="qd" style={{ fontSize: 28, color: short_ ? 'var(--red-300)' : '#fff' }}>{r.done} of {r.due}</span><span className="sm12 mut">{x.unit}</span></div>
                <div className="sm12">{whenIst(r.run_at, true)} IST</div>
                <div className="sm12 mut">{x.amt}</div>
                {r.note && <div className="sm12 mut">{r.note}</div>}
              </> : <div className="sm12 mut">Hasn’t run yet.</div>}
            </div>
          );
        })}
      </div>
      <DataTable columns={cols} rows={rows as (Person & Record<string, unknown>)[]} foot={<><span>{monthlyDue} people due a credit. The Manager isn’t on leave rules.</span><span>One credit per person per month or holiday</span></>} />
    </div>
  );
}
const whenIsoDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
