import {
  AnswerStatus,
  JudgeDecision,
  JudgeStatus,
  MatchMode,
  MatchStatus,
  ParticipantStatus,
  ParticipantType,
  RankingSeasonStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchSettlementService } from './match-settlement.service';

describe('Match settlement concurrent progression integration', () => {
  const prisma = new PrismaService();
  const firstBackendPrisma = new PrismaService();
  const secondBackendPrisma = new PrismaService();
  const settlement = new MatchSettlementService();
  const userIds: string[] = [];
  const matchIds: string[] = [];
  const questionIds: string[] = [];
  const seasonIds: string[] = [];

  beforeAll(async () => {
    await Promise.all([
      prisma.$connect(),
      firstBackendPrisma.$connect(),
      secondBackendPrisma.$connect(),
    ]);
  });

  afterEach(async () => {
    if (matchIds.length) {
      await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
      matchIds.length = 0;
    }
    if (questionIds.length) {
      await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
      questionIds.length = 0;
    }
    if (userIds.length) {
      await prisma.xPTransaction.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.rankingTransaction.deleteMany({ where: { userId: { in: userIds } } });
    }
    if (seasonIds.length) {
      await prisma.rankingSeason.deleteMany({ where: { id: { in: seasonIds } } });
      seasonIds.length = 0;
    }
    if (userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      userIds.length = 0;
    }
  });

  afterAll(async () => {
    await Promise.all([
      prisma.$disconnect(),
      firstBackendPrisma.$disconnect(),
      secondBackendPrisma.$disconnect(),
    ]);
  });

  async function createCompletedMatch(
    sharedUserId: string,
    opponentUserId: string,
    completedAt: Date,
    sharedUserWins: boolean,
  ) {
    const match = await prisma.match.create({
      data: {
        mode: MatchMode.ONE_V_ONE,
        status: MatchStatus.COMPLETED,
        currentRound: 1,
        roundsTarget: 10,
        startedAt: new Date(completedAt.getTime() - 60_000),
        completedAt,
      },
    });
    matchIds.push(match.id);

    const sharedParticipant = await prisma.matchParticipant.create({
      data: {
        matchId: match.id,
        userId: sharedUserId,
        participantKey: `user:${sharedUserId}`,
        participantType: ParticipantType.HUMAN,
        language: 'en',
        status: ParticipantStatus.COMPLETED,
        score: sharedUserWins ? 10 : 0,
        finishedAt: completedAt,
      },
    });
    const opponentParticipant = await prisma.matchParticipant.create({
      data: {
        matchId: match.id,
        userId: opponentUserId,
        participantKey: `user:${opponentUserId}`,
        participantType: ParticipantType.HUMAN,
        language: 'en',
        status: ParticipantStatus.COMPLETED,
        score: sharedUserWins ? 0 : 10,
        finishedAt: completedAt,
      },
    });

    const question = await prisma.question.create({
      data: {
        canonicalLanguage: 'en',
        answerType: 'FREE_TEXT',
        canonicalPrompt: 'Name the red planet.',
        answerKey: 'Mars',
        gradingRubric: { requiredConcepts: ['Mars'] },
        localized: { en: { prompt: 'Name the red planet.' } },
        timeLimitSeconds: 30,
        contentVersion: `settlement-concurrency-${randomUUID()}`,
      },
    });
    questionIds.push(question.id);

    const round = await prisma.round.create({
      data: {
        matchId: match.id,
        roundNumber: 1,
        questionId: question.id,
        startedAt: new Date(completedAt.getTime() - 30_000),
        deadlineAt: completedAt,
        completedAt,
      },
    });

    await prisma.answer.createMany({
      data: [
        {
          matchId: match.id,
          roundId: round.id,
          participantId: sharedParticipant.id,
          responseText: sharedUserWins ? 'Mars' : 'Venus',
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: sharedUserWins ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT,
          elapsedMs: 2_000,
          points: sharedUserWins ? 10 : 0,
        },
        {
          matchId: match.id,
          roundId: round.id,
          participantId: opponentParticipant.id,
          responseText: sharedUserWins ? 'Venus' : 'Mars',
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: sharedUserWins ? JudgeDecision.INCORRECT : JudgeDecision.CORRECT,
          elapsedMs: 3_000,
          points: sharedUserWins ? 0 : 10,
        },
      ],
    });

    await prisma.matchResult.create({
      data: {
        matchId: match.id,
        winnerParticipantId: sharedUserWins
          ? sharedParticipant.id
          : opponentParticipant.id,
        resultSummary: {
          outcome: 'SCORE_WIN',
          roundsPlayed: 1,
          finalScores: {
            [sharedParticipant.id]: sharedUserWins ? 10 : 0,
            [opponentParticipant.id]: sharedUserWins ? 0 : 10,
          },
        },
        completedAt,
      },
    });

    return match.id;
  }

  it('serializes two concurrent completed matches for one user without losing XP or ranking increments', async () => {
    const sharedUser = await prisma.user.create({
      data: { username: `shared-settlement-${randomUUID()}`, displayName: 'Shared Settlement User' },
    });
    const firstOpponent = await prisma.user.create({
      data: { username: `settlement-opponent-a-${randomUUID()}`, displayName: 'Settlement Opponent A' },
    });
    const secondOpponent = await prisma.user.create({
      data: { username: `settlement-opponent-b-${randomUUID()}`, displayName: 'Settlement Opponent B' },
    });
    userIds.push(sharedUser.id, firstOpponent.id, secondOpponent.id);

    const completedAt = new Date('2100-06-15T12:00:00.000Z');
    const season = await prisma.rankingSeason.create({
      data: {
        name: `Concurrent Settlement Season ${randomUUID()}`,
        status: RankingSeasonStatus.ACTIVE,
        startsAt: new Date('2100-01-01T00:00:00.000Z'),
        endsAt: new Date('2101-01-01T00:00:00.000Z'),
      },
    });
    seasonIds.push(season.id);

    const [winningMatchId, losingMatchId] = await Promise.all([
      createCompletedMatch(sharedUser.id, firstOpponent.id, completedAt, true),
      createCompletedMatch(sharedUser.id, secondOpponent.id, completedAt, false),
    ]);

    let releaseBlocker!: () => void;
    let signalBlockerReady!: () => void;
    let blockerPid = 0;
    const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
    const blockerReady = new Promise<void>((resolve) => { signalBlockerReady = resolve; });
    const blockerTransaction = prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        'SELECT "id" FROM "User" WHERE "id" = $1::uuid FOR UPDATE',
        sharedUser.id,
      );
      const rows = await tx.$queryRawUnsafe<Array<{ pid: number }>>(
        'SELECT pg_backend_pid() AS pid',
      );
      blockerPid = Number(rows[0]?.pid);
      signalBlockerReady();
      await blockerGate;
    });

    const waitForSettlementLockWaiters = async () => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
          'SELECT COUNT(*)::bigint AS count FROM pg_stat_activity ' +
          'WHERE datname = current_database() AND pid <> $1::int ' +
          "AND wait_event_type = 'Lock' AND query ILIKE '%FOR UPDATE%' " +
          "AND query ILIKE '%::uuid%'",
          blockerPid,
        );
        if (Number(rows[0]?.count ?? 0n) >= 2) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('Timed out waiting for both settlement transactions on the shared User row');
    };

    try {
      await blockerReady;
      const firstSettlement = firstBackendPrisma.$transaction((tx) =>
        settlement.settleCompletedMatch(tx, winningMatchId),
      );
      const secondSettlement = secondBackendPrisma.$transaction((tx) =>
        settlement.settleCompletedMatch(tx, losingMatchId),
      );
      await waitForSettlementLockWaiters();
      releaseBlocker();
      await Promise.all([firstSettlement, secondSettlement]);
      await blockerTransaction;
    } finally {
      releaseBlocker();
      await blockerTransaction.catch(() => undefined);
    }

    const [progress, globalRanking, seasonalRanking, xpEvents, rankingEvents] = await Promise.all([
      prisma.userProgress.findUniqueOrThrow({ where: { userId: sharedUser.id } }),
      prisma.globalUserRanking.findUniqueOrThrow({ where: { userId: sharedUser.id } }),
      prisma.userRanking.findUniqueOrThrow({
        where: { userId_seasonId: { userId: sharedUser.id, seasonId: season.id } },
      }),
      prisma.xPTransaction.findMany({
        where: { userId: sharedUser.id, matchId: { in: [winningMatchId, losingMatchId] } },
      }),
      prisma.rankingTransaction.findMany({
        where: { userId: sharedUser.id, matchId: { in: [winningMatchId, losingMatchId] } },
      }),
    ]);

    expect(progress).toMatchObject({
      totalXp: BigInt(28),
      level: 1,
      currentLevelXp: 28,
    });
    expect(xpEvents).toHaveLength(2);
    expect(xpEvents.map((event) => event.amount).sort((a, b) => a - b)).toEqual([11, 17]);
    expect(globalRanking).toMatchObject({
      rankingPoints: 20,
      wins: 1,
      losses: 1,
      draws: 0,
      matchesPlayed: 2,
    });
    expect(seasonalRanking).toMatchObject({
      rankingPoints: 20,
      wins: 1,
      losses: 1,
      draws: 0,
      matchesPlayed: 2,
    });
    expect(rankingEvents).toHaveLength(4);
    expect(rankingEvents.filter((event) => event.scope === 'GLOBAL')).toHaveLength(2);
    expect(rankingEvents.filter((event) => event.scope === 'SEASON')).toHaveLength(2);
  });
  it('settles a registered 1vAI participant into user XP exactly once without competitive ranking', async () => {
    const user = await prisma.user.create({
      data: { username: `registered-ai-settlement-${randomUUID()}`, displayName: 'Registered AI Settlement User' },
    });
    userIds.push(user.id);

    const completedAt = new Date('2103-06-15T12:00:00.000Z');
    const match = await prisma.match.create({
      data: {
        mode: MatchMode.ONE_V_AI,
        status: MatchStatus.COMPLETED,
        currentRound: 1,
        roundsTarget: 10,
        startedAt: new Date(completedAt.getTime() - 60_000),
        completedAt,
      },
    });
    matchIds.push(match.id);

    const human = await prisma.matchParticipant.create({
      data: {
        matchId: match.id,
        userId: user.id,
        participantKey: `user:${user.id}`,
        participantType: ParticipantType.HUMAN,
        language: 'en',
        status: ParticipantStatus.COMPLETED,
        score: 0,
        finishedAt: completedAt,
      },
    });
    const ai = await prisma.matchParticipant.create({
      data: {
        matchId: match.id,
        participantKey: `ai:${match.id}`,
        participantType: ParticipantType.AI,
        language: 'en',
        status: ParticipantStatus.COMPLETED,
        score: 10,
        finishedAt: completedAt,
      },
    });

    const question = await prisma.question.create({
      data: {
        canonicalLanguage: 'en',
        answerType: 'FREE_TEXT',
        canonicalPrompt: 'Name the red planet.',
        answerKey: 'Mars',
        gradingRubric: { requiredConcepts: ['Mars'] },
        localized: { en: { prompt: 'Name the red planet.' } },
        timeLimitSeconds: 30,
        contentVersion: `registered-ai-settlement-${randomUUID()}`,
      },
    });
    questionIds.push(question.id);

    const round = await prisma.round.create({
      data: {
        matchId: match.id,
        roundNumber: 1,
        questionId: question.id,
        startedAt: new Date(completedAt.getTime() - 30_000),
        deadlineAt: completedAt,
        completedAt,
      },
    });

    await prisma.answer.create({
      data: {
        matchId: match.id,
        roundId: round.id,
        participantId: human.id,
        responseText: 'Mars',
        status: AnswerStatus.ANSWERED,
        judgeStatus: JudgeStatus.COMPLETED,
        decision: JudgeDecision.CORRECT,
        elapsedMs: 2_000,
        points: 10,
      },
    });

    await prisma.matchResult.create({
      data: {
        matchId: match.id,
        winnerParticipantId: ai.id,
        resultSummary: {
          outcome: 'SCORE_WIN',
          roundsPlayed: 1,
          finalScores: { [human.id]: 0, [ai.id]: 10 },
        },
        completedAt,
      },
    });

    await prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, match.id));
    await prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, match.id));

    const [progress, xpEvents, globalRankingCount, seasonalRankingCount, rankingEventCount] = await Promise.all([
      prisma.userProgress.findUniqueOrThrow({ where: { userId: user.id } }),
      prisma.xPTransaction.findMany({ where: { userId: user.id, matchId: match.id } }),
      prisma.globalUserRanking.count({ where: { userId: user.id } }),
      prisma.userRanking.count({ where: { userId: user.id } }),
      prisma.rankingTransaction.count({ where: { userId: user.id, matchId: match.id } }),
    ]);

    expect(progress).toMatchObject({
      totalXp: BigInt(12),
      level: 1,
      currentLevelXp: 12,
    });
    expect(xpEvents).toHaveLength(1);
    expect(xpEvents[0]).toMatchObject({
      userId: user.id,
      matchId: match.id,
      amount: 12,
      reason: 'MATCH_REWARD',
      idempotencyKey: `match:${match.id}:user:${user.id}:xp:v1`,
    });
    expect(globalRankingCount).toBe(0);
    expect(seasonalRankingCount).toBe(0);
    expect(rankingEventCount).toBe(0);
  });

  it('rolls back all settlement writes when overlapping active seasons violate the invariant', async () => {
    const firstUser = await prisma.user.create({
      data: { username: `overlap-season-a-${randomUUID()}`, displayName: 'Overlap Season Player A' },
    });
    const secondUser = await prisma.user.create({
      data: { username: `overlap-season-b-${randomUUID()}`, displayName: 'Overlap Season Player B' },
    });
    userIds.push(firstUser.id, secondUser.id);

    const completedAt = new Date('2102-06-15T12:00:00.000Z');
    const firstSeason = await prisma.rankingSeason.create({
      data: {
        name: `Overlapping Season A ${randomUUID()}`,
        status: RankingSeasonStatus.ACTIVE,
        startsAt: new Date('2102-01-01T00:00:00.000Z'),
        endsAt: new Date('2103-01-01T00:00:00.000Z'),
      },
    });
    const secondSeason = await prisma.rankingSeason.create({
      data: {
        name: `Overlapping Season B ${randomUUID()}`,
        status: RankingSeasonStatus.ACTIVE,
        startsAt: new Date('2102-06-01T00:00:00.000Z'),
        endsAt: new Date('2103-06-01T00:00:00.000Z'),
      },
    });
    seasonIds.push(firstSeason.id, secondSeason.id);

    const matchId = await createCompletedMatch(
      firstUser.id,
      secondUser.id,
      completedAt,
      true,
    );

    await expect(
      prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, matchId)),
    ).rejects.toThrow(
      'Multiple active ranking seasons overlap the match completion timestamp',
    );

    expect(await prisma.matchResult.findUnique({ where: { matchId } })).not.toBeNull();
    expect(await prisma.xPTransaction.count({ where: { matchId } })).toBe(0);
    expect(await prisma.rankingTransaction.count({ where: { matchId } })).toBe(0);
    expect(await prisma.userProgress.count({ where: { userId: { in: userIds } } })).toBe(0);
    expect(await prisma.globalUserRanking.count({ where: { userId: { in: userIds } } })).toBe(0);
    expect(await prisma.userRanking.count({ where: { userId: { in: userIds } } })).toBe(0);
  });

});
