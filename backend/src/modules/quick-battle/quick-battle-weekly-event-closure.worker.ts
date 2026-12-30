import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma, QuickBattleStatus, QuickBattleWeeklyEventStatus } from '@prisma/client';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';
import { isPrismaConnectionError, PrismaService } from '../../prisma/prisma.service';
import { AiOperationalMetricsService } from '../../observability/ai-operational-metrics.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';

const POLL_INTERVAL_MS = 1500;
const MAX_EVENTS_PER_POLL = 10;
const WEEKLY_BOUNDARY_LOCK = 'nexira:quick-battle:weekly-event-boundary:v1';

type Entry = {
  userId: string;
  bestMatchId: string;
  totalPoints: number;
  correctAnswers: number;
  totalElapsedMs: number;
  completedAt: Date;
};

type ClosureOutcome =
  | { kind: 'WAITING'; advanced: boolean }
  | { kind: 'INGEST'; matchId: string; advanced: boolean }
  | { kind: 'CLOSED'; advanced: true };

function hasSameRank(left: Entry, right: Entry): boolean {
  return left.totalPoints === right.totalPoints &&
    left.correctAnswers === right.correctAnswers &&
    left.totalElapsedMs === right.totalElapsedMs &&
    left.completedAt.getTime() === right.completedAt.getTime();
}

