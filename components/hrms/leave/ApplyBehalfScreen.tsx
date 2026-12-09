'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { roleLabel } from '@/components/roster/ui';
import { Avatar, ErrorState, Field, LoadingState, PageHeader, QDays, fd } from '../ui';
import { api } from './api';
import ApplyForm, { type BehalfCfg } from './ApplyForm';
import { sdt } from './format';

type Half = 'full' | 'first' | 'second';
interface Row { userId: number; name: string; role: string; tlUserId: number | null; tlName: string | null; pattern: number | null; balance: number; held: number; available: number; nextLeave: { start: string; end: string; startHalf: Half; endHalf: Half } | null }
interface Pool { today: string; role: 'tl' | 'admin'; people: Row[]; patterns: { id: number; label: string; off_weekdays: number[] }[] }
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NextLeave = ({ l }: { l: Row['nextLeave'] }) => !l ? <span className="mut">–</span> : <span>{l.start === l.end ? fd(l.start) : `${sdt(l.start)} – ${fd(l.end)}`}</span>;
const CardHead = ({ t }: { t: string }) => <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}><span className="ov">{t}</span></div>;

/** Apply on behalf (prototype page-team.jsx ApplyBehalf): the Apply form with a person picker. A TL picks from their own team; an admin from everyone. */
export default function ApplyBehalfScreen({ person }: { person: number | null }) {
  const router = useRouter();
  const [d, setD] = useState<Pool | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pid, setPid] = useState<number | null>(person);
  const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await api<Pool>('/api/leave/apply-on-behalf');
    if (r.ok) { setD(r.data); setError(null); setPid(cur => (cur != null && r.data.people.some(x => x.userId === cur) ? cur : r.data.people[0]?.userId ?? null)); } else setError(r.error);
  }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);

  if (error) return <div className="page"><PageHeader title="Apply on behalf" /><div className="card"><ErrorState title="Couldn’t load" body={error} onRetry={load} /></div></div>;
  if (!d) return <div className="page"><PageHeader title="Apply on behalf" /><div className="card flush"><LoadingState /></div></div>;
  const tl = d.role === 'tl';
  const p = d.people.find(x => x.userId === pid) ?? null;
  const pat = p?.pattern ? d.patterns.find(x => x.id === p.pattern) : null;
  const first = p?.name.split(' ')[0] ?? '';
  const cfg: BehalfCfg | undefined = p ? { userId: p.userId, first, role: d.role, submitLabel: `Submit for ${first}`, note: `${first} is told on the HRMS.` } : undefined;
  const submit = async (v: { start: string; end: string; startHalf: string; endHalf: string; reason: string }) => {
    if (!p) return 'Pick a person.';
    const r = await api<{ id: string; status: string; decider: string }>('/api/leave/apply-on-behalf', 'POST', { ...v, userId: p.userId });
    if (!r.ok) return r.error;
    const m = r.data.status === 'Approved' ? `Approved. ${first} is told on the HRMS.` : r.data.status === 'In process' ? `Submitted for ${first}. It’s In process for 5 minutes.` : `Submitted for ${first}. Sent to an admin.`;
    setToast(m); setTimeout(() => setToast(null), 3000);
    setTimeout(() => router.push(`/leave/team?person=${p.userId}`), 900);
    return null;
  };
  return (
    <div className="page">
      <PageHeader title="Apply on behalf" sub={tl ? 'For your own team, including past dates for no-shows. It never comes back to you for approval.' : 'For anyone in CX. Approved directly, whatever the length.'} />
      <div className="hgrid">
        <div className="card col" style={{ gap: 20 }}>
          <Field label="Person" req help={tl ? 'Your team only. You can’t apply for yourself.' : 'You can’t apply for yourself.'}>
            {d.people.length === 0
              ? <div className="b14 mut">{tl ? 'No one reports to you yet.' : 'There is no one to apply for yet.'}</div>
              : <select className="input" style={{ maxWidth: 420 }} value={pid ?? ''} onChange={e => setPid(Number(e.target.value))}>
                  {d.people.map(x => <option key={x.userId} value={x.userId}>{x.name} · {roleLabel(x.role)}{x.tlName ? ` · ${x.tlName}’s team` : ''}</option>)}
                </select>}
          </Field>
          {p && cfg && <ApplyForm key={p.userId} today={d.today} closed={null} onSubmit={submit} behalf={cfg} />}
        </div>
        <div className="col" style={{ gap: 20 }}>
          {p && <div className="card"><CardHead t="Person" />
            <div className="row" style={{ gap: 10, marginBottom: 12 }}><Avatar name={p.name} /><div><div className="b14" style={{ fontWeight: 600 }}>{p.name}</div>
              <div className="sm12 mut">{roleLabel(p.role)} · {pat ? `Type ${pat.id} · ${pat.off_weekdays.map(w => WD[w]).join(', ')} off` : 'No roster type'}</div></div></div>
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
              <dt>Available</dt><dd><QDays v={p.available} /></dd>
              <dt>Pending</dt><dd><QDays v={p.held} /></dd>
              <dt>Next leave</dt><dd><NextLeave l={p.nextLeave} /></dd>
            </dl>
          </div>}
          <div className="card"><CardHead t="Where it goes" />
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
              {tl
                ? <><dt>Enough notice</dt><dd>Normal 5-minute check. If it can’t be auto-approved, to an admin.</dd><dt>Today, past or short notice</dt><dd>An admin</dd></>
                : <><dt>Any length</dt><dd>Approved directly. Notice and the daily limit are skipped, the balance is still checked, and anything beyond the negative limit is LOP.</dd></>}
            </dl>
          </div>
        </div>
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
