import { createChallenge, isPlayableChallenge } from './session.js';
import { createOfflineQuestionSet } from './offlineQuestionSetAdapter.js';

export function createOfflineOneVsAiChallenge({
  category,
  language = 'en',
  runId,
  random = Math.random,
} = {}) {
  const categoryId = category?.id ?? 'general';
  const subcategoryId = category?.subcategoryId;
  const questionSet = createOfflineQuestionSet({
    categoryId,
    subcategoryId,
    count: 20,
    language,
    random,
  });

  if (!questionSet.available) {
    return {
      available: false,
      reason: questionSet.reason,
      requestedLocale: questionSet.requestedLocale,
      availableLocale: questionSet.availableLocale,
    };
  }

  const challenge = {
    ...createChallenge({
      id: categoryId,
      title: category?.title ?? categoryId,
      questions: questionSet.questions,
    }, '1vAI', 0, runId),
    subcategoryId: subcategoryId ?? null,
    questionSource: 'offline-bank',
    bankVersion: questionSet.bankVersion,
    contentLocale: questionSet.locale,
  };

  if (!isPlayableChallenge(challenge)) {
    throw new TypeError('The local question bank produced an invalid 1vAI challenge.');
  }

  return { available: true, challenge };
}
