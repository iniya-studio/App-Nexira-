import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { AnswerStatus, QuickBattleStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiOperationalMetricsService } from '../../observability/ai-operational-metrics.service';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';

const POLL_INTERVAL_MS = 1500;
const MAX_MATCHES_PER_POLL = 20;
const WEEKLY_BOUNDARY_LOCK = 'nexira:quick-battle:weekly-event-boundary:v1';

type Candidate = { id: string };

type WeeklyMatch = {
  id: string;
  userId: string | null;
  guestIdentityId: string | null;
  status: QuickBattleStatus;
  weeklyRankingEligibleAtStart: boolean | null;
  completedAt: Date | null;
  voidedAt: Date | null;
  scoringPolicyVersion: string;
  roundsTarget: number;
  result: {
    scoringPolicyVersion: string;
    totalPoints: number;
    correctAnswers: number;
    incorrectAnswers: number;
    noResponseCount: number;
  } | null;
  rounds: Array<{
    roundNumber: number;
    completedAt: Date | null;
    voidedAt: Date | null;
    answer: { status: AnswerStatus; elapsedMs: number; points: number | null } | null;
  }>;
};

function utcWeekWindow(completedAt: Date): { startAt: Date; endAt: Date } {
  const startAt = new Date(Date.UTC(
    completedAt.getUTCFullYear(),
    completedAt.getUTCMonth(),
    completedAt.getUTCDate(),
  ));
  const daysSinceMonday = (startAt.getUTCDay() + 6) % 7;
  startAt.setUTCDate(startAt.getUTCDate() - daysSinceMonday);
  const endAt = new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  return { startAt, endAt };
}

function isValidWeeklyMatch(match: WeeklyMatch): boolean {
  if (
    match.status !== QuickBattleStatus.COMPLETED ||
    match.voidedAt !== null ||
    match.weeklyRankingEligibleAtStart !== true ||
    !match.userId ||
    match.guestIdentityId !== null ||
    !match.completedAt ||
    match.roundsTarget !== 10 ||
    match.rounds.length !== 10 ||
    !match.result ||
    match.scoringPolicyVersion !== QUICK_BATTLE_SCORING_POLICY_VERSION ||
    match.result.scoringPolicyVersion !== QUICK_BATTLE_SCORING_POLICY_VERSION
  ) return false;

  let totalPoints = 0;
  let correctAnswers = 0;
  let incorrectAnswers = 0;
  let noResponseCount = 0;
  for (let index = 0; index < match.rounds.length; index += 1) {
    const round = match.rounds[index];
    if (
      round.roundNumber !== index + 1 ||
      !round.completedAt ||
      round.voidedAt ||
      !round.answer ||
      (round.answer.status !== AnswerStatus.ANSWERED && round.answer.status !== AnswerStatus.NO_RESPONSE) ||
      !Number.isSafeInteger(round.answer.elapsedMs) ||
      round.answer.elapsedMs < 0 ||
      !Number.isSafeInteger(round.answer.points) ||
      (round.answer.points as number) < 0
    ) return false;
    totalPoints += round.answer.points as number;
    if (round.answer.status === AnswerStatus.NO_RESPONSE) noResponseCount += 1;
  }
  correctAnswers = match.result.correctAnswers;
  incorrectAnswers = match.result.incorrectAnswers;

  // The finalizer validates answer semantics; ingestion independently reconciles persisted counts and points.
  if (
    totalPoints !== match.result.totalPoints ||
    match.result.correctAnswers < 0 ||
    match.result.incorrectAnswers < 0 ||
    match.result.noResponseCount !== noResponseCount ||
    match.result.correctAnswers + match.result.incorrectAnswers + match.result.noResponseCount !== 10
  ) return false;
  return true;
}

