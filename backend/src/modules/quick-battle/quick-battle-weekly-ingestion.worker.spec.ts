import { AnswerStatus, JudgeDecision, JudgeStatus, QuickBattleStatus, QuickBattleWeeklyMatchDisposition } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QUICK_BATTLE_SCORING_POLICY_VERSION } from './quick-battle-scoring.policy';

describe('QuickBattleWeeklyIngestionWorker', () => {
  const completedAt = new Date('2026-12-29T12:00:00.000Z');
  const startAt = new Date('2026-12-28T00:00:00.000Z');
  const endAt = new Date('2027-01-04T00:00:00.000Z');

  function setup(existingEntry: unknown = null) {
    const rounds = Array.from({ length: 10 }, (_, index) => ({
      roundNumber: index + 1,
      completedAt,
      voidedAt: null,
      question: { timeLimitSeconds: 30 },
      answer: {
        status: AnswerStatus.ANSWERED,
        judgeStatus: JudgeStatus.COMPLETED,
        decision: index < 7 ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT,
        elapsedMs: 1200 + index,
        points: index < 7 ? (index === 0 ? 148 : 147) : 0,
      },
    }));
    const match = {
      id: 'match-1',
      userId: 'user-1',
      guestIdentityId: null,
      status: QuickBattleStatus.COMPLETED,
      weeklyRankingEligibleAtStart: true,
      completedAt,
      voidedAt: null,
      scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
      roundsTarget: 10,
      result: {
        scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
        totalPoints: 1030,
        correctAnswers: 7,
        incorrectAnswers: 3,
        noResponseCount: 0,
      },
      rounds,
      weeklyProcessedMatch: null,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      quickBattleMatch: { findUnique: jest.fn().mockResolvedValue(match) },
      quickBattleWeeklyEvent: {
        upsert: jest.fn().mockResolvedValue({ id: 'event-1', status: 'OPEN', endAt }),
      },
      quickBattleWeeklyEntry: {
        findUnique: jest.fn().mockResolvedValue(existingEntry),
        upsert: jest.fn().mockResolvedValue({ id: 'entry-1' }),
      },
      quickBattleWeeklyProcessedMatch: {
        create: jest.fn().mockResolvedValue({ id: 'processed-1' }),
      },
    };
    const prisma = {
      quickBattleMatch: { findFirst: jest.fn().mockResolvedValue({ id: 'match-1' }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    return { worker: new QuickBattleWeeklyIngestionWorker(prisma), prisma, tx, match };
  }

  it('creates the UTC event, best entry and idempotency record atomically', async () => {
    const { worker, prisma, tx } = setup();
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(prisma.quickBattleMatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        weeklyRankingEligibleAtStart: true,
        userId: { not: null },
        guestIdentityId: null,
        weeklyProcessedMatch: { is: null },
        OR: [
          { scoringPolicyVersion: { not: QUICK_BATTLE_SCORING_POLICY_VERSION } },
          { result: { isNot: null } },
        ],
      }),
    }));
    expect(tx.quickBattleWeeklyEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { startAt },
      create: { startAt, endAt },
    }));
    expect(tx.quickBattleWeeklyEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { eventId_userId: { eventId: 'event-1', userId: 'user-1' } },
      create: expect.objectContaining({
        bestMatchId: 'match-1',
        totalPoints: 1030,
        correctAnswers: 7,
        totalElapsedMs: 12045,
        completedAt,
      }),
    }));
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.ACCEPTED,
        exclusionReason: null,
      },
    });
  });

  it('does not replace a better retained match but still records the candidate as processed', async () => {
    const betterEntry = {
      totalPoints: 1100,
      correctAnswers: 7,
      totalElapsedMs: 13000,
      completedAt: new Date('2026-12-28T12:00:00.000Z'),
    };
    const { worker, tx } = setup(betterEntry);
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledTimes(1);
  });

  it('selects a scoring-policy mismatch even when no result exists so it can be durably excluded', async () => {
    const { worker, prisma, tx, match } = setup();
    Object.assign(match, {
      scoringPolicyVersion: 'quick-battle-score-legacy-v0',
      result: null,
    });

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(prisma.quickBattleMatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: [
          { scoringPolicyVersion: { not: QUICK_BATTLE_SCORING_POLICY_VERSION } },
          { result: { isNot: null } },
        ],
      }),
    }));
    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
        exclusionReason: 'SCORING_POLICY_MISMATCH',
      },
    });
  });

  it('durably excludes an immutable result whose persisted summary does not reconcile', async () => {
    const { worker, tx, match } = setup();
    match.result!.totalPoints = 999;

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
        exclusionReason: 'RESULT_SUMMARY_MISMATCH',
      },
    });
  });

  it('excludes a result whose correct/incorrect counts disagree with immutable round decisions', async () => {
    const { worker, tx, match } = setup();
    match.result!.correctAnswers = 6;
    match.result!.incorrectAnswers = 4;

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
        exclusionReason: 'RESULT_SUMMARY_MISMATCH',
      },
    });
  });

  it('durably excludes a match whose total elapsed time cannot fit the weekly entry column', async () => {
    const { worker, tx, match } = setup();
    for (const round of match.rounds) {
      round.question!.timeLimitSeconds = 600_000;
      round.answer!.elapsedMs = 300_000_000;
      round.answer!.points = round.answer!.decision === JudgeDecision.CORRECT ? 125 : 0;
    }
    match.result!.totalPoints = 875;

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
        exclusionReason: 'TOTAL_ELAPSED_MS_OUT_OF_RANGE',
      },
    });
  });

  it('does not convert a transient database read failure into a permanent exclusion', async () => {
    const { worker, tx } = setup();
    (tx.quickBattleMatch.findUnique as jest.Mock).mockRejectedValueOnce(
      new Error('temporary database failure'),
    );

    await expect(worker.runOnce()).rejects.toThrow('temporary database failure');
    expect(tx.quickBattleWeeklyProcessedMatch.create).not.toHaveBeenCalled();
  });

  it('does not ingest an event that is already closed', async () => {
    const { worker, tx, prisma } = setup();
    tx.quickBattleWeeklyEvent.upsert.mockResolvedValue({
      id: 'event-1', status: 'CLOSED', endAt,
    });
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('durably excludes an ineligible match from weekly standings', async () => {
    const { worker, tx } = setup();
    (tx.quickBattleMatch.findUnique as jest.Mock).mockResolvedValue({
      id: 'match-1',
      userId: 'user-1',
      guestIdentityId: null,
      status: QuickBattleStatus.COMPLETED,
      weeklyRankingEligibleAtStart: false,
      completedAt,
      voidedAt: null,
      scoringPolicyVersion: QUICK_BATTLE_SCORING_POLICY_VERSION,
      roundsTarget: 10,
      result: null,
      rounds: [],
      weeklyProcessedMatch: null,
    });

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith({
      data: {
        eventId: 'event-1',
        matchId: 'match-1',
        userId: 'user-1',
        disposition: QuickBattleWeeklyMatchDisposition.EXCLUDED,
        exclusionReason: 'MATCH_NOT_ELIGIBLE',
      },
    });
  });
});
