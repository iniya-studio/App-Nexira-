import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineOneVsAiChallenge } from './offlineOneVsAi.js';

test('1vAI creates a complete playable 20-question local challenge without network dependencies', () => {
  const result = createOfflineOneVsAiChallenge({
    category: { id: 'space', title: 'Space', subcategoryId: 'solar-system' },
    language: 'en',
    runId: 'local-solar-system-test',
    random: () => 0.5,
  });

  assert.equal(result.available, true);
  assert.equal(result.challenge.mode, '1vAI');
  assert.equal(result.challenge.status, 'active');
  assert.equal(result.challenge.total, 20);
  assert.equal(result.challenge.questionSource, 'offline-bank');
  assert.equal(result.challenge.contentLocale, 'en');
  const imageQuestions = result.challenge.questions.filter(({ mediaType }) => mediaType === 'image');
  assert.ok(imageQuestions.length <= 5);
  assert.ok(imageQuestions.every(({ imageAsset }) => typeof imageAsset === 'string'));
  assert.equal('participants' in result.challenge, false);
});

test('1vAI reports a missing bank instead of silently falling through to online matchmaking', () => {
  const result = createOfflineOneVsAiChallenge({
    category: { id: 'space', title: 'Space', subcategoryId: 'planets' },
    language: 'en',
    runId: 'missing-bank-test',
  });

  assert.equal(result.available, false);
  assert.equal(result.reason, 'missing-bank');
});

test('1vAI uses the English question bank as an offline fallback for an untranslated app language', () => {
  const result = createOfflineOneVsAiChallenge({
    category: { id: 'space', title: 'Space', subcategoryId: 'solar-system' },
    language: 'fa',
    runId: 'english-fallback-test',
    random: () => 0.5,
  });

  assert.equal(result.available, true);
  assert.equal(result.challenge.mode, '1vAI');
  assert.equal(result.challenge.status, 'active');
  assert.equal(result.challenge.total, 20);
  assert.equal(result.challenge.questionSource, 'offline-bank');
  assert.equal(result.challenge.contentLocale, 'en');
});


test('1vAI starts an offline Movies challenge from the registered Movies bank', () => {
  const result = createOfflineOneVsAiChallenge({
    category: { id: 'movies-tv', title: 'Movies & TV', subcategoryId: 'movies' },
    language: 'en',
    runId: 'local-movies-test',
    random: () => 0.5,
  });

  assert.equal(result.available, true);
  assert.equal(result.challenge.mode, '1vAI');
  assert.equal(result.challenge.status, 'active');
  assert.equal(result.challenge.total, 20);
  assert.equal(result.challenge.questionSource, 'offline-bank');
  assert.equal(result.challenge.categoryId, 'movies-tv');
  assert.equal(result.challenge.subcategoryId, 'movies');
  assert.equal(result.challenge.contentLocale, 'en');
});