@Injectable()
export class QuickBattleWeeklyIngestionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QuickBattleWeeklyIngestionWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly metrics?: AiOperationalMetricsService,
  ) {}

  onModuleInit(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(matchId?: string): Promise<boolean> {
    const candidate = await this.prisma.quickBattleMatch.findFirst({
      where: {
        ...(matchId ? { id: matchId } : {}),
        status: QuickBattleStatus.COMPLETED,
        completedAt: { not: null },
        voidedAt: null,
        userId: { not: null },
        guestIdentityId: null,
        weeklyRankingEligibleAtStart: true,
        scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
        result: { isNot: null },
        weeklyProcessedMatch: { is: null },
      },
      orderBy: { completedAt: 'asc' },
      select: { id: true },
    });
    if (!candidate) return false;
    return this.ingest(candidate);
  }

  private async ingest(candidate: Candidate): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // Keep the global lock order identical to match completion and event closure.
      await tx.$queryRaw<Array<{ lockAcquired: string }>>`
        SELECT pg_advisory_xact_lock_shared(
          hashtext(${WEEKLY_BOUNDARY_LOCK})::bigint
        )::text AS "lockAcquired"
      `;
      await tx.$queryRaw`SELECT "id" FROM "QuickBattleMatch" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`;

      const match = await tx.quickBattleMatch.findUnique({
        where: { id: candidate.id },
        include: {
          result: true,
          rounds: {
            orderBy: { roundNumber: 'asc' },
            include: { answer: { select: { status: true, elapsedMs: true, points: true } } },
          },
          weeklyProcessedMatch: { select: { id: true } },
        },
      });
      if (!match || match.weeklyProcessedMatch) return false;
      const weeklyMatch = match as unknown as WeeklyMatch;
      if (!isValidWeeklyMatch(weeklyMatch)) {
        // Invalid or legacy records are deliberately not consumed; the result finalizer
        // remains responsible for voiding integrity failures.
        return false;
      }

      const { startAt, endAt } = utcWeekWindow(weeklyMatch.completedAt as Date);
      const event = await tx.quickBattleWeeklyEvent.upsert({
        where: { startAt },
        create: { startAt, endAt },
        update: {},
        select: { id: true, status: true, endAt: true },
      });
      if (event.status === 'CLOSED' || (weeklyMatch.completedAt as Date) >= event.endAt) return false;

      // Serialize best-entry comparisons for this event/user across worker instances.
      await tx.$queryRaw<Array<{ lockAcquired: string }>>`
        SELECT pg_advisory_xact_lock(
          hashtext(${`nexira:quick-battle:weekly-entry:${event.id}:${weeklyMatch.userId}`})::bigint
        )::text AS "lockAcquired"
      `;

      const totalElapsedMs = weeklyMatch.rounds.reduce(
        (sum, round) => sum + (round.answer?.elapsedMs ?? 0), 0,
      );
      if (!Number.isSafeInteger(totalElapsedMs) || totalElapsedMs > 2147483647) {
        return false;
      }

      const existing = await tx.quickBattleWeeklyEntry.findUnique({
        where: { eventId_userId: { eventId: event.id, userId: weeklyMatch.userId as string } },
      });
      const incoming = {
        totalPoints: weeklyMatch.result?.totalPoints as number,
        correctAnswers: weeklyMatch.result?.correctAnswers as number,
        totalElapsedMs,
        completedAt: weeklyMatch.completedAt as Date,
      };
      const isBetter = !existing ||
        incoming.totalPoints > existing.totalPoints ||
        (incoming.totalPoints === existing.totalPoints && incoming.correctAnswers > existing.correctAnswers) ||
        (incoming.totalPoints === existing.totalPoints && incoming.correctAnswers === existing.correctAnswers &&
          incoming.totalElapsedMs < existing.totalElapsedMs) ||
        (incoming.totalPoints === existing.totalPoints && incoming.correctAnswers === existing.correctAnswers &&
          incoming.totalElapsedMs === existing.totalElapsedMs &&
          incoming.completedAt < existing.completedAt);

      if (isBetter) {
        await tx.quickBattleWeeklyEntry.upsert({
          where: { eventId_userId: { eventId: event.id, userId: weeklyMatch.userId as string } },
          create: {
            eventId: event.id,
            userId: weeklyMatch.userId as string,
            bestMatchId: weeklyMatch.id,
            ...incoming,
          },
          update: {
            bestMatchId: weeklyMatch.id,
            ...incoming,
          },
        });
      }

      await tx.quickBattleWeeklyProcessedMatch.create({
        data: { eventId: event.id, matchId: weeklyMatch.id, userId: weeklyMatch.userId as string },
      });
      this.metrics?.recordLifecycleEvent('weekly_match_ingested');
      return true;
    });
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      this.metrics?.markWorkerPoll('qb_weekly_ingestion', 'quick_battle');
      for (let index = 0; index < MAX_MATCHES_PER_POLL; index += 1) {
        if (!(await this.runOnce())) break;
      }
    } catch (error) {
      this.metrics?.recordWorkerPollError('qb_weekly_ingestion', 'quick_battle');
      this.logger.error('Quick Battle weekly ingestion failed',
        error instanceof Error ? error.message : 'Unknown error');
    } finally {
      this.polling = false;
    }
  }
}
