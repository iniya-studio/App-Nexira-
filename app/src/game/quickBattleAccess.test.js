import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessQuickBattle } from './quickBattleAccess.js';

test('only authenticated sessions can access Quick Battle', () => {
  assert.equal(canAccessQuickBattle('authenticated'), true);
  for (const status of ['guest', 'signed-out', 'offline', 'error', 'unsupported', 'loading', null]) {
    assert.equal(canAccessQuickBattle(status), false, status);
  }
});
