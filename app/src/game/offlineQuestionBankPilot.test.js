import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE_QUESTION_BANK_PILOT, validateQuestionBankPilot } from './offlineQuestionBankPilot.js';

test('offline question bank pilot has the approved 15+5 composition', () => {
  assert.deepEqual(validateQuestionBankPilot(), []);
  assert.equal(OFFLINE_QUESTION_BANK_PILOT.questions.length, 20);
  assert.equal(OFFLINE_QUESTION_BANK_PILOT.questions.filter((question) => question.mediaType === 'standard').length, 15);
  assert.equal(OFFLINE_QUESTION_BANK_PILOT.questions.filter((question) => question.mediaType === 'image').length, 5);
});

test('every pilot question has a stable unique ID, four options, answer, explanation and source', () => {
  const questions = OFFLINE_QUESTION_BANK_PILOT.questions;
  assert.equal(new Set(questions.map(({ id }) => id)).size, questions.length);
  for (const question of questions) {
    assert.match(question.id, /^space\.solar-system\.pilot\.\d{4}$/);
    assert.equal(question.options.length, 4);
    assert.ok(question.correctOptionIndex >= 0 && question.correctOptionIndex < 4);
    assert.ok(question.explanation.length > 0);
    assert.ok(question.source.length > 0);
  }
});

test('image questions reference assets and standard questions do not', () => {
  for (const question of OFFLINE_QUESTION_BANK_PILOT.questions) {
    if (question.mediaType === 'image') assert.match(question.imageAsset, /^assets\/question-bank\/space-solar-system\/.+\.svg$/);
    else assert.equal(question.imageAsset, undefined);
  }
});

test('validator rejects duplicate IDs and malformed answer choices', () => {
  const invalid = structuredClone(OFFLINE_QUESTION_BANK_PILOT);
  invalid.questions[1].id = invalid.questions[0].id;
  invalid.questions[0].options = ['only', 'three', 'options'];
  assert.ok(validateQuestionBankPilot(invalid).length >= 2);
});
