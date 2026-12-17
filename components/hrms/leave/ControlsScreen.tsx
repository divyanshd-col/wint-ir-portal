'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, DataTable, EmptyState, ErrorState, LoadingState, PageHeader, Tabs, Toggle, cx, fd, q, type Col, flash } from '../ui';
import { DlgShell, PvRow, ReasonField, DlgFoot } from '../dlg';
import { HRMS_CHANGED } from '../HrmsShell';
import { api, whenIst } from './api';
import { addDaysIso, sdtIso } from './format';

interface LimitCell { role: 'agent' | 'tl'; weekday: number; half: 'first' | 'second'; value: number }
interface Data {
  settings: Record<string, number | null>; routing: { agent: { before: 'tl' | 'admin'; after: 'admin' | 'tl' } }; limits: LimitCell[];
  holidays: { day: string; name: string; rostered: number; credited: boolean; creditedOn: string | null }[];
  credit: { note: string | null; status: string | null }; log: { at: string; who: string; what: string; old: string; new: string; reason: string }[];
}
const TABS = [{ k: 'leave', label: 'Leave' }, { k: 'holidays', label: 'Holidays' }, { k: 'rules', label: 'Notice, thresholds, limits' }, { k: 'routing', label: 'Approval routing' }, { k: 'limits', label: 'Daily limits' }, { k: 'log', label: 'Change log' }];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
type Num = number | '';

function NumIn({ v, set, w = 90, step = 1, suffix, label }: { v: Num; set: (n: Num) => void; w?: number; step?: number; suffix?: string; label: string }) {
  return <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><input type="number" aria-label={label} className="input" style={{ width: w }} step={step} value={v} onChange={e => set(e.target.value === '' ? '' : Number(e.target.value))} />{suffix && <span className="sm12 mut">{suffix}</span>}</div>;
}
const CtrlRow = ({ k, help, children }: { k: string; help?: string; children: React.ReactNode }) => <div className="ctrlrow"><div><div className="b14" style={{ fontWeight: 600 }}>{k}</div>{help && <div className="sm12 mut">{help}</div>}</div><div>{children}</div></div>;
const SaveBar = ({ dirty, onSave, onReset }: { dirty: boolean; onSave: () => void; onReset: () => void }) => dirty ? <div className="savebar"><span className="b14">You have unsaved changes.</span><span className="spacer" /><Button kind="secondary" size="sm" onClick={onReset}>Discard</Button><Button size="sm" onClick={onSave}>Save changes</Button></div> : null;

/** The prototype's save dialog: what changes (old → new), a warning where one applies, and a reason. */
export function SaveDlg({ title, lines, warn, onClose, onSave }: { title: string; lines: [string, string, string][]; warn?: string | null; onClose: () => void; onSave: (reason: string) => Promise<string | null> }) {
  const [r, setR] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); const e = await onSave(r.trim()); setBusy(false); if (e) setErr(e); };
  return (
    <DlgShell title={title} onClose={onClose}>
      <div className="pv">{lines.map((l, i) => <PvRow key={i} k={l[0]}><span className="mut">{l[1]}</span> → <b>{l[2]}</b></PvRow>)}</div>
      {warn && <Banner kind="warn">{warn}</Banner>}
      <ReasonField v={r} set={setR} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!r.trim()} busy={busy} label={warn ? 'Okay, save' : 'Save'} onOk={go} />
    </DlgShell>
  );
}

type SaveFn = (body: Record<string, unknown>, reason: string) => Promise<string | null>;

