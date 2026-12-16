import test from 'node:test';
import assert from 'node:assert/strict';
import { xpForNextLevel, remainingTime } from './scoring.js';

test('online match countdown clamps elapsed time and never becomes negative', () => {
  assert.equal(remainingTime(15, 4), 11);
  assert.equal(remainingTime(15, 15), 0);
  assert.equal(remainingTime(15, 19), 0);
  assert.equal(remainingTime(15, -3), 15);
});

test('XP level thresholds remain stable for profile presentation', () => {
  assert.equal(xpForNextLevel(1), 100);
  assert.equal(xpForNextLevel(2), 140);
});
