import {
  Prisma,
  QuickBattleStatus,
  QuickBattleWeeklyEventStatus,
  QuickBattleWeeklyMatchDisposition,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

const WEEKLY_BOUNDARY_LOCK = 'nexira:quick-battle:weekly-event-boundary:v1';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ROLLBACK_MARKER = 'ROLLBACK_WEEKLY_INGESTION_CONCURRENCY_FIXTURE';

describe('Quick Battle weekly event closure / ingestion PostgreSQL integration', () => {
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

  it('keeps closure behind an in-flight ingestion transaction and does not freeze a rolled-back ledger write', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: 'weekly-ingestion-closure-' + suffix,
        displayName: 'Weekly Ingestion Closure Integration',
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
    const completedAt = new Date(startAt.getTime() + 120_000);

    let matchId: string | undefined;
    let eventId: string | undefined;
    let releaseIngestion = (): void => undefined;
    let ingestionPromise: Promise<boolean> | undefined;
    let closurePromise: Promise<boolean> | undefined;
    let uncommittedDisposition: QuickBattleWeeklyMatchDisposition | undefined;
    let uncommittedReason: string | null | undefined;

    try {
      const match = await prisma.quickBattleMatch.create({
        data: {
          userId: user.id,
          status: QuickBattleStatus.COMPLETED,
          language: 'en',
          roundsTarget: 10,
          currentRound: 10,
          scoringPolicyVersion: 'quick-battle-score-legacy-v0',
          startedAt,
          completedAt,
          weeklyRankingEligibleAtStart: true,
          eligibilityCheckedAt: startedAt,
        },
        select: { id: true },
      });
      matchId = match.id;

      const event = await prisma.quickBattleWeeklyEvent.create({
        data: { startAt, endAt },
        select: { id: true },
      });
      eventId = event.id;

      let signalIngestionWritten!: () => void;
      const ingestionWritten = new Promise<void>((resolve) => {
        signalIngestionWritten = resolve;
      });
      let signalRelease!: () => void;
      const ingestionRelease = new Promise<void>((resolve) => {
        signalRelease = resolve;
      });
      releaseIngestion = signalRelease;

      // The real ingestion worker writes its exclusion ledger inside a real
      // PostgreSQL transaction, then pauses before commit. Throwing the marker
      // after release forces a rollback so the fixture leaves no immutable row.
      const transactionalPrisma = {
        quickBattleMatch: prisma.quickBattleMatch,
        $transaction: (callback: (tx: Prisma.TransactionClient) => Promise<boolean>) =>
          prisma.$transaction(async (tx) => {
            const result = await callback(tx);
            const ledger = await tx.quickBattleWeeklyProcessedMatch.findUniqueOrThrow({
              where: { matchId: match.id },
              select: { disposition: true, exclusionReason: true },
            });
            uncommittedDisposition = ledger.disposition;
            uncommittedReason = ledger.exclusionReason;
            signalIngestionWritten();
            await ingestionRelease;
            throw new Error(ROLLBACK_MARKER);
          }, { maxWait: 5_000, timeout: 15_000 }),
      } as unknown as PrismaService;

      const ingestion = new QuickBattleWeeklyIngestionWorker(transactionalPrisma);
      const ingestionFailure = ingestion.runOnce(match.id).then(
        () => null,
        (error: unknown) => error,
      );
      ingestionPromise = ingestionFailure.then((error) => {
        if (!(error instanceof Error) || error.message !== ROLLBACK_MARKER) {
          throw error instanceof Error ? error : new Error('Weekly ingestion failed for an unexpected reason');
        }
        return false;
      });

      await ingestionWritten;
      expect(uncommittedDisposition).toBe(QuickBattleWeeklyMatchDisposition.EXCLUDED);
      expect(uncommittedReason).toBe('SCORING_POLICY_MISMATCH');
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

      // Roll back the in-flight ledger write. Closure may proceed only after the
      // shared ingestion lock is released, and must leave the match for retry.
      releaseIngestion();
      await ingestionPromise;
      const closureResult = await closurePromise;

      expect(closureResult).toBe(true);
      expect(deferredIngestion.runOnce).toHaveBeenCalledWith(match.id);

      const [persistedEvent, processedCount, entryCount, snapshotCount] = await Promise.all([
        prisma.quickBattleWeeklyEvent.findUniqueOrThrow({ where: { id: event.id } }),
        prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } }),
        prisma.quickBattleWeeklyEntry.count({ where: { eventId: event.id } }),
        prisma.quickBattleWeeklySnapshot.count({ where: { eventId: event.id } }),
      ]);

      expect(persistedEvent.status).toBe(QuickBattleWeeklyEventStatus.CLOSING);
      expect(persistedEvent.closingStartedAt).toBeInstanceOf(Date);
      expect(persistedEvent.closedAt).toBeNull();
      expect(processedCount).toBe(0);
      expect(entryCount).toBe(0);
      expect(snapshotCount).toBe(0);
    } finally {
      releaseIngestion();
      await Promise.allSettled([
        ...(ingestionPromise ? [ingestionPromise] : []),
        ...(closurePromise ? [closurePromise] : []),
      ]);
      if (eventId) {
        await prisma.quickBattleWeeklyEvent.delete({ where: { id: eventId } });
      }
      if (matchId) {
        await prisma.quickBattleMatch.delete({ where: { id: matchId } });
      }
      await prisma.user.delete({ where: { id: user.id } });
    }
  }, 20_000);
});