function LeaveTab({ d, today, save }: { d: Data; today: string; save: SaveFn }) {
  const y0 = d.settings.yearly_leave_count, n0 = d.settings.negative_limit;
  const [y, setY] = useState<Num>(y0 ?? ''); const [n, setN] = useState<Num>(n0 ?? ''); const [dlg, setDlg] = useState(false);
  const dirty = (y !== (y0 ?? '') || n !== (n0 ?? '')) && y !== '' && n !== '';
  const lines: [string, string, string][] = [];
  if (y !== '' && y !== y0) lines.push(['Yearly leave count', y0 === null ? 'Not set' : `${y0} days (${q(y0 / 12)} a month)`, `${y} days (${q(y / 12)} a month)`]);
  if (n !== '' && n !== n0) lines.push(['Negative balance limit', n0 === null ? 'Not set' : q(n0), q(n)]);
  const month = `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`;
  const warn = [y !== '' && y !== y0 ? `The new yearly count applies from this month (${month}). Earlier months stay as they were. Monthly credit becomes ${y} ÷ 12 = ${q(y / 12)}.` : null, n !== '' && n !== n0 ? 'The new negative limit applies to new requests only. Existing balances aren’t touched.' : null].filter(Boolean).join(' ');
  const credit = d.credit.note ? /(\d+ \w+, \d+ of \d+ credited)/.exec(d.credit.note)?.[1] ?? null : null;
  return (
    <>
      <div className="card flush">
        <CtrlRow k="Yearly leave count" help="Divided by 12 and credited on the 1st of every month. The same for every role."><NumIn label="Yearly leave count" v={y} set={setY} step={0.25} suffix={y === '' ? 'days · not set' : `days · ${q(y / 12)} a month`} /></CtrlRow>
        <CtrlRow k="Negative balance limit" help="How far below zero a balance can go. Beyond it, extra days are LOP."><NumIn label="Negative balance limit" v={n} set={setN} step={0.25} suffix="days" /></CtrlRow>
        <CtrlRow k="Credit status" help="Last monthly and holiday credit runs."><div className="row" style={{ gap: 10 }}><span className="b14">{credit ?? 'No check has run yet'}</span><Link className="b14" href="/leave/credit-status">Credit status ›</Link></div></CtrlRow>
      </div>
      <SaveBar dirty={dirty} onSave={() => setDlg(true)} onReset={() => { setY(y0 ?? ''); setN(n0 ?? ''); }} />
      {dlg && dirty && <SaveDlg title="Save leave settings" lines={lines} warn={warn} onClose={() => setDlg(false)} onSave={r => save({ settings: { ...(y !== y0 ? { yearly_leave_count: y } : {}), ...(n !== n0 ? { negative_limit: n } : {}) }, base: { yearly_leave_count: y0, negative_limit: n0 } }, r)} />}
    </>
  );
}

interface Preview { day: string; rostered: number; past: boolean; credits: number; reversed: number; below: string[]; exists: boolean }
function usePreview(day: string) {
  const [p, setP] = useState<Preview | null>(null);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { queueMicrotask(() => setP(null)); return; }
    let dead = false; const t = setTimeout(async () => { const r = await api<Preview>(`/api/leave/controls/holidays?day=${day}`); if (!dead) setP(r.ok ? r.data : null); }, 200);
    return () => { dead = true; clearTimeout(t); };
  }, [day]);
  return p;
}

function AddHoliday({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [day, setDay] = useState(''); const [name, setName] = useState(''); const [r, setR] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const p = usePreview(day);
  const go = async () => { setBusy(true); setErr(null); const x = await api('/api/leave/controls/holidays', 'POST', { day, name, reason: r.trim() }); setBusy(false); if (!x.ok) return setErr(x.error); onDone('Holiday added and logged.'); };
  return (
    <DlgShell title="Add holiday" onClose={onClose}>
      <div className="grid2" style={{ gap: 12 }}>
        <div className="field"><label>Date<span className="req">*</span></label><input type="date" className="input" aria-label="Date" value={day} onChange={e => setDay(e.target.value)} /></div>
        <div className="field"><label>Name<span className="req">*</span></label><input className="input" aria-label="Name" value={name} maxLength={120} onChange={e => setName(e.target.value)} /></div>
      </div>
      {p && <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>Credits it will add</div>
        <PvRow k="People rostered">{p.rostered} people work on {fd(day)}</PvRow>
        <PvRow k="Credit">{p.past ? <>+1 each (+0.5 on a half day) <b>added when you save</b>, as the date has passed</> : <>+1 each (+0.5 on a half day) at 12:00 am IST on {fd(addDaysIso(day, 1))}</>}</PvRow>
        <PvRow k="Full-day leave or week-off">Nothing</PvRow>
        {p.exists && <Banner kind="warn">This date is already a holiday.</Banner>}</div>}
      <ReasonField v={r} set={setR} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!(r.trim() && name.trim() && day)} busy={busy} label="Add holiday" onOk={go} />
    </DlgShell>
  );
}

