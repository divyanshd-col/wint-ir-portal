'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, ErrorState, LoadingState, PageHeader, QDays, cx, flash } from '../ui';
import { api } from './api';

interface Row {
  userId: number; name: string; email: string; role: string; lop: number; leaves: number; extra: number; holiday: number; cashOuts: number; fnf: number; adjustments: number;
  teamLast: string | null; orgLast: string | null; paidNotRostered: number; daysWorked: number | null;
}
interface Pull { at: string; atText: string; afterLock: boolean; by: string | null }
interface Item { key: string; label: string; range: string; state: 'open' | 'locked'; lockedAt: string; lockedAtText: string; pulled: boolean; missed: boolean }
interface Detail extends Item { pulls: Pull[]; total: number; sample: Row[]; reversals: number; sampleLimit: number }
interface Data { today: string; now: string; current: string; months: Item[]; detail: Detail }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const sdt = (iso: string) => { const d = new Date(iso + 'T00:00:00Z'); return `${WD[d.getUTCDay()]}, ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const COLS = ['Person', 'Role', 'LOP days', 'Leaves taken', 'Extra days', 'Holiday credits', 'Cash-outs', 'Balance adjustments', 'Exits', 'Days worked'];
const NOT_PULLED = { color: 'var(--orange-300)', boxShadow: 'inset 0 0 0 1px var(--orange-700)' } as const;
/** '2026-11' → 'Nov'. */
const shortMonth = (key: string) => MON[Number(key.slice(5, 7)) - 1];
/** An amount in a cell: blank (a dash) when nothing, the number otherwise. */
const Amt = ({ v, sign }: { v: number; sign?: boolean }) => (v === 0 ? <span className="mut">–</span> : <span className={cx('qd', v < 0 && 'neg')}>{sign && v > 0 ? '+' : ''}{q2(v)}</span>);
const q2 = (n: number) => (n < 0 ? '−' : '') + Math.abs(Math.round(n * 4) / 4).toFixed(2);

export default function PayrollScreen() {
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null); const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false);
  const pulling = useRef(false); // a double click builds one file, not two
  const load = useCallback(async (m: string | null) => {
    setLoading(true);
    const r = await api<Data>(`/api/leave/payroll${m ? `?month=${m}` : ''}`);
    setLoading(false);
    if (r.ok) { setD(r.data); setError(null); if (!m) setMonth(r.data.current); } else setError(r.error);
  }, []);
  useEffect(() => { queueMicrotask(() => { void load(null); }); }, [load]);

  const head = <PageHeader title="Payroll report" sub="Payroll months run from the 25th to the 24th. Each month locks at 11:59 pm IST on the 24th." />;
  if (error && !d) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t build the payroll report" body={error} onRetry={() => load(month)} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={6} /></div></div>;

  const M = d.detail; const name = M.label; const mon = shortMonth(M.key);
  const pick = (k: string) => { if (k === month || loading) return; setMonth(k); void load(k); };
  const pull = async () => {
    if (pulling.current) return;
    pulling.current = true; setBusy(true);
    try {
      const res = await fetch('/api/leave/payroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month: M.key }) });
      if (!res.ok) { const j = await res.json().catch(() => ({})); flash(setToast, (j as { error?: string }).error || 'Nothing was downloaded. Try again in a moment.', 4500); return; }
      const file = res.headers.get('X-File-Name') || `CX-payroll-${name.replace(' ', '-')}.xlsx`; const at = res.headers.get('X-Pulled-At');
      const blob = await res.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      const t = at ? new Date(new Date(at).getTime() + 330 * 60000) : null; const h = t ? t.getUTCHours() : 0;
      flash(setToast, `Downloaded ${file}${t ? ` (pulled ${sdt(t.toISOString().slice(0, 10))} · ${((h + 11) % 12) + 1}:${String(t.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'} IST)` : ''}`, 5000);
      void load(M.key);
    } catch { flash(setToast, 'Couldn’t reach the server. Nothing was downloaded.', 4500); }
    finally { pulling.current = false; setBusy(false); }
  };
  const only = M.pulls.length > 0 && !M.pulls.some(p => p.afterLock);

  return (
    <div className="page">
      {head}
      <div className="apgrid" style={{ gridTemplateColumns: '320px minmax(0,1fr)' }}>
        <div className="card flush aplist">
          {d.months.map(x => (
            <button key={x.key} className={cx('apli', x.key === M.key && 'on')} onClick={() => pick(x.key)} aria-current={x.key === M.key ? 'true' : undefined}>
              <div style={{ flex: 1 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <b className="b14" style={{ fontWeight: 600 }}>{x.label}</b>
                  {x.state === 'open' ? <span className="tag pm-open">Open</span> : x.missed ? <span className="tag" style={NOT_PULLED}>Not pulled</span> : <span className="tag pm-locked">Locked</span>}
                </div>
                <div className="sm12 mut">{x.range}</div>
              </div>
            </button>
          ))}
        </div>
        <div className="col" style={{ gap: 16, opacity: loading ? 0.6 : 1 }}>
          <div className="card col" style={{ gap: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div><div className="h2s">{name} payroll</div><div className="sm12 mut">{M.range}</div></div>
              <Button onClick={pull} disabled={busy || loading}>{busy ? 'Building the file…' : 'Get payroll report'}</Button>
            </div>
            {M.state === 'open'
              ? <Banner kind="info"><b>Open. It locks at 11:59 pm IST on {sdt(`${M.key}-24`)}.</b> A pull now shows the month so far. The file to send is the one you pull after the lock.</Banner>
              : M.missed
                ? <Banner kind="warn"><b>This month was locked on {M.lockedAtText} but never pulled{only ? ' after the lock' : ''}.</b> {only ? 'The pull before the lock only showed the month so far. ' : ''}It isn’t merged into a later month. Pull it now as its own file and send it.</Banner>
                : <Banner kind="ok"><b>Locked on {M.lockedAtText}.</b> Every item in it is marked “Sent in {mon} payroll”. Send the file pulled after the lock. You can pull it again any time.</Banner>}
            <dl className="kv" style={{ gridTemplateColumns: '160px 1fr' }}>
              <dt>Pulled</dt>
              <dd>{M.pulls.length ? M.pulls.map(p => <div key={p.at}>{p.atText}{!p.afterLock && M.state === 'locked' ? ' (before the lock, month so far)' : !p.afterLock ? ' (month so far)' : ''}{p.by ? ` · ${p.by}` : ''}</div>) : <span className="mut">Not pulled yet</span>}</dd>
              <dt>Later changes</dt>
              <dd>{M.state === 'open' ? (M.reversals ? `${M.reversals} reversal ${M.reversals === 1 ? 'item' : 'items'} from earlier months will be in this file.` : '–') : `Added to the next month as reversal items. This month’s file never changes.${M.reversals ? ` It carries ${M.reversals} reversal ${M.reversals === 1 ? 'item' : 'items'} from earlier months.` : ''}`}</dd>
            </dl>
          </div>
          <div className="card flush">
            <div style={{ padding: '16px 20px 8px' }}><span className="ov">What’s in the file · sample rows</span></div>
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl">
                <thead><tr>{COLS.map(c => <th key={c} className={['Person', 'Role', 'Exits'].includes(c) ? '' : 'r'}>{c}</th>)}</tr></thead>
                <tbody>
                  {M.sample.map(r => (
                    <tr key={r.userId}>
                      <td className="sm12" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{r.name}</td>
                      <td className="sm12">{r.role}</td>
                      <td className="r"><Amt v={r.lop} /></td>
                      <td className="r"><Amt v={r.leaves} /></td>
                      <td className="r"><Amt v={r.extra} /></td>
                      <td className="r"><Amt v={r.holiday} /></td>
                      <td className="r" style={r.fnf ? { whiteSpace: 'nowrap' } : undefined}>{r.fnf ? <span><span className="qd">{q2(r.fnf)}</span> (Paid in FnF)</span> : <Amt v={r.cashOuts} />}</td>
                      <td className="r"><Amt v={r.adjustments} sign /></td>
                      <td className="sm12">{r.teamLast ? <span style={{ whiteSpace: 'nowrap' }}>Team {sdt(r.teamLast)} · Org {sdt(r.orgLast ?? r.teamLast)}{r.paidNotRostered ? <div className="mut">{r.paidNotRostered} {r.paidNotRostered === 1 ? 'day' : 'days'} paid, not rostered</div> : null}</span> : <span className="mut">–</span>}</td>
                      <td className="r">{r.daysWorked === null ? <span className="mut">–</span> : <QDays v={r.daysWorked} />}</td>
                    </tr>
                  ))}
                  {!M.sample.length && <tr><td colSpan={COLS.length} className="sm12 mut" style={{ padding: 16 }}>No one is in this month’s file yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="tfoot">
              <span>One row per person{M.total > M.sample.length ? ` (showing ${M.sample.length} of ${M.total})` : M.total ? ` (${M.total})` : ''}. Days worked = rostered working days minus leave and LOP.</span>
              <span>Days between the two last days show separately as paid, not rostered</span>
            </div>
          </div>
        </div>
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
