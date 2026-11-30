import { getOfflineQuestionBank, selectOfflineQuestions } from './offlineQuestionBank.js';
import { resolveLocale } from '../locales.js';

export const OFFLINE_QUESTION_BANK_UNAVAILABLE = Object.freeze({
  MISSING_BANK: 'missing-bank',
  LANGUAGE_MISMATCH: 'language-mismatch',
});

export function createOfflineQuestionSet({
  categoryId,
  subcategoryId,
  count,
  language = 'en',
  random = Math.random,
} = {}) {
  const bank = getOfflineQuestionBank(categoryId, subcategoryId);
  if (!bank) {
    return { available: false, reason: OFFLINE_QUESTION_BANK_UNAVAILABLE.MISSING_BANK, categoryId, subcategoryId, questions: [] };
  }

  const requestedLocale = resolveLocale(language);
  const hasExactLocale = bank.locale === requestedLocale;
  const canUseEnglishFallback = bank.locale === 'en';
  if (!hasExactLocale && !canUseEnglishFallback) {
    return {
      available: false,
      reason: OFFLINE_QUESTION_BANK_UNAVAILABLE.LANGUAGE_MISMATCH,
      categoryId,
      subcategoryId,
      requestedLocale,
      availableLocale: bank.locale,
      questions: [],
    };
  }

  const questions = selectOfflineQuestions({ categoryId, subcategoryId, count, random })
    .map((question) => ({
      id: question.id,
      prompt: question.prompt,
      options: [...question.options],
      answer: question.correctOptionIndex,
      mediaType: question.mediaType,
      ...(question.imageAsset ? { imageAsset: question.imageAsset } : {}),
      explanation: question.explanation,
      source: question.source,
    }));

  return {
    available: true,
    categoryId,
    subcategoryId,
    locale: bank.locale,
    requestedLocale,
    usedFallback: !hasExactLocale,
    bankVersion: bank.bankVersion,
    questions,
  };
}
