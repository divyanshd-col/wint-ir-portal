'use client';

import { useEffect, useMemo, useState } from 'react';
import TimeAgo from '../TimeAgo';
import Modal from '@/components/shell/Modal';
import Skeleton from '@/components/shell/Skeleton';
import { ErrorText, Field, Group, INPUT, MUTED, RowMenu, SearchBox, Section, Segmented, Table, UnsavedBar } from './kit';
import { Person, ResetPassword, StatusBadge, StatusFilter } from './people';

interface PcgUser {
  userId: number;
  email: string;
  name: string;
  role: 'agent' | 'tl' | 'quality' | 'admin';
  status: 'invited' | 'active' | 'disabled';
  isAdmin: boolean;
  isSuperAdmin: boolean;
  platformDomain: string;
  tlName: string;
  lastLogin?: string | null;
  createdAt?: string;
  dormant?: boolean;
}

interface PcgUsersManagerProps {
  showToast: (msg: string) => void;
  isSuperAdmin?: boolean;
}

const ROLE_OPTIONS: [string, string][] = [
  ['agent', 'Agent (RM)'],
  ['tl', 'Team Lead'],
  ['admin', 'Admin'],
];

const roleLabel = (role: string) => ROLE_OPTIONS.find(([v]) => v === role)?.[1] ?? role;

const TABS = [['users', 'Users'], ['teams', 'Teams']] as const;

