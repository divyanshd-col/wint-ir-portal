'use client';

import { useState } from 'react';
import { Badge, ErrorText, Field, INPUT, type Tone } from './kit';

/** Shared by the CX and PCG user screens. */
export type UserStatus = 'active' | 'invited' | 'disabled';

const STATUS_TONE: Record<UserStatus, Tone> = { active: 'good', invited: 'warn', disabled: 'neutral' };
export const StatusBadge = ({ status }: { status: UserStatus }) => <Badge tone={STATUS_TONE[status]}>{status[0].toUpperCase() + status.slice(1)}</Badge>;

function initials(name: string, email: string): string {
  const src = name.trim() || email.split('@')[0] || '';
  const parts = src.split(/\s+/).filter(Boolean);
  return (parts.length >= 2 ? parts[0][0] + parts[1][0] : src.slice(0, 2) || '?').toUpperCase();
}

export function Person({ name, email, dormant, superAdmin }: { name: string; email: string; dormant?: boolean; superAdmin?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--qa-fill-light)] text-xs font-semibold text-[var(--qa-text-2)]">{initials(name, email)}</span>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 truncate font-medium">
          {name || <span className="font-normal italic text-[var(--qa-text-3)]">No name</span>}
          {superAdmin && <Badge>Super Admin</Badge>}
          {dormant && <Badge tone="warn" title="No login in 60+ days">Dormant</Badge>}
        </div>
        <div className="truncate text-xs text-[var(--qa-text-3)]">{email}</div>
      </div>
    </div>
  );
}

export function StatusFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select aria-label="Status" value={value} onChange={e => onChange(e.target.value)} className={INPUT}>
      <option value="all">All statuses</option>
      <option value="active">Active</option>
      <option value="invited">Invited</option>
      <option value="disabled">Disabled</option>
    </select>
  );
}

/** An admin sets someone else's password (at the foot of the Edit user dialogs). */
export function ResetPassword({ email }: { email: string }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const submit = async () => {
    setBusy(true); setError(''); setDone(false);
    try {
      const res = await fetch('/api/admin/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, newPassword: password }) });
      if (res.ok) { setDone(true); setPassword(''); } else setError((await res.json().catch(() => ({}))).error || 'Failed to reset password.');
    } catch { setError('Network error. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 border-t border-[var(--qa-border)] pt-4">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Reset password">
            <input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters" className={`${INPUT} w-full`} />
          </Field>
        </div>
        <button type="button" onClick={submit} disabled={busy || !password.trim()} className="ui-btn">{busy ? 'Saving…' : 'Set'}</button>
      </div>
      <ErrorText>{error}</ErrorText>
      {done && <p role="status" className="text-xs text-status-success-fg">Password updated.</p>}
    </div>
  );
}
