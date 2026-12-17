'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { partMonthCredit, ROLE_LABEL, LEVELS, firstOfMonth, isIso } from '@/lib/leave-people-rules';
import { Avatar, Banner, Button, Chip, DataTable, EmptyState, ErrorState, Field, LoadingState, PageHeader, StatusBadge, WarningDialog, WD, fd, q, type Col, flash } from '../ui';
import { DlgFoot, DlgShell, PvRow, ReasonField } from '../dlg';
import { HRMS_CHANGED } from '../HrmsShell';
import { api } from './api';
import { addDaysIso, sdt } from './format';

interface Person {
  userId: number; name: string; email: string; role: string; level: string | null; status: 'invited' | 'active' | 'disabled'; left: boolean;
  joined: string; tlId: number | null; tlName: string | null; lastTeam: string | null; lastOrg: string | null;
  scheduled: { id: number; to: string; on: string; reason: string } | null; waiting: number; reports: number; balance: number; isMe: boolean;
}
interface Data {
  me: number; mailer: boolean; can?: { roleChange: boolean; peopleManage: boolean }; today: string; monthly: number | null; people: Person[]; tls: { id: number; name: string }[];
  patterns: { id: number; label: string; off: number[] }[]; roles: string[]; maxAhead: number;
}
type Dlg = { d: 'add' } | { d: 'role' | 'tl' | 'last' | 'login'; pid: number };
const first = (n: string) => n.split(' ')[0];
const roleOf = (p: { role: string; level: string | null }) => `${ROLE_LABEL[p.role] ?? p.role}${p.level ? ` ${p.level}` : ''}`;
const offNames = (off: number[]) => off.map(n => WD[n]).join(', ');
const joinedShort = (iso: string) => fd(iso).replace(/^\w+, /, '');

/** The person at the top of a dialog (prototype WhoHead). */
const WhoHead = ({ p }: { p: Person }) => (
  <div className="row" style={{ gap: 10 }}><Avatar name={p.name} /><div><div className="b14" style={{ fontWeight: 600 }}>{p.name}</div><div className="sm12 mut">{roleOf(p)}{p.tlName ? ` · ${p.tlName}’s team` : ''}</div></div></div>
);

type Done = (msg: string) => void;

