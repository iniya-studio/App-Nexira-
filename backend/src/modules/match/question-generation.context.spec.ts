import { Prisma } from '@prisma/client';
import { TARGET_LOCALES } from '../../common/localization/locale-registry';
import {
  parseQuestionGenerationInput,
  questionGenerationInputForMatch,
} from './question-generation.context';

describe('question generation locale context', () => {
  it('preserves every ordered pair of target locales as participant renderings', async () => {
    const locales = Object.keys(TARGET_LOCALES);
    for (const first of locales) {
      for (const second of locales) {
        const tx = {
          match: {
            findUnique: jest.fn().mockResolvedValue({
              participants: [
                { participantKey: 'human:first', participantType: 'HUMAN', language: first },
                { participantKey: 'human:second', participantType: 'HUMAN', language: second },
              ],
            }),
            findMany: jest.fn().mockResolvedValue([]),
          },
          round: { findMany: jest.fn().mockResolvedValue([]) },
        } as unknown as Prisma.TransactionClient;

        const context = await questionGenerationInputForMatch(tx, 'match-id', {
          category: 'science',
          difficulty: 'medium',
          language: first,
          answerType: 'FREE_TEXT',
          timeLimitSeconds: 30,
        });

        expect(context.requiredLocales).toEqual([...new Set([first, second])].sort());
        expect(context.language).toBe(first);
      }
    }
  });

  it('canonicalizes locale casing before building the generation context', async () => {
    const tx = {
      match: {
        findUnique: jest.fn().mockResolvedValue({
          participants: [
            { participantKey: 'human:first', participantType: 'HUMAN', language: 'zh-cn' },
            { participantKey: 'human:second', participantType: 'HUMAN', language: 'fa' },
          ],
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      round: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;
    const context = await questionGenerationInputForMatch(tx, 'match-id', {
      category: 'science', difficulty: 'medium', language: 'ZH-CN',
      answerType: 'FREE_TEXT', timeLimitSeconds: 30,
    });
    expect(context.language).toBe('zh-CN');
    expect(context.requiredLocales).toEqual(['fa', 'zh-CN']);
  });

  it('rejects unknown participant locale snapshots before creating a generation job', async () => {
    const tx = {
      match: {
        findUnique: jest.fn().mockResolvedValue({
          participants: [
            { participantKey: 'human:first', participantType: 'HUMAN', language: 'xx' },
          ],
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      round: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;
    await expect(questionGenerationInputForMatch(tx, 'match-id', {
      category: 'science', difficulty: 'medium', language: 'xx',
      answerType: 'FREE_TEXT', timeLimitSeconds: 30,
    })).rejects.toThrow('Human participant locale snapshots are invalid');
  });

  it('bounds Provider prompt exclusions to the 100 most recent questions while retaining every exact exclusion', async () => {
    const createdAt = new Date('2026-12-31T00:00:00.000Z');
    const historicalQuestions = Array.from({ length: 105 }, (_, index) => ({
      question: {
        id: 'question-' + index,
        canonicalLanguage: 'en',
        answerType: 'FREE_TEXT',
        canonicalPrompt: 'Previously served prompt ' + index,
        canonicalOptions: null,
        contentFingerprint: 'fingerprint-' + index,
        createdAt: new Date(createdAt.getTime() + index * 1_000),
      },
    }));
    const tx = {
      match: {
        findUnique: jest.fn().mockResolvedValue({
          participants: [
            { participantKey: 'human:first', participantType: 'HUMAN', language: 'en' },
            { participantKey: 'human:second', participantType: 'HUMAN', language: 'en' },
          ],
        }),
        findMany: jest.fn().mockResolvedValue([{
          id: 'prior-match',
          participants: [
            { participantKey: 'human:first' },
            { participantKey: 'human:second' },
          ],
        }]),
      },
      round: { findMany: jest.fn().mockResolvedValue(historicalQuestions) },
    } as unknown as Prisma.TransactionClient;

    const context = await questionGenerationInputForMatch(tx, 'current-match', {
      category: 'science',
      difficulty: 'medium',
      language: 'en',
      answerType: 'FREE_TEXT',
      timeLimitSeconds: 30,
    });

    expect(context.excludedQuestionIds).toHaveLength(105);
    expect(context.excludedQuestionFingerprints).toHaveLength(105);
    expect(context.excludedQuestionPrompts).toHaveLength(100);
    expect(context.excludedQuestionPrompts).toEqual(
      Array.from({ length: 100 }, (_, index) =>
        'Previously served prompt ' + (104 - index),
      ),
    );
    expect(
      parseQuestionGenerationInput(context as unknown as Prisma.JsonValue)
        .excludedQuestionPrompts,
    ).toEqual(context.excludedQuestionPrompts);
  });

  it('deduplicates identical participant locales without changing the match language', async () => {
    const tx = {
      match: {
        findUnique: jest.fn().mockResolvedValue({
          participants: [
            { participantKey: 'human:first', participantType: 'HUMAN', language: 'fa' },
            { participantKey: 'human:second', participantType: 'HUMAN', language: 'fa' },
          ],
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      round: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;

    const context = await questionGenerationInputForMatch(tx, 'match-id', {
      category: 'science',
      difficulty: 'medium',
      language: 'fa',
      answerType: 'FREE_TEXT',
      timeLimitSeconds: 30,
    });

    expect(context.requiredLocales).toEqual(['fa']);
  });
});
