import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { QuickBattleStatus } from '@prisma/client';
import { isPrismaConnectionError, PrismaService } from '../../prisma/prisma.service';
import { AiOperationalMetricsService } from '../../observability/ai-operational-metrics.service';
import {
  calculateQuickBattleRoundScore,
  QuickBattleScoringIntegrityError,
  QUICK_BATTLE_SCORING_POLICY_VERSION,
} from './quick-battle-scoring.policy';

class QuickBattleResultIntegrityError extends Error {
  constructor(readonly reasonCode: string, message: string) {
    super(message);
    this.name = 'QuickBattleResultIntegrityError';
  }
}

const POLL_INTERVAL_MS = 1000;
@Injectable()
export class QuickBattleResultFinalizationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QuickBattleResultFinalizationWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(private readonly prisma: PrismaService, @Optional() private readonly notifications?: NotificationsService, @Optional() private readonly metrics?: AiOperationalMetricsService) {}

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
        scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
        result: { is: null },
      },
      orderBy: { completedAt: 'asc' },
      select: { id: true },
    });
    if (!candidate) return false;

    return this.prisma.$transaction(async (tx) => {
      // Serialize result creation with the weekly closer's exclusive boundary lock.
      await tx.$queryRaw<Array<{ lockAcquired: string }>>`
        SELECT pg_advisory_xact_lock_shared(
          hashtext('nexira:quick-battle:weekly-event-boundary:v1')::bigint
        )::text AS "lockAcquired"
      `;
      await tx.$queryRaw`SELECT "id" FROM "QuickBattleMatch" WHERE "id" = ${candidate.id}::uuid FOR UPDATE`;
      const match = await tx.quickBattleMatch.findUnique({
        where: { id: candidate.id },
        include: {
          result: true,
          rounds: {
            orderBy: { roundNumber: 'asc' },
            include: {
              question: { select: { timeLimitSeconds: true } },
              answer: true,
            },
          },
        },
      });
      if (!match || match.status !== QuickBattleStatus.COMPLETED ||
          match.scoringPolicyVersion !== QUICK_BATTLE_SCORING_POLICY_VERSION) return false;
      let totalPoints = 0;
      let correctAnswers = 0;
      let incorrectAnswers = 0;
      let noResponseCount = 0;
      const roundScores: Array<{ answerId: string; points: number }> = [];

      try {
        if (!match.completedAt) {
          throw new QuickBattleResultIntegrityError(
            'QB_RESULT_MISSING_COMPLETION_TIME',
            'Quick Battle completed match is missing its authoritative completion timestamp',
          );
        }
        if (match.roundsTarget !== 10 || match.rounds.length !== 10) {
          throw new QuickBattleResultIntegrityError(
            'QB_RESULT_INVALID_ROUND_COUNT',
            'Quick Battle result requires exactly ten rounds',
          );
        }
        for (const round of match.rounds) {
          if (!round.completedAt || round.voidedAt || !round.question || !round.answer) {
            throw new QuickBattleResultIntegrityError(
              'QB_RESULT_INCOMPLETE_ROUND',
              'Quick Battle completed match contains an incomplete round outcome',
            );
          }
          const score = calculateQuickBattleRoundScore({
            status: round.answer.status,
            judgeStatus: round.answer.judgeStatus,
            decision: round.answer.decision,
            elapsedMs: round.answer.elapsedMs,
            timeLimitSeconds: round.question.timeLimitSeconds,
          });
          totalPoints += score.points;
          if (score.outcome === 'CORRECT') correctAnswers += 1;
          if (score.outcome === 'INCORRECT') incorrectAnswers += 1;
          if (score.outcome === 'NO_RESPONSE') noResponseCount += 1;
          roundScores.push({ answerId: round.answer.id, points: score.points });
        }

        if (roundScores.length !== 10 || totalPoints < 0 || totalPoints > 1500 ||
            correctAnswers + incorrectAnswers + noResponseCount !== 10) {
          throw new QuickBattleResultIntegrityError(
            'QB_RESULT_INVALID_SUMMARY',
            'Quick Battle result summary failed integrity validation',
          );
        }

      } catch (error) {
        if (!match.result &&
            (error instanceof QuickBattleScoringIntegrityError ||
             error instanceof QuickBattleResultIntegrityError)) {
          const clock = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
          const voidedAt = clock[0]?.now;
          if (!(voidedAt instanceof Date) || Number.isNaN(voidedAt.getTime())) {
            throw new Error('Database clock is unavailable while voiding an invalid Quick Battle result');
          }
          const voided = await tx.quickBattleMatch.updateMany({
            where: {
              id: match.id,
              status: QuickBattleStatus.COMPLETED,
              voidedAt: null,
              result: { is: null },
            },
            data: {
              status: QuickBattleStatus.VOIDED,
              voidedAt,
              voidReason: error.reasonCode,
            },
          });
          if (voided.count !== 1) throw error;
          this.metrics?.recordLifecycleEvent('match_voided');
          this.logger.error(`Quick Battle match ${match.id} was voided: ${error.reasonCode}`);
          return false;
        }
        throw error;
      }

      if (match.result) {
        const resultMatches = match.result.scoringPolicyVersion === QUICK_BATTLE_SCORING_POLICY_VERSION &&
          match.result.totalPoints === totalPoints &&
          match.result.correctAnswers === correctAnswers &&
          match.result.incorrectAnswers === incorrectAnswers &&
          match.result.noResponseCount === noResponseCount;
        const persistedPointsMatch = match.rounds.every((round) => {
          const score = roundScores.find((item) => item.answerId === round.answer?.id);
          return score !== undefined && round.answer?.points === score.points;
        });
        if (!resultMatches || !persistedPointsMatch) {
          throw new Error('Existing Quick Battle result failed immutable reconciliation');
        }
        return true;
      }

      for (const score of roundScores) {
        const updated = await tx.quickBattleAnswer.updateMany({
          where: { id: score.answerId, points: null },
          data: { points: score.points },
        });
        if (updated.count !== 1) {
          const existing = await tx.quickBattleAnswer.findUnique({
            where: { id: score.answerId },
            select: { points: true },
          });
          if (existing?.points !== score.points) {
            throw new Error('Quick Battle answer score conflicts with the deterministic policy');
          }
        }
      }

      const finalizationClock = await tx.$queryRaw<Array<{ now: Date }>>`
        SELECT clock_timestamp() AS "now"
      `;
      const finalizedAt = finalizationClock[0]?.now;
      if (!(finalizedAt instanceof Date) || Number.isNaN(finalizedAt.getTime())) {
        throw new Error('Database clock did not return a valid Quick Battle result timestamp');
      }

      await tx.quickBattleResult.create({
        data: {
          matchId: match.id,
          scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
          totalPoints,
          correctAnswers,
          incorrectAnswers,
          noResponseCount,
          finalizedAt,
        },
      });
      this.metrics?.recordLifecycleEvent('result_finalized');
      const principalId = match.userId ?? match.guestIdentityId;
      if (principalId) {
        const principalType = match.userId ? 'USER' : 'GUEST';
        await this.notifications?.createForPrincipal(tx, principalType, principalId, {
          category: 'MATCH',
          type: 'QUICK_BATTLE_COMPLETED',
          titleKey: 'match.quickBattle.title',
          bodyKey: 'match.quickBattle.body',
          payload: { matchId: match.id, totalPoints, correctAnswers, incorrectAnswers, noResponseCount },
          dedupeKey: `quick-battle:${match.id}:principal:${principalType}:${principalId}:completed:v1`,
        });
      }
      return true;
    });
  }

  private async recoverDatabaseConnection(error: unknown): Promise<void> {
    if (!isPrismaConnectionError(error) || typeof this.prisma.recoverConnection !== 'function') return;
    try {
      await this.prisma.recoverConnection();
      this.logger.warn('Quick Battle result finalizer PostgreSQL connection pool recovered; the next poll will retry');
    } catch (recoveryError) {
      this.logger.error(
        'Quick Battle result finalizer PostgreSQL connection recovery failed',
        recoveryError instanceof Error ? recoveryError.message : 'Unknown error',
      );
    }
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      this.metrics?.markWorkerPoll('qb_result_finalizer', 'quick_battle');
      for (let index = 0; index < 20; index += 1) {
        if (!(await this.runOnce())) break;
      }
    } catch (error) {
      this.metrics?.recordWorkerPollError('qb_result_finalizer', 'quick_battle');
      this.logger.error('Quick Battle result finalization failed',
        error instanceof Error ? error.message : 'Unknown error');
      await this.recoverDatabaseConnection(error);
    } finally {
      this.polling = false;
    }
  }
}