// ── Add a person ─────────────────────────────────────────────────────────────────────────────
function AddPerson({ d, onClose, onDone }: { d: Data; onClose: () => void; onDone: Done }) {
  const [f, setF] = useState({ name: '', email: '', role: 'agent', level: 'L1', tl: d.tls[0]?.id ?? 0, pattern: d.patterns[0]?.id ?? 0, join: d.today });
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const u = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(x => ({ ...x, [k]: v }));
  const leaves = f.role !== 'admin';
  const J = isIso(f.join) ? f.join : null;
  const maxJoin = addDaysIso(d.today, d.maxAhead), minJoin = firstOfMonth(d.today);
  const joinBad = !J || J < minJoin || J > maxJoin;
  const pc = J && leaves && d.monthly !== null && !joinBad ? partMonthCredit(J, d.monthly) : null;
  const prev = d.people.find(p => p.email.toLowerCase() === f.email.trim().toLowerCase());
  const live = !!prev && prev.status !== 'disabled';
  const stopped = !!prev && prev.status === 'disabled' && !prev.left;
  const ex = prev?.left ? prev : null;
  const owed = !!ex && ex.balance > 0;
  const noCount = leaves && d.monthly === null;
  const ok = !!f.name.trim() && /^[^@\s]+@wintwealth\.com$/i.test(f.email.trim()) && !joinBad && !!reason.trim() && !live && !stopped && !owed && !noCount
    && (f.role !== 'agent' || !!f.tl) && (!leaves || !!f.pattern);
  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await api<{ name: string; credit: { amount: number } | null; creditAt: string | null; emailed: boolean }>('/api/leave/people', 'POST', {
      name: f.name.trim(), email: f.email.trim(), role: f.role, level: f.role === 'agent' ? f.level : null, tlId: f.role === 'agent' ? f.tl : null,
      patternId: leaves ? f.pattern : null, joinedOn: f.join, reason: reason.trim(),
    });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    const c = r.data.credit ?? (pc ? { amount: pc.credit } : null);
    onDone(`${r.data.name} added.${c ? ` +${q(c.amount)} on ${fd(f.join)}.` : ''} ${r.data.emailed ? 'Invite sent.' : 'No invite email was sent, because email isn’t set up on this server.'}`);
  };
  return (
    <DlgShell title="Add a person" width={640} onClose={onClose}>
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="Full name" req><input className="input" aria-label="Full name" value={f.name} maxLength={100} onChange={e => u('name', e.target.value)} placeholder="First and last name" /></Field>
        <Field label="Work email" req help="Used to log in and to match Slack."><input className="input" aria-label="Work email" value={f.email} onChange={e => u('email', e.target.value)} placeholder="name@wintwealth.com" /></Field>
        <Field label="Role" req><select className="input" aria-label="Role" value={f.role} onChange={e => u('role', e.target.value)}>{d.roles.map(r => <option key={r} value={r}>{r === 'admin' ? 'Admin (HR or Manager)' : ROLE_LABEL[r]}</option>)}</select></Field>
        {f.role === 'agent' ? <Field label="Level" help="A label only. The same rules apply to all agents."><select className="input" aria-label="Level" value={f.level} onChange={e => u('level', e.target.value)}>{LEVELS.map(l => <option key={l}>{l}</option>)}</select></Field> : <div />}
        <Field label={f.role === 'agent' ? 'TL' : 'Reports to'} req>
          {f.role === 'agent'
            ? <select className="input" aria-label="TL" value={f.tl} onChange={e => u('tl', Number(e.target.value))}>{d.tls.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            : <select className="input" aria-label="Reports to" disabled><option>{f.role === 'admin' ? 'Nobody' : 'An admin (requests go to an admin)'}</option></select>}
        </Field>
        {leaves
          ? <Field label="Roster pattern" req><select className="input" aria-label="Roster pattern" value={f.pattern} onChange={e => u('pattern', Number(e.target.value))}>{d.patterns.map(p => <option key={p.id} value={p.id}>Pattern {p.id} · {offNames(p.off)} off</option>)}</select></Field>
          : <div />}
        <Field label="Joining date" req help={joinBad && f.join ? `From the 1st of this month to ${d.maxAhead} days ahead.` : undefined}><input type="date" className="input" aria-label="Joining date" min={minJoin} max={maxJoin} value={f.join} onChange={e => u('join', e.target.value)} /></Field>
      </div>
      {live && <Banner kind="error">{prev!.name} already has an active record with this email.</Banner>}
      {stopped && <Banner kind="error">{prev!.name} has a record with this email and their login is stopped. Turn their login on from the list instead.</Banner>}
      {ex && <Banner kind="warn"><b>This email was used before.</b> {ex.name} left on {fd(ex.lastTeam!)}. A rehire starts again from the joining date. Their old history is kept and their old balance doesn’t carry over.</Banner>}
      {owed && <Banner kind="error">{ex!.name} still has {q(ex!.balance)} days in their old balance. Record it as Paid in FnF first, then add them again.</Banner>}
      {noCount && <Banner kind="error">The yearly leave count isn’t set, so the first credit can’t be worked out. Set it in <Link href="/leave/controls">Controls</Link> first.</Banner>}
      {pc && (
        <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>First credit</div>
          <PvRow k={pc.full ? 'Monthly credit' : 'Part-month credit'}><b className="qd" style={{ color: 'var(--green-400)' }}>+{q(pc.credit)}</b>{' '}
            <span className="sm12 mut">{pc.full ? 'Joins on the 1st: the full monthly credit' : `${pc.left} of ${pc.days} days left: ${q(d.monthly!)} × ${pc.left} ÷ ${pc.days} = ${pc.raw}, rounded up to a whole day`}</span></PvRow>
          <PvRow k="Added">{J! <= d.today ? 'Straight away, as they joined on or before today' : `Automatically on ${fd(J!)}`}</PvRow>
          <PvRow k="Login">An invite email goes to the work email and they set their own password from it.{!d.mailer && ' Email isn’t set up on this server, so no email will go out until it is.'}</PvRow>
        </div>
      )}
      {!leaves && <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>Login</div><PvRow k="Leave">Admins are outside the leave rules: no credits, no leave of their own.</PvRow><PvRow k="Login">An invite email goes to the work email and they set their own password from it.</PvRow></div>}
      <ReasonField v={reason} set={setReason} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={ok} busy={busy} label="Add person" onOk={submit} />
    </DlgShell>
  );
}

