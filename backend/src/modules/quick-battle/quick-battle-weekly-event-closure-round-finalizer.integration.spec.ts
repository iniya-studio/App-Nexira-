import {
  AnswerStatus,
  JudgeDecision,
  JudgeStatus,
  QuickBattleStatus,
  QuickBattleWeeklyEventStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleRoundFinalizationWorker } from './quick-battle-round-finalization.worker';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

const WEEKLY_BOUNDARY_LOCK = 'nexira:quick-battle:weekly-event-boundary:v1';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

describe('Quick Battle weekly event closure / round finalizer PostgreSQL integration', () => {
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

  it('waits for an in-flight final-round completion and excludes a match completed after the weekly boundary', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: 'weekly-round-finalizer-closure-' + suffix,
        displayName: 'Weekly Round Finalizer Closure Integration',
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
    const startAt = new Date(currentWeekStart.getTime() - weekOffset * WEEK_MS);
    const endAt = new Date(startAt.getTime() + WEEK_MS);
    const startedAt = new Date(startAt.getTime() + 60_000);
    const roundStartedAt = new Date(startAt.getTime() + 90_000);
    const roundDeadlineAt = new Date(startAt.getTime() + 120_000);
    const blockerCompletedAt = new Date(startAt.getTime() + 180_000);

    let activeMatchId: string | undefined;
    let blockerMatchId: string | undefined;
    let eventId: string | undefined;
    let questionId: string | undefined;
    let roundId: string | undefined;
    let answerId: string | undefined;
    let releaseRoundLock = (): void => undefined;
    let holderPromise: Promise<void> | undefined;
    let finalizerPromise: Promise<boolean> | undefined;
    let closurePromise: Promise<boolean> | undefined;

    try {
      const [activeMatch, blockerMatch, question, event] = await Promise.all([
        prisma.quickBattleMatch.create({
          data: {
            userId: user.id,
            status: QuickBattleStatus.ACTIVE,
            language: 'en',
            roundsTarget: 10,
            currentRound: 10,
            startedAt,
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
            completedAt: blockerCompletedAt,
            weeklyRankingEligibleAtStart: true,
            eligibilityCheckedAt: startedAt,
          },
          select: { id: true },
        }),
        prisma.question.create({
          data: {
            canonicalLanguage: 'en',
            answerType: 'FREE_TEXT',
            canonicalPrompt: 'Weekly round finalizer boundary question ' + suffix,
            answerKey: 'answer',
            gradingRubric: {},
            localized: {},
            timeLimitSeconds: 30,
            contentVersion: 'integration-v1',
          },
          select: { id: true },
        }),
        prisma.quickBattleWeeklyEvent.create({
          data: { startAt, endAt },
          select: { id: true },
        }),
      ]);
      activeMatchId = activeMatch.id;
      blockerMatchId = blockerMatch.id;
      questionId = question.id;
      eventId = event.id;

      const round = await prisma.quickBattleRound.create({
        data: {
          matchId: activeMatch.id,
          questionId: question.id,
          roundNumber: 10,
          category: 'general',
          subcategoryId: 'general-knowledge',
          difficulty: 'medium',
          startedAt: roundStartedAt,
          deadlineAt: roundDeadlineAt,
        },
        select: { id: true },
      });
      roundId = round.id;

      const answer = await prisma.quickBattleAnswer.create({
        data: {
          matchId: activeMatch.id,
          roundId: round.id,
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: JudgeDecision.CORRECT,
          elapsedMs: 1_200,
          points: null,
          idempotencyKey: 'weekly-round-finalizer:' + activeMatch.id + ':10',
        },
        select: { id: true },
      });
      answerId = answer.id;

      let signalRoundLocked!: () => void;
      const roundLocked = new Promise<void>((resolve) => {
        signalRoundLocked = resolve;
      });
      let signalRelease!: () => void;
      const roundLockRelease = new Promise<void>((resolve) => {
        signalRelease = resolve;
      });
      releaseRoundLock = signalRelease;

      // Hold only the round row. The real finalizer must first take the shared
      // weekly boundary lock and lock the Match row before it waits on this round.
      holderPromise = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "QuickBattleRound" WHERE "id" = ${round.id}::uuid FOR UPDATE
        `;
        signalRoundLocked();
        await roundLockRelease;
      }, { maxWait: 5_000, timeout: 15_000 });
      await roundLocked;

      const finalizer = new QuickBattleRoundFinalizationWorker(prisma);
      const ingestion = new QuickBattleWeeklyIngestionWorker(prisma);
      const closure = new QuickBattleWeeklyEventClosureWorker(prisma, ingestion);

      finalizerPromise = finalizer.runOnce(activeMatch.id);
      await waitForBoundaryLock('ShareLock', true);

      closurePromise = closure.runOnce(event.id);
      await waitForBoundaryLock('ExclusiveLock', false);

      const beforeRelease = await prisma.quickBattleWeeklyEvent.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(beforeRelease.status).toBe(QuickBattleWeeklyEventStatus.OPEN);
      expect(beforeRelease.closingStartedAt).toBeNull();

      releaseRoundLock();
      await holderPromise;
      const [finalizerResult, closureResult] = await Promise.all([
        finalizerPromise,
        closurePromise,
      ]);

      expect(finalizerResult).toBe(true);
      expect(closureResult).toBe(true);

      const [completedMatch, blocker, persistedRound, persistedEvent, snapshotCount, processedCount] =
        await Promise.all([
          prisma.quickBattleMatch.findUniqueOrThrow({ where: { id: activeMatch.id } }),
          prisma.quickBattleMatch.findUniqueOrThrow({ where: { id: blockerMatch.id } }),
          prisma.quickBattleRound.findUniqueOrThrow({ where: { id: round.id } }),
          prisma.quickBattleWeeklyEvent.findUniqueOrThrow({ where: { id: event.id } }),
          prisma.quickBattleWeeklySnapshot.count({ where: { eventId: event.id } }),
          prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } }),
        ]);

      expect(completedMatch.status).toBe(QuickBattleStatus.COMPLETED);
      expect(completedMatch.completedAt).toBeInstanceOf(Date);
      expect((completedMatch.completedAt as Date).getTime()).toBeGreaterThanOrEqual(endAt.getTime());
      expect(persistedRound.completedAt).toBeInstanceOf(Date);
      expect(blocker.status).toBe(QuickBattleStatus.COMPLETED);
      expect(blocker.completedAt?.getTime()).toBeLessThan(endAt.getTime());
      expect(persistedEvent.status).toBe(QuickBattleWeeklyEventStatus.CLOSING);
      expect(persistedEvent.closedAt).toBeNull();
      expect(snapshotCount).toBe(0);
      expect(processedCount).toBe(0);
    } finally {
      releaseRoundLock();
      await Promise.allSettled([
        ...(holderPromise ? [holderPromise] : []),
        ...(finalizerPromise ? [finalizerPromise] : []),
        ...(closurePromise ? [closurePromise] : []),
      ]);
      if (eventId) {
        const snapshotCount = await prisma.quickBattleWeeklySnapshot.count({ where: { eventId } });
        if (snapshotCount === 0) {
          await prisma.quickBattleWeeklyEvent.delete({ where: { id: eventId } });
        }
      }
      if (answerId) {
        await prisma.quickBattleAnswer.delete({ where: { id: answerId } });
      }
      if (roundId) {
        await prisma.quickBattleRound.delete({ where: { id: roundId } });
      }
      if (activeMatchId) {
        await prisma.quickBattleMatch.delete({ where: { id: activeMatchId } });
      }
      if (blockerMatchId) {
        await prisma.quickBattleMatch.delete({ where: { id: blockerMatchId } });
      }
      if (questionId) {
        await prisma.question.delete({ where: { id: questionId } });
      }
      await prisma.user.delete({ where: { id: user.id } });
    }
  }, 20_000);
});
