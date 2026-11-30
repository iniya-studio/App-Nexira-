import test from 'node:test';
import assert from 'node:assert/strict';
import { isOfflineQuestionBankFallbackAllowed } from './offlineMatchFallbackPolicy.js';

test('allows offline question fallback only for 1vAI after network failure', () => {
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1vAI', error: { code: 'NETWORK_ERROR' } }), true);
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1vAI', error: { code: 'REQUEST_TIMEOUT' } }), true);
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1vAI', error: { status: 503 } }), true);
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1vAI', error: { status: 500 } }), true);
});

test('never allows offline question fallback for 1v1 or Quick Battle', () => {
  const networkError = { code: 'NETWORK_ERROR' };
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1v1', error: networkError }), false);
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: 'quick-battle', error: networkError }), false);
  assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: 'QuickBattle', error: networkError }), false);
});

test('does not mask authentication, validation, cancellation, or client errors', () => {
  for (const error of [
    { status: 401, code: 'HTTP_ERROR' },
    { status: 403, code: 'HTTP_ERROR' },
    { status: 404, code: 'HTTP_ERROR' },
    { status: 422, code: 'HTTP_ERROR' },
    { status: 429, code: 'HTTP_ERROR' },
    { status: 0, code: 'REQUEST_ABORTED' },
    new Error('unexpected failure'),
  ]) {
    assert.equal(isOfflineQuestionBankFallbackAllowed({ mode: '1vAI', error }), false);
  }
});