function DelHoliday({ h, onClose, onDone }: { h: Data['holidays'][number]; onClose: () => void; onDone: (msg: string) => void }) {
  const [r, setR] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const p = usePreview(h.day);
  const go = async () => { setBusy(true); setErr(null); const x = await api('/api/leave/controls/holidays', 'DELETE', { day: h.day, reason: r.trim() }); setBusy(false); if (!x.ok) return setErr(x.error); onDone('Holiday deleted and logged.'); };
  return (
    <DlgShell title="Delete holiday" onClose={onClose}>
      <div className="b14">{fd(h.day)} · {h.name}</div>
      <div className="pv"><div className="ov" style={{ marginBottom: 4 }}>Credits it will take back</div>
        {!p ? <div className="b14 mut" style={{ padding: '8px 0' }}>Checking the credits…</div> : p.reversed > 0 ? <>
          <PvRow k="Reversed">{p.reversed} holiday credits, −1 each (−0.5 for half days)</PvRow>
          <PvRow k="Below the limit">Reversed anyway, even if it takes someone below the limit.{p.below.length ? ` ${p.below.length} will go below: ${p.below.join(', ')}.` : ' No one goes below.'}</PvRow></> : <PvRow k="Reversed">None. The credit hasn’t run yet.</PvRow>}
      </div>
      <ReasonField v={r} set={setR} />
      {err && <Banner kind="error">{err}</Banner>}
      <DlgFoot onClose={onClose} ok={!!r.trim()} busy={busy} label="Delete holiday" onOk={go} />
    </DlgShell>
  );
}

function HolidaysTab({ d, today, onChanged }: { d: Data; today: string; onChanged: (msg: string) => void }) {
  const [dlg, setDlg] = useState<{ add?: true; del?: Data['holidays'][number] } | null>(null);
  const cols: Col<Data['holidays'][number] & Record<string, unknown>>[] = [
    { key: 'day', label: 'Date', w: 220, render: h => <b style={{ fontWeight: 600 }}>{fd(h.day)}</b> },
    { key: 'name', label: 'Holiday', render: h => h.name },
    { key: 'rostered', label: 'Rostered that day', w: 180, render: h => <span className="sm12">{h.rostered} people</span> },
    { key: 'credit', label: 'Credit', w: 260, render: h => h.day < today ? (h.credited ? <span className="sm12">Credited {sdtIso(addDaysIso(h.day, 1))}, 12:00 am IST</span> : <span className="sm12 mut">Not credited yet</span>) : <span className="sm12 mut">Runs {sdtIso(addDaysIso(h.day, 1))}, 12:00 am IST</span> },
    { key: 'x', label: '', w: 90, render: h => <Button kind="tertiary" size="sm" onClick={() => setDlg({ del: h })}>Delete</Button> },
  ];
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 12 }}><Button size="sm" onClick={() => setDlg({ add: true })}>Add holiday</Button></div>
      {d.holidays.length === 0 ? <div className="card"><EmptyState title="No holidays yet" body="Add the company holidays here. Everyone rostered on a holiday gets an extra day." /></div>
        : <DataTable columns={cols} rows={d.holidays as (Data['holidays'][number] & Record<string, unknown>)[]} foot={<><span>A holiday uses that weekday’s daily limit</span><span>On a week-off, it isn’t credited automatically</span></>} />}
      {dlg?.add && <AddHoliday onClose={() => setDlg(null)} onDone={m => { setDlg(null); onChanged(m); }} />}
      {dlg?.del && <DelHoliday h={dlg.del} onClose={() => setDlg(null)} onDone={m => { setDlg(null); onChanged(m); }} />}
    </>
  );
}

