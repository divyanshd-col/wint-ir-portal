/**
 * Portal Usage access: admins see all CX users, the usage POCs see all CX IRs, TLs see their team, everyone else nothing.
 * Run: npx tsx --test scripts/portal-usage.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usageScope } from '../lib/portal-usage';

test('admins and super admins see everyone', () => {
  assert.equal(usageScope({ role: 'admin', name: 'Apoorv' }).kind, 'all');
  assert.equal(usageScope({ role: 'agent', name: 'X', isSuperAdmin: true }).kind, 'all');
});

test('the usage POCs see all IRs, whatever case their name is stored in', () => {
  assert.equal(usageScope({ role: 'tl', name: 'Yashika' }).kind, 'irs');
  assert.equal(usageScope({ role: 'tl', name: ' manorathi ' }).kind, 'irs');
});

test('other TLs see only their team', () => {
  assert.equal(usageScope({ role: 'tl', name: 'Harsh' }).kind, 'team');
});

test('agents, QA and unknown roles get nothing', () => {
  for (const role of ['agent', 'quality', '', null]) assert.equal(usageScope({ role, name: 'Dhanush' }).kind, 'none');
});
