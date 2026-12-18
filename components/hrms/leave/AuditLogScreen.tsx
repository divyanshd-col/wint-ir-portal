'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button, CopyId, DataTable, EmptyState, ErrorState, Field, LoadingState, PageHeader, type Col } from '../ui';
import { api, whenIst } from './api';

interface Row { at: string; who: string; action: string; person: string | null; leaveId: string | null; detail: string; reason: string }
interface Data { rows: Row[]; total: number; actions: string[]; people: { id: number; name: string }[] }
const NONE = { p: '', a: '', from: '', lid: '' };

/** Audit log (prototype page-ops.jsx AuditLog): every action with who, when, the leave ID and the reason. Filters: person, action, date, leave ID. */
export default function AuditLogScreen() {
  const [f, setF] = useState(NONE);
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(true);
  const [opts, setOpts] = useState<{ actions: string[]; people: { id: number; name: string }[] }>({ actions: [], people: [] });
  const load = useCallback(async (flt: typeof NONE) => {
    const qs = new URLSearchParams(); if (flt.p) qs.set('person', flt.p); if (flt.a) qs.set('action', flt.a); if (flt.from) qs.set('from', flt.from); if (flt.lid.trim()) qs.set('leaveId', flt.lid.trim());
    const r = await api<Data>(`/api/leave/audit-log?${qs}`);
    if (r.ok) { setD(r.data); setError(null); setOpts(o => (o.actions.length ? o : { actions: r.data.actions, people: r.data.people })); } else setError(r.error);
    setLoading(false);
  }, []);
  useEffect(() => { const t = setTimeout(() => { void load(f); }, f.lid ? 250 : 0); return () => clearTimeout(t); }, [f, load]);
  const head = <PageHeader title="Audit log" sub="Every action, with who did it, when, the leave ID and the reason. Open to the Sr TL, the Manager and HR." />;
  if (error && !d) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load the audit log" body={error} onRetry={() => { setLoading(true); void load(f); }} /></div></div>;
  const filtered = !!(f.p || f.a || f.from || f.lid);
  const cols: Col<Row & Record<string, unknown>>[] = [
    // Date over time, as on the Statement, so the fixed columns leave room for Detail and Reason.
    { key: 'at', label: 'When', w: 150, render: r => { const w = whenIst(r.at, true).split(' · '); return <span className="sm12" style={{ whiteSpace: 'nowrap' }}><div>{w[0]}</div><div className="mut">{w[1]} IST</div></span>; } },
    { key: 'who', label: 'Who', w: 140, render: r => <span className="sm12">{r.who}</span> },
    { key: 'action', label: 'Action', w: 160, render: r => <span style={{ fontWeight: 600 }}>{r.action}</span> },
    { key: 'person', label: 'Person', w: 150, render: r => r.person ?? <span className="mut">–</span> },
    { key: 'leaveId', label: 'Leave ID', w: 120, render: r => r.leaveId ? <CopyId id={r.leaveId} /> : <span className="mut">–</span> },
    { key: 'detail', label: 'Detail', w: 220, render: r => <span className="sm12">{r.detail}</span> },
    { key: 'reason', label: 'Reason', render: r => r.reason ? <span className="sm12 mut">{r.reason}</span> : <span className="mut">–</span> },
  ];
  return (
    <div className="page">
      {head}
      <div className="row" style={{ gap: 12, marginBottom: 16, alignItems: 'flex-end' }}>
        <Field label="Person"><select className="input" aria-label="Person" style={{ width: 200 }} value={f.p} onChange={e => setF({ ...f, p: e.target.value })}><option value="">Everyone</option>{opts.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Action"><select className="input" aria-label="Action" style={{ width: 220 }} value={f.a} onChange={e => setF({ ...f, a: e.target.value })}><option value="">All actions</option>{opts.actions.map(a => <option key={a}>{a}</option>)}</select></Field>
        <Field label="From date"><input type="date" className="input" aria-label="From date" style={{ width: 170 }} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="Leave ID"><input className="input mono" aria-label="Leave ID" style={{ width: 150 }} placeholder="LV-" maxLength={20} value={f.lid} onChange={e => setF({ ...f, lid: e.target.value })} /></Field>
        {filtered && <Button kind="tertiary" size="sm" onClick={() => setF(NONE)}>Clear filters</Button>}
      </div>
      {loading || !d ? <div className="card flush"><LoadingState rows={8} /></div>
        : error ? <div className="card"><ErrorState title="Couldn’t load the audit log" body={error} onRetry={() => void load(f)} /></div>
          : !d.rows.length ? <div className="card"><EmptyState title="No actions match these filters" body="Try a different person, action, date or leave ID." action="Clear filters" onAction={() => setF(NONE)} /></div>
            : <DataTable columns={cols} rows={d.rows as (Row & Record<string, unknown>)[]} foot={<><span>{d.rows.length} of {d.total} actions · newest first</span><span>Times in IST</span></>} />}
    </div>
  );
}