const RULE_KEYS = ['notice_band_1_length', 'notice_band_1_days', 'notice_band_2_length', 'notice_band_2_days', 'notice_band_3_days', 'threshold_1', 'threshold_2', 'threshold_3', 'max_length', 'reminder_days'] as const;
const RULE_N: Record<string, string> = { notice_band_1_length: '{band 1 length}', notice_band_1_days: '{band 1 notice}', notice_band_2_length: '{band 2 length}', notice_band_2_days: '{band 2 notice}', notice_band_3_days: '{band 3 notice}', threshold_1: '{threshold 1}', threshold_2: '{threshold 2}', threshold_3: '{threshold 3}', max_length: '{maximum length}', reminder_days: '{reminder days}' };
function RulesTab({ d, save }: { d: Data; save: SaveFn }) {
  const init = useMemo(() => Object.fromEntries(RULE_KEYS.map(k => [k, d.settings[k] ?? ''])) as Record<string, Num>, [d]);
  const [v, setV] = useState<Record<string, Num>>(init); const [dlg, setDlg] = useState(false);
  const u = (k: string) => (x: Num) => setV({ ...v, [k]: x });
  const changed = RULE_KEYS.filter(k => v[k] !== init[k] && v[k] !== '');
  const dirty = changed.length > 0;
  return (
    <>
      <div className="card flush">
        <div style={{ padding: '16px 20px 4px' }} className="ov">Notice bands</div>
        <CtrlRow k="Band 1" help="A half day uses this band."><div className="row" style={{ gap: 8 }}><span className="sm12">Up to</span><NumIn label="Band 1 length" v={v.notice_band_1_length} set={u('notice_band_1_length')} w={70} suffix="days away ·" /><NumIn label="Band 1 notice" v={v.notice_band_1_days} set={u('notice_band_1_days')} w={70} suffix="days notice" /></div></CtrlRow>
        <CtrlRow k="Band 2"><div className="row" style={{ gap: 8 }}><span className="sm12">Up to</span><NumIn label="Band 2 length" v={v.notice_band_2_length} set={u('notice_band_2_length')} w={70} suffix="days away ·" /><NumIn label="Band 2 notice" v={v.notice_band_2_days} set={u('notice_band_2_days')} w={70} suffix="days notice" /></div></CtrlRow>
        <CtrlRow k="Band 3"><div className="row" style={{ gap: 8 }}><span className="sm12">More than {v.notice_band_2_length} days away ·</span><NumIn label="Band 3 notice" v={v.notice_band_3_days} set={u('notice_band_3_days')} w={70} suffix="days notice" /></div></CtrlRow>
        <div style={{ padding: '16px 20px 4px' }} className="ov">Thresholds</div>
        <CtrlRow k="Threshold 1" help="Above this many days away, the TL decides instead of the system."><NumIn label="Threshold 1" v={v.threshold_1} set={u('threshold_1')} suffix="days" /></CtrlRow>
        <CtrlRow k="Threshold 2" help="Above this, only an admin (the Sr TL or Manager) can approve."><NumIn label="Threshold 2" v={v.threshold_2} set={u('threshold_2')} suffix="days" /></CtrlRow>
        <CtrlRow k="Threshold 3" help="Above this, only the Manager can approve. Saved now; it starts to apply when the Sr TL and the Manager are separate roles."><NumIn label="Threshold 3" v={v.threshold_3} set={u('threshold_3')} suffix="days" /></CtrlRow>
        <CtrlRow k="Maximum length" help="Above this, the request is auto-rejected and can be sent up to the Manager."><NumIn label="Maximum length" v={v.max_length} set={u('max_length')} suffix="days" /></CtrlRow>
        <CtrlRow k="Reminder days" help="Calendar days a request can wait before a reminder, and before it moves up a level."><NumIn label="Reminder days" v={v.reminder_days} set={u('reminder_days')} suffix="calendar days" /></CtrlRow>
        <CtrlRow k="5-minute window" help="Fixed. Not a setting."><span className="b14 mut">5 minutes</span></CtrlRow>
      </div>
      <div className="sm12 mut" style={{ marginTop: 10 }}>Thresholds and limits apply as they stand when a request is decided.</div>
      <SaveBar dirty={dirty} onSave={() => setDlg(true)} onReset={() => setV(init)} />
      {dlg && <SaveDlg title="Save rules" lines={changed.map(k => [RULE_N[k], String(init[k] === '' ? 'Not set' : init[k]), String(v[k])])} warn="These apply to requests decided from now. Requests already decided don’t change."
        onClose={() => setDlg(false)} onSave={r => save({ settings: Object.fromEntries(changed.map(k => [k, v[k]])), base: Object.fromEntries(changed.map(k => [k, d.settings[k]])) }, r)} />}
    </>
  );
}

