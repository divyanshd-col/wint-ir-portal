import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedRedirectUri, isCimdClientId, isTrustedRedirect } from '../lib/mcp/oauth';

test('Claude, ChatGPT and loopback (Gemini CLI) redirects are allowed', () => {
  assert.equal(isAllowedRedirectUri('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(isAllowedRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'), true);
  assert.equal(isAllowedRedirectUri('https://chat.openai.com/aip/abc/oauth/callback'), true);
  assert.equal(isAllowedRedirectUri('http://localhost:7777/oauth/callback'), true);
  assert.equal(isAllowedRedirectUri('http://127.0.0.1:53682/callback'), true);
  assert.equal(isAllowedRedirectUri('http://[::1]:8080/cb'), true);
});

test('Gemini: Google OAuth relay hosts are allowed, the rest of googleusercontent.com is not', () => {
  assert.equal(isAllowedRedirectUri('https://oauth-redirect.googleusercontent.com/r/some-project'), true);
  assert.equal(isAllowedRedirectUri('https://oauth-redirect-sandbox.googleusercontent.com/a/x'), true);
  assert.equal(isAllowedRedirectUri('https://oauth-redirect-test.googleusercontent.com/r/x'), true);
  assert.equal(isAllowedRedirectUri('https://lh3.googleusercontent.com/r/x'), false);
  assert.equal(isAllowedRedirectUri('https://googleusercontent.com/r/x'), false);
  assert.equal(isAllowedRedirectUri('http://oauth-redirect.googleusercontent.com/r/x'), false);
});

test('other hosts and non-https remote redirects are rejected', () => {
  assert.equal(isAllowedRedirectUri('http://chatgpt.com/cb'), false);
  assert.equal(isAllowedRedirectUri('https://evilchatgpt.com/cb'), false);
  assert.equal(isAllowedRedirectUri('https://localhost.evil.com/cb'), false);
  assert.equal(isAllowedRedirectUri('https://example.com/cb'), false);
  assert.equal(isAllowedRedirectUri('javascript:alert(1)'), false);
  assert.equal(isAllowedRedirectUri('not a url'), false);
});


const cimd = {
  clientId: 'https://gemini.google.com/mcp/client.json',
  clientName: 'Gemini',
  redirectUris: ['https://gemini.google.com/oauth/cb', 'https://evil.com/cb', 'http://localhost:7777/oauth/callback'],
  grantTypes: [],
  tokenEndpointAuthMethod: 'none',
  scope: null,
  createdAt: '',
};

test('CIMD client ids are https URLs with a path', () => {
  assert.equal(isCimdClientId(cimd.clientId), true);
  assert.equal(isCimdClientId('https://gemini.google.com/'), false);
  assert.equal(isCimdClientId('http://gemini.google.com/client.json'), false);
  assert.equal(isCimdClientId('wint_client_abc'), false);
});

test('CIMD clients may only redirect to their own host or loopback', () => {
  assert.equal(isTrustedRedirect(cimd, 'https://gemini.google.com/oauth/cb'), true);
  assert.equal(isTrustedRedirect(cimd, 'http://localhost:7777/oauth/callback'), true);
  assert.equal(isTrustedRedirect(cimd, 'https://evil.com/cb'), false); // listed in doc, wrong host
  assert.equal(isTrustedRedirect(cimd, 'https://gemini.google.com/other'), false); // not listed
});

test('registered (DCR) clients still need the host allowlist', () => {
  const dcr = { ...cimd, clientId: 'wint_client_x', redirectUris: ['https://gemini.google.com/oauth/cb', 'https://claude.ai/cb'] };
  assert.equal(isTrustedRedirect(dcr, 'https://gemini.google.com/oauth/cb'), false);
  assert.equal(isTrustedRedirect(dcr, 'https://claude.ai/cb'), true);
});
