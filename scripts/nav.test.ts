import test from 'node:test';
import assert from 'node:assert/strict';
import { topTabs, activeTab, isAuthPath, hasNavSkill, tlActiveKey, usesTlNav, brandName } from '../lib/nav';

const labels = (role: string, skills?: string[]) => topTabs(role, skills).map((t) => t.label);

test('admin sees every tab, AI Chat first (the top bar shows MCP and Settings as icons, not tabs)', () => {
  assert.deepEqual(topTabs('admin', []).map((t) => [t.label, t.href]), [
    ['IR Assistant', '/chat'], ['MCP', '/analytics'], ['Quality', '/quality'], ['Roster', '/roster'], ['Leave', '/leave'], ['Bonds', '/bonds'], ['Settings', '/settings'],
  ]);
});

test('team lead: AI Chat, MCP, Quality, Roster, Leave (to approve)', () => {
  assert.deepEqual(labels('tl'), ['IR Assistant', 'MCP', 'Quality', 'Roster', 'Leave']);
});

test('quality analyst gets Roster; agent does not (the Roster switch is off for agents)', () => {
  assert.deepEqual(labels('quality'), ['IR Assistant', 'Quality', 'Roster']);
  assert.deepEqual(labels('agent'), ['IR Assistant', 'Quality']);
  // switching it on for agents is just granting the skill
  assert.deepEqual(labels('agent', ['chat:access', 'quality:analytics:access', 'roster:view:access']), ['IR Assistant', 'Quality', 'Roster']);
  // the Leave tab works the same way: off until the agent persona is given leave:use:access
  assert.deepEqual(labels('agent', ['chat:access', 'leave:use:access']), ['IR Assistant', 'Leave']);
  assert.deepEqual(labels('quality'), ['IR Assistant', 'Quality', 'Roster']);
});

test('explicit skills override the role defaults', () => {
  assert.deepEqual(labels('agent', ['chat:access']), ['IR Assistant']);
  assert.deepEqual(labels('agent', ['analytics:access', 'settings:manage:access']), ['MCP', 'Settings']);
  assert.deepEqual(labels('agent', ['analytics:access', 'roster:view:access']), ['MCP', 'Roster']);
});

test('hasNavSkill - admin always passes; others need the skill', () => {
  assert.equal(hasNavSkill('admin', [], 'anything'), true);
  assert.equal(hasNavSkill('tl', undefined, 'analytics:access'), true);
  assert.equal(hasNavSkill('tl', undefined, 'settings:manage:access'), false);
  assert.equal(hasNavSkill(undefined, undefined, 'chat:access'), false);
});

test('activeTab - Analytics group, Quality group, Chat, Settings (incl. Token Usage), and unknown routes', () => {
  for (const p of ['/analytics', '/call-analysis', '/cx']) assert.equal(activeTab(p), 'analytics', p);
  for (const p of ['/quality', '/quality/chat-evaluation', '/tl', '/tl/member-analytics', '/agent/quality-chats']) assert.equal(activeTab(p), 'quality', p);
  assert.equal(activeTab('/chat'), 'chat');
  assert.equal(activeTab('/settings'), 'settings'); // no tab shows it: Settings is in the account menu
  assert.equal(activeTab('/tokens'), 'settings');
  assert.equal(activeTab('/roster'), 'roster'); // its own tab, not Quality
  assert.equal(activeTab('/leave'), 'leave'); assert.equal(activeTab('/leave/requests'), 'leave');
  assert.equal(activeTab('/qualityx'), null); // segment match, not prefix match
});

test('TL sidebar - which item is highlighted', () => {
  assert.equal(tlActiveKey('/quality', null), 'performance');
  for (const s of ['performance', 'quality', 'disputes', 'ai-accuracy']) assert.equal(tlActiveKey('/quality', s), s);
  assert.equal(tlActiveKey('/quality/chat-evaluation', null), 'quality');
  assert.equal(tlActiveKey('/tl/quality-calls', null), 'quality');
  assert.equal(tlActiveKey('/tl/member-analytics', null), 'performance');
  assert.equal(tlActiveKey('/chat', null), 'chat');
  for (const p of ['/analytics', '/cx', '/call-analysis']) assert.equal(tlActiveKey(p, null), 'mcp', p);
  assert.equal(tlActiveKey('/roster', null), null);
});

test('TL sidebar - only for team leads in the CX workspace', () => {
  assert.equal(usesTlNav({ role: 'tl', platformDomain: 'cx' }), true);
  assert.equal(usesTlNav({ role: 'tl', platformDomain: 'both', activeDomain: 'pcg' }), false);
  assert.equal(usesTlNav({ role: 'agent', platformDomain: 'cx' }), true);
  assert.equal(usesTlNav({ role: 'agent', platformDomain: 'pcg' }), false);
  assert.equal(usesTlNav({ role: 'quality' }), true);
  assert.equal(usesTlNav({ role: 'admin' }), true);
  assert.equal(usesTlNav({ role: 'admin', platformDomain: 'both', activeDomain: 'pcg' }), false);
  assert.equal(usesTlNav(undefined), false);
});

test('isAuthPath - login, setup and set-password hide the top bar', () => {
  for (const p of ['/login', '/setup', '/set-password', '/set-password/abc']) assert.equal(isAuthPath(p), true, p);
  for (const p of ['/', '/chat', '/loginx']) assert.equal(isAuthPath(p), false, p);
});

test('brandName: workspace and role, admins get the workspace alone', () => {
  assert.deepEqual(['agent', 'tl', 'quality', 'admin'].map(r => brandName('cx', r)), ['Wint CX IR', 'Wint CX TL', 'Wint CX QA', 'Wint CX']);
  assert.deepEqual(['agent', 'tl', 'admin'].map(r => brandName('pcg', r)), ['Wint PCG RM', 'Wint PCG TL', 'Wint PCG']);
});
