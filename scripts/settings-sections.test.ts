import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsSections, type SettingsViewer } from '../lib/settings-sections';

const ids = (v: Partial<SettingsViewer>) => settingsSections({ isAdmin: true, isSuperAdmin: false, platformDomain: 'cx', activeDomain: 'cx', ...v }).map(s => s.id).sort();
const CX = ['chatbot', 'csat-bifurcation', 'csat-review', 'general', 'history', 'integrations', 'kb', 'prompt', 'rubric', 'security', 'thresholds', 'tokens', 'users'];
const PCG = ['general', 'history', 'integrations', 'kb', 'pcg-email', 'pcg-users', 'prompt', 'security', 'tokens'];

test('settings sections: each workspace shows only its own', () => {
  assert.deepEqual(ids({}), CX);
  assert.deepEqual(ids({ isSuperAdmin: true }), CX);
  assert.deepEqual(ids({ isSuperAdmin: true, activeDomain: 'pcg' }), PCG);
  assert.deepEqual(ids({ platformDomain: 'both', activeDomain: 'pcg' }), PCG);
});

test('a PCG-only admin never sees portal-wide settings; anyone else sees only Security', () => {
  assert.deepEqual(ids({ platformDomain: 'pcg', activeDomain: 'pcg' }), ['history', 'pcg-email', 'pcg-users', 'prompt', 'security']);
  assert.deepEqual(ids({ isAdmin: false }), ['security']);
});
