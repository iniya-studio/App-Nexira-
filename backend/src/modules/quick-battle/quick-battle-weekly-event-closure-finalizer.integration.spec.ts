import {
  AnswerStatus,
  JudgeDecision,
  JudgeStatus,
  Prisma,
  QuickBattleStatus,
  QuickBattleWeeklyEventStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleResultFinalizationWorker } from './quick-battle-result-finalization.worker';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

const WEEKLY_BOUNDARY_LOCK = 'nexira:quick-battle:weekly-event-boundary:v1';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ROLLBACK_MARKER = 'ROLLBACK_WEEKLY_RESULT_FINALIZER_CONCURRENCY_FIXTURE';

describe('Quick Battle weekly event closure / result finalizer PostgreSQL integration', () => {
  const prisma = new PrismaService();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function waitForBoundaryLock(mode: 'ShareLock' | 'ExclusiveLock', granted: boolean): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const locks = await prisma.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS "count"
        FROM pg_locks
        WHERE locktype = 'advisory'
          AND classid = ((hashtext(${WEEKLY_BOUNDARY_LOCK})::bigint >> 32) & 4294967295)::oid
          AND objid = (hashtext(${WEEKLY_BOUNDARY_LOCK})::bigint & 4294967295)::oid
          AND objsubid = 1
          AND mode = ${mode}
          AND granted = ${granted}
      `;
      if ((locks[0]?.count ?? 0) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(
      'Timed out waiting for weekly boundary advisory lock: ' + mode + ', granted=' + granted,
    );
  }

  it('keeps closure behind an in-flight result finalizer and leaves another unresolved match pending', async () => {
    const suffix = randomUUID();
    const username = 'weekly-finalizer-closure-' + suffix;
    const user = await prisma.user.create({
      data: {
        username,
        displayName: 'Weekly Finalizer Closure Integration',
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
    const weekOffset = 2 + (Number.parseInt(suffix.slice(0, 4), 16) % 4000);
    const startAt = new Date(currentWeekStart.getTime() - weekOffset * WEEK_MS);
    const endAt = new Date(startAt.getTime() + WEEK_MS);
    const startedAt = new Date(startAt.getTime() + 60_000);
    const finalizerCompletedAt = new Date(startAt.getTime() + 120_000);
    const remainingCompletedAt = new Date(startAt.getTime() + 180_000);

    let finalizerMatchId: string | undefined;
    let remainingMatchId: string | undefined;
    let eventId: string | undefined;
    let releaseRowLock = (): void => undefined;
    let holderPromise: Promise<void> | undefined;
    let finalizerPromise: Promise<boolean> | undefined;
    let closurePromise: Promise<boolean> | undefined;

    try {
      const [finalizerMatch, remainingMatch, event] = await Promise.all([
        prisma.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.COMPLETED,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            startedAt,
            completedAt: finalizerCompletedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
          },
          select: { id: true },
        }),
        prisma.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.COMPLETED,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            startedAt,
            completedAt: remainingCompletedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
          },
          select: { id: true },
        }),
        prisma.quickBattleWeeklyEvent.create({
          data: { startAt, endAt },
          select: { id: true },
        }),
      ]);
      finalizerMatchId = finalizerMatch.id;
      remainingMatchId = remainingMatch.id;
      eventId = event.id;

      let signalRowLocked!: () => void;
      const rowLocked = new Promise<void>((resolve) => {
        signalRowLocked = resolve;
      });
      let signalRelease!: () => void;
      const rowLockRelease = new Promise<void>((resolve) => {
        signalRelease = resolve;
      });
      releaseRowLock = signalRelease;

      // Hold the match row so the real finalizer pauses after acquiring its shared
      // boundary lock. This gives the closure worker a deterministic lock-order race.
      holderPromise = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "QuickBattleMatch" WHERE "id" = ${finalizerMatch.id}::uuid FOR UPDATE
        `;
        signalRowLocked();
        await rowLockRelease;
      }, { maxWait: 5_000, timeout: 15_000 });
      await rowLocked;

      const finalizer = new QuickBattleResultFinalizationWorker(prisma);
      const ingestion = new QuickBattleWeeklyIngestionWorker(prisma);
      const closure = new QuickBattleWeeklyEventClosureWorker(prisma, ingestion);

      finalizerPromise = finalizer.runOnce(finalizerMatch.id);
      await waitForBoundaryLock('ShareLock', true);

      closurePromise = closure.runOnce(event.id);
      await waitForBoundaryLock('ExclusiveLock', false);

      const beforeRelease = await prisma.quickBattleWeeklyEvent.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(beforeRelease.status).toBe(QuickBattleWeeklyEventStatus.OPEN);
      expect(beforeRelease.closingStartedAt).toBeNull();

      // The finalizer now owns the shared lock and can finish its row transition.
      // Closure must acquire the exclusive lock only after that transaction commits.
      releaseRowLock();
      await holderPromise;
      const [finalizerResult, closureResult] = await Promise.all([
        finalizerPromise,
        closurePromise,
      ]);

      expect(finalizerResult).toBe(false);
      expect(closureResult).toBe(true);

      const [persistedFinalizerMatch, persistedRemainingMatch, persistedEvent, snapshotCount, processedCount] =
        await Promise.all([
          prisma.quickBattleMatch.findUniqueOrThrow({ where: { id: finalizerMatch.id } }),
          prisma.quickBattleMatch.findUniqueOrThrow({ where: { id: remainingMatch.id } }),
          prisma.quickBattleWeeklyEvent.findUniqueOrThrow({ where: { id: event.id } }),
          prisma.quickBattleWeeklySnapshot.count({ where: { eventId: event.id } }),
          prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } }),
        ]);

      expect(persistedFinalizerMatch.status).toBe(QuickBattleStatus.VOIDED);
      expect(persistedFinalizerMatch.voidReason).toBe('QB_RESULT_INVALID_ROUND_COUNT');
      expect(persistedRemainingMatch.status).toBe(QuickBattleStatus.COMPLETED);
      expect(persistedEvent.status).toBe(QuickBattleWeeklyEventStatus.CLOSING);
      expect(persistedEvent.closingStartedAt).toBeInstanceOf(Date);
      expect(persistedEvent.closedAt).toBeNull();
      expect(snapshotCount).toBe(0);
      expect(processedCount).toBe(0);
    } finally {
      releaseRowLock();
      await Promise.allSettled([
        ...(holderPromise ? [holderPromise] : []),
        ...(finalizerPromise ? [finalizerPromise] : []),
        ...(closurePromise ? [closurePromise] : []),
      ]);
      if (eventId) {
        await prisma.quickBattleWeeklyEvent.delete({ where: { id: eventId } });
      }
      if (finalizerMatchId) {
        await prisma.quickBattleMatch.delete({ where: { id: finalizerMatchId } });
      }
      if (remainingMatchId) {
        await prisma.quickBattleMatch.delete({ where: { id: remainingMatchId } });
      }
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('keeps closure behind a successful result-finalization transaction until its commit or rollback', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: 'weekly-finalizer-valid-' + suffix,
        displayName: 'Weekly Valid Finalizer Integration',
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
    const weekOffset = 5_000 + (Number.parseInt(suffix.slice(0, 4), 16) % 4_000);
    const startAt = new Date(currentWeekStart.getTime() - weekOffset * WEEK_MS);
    const endAt = new Date(startAt.getTime() + WEEK_MS);
    const startedAt = new Date(startAt.getTime() + 60_000);
    const completedAt = new Date(startAt.getTime() + 120_000);

    let matchId: string | undefined;
    let eventId: string | undefined;
    const questionIds: string[] = [];
    const roundIds: string[] = [];
    const answerIds: string[] = [];
    let releaseFinalizer = (): void => undefined;
    let finalizerPromise: Promise<boolean> | undefined;
    let closurePromise: Promise<boolean> | undefined;
    let uncommittedTotalPoints: number | undefined;
    let uncommittedCorrectAnswers: number | undefined;
    let uncommittedAnswerPoints: Array<number | null> = [];

    try {
      const match = await prisma.quickBattleMatch.create({
        data: {
          userId: user.id,
          status: QuickBattleStatus.COMPLETED,
          language: 'en',
          roundsTarget: 10,
          currentRound: 10,
          startedAt,
          completedAt,
          weeklyRankingEligibleAtStart: true,
          eligibilityCheckedAt: startedAt,
        },
        select: { id: true },
      });
      matchId = match.id;

      const questions = await Promise.all(Array.from({ length: 10 }, (_, index) =>
        prisma.question.create({
          data: {
            canonicalLanguage: 'en',
            answerType: 'FREE_TEXT',
            canonicalPrompt: 'Weekly finalizer integration question ' + suffix + ' ' + (index + 1),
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
      roundIds.push(...rounds.map((round) => round.id));

      const answers = await Promise.all(rounds.map((round, index) =>
        prisma.quickBattleAnswer.create({
          data: {
            matchId: match.id,
            roundId: round.id,
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: JudgeDecision.CORRECT,
            elapsedMs: 1_200,
            points: null,
            idempotencyKey: 'weekly-finalizer-valid:' + match.id + ':' + (index + 1),
          },
          select: { id: true },
        }),
      ));
      answerIds.push(...answers.map((answer) => answer.id));

      const event = await prisma.quickBattleWeeklyEvent.create({
        data: { startAt, endAt },
        select: { id: true },
      });
      eventId = event.id;

      let signalResultWritten!: () => void;
      const resultWritten = new Promise<void>((resolve) => {
        signalResultWritten = resolve;
      });
      let signalRelease!: () => void;
      const finalizerRelease = new Promise<void>((resolve) => {
        signalRelease = resolve;
      });
      releaseFinalizer = signalRelease;

      // Run the real successful finalization logic in PostgreSQL, inspect the
      // uncommitted Result and answer scores, then force rollback after Closure
      // has queued for the exclusive boundary lock.
      const transactionalPrisma = {
        quickBattleMatch: prisma.quickBattleMatch,
        $transaction: (callback: (tx: Prisma.TransactionClient) => Promise<boolean>) =>
          prisma.$transaction(async (tx) => {
            await callback(tx);
            const result = await tx.quickBattleResult.findUniqueOrThrow({
              where: { matchId: match.id },
              select: { totalPoints: true, correctAnswers: true },
            });
            const scoredAnswers = await tx.quickBattleAnswer.findMany({
              where: { matchId: match.id },
              select: { points: true },
            });
            uncommittedTotalPoints = result.totalPoints;
            uncommittedCorrectAnswers = result.correctAnswers;
            uncommittedAnswerPoints = scoredAnswers.map((answer) => answer.points);
            signalResultWritten();
            await finalizerRelease;
            throw new Error(ROLLBACK_MARKER);
          }, { maxWait: 5_000, timeout: 15_000 }),
      } as unknown as PrismaService;

      const finalizer = new QuickBattleResultFinalizationWorker(transactionalPrisma);
      const finalizerFailure = finalizer.runOnce(match.id).then(
        () => null,
        (error: unknown) => error,
      );
      finalizerPromise = finalizerFailure.then((error) => {
        if (!(error instanceof Error) || error.message !== ROLLBACK_MARKER) {
          throw error instanceof Error ? error : new Error('Result finalizer failed for an unexpected reason');
        }
        return false;
      });

      await resultWritten;
      expect(uncommittedTotalPoints).toBeGreaterThan(0);
      expect(uncommittedTotalPoints).toBeLessThanOrEqual(1_500);
      expect(uncommittedCorrectAnswers).toBe(10);
      expect(uncommittedAnswerPoints).toHaveLength(10);
      expect(uncommittedAnswerPoints.every((points) => Number.isSafeInteger(points) && (points as number) > 0)).toBe(true);
      await waitForBoundaryLock('ShareLock', true);

      const deferredIngestion = {
        runOnce: jest.fn().mockResolvedValue(false),
      } as unknown as QuickBattleWeeklyIngestionWorker;
      const closure = new QuickBattleWeeklyEventClosureWorker(prisma, deferredIngestion);
      closurePromise = closure.runOnce(event.id);

      await waitForBoundaryLock('ExclusiveLock', false);
      const beforeRelease = await prisma.quickBattleWeeklyEvent.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(beforeRelease.status).toBe(QuickBattleWeeklyEventStatus.OPEN);
      expect(beforeRelease.closingStartedAt).toBeNull();

      releaseFinalizer();
      const [finalizerResult, closureResult] = await Promise.all([
        finalizerPromise,
        closurePromise,
      ]);

      expect(finalizerResult).toBe(false);
      expect(closureResult).toBe(true);
      expect(deferredIngestion.runOnce).not.toHaveBeenCalled();

      const [persistedMatch, persistedEvent, resultCount, persistedAnswerPoints, snapshotCount] =
        await Promise.all([
          prisma.quickBattleMatch.findUniqueOrThrow({ where: { id: match.id } }),
          prisma.quickBattleWeeklyEvent.findUniqueOrThrow({ where: { id: event.id } }),
          prisma.quickBattleResult.count({ where: { matchId: match.id } }),
          prisma.quickBattleAnswer.findMany({ where: { matchId: match.id }, select: { points: true } }),
          prisma.quickBattleWeeklySnapshot.count({ where: { eventId: event.id } }),
        ]);

      expect(persistedMatch.status).toBe(QuickBattleStatus.COMPLETED);
      expect(persistedEvent.status).toBe(QuickBattleWeeklyEventStatus.CLOSING);
      expect(persistedEvent.closedAt).toBeNull();
      expect(resultCount).toBe(0);
      expect(persistedAnswerPoints.every((answer) => answer.points === null)).toBe(true);
      expect(snapshotCount).toBe(0);
    } finally {
      releaseFinalizer();
      await Promise.allSettled([
        ...(finalizerPromise ? [finalizerPromise] : []),
        ...(closurePromise ? [closurePromise] : []),
      ]);
      if (eventId) {
        await prisma.quickBattleWeeklyEvent.delete({ where: { id: eventId } });
      }
      if (matchId) {
        await prisma.quickBattleAnswer.deleteMany({ where: { matchId } });
        await prisma.quickBattleRound.deleteMany({ where: { matchId } });
        await prisma.quickBattleMatch.delete({ where: { id: matchId } });
      }
      if (questionIds.length > 0) {
        await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
      }
      await prisma.user.delete({ where: { id: user.id } });
    }
  }, 20_000);

});
