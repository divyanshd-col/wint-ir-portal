import test from 'node:test';
import assert from 'node:assert/strict';
import { PERM_ROLES, RULES, RULE_KEYS, cellKey, checkChange, defaultPerms, fixedReason, isRuleKey, permOf, titleOf, type Perms } from '../lib/leave-permissions-rules';
import { rulePermsFrom } from '../lib/leave-permissions';
import { DEFAULT_RULE_PERMS, actionsFor, decide, levelForStretch, type Rules } from '../lib/leave-rules';
import { hrmsMenu } from '../components/hrms/nav';

const R: Rules = { negativeLimit: -2, threshold1: 2, threshold2: 7, maxLength: 14, b1Len: 2, b1Days: 2, b2Len: 5, b2Days: 5, b3Days: 10 };
const withPerms = (set: Record<string, boolean>): Perms => ({ ...defaultPerms(), ...set });
const rulesWith = (set: Record<string, boolean>): Rules => ({ ...R, perms: rulePermsFrom(withPerms(set)) });
const flat = (role: string, skills: string[], perms?: Perms) => hrmsMenu(role, skills, perms).flatMap(s => s.items.map(i => i.key));

test('the 21 rules of the prototype, each once, and the defaults put the right roles on', () => {
  assert.equal(RULES.length, 21);
  assert.equal(new Set(RULE_KEYS).size, 21);
  assert.ok(isRuleKey('payroll') && !isRuleKey('nope') && !isRuleKey(3));
  const d = defaultPerms();
  assert.equal(Object.keys(d).length, 21 * PERM_ROLES.length);
  for (const r of RULES) for (const role of r.live) assert.ok(r.defaults.length >= 0 && PERM_ROLES.includes(role));
  assert.equal(permOf(d, 'admin', 'permissions'), true);
  assert.equal(permOf(d, 'tl', 'permissions'), false);
  assert.equal(permOf(d, 'agent', 'own'), true);
  assert.equal(permOf(d, 'admin', 'own'), false);
  assert.equal(permOf(d, 'tl', 'approve_reports'), true);
  assert.equal(permOf(d, 'tl', 'above_t2'), false);
  assert.equal(permOf(d, 'admin', 'above_t2'), true);
  assert.equal(permOf(d, 'nobody', 'own'), false);
});

test('the defaults keep today’s behaviour: the engine reads exactly what it used to assume', () => {
  assert.deepEqual(rulePermsFrom(defaultPerms()), DEFAULT_RULE_PERMS);
});

test('titles carry the live thresholds', () => {
  const t2 = RULES.find(r => r.key === 'above_t2')!, t3 = RULES.find(r => r.key === 'above_t3')!;
  assert.equal(titleOf(t2, { t2: 7, t3: null }), 'Approve above threshold 2 (7 days)');
  assert.match(titleOf(t3, { t2: 7, t3: 12 }), /threshold 3 \(12 days\)/);
  assert.match(titleOf(t3, { t2: 7, t3: null }), /threshold 3/);
});

test('checkChange: fixed cells are refused, same value is a conflict, the last decider of a kind cannot go', () => {
  const d = defaultPerms();
  assert.equal(checkChange(d, 'payroll', 'tl', true)?.status, 400); // fixed
  assert.match(checkChange(d, 'permissions', 'admin', false)!.message, /lock themselves out/);
  assert.equal(checkChange(d, 'own', 'agent', true)?.status, 409); // already On
  assert.equal(checkChange(d, 'own', 'agent', false), null);
  assert.equal(checkChange(d, 'over_limit', 'tl', true), null);
  // approve_reports: TL and admin are both on; one may go, not both
  assert.equal(checkChange(d, 'approve_reports', 'tl', false), null);
  const tlOff = withPerms({ [cellKey('approve_reports', 'tl')]: false });
  assert.equal(checkChange(tlOff, 'approve_reports', 'admin', false)?.status, 400);
  assert.match(checkChange(tlOff, 'approve_reports', 'admin', false)!.message, /At least one of/);
  // above_t2 has only the admin on by default, so the admin can't go until a TL has it
  assert.equal(checkChange(d, 'above_t2', 'admin', false)?.status, 400);
  assert.equal(checkChange(withPerms({ [cellKey('above_t2', 'tl')]: true }), 'above_t2', 'admin', false), null);
});

test('fixed cells say why: fixed On, fixed Off, and the one that follows Controls', () => {
  const by = (k: string) => RULES.find(r => r.key === k)!;
  assert.match(fixedReason(by('permissions'), 'admin'), /lock themselves out/);
  assert.match(fixedReason(by('own'), 'admin'), /no leave of their own/);
  assert.match(fixedReason(by('from_date'), 'tl'), /Approval routing/);
  assert.match(fixedReason(by('from_date'), 'admin'), /always decide/);
  assert.match(fixedReason(by('payroll'), 'tl'), /Only admins/);
  assert.match(fixedReason(by('above_t3'), 'agent'), /doesn’t have this/);
});

