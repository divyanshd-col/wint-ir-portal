'use client';

import { useEffect, useMemo, useState } from 'react';

interface Row { name: string; role: string; logins: number; daysActive: number; lastLogin: string | null }
interface Payload { scope: 'all' | 'irs' | 'team'; days: number; rows: Row[] }

const SCOPE_LABEL = { all: 'Everyone in CX', irs: 'All CX IRs', team: 'Your team' } as const;
const ROLE_LABEL: Record<string, string> = { agent: 'IR Agent', tl: 'Team Lead', quality: 'QA Analyst', admin: 'Admin' };

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

function Card({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-gray-900 tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-gray-400">{sub}</p>}
    </div>
  );
}

export default function PortalUsageDashboard() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [role, setRole] = useState('');

  useEffect(() => {
    setError('');
    fetch(`/api/cx/portal-usage?days=${days}`, { cache: 'no-store' })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load portal usage.'); setData(j); })
      .catch(e => setError(e.message));
  }, [days]);

  const isAll = data?.scope === 'all';
  const rows = useMemo(() => (data?.rows ?? []).filter(r => !isAll || !role || r.role === role), [data, isAll, role]);

  const active = rows.filter(r => r.logins > 0);
  const logins = active.reduce((s, r) => s + r.logins, 0);

  function downloadCsv() {
    const head = ['Name', 'Role', `Logins (${days}d)`, `Days active (${days}d)`, 'Last login (IST)'];
    const lines = rows.map(r => [r.name, ROLE_LABEL[r.role] ?? r.role, r.logins, r.daysActive, r.lastLogin ? fmtWhen(r.lastLogin) : 'Never'].map(csvCell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head.map(csvCell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `portal-usage-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const select = 'rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-100 pb-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 tracking-tight">Portal Usage</h1>
          <p className="mt-1 text-sm text-gray-500">
            {data ? SCOPE_LABEL[data.scope] : 'Loading'} · sign-ins to the portal, not page views. A session lasts 8 hours.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAll && (
            <select aria-label="Role" className={select} value={role} onChange={e => setRole(e.target.value)}>
              <option value="">All roles</option>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )}
          <select aria-label="Period" className={select} value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
          <button onClick={downloadCsv} disabled={!rows.length} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40">
            Download CSV
          </button>
        </div>
      </div>

      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card label="Users" value={rows.length} />
            <Card label="Logged in" value={active.length} sub={rows.length ? `${Math.round((active.length / rows.length) * 100)}% of users` : undefined} />
            <Card label="Logins" value={logins} />
            <Card label="Used it 15+ days" value={rows.filter(r => r.daysActive >= 15).length} sub={days < 15 ? `Not possible in ${days} days` : undefined} />
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider border-b border-gray-100">
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3 text-right">Logins</th>
                  <th className="px-5 py-3 text-right" title={`Different days (IST) with at least one login, out of the last ${days}`}>Days active</th>
                  <th className="px-5 py-3">Last login (IST)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.name} className={`border-b border-gray-50 last:border-0 ${r.logins ? '' : 'text-gray-400'}`}>
                    <td className="px-5 py-2.5 font-medium text-gray-900">{r.name}</td>
                    <td className="px-5 py-2.5">{ROLE_LABEL[r.role] ?? r.role}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{r.logins}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{r.daysActive} / {days}</td>
                    <td className="px-5 py-2.5">{r.lastLogin ? fmtWhen(r.lastLogin) : 'Never'}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={5} className="px-5 py-8 text-center text-gray-400">No users to show.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
