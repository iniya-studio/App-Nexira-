import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAccountAppLink } from './accountAppLinks.js';

const token = 'A'.repeat(43);
const options = () => ({ appLinkHost: 'links.nexira.example', processedTokens: new Set() });

test('accepts a verification link from the configured HTTPS host', () => {
  assert.deepEqual(
    resolveAccountAppLink(`https://links.nexira.example/verify-email?token=${token}`, options()),
    { action: 'verify-email', token },
  );
});

test('accepts a password-reset link from the configured HTTPS host', () => {
  assert.deepEqual(
    resolveAccountAppLink(`https://links.nexira.example/reset-password?token=${token}`, options()),
    { action: 'reset-password', token },
  );
});

test('accepts the approved NEXIRA custom auth scheme', () => {
  assert.deepEqual(
    resolveAccountAppLink(`nexira://auth/verify-email?token=${token}`, options()),
    { action: 'verify-email', token },
  );
});

test('rejects HTTPS links from an unconfigured or different host', () => {
  assert.equal(resolveAccountAppLink(`https://attacker.example/verify-email?token=${token}`, options()), null);
  assert.equal(resolveAccountAppLink(`https://links.nexira.example.evil/verify-email?token=${token}`, options()), null);
  assert.equal(resolveAccountAppLink(`https://links.nexira.example/verify-email?token=${token}`, { processedTokens: new Set() }), null);
});

test('rejects unrelated schemes, paths, and malformed URLs', () => {
  assert.equal(resolveAccountAppLink(`http://links.nexira.example/verify-email?token=${token}`, options()), null);
  assert.equal(resolveAccountAppLink(`nexira://other/verify-email?token=${token}`, options()), null);
  assert.equal(resolveAccountAppLink(`https://links.nexira.example/other?token=${token}`, options()), null);
  assert.equal(resolveAccountAppLink('not a url', options()), null);
});

test('rejects missing, malformed, or repeated token parameters', () => {
  assert.equal(resolveAccountAppLink('https://links.nexira.example/verify-email', options()), null);
  assert.equal(resolveAccountAppLink('https://links.nexira.example/verify-email?token=short', options()), null);
  assert.equal(resolveAccountAppLink(`https://links.nexira.example/verify-email?token=${token}&token=${token}`, options()), null);
});

test('rejects a token already consumed during this app process', () => {
  const processedTokens = new Set([token]);
  assert.equal(
    resolveAccountAppLink(`https://links.nexira.example/verify-email?token=${token}`, {
      appLinkHost: 'links.nexira.example', processedTokens,
    }),
    null,
  );
});

test('does not mark unsupported paths as consumed', () => {
  const processedTokens = new Set();
  assert.equal(
    resolveAccountAppLink(`https://links.nexira.example/unknown?token=${token}`, {
      appLinkHost: 'links.nexira.example', processedTokens,
    }),
    null,
  );
  assert.equal(processedTokens.has(token), false);
});