// ── Change role ─────────────────────────────────────────────────────────────────────────────
function ChangeRole({ p, d, onClose, onDone }: { p: Person; d: Data; onClose: () => void; onDone: Done }) {
  const sch = p.scheduled;
  const options = d.roles.filter(r => r !== p.role);
  const [r, setR] = useState(sch?.to ?? (options.includes('tl') ? 'tl' : options[0]));
  const [on, setOn] = useState(sch?.on ?? addDaysIso(d.today, 7));
  const [reason, setReason] = useState(sch?.reason ?? ''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const D = isIso(on) ? on : null; const past = !!D && D <= d.today;
  const reports = p.role === 'tl' && r !== 'tl' ? p.reports : 0;
  const act = async (body: Record<string, unknown>, msg: string) => { setBusy(true); setErr(null); const x = await api(`/api/leave/people/${p.userId}`, 'PATCH', body); setBusy(false); if (!x.ok) return setErr(x.error); onDone(msg); };
  return (
    <DlgShell title={sch ? 'Edit scheduled role change' : 'Change role'} onClose={onClose}><WhoHead p={p} />
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="New role" req><select className="input" aria-label="New role" value={r} onChange={e => setR(e.target.value)}>{options.map(x => <option key={x} value={x}>{x === 'admin' ? 'Admin (HR or Manager)' : ROLE_LABEL[x]}</option>)}</select></Field>
        <Field label="Promotion date" req><input type="date" className="input" aria-label="Promotion date" value={on} onChange={e => setOn(e.target.value)} /></Field>
      </div>
      {D && (past
        ? <Banner kind="info"><b>A past date is for the record only.</b> Nothing before today is recalculated. {first(p.name)} follows the {ROLE_LABEL[r]} rules from today.</Banner>
        : <Banner kind="info"><b>Scheduled for {fd(D)}.</b> From that date {first(p.name)} follows the {ROLE_LABEL[r]} rules, including the daily limit and routing. Their waiting requests move to the new approver. It can be edited or cancelled until it starts.</Banner>)}
      {r === 'agent' && p.role !== 'agent' && <Banner kind="info">Set {first(p.name)}’s TL after the change. Until then their requests go to an admin.</Banner>}
      {reports > 0 && <Banner kind="error">{reports} {reports === 1 ? 'person reports' : 'people report'} to {p.name}. Change their TL first.</Banner>}
      <ReasonField v={reason} set={setReason} />
      {err && <Banner kind="error">{err}</Banner>}
      <div className="row" style={{ justifyContent: 'space-between' }}>
        {sch ? <Button kind="tertiary" disabled={busy} onClick={() => act({ action: 'cancel-role' }, 'Scheduled role change cancelled.')}>Cancel scheduled change</Button> : <span />}
        <div className="row"><Button kind="secondary" onClick={onClose}>Go back</Button>
          <Button disabled={!reason.trim() || !D || busy || reports > 0} onClick={() => act({ action: 'role', to: r, on, reason: reason.trim() }, past ? 'Role changed and logged.' : `Role change scheduled for ${fd(D!)}.`)}>Save</Button></div>
      </div>
    </DlgShell>
  );
}

// ── Change TL ──────────────────────────────────────────────────────────────────────────────
function ChangeTl({ p, d, onClose, onDone }: { p: Person; d: Data; onClose: () => void; onDone: Done }) {
  const options = d.tls.filter(t => t.id !== p.tlId && t.id !== p.userId);
  const [t, setT] = useState(options[0]?.id ?? 0); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const to = options.find(x => x.id === t);
  const submit = async () => { setBusy(true); setErr(null); const x = await api(`/api/leave/people/${p.userId}`, 'PATCH', { action: 'tl', tlId: t, reason: reason.trim() }); setBusy(false); if (!x.ok) return setErr(x.error); onDone(`TL changed to ${to?.name}.`); };
  return (
    <DlgShell title="Change TL" onClose={onClose}><WhoHead p={p} />
      <Field label="New TL" req help="Each person has one TL."><select className="input" aria-label="New TL" value={t} onChange={e => setT(Number(e.target.value))}>{options.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      {to && <Banner kind="info">From now, {first(p.name)}’s requests go to {to.name}. {p.waiting ? `${p.waiting} waiting ${p.waiting === 1 ? 'request moves' : 'requests move'} to them.` : 'No requests are waiting with the current TL.'}</Banner>}
      <ReasonField v={reason} set={setReason} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!reason.trim() && !!to} busy={busy} label="Save" onOk={submit} />
    </DlgShell>
  );
}

// ── Last days ────────────────────────────────────────────────────────────────────────────
interface Cancel { leaveId: string; start: string; end: string; status: string }
function LastDays({ p, d, onClose, onDone }: { p: Person; d: Data; onClose: () => void; onDone: Done }) {
  const [a, setA] = useState(p.lastTeam ?? addDaysIso(d.today, 14)); const [b, setB] = useState(p.lastOrg ?? p.lastTeam ?? addDaysIso(d.today, 14));
  const [reason, setReason] = useState(''); const [warn, setWarn] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [pv, setPv] = useState<{ team: string; cancel: Cancel[]; reports: number } | null>(null); const [pvErr, setPvErr] = useState<string | null>(null);
  const A = isIso(a) ? a : null, B = isIso(b) ? b : null;
  const bad = !A || !B || A < d.today || B < A;
  const seq = useRef(0);
  useEffect(() => {
    if (!A || A < d.today) return;
    const mine = ++seq.current;
    queueMicrotask(async () => {
      const r = await api<{ cancel: Cancel[]; reports: number }>(`/api/leave/people/${p.userId}?team=${A}`);
      if (mine !== seq.current) return;
      if (r.ok) { setPv({ team: A, ...r.data }); setPvErr(null); } else setPvErr(r.error);
    });
  }, [A, d.today, p.userId]);
  const reqs = pv && pv.team === A ? pv.cancel : null;
  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await api<{ cancelled: { id: string }[] }>(`/api/leave/people/${p.userId}`, 'PATCH', { action: 'last-days', team: a, org: b, reason: reason.trim() });
    setBusy(false);
    if (!r.ok) { setWarn(false); return setErr(r.error); }
    onDone(`Last days saved. ${r.data.cancelled.length} ${r.data.cancelled.length === 1 ? 'request' : 'requests'} cancelled (exit).`);
  };
  if (warn && A) {
    const n = reqs?.length ?? 0;
    return (
      <WarningDialog title="Enter last days" ok="Enter last days" busy={busy} onOk={submit} onCancel={() => setWarn(false)}>
        {n ? `${n} ${n === 1 ? 'request' : 'requests'} after ${fd(A)} will be cancelled, including approved leave. ${n === 1 ? 'It shows' : 'They show'} as Cancelled (exit) and can’t be brought back.` : 'No leave is cancelled.'} {first(p.name)} can’t apply for new leave from now, and their login stops after {fd(A)}.
      </WarningDialog>
    );
  }
  return (
    <DlgShell title="Last days" width={620} onClose={onClose}><WhoHead p={p} />
      <div className="grid2" style={{ gap: 12 }}>
        <Field label="Last day in the team" req help="Login stops after this day. No past dates."><input type="date" className="input" aria-label="Last day in the team" min={d.today} value={a} onChange={e => setA(e.target.value)} /></Field>
        <Field label="Last day in the org" req help="The same day or later. Pay runs to this day."><input type="date" className="input" aria-label="Last day in the org" min={a} value={b} onChange={e => setB(e.target.value)} /></Field>
      </div>
      {A && A < d.today && <Banner kind="error">A last day can’t be in the past.</Banner>}
      {A && B && B < A && <Banner kind="error">The last day in the org must be the same as the last day in the team, or later.</Banner>}
      {pvErr && !bad && <Banner kind="error">{pvErr}</Banner>}
      {!bad && A && B && (
        <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>Leave that will be cancelled</div>
          {reqs === null ? <div className="b14 mut" style={{ padding: '8px 0' }}>Checking…</div>
            : reqs.length ? reqs.map(r => <div key={r.leaveId} className="pvrow" style={{ gridTemplateColumns: '130px 1fr 190px' }}><span className="mono sm12">{r.leaveId}</span><span>{r.start === r.end ? fd(r.start) : `${fd(r.start)} – ${fd(r.end)}`}</span><StatusBadge status={r.status} /></div>)
              : <div className="b14 mut" style={{ padding: '8px 0' }}>Nothing is dated after {fd(A)}.</div>}
          <PvRow k="Between the two days">{A === B ? 'None' : `${sdt(addDaysIso(A, 1))} – ${fd(B)}: paid, not rostered. No leave, no credits.`}</PvRow>
          <PvRow k="Their TL">Can still add leave for them up to {fd(A)}.</PvRow>
          {reqs && reqs.some(r => r.start <= A) && <PvRow k="Note">A request that runs past {fd(A)} is cancelled in full. Their TL can add the days up to {fd(A)} again.</PvRow>}
        </div>
      )}
      {pv && pv.team === A && pv.reports > 0 && <Banner kind="warn">{pv.reports} {pv.reports === 1 ? 'person reports' : 'people report'} to {p.name}. Move {pv.reports === 1 ? 'them' : 'them'} to another TL before {fd(A!)}.</Banner>}
      <ReasonField v={reason} set={setReason} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!reason.trim() && !bad && reqs !== null} label="Continue" onOk={() => setWarn(true)} />
    </DlgShell>
  );
}

