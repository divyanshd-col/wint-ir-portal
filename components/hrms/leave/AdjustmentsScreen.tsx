'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { roleLabel } from '@/components/roster/ui';
import { Avatar, Banner, DataTable, EmptyState, ErrorState, Field, LoadingState, PageHeader, QDays, Tabs, fd, q, type Col, flash } from '../ui';
import { DlgFoot, PvRow, ReasonField } from '../dlg';
import { HRMS_CHANGED } from '../HrmsShell';
import { api, whenIst } from './api';

interface Person { userId: number; name: string; role: string; status: string; tlName: string | null; balance: number; held: number; available: number }
interface Recent { id: number; at: string; type: string; person: string; amount: number; payrollMonth: string | null; by: string; reason: string }
interface Data { me: number; can?: { adjust: boolean; cashOut: boolean }; today: string; payrollMonth: string; payrollRange: string; negativeLimit: number; people: Person[]; recent: Recent[] }
type Kind = 'adjustment' | 'cash-out' | 'fnf';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pmShort = (key: string) => MON[Number(key.slice(5, 7)) - 1];
const PMTag = ({ k }: { k: string }) => <span className="tag pm-open">{pmShort(k)} payroll</span>;
const CardHead = ({ t }: { t: string }) => <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}><span className="ov">{t}</span></div>;
const first = (n: string) => n.split(' ')[0];

function AmountInput({ v, set, max, neg = true }: { v: number; set: (n: number) => void; max?: number | null; neg?: boolean }) {
  // What is being typed is kept as typed (a lone "-" or "2." must survive the next keystroke); the tidy +1.50 form shows when the box is left.
  const [draft, setDraft] = useState<string | null>(null);
  const fmt = (n: number) => (n > 0 && neg ? '+' : '') + q(n);
  const step = (x: number) => { setDraft(null); set(Math.round((v + x) * 4) / 4); };
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <button type="button" className="iconbtn" aria-label="Minus 0.25" disabled={!neg && v <= 0.25} onClick={() => step(-0.25)}>−</button>
      <input className="input qd" aria-label="Amount" inputMode="decimal" style={{ width: 110, textAlign: 'center' }} value={draft ?? fmt(v)}
        onFocus={e => e.currentTarget.select()} onBlur={() => setDraft(null)}
        onChange={e => { setDraft(e.target.value); const n = parseFloat(e.target.value.replace('−', '-').replace('+', '')); if (!isNaN(n)) set(Math.round(n * 4) / 4); }} />
      <button type="button" className="iconbtn" aria-label="Plus 0.25" disabled={max != null && v >= max} onClick={() => step(0.25)}>+</button>
      <span className="sm12 mut">quarter days</span>
    </div>
  );
}