@Injectable()
export class QuickBattleWeeklyEventClosureWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QuickBattleWeeklyEventClosureWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingestion: QuickBattleWeeklyIngestionWorker,
    @Optional() private readonly metrics?: AiOperationalMetricsService,
  ) {}

  onModuleInit(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(eventId?: string): Promise<boolean> {
    const clock = await this.prisma.$queryRawUnsafe<Array<{ now: Date }>>(
      'SELECT clock_timestamp() AS "now"',
    );
    const now = clock[0]?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error('Database clock did not return a valid weekly-event closure timestamp');
    }

    const candidate = await this.prisma.quickBattleWeeklyEvent.findFirst({
      where: {
        ...(eventId ? { id: eventId } : {}),
        status: { in: [QuickBattleWeeklyEventStatus.OPEN, QuickBattleWeeklyEventStatus.CLOSING] },
        endAt: { lte: now },
      },
      orderBy: { endAt: 'asc' },
      select: { id: true },
    });
    if (!candidate) return false;

    const outcome = await this.prisma.$transaction(async (tx): Promise<ClosureOutcome> => {
      // Exclusive boundary lock serializes closure against match completion,
      // result finalization and weekly ingestion, all of which take the shared lock first.
      await tx.$queryRawUnsafe<Array<{ lockAcquired: string }>>(
        'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)::text AS "lockAcquired"',
        WEEKLY_BOUNDARY_LOCK,
      );
      await tx.$queryRawUnsafe(
        'SELECT "id" FROM "QuickBattleWeeklyEvent" WHERE "id" = $1::uuid FOR UPDATE',
        candidate.id,
      );

      const event = await tx.quickBattleWeeklyEvent.findUnique({
        where: { id: candidate.id },
      });
      if (!event || event.status === QuickBattleWeeklyEventStatus.CLOSED) {
        return { kind: 'WAITING', advanced: false };
      }

      const databaseClock = await tx.$queryRawUnsafe<Array<{ now: Date }>>(
        'SELECT clock_timestamp() AS "now"',
      );
      const closedAt = databaseClock[0]?.now;
      if (!(closedAt instanceof Date) || Number.isNaN(closedAt.getTime())) {
        throw new Error('Database clock did not return a valid event-closure timestamp');
      }
      if (event.endAt > closedAt) return { kind: 'WAITING', advanced: false };

      let advanced = false;
      if (event.status === QuickBattleWeeklyEventStatus.OPEN) {
        await tx.quickBattleWeeklyEvent.update({
          where: { id: event.id },
          data: {
            status: QuickBattleWeeklyEventStatus.CLOSING,
            closingStartedAt: closedAt,
          },
        });
        advanced = true;
      }

      const matchWindow = {
        status: QuickBattleStatus.COMPLETED,
        completedAt: { gte: event.startAt, lt: event.endAt },
        voidedAt: null,
        weeklyRankingEligibleAtStart: true,
        userId: { not: null },
        guestIdentityId: null,
        weeklyProcessedMatch: { is: null },
      } as const;

      // A completed eligible match without a result is unresolved, not absent.
      // Release the boundary lock so the result finalizer can resolve it, then retry closure.
      const awaitingFinalization = await tx.quickBattleMatch.findFirst({
        where: {
          ...matchWindow,
          scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
          result: { is: null },
        },
        orderBy: { completedAt: 'asc' },
        select: { id: true },
      });
      if (awaitingFinalization) return { kind: 'WAITING', advanced };

      // Results that exist but have not yet been consumed must pass through the same
      // validator/ingestion path as ordinary live processing before the event can freeze.
      const awaitingIngestion = await tx.quickBattleMatch.findFirst({
        where: {
          ...matchWindow,
          OR: [
            { scoringPolicyVersion: { not: QUICK_BATTLE_SCORING_POLICY_VERSION } },
            { result: { isNot: null } },
          ],
        },
        orderBy: { completedAt: 'asc' },
        select: { id: true },
      });
      if (awaitingIngestion) {
        return { kind: 'INGEST', matchId: awaitingIngestion.id, advanced };
      }

      const existingSnapshot = await tx.quickBattleWeeklySnapshot.findUnique({
        where: { eventId: event.id },
        select: { id: true },
      });
      if (existingSnapshot) {
        throw new Error('Weekly event is CLOSING but already has a snapshot; refusing to rewrite immutable history');
      }

      const entries = await tx.quickBattleWeeklyEntry.findMany({
        where: { eventId: event.id },
        orderBy: [
          { totalPoints: 'desc' },
          { correctAnswers: 'desc' },
          { totalElapsedMs: 'asc' },
          { completedAt: 'asc' },
          // Stable serialization only; userId does not participate in rank equality.
          { userId: 'asc' },
        ],
        select: {
          userId: true,
          bestMatchId: true,
          totalPoints: true,
          correctAnswers: true,
          totalElapsedMs: true,
          completedAt: true,
        },
      }) as Entry[];

      let currentRank = 0;
      const standings = entries.map((entry, index) => {
        if (index === 0 || !hasSameRank(entry, entries[index - 1])) {
          currentRank = index + 1;
        }
        return {
          rank: currentRank,
          userId: entry.userId,
          bestMatchId: entry.bestMatchId,
          totalPoints: entry.totalPoints,
          correctAnswers: entry.correctAnswers,
          accuracyPercent: entry.correctAnswers * 10,
          totalElapsedMs: entry.totalElapsedMs,
          completedAt: entry.completedAt.toISOString(),
        };
      });
      const winnerUserIds = standings
        .filter((standing) => standing.rank <= 3)
        .map((standing) => standing.userId);

      await tx.quickBattleWeeklySnapshot.create({
        data: {
          eventId: event.id,
          standings: standings as Prisma.InputJsonValue,
          winnerUserIds: winnerUserIds as Prisma.InputJsonValue,
          entryCount: entries.length,
        },
      });
      await tx.quickBattleWeeklyEvent.update({
        where: { id: event.id },
        data: {
          status: QuickBattleWeeklyEventStatus.CLOSED,
          closedAt,
        },
      });
      this.metrics?.recordLifecycleEvent('weekly_event_closed');
      return { kind: 'CLOSED', advanced: true };
    });

    if (outcome.kind === 'INGEST') {
      const ingested = await this.ingestion.runOnce(outcome.matchId);
      if (!ingested) {
        this.logger.warn(
          'Weekly event ' + candidate.id + ' remains CLOSING: eligible match ' +
          outcome.matchId + ' could not be ingested; refusing to freeze incomplete standings',
        );
      }
      return ingested || outcome.advanced;
    }
    return outcome.advanced;
  }

  private async recoverDatabaseConnection(error: unknown): Promise<void> {
    if (!isPrismaConnectionError(error) || typeof this.prisma.recoverConnection !== 'function') return;
    try {
      await this.prisma.recoverConnection();
      this.logger.warn('Quick Battle weekly event closure PostgreSQL connection pool recovered; the next poll will retry');
    } catch (recoveryError) {
      this.logger.error(
        'Quick Battle weekly event closure PostgreSQL connection recovery failed',
        recoveryError instanceof Error ? recoveryError.message : 'Unknown error',
      );
    }
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      this.metrics?.markWorkerPoll('qb_weekly_closure', 'quick_battle');
      const clock = await this.prisma.$queryRawUnsafe<Array<{ now: Date }>>(
        'SELECT clock_timestamp() AS "now"',
      );
      const now = clock[0]?.now;
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new Error('Database clock did not return a valid weekly-event poll timestamp');
      }

      const dueEvents = await this.prisma.quickBattleWeeklyEvent.findMany({
        where: {
          status: { in: [QuickBattleWeeklyEventStatus.OPEN, QuickBattleWeeklyEventStatus.CLOSING] },
          endAt: { lte: now },
        },
        orderBy: { endAt: 'asc' },
        take: MAX_EVENTS_PER_POLL,
        select: { id: true },
      });

      // A blocked CLOSING event must not starve other due event windows.
      // Isolate failures per event so one corrupt/stuck row cannot stop this poll batch.
      for (const event of dueEvents) {
        try {
          await this.runOnce(event.id);
        } catch (error) {
          this.metrics?.recordWorkerPollError('qb_weekly_closure', 'quick_battle');
          this.logger.error(
            'Quick Battle weekly event closure failed for event ' + event.id,
            error instanceof Error ? error.message : 'Unknown error',
          );
          await this.recoverDatabaseConnection(error);
        }
      }
    } catch (error) {
      this.metrics?.recordWorkerPollError('qb_weekly_closure', 'quick_battle');
      this.logger.error(
        'Quick Battle weekly event closure poll failed',
        error instanceof Error ? error.message : 'Unknown error',
      );
      await this.recoverDatabaseConnection(error);
    } finally {
      this.polling = false;
    }
  }
}
