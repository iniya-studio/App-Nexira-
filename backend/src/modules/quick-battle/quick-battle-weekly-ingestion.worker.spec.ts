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
        status: AnswerStatus.ANSWERED as AnswerStatus,
        judgeStatus: JudgeStatus.COMPLETED as JudgeStatus,
        decision: (index < 7 ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT) as JudgeDecision | null,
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

  it('only selects completed registered, start-eligible, non-voided matches for weekly ingestion', async () => {
    const { worker, prisma, tx } = setup();
    (prisma.quickBattleMatch.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(worker.runOnce()).resolves.toBe(false);

    expect(prisma.quickBattleMatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: QuickBattleStatus.COMPLETED,
        completedAt: { not: null },
        voidedAt: null,
        userId: { not: null },
        guestIdentityId: null,
        weeklyRankingEligibleAtStart: true,
      }),
      select: { id: true },
    }));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
  });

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

  it('assigns a completion one millisecond before Monday 00:00 UTC to the closing week', async () => {
    const { worker, tx, match } = setup();
    match.completedAt = new Date('2027-01-03T23:59:59.999Z');

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { startAt: new Date('2026-12-28T00:00:00.000Z') },
      create: {
        startAt: new Date('2026-12-28T00:00:00.000Z'),
        endAt: new Date('2027-01-04T00:00:00.000Z'),
      },
    }));
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledTimes(1);
  });

  it('assigns a completion exactly at Monday 00:00 UTC to the next half-open event', async () => {
    const { worker, tx, match } = setup();
    const boundary = new Date('2027-01-04T00:00:00.000Z');
    match.completedAt = boundary;
    tx.quickBattleWeeklyEvent.upsert.mockResolvedValue({
      id: 'event-next-week',
      status: 'OPEN',
      endAt: new Date('2027-01-11T00:00:00.000Z'),
    });

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { startAt: boundary },
      create: {
        startAt: boundary,
        endAt: new Date('2027-01-11T00:00:00.000Z'),
      },
    }));
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ eventId: 'event-next-week' }),
    }));
  });

  it('includes the persisted NO_RESPONSE elapsed time in the ten-round comparison total', async () => {
    const { worker, tx, match } = setup();
    const unanswered = match.rounds[9].answer!;
    unanswered.status = AnswerStatus.NO_RESPONSE;
    unanswered.judgeStatus = JudgeStatus.NOT_REQUIRED;
    unanswered.decision = null;
    unanswered.elapsedMs = 30_000;
    unanswered.points = 0;
    match.result!.incorrectAnswers = 2;
    match.result!.noResponseCount = 1;

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(tx.quickBattleWeeklyEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        totalElapsedMs: 40_836,
        correctAnswers: 7,
      }),
    }));
  });

  it.each([
    {
      criterion: 'total score',
      existingEntry: {
        totalPoints: 1_029, correctAnswers: 10, totalElapsedMs: 1,
        completedAt: new Date('2026-12-28T00:00:00.000Z'),
      },
    },
    {
      criterion: 'correct-answer count after an equal score',
      existingEntry: {
        totalPoints: 1_030, correctAnswers: 6, totalElapsedMs: 1,
        completedAt: new Date('2026-12-28T00:00:00.000Z'),
      },
    },
    {
      criterion: 'elapsed time after equal score and accuracy',
      existingEntry: {
        totalPoints: 1_030, correctAnswers: 7, totalElapsedMs: 12_046,
        completedAt: new Date('2026-12-28T00:00:00.000Z'),
      },
    },
    {
      criterion: 'earlier match completion after the first three values tie',
      existingEntry: {
        totalPoints: 1_030, correctAnswers: 7, totalElapsedMs: 12_045,
        completedAt: new Date('2026-12-30T12:00:00.000Z'),
      },
    },
  ])('replaces the retained best match when the incoming result wins on $criterion', async ({ existingEntry }) => {
    const { worker, tx } = setup(existingEntry);
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklyEntry.upsert).toHaveBeenCalledTimes(1);
    expect(tx.quickBattleWeeklyEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ bestMatchId: 'match-1' }),
    }));
  });

  it('retains the existing representative when all four comparison values are exactly equal', async () => {
    const { worker, tx } = setup({
      totalPoints: 1_030,
      correctAnswers: 7,
      totalElapsedMs: 12_045,
      completedAt,
    });
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(tx.quickBattleWeeklyEntry.upsert).not.toHaveBeenCalled();
    expect(tx.quickBattleWeeklyProcessedMatch.create).toHaveBeenCalledTimes(1);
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