function AdjForm({ kind, d, onSaved }: { kind: Kind; d: Data; onSaved: (msg: string) => void }) {
  const pool = useMemo(() => d.people.filter(p => (kind === 'fnf' ? p.status === 'disabled' : p.status === 'active') && p.userId !== d.me), [d, kind]);
  const [pid, setPid] = useState<number>(pool[0]?.userId ?? 0);
  const [amt, setAmt] = useState(kind === 'adjustment' ? 0.25 : 1); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [rid, setRid] = useState(() => crypto.randomUUID());
  const p = pool.find(x => x.userId === pid) ?? pool[0];
  if (!p) return <div className="card"><EmptyState title={kind === 'fnf' ? 'No one is waiting for an FnF payout' : 'No one to choose'} body={kind === 'fnf' ? 'Paid in FnF is for people whose login has stopped and who still have a balance.' : 'There’s no one on leave rules to change a balance for.'} /></div>;
  const bal = p.balance, held = p.held, av = p.available;
  const maxCash = Math.max(0, av);
  const signed = kind === 'adjustment' ? amt : kind === 'fnf' ? -Math.max(0, bal) : -amt;
  const base = kind === 'fnf' ? bal : av;
  const after = Math.round((base + signed) * 4) / 4;
  const over = kind === 'cash-out' && amt > maxCash;
  const ok = !!reason.trim() && amt !== 0 && !over && !(kind === 'fnf' && (bal <= 0 || held > 0)) && !(kind === 'cash-out' && amt <= 0);
  const label = { adjustment: 'Save adjustment', 'cash-out': 'Save cash-out', fnf: 'Record FnF payout' }[kind];
  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await api<{ name: string; payrollMonth: string; duplicate: boolean }>('/api/leave/adjustments', 'POST', { kind, userId: p.userId, amount: kind === 'fnf' ? undefined : amt, reason: reason.trim(), requestId: rid });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setReason(''); setRid(crypto.randomUUID());
    onSaved(`${{ adjustment: 'Adjustment', 'cash-out': 'Cash-out', fnf: 'FnF payout' }[kind]} saved for ${r.data.name}. Lands in ${pmShort(r.data.payrollMonth)} payroll.`);
  };
  const dayN = Number(d.today.slice(8, 10));
  return (
    <div className="hgrid">
      <div className="card col" style={{ gap: 18 }}>
        <Field label="Person" req help={kind === 'fnf' ? 'Only people whose login has stopped.' : 'You can’t choose yourself.'}>
          <select className="input" aria-label="Person" style={{ maxWidth: 420 }} value={p.userId} onChange={e => setPid(Number(e.target.value))}>{pool.map(x => <option key={x.userId} value={x.userId}>{x.name} · {roleLabel(x.role)}{x.tlName ? ` · ${x.tlName}’s team` : ''}</option>)}</select>
        </Field>
        {kind === 'fnf'
          ? <Field label="Amount"><div className="row" style={{ gap: 8 }}><span className="qd" style={{ fontSize: 20 }}>{q(Math.max(0, bal))}</span><span className="sm12 mut">Their whole remaining balance, so it ends at 0.</span></div></Field>
          : <Field label="Amount" req help={kind === 'adjustment' ? `Plus adds days, minus takes them away. It can go below ${q(d.negativeLimit)}.` : 'Up to their available balance. Days held for waiting requests can’t be cashed out.'}><AmountInput v={amt} set={setAmt} neg={kind === 'adjustment'} max={kind === 'cash-out' ? maxCash : null} /></Field>}
        {over && <Banner kind="error">{first(p.name)} has {q(maxCash)} available. {held ? `${q(held)} more is held for waiting requests and can’t be cashed out.` : ''}</Banner>}
        {kind === 'cash-out' && maxCash <= 0 && <Banner kind="error">{first(p.name)} has no available balance to cash out.</Banner>}
        {kind === 'fnf' && bal < 0 && <Banner kind="warn">{first(p.name)}’s balance is {q(bal)}. A negative balance at exit is left as it is and recovered in FnF. There’s nothing to record here.</Banner>}
        {kind === 'fnf' && held > 0 && <Banner kind="warn">{first(p.name)} has {q(held)} days held for waiting requests. Cancel or decide them first.</Banner>}
        <ReasonField v={reason} set={setReason} />
        <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>Preview</div>
          <PvRow k="Balance now"><QDays v={base} />{kind === 'fnf' && <span className="sm12 mut"> on statement.</span>}{kind !== 'fnf' && held > 0 && <span className="sm12 mut"> available · {q(held)} held for waiting requests</span>}</PvRow>
          <PvRow k={kind === 'adjustment' ? 'Adjustment' : kind === 'fnf' ? 'Paid in FnF' : 'Cash-out'}><span className="qd" style={{ color: signed > 0 ? 'var(--green-400)' : '#fff' }}>{signed > 0 ? '+' : ''}{q(signed)}</span></PvRow>
          <PvRow k="Balance after"><QDays v={after} size={18} />{after < d.negativeLimit && <span className="sm12" style={{ color: 'var(--orange-300)' }}> · below {q(d.negativeLimit)}. New leave will be LOP until it’s back above.</span>}</PvRow>
          <PvRow k="Payroll month"><PMTag k={d.payrollMonth} /> <span className="sm12 mut">{d.payrollRange}. Entered on {fd(d.today)}{dayN > 24 ? ', after the 24th' : ''}.</span></PvRow>
          {kind === 'fnf' && <PvRow k="In the payroll report">Marked “Paid in FnF”, so payroll doesn’t pay it again.</PvRow>}
          <PvRow k="Who sees it">{first(p.name)} sees this line and your reason in their Statement. No message is sent.</PvRow>
        </div>
        {err && <Banner kind="error">{err}</Banner>}
        <DlgFoot onClose={() => { setReason(''); setErr(null); }} ok={ok} busy={busy} label={label} onOk={submit} />
      </div>
      <div className="col" style={{ gap: 20 }}>
        <div className="card"><CardHead t="Person" />
          <div className="row" style={{ gap: 10 }}><Avatar name={p.name} /><div><div className="b14" style={{ fontWeight: 600 }}>{p.name}</div><div className="sm12 mut">{roleLabel(p.role)}{p.tlName ? ` · ${p.tlName}’s team` : ''}</div></div></div>
          <dl className="kv" style={{ gridTemplateColumns: '110px 1fr', marginTop: 12 }}><dt>Available</dt><dd><QDays v={av} /></dd><dt>Held</dt><dd><QDays v={held} /></dd></dl>
          <Link className="sm12" href={`/leave/statement?userId=${p.userId}`}>Open statement ›</Link></div>
        <div className="card"><CardHead t="Rules" />
          <div className="col sm12" style={{ gap: 6, color: '#e5e5e5' }}>
            {kind === 'adjustment' ? <><span>Entered in quarter days.</span><span>Never for yourself.</span><span>Goes into payroll by the date it’s entered, using the 24th cutoff.</span></>
              : kind === 'cash-out' ? <><span>Normally in December. Other months are exceptions.</span><span>Entered after 24 Dec, it goes into January payroll.</span><span>A wrong cash-out is fixed with an adjustment.</span></>
                : <><span>Records the payout of the remaining balance at exit.</span><span>A negative balance is left as it is.</span></>}
          </div></div>
      </div>
    </div>
  );
}

