'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import TimeAgo from '../TimeAgo';
import { activeLead } from '@/lib/identity';
import SkillsManager from './SkillsManager';
import KeepAliveTab from '../KeepAliveTab';
import Modal from '@/components/shell/Modal';
import Skeleton from '@/components/shell/Skeleton';
import { Badge, ErrorText, Field, Group, INPUT, LINK, MUTED, RowMenu, SearchBox, Section, Segmented, Table, UnsavedBar } from './kit';
import { Person, ResetPassword, StatusBadge, StatusFilter } from './people';

interface User {
  userId?: number;
  email: string;
  username?: string;
  name?: string;
  agentName?: string;
  role: string;
  isAdmin?: boolean;
  status?: 'invited' | 'active' | 'disabled';
  lastLogin?: string | null;
  dormant?: boolean;
  platformDomain?: string;
  isSuperAdmin?: boolean;
}

type AgentAssignments = Record<string, { tl_name: string | null; qa_name: string | null }>;

interface UsersManagerProps {
  showToast: (msg: string) => void;
  /** Only a super admin can change someone's workspace. */
  isSuperAdmin?: boolean;
}

const ROLE_OPTIONS: [string, string][] = [
  ['agent', 'Agent'],
  ['tl', 'TL'],
  ['quality', 'Quality'],
  ['admin', 'Admin'],
];

const TABS = [
  ['users', 'Users'],
  ['teams', 'Teams'],
  ['qa', 'QA Dispositions'],
  ['skills', 'Skills & Permissions'],
] as const;

function roleLabel(role: string): string {
  return ROLE_OPTIONS.find(([v]) => v === role)?.[1] || role;
}

