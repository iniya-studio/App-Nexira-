import { QuickBattleStatus, QuickBattleWeeklyEventStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';

describe('Quick Battle weekly event closure PostgreSQL integration', () => {
  const prisma = new PrismaService();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('serializes concurrent closure workers and leaves an unresolved event in CLOSING', async () => {
    const suffix = randomUUID();
    const username = 'weekly-closure-' + suffix;
    const user = await prisma.user.create({
      data: {
        username,
        displayName: 'Weekly Closure Integration',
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
    const startAt = new Date(currentWeekStart.getTime() - 7 * 24 * 60 * 60 * 1000);
    const endAt = currentWeekStart;
    const startedAt = new Date(startAt.getTime() + 60_000);
    const completedAt = new Date(startAt.getTime() + 120_000);

    let matchId: string | undefined;
    let eventId: string | undefined;

    try {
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
      matchId = match.id;

      const event = await prisma.quickBattleWeeklyEvent.create({
        data: { startAt, endAt },
        select: { id: true, status: true },
      });
      eventId = event.id;

      const ingestionA = new QuickBattleWeeklyIngestionWorker(prisma);
      const ingestionB = new QuickBattleWeeklyIngestionWorker(prisma);
      const closureA = new QuickBattleWeeklyEventClosureWorker(prisma, ingestionA);
      const closureB = new QuickBattleWeeklyEventClosureWorker(prisma, ingestionB);

      const results = await Promise.all([
        closureA.runOnce(event.id),
        closureB.runOnce(event.id),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);

      const [persistedEvent, snapshotCount, processedCount] = await Promise.all([
        prisma.quickBattleWeeklyEvent.findUniqueOrThrow({ where: { id: event.id } }),
        prisma.quickBattleWeeklySnapshot.count({ where: { eventId: event.id } }),
        prisma.quickBattleWeeklyProcessedMatch.count({ where: { eventId: event.id } }),
      ]);

      expect(persistedEvent.status).toBe(QuickBattleWeeklyEventStatus.CLOSING);
      expect(persistedEvent.closingStartedAt).toBeInstanceOf(Date);
      expect(persistedEvent.closedAt).toBeNull();
      expect(snapshotCount).toBe(0);
      expect(processedCount).toBe(0);
    } finally {
      if (eventId) {
        await prisma.quickBattleWeeklyEvent.delete({ where: { id: eventId } });
      }
      if (matchId) {
        await prisma.quickBattleMatch.delete({ where: { id: matchId } });
      }
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});