export default function PcgUsersManager({ showToast, isSuperAdmin = false }: PcgUsersManagerProps) {
  const [tab, setTab] = useState<'users' | 'teams'>('users');

  // ── PCG Users State ────────────────────────────────────────────────────────
  const [users, setUsers] = useState<PcgUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // ── Team Leads & Assignments State ─────────────────────────────────────────
  const [teamSearch, setTeamSearch] = useState('');
  const [pendingAssignments, setPendingAssignments] = useState<Record<string, string>>({});
  const [pendingTlAssignments, setPendingTlAssignments] = useState<Record<string, string>>({});
  const [savedTlAdminMap, setSavedTlAdminMap] = useState<Record<string, string>>({});
  const [savingAssignments, setSavingAssignments] = useState(false);

  // Dynamic Team Leads derived from users who have role === 'tl'
  const tlOptions = useMemo(() => {
    return users.filter((u) => u.role === 'tl' && u.status !== 'disabled');
  }, [users]);

  // Dynamic PCG Admins derived from users with role === 'admin' or isAdmin or isSuperAdmin
  const adminOptions = useMemo(() => {
    const list = users.filter(
      (u) => (u.role === 'admin' || u.isAdmin || u.isSuperAdmin) && u.status !== 'disabled'
    );
    const set = new Set<string>();
    list.forEach((u) => {
      if (u.name?.trim()) set.add(u.name.trim());
    });
    // Ensure Aahan and ID are always present as standard PCG Admin choices
    let hasAahan = false;
    for (const name of set) {
      if (name.toLowerCase().includes('aahan')) hasAahan = true;
    }
    if (!hasAahan) set.add('Aahan');
    let hasId = false;
    for (const name of set) {
      if (name.toLowerCase() === 'id') hasId = true;
    }
    if (!hasId) set.add('ID');
    return Array.from(set).sort();
  }, [users]);

  // ── Invite Modal State ─────────────────────────────────────────────────────
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'agent' | 'tl' | 'admin'>('agent');
  const [inviteTl, setInviteTl] = useState('');
  const [inviteSuperAdmin, setInviteSuperAdmin] = useState(false);
  const [inviteDomainBoth, setInviteDomainBoth] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');

  // ── Edit Modal State ───────────────────────────────────────────────────────
  const [editUser, setEditUser] = useState<PcgUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<'agent' | 'tl' | 'quality' | 'admin'>('agent');
  const [editTl, setEditTl] = useState('');
  const [editSuperAdmin, setEditSuperAdmin] = useState(false);
  const [editPlatformDomain, setEditPlatformDomain] = useState('pcg');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // ── Fetch Users & Teams ────────────────────────────────────────────────────
  const loadData = async () => {
    setLoadingUsers(true);
    try {
      const [usersRes, teamsRes] = await Promise.all([
        fetch('/api/pcg/admin/users').then((r) => r.json()).catch(() => ({})),
        fetch('/api/pcg/admin/teams').then((r) => r.json()).catch(() => ({})),
      ]);
      if (usersRes.users) {
        setUsers(usersRes.users);
      }
      if (teamsRes.pcgTlAdminAssignments) {
        setSavedTlAdminMap(teamsRes.pcgTlAdminAssignments);
      }
    } catch (err: any) {
      console.error('[PcgUsersManager] failed to load:', err);
      showToast('Failed to load PCG users');
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const resetInviteForm = () => {
    setInviteName('');
    setInviteEmail('');
    setInviteRole('agent');
    setInviteTl('');
    setInviteSuperAdmin(false);
    setInviteDomainBoth(false);
    setInviteError('');
  };

  // Filtered Users List
  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const matchesSearch =
        !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
      const matchesRole = roleFilter === 'all' || u.role === roleFilter;
      const matchesStatus = statusFilter === 'all' || u.status === statusFilter;
      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [users, search, roleFilter, statusFilter]);

  // Filtered Team Members (RMs)
  const rms = useMemo(() => {
    return users.filter((u) => u.role === 'agent');
  }, [users]);

  const filteredRms = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    return rms.filter(
      (u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [rms, teamSearch]);

  const filteredTls = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    return tlOptions.filter(
      (u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [tlOptions, teamSearch]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const submitInvite = async () => {
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setInviteError('Please provide both name and email.');
      return;
    }
    if (!inviteEmail.toLowerCase().endsWith('@wintwealth.com')) {
      setInviteError('Email must be an @wintwealth.com address.');
      return;
    }

    setInviting(true);
    setInviteError('');
    try {
      const res = await fetch('/api/pcg/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: inviteName.trim(),
          email: inviteEmail.trim().toLowerCase(),
          role: inviteRole,
          tlName: inviteRole === 'agent' ? inviteTl : undefined,
          isSuperAdmin: isSuperAdmin && inviteSuperAdmin,
          platformDomain: isSuperAdmin && inviteDomainBoth ? 'both' : 'pcg',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setInviteError(data.error || 'Failed to create user.');
        return;
      }

      await loadData();
      setInviteOpen(false);
      resetInviteForm();
      showToast(data.emailed ? 'Invite sent' : 'User created. Email not sent, use Resend');
    } catch {
      setInviteError('Network error. Try again.');
    } finally {
      setInviting(false);
    }
  };

  const openEditModal = (u: PcgUser) => {
    setEditUser(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditRole(u.role);
    setEditTl(u.tlName || '');
    setEditSuperAdmin(Boolean(u.isSuperAdmin));
    setEditPlatformDomain(u.platformDomain || 'pcg');
    setEditError('');
  };

  const saveUserEdit = async () => {
    if (!editUser) return;
    const name = editName.trim();
    const email = editEmail.trim().toLowerCase();
    if (!name) {
      setEditError('Name cannot be empty.');
      return;
    }
    if (!email.endsWith('@wintwealth.com')) {
      setEditError('Email must be a @wintwealth.com address.');
      return;
    }

    setSavingEdit(true);
    setEditError('');
    try {
      const payload: any = {
        userId: editUser.userId,
        name,
        email,
        role: editRole,
        tlName: editRole === 'agent' ? editTl : undefined,
      };
      if (isSuperAdmin) {
        payload.isSuperAdmin = editSuperAdmin;
        payload.platformDomain = editPlatformDomain;
      }

      const res = await fetch('/api/pcg/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError(data.error || 'Failed to update user.');
        return;
      }

      setEditUser(null);
      await loadData();
      showToast('User updated');
    } catch {
      setEditError('Network error. Try again.');
    } finally {
      setSavingEdit(false);
    }
  };

  const toggleUserStatus = async (user: PcgUser) => {
    const newStatus = user.status === 'active' ? 'disabled' : 'active';
    try {
      const res = await fetch('/api/pcg/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.userId, status: newStatus }),
      });
      if (res.ok) {
        setUsers((prev) =>
          prev.map((u) => (u.userId === user.userId ? { ...u, status: newStatus } : u))
        );
        showToast(newStatus === 'disabled' ? 'User disabled' : 'User reactivated');
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'Failed');
      }
    } catch {
      showToast('Network error');
    }
  };

  const resendInvite = async (user: PcgUser) => {
    try {
      const res = await fetch('/api/pcg/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.userId, action: 'resend' }),
      });
      const data = await res.json().catch(() => ({}));
      showToast(res.ok && data.emailed ? 'Invite resent' : data.error || 'Failed to resend');
    } catch {
      showToast('Network error');
    }
  };

  const saveTeamAssignments = async () => {
    const rmEntries = Object.entries(pendingAssignments);
    const tlEntries = Object.entries(pendingTlAssignments);
    if (!rmEntries.length && !tlEntries.length) return;
    setSavingAssignments(true);
    try {
      const res = await fetch('/api/pcg/admin/teams', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignments: pendingAssignments,
          tlAdminAssignments: pendingTlAssignments,
        }),
      });
      if (res.ok) {
        setPendingAssignments({});
        setPendingTlAssignments({});
        await loadData();
        showToast('Assignments saved');
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'Failed to save assignments');
      }
    } catch {
      showToast('Network error saving assignments');
    } finally {
      setSavingAssignments(false);
    }
  };

  const roleSelect = <T extends string>(value: T, onChange: (v: T) => void) => (
    <select value={value} onChange={e => onChange(e.target.value as T)} className={`${INPUT} w-full`}>
      {ROLE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  const leadSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={e => onChange(e.target.value)} className={`${INPUT} w-full`}>
      <option value="">Unassigned</option>
      {tlOptions.map(tl => <option key={tl.userId} value={tl.name}>{tl.name}</option>)}
    </select>
  );
  const check = (label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-accent" />
      {label}
    </label>
  );

  return (
    <Section
      title="Users & Permissions" sub="Manage members, teams, and RM assignments."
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
          <Table cols={['User', 'Role', 'Team lead', 'Status', 'Last active', '']} empty={filteredUsers.length === 0 && (loadingUsers ? <Skeleton label="Loading users" /> : 'No users match your filters.')}>
            {filteredUsers.map(u => {
              const status = u.status || 'active';
              return (
                <tr key={u.email}>
                  <td><Person name={u.name} email={u.email} dormant={u.dormant} superAdmin={u.isSuperAdmin} /></td>
                  <td>{roleLabel(u.role || 'agent')}</td>
                  <td>{(u.role === 'agent' && u.tlName) || '—'}</td>
                  <td><StatusBadge status={status} /></td>
                  <td className="whitespace-nowrap text-[var(--qa-text-2)]">{u.lastLogin ? <TimeAgo ts={u.lastLogin} /> : '—'}</td>
                  <td className="text-right">
                    <RowMenu label={`Actions for ${u.name || u.email}`} items={[
                      { label: 'Edit', onClick: () => openEditModal(u) },
                      ...(status === 'invited' ? [{ label: 'Resend invite', onClick: () => { void resendInvite(u); } }] : []),
                      { label: status === 'disabled' ? 'Reactivate' : 'Disable', danger: status !== 'disabled', onClick: () => { void toggleUserStatus(u); } },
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
        <div className="space-y-8">
          <div className="flex sm:max-w-sm"><SearchBox value={teamSearch} onChange={setTeamSearch} placeholder="Search members or team leads" /></div>

          <Group title="Team leads" sub="The admin each team lead escalates to, who can also override disputes (default: Aahan).">
            <div className="pt-4">
              <Table cols={['Team lead', 'Admin']} empty={filteredTls.length === 0 && (loadingUsers ? <Skeleton label="Loading users" /> : 'No team leads found.')}>
                {filteredTls.map(tl => {
                  const key = tl.name.toLowerCase();
                  const defaultAdmin = adminOptions.find(a => a.toLowerCase().includes('aahan')) || 'Aahan';
                  return (
                    <tr key={tl.userId}>
                      <td><Person name={tl.name} email={tl.email} /></td>
                      <td>
                        <select aria-label={`Admin of ${tl.name}`} value={pendingTlAssignments[key] ?? (savedTlAdminMap[key] || defaultAdmin)}
                          onChange={e => { const val = e.target.value; setPendingTlAssignments(prev => ({ ...prev, [key]: val })); }} className={`${INPUT} w-52 ${pendingTlAssignments[key] !== undefined ? '!border-accent' : ''}`}>
                          {adminOptions.map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          </Group>

          <Group title="Relationship managers" sub="The team lead each RM reports to.">
            <div className="pt-4">
              <Table cols={['RM', 'Team lead']} empty={filteredRms.length === 0 && (loadingUsers ? <Skeleton label="Loading users" /> : 'No relationship managers found.')}>
                {filteredRms.map(rm => {
                  const key = rm.name.toLowerCase();
                  return (
                    <tr key={rm.userId}>
                      <td><Person name={rm.name} email={rm.email} /></td>
                      <td>
                        <select aria-label={`Team lead of ${rm.name}`} value={pendingAssignments[key] ?? (rm.tlName && rm.tlName !== 'Unassigned' ? rm.tlName : '')}
                          onChange={e => { const val = e.target.value; setPendingAssignments(prev => ({ ...prev, [key]: val })); }} className={`${INPUT} w-52 ${pendingAssignments[key] !== undefined ? '!border-accent' : ''}`}>
                          <option value="">—</option>
                          {tlOptions.map(tl => <option key={tl.userId} value={tl.name}>{tl.name}</option>)}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          </Group>

          <UnsavedBar count={Object.keys(pendingAssignments).length + Object.keys(pendingTlAssignments).length} saving={savingAssignments} onSave={saveTeamAssignments} onDiscard={() => { setPendingAssignments({}); setPendingTlAssignments({}); }} />
        </div>
      )}

      {inviteOpen && (
        <Modal title="Invite user" sub="Creates the account and emails a signup link." busy={inviting} onClose={() => setInviteOpen(false)}>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submitInvite(); }}>
            <Field label="Email" hint="Must be a @wintwealth.com address">
              <input type="email" required value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="name@wintwealth.com" className={`${INPUT} w-full`} />
            </Field>
            <Field label="Name">
              <input type="text" required value={inviteName} onChange={e => setInviteName(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Role">{roleSelect(inviteRole, setInviteRole)}</Field>
            {inviteRole === 'agent' && <Field label="Team lead">{leadSelect(inviteTl, setInviteTl)}</Field>}
            {isSuperAdmin && (
              <div className="space-y-2 border-t border-[var(--qa-border)] pt-4">
                {check('Super admin', inviteSuperAdmin, setInviteSuperAdmin)}
                {check('Access to both workspaces (CX and PCG)', inviteDomainBoth, setInviteDomainBoth)}
              </div>
            )}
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
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void saveUserEdit(); }}>
            <Field label="Name">
              <input type="text" required value={editName} onChange={e => setEditName(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Email">
              <input type="email" required value={editEmail} onChange={e => setEditEmail(e.target.value)} className={`${INPUT} w-full`} />
            </Field>
            <Field label="Role">{roleSelect(editRole, setEditRole)}</Field>
            {editRole === 'agent' && <Field label="Team lead">{leadSelect(editTl, setEditTl)}</Field>}
            {isSuperAdmin && (
              <div className="space-y-4 border-t border-[var(--qa-border)] pt-4">
                {check('Super admin', editSuperAdmin, setEditSuperAdmin)}
                <Field label="Workspaces">
                  <select value={editPlatformDomain} onChange={e => setEditPlatformDomain(e.target.value)} className={`${INPUT} w-full`}>
                    <option value="pcg">PCG only</option>
                    <option value="cx">CX only</option>
                    <option value="both">CX and PCG</option>
                  </select>
                </Field>
              </div>
            )}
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