const OPT: Record<string, string> = { tl: 'TL, or an admin', admin: 'Admin only' };
function RoutingTab({ d, save }: { d: Data; save: SaveFn }) {
  const a0 = d.routing.agent; const [a, setA] = useState(a0); const [dlg, setDlg] = useState(false);
  const dirty = a.before !== a0.before || a.after !== a0.after;
  const lines: [string, string, string][] = [];
  if (a.before !== a0.before) lines.push(['Agent, before the date', OPT[a0.before], OPT[a.before]]);
  if (a.after !== a0.after) lines.push(['Agent, after the date', OPT[a0.after], OPT[a.after]]);
  const fixed = <span className="sm12 mut">Admin only</span>;
  return (
    <>
      <div className="card flush">
        <table className="tbl"><thead><tr><th>Role</th><th style={{ width: 160 }}>Reports to</th><th style={{ width: 260 }}>Leave approved by, before the date</th><th style={{ width: 260 }}>After the leave date</th></tr></thead>
          <tbody>
            <tr><td style={{ fontWeight: 600 }}>Agent</td><td className="sm12">TL</td>
              <td><select className="input sm" aria-label="Agent, before the date" value={a.before} onChange={e => setA({ ...a, before: e.target.value as 'tl' | 'admin' })}><option value="tl">{OPT.tl}</option><option value="admin">{OPT.admin}</option></select></td>
              <td><select className="input sm" aria-label="Agent, after the date" value={a.after} onChange={e => setA({ ...a, after: e.target.value as 'admin' | 'tl' })}><option value="admin">{OPT.admin}</option><option value="tl">{OPT.tl}</option></select></td></tr>
            <tr><td style={{ fontWeight: 600 }}>TL</td><td className="sm12">Admin</td><td>{fixed}</td><td>{fixed}</td></tr>
            <tr><td style={{ fontWeight: 600 }}>Quality</td><td className="sm12">Admin</td><td>{fixed}</td><td>{fixed}</td></tr>
            <tr><td style={{ fontWeight: 600 }}>Admin</td><td className="sm12 mut">–</td><td colSpan={2} className="sm12 mut">Leave policy doesn’t apply. The Manager is the super admin.</td></tr>
          </tbody></table>
        <div className="tfoot"><span>“After the leave date” includes the leave day itself. When two rules apply, the stricter one wins.</span><span>Nobody acts on their own request</span></div>
      </div>
      <SaveBar dirty={dirty} onSave={() => setDlg(true)} onReset={() => setA(a0)} />
      {dlg && <SaveDlg title="Save approval routing" lines={lines} warn="Waiting requests follow the new routing from now." onClose={() => setDlg(false)} onSave={r => save({ routing: { agent: a }, base: { routing: a0 } }, r)} />}
    </>
  );
}

const DAYN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WK = [1, 2, 3, 4, 5, 6, 0]; // the screen starts on Monday, the data on Sunday
function LimitsTab({ d, save }: { d: Data; save: SaveFn }) {
  const get = useCallback((role: string, weekday: number, half: string) => d.limits.find(l => l.role === role && l.weekday === weekday && l.half === half)?.value ?? 0, [d]);
  const [v, setV] = useState<Record<string, Num>>({}); const [dlg, setDlg] = useState(false);
  const key = (role: string, wk: number, half: string) => `${role}|${wk}|${half}`;
  const val = (role: string, wk: number, half: string): Num => v[key(role, wk, half)] ?? get(role, wk, half);
  const changes = (['agent', 'tl'] as const).flatMap(role => WK.flatMap((wk, i) => (['first', 'second'] as const).map(half => ({ role, wk, half, i, old: get(role, wk, half), now: val(role, wk, half) })))).filter(c => c.now !== '' && c.now !== c.old);
  const lower = changes.some(c => (c.now as number) < c.old);
  return (
    <>
      <div className="card flush">
        <table className="tbl lim"><thead><tr><th style={{ width: 150 }}>Role</th><th style={{ width: 90 }}>Half</th>{DAYN.map(x => <th key={x} className="r">{x}</th>)}</tr></thead>
          <tbody>
            {(['agent', 'tl'] as const).map(role => (['first', 'second'] as const).map((half, j) => (
              <tr key={role + half}>{j === 0 && <td rowSpan={2} style={{ fontWeight: 600 }}>{role === 'agent' ? 'Agents' : 'TLs'}</td>}<td className="sm12 mut">{j ? 'Second' : 'First'}</td>
                {WK.map((wk, i) => <td key={i} className="r"><input type="number" min={0} aria-label={`${role === 'agent' ? 'Agents' : 'TLs'}, ${DAYN[i]}, ${half} half`} className={cx('input sm', val(role, wk, half) !== get(role, wk, half) && 'chg')} style={{ width: 58, textAlign: 'right' }} value={val(role, wk, half)} onChange={e => setV({ ...v, [key(role, wk, half)]: e.target.value === '' ? '' : Number(e.target.value) })} /></td>)}</tr>)))}
            {['Sr TL', 'Quality', 'HR'].map(r => <tr key={r}><td style={{ fontWeight: 600 }}>{r}</td><td colSpan={8}><div className="row" style={{ gap: 10 }}><Toggle label={`${r} daily limit`} on={false} disabled onChange={() => undefined} /><span className="sm12 mut">Off for now</span></div></td></tr>)}
          </tbody></table>
        <div className="tfoot"><span>Per half day, whole CX team. A public holiday uses that weekday’s limit.</span><span>Counts waiting and approved leave, LOP included</span></div>
      </div>
      <SaveBar dirty={changes.length > 0} onSave={() => setDlg(true)} onReset={() => setV({})} />
      {dlg && changes.length > 0 && <SaveDlg title="Save daily limits" lines={changes.map(c => [`${c.role === 'agent' ? 'Agent' : 'TL'} · ${DAYN[c.i]}, ${c.half} half`, String(c.old), String(c.now)])}
        warn={lower ? 'A lower daily limit doesn’t touch leave already applied. Approved leave stays. New requests are rejected until the count drops below the new limit.' : null}
        onClose={() => setDlg(false)} onSave={async r => { const e = await save({ limits: changes.map(c => ({ role: c.role, weekday: c.wk, half: c.half, value: c.now })), base: { limits: Object.fromEntries(changes.map(c => [`${c.role}|${c.wk}|${c.half}`, c.old])) } }, r); if (!e) setV({}); return e; }} />}
    </>
  );
}

