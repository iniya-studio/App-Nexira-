import {
  AnswerStatus,
  JudgeDecision,
  JudgeStatus,
  QuickBattleStatus,
  UserStatus,
  QuickBattleWeeklyMatchDisposition,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';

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

        // Eligibility is a start-time snapshot: a user suspended after an
        // eligible match started must still receive the valid completed result.
        const zeroScoreMatch = await tx.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.ACTIVE,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
            startedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
          },
        });
        // QuickBattleRound.questionId is globally unique; use dedicated
        // question rows for this second match rather than reusing the first match's.
        const zeroScoreQuestions = await Promise.all(Array.from({ length: 10 }, (_, index) =>
          tx.question.create({
            data: {
              canonicalLanguage: 'en',
              answerType: 'FREE_TEXT',
              canonicalPrompt: 'Weekly zero-score integration question ' + (index + 1),
              answerKey: 'answer',
              gradingRubric: {},
              localized: {},
              timeLimitSeconds: 30,
              contentVersion: 'integration-v1',
            },
          }),
        ));
        const zeroScoreRounds = await Promise.all(Array.from({ length: 10 }, (_, index) =>
          tx.quickBattleRound.create({
            data: {
              matchId: zeroScoreMatch.id,
              questionId: zeroScoreQuestions[index].id,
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
          data: zeroScoreRounds.map((round, index) => ({
            matchId: zeroScoreMatch.id,
            roundId: round.id,
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: JudgeDecision.INCORRECT,
            elapsedMs: 1_200,
            points: 0,
            idempotencyKey: 'weekly-zero-score:' + zeroScoreMatch.id + ':' + (index + 1),
          })),
        });
        // Eligibility is captured at match start. Suspend the account after
        // that snapshot, then complete the match before writing its immutable result.
        await tx.user.update({
          where: { id: user.id },
          data: { status: UserStatus.SUSPENDED },
        });
        await tx.quickBattleMatch.update({
          where: { id: zeroScoreMatch.id },
          data: { status: QuickBattleStatus.COMPLETED, completedAt },
        });
        await tx.quickBattleResult.create({
          data: {
            matchId: zeroScoreMatch.id,
            scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
            totalPoints: 0,
            correctAnswers: 0,
            incorrectAnswers: 10,
            noResponseCount: 0,
            finalizedAt: completedAt,
          },
        });

        await expect(worker.runOnce(zeroScoreMatch.id)).resolves.toBe(true);
        const zeroScoreProcessed = await tx.quickBattleWeeklyProcessedMatch.findUniqueOrThrow({
          where: { matchId: zeroScoreMatch.id },
        });
        expect(zeroScoreProcessed).toMatchObject({
          userId: user.id,
          disposition: QuickBattleWeeklyMatchDisposition.ACCEPTED,
          exclusionReason: null,
        });
        const zeroScoreEntry = await tx.quickBattleWeeklyEntry.findUniqueOrThrow({
          where: {
            eventId_userId: { eventId: zeroScoreProcessed.eventId, userId: user.id },
          },
        });
        expect(zeroScoreEntry).toMatchObject({
          bestMatchId: zeroScoreMatch.id,
          totalPoints: 0,
          correctAnswers: 0,
          totalElapsedMs: 12_000,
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

  it('converges concurrent matches for one user to the best single result without touching standard XP or Ranking', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: 'weekly-concurrent-ingestion-' + suffix,
        displayName: 'Weekly Concurrent Ingestion Integration',
      },
    });

    const now = new Date();
    const currentWeekStart = new Date(Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    ));
    const daysSinceMonday = (currentWeekStart.getUTCDay() + 6) % 7;
    currentWeekStart.setUTCDate(currentWeekStart.getUTCDate() - daysSinceMonday);
    const weekOffset = 2 + (Number.parseInt(suffix.slice(0, 4), 16) % 4_000);
    const startAt = new Date(currentWeekStart.getTime() - weekOffset * 7 * 24 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    const startedAt = new Date(startAt.getTime() + 60_000);
    const event = await prisma.quickBattleWeeklyEvent.create({
      data: { startAt, endAt },
      select: { id: true },
    });

    const matchIds: string[] = [];
    const questionIds: string[] = [];

    async function createCompletedMatch(correctAnswers: number, completedAt: Date): Promise<string> {
      const match = await prisma.quickBattleMatch.create({
        data: {
          userId: user.id,
          status: QuickBattleStatus.COMPLETED,
          language: 'en',
          roundsTarget: 10,
          currentRound: 10,
          scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
          startedAt,
          completedAt,
          weeklyRankingEligibleAtStart: true,
          eligibilityCheckedAt: startedAt,
        },
        select: { id: true },
      });
      matchIds.push(match.id);

      const questions = await Promise.all(Array.from({ length: 10 }, (_, index) =>
        prisma.question.create({
          data: {
            canonicalLanguage: 'en',
            answerType: 'FREE_TEXT',
            canonicalPrompt: 'Weekly concurrent ingestion ' + suffix + ' ' + match.id + ' ' + (index + 1),
            answerKey: 'answer',
            gradingRubric: {},
            localized: {},
            timeLimitSeconds: 30,
            contentVersion: 'integration-v1',
          },
          select: { id: true },
        }),
      ));
      questionIds.push(...questions.map((question) => question.id));

      const rounds = await Promise.all(questions.map((question, index) =>
        prisma.quickBattleRound.create({
          data: {
            matchId: match.id,
            questionId: question.id,
            roundNumber: index + 1,
            category: 'general',
            subcategoryId: 'general-knowledge',
            difficulty: 'medium',
            startedAt,
            deadlineAt: completedAt,
            completedAt,
          },
          select: { id: true },
        }),
      ));

      await prisma.quickBattleAnswer.createMany({
        data: rounds.map((round, index) => ({
          matchId: match.id,
          roundId: round.id,
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: index < correctAnswers ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT,
          elapsedMs: 1_200,
          points: index < correctAnswers ? 148 : 0,
          idempotencyKey: 'weekly-concurrent-ingestion:' + match.id + ':' + (index + 1),
        })),
      });

      await prisma.quickBattleResult.create({
        data: {
          matchId: match.id,
          scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
          totalPoints: correctAnswers * 148,
          correctAnswers,
          incorrectAnswers: 10 - correctAnswers,
          noResponseCount: 0,
          finalizedAt: completedAt,
        },
      });

      return match.id;
    }

    async function readStandardProgressFootprint() {
      return prisma.$queryRaw<Array<{
        xpTransactions: number;
        userProgressRows: number;
        seasonalRankingRows: number;
        globalRankingRows: number;
        rankingTransactions: number;
      }>>`
        SELECT
          (SELECT COUNT(*)::int FROM "XPTransaction" WHERE "userId" = ${user.id}::uuid) AS "xpTransactions",
          (SELECT COUNT(*)::int FROM "UserProgress" WHERE "userId" = ${user.id}::uuid) AS "userProgressRows",
          (SELECT COUNT(*)::int FROM "UserRanking" WHERE "userId" = ${user.id}::uuid) AS "seasonalRankingRows",
          (SELECT COUNT(*)::int FROM "GlobalUserRanking" WHERE "userId" = ${user.id}::uuid) AS "globalRankingRows",
          (SELECT COUNT(*)::int FROM "RankingTransaction" WHERE "userId" = ${user.id}::uuid) AS "rankingTransactions"
      `;
    }

    try {
      const standardFootprintBefore = await readStandardProgressFootprint();
      const completedAt = new Date(startAt.getTime() + 120_000);
      const [lowerMatchId, middleMatchId, bestMatchId] = await Promise.all([
        createCompletedMatch(7, completedAt),
        createCompletedMatch(8, new Date(completedAt.getTime() + 1_000)),
        createCompletedMatch(9, new Date(completedAt.getTime() + 2_000)),
      ]);

      const workers = [
        new QuickBattleWeeklyIngestionWorker(prisma),
        new QuickBattleWeeklyIngestionWorker(prisma),
        new QuickBattleWeeklyIngestionWorker(prisma),
      ];
      const outcomes = await Promise.all([
        workers[0].runOnce(lowerMatchId),
        workers[1].runOnce(middleMatchId),
        workers[2].runOnce(bestMatchId),
      ]);
      expect(outcomes).toEqual([true, true, true]);

      const [entry, processedCount, entryCount, standardFootprintAfter] = await Promise.all([
        prisma.quickBattleWeeklyEntry.findUniqueOrThrow({
          where: { eventId_userId: { eventId: event.id, userId: user.id } },
        }),
        prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } }),
        prisma.quickBattleWeeklyEntry.count({ where: { eventId: event.id } }),
        readStandardProgressFootprint(),
      ]);

      expect(processedCount).toBe(3);
      expect(entryCount).toBe(1);
      expect(entry).toMatchObject({
        eventId: event.id,
        userId: user.id,
        bestMatchId,
        totalPoints: 1_332,
        correctAnswers: 9,
        totalElapsedMs: 12_000,
      });
      expect(standardFootprintAfter).toEqual(standardFootprintBefore);
    } finally {
      // A committed weekly processed-match ledger is intentionally append-only.
      // Keep its complete fixture graph in the disposable CI PostgreSQL database;
      // deleting the ledger or any referenced parent would violate that contract.
      const hasImmutableLedger = event
        ? (await prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } })) > 0
        : false;
      if (!hasImmutableLedger) {
        if (event) {
          await prisma.quickBattleWeeklyEntry.deleteMany({ where: { eventId: event.id } });
          await prisma.quickBattleWeeklyEvent.delete({ where: { id: event.id } });
        }
        if (matchIds.length > 0) {
          await prisma.quickBattleAnswer.deleteMany({ where: { matchId: { in: matchIds } } });
          await prisma.quickBattleRound.deleteMany({ where: { matchId: { in: matchIds } } });
          await prisma.quickBattleResult.deleteMany({ where: { matchId: { in: matchIds } } });
          await prisma.quickBattleMatch.deleteMany({ where: { id: { in: matchIds } } });
        }
        if (questionIds.length > 0) {
          await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
        }
        await prisma.user.delete({ where: { id: user.id } });
      }
    }
  }, 30_000);


  it('does not ingest guest, cancelled or voided matches', async () => {
    try {
      await prisma.$transaction(async (tx) => {
        const suffix = randomUUID();
        const user = await tx.user.create({
          data: {
            username: 'weekly-ineligible-status-' + suffix,
            displayName: 'Weekly Ineligible Status Integration',
          },
          select: { id: true },
        });
        const guest = await tx.guestIdentity.create({
          data: { displayName: 'Weekly Guest ' + suffix },
          select: { id: true },
        });
        const startedAt = new Date('2200-06-15T12:00:00.000Z');
        const completedAt = new Date(startedAt.getTime() + 60_000);
        const commonMatchData = {
          language: 'en',
          roundsTarget: 10,
          currentRound: 10,
          scoringPolicyVersion: 'legacy-weekly-policy-v0',
          startedAt,
          eligibilityCheckedAt: startedAt,
          completedAt,
        };

        const matches = await Promise.all([
          tx.quickBattleMatch.create({
            data: {
              ...commonMatchData,
              userId: user.id,
              status: QuickBattleStatus.CANCELLED,
              weeklyRankingEligibleAtStart: true,
            },
            select: { id: true },
          }),
          tx.quickBattleMatch.create({
            data: {
              ...commonMatchData,
              userId: user.id,
              status: QuickBattleStatus.VOIDED,
              weeklyRankingEligibleAtStart: true,
              voidedAt: completedAt,
              voidReason: 'TECHNICAL_FAILURE',
            },
            select: { id: true },
          }),
          tx.quickBattleMatch.create({
            data: {
              ...commonMatchData,
              guestIdentityId: guest.id,
              status: QuickBattleStatus.COMPLETED,
              weeklyRankingEligibleAtStart: false,
            },
            select: { id: true },
          }),
        ]);

        const workerPrisma = {
          quickBattleMatch: tx.quickBattleMatch,
          $transaction: async (callback: (client: typeof tx) => Promise<boolean>) => callback(tx),
        } as unknown as PrismaService;
        const worker = new QuickBattleWeeklyIngestionWorker(workerPrisma);

        for (const match of matches) {
          await expect(worker.runOnce(match.id)).resolves.toBe(false);
        }

        expect(await tx.quickBattleWeeklyProcessedMatch.count({
          where: { matchId: { in: matches.map((match) => match.id) } },
        })).toBe(0);
        expect(await tx.quickBattleWeeklyEntry.count({
          where: { userId: user.id },
        })).toBe(0);

        throw new Error(ROLLBACK_MARKER);
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== ROLLBACK_MARKER) throw error;
    }
  });

  it('assigns a match started before the boundary to the next UTC weekly event', async () => {
    try {
      await prisma.$transaction(async (tx) => {
        const suffix = randomUUID();
        const user = await tx.user.create({
          data: {
            username: 'weekly-cross-boundary-' + suffix,
            displayName: 'Weekly Cross-Boundary Integration',
          },
        });
        const startedAt = new Date('2200-06-15T12:00:00.000Z');
        const weekStart = new Date(Date.UTC(
          startedAt.getUTCFullYear(),
          startedAt.getUTCMonth(),
          startedAt.getUTCDate(),
        ));
        weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
        const boundary = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
        const nextWeekEnd = new Date(boundary.getTime() + 7 * 24 * 60 * 60 * 1000);
        const oldEvent = await tx.quickBattleWeeklyEvent.create({
          data: { startAt: weekStart, endAt: boundary },
          select: { id: true },
        });
        const match = await tx.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.ACTIVE,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
            startedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
          },
          select: { id: true },
        });
        const questions = await Promise.all(Array.from({ length: 10 }, (_, index) =>
          tx.question.create({
            data: {
              canonicalLanguage: 'en',
              answerType: 'FREE_TEXT',
              canonicalPrompt: 'Weekly cross-boundary ' + suffix + ' question ' + (index + 1),
              answerKey: 'answer',
              gradingRubric: {},
              localized: {},
              timeLimitSeconds: 30,
              contentVersion: 'integration-v1',
            },
            select: { id: true },
          }),
        ));
        const rounds = await Promise.all(questions.map((question, index) =>
          tx.quickBattleRound.create({
            data: {
              matchId: match.id,
              questionId: question.id,
              roundNumber: index + 1,
              category: 'general',
              subcategoryId: 'general-knowledge',
              difficulty: 'medium',
              startedAt: new Date(boundary.getTime() - 60_000),
              deadlineAt: boundary,
              completedAt: boundary,
            },
            select: { id: true },
          }),
        ));
        await tx.quickBattleAnswer.createMany({
          data: rounds.map((round, index) => ({
            matchId: match.id,
            roundId: round.id,
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: JudgeDecision.INCORRECT,
            elapsedMs: 1_200,
            points: 0,
            idempotencyKey: 'weekly-cross-boundary:' + match.id + ':' + (index + 1),
          })),
        });

        // The match starts in the old event but is completed exactly at its
        // exclusive endAt, so it must be ingested into the following UTC week.
        await tx.quickBattleMatch.update({
          where: { id: match.id },
          data: { status: QuickBattleStatus.COMPLETED, completedAt: boundary },
        });
        await tx.quickBattleResult.create({
          data: {
            matchId: match.id,
            scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
            totalPoints: 0,
            correctAnswers: 0,
            incorrectAnswers: 10,
            noResponseCount: 0,
            finalizedAt: boundary,
          },
        });

        const workerPrisma = {
          quickBattleMatch: tx.quickBattleMatch,
          $transaction: async (callback: (client: typeof tx) => Promise<boolean>) => callback(tx),
        } as unknown as PrismaService;
        const worker = new QuickBattleWeeklyIngestionWorker(workerPrisma);
        await expect(worker.runOnce(match.id)).resolves.toBe(true);
        // A duplicate delivery/retry for the same accepted match must not
        // create a second ledger row or a second contribution.
        await expect(worker.runOnce(match.id)).resolves.toBe(false);

        const processed = await tx.quickBattleWeeklyProcessedMatch.findUniqueOrThrow({
          where: { matchId: match.id },
        });
        const nextEvent = await tx.quickBattleWeeklyEvent.findUniqueOrThrow({
          where: { id: processed.eventId },
        });
        const nextWeekEntry = await tx.quickBattleWeeklyEntry.findUniqueOrThrow({
          where: { eventId_userId: { eventId: nextEvent.id, userId: user.id } },
        });
        const [processedCount, nextWeekEntryCount, oldWeekEntryCount] = await Promise.all([
          tx.quickBattleWeeklyProcessedMatch.count({ where: { matchId: match.id } }),
          tx.quickBattleWeeklyEntry.count({ where: { eventId: nextEvent.id, userId: user.id } }),
          tx.quickBattleWeeklyEntry.count({ where: { eventId: oldEvent.id, userId: user.id } }),
        ]);

        expect(processedCount).toBe(1);
        expect(nextWeekEntryCount).toBe(1);
        expect(oldWeekEntryCount).toBe(0);
        expect(startedAt.getTime()).toBeLessThan(boundary.getTime());
        expect(processed).toMatchObject({
          matchId: match.id,
          userId: user.id,
          disposition: QuickBattleWeeklyMatchDisposition.ACCEPTED,
          exclusionReason: null,
        });
        expect(nextEvent).toMatchObject({
          id: processed.eventId,
          startAt: boundary,
          endAt: nextWeekEnd,
        });
        expect(nextWeekEntry).toMatchObject({
          eventId: nextEvent.id,
          userId: user.id,
          bestMatchId: match.id,
          totalPoints: 0,
          correctAnswers: 0,
          totalElapsedMs: 12_000,
        });
        expect(await tx.quickBattleWeeklyEntry.count({
          where: { eventId: oldEvent.id, userId: user.id },
        })).toBe(0);

        throw new Error(ROLLBACK_MARKER);
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== ROLLBACK_MARKER) throw error;
    }
  });

});
