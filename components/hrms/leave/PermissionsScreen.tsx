'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banner, ErrorState, LoadingState, PageHeader, Toggle, flash } from '../ui';
import { HRMS_CHANGED } from '../HrmsShell';
import { api } from './api';
import { LogTable, SaveDlg } from './ControlsScreen';

interface Cell { role: string; on: boolean; live: boolean; why: string | null }
interface Rule { key: string; title: string; note: string; cells: Cell[] }
interface Data { roles: { key: string; label: string }[]; rules: Rule[]; log: { at: string; who: string; what: string; old: string; new: string; reason: string }[] }
interface Pend { rule: Rule; cell: Cell; label: string }

/** Permissions (prototype page-controls.jsx, Page 14): who can do what per role. Each switch asks for a reason, is logged, and applies to requests decided from now. */
export default function PermissionsScreen() {
  const router = useRouter();
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [pend, setPend] = useState<Pend | null>(null); const [ok, setOk] = useState<string | null>(null); const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<Data>('/api/leave/permissions'); if (r.ok) { setD(r.data); setError(null); } else setError(r.error); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const head = <PageHeader title="Permissions" sub="Who can do what, per role. Only the Sr TL and the Manager can change these. Every change is logged." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load permissions" body={error === 'Forbidden' ? error : 'Something went wrong on our side. No permissions were changed. Try again in a moment.'} onRetry={load} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={6} /></div></div>;

  const save = async (reason: string): Promise<string | null> => {
    if (!pend) return null;
    const { rule, cell } = pend;
    const r = await api<{ what: string; moved: number }>('/api/leave/permissions', 'PUT', { rule: rule.key, role: cell.role, on: !cell.on, from: cell.on, reason });
    if (!r.ok) { if (r.status === 409) { setPend(null); setOk(null); await load(); flash(setToast, r.error, 4000); return null; } return r.error; }
    const who = pend.label;
    setPend(null);
    setOk(`${rule.title} is now ${!cell.on ? 'On' : 'Off'} for ${who}. It applies to requests decided from now.${r.data.moved ? ` ${r.data.moved} waiting request${r.data.moved === 1 ? '' : 's'} moved to whoever can now decide ${r.data.moved === 1 ? 'it' : 'them'}.` : ''}`);
    flash(setToast, 'Permission changed and logged.', 3000);
    await load(); window.dispatchEvent(new Event(HRMS_CHANGED));
    router.refresh(); // the menu follows the new permissions
    return null;
  };

  return (
    <div className="page">
      {head}
      {ok && <div style={{ marginBottom: 16 }}><Banner kind="ok"><b>Saved and logged.</b> {ok}</Banner></div>}
      <div className="card flush" style={{ marginBottom: 24 }}>
        <table className="tbl perm">
          <thead><tr><th>Permission</th>{d.roles.map(r => <th key={r.key} style={{ width: 84, textAlign: 'center' }}>{r.label}</th>)}</tr></thead>
          <tbody>
            {d.rules.map(rule => (
              <tr key={rule.key} data-rule={rule.key}>
                <td><div className="b14">{rule.title}</div>{rule.note && <div className="sm12 mut">{rule.note}</div>}</td>
                {rule.cells.map(c => {
                  const label = d.roles.find(r => r.key === c.role)?.label ?? c.role;
                  return (
                    <td key={c.role} style={{ textAlign: 'center' }} title={c.live ? undefined : c.why ?? undefined}>
                      <Toggle label={`${rule.title} for ${label}`} on={c.on} disabled={!c.live} onChange={() => { setOk(null); setPend({ rule, cell: c, label }); }} />
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr><td><div className="b14">Reset passwords</div><div className="sm12 mut">Not in the app. The developer does it.</div></td><td colSpan={d.roles.length} className="sm12 mut" style={{ textAlign: 'center' }}>–</td></tr>
          </tbody>
        </table>
        <div className="tfoot"><span>Nobody can use any of these on their own request.</span><span>The Manager’s leave rules don’t apply</span></div>
      </div>
      <div className="ov" style={{ marginBottom: 10 }}>Change log</div>
      <LogTable rows={d.log} emptyBody="Every change to Permissions is logged here, with who made it and why." />
      {pend && <SaveDlg title="Change permission" lines={[[`${pend.rule.title} · ${pend.label}`, pend.cell.on ? 'On' : 'Off', pend.cell.on ? 'Off' : 'On']]} warn={null} onClose={() => setPend(null)} onSave={save} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