export default function UsersManager({ showToast, isSuperAdmin }: UsersManagerProps) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('users');

  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [agentAssignments, setAgentAssignments] = useState<AgentAssignments>({});
  const reloadUsers = useCallback(async () => {
    try {
      const [data, agents] = await Promise.all([
        fetch('/api/users?domain=cx').then(r => r.json()),
        fetch('/api/cx/admin/agents').then(r => (r.ok ? r.json() : [])).catch(() => []),
      ]);
      setUsers(Array.isArray(data) ? data : []);
      // Keyed by lowercase so lookups by portal agentName (which may differ in case) still work
      setAgentAssignments(Object.fromEntries((agents as { name: string; tl_name: string | null; qa_name: string | null }[]).map(a => [a.name.toLowerCase(), { tl_name: a.tl_name, qa_name: a.qa_name }])));
    } catch { showToast('Failed to load users'); } finally { setLoadingUsers(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- showToast is a new function on every render of the parent
  }, []);
  useEffect(() => { queueMicrotask(() => { void reloadUsers(); }); }, [reloadUsers]);

  // ── QA disposition config (owned here — powers the QA Dispositions tab) ───────
  const [qaMap, setQaMap] = useState<{ email: string; dispositions: string[] }[]>([]);
  const [availableDispositions, setAvailableDispositions] = useState<string[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);

  useEffect(() => {
    fetch('/api/cx/qa/disposition-config')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) { setQaMap(d.map ?? []); setAvailableDispositions(d.availableDispositions ?? []); } })
      .catch(() => {})
      .finally(() => setLoadingConfig(false));
  }, []);

  const tlOptions = users.filter(u => u.role === 'tl' && u.status !== 'disabled');
  const tlNames = tlOptions.map(t => t.agentName || '').filter(Boolean);
  const qaOptions = users.filter(u => u.role === 'quality');

  // ══════════════════════════════════════════════════════════════════════════
  // USERS tab
  // ══════════════════════════════════════════════════════════════════════════
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter(u => {
      const role = u.role || (u.isAdmin ? 'admin' : 'agent');
      const status = u.status || 'active';
      const matchesSearch = !q || u.email.toLowerCase().includes(q) || (u.agentName || u.name || '').toLowerCase().includes(q);
      return matchesSearch
        && (roleFilter === 'all' || role === roleFilter)
        && (statusFilter === 'all' || status === statusFilter);
    });
  }, [users, search, roleFilter, statusFilter]);

  // Invite modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState('agent');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');

  const resetInviteForm = () => {
    setInviteEmail(''); setInviteName(''); setInviteRole('agent'); setInviteError('');
  };

  const submitInvite = async () => {
    if (!inviteEmail.trim() || !inviteName.trim()) return;
    setInviting(true);
    setInviteError('');
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inviteEmail.trim(), name: inviteName.trim(), role: inviteRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setInviteError(data.error || 'Failed to create user.'); return; }
      await reloadUsers();
      setInviteOpen(false);
      resetInviteForm();
      showToast(data.emailed ? 'Invite sent' : 'User created. Email not sent, use Resend');
    } catch {
      setInviteError('Network error. Try again.');
    } finally { setInviting(false); }
  };

  // Edit panel (name / email / role / reset password)
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState('agent');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  const openEdit = (u: User) => {
    setEditUser(u);
    setEditName(u.agentName || u.name || '');
    setEditEmail(u.email);
    setEditRole(u.role || (u.isAdmin ? 'admin' : 'agent'));
    setEditError('');
  };

  const saveEdit = async () => {
    if (!editUser?.userId) return;
    const name = editName.trim();
    const email = editEmail.trim().toLowerCase();
    if (!name) { setEditError('Name cannot be empty.'); return; }
    if (!email.endsWith('@wintwealth.com')) { setEditError('Email must be a @wintwealth.com address.'); return; }
    setSavingEdit(true);
    setEditError('');
    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: editUser.userId, name, email, role: editRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setEditError(data.error || 'Failed to update user.'); return; }
      setEditUser(null);
      await reloadUsers();
      const emailChanged = email !== editUser.email.toLowerCase();
      showToast(emailChanged ? 'User updated. Any pending invite link was invalidated' : 'User updated');
    } catch {
      setEditError('Network error. Try again.');
    } finally { setSavingEdit(false); }
  };

  const setStatus = async (userId: number | undefined, status: 'active' | 'disabled') => {
    if (userId == null) return;
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, status }),
    });
    if (res.ok) {
      setUsers(prev => prev.map(u => (u.userId === userId ? { ...u, status } : u)));
      showToast(status === 'disabled' ? 'User disabled' : 'User reactivated');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Failed');
    }
  };

  const moveToPcg = async (u: User) => {
    if (u.userId == null) return;
    if (!confirm(`Move ${u.agentName || u.email} to PCG? Their CX team lead is cleared and they leave this list.`)) return;
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: u.userId, platformDomain: 'pcg' }),
    });
    if (res.ok) {
      setUsers(prev => prev.filter(x => x.userId !== u.userId));
      showToast('Moved to PCG. Set their lead in the PCG workspace and ask them to sign in again.');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Failed');
    }
  };

  const resendInvite = async (userId: number | undefined) => {
    if (userId == null) return;
    const res = await fetch('/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, action: 'resend' }),
    });
    const data = await res.json().catch(() => ({}));
    showToast(res.ok && data.emailed ? 'Invite resent' : (data.error || 'Failed to resend'));
  };

  // ══════════════════════════════════════════════════════════════════════════
  // TEAMS tab — map each agent to a Team Lead / QA reviewer
  // ══════════════════════════════════════════════════════════════════════════
  const [teamSearch, setTeamSearch] = useState('');
  const [pendingAssignments, setPendingAssignments] = useState<Record<string, { tl_name?: string | null; qa_name?: string | null }>>({});
  const [savingAssignments, setSavingAssignments] = useState(false);

  const teamMembers = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    return users.filter(u => {
      if (!u.agentName) return false;
      return !q || u.email.toLowerCase().includes(q) || u.agentName.toLowerCase().includes(q);
    });
  }, [users, teamSearch]);

  // A saved lead who has left, been disabled or is no longer a TL.
  const savedLead = (u: User) => agentAssignments[(u.agentName || '').toLowerCase()]?.tl_name || '';
  const hasInactiveLead = (u: User) => u.status !== 'disabled' && !!savedLead(u) && !activeLead(savedLead(u), tlNames);
  const inactiveLeadCount = users.filter(u => u.agentName && hasInactiveLead(u)).length;

  const setAssignment = (agentName: string, field: 'tl_name' | 'qa_name', value: string) => {
    setPendingAssignments(prev => ({ ...prev, [agentName]: { ...prev[agentName], [field]: value || null } }));
  };

  const saveAssignments = async () => {
    const entries = Object.entries(pendingAssignments);
    if (!entries.length) return;
    setSavingAssignments(true);
    let failed = 0;
    await Promise.all(entries.map(async ([agentName, changes]) => {
      const res = await fetch('/api/cx/admin/agents', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_name: agentName, ...changes }),
      });
      if (res.ok) {
        const key = agentName.toLowerCase();
        setAgentAssignments(prev => ({
          ...prev,
          [key]: {
            // null means cleared, so test for the key rather than using ??
            tl_name: 'tl_name' in changes ? changes.tl_name ?? null : prev[key]?.tl_name ?? null,
            qa_name: 'qa_name' in changes ? changes.qa_name ?? null : prev[key]?.qa_name ?? null,
          },
        }));
      } else { failed++; }
    }));
    setPendingAssignments({});
    setSavingAssignments(false);
    showToast(failed ? `Saved with ${failed} error(s)` : 'Assignments saved');
  };

  // ══════════════════════════════════════════════════════════════════════════
  // QA DISPOSITIONS tab — map dispositions to a QA analyst
  // ══════════════════════════════════════════════════════════════════════════
  const [editingQA, setEditingQA] = useState<string | null>(null);
  const [editingDispositions, setEditingDispositions] = useState<string[]>([]);
  const [savingQA, setSavingQA] = useState(false);
  const [newQAEmail, setNewQAEmail] = useState('');

  const toggleEditingDisposition = (d: string) =>
    setEditingDispositions(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d]));

  const openQAEditor = (email: string) => {
    const existing = qaMap.find(e => e.email.toLowerCase() === email.toLowerCase());
    setEditingQA(email);
    setEditingDispositions(existing?.dispositions ?? []);
  };

  const saveQAAssignment = async (email: string, dispositions: string[]) => {
    setSavingQA(true);
    try {
      const res = await fetch('/api/cx/qa/disposition-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, dispositions }),
      });
      if (res.ok) {
        const data = await res.json();
        setQaMap(data.map ?? []);
        setEditingQA(null);
        showToast('Dispositions saved');
      }
    } finally { setSavingQA(false); }
  };

  const roleSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={e => onChange(e.target.value)} className={`${INPUT} w-full`}>
      {ROLE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const picker = (email: string) => (
    <DispositionPicker
      email={email} available={availableDispositions} selected={editingDispositions} onToggle={toggleEditingDisposition}
      onSave={() => saveQAAssignment(email, editingDispositions)} onCancel={() => setEditingQA(null)} saving={savingQA}
    />
  );

  return (
    <Section
      title="Users & Permissions" sub="Manage members, teams, and QA disposition routing."
      action={tab === 'users' && <button type="button" onClick={() => { resetInviteForm(); setInviteOpen(true); }} className="ui-btn ui-btn-primary">Invite user</button>}
    >
      <Segmented label="Users & Permissions" options={TABS} value={tab} onChange={setTab} />

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <SearchBox value={search} onChange={setSearch} placeholder="Search by name or email" />
            <select aria-label="Role" value={roleFilter} onChange={e => setRoleFilter(e.target.value)} className={INPUT}>
              <option value="all">All roles</option>
              {ROLE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <StatusFilter value={statusFilter} onChange={setStatusFilter} />
          </div>
          <Table cols={['User', 'Role', 'Status', 'Last active', '']} empty={filteredUsers.length === 0 && (loadingUsers ? <Skeleton label="Loading users" /> : 'No users match your filters.')}>
            {filteredUsers.map(u => {
              const status = u.status || 'active';
              return (
                <tr key={u.email}>
                  <td><Person name={u.agentName || u.name || ''} email={u.email} dormant={u.dormant} /></td>
                  <td>{roleLabel(u.role || (u.isAdmin ? 'admin' : 'agent'))}</td>
                  <td><StatusBadge status={status} /></td>
                  <td className="whitespace-nowrap text-[var(--qa-text-2)]">{u.lastLogin ? <TimeAgo ts={u.lastLogin} /> : '—'}</td>
                  <td className="text-right">
                    <RowMenu label={`Actions for ${u.agentName || u.email}`} items={[
                      { label: 'Edit', onClick: () => openEdit(u) },
                      ...(status === 'invited' ? [{ label: 'Resend invite', onClick: () => { void resendInvite(u.userId); } }] : []),
                      ...(isSuperAdmin && !u.isSuperAdmin ? [{ label: 'Move to PCG', onClick: () => { void moveToPcg(u); } }] : []),
                      status === 'disabled'
                        ? { label: 'Reactivate', onClick: () => { void setStatus(u.userId, 'active'); } }
                        : { label: 'Disable', danger: true, onClick: () => { void setStatus(u.userId, 'disabled'); } },
                    ]} />
                  </td>
                </tr>
              );
            })}
          </Table>
          <p className={MUTED}>{filteredUsers.length} of {users.length} users</p>
        </div>
      )}

      {tab === 'teams' && (
        <div className="space-y-4">
          <div className="flex sm:max-w-sm"><SearchBox value={teamSearch} onChange={setTeamSearch} placeholder="Search members" /></div>
          {inactiveLeadCount > 0 && (
            <p className="rounded-xl bg-[var(--fail-soft)] px-4 py-3 text-sm text-[var(--fail)]">
              {inactiveLeadCount === 1 ? '1 member is' : `${inactiveLeadCount} members are`} under a lead who isn&apos;t active. Pick a new lead for them.
            </p>
          )}
          <Table cols={['Member', 'Team lead', 'QA']} empty={teamMembers.length === 0 && (loadingUsers ? <Skeleton label="Loading users" /> : 'No members with a Name set. Add a Name to a user to map them to a team.')}>
            {[...teamMembers].sort((a, b) => Number(hasInactiveLead(b)) - Number(hasInactiveLead(a))).map(u => {
              const agentName = u.agentName!;
              const key = agentName.toLowerCase();
              const pending = pendingAssignments[agentName];
              const savedTl = agentAssignments[key]?.tl_name || '';
              const savedQa = agentAssignments[key]?.qa_name || '';
              const matchedTl = savedTl ? activeLead(savedTl, tlNames) : undefined;
              const tlVal = pending?.tl_name !== undefined ? (pending.tl_name || '') : (matchedTl ?? savedTl);
              const inactive = hasInactiveLead(u);
              const qaVal = pending?.qa_name !== undefined ? (pending.qa_name || '') : savedQa;
              const tlDirty = pending?.tl_name !== undefined && (pending.tl_name || '') !== savedTl;
              const qaDirty = pending?.qa_name !== undefined && (pending.qa_name || '') !== savedQa;
              return (
                <tr key={u.email}>
                  <td><Person name={agentName} email={u.email} /></td>
                  <td>
                    <select aria-label={`Team lead of ${agentName}`} value={tlVal} onChange={e => setAssignment(agentName, 'tl_name', e.target.value)}
                      className={`${INPUT} w-52 ${tlDirty ? '!border-accent' : inactive ? '!border-[var(--fail)]' : ''}`}>
                      <option value="">—</option>
                      {/* Keeps a saved lead visible when they are no longer in the list */}
                      {savedTl && !matchedTl && <option value={savedTl}>{savedTl} (inactive)</option>}
                      {tlOptions.map(t => <option key={t.email} value={t.agentName || ''}>{t.agentName || t.email}</option>)}
                    </select>
                  </td>
                  <td>
                    <select aria-label={`QA of ${agentName}`} value={qaVal} onChange={e => setAssignment(agentName, 'qa_name', e.target.value)} className={`${INPUT} w-40 ${qaDirty ? '!border-accent' : ''}`}>
                      <option value="">—</option>
                      {qaOptions.map(q => <option key={q.email} value={q.agentName || ''}>{q.agentName || q.email}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </Table>
          <UnsavedBar count={Object.keys(pendingAssignments).length} saving={savingAssignments} onSave={saveAssignments} onDiscard={() => setPendingAssignments({})} />
        </div>
      )}

      {tab === 'qa' && (
        <Group title="QA dispositions" sub="Map each QA analyst to the dispositions they are responsible for scoring.">
          <div className="space-y-4 pt-4">
            <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (!newQAEmail.trim()) return; openQAEditor(newQAEmail.trim()); setNewQAEmail(''); }}>
              <input type="email" list="qa-user-emails" aria-label="QA analyst email" value={newQAEmail} onChange={e => setNewQAEmail(e.target.value)} placeholder="qa@wintwealth.com" className={`${INPUT} w-72 max-w-full`} />
              <datalist id="qa-user-emails">{qaOptions.map(q => <option key={q.email} value={q.email} />)}</datalist>
              <button type="submit" disabled={!newQAEmail.trim()} className="ui-btn ui-btn-primary">Add or edit</button>
            </form>

            {/* Editor for a QA not yet in the map */}
            {editingQA && !qaMap.some(e => e.email === editingQA) && <div className="rounded-xl border border-[var(--qa-border)] p-4">{picker(editingQA)}</div>}

            <Table cols={['QA analyst', 'Assigned dispositions', '']} empty={loadingConfig ? <Skeleton /> : qaMap.length === 0 && 'No QA assignments yet. Enter an email above to get started.'}>
              {qaMap.map(entry => (editingQA === entry.email ? (
                <tr key={entry.email}><td colSpan={3}>{picker(entry.email)}</td></tr>
              ) : (
                <tr key={entry.email}>
                  <td className="align-top">{entry.email}</td>
                  <td className="align-top">
                    {entry.dispositions.length === 0 ? <span className={MUTED}>None assigned</span> : <div className="flex flex-wrap gap-1.5">{entry.dispositions.map(d => <Badge key={d}>{d}</Badge>)}</div>}
                  </td>
                  <td className="text-right align-top"><button type="button" onClick={() => openQAEditor(entry.email)} className={LINK} aria-label={`Edit ${entry.email}`}>Edit</button></td>
                </tr>
              )))}
            </Table>
          </div>
        </Group>
      )}

      <KeepAliveTab active={tab === 'skills'}>
        <SkillsManager showToast={showToast} />
      </KeepAliveTab>

      {inviteOpen && (
        <Modal title="Invite user" sub="Creates the account and emails a single-use signup link (valid 15 days)." busy={inviting} onClose={() => setInviteOpen(false)}>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submitInvite(); }}>
            <Field label="Email">
              <input type="email" required value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="name@wintwealth.com" className={`${INPUT} w-full`} />
            </Field>
            <Field label="Name (must match Robylon exactly)" hint="Their calls and chats are matched on this name. Enter it exactly as the source system sends it.">
              <input type="text" required value={inviteName} onChange={e => setInviteName(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Role">{roleSelect(inviteRole, setInviteRole)}</Field>
            <ErrorText>{inviteError}</ErrorText>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setInviteOpen(false)} disabled={inviting} className="ui-btn">Cancel</button>
              <button type="submit" disabled={inviting || !inviteEmail.trim() || !inviteName.trim()} className="ui-btn ui-btn-primary">{inviting ? 'Sending…' : 'Send invite'}</button>
            </div>
          </form>
        </Modal>
      )}

      {editUser && (
        <Modal title="Edit user" sub={editUser.email} busy={savingEdit} onClose={() => setEditUser(null)}>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void saveEdit(); }}>
            <Field label="Name (must match Robylon exactly)" hint="Changing this re-links their call and chat attribution to the new name.">
              <input type="text" required value={editName} onChange={e => setEditName(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Email" hint={editUser.status === 'invited' && 'This user hasn’t signed up yet. Changing the email invalidates their current invite link. Use Resend afterward.'}>
              <input type="email" required value={editEmail} onChange={e => setEditEmail(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Role">{roleSelect(editRole, setEditRole)}</Field>
            <ErrorText>{editError}</ErrorText>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditUser(null)} disabled={savingEdit} className="ui-btn">Cancel</button>
              <button type="submit" disabled={savingEdit || !editName.trim() || !editEmail.trim()} className="ui-btn ui-btn-primary">{savingEdit ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
          <ResetPassword email={editUser.email} />
        </Modal>
      )}
    </Section>
  );
}

function DispositionPicker({ email, available, selected, onToggle, onSave, onCancel, saving }: {
  email: string; available: string[]; selected: string[]; onToggle: (d: string) => void; onSave: () => void; onCancel: () => void; saving: boolean;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm font-medium">Dispositions for {email}</p>
      {available.length === 0 ? <p className={MUTED}>No dispositions available yet.</p> : (
        <div className="grid max-h-64 grid-cols-1 gap-x-6 gap-y-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {available.map(d => (
            <label key={d} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.includes(d)} onChange={() => onToggle(d)} className="h-3.5 w-3.5 accent-accent" />
              <span className="truncate" title={d}>{d}</span>
            </label>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button type="button" onClick={onSave} disabled={saving} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onCancel} className="ui-btn">Cancel</button>
        <span className={MUTED}>{selected.length} selected</span>
      </div>
    </div>
  );
}
