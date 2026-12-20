/**
 * Team lead upkeep: moving to PCG clears the CX lead, and a saved lead who is no longer active is spotted.
 * Run: npx tsx --test scripts/move-to-pcg.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateUserDomain } from '../lib/users';
import { activeLead } from '../lib/identity';

async function run(domain: string, lead: string | null) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('FROM users')) return { rows: [{ email: 'a@example.test', name: 'Asha', platform_domain: 'cx', is_super_admin: false }] };
      if (sql.includes('SELECT tl_name')) return { rows: lead ? [{ tl_name: lead }] : [] };
      return { rows: [] };
    },
    release() {},
  };
  (globalThis as any)._cx_db_pool = { connect: async () => client }; // the pool lib/cx/db reuses, so no database is touched
  await updateUserDomain(7, domain, false, 'admin@example.test');
  const audit = calls.find(c => c.sql.includes('identity_audit'))!;
  return { cleared: calls.some(c => c.sql.includes('UPDATE agents SET tl_name = NULL')), detail: JSON.parse(audit.params![3] as string) };
}

test('moving to PCG clears the CX lead and records who it was', async () => {
  const r = await run('pcg', 'Anusha');
  assert.equal(r.cleared, true);
  assert.equal(r.detail.clearedTl, 'Anusha');
});

test('cx and both keep the lead', async () => {
  assert.equal((await run('cx', 'Anusha')).cleared, false);
  assert.equal((await run('both', 'Anusha')).cleared, false);
});

test('nothing to clear without a lead', async () => {
  const r = await run('pcg', null);
  assert.equal(r.cleared, false);
  assert.equal('clearedTl' in r.detail, false);
});

test('a saved lead matches an active one by name or a shared word, otherwise counts as inactive', () => {
  const active = ['Priya Sundar', 'Vedant', 'Kriti'];
  assert.equal(activeLead('kriti', active), 'Kriti');
  assert.equal(activeLead('Sundar', active), 'Priya Sundar');
  assert.equal(activeLead('Vedant G', active), 'Vedant');
  assert.equal(activeLead('Anusha', active), undefined);
  assert.equal(activeLead('Rishitha', []), undefined);
});