// ── Login ─────────────────────────────────────────────────────────────────────────────────
function LoginDlg({ p, onClose, onDone }: { p: Person; onClose: () => void; onDone: Done }) {
  const stopped = p.status === 'disabled';
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const submit = async () => { setBusy(true); setErr(null); const x = await api(`/api/leave/people/${p.userId}`, 'PATCH', { action: 'login', on: stopped, reason: reason.trim() }); setBusy(false); if (!x.ok) return setErr(x.error); onDone(stopped ? 'Login turned on.' : 'Login stopped.'); };
  return (
    <DlgShell title={stopped ? 'Turn login on' : 'Stop login'} onClose={onClose}><WhoHead p={p} />
      <Banner kind={stopped ? 'info' : 'warn'}>{stopped ? (p.left ? `${p.name} left on ${fd(p.lastTeam!)}. To bring them back, add them as a new person. A rehire starts again from the joining date.` : 'They’ll be able to log in again with their work email.') : `${first(p.name)} won’t be able to log in. Their leave and balance stay as they are.`}</Banner>
      <ReasonField v={reason} set={setReason} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!reason.trim() && !p.left} busy={busy} label={stopped ? 'Turn login on' : 'Stop login'} onOk={submit} />
    </DlgShell>
  );
}

/** People management (prototype page-people.jsx): add people, change roles and TLs, enter last days, stop and turn on logins. */
export default function PeopleScreen() {
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [dlg, setDlg] = useState<Dlg | null>(null); const [search, setSearch] = useState(''); const [toast, setToast] = useState<string | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<Data>('/api/leave/people'); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const rows = useMemo(() => (d?.people ?? []).filter(p => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()) || p.email.toLowerCase().includes(search.trim().toLowerCase())), [d, search]);
  const head = <PageHeader title="People management" sub="Add people, change roles and TLs, enter last days and stop logins. Every change is logged. Nobody can edit their own record." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load people" body={error} onRetry={load} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={6} /></div></div>;
  const say = (m: string) => { flash(setToast, m, 4500); };
  const done: Done = m => { setDlg(null); say(m); void load(); window.dispatchEvent(new Event(HRMS_CHANGED)); };
  const resend = async (p: Person) => {
    const r = await api<{ emailed: boolean }>(`/api/leave/people/${p.userId}`, 'PATCH', { action: 'resend' });
    setResent(null); say(r.ok ? (r.data.emailed ? `Invite sent to ${p.email}.` : `The invite for ${p.name} couldn’t be sent. Try again in a moment.`) : r.error);
  };
  const canRole = d.can?.roleChange !== false, canManage = d.can?.peopleManage !== false; // Permissions: Change roles / Manage people
  const P = dlg && 'pid' in dlg ? d.people.find(x => x.userId === dlg.pid) ?? null : null;
  const cols: Col<Person & Record<string, unknown>>[] = [
    { key: 'n', label: 'Person', render: p => <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><Avatar sm name={p.name} /><div><div style={{ fontWeight: 600 }}>{p.name}{p.isMe && <span className="sm12 mut"> · you</span>}</div><div className="sm12 mut">{p.email}</div></div></div> },
    { key: 'r', label: 'Role', w: 140, render: p => <span className="sm12">{roleOf(p)}{p.scheduled && <div style={{ color: 'var(--blue-300)' }}>→ {ROLE_LABEL[p.scheduled.to]} from {sdt(p.scheduled.on)}</div>}</span> },
    { key: 't', label: 'TL / reports to', w: 130, render: p => <span className="sm12">{p.tlName && p.role === 'agent' ? p.tlName : '–'}</span> },
    { key: 'j', label: 'Joined', w: 120, render: p => <span className="sm12" style={{ whiteSpace: 'nowrap' }}>{joinedShort(p.joined)}</span> },
    { key: 'l', label: 'Last days', w: 150, render: p => p.lastTeam ? <span className="sm12" style={{ whiteSpace: 'nowrap' }}>Team {sdt(p.lastTeam)}<div className="mut">Org {sdt(p.lastOrg ?? p.lastTeam)}</div></span> : <span className="mut">–</span> },
    { key: 'g', label: 'Login', w: 120, render: p => p.status === 'disabled' ? <Chip>Stopped</Chip> : p.status === 'invited'
      ? <div className="col" style={{ gap: 2, alignItems: 'flex-start' }}><Chip kind="part">Invited</Chip>{!p.isMe && canManage && <Button kind="tertiary" size="sm" disabled={resent === p.email} onClick={() => { setResent(p.email); void resend(p); }}>Resend invite</Button>}</div>
      : <Chip kind="yes">Active</Chip> },
    { key: 'a', label: '', w: 300, render: p => p.isMe ? <span className="sm12 mut">You can’t edit your own record</span>
      : p.status === 'disabled' ? (canManage ? <Button kind="tertiary" size="sm" onClick={() => setDlg({ d: 'login', pid: p.userId })}>Login</Button> : <span />)
        : <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
          {canRole && <Button kind="tertiary" size="sm" onClick={() => setDlg({ d: 'role', pid: p.userId })}>{p.scheduled ? 'Edit role change' : 'Role'}</Button>}
          {canRole && <Button kind="tertiary" size="sm" disabled={p.role !== 'agent'} onClick={() => setDlg({ d: 'tl', pid: p.userId })}>TL</Button>}
          {canManage && <Button kind="tertiary" size="sm" onClick={() => setDlg({ d: 'last', pid: p.userId })}>Last days</Button>}
          {canManage && <Button kind="tertiary" size="sm" onClick={() => setDlg({ d: 'login', pid: p.userId })}>Login</Button>}
        </div> },
  ];
  const active = d.people.filter(p => p.status !== 'disabled').length, left = d.people.filter(p => p.left).length, stoppedOnly = d.people.filter(p => p.status === 'disabled' && !p.left).length;
  return (
    <div className="page">
      {head}
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
        <Field label="Search"><input className="input" aria-label="Search" style={{ width: 260 }} placeholder="Name" value={search} onChange={e => setSearch(e.target.value)} /></Field>
        {canManage ? <Button onClick={() => setDlg({ d: 'add' })}>Add a person</Button> : <span />}
      </div>
      {rows.length === 0
        ? <div className="card"><EmptyState title="No one matches" body="Try a different name or email." /></div>
        : <DataTable columns={cols} rows={rows as (Person & Record<string, unknown>)[]} foot={<><span>{active} active · {left} left{stoppedOnly ? ` · ${stoppedOnly} stopped` : ''}</span><span>Password resets are done by the developer, not in the app</span></>} />}
      {dlg?.d === 'add' && <AddPerson d={d} onClose={() => setDlg(null)} onDone={done} />}
      {P && dlg?.d === 'role' && <ChangeRole p={P} d={d} onClose={() => setDlg(null)} onDone={done} />}
      {P && dlg?.d === 'tl' && <ChangeTl p={P} d={d} onClose={() => setDlg(null)} onDone={done} />}
      {P && dlg?.d === 'last' && <LastDays p={P} d={d} onClose={() => setDlg(null)} onDone={done} />}
      {P && dlg?.d === 'login' && <LoginDlg p={P} onClose={() => setDlg(null)} onDone={done} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
