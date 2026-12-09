'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, CopyId, EmptyState, ErrorState, LoadingState, PageHeader, Tabs, cx } from '../ui';
import { HRMS_CHANGED } from '../HrmsShell';
import { api, whenIst } from './api';

interface Item { id: number; created_at: string; text: string; leave_id: string | null; read_at: string | null; needs_ack: boolean; acked_at: string | null; kind: string | null }
interface Data { items: Item[]; unread: number }
const link = (n: Item): { href: string; label: string } | null =>
  n.kind === 'credit_alert' ? { href: '/leave/credit-status', label: 'Credit status ›' }
    : n.leave_id ? (/waiting for you|waiting for a decision|sent .* for a decision/i.test(n.text) ? { href: '/leave/approvals', label: 'Open in Approvals ›' } : { href: `/leave/requests?req=${n.leave_id}`, label: 'View request ›' }) : null;

function Row({ n, onOkay, onRetry, busy }: { n: Item; onOkay: (n: Item) => void; onRetry: () => void; busy: boolean }) {
  const unread = !n.read_at; const l = link(n);
  return (
    <div className={cx('nrow', unread && 'unread')}>
      <span className={cx('ndot', !unread && 'read')} aria-label={unread ? 'Unread' : 'Read'} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="b14" style={{ fontWeight: unread ? 600 : 400 }}>{n.text}</div>
        <div className="row sm12 mut" style={{ gap: 10, marginTop: 4 }}><span>{whenIst(n.created_at, true)} IST</span>{n.leave_id && <CopyId id={n.leave_id} />}</div>
        {n.needs_ack && !n.acked_at && <div style={{ marginTop: 10 }}><Button kind="secondary" size="sm" onClick={() => onOkay(n)}>Okay</Button></div>}
        {n.kind === 'credit_alert' && !n.acked_at && <div style={{ marginTop: 10 }}><Button kind="secondary" size="sm" disabled={busy} onClick={onRetry}>Retry</Button></div>}
        {n.acked_at && <div className="sm12" style={{ color: 'var(--green-400)', marginTop: 6 }}>{n.kind === 'credit_alert' ? 'Resolved.' : 'You acknowledged this.'}</div>}
      </div>
      {l && <Link className="b14" style={{ whiteSpace: 'nowrap' }} href={l.href}>{l.label}</Link>}
    </div>
  );
}

/** Notifications (prototype page-notifs.jsx): the full page. The bell panel is in the top bar. */
export default function NotificationsScreen() {
  const [d, setD] = useState<Data | null>(null); const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState('all'); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await fetch('/api/notifications?limit=200').then(async x => ({ ok: x.ok, j: await x.json().catch(() => ({})) })).catch(() => ({ ok: false, j: {} })); if (r.ok) { setD(r.j as Data); setError(null); } else setError('Something went wrong on our side. Try again in a moment.'); }, []);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const changed = () => { void load(); window.dispatchEvent(new Event(HRMS_CHANGED)); };
  const markAll = async () => { await api('/api/notifications', 'POST', { action: 'read_all' }); changed(); };
  const okay = async (n: Item) => { await api(`/api/notifications/${n.id}`, 'POST'); changed(); };
  const retry = async () => { setBusy(true); const r = await api('/api/leave/credit-status/retry', 'POST'); setBusy(false); setToast(r.ok ? 'Retry done. Only the missing credits were added, nobody is credited twice.' : r.error); setTimeout(() => setToast(null), 3500); changed(); };
  const head = <PageHeader title="Notifications" sub="The same messages also come to you on Slack from the HRMS bot." />;
  if (error) return <div className="page">{head}<div className="card"><ErrorState title="Couldn’t load your notifications" body={error} onRetry={load} /></div></div>;
  if (!d) return <div className="page">{head}<div className="card flush"><LoadingState rows={5} /></div></div>;
  const list = d.items.filter(n => f === 'all' || !n.read_at);
  return (
    <div className="page">
      {head}
      <div className="card flush" style={{ maxWidth: 880 }}>
        <div className="row" style={{ justifyContent: 'space-between', padding: '0 20px', borderBottom: '1px solid var(--hair)' }}>
          <Tabs tabs={[{ k: 'all', label: 'All' }, { k: 'unread', label: 'Unread', count: d.unread }]} value={f} onChange={setF} />
          <Button kind="tertiary" size="sm" disabled={!d.unread} onClick={markAll}>Mark all as read</Button>
        </div>
        {!list.length ? <EmptyState title={f === 'unread' ? 'No unread notifications' : 'You’re all caught up'} body="New messages about your requests show here and on Slack." />
          : list.map(n => <Row key={n.id} n={n} onOkay={okay} onRetry={retry} busy={busy} />)}
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