function RecentList({ rows }: { rows: Recent[] }) {
  if (!rows.length) return <div className="card"><EmptyState title="No adjustments or cash-outs yet" body="Every adjustment, cash-out and FnF payout shows here, with who made it." /></div>;
  const cols: Col<Recent & Record<string, unknown>>[] = [
    { key: 'at', label: 'Entered', w: 190, render: r => <span className="sm12">{whenIst(r.at, true)} IST</span> },
    { key: 'type', label: 'Type', w: 120, render: r => <span style={{ fontWeight: 600 }}>{r.type}</span> },
    { key: 'person', label: 'Person', w: 160 },
    { key: 'amount', label: 'Amount', r: true, w: 90, render: r => <span className="qd" style={{ color: r.amount > 0 ? 'var(--green-400)' : '#fff' }}>{r.amount > 0 ? '+' : ''}{q(r.amount)}</span> },
    { key: 'pm', label: 'Payroll month', w: 150, render: r => r.payrollMonth ? <PMTag k={r.payrollMonth} /> : <span className="mut">–</span> },
    { key: 'by', label: 'By', w: 170, render: r => <span className="sm12">{r.by}</span> },
    { key: 'reason', label: 'Reason', render: r => <span className="sm12 mut">{r.reason}</span> },
  ];
  return <DataTable columns={cols} rows={rows as (Recent & Record<string, unknown>)[]} foot={<><span>{rows.length} entries · newest first</span><span>Nothing is edited or deleted. Mistakes are fixed with a new entry.</span></>} />;
}

/** Adjustments and cash-outs (prototype page-adjust.jsx): change a balance by hand, record a cash-out or an FnF payout. */
export default function AdjustmentsScreen() {
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('adjustment'); const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<Data>('/api/leave/adjustments'); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const head = <PageHeader title="Adjustments and cash-outs" sub="Change a balance by hand, record a cash-out or an FnF payout. Every entry shows in the person’s Statement." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load adjustments" body={error} onRetry={load} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={5} /></div></div>;
  const tabs = [...(d.can?.adjust !== false ? [{ k: 'adjustment', label: 'Adjustment' }] : []), ...(d.can?.cashOut !== false ? [{ k: 'cash-out', label: 'Cash-out' }, { k: 'fnf', label: 'Paid in FnF' }] : []), { k: 'recent', label: 'Recent' }]; // Permissions: Adjust balances, Record cash-outs
  const cur = tabs.some(t => t.k === tab) ? tab : tabs[0].k;
  const saved = (m: string) => { flash(setToast, m, 3500); void load(); window.dispatchEvent(new Event(HRMS_CHANGED)); };
  return (
    <div className="page">
      {head}
      <div style={{ marginBottom: 20 }}><Tabs tabs={tabs} value={cur} onChange={setTab} /></div>
      {cur === 'recent' ? <RecentList rows={d.recent} /> : <AdjForm key={cur} kind={cur as Kind} d={d} onSaved={saved} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