export function LogTable({ rows, emptyBody = 'Every change to Controls is logged here, with who made it and why.' }: { rows: Data['log']; emptyBody?: string }) {
  const cols: Col<Data['log'][number] & Record<string, unknown>>[] = [
    { key: 'at', label: 'When', w: 190, render: r => <span className="sm12">{whenIst(r.at, true)} IST</span> },
    { key: 'who', label: 'Who', w: 190, render: r => <span className="sm12">{r.who}</span> },
    { key: 'what', label: 'What', render: r => <span style={{ fontWeight: 600 }}>{r.what}</span> },
    { key: 'old', label: 'Old value', w: 180, render: r => <span className="sm12 mut">{r.old}</span> },
    { key: 'new', label: 'New value', w: 220, render: r => <span className="sm12">{r.new}</span> },
    { key: 'reason', label: 'Reason', w: 220, render: r => <span className="sm12 mut">{r.reason}</span> },
  ];
  if (!rows.length) return <div className="card"><EmptyState title="No changes yet" body={emptyBody} /></div>;
  return <DataTable columns={cols} rows={rows as (Data['log'][number] & Record<string, unknown>)[]} foot={<><span>{rows.length} {rows.length === 1 ? 'change' : 'changes'} · newest first</span><span>Every change is logged</span></>} />;
}

/** Controls (prototype page-controls.jsx): settings, holidays, rules, routing, daily limits and the change log, each with a warning and a reason before it saves. */
export default function ControlsScreen() {
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('leave'); const [toast, setToast] = useState<string | null>(null); const [today, setToday] = useState('');
  const load = useCallback(async () => { const r = await api<Data>('/api/leave/controls'); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); void api<{ today: string }>('/api/leave/me').then(m => { if (m.ok) setToday(m.data.today); }); }); }, [load]);
  const say = (m: string) => { flash(setToast, m, 3000); };
  const save: SaveFn = async (body, reason) => { const r = await api('/api/leave/controls', 'PUT', { ...body, reason }); if (!r.ok) return r.error; say('Saved and logged.'); await load(); window.dispatchEvent(new Event(HRMS_CHANGED)); return null; };
  const head = <PageHeader title="Controls" sub="Every setting in one place. Changes are made by HR, the Sr TL and the Manager, need a reason, and go into the change log." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load Controls" body={error} onRetry={load} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={5} /></div></div>;
  const tdy = today || new Date().toISOString().slice(0, 10);
  return (
    <div className="page">
      {head}
      <div style={{ marginBottom: 20 }}><Tabs tabs={TABS} value={tab} onChange={setTab} /></div>
      {tab === 'leave' && <LeaveTab key={JSON.stringify(d.settings)} d={d} today={tdy} save={save} />}
      {tab === 'holidays' && <HolidaysTab d={d} today={tdy} onChanged={m => { say(m); void load(); }} />}
      {tab === 'rules' && <RulesTab key={JSON.stringify(d.settings)} d={d} save={save} />}
      {tab === 'routing' && <RoutingTab key={JSON.stringify(d.routing)} d={d} save={save} />}
      {tab === 'limits' && <LimitsTab key={JSON.stringify(d.limits)} d={d} save={save} />}
      {tab === 'log' && <LogTable rows={d.log} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
