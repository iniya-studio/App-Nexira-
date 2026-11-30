import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOfflineQuestionBank,
  listOfflineQuestionBanks,
  selectOfflineQuestions,
  validateOfflineQuestionBanks,
} from './offlineQuestionBank.js';

test('offline bank registry exposes existing pilots, the Actors bank and complete Gaming category', () => {
  assert.deepEqual(validateOfflineQuestionBanks(), []);
  assert.deepEqual(listOfflineQuestionBanks(), [{
    categoryId: 'space',
    subcategoryId: 'solar-system',
    bankVersion: '0.2.0-pilot',
    locale: 'en',
    questionCount: 35,
    mediaCounts: { standard: 30, image: 5 },
  }, {
    categoryId: 'movies-tv',
    subcategoryId: 'movies',
    bankVersion: '0.1.0-pilot',
    locale: 'en',
    questionCount: 20,
    mediaCounts: { standard: 20, image: 0 },
  }, {
    categoryId: 'movies-tv', subcategoryId: 'tv-series', bankVersion: '1.0.0', locale: 'en', questionCount: 20, mediaCounts: { standard: 18, image: 2 },
  }, {
    categoryId: 'movies-tv', subcategoryId: 'actors', bankVersion: '1.0.0', locale: 'en', questionCount: 20, mediaCounts: { standard: 16, image: 4 },
  }, ...['famous-games', 'game-characters', 'esports', 'studios', 'gaming-history'].map((subcategoryId) => ({
    categoryId: 'gaming',
    subcategoryId,
    bankVersion: '1.0.0',
    locale: 'en',
    questionCount: 20,
    mediaCounts: { standard: 20, image: 0 },
  }))]);
});

test('bank lookup returns an isolated copy and safely reports missing banks', () => {
  const bank = getOfflineQuestionBank('space', 'solar-system');
  assert.equal(bank.questions.length, 35);
  bank.questions.pop();
  assert.equal(getOfflineQuestionBank('space', 'solar-system').questions.length, 35);
  assert.equal(getOfflineQuestionBank('space', 'planets'), null);
});

test('question selection returns unique stable questions without mutating the bank', () => {
  const selected = selectOfflineQuestions({
    categoryId: 'space',
    subcategoryId: 'solar-system',
    count: 10,
    random: () => 0.25,
  });
  assert.equal(selected.length, 10);
  assert.equal(new Set(selected.map(({ id }) => id)).size, 10);
  assert.ok(selected.every(({ id }) => /^space\.solar-system\.pilot\.\d{4}$/.test(id)));
  assert.equal(getOfflineQuestionBank('space', 'solar-system').questions.length, 35);
});

test('full pilot selection preserves all 30 standard and 5 image questions', () => {
  const selected = selectOfflineQuestions({
    categoryId: 'space',
    subcategoryId: 'solar-system',
    count: 35,
    random: () => 0.5,
  });
  assert.equal(selected.filter(({ mediaType }) => mediaType === 'standard').length, 30);
  assert.equal(selected.filter(({ mediaType }) => mediaType === 'image').length, 5);
});

test('selection rejects unknown banks, invalid counts and invalid random sources', () => {
  assert.throws(() => selectOfflineQuestions({ categoryId: 'space', subcategoryId: 'planets', count: 5 }), RangeError);
  assert.throws(() => selectOfflineQuestions({ categoryId: 'space', subcategoryId: 'solar-system', count: 0 }), RangeError);
  assert.throws(() => selectOfflineQuestions({ categoryId: 'space', subcategoryId: 'solar-system', count: 36 }), RangeError);
  assert.throws(() => selectOfflineQuestions({ categoryId: 'space', subcategoryId: 'solar-system', count: 2, random: () => 1 }), RangeError);
});

test('Movies bank contains 20 valid four-option questions and can be selected offline', () => {
  const bank = getOfflineQuestionBank('movies-tv', 'movies');
  assert.ok(bank);
  assert.equal(bank.questions.length, 20);
  assert.deepEqual(validateOfflineQuestionBanks(), []);
  assert.ok(bank.questions.every((question) =>
    question.options.length === 4 &&
    Number.isInteger(question.correctOptionIndex) &&
    question.correctOptionIndex >= 0 &&
    question.correctOptionIndex <= 3 &&
    question.explanation &&
    question.source
  ));
  const selected = selectOfflineQuestions({
    categoryId: 'movies-tv',
    subcategoryId: 'movies',
    count: 20,
    random: () => 0.5,
  });
  assert.equal(selected.length, 20);
  assert.equal(new Set(selected.map(({ id }) => id)).size, 20);
});

test('Actors bank contains 20 valid questions with four original local image assets', () => {
  const bank = getOfflineQuestionBank('movies-tv', 'actors');
  assert.ok(bank);
  assert.equal(bank.questions.length, 20);
  assert.equal(bank.mediaCounts.standard, 16);
  assert.equal(bank.mediaCounts.image, 4);
  assert.equal(new Set(bank.questions.map(({ id }) => id)).size, 20);
  assert.ok(bank.questions.every((question) =>
    question.options.length === 4 &&
    Number.isInteger(question.correctOptionIndex) &&
    question.correctOptionIndex >= 0 &&
    question.correctOptionIndex <= 3 &&
    question.explanation &&
    question.source
  ));
  const imageQuestions = bank.questions.filter(({ mediaType }) => mediaType === 'image');
  assert.equal(imageQuestions.length, 4);
  assert.equal(new Set(imageQuestions.map(({ imageAsset }) => imageAsset)).size, 4);
  assert.ok(imageQuestions.every(({ imageAsset }) =>
    /^assets\/question-bank\/movies-tv-actors\/[a-z0-9-]+\.svg$/.test(imageAsset)
  ));
  assert.equal(selectOfflineQuestions({
    categoryId: 'movies-tv',
    subcategoryId: 'actors',
    count: 20,
    random: () => 0.5,
  }).length, 20);
});

test('all five Gaming subcategories contain 20 valid selectable questions', () => {
  const subcategories = ['famous-games', 'game-characters', 'esports', 'studios', 'gaming-history'];
  for (const subcategoryId of subcategories) {
    const bank = getOfflineQuestionBank('gaming', subcategoryId);
    assert.ok(bank, `Missing Gaming bank: ${subcategoryId}`);
    assert.equal(bank.questions.length, 20);
    assert.deepEqual(validateOfflineQuestionBanks(), []);
    assert.equal(new Set(bank.questions.map(({ id }) => id)).size, 20);
    assert.ok(bank.questions.every((question) =>
      question.options.length === 4 &&
      Number.isInteger(question.correctOptionIndex) &&
      question.correctOptionIndex >= 0 &&
      question.correctOptionIndex <= 3 &&
      question.explanation &&
      question.source
    ));
    const selected = selectOfflineQuestions({
      categoryId: 'gaming',
      subcategoryId,
      count: 20,
      random: () => 0.5,
    });
    assert.equal(selected.length, 20);
  }
});
