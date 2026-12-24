'use client';

import { useState } from 'react';
import { Field, Group, INPUT, Section } from './kit';

interface SecuritySectionProps {
  onSuccess?: () => void;
}

/** The form alone: also opened as a dialog from the account menu. */
export function ChangePassword({ onSuccess }: SecuritySectionProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const changePassword = async () => {
    setPasswordMsg(null);
    if (!currentPassword) {
      setPasswordMsg({ ok: false, text: 'Please enter your current password' });
      return;
    }
    if (!newPassword) {
      setPasswordMsg({ ok: false, text: 'Please enter a new password' });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordMsg({ ok: false, text: 'Password must be at least 8 characters' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ ok: false, text: 'New passwords do not match' });
      return;
    }
    setChangingPassword(true);
    try {
      const res = await fetch('/api/users/me/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        setPasswordMsg({ ok: true, text: 'Password updated successfully' });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        onSuccess?.();
      } else {
        setPasswordMsg({ ok: false, text: data.error || 'Failed to update password' });
      }
    } catch {
      setPasswordMsg({ ok: false, text: 'Network error. Try again.' });
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <form className="max-w-sm space-y-4" onSubmit={e => { e.preventDefault(); void changePassword(); }}>
      <Field label="Current password">
        <input type="password" autoComplete="current-password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} className={`${INPUT} w-full`} />
      </Field>
      <Field label="New password" hint="At least 8 characters">
        <input type="password" autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)} className={`${INPUT} w-full`} />
      </Field>
      <Field label="Confirm new password">
        <input type="password" autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className={`${INPUT} w-full`} />
      </Field>
      {passwordMsg && <p role="alert" className={`text-xs ${passwordMsg.ok ? 'text-status-success-fg' : 'text-[var(--fail)]'}`}>{passwordMsg.text}</p>}
      <button type="submit" disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword} className="ui-btn ui-btn-primary">
        {changingPassword ? 'Saving…' : 'Update password'}
      </button>
    </form>
  );
}

export default function SecuritySection({ onSuccess }: SecuritySectionProps) {
  return (
    <Section title="Security">
      <Group title="Password"><div className="pt-4"><ChangePassword onSuccess={onSuccess} /></div></Group>
    </Section>
  );
}
