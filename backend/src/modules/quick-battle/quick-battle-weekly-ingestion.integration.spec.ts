import {
  AnswerStatus,
  JudgeDecision,
  JudgeStatus,
  QuickBattleStatus,
  QuickBattleWeeklyMatchDisposition,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';

const ROLLBACK_MARKER = 'ROLLBACK_WEEKLY_INGESTION_INTEGRATION_FIXTURE';

describe('Quick Battle weekly ingestion PostgreSQL integration', () => {
  const prisma = new PrismaService();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('persists an exclusion disposition without mutating the immutable match or result', async () => {
    try {
      await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username: 'weekly-exclusion-' + randomUUID(),
            displayName: 'Weekly Exclusion Integration',
          },
        });
        const startedAt = new Date('2200-06-15T12:00:00.000Z');
        const completedAt = new Date(startedAt.getTime() + 60_000);
        const match = await tx.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.COMPLETED,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            startedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
            completedAt,
          },
        });

        const questions = await Promise.all(Array.from({ length: 10 }, (_, index) =>
          tx.question.create({
            data: {
              canonicalLanguage: 'en',
              answerType: 'FREE_TEXT',
              canonicalPrompt: 'Weekly exclusion integration question ' + (index + 1),
              answerKey: 'answer',
              gradingRubric: {},
              localized: {},
              timeLimitSeconds: 30,
              contentVersion: 'integration-v1',
            },
          }),
        ));
        const rounds = await Promise.all(Array.from({ length: 10 }, (_, index) =>
          tx.quickBattleRound.create({
            data: {
              matchId: match.id,
              questionId: questions[index].id,
              roundNumber: index + 1,
              category: 'general',
              subcategoryId: 'general-knowledge',
              difficulty: 'medium',
              startedAt,
              deadlineAt: completedAt,
              completedAt,
            },
          }),
        ));

        await tx.quickBattleAnswer.createMany({
          data: rounds.map((round, index) => ({
            matchId: match.id,
            roundId: round.id,
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: index < 7 ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT,
            elapsedMs: 1_200,
            points: index < 7 ? 148 : 0,
            idempotencyKey: 'weekly-exclusion:' + match.id + ':' + (index + 1),
          })),
        });

        await tx.quickBattleResult.create({
          data: {
            matchId: match.id,
            scoringPolicyVersion: 'quick-battle-score-v1',
            totalPoints: 1_036,
            correctAnswers: 6,
            incorrectAnswers: 4,
            noResponseCount: 0,
            finalizedAt: completedAt,
          },
        });

        const legacyPolicyMatch = await tx.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.COMPLETED,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            startedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
            completedAt,
            scoringPolicyVersion: 'quick-battle-score-legacy-v0',
          },
        });

        const workerPrisma = {
          quickBattleMatch: tx.quickBattleMatch,
          $transaction: async (callback: (client: typeof tx) => Promise<boolean>) => callback(tx),
        } as unknown as PrismaService;
        const worker = new QuickBattleWeeklyIngestionWorker(workerPrisma);

        await expect(worker.runOnce(match.id)).resolves.toBe(true);

        const processed = await tx.quickBattleWeeklyProcessedMatch.findUniqueOrThrow({
          where: { matchId: match.id },
        });
        expect(processed).toMatchObject({
          matchId: match.id,
          userId: user.id,
          disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
          exclusionReason: 'RESULT_SUMMARY_MISMATCH',
        });
        expect(await tx.quickBattleWeeklyEntry.count({ where: { eventId: processed.eventId } })).toBe(0);

        const [persistedMatch, persistedResult] = await Promise.all([
          tx.quickBattleMatch.findUniqueOrThrow({ where: { id: match.id } }),
          tx.quickBattleResult.findUniqueOrThrow({ where: { matchId: match.id } }),
        ]);
        expect(persistedMatch.status).toBe(QuickBattleStatus.COMPLETED);
        expect(persistedResult.totalPoints).toBe(1_036);
        expect(persistedResult.correctAnswers).toBe(6);
        expect(persistedResult.incorrectAnswers).toBe(4);

        await expect(worker.runOnce(legacyPolicyMatch.id)).resolves.toBe(true);
        const legacyPolicyProcessed = await tx.quickBattleWeeklyProcessedMatch.findUniqueOrThrow({
          where: { matchId: legacyPolicyMatch.id },
        });
        expect(legacyPolicyProcessed).toMatchObject({
          matchId: legacyPolicyMatch.id,
          userId: user.id,
          disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
          exclusionReason: 'SCORING_POLICY_MISMATCH',
        });

        // A row created without disposition uses ACCEPTED, preserving the meaning
        // of pre-migration processed-match records and legacy insertion callers.
        const legacyMatch = await tx.quickBattleMatch.create({
          data: { userId: user.id, language: 'en' },
        });
        const legacyProcessed = await tx.quickBattleWeeklyProcessedMatch.create({
          data: {
            eventId: processed.eventId,
            matchId: legacyMatch.id,
            userId: user.id,
          },
        });
        expect(legacyProcessed.disposition).toBe(QuickBattleWeeklyMatchDisposition.ACCEPTED);
        expect(legacyProcessed.exclusionReason).toBeNull();

        throw new Error(ROLLBACK_MARKER);
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== ROLLBACK_MARKER) throw error;
    }
  });
});