test('the menu with default permissions is the menu without them', () => {
  const sk = ['leave:use:access', 'leave:approve:access', 'roster:view:access'];
  for (const role of ['agent', 'quality', 'tl', 'admin']) assert.deepEqual(flat(role, sk, defaultPerms()), flat(role, sk), role);
});
test('the menu follows Permissions: Approvals only while a TL can decide, own screens only with own leave, admin screens by their switch', () => {
  const sk = ['leave:use:access', 'leave:approve:access'];
  const noApprove = withPerms({ [cellKey('approve_reports', 'tl')]: false, [cellKey('forward', 'tl')]: false, [cellKey('above_t2', 'tl')]: false, [cellKey('over_limit', 'tl')]: false });
  assert.ok(flat('tl', sk).includes('approvals'));
  assert.ok(!flat('tl', sk, noApprove).includes('approvals')); // from_date for the TL follows the routing, which defaults to the admin
  assert.ok(flat('tl', sk, { ...noApprove, [cellKey('from_date', 'tl')]: true }).includes('approvals'));
  const noOwn = withPerms({ [cellKey('own', 'tl')]: false });
  const m = flat('tl', sk, noOwn);
  assert.ok(!m.includes('home') && !m.includes('my-requests') && !m.includes('statement') && m.includes('approvals'));
  assert.ok(!flat('tl', sk, withPerms({ [cellKey('see_team', 'tl')]: false })).includes('team'));
  assert.ok(!flat('tl', sk, withPerms({ [cellKey('behalf_approval', 'tl')]: false })).includes('apply-behalf'));
  const a = (set: Record<string, boolean>) => flat('admin', [], withPerms(set));
  assert.ok(!a({ [cellKey('payroll', 'admin')]: false }).includes('payroll'));
  assert.ok(!a({ [cellKey('credit_alerts', 'admin')]: false }).includes('credit-status'));
  assert.ok(a({ [cellKey('adjust', 'admin')]: false }).includes('adjustments')); // cash-out is still on
  assert.ok(!a({ [cellKey('adjust', 'admin')]: false, [cellKey('cash_out', 'admin')]: false }).includes('adjustments'));
  assert.ok(a({ [cellKey('role_change', 'admin')]: false }).includes('people'));
  assert.ok(!a({ [cellKey('role_change', 'admin')]: false, [cellKey('people_manage', 'admin')]: false }).includes('people'));
  assert.ok(!a({ [cellKey('see_everyone', 'admin')]: false }).includes('team-calendar'));
  assert.ok(a({}).includes('permissions') && a({}).includes('controls') && a({}).includes('audit-log'));
});

test('engine: with TLs unable to approve, a request that a TL would have decided goes to an admin', () => {
  const base = { stretch: 3, rules: R, applicantHasTl: true, fullHalves: [], lop: 0, startDate: '2026-12-30', appliedDate: '2026-12-17', noticeShort: false } as unknown as Parameters<typeof decide>[0];
  assert.equal(levelForStretch(3, R, true), 'tl');
  assert.equal(levelForStretch(3, rulesWith({ [cellKey('approve_reports', 'tl')]: false }), true), 'admin');
  assert.equal(levelForStretch(9, R, true), 'admin');
  assert.equal(levelForStretch(9, rulesWith({ [cellKey('above_t2', 'tl')]: true }), true), 'tl'); // a TL may now decide above threshold 2
  assert.equal(levelForStretch(9, rulesWith({ [cellKey('above_t2', 'tl')]: true, [cellKey('approve_reports', 'tl')]: false }), true), 'admin');
  void base;
});

test('engine: actions follow the switches', () => {
  const w = { applicantUserId: 10, withLevel: 'tl' as const, sentToTl: false, fullDay: false, stretch: 3, startDate: '2026-12-30', today: '2026-12-17', lop: 0 };
  const tl = { userId: 2, role: 'tl', isTlOfApplicant: true };
  const admin = { userId: 1, role: 'admin', isTlOfApplicant: false };
  // TL without Approve or reject: nothing but forward
  const noTl = actionsFor(tl, w, rulesWith({ [cellKey('approve_reports', 'tl')]: false }), true);
  assert.deepEqual([noTl.approve, noTl.reject, noTl.forward], [false, false, true]);
  assert.match(noTl.approveBlockedWhy!, /Permissions/);
  // forward off: the TL can approve and reject, not forward
  const noFwd = actionsFor(tl, w, rulesWith({ [cellKey('forward', 'tl')]: false }), true);
  assert.deepEqual([noFwd.approve, noFwd.reject, noFwd.forward], [true, true, false]);
  // over the daily limit: blocked for a TL by default, allowed (with the limit confirmation) once switched on
  const full = { ...w, fullDay: true };
  assert.equal(actionsFor(tl, full, R, true).approve, false);
  const tlOver = actionsFor(tl, full, rulesWith({ [cellKey('over_limit', 'tl')]: true }), true);
  assert.deepEqual([tlOver.approve, tlOver.needsOverLimitOk], [true, true]);
  // admin: over the limit off blocks approving, rejecting stays
  const noOver = actionsFor(admin, full, rulesWith({ [cellKey('over_limit', 'admin')]: false, [cellKey('over_limit', 'tl')]: true }), true);
  assert.deepEqual([noOver.approve, noOver.reject], [false, true]);
  assert.match(noOver.approveBlockedWhy!, /daily limit/);
  // admin: before the date off blocks both when the leave is still ahead; from the date it still decides
  const off = rulesWith({ [cellKey('approve_reports', 'admin')]: false });
  const ahead = actionsFor(admin, w, off, true);
  assert.deepEqual([ahead.approve, ahead.reject], [false, false]);
  const today = actionsFor(admin, { ...w, startDate: '2026-12-17' }, off, true);
  assert.deepEqual([today.approve, today.reject], [true, true]);
  // above threshold 2: admin off blocks
  const t2 = actionsFor(admin, { ...w, stretch: 9 }, rulesWith({ [cellKey('above_t2', 'admin')]: false, [cellKey('above_t2', 'tl')]: true }), true);
  assert.equal(t2.approve, false);
  assert.match(t2.approveBlockedWhy!, /threshold 2/);
});
