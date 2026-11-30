import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineQuestionSet, OFFLINE_QUESTION_BANK_UNAVAILABLE } from './offlineQuestionSetAdapter.js';

test('adapter maps the approved bank schema to the local challenge question contract', () => {
  const result = createOfflineQuestionSet({ categoryId: 'space', subcategoryId: 'solar-system', count: 20, language: 'en', random: () => 0.5 });
  assert.equal(result.available, true);
  assert.equal(result.locale, 'en');
  assert.equal(result.requestedLocale, 'en');
  assert.equal(result.usedFallback, false);
  assert.equal(result.questions.length, 20);
  for (const question of result.questions) {
    assert.equal(question.options.length, 4);
    assert.ok(Number.isInteger(question.answer) && question.answer >= 0 && question.answer < 4);
    assert.equal(typeof question.prompt, 'string');
    assert.equal(typeof question.explanation, 'string');
    assert.equal(typeof question.source, 'string');
  }
});

test('adapter preserves image metadata and safe app-relative public asset paths', () => {
  const result = createOfflineQuestionSet({ categoryId: 'space', subcategoryId: 'solar-system', count: 35, language: 'en', random: () => 0.5 });
  const imageQuestions = result.questions.filter(({ mediaType }) => mediaType === 'image');
  assert.equal(imageQuestions.length, 5);
  assert.ok(imageQuestions.every(({ imageAsset }) => typeof imageAsset === 'string'
    && imageAsset.startsWith('assets/question-bank/space-solar-system/')
    && imageAsset.endsWith('.svg') && !imageAsset.startsWith('/') && !imageAsset.includes('..')));
});

test('adapter uses the English source bank as a temporary fallback until translation exists', () => {
  const result = createOfflineQuestionSet({ categoryId: 'space', subcategoryId: 'solar-system', count: 5, language: 'fa', random: () => 0.5 });
  assert.equal(result.available, true);
  assert.equal(result.locale, 'en');
  assert.equal(result.requestedLocale, 'fa');
  assert.equal(result.usedFallback, true);
  assert.equal(result.questions.length, 5);
});

test('adapter reports a missing bank without unrelated fallback questions', () => {
  const result = createOfflineQuestionSet({ categoryId: 'space', subcategoryId: 'planets', count: 5, language: 'en' });
  assert.equal(result.available, false);
  assert.equal(result.reason, OFFLINE_QUESTION_BANK_UNAVAILABLE.MISSING_BANK);
  assert.deepEqual(result.questions, []);
});

test('adapter delegates invalid selection counts to the bank selector', () => {
  assert.throws(() => createOfflineQuestionSet({ categoryId: 'space', subcategoryId: 'solar-system', count: 21, language: 'en' }), RangeError);
});
