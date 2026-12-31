import { JudgeDecision, PrincipalType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AnswerService } from './answer.service';
import { AnswerJudgeWorker } from './answer-judge.worker';
import { FreeTextAnswerJudge, FreeTextJudgeResult } from './answer-judge.port';
import { MatchFinalizationWorker } from './match-finalization.worker';
import { MatchSettlementService } from './match-settlement.service';
import { MatchService } from './match.service';
import { QuestionGenerator } from './question-generator.port';
import { QuestionGenerationWorker } from './question-generation.worker';
import { GeneratedQuestion } from './question.types';
import { RoundFinalizationWorker } from './round-finalization.worker';
import { RoundService } from './round.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';

describe('Multi-round match lifecycle integration', () => {
  const prisma = new PrismaService();
  const matches = new MatchService(prisma);
  const matchmaking = new MatchmakingService(prisma, matches, {
    notifyMatchFound: jest.fn().mockResolvedValue(undefined),
  } as never);
  const rounds = new RoundService(prisma);
  const answers = new AnswerService(prisma);
  const roundFinalizer = new RoundFinalizationWorker(prisma);
  const matchFinalizer = new MatchFinalizationWorker(prisma);
  const settlement = new MatchSettlementService();
  const matchIds: string[] = [];
  const queueIds: string[] = [];
  const sessionIds: string[] = [];
  const userIds: string[] = [];
  const questionIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    if (queueIds.length) {
      await prisma.matchmakingEntry.deleteMany({ where: { id: { in: queueIds } } });
      queueIds.length = 0;
    }
    if (matchIds.length) {
      const jobs = await prisma.questionGenerationJob.findMany({
        where: { matchId: { in: matchIds } },
        select: { generatedQuestionId: true },
      });
      questionIds.push(
        ...jobs.map((job) => job.generatedQuestionId)
          .filter((id): id is string => id !== null),
      );
      await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
      matchIds.length = 0;
    }
    if (questionIds.length) {
      await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
      questionIds.length = 0;
    }
    if (sessionIds.length) {
      await prisma.userSession.deleteMany({ where: { id: { in: sessionIds } } });
      sessionIds.length = 0;
    }
    if (userIds.length) {
      await prisma.xPTransaction.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.rankingTransaction.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      userIds.length = 0;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const generatedQuestion = (
    input: Parameters<QuestionGenerator['generate']>[0],
    sequence: number,
  ): GeneratedQuestion => {
    const lifecyclePrompts = [
      'Which world is commonly called the Red Planet?',
      'Identify the fourth planet orbiting outward from the Sun.',
      'Olympus Mons is located on the surface of which planet?',
      'Phobos and Deimos are the two natural moons of which planet?',
      'Which planet has a rusty surface rich in iron oxide?',
      'Valles Marineris is an enormous canyon system on which planet?',
      'NASA Perseverance is exploring the surface of which planet?',
      'Which planet has polar caps containing frozen carbon dioxide?',
      'Hellas Planitia is a giant impact basin found on which planet?',
      'Which planet has a thin atmosphere composed mostly of carbon dioxide?',
    ];
    const prompt = `Lifecycle integration question ${sequence}: ${lifecyclePrompts[sequence - 1]}`;
    return {
      category: input.category,
      difficulty: input.difficulty,
      canonicalLanguage: input.language,
      answerType: input.answerType,
      canonicalPrompt: prompt,
      canonicalOptions: null,
      answerKey: 'Mars',
      gradingRubric: {
        requiredConcepts: ['Mars'],
        acceptEquivalentWording: true,
      },
      localized: { [input.language]: { prompt } },
      timeLimitSeconds: input.timeLimitSeconds,
      contentVersion: `multi-round-lifecycle-v1-${sequence}`,
      generatorVersion: 'integration-test-generator',
      modelVersion: 'integration-test-model',
      generationPolicyVersion: 'integration-test-policy',
    };
  };

  const judgeResult = (): FreeTextJudgeResult => ({
    decision: JudgeDecision.CORRECT,
    confidence: 0.99,
    reasonCode: 'MEANING_MATCH',
    rationale: 'Deterministic integration-test judgement.',
    provider: 'test-provider',
    model: 'test-model',
    policyVersion: 'test-policy-v1',
  });

  it('plays all ten rounds, advances exactly once per round, preserves scores, and finalizes once', async () => {
    const [firstUser, secondUser] = await Promise.all([
      prisma.user.create({
        data: { username: `match-player-${randomUUID()}`, displayName: 'Match Player One' },
      }),
      prisma.user.create({
        data: { username: `match-player-${randomUUID()}`, displayName: 'Match Player Two' },
      }),
    ]);
    userIds.push(firstUser.id, secondUser.id);

    const [firstSession, secondSession] = await Promise.all([
      prisma.userSession.create({
        data: { userId: firstUser.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
      }),
      prisma.userSession.create({
        data: { userId: secondUser.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
      }),
    ]);
    sessionIds.push(firstSession.id, secondSession.id);
    const first = {
      principalType: PrincipalType.USER,
      principalId: firstUser.id,
      sessionId: firstSession.id,
    };
    const second = {
      principalType: PrincipalType.USER,
      principalId: secondUser.id,
      sessionId: secondSession.id,
    };
    const firstQueue = await matchmaking.enqueue(first, {
      category: 'general', language: 'en', idempotencyKey: `multi-round-${randomUUID()}`,
    });
    queueIds.push(firstQueue.queueId);
    expect(firstQueue.status).toBe('WAITING');
    const secondQueue = await matchmaking.enqueue(second, {
      category: 'general', language: 'en', idempotencyKey: `multi-round-${randomUUID()}`,
    });
    queueIds.push(secondQueue.queueId);
    expect(secondQueue.status).toBe('MATCHED');
    expect(secondQueue.matchId).toBeTruthy();
    const matchId = secondQueue.matchId!;
    matchIds.push(matchId);
    const match = await prisma.match.findUniqueOrThrow({
      where: { id: matchId },
      select: { id: true, roundsTarget: true },
    });
    const pairedEntries = await prisma.matchmakingEntry.findMany({
      where: { id: { in: [firstQueue.queueId, secondQueue.queueId] } },
    });
    expect(pairedEntries).toHaveLength(2);
    expect(pairedEntries.every((entry) => entry.status === 'MATCHED' && entry.matchId === match.id)).toBe(true);
    const [firstRecovery, secondRecovery] = await Promise.all([
      matchmaking.getMine(first),
      matchmaking.getMine(second),
    ]);
    expect(firstRecovery).toMatchObject({
      status: 'MATCHED', matchId: match.id, match: { id: match.id, status: 'WAITING' },
    });
    expect(secondRecovery).toMatchObject({
      status: 'MATCHED', matchId: match.id, match: { id: match.id, status: 'WAITING' },
    });
    expect(match.roundsTarget).toBe(10);

    let generationSequence = 0;
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) =>
        generatedQuestion(input, ++generationSequence),
      ),
    };
    const generationWorker = new QuestionGenerationWorker(prisma, generator);
    const judge: FreeTextAnswerJudge = {
      judge: jest.fn().mockImplementation(async () => judgeResult()),
    };
    const judgeWorker = new AnswerJudgeWorker(prisma, judge);

    let previousRoundId: string | null = null;
    for (let roundNumber = 1; roundNumber <= match.roundsTarget; roundNumber += 1) {
      await expect(generationWorker.runOnce()).resolves.toBe(true);
      const job = await prisma.questionGenerationJob.findFirstOrThrow({
        where: {
          matchId: match.id,
          sourceRoundId: previousRoundId,
        },
      });
      expect(job).toMatchObject({
        status: 'COMPLETED',
        triggerReason: roundNumber === 1 ? 'INITIAL_MATCH' : 'NEXT_ROUND',
      });

      const round = await prisma.round.findFirstOrThrow({
        where: { matchId: match.id, roundNumber },
        include: { question: true },
      });
      questionIds.push(round.questionId!);
      expect(round.question?.canonicalPrompt).toContain(
        `question ${roundNumber}`,
      );
      expect(round.startedAt).toBeNull();
      expect(round.deadlineAt).toBeNull();

      const readiness = await Promise.all([
        rounds.markRoundReady(match.id, round.id, first),
        rounds.markRoundReady(match.id, round.id, second),
      ]);
      const started = readiness.find((item) => item.allReady)!;
      expect(started.startedAt).toBeInstanceOf(Date);
      expect(started.deadlineAt!.getTime() - started.startedAt!.getTime())
        .toBe(round.question!.timeLimitSeconds * 1_000);

      const publicQuestions = await Promise.all([
        rounds.getRoundQuestion(match.id, round.id, first, 'en'),
        rounds.getRoundQuestion(match.id, round.id, second, 'en'),
      ]);
      expect(publicQuestions[0]).toEqual(publicQuestions[1]);
      expect(publicQuestions[0].questionId).toBe(round.questionId);

      await Promise.all([
        answers.submitAnswer(match.id, round.id, first, 'Mars', `multi-${roundNumber}-first`),
        answers.submitAnswer(match.id, round.id, second, 'Mars', `multi-${roundNumber}-second`),
      ]);
      await expect(judgeWorker.runOnce()).resolves.toBe(true);
      await expect(judgeWorker.runOnce()).resolves.toBe(true);
      await expect(roundFinalizer.runOnce()).resolves.toBe(true);
      await expect(roundFinalizer.runOnce()).resolves.toBe(false);

      const persistedAnswers = await prisma.answer.findMany({
        where: { roundId: round.id },
      });
      expect(persistedAnswers).toHaveLength(2);
      expect(persistedAnswers.every((answer) =>
        answer.status === 'ANSWERED' && answer.judgeStatus === 'COMPLETED',
      )).toBe(true);

      const currentMatch = await prisma.match.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, currentRound: true },
      });
      expect(currentMatch.currentRound).toBe(roundNumber);
      expect(currentMatch.status).toBe(
        roundNumber < match.roundsTarget ? 'READY' : 'ACTIVE',
      );

      const scoreEntries = await prisma.matchScoreEntry.count({
        where: { matchId: match.id, roundId: round.id },
      });
      expect(scoreEntries).toBe(2);
      previousRoundId = round.id;

      if (roundNumber < match.roundsTarget) {
        const nextJob = await prisma.questionGenerationJob.findUnique({
          where: { sourceRoundId: round.id },
        });
        expect(nextJob).toMatchObject({
          status: 'PENDING',
          triggerReason: 'NEXT_ROUND',
          idempotencyKey: `round:${round.id}:next-question:v1`,
        });
      } else {
        await expect(
          prisma.questionGenerationJob.findUnique({
            where: { sourceRoundId: round.id },
          }),
        ).resolves.toBeNull();
      }
    }

    const beforeFinalization = await prisma.matchParticipant.findMany({
      where: { matchId: match.id },
      orderBy: { joinedAt: 'asc' },
      select: { id: true, score: true },
    });
    expect(beforeFinalization.every((participant) => participant.score > 0)).toBe(true);

    // Force a failure after settlement has written XP/ranking ledgers. Because
    // finalization and settlement share one transaction, every write must roll back.
    const failingSettlement = {
      settleCompletedMatch: async (
        tx: Parameters<MatchSettlementService['settleCompletedMatch']>[0],
        settledMatchId: string,
      ) => {
        await settlement.settleCompletedMatch(tx, settledMatchId);
        throw new Error('Injected failure after match settlement writes');
      },
    };
    const failingWorker = new MatchFinalizationWorker(prisma, failingSettlement as never);
    await expect(failingWorker.runOnce()).rejects.toThrow(
      'Injected failure after match settlement writes',
    );

    const rolledBackMatch = await prisma.match.findUniqueOrThrow({
      where: { id: match.id },
      select: { status: true, completedAt: true },
    });
    expect(rolledBackMatch).toEqual({ status: 'ACTIVE', completedAt: null });
    expect(await prisma.matchResult.findUnique({ where: { matchId: match.id } })).toBeNull();
    expect(await prisma.xPTransaction.count({ where: { matchId: match.id } })).toBe(0);
    expect(await prisma.rankingTransaction.count({ where: { matchId: match.id } })).toBe(0);
    expect(await prisma.userProgress.count({ where: { userId: { in: userIds } } })).toBe(0);
    expect(await prisma.globalUserRanking.count({ where: { userId: { in: userIds } } })).toBe(0);

    // Recover through a separate Prisma connection, as a replacement Backend
    // instance would after the original worker/process failed.
    const recoveryPrisma = new PrismaService();
    await recoveryPrisma.$connect();
    try {
      const recoveryWorker = new MatchFinalizationWorker(recoveryPrisma);
      const outcomes = await Promise.all([
        matchFinalizer.runOnce(),
        recoveryWorker.runOnce(),
      ]);
      expect(outcomes.filter(Boolean)).toHaveLength(1);
      expect(outcomes.filter((outcome) => !outcome)).toHaveLength(1);
    } finally {
      await recoveryPrisma.$disconnect();
    }

    await expect(matchFinalizer.runOnce()).resolves.toBe(false);
    // A direct settlement retry after finalization must also remain idempotent.
    await prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, match.id));

    const completed = await prisma.match.findUniqueOrThrow({
      where: { id: match.id },
      select: { status: true, currentRound: true, roundsTarget: true, completedAt: true },
    });
    expect(completed).toMatchObject({
      status: 'COMPLETED',
      currentRound: 10,
      roundsTarget: 10,
    });
    expect(completed.completedAt).toBeInstanceOf(Date);

    const result = await prisma.matchResult.findUniqueOrThrow({
      where: { matchId: match.id },
    });
    expect(result.resultSummary).toMatchObject({ roundsPlayed: 10 });
    expect(
      result.winnerParticipantId === null ||
      beforeFinalization.some((participant) => participant.id === result.winnerParticipantId),
    ).toBe(true);

    const afterFinalization = await prisma.matchParticipant.findMany({
      where: { matchId: match.id },
      orderBy: { joinedAt: 'asc' },
      select: { id: true, score: true, status: true },
    });
    expect(afterFinalization).toEqual(
      beforeFinalization.map((participant) => ({
        ...participant,
        status: 'COMPLETED',
      })),
    );
    expect(await prisma.round.count({ where: { matchId: match.id } })).toBe(10);
    expect(await prisma.matchScoreEntry.count({ where: { matchId: match.id } })).toBe(20);

    const xpEvents = await prisma.xPTransaction.findMany({
      where: { matchId: match.id },
    });
    expect(xpEvents).toHaveLength(2);
    expect(xpEvents.every((event) => event.amount > 0)).toBe(true);
    const progress = await prisma.userProgress.findMany({
      where: { userId: { in: userIds } },
    });
    expect(progress).toHaveLength(2);
    const globalRankings = await prisma.globalUserRanking.findMany({
      where: { userId: { in: userIds } },
    });
    expect(globalRankings).toHaveLength(2);
    expect(globalRankings.every((ranking) => ranking.matchesPlayed === 1)).toBe(true);
    expect(globalRankings.reduce((sum, ranking) => sum + ranking.rankingPoints, 0))
      .toBe(20);
    expect(await prisma.rankingTransaction.count({ where: { matchId: match.id } }))
      .toBe(2);
    await expect(matchmaking.getMine(first)).resolves.toMatchObject({
      status: 'NOT_QUEUED', lastEntryStatus: 'MATCHED', lastMatchStatus: 'COMPLETED',
    });
    await expect(matchmaking.getMine(second)).resolves.toMatchObject({
      status: 'NOT_QUEUED', lastEntryStatus: 'MATCHED', lastMatchStatus: 'COMPLETED',
    });
  });
});
