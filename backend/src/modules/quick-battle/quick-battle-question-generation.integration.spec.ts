import { JudgeDecision, PrincipalType, QuickBattleStatus, UserStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { freemem, loadavg, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { QuestionGenerationError, QuestionGenerator } from '../match/question-generator.port';
import { GeneratedQuestion } from '../match/question.types';
import { QuickBattleQuestionGenerationWorker } from './quick-battle-question-generation.worker';
import { QuickBattleRoundPublicationWorker } from './quick-battle-round-publication.worker';
import { QuickBattleAnswerJudgeWorker } from './quick-battle-answer-judge.worker';
import { QuickBattleRoundFinalizationWorker } from './quick-battle-round-finalization.worker';
import { FreeTextAnswerJudge, FreeTextJudgeResult, FreeTextJudgeError } from '../match/answer-judge.port';
import { QuickBattleService } from './quick-battle.service';
import { MatchRateLimitService } from '../../common/rate-limit/match-rate-limit.service';
import { QuickBattleResultFinalizationWorker } from './quick-battle-result-finalization.worker';

describe('Quick Battle question generation PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const service = new QuickBattleService(prisma);
  const rateLimitedService = new QuickBattleService(prisma, new MatchRateLimitService());
  const matchIds: string[] = [];
  const userIds: string[] = [];
  const rateLimitScopes = ['quick-battle:match-create', 'quick-battle:match-answer'] as const;
  let capacityDbSampler: ReturnType<typeof setInterval> | undefined;

  function rateLimitBucketKey(scope: typeof rateLimitScopes[number], principal: AuthenticatedPrincipal) {
    return createHash('sha256')
      .update(`nexira:match-rate-limit:v2:${scope}:${principal.principalType}:${principal.principalId}`)
      .digest('hex');
  }

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (capacityDbSampler) {
      clearInterval(capacityDbSampler);
      capacityDbSampler = undefined;
    }
    if (userIds.length > 0) {
      const bucketKeys = userIds.flatMap((principalId) => rateLimitScopes.map((scope) =>
        rateLimitBucketKey(scope, { principalType: PrincipalType.USER, principalId, sessionId: 'cleanup' }),
      ));
      await prisma.matchRateLimit.deleteMany({ where: { bucketKey: { in: bucketKeys } } });
    }
    if (matchIds.length > 0) {
      const [jobs, rounds] = await Promise.all([
        prisma.quickBattleQuestionJob.findMany({
          where: { matchId: { in: matchIds } },
          select: { generatedQuestionId: true },
        }),
        prisma.quickBattleRound.findMany({
          where: { matchId: { in: matchIds } },
          select: { questionId: true },
        }),
      ]);
      const questionIds = [...new Set([
        ...jobs.map((job) => job.generatedQuestionId),
        ...rounds.map((round) => round.questionId),
      ].filter((id): id is string => id !== null))];
      // TRUNCATE bypasses the production immutability trigger. Lock and verify
      // that every existing result belongs to this test before clearing the table.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "QuickBattleResult" IN ACCESS EXCLUSIVE MODE`;
        const unrelatedResults = await tx.quickBattleResult.count({
          where: { matchId: { notIn: matchIds } },
        });
        if (unrelatedResults !== 0) {
          throw new Error('Refusing to truncate QuickBattleResult rows owned by another test or environment');
        }
        await tx.$executeRaw`TRUNCATE TABLE "QuickBattleResult"`;
      });
      await prisma.quickBattleMatch.deleteMany({
        where: { id: { in: matchIds } },
      });
      if (questionIds.length > 0) {
        await prisma.question.deleteMany({
          where: { id: { in: questionIds } },
        });
      }
      matchIds.length = 0;
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
      userIds.length = 0;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function createRegisteredMatch(quickBattleService: QuickBattleService = service) {
    const user = await prisma.user.create({
      data: {
        username: `quick-battle-test-${randomUUID()}`,
        displayName: 'Quick Battle Test User',
      },
      select: { id: true },
    });
    userIds.push(user.id);
    const principal: AuthenticatedPrincipal = {
      principalType: PrincipalType.USER,
      principalId: user.id,
      sessionId: randomUUID(),
    };
    const match = await quickBattleService.createOrRecover(principal, 'en');
    matchIds.push(match.id);
    return { user, principal, match };
  }

  function generatedQuestion(
    input: Parameters<QuestionGenerator['generate']>[0],
    prompt = `Quick Battle question ${randomUUID()}`,
  ): GeneratedQuestion {
    return {
      category: input.category,
      difficulty: input.difficulty,
      canonicalLanguage: input.language,
      answerType: input.answerType,
      canonicalPrompt: prompt,
      canonicalOptions: null,
      answerKey: 'Mercury',
      gradingRubric: {
        requiredConcepts: ['Mercury'],
        acceptEquivalentWording: true,
      },
      localized: {
        [input.language]: {
          prompt, expectedAnswer: 'Mercury',
          gradingRubric: {
            requiredConcepts: ['Mercury'],
            acceptEquivalentWording: true,
            notes: 'Accept semantically equivalent wording.',
          },
        },
      },
      timeLimitSeconds: input.timeLimitSeconds,
      contentVersion: `quick-battle-test-${randomUUID()}`,
      generatorVersion: 'quick-battle-test-generator-v1',
      modelVersion: 'quick-battle-test-model-v1',
      generationPolicyVersion: 'quick-battle-test-policy-v1',
    };
  }

  async function firstThreeJobs(matchId: string) {
    return prisma.quickBattleQuestionJob.findMany({
      where: { matchId, round: { roundNumber: { lte: 3 } } },
      orderBy: { round: { roundNumber: 'asc' } },
    });
  }

  it('denies cross-owner access to every Quick Battle read and answer path', async () => {
    const { principal: owner, match } = await createRegisteredMatch();
    const otherUser = await prisma.user.create({
      data: {
        username: `quick-battle-other-${randomUUID()}`,
        displayName: 'Quick Battle Other User',
      },
      select: { id: true },
    });
    userIds.push(otherUser.id);
    const otherPrincipal: AuthenticatedPrincipal = {
      principalType: PrincipalType.USER,
      principalId: otherUser.id,
      sessionId: randomUUID(),
    };

    // Positive control: the owner can still read the match and its waiting state.
    await expect(service.getMatch(match.id, owner)).resolves.toMatchObject({ id: match.id });
    await expect(service.getCurrentRound(match.id, owner)).resolves.toMatchObject({
      matchId: match.id,
      state: 'WAITING_FOR_PUBLICATION',
    });

    // A different authenticated account must not learn whether the match exists,
    // inspect its round/result, or submit an answer against its identifier.
    await expect(service.getMatch(match.id, otherPrincipal))
      .rejects.toThrow('Quick Battle not found');
    await expect(service.getCurrentRound(match.id, otherPrincipal))
      .rejects.toThrow('Quick Battle not found');
    await expect(service.getResult(match.id, otherPrincipal))
      .rejects.toThrow('Quick Battle not found');
    await expect(service.submitAnswer(
      match.id, 1, otherPrincipal, 'Unauthorized answer', 'quick-battle-cross-owner-001',
    )).rejects.toThrow('Quick Battle not found');
    await expect(service.getActive(otherPrincipal)).resolves.toBeNull();

    await expect(prisma.quickBattleAnswer.count({ where: { matchId: match.id } }))
      .resolves.toBe(0);
  });

  it('persists active-account eligibility at actual first-round start despite later deactivation', async () => {
    const { user, match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    await expect(publisher.runOnce(match.id)).resolves.toBe(true);
    const started = await prisma.quickBattleMatch.findUniqueOrThrow({
      where: { id: match.id },
      select: {
        status: true, startedAt: true, weeklyRankingEligibleAtStart: true,
        eligibilityCheckedAt: true,
      },
    });
    expect(started).toMatchObject({
      status: QuickBattleStatus.ACTIVE,
      weeklyRankingEligibleAtStart: true,
    });
    expect(started.startedAt).toBeInstanceOf(Date);
    expect(started.eligibilityCheckedAt).toBeInstanceOf(Date);

    await prisma.user.update({
      where: { id: user.id },
      data: { status: UserStatus.SUSPENDED },
    });
    const afterDeactivation = await prisma.quickBattleMatch.findUniqueOrThrow({
      where: { id: match.id },
      select: { status: true, weeklyRankingEligibleAtStart: true, eligibilityCheckedAt: true },
    });
    expect(afterDeactivation).toMatchObject({
      status: QuickBattleStatus.ACTIVE,
      weeklyRankingEligibleAtStart: true,
      eligibilityCheckedAt: started.eligibilityCheckedAt,
    });
    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { weeklyRankingEligibleAtStart: false },
    })).rejects.toThrow('Quick Battle start eligibility snapshot is immutable');
  });

  it('voids a match if the registered account is inactive at actual first-round start', async () => {
    const { user, match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    await prisma.user.update({
      where: { id: user.id },
      data: { status: UserStatus.SUSPENDED },
    });
    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    await expect(publisher.runOnce(match.id)).resolves.toBe(false);

    const rejected = await prisma.quickBattleMatch.findUniqueOrThrow({
      where: { id: match.id },
      select: {
        status: true, startedAt: true, voidedAt: true, voidReason: true,
        weeklyRankingEligibleAtStart: true, eligibilityCheckedAt: true,
      },
    });
    expect(rejected).toMatchObject({
      status: QuickBattleStatus.VOIDED,
      startedAt: null,
      voidReason: 'ACCOUNT_INACTIVE_AT_START',
      weeklyRankingEligibleAtStart: false,
    });
    expect(rejected.voidedAt).toBeInstanceOf(Date);
    expect(rejected.eligibilityCheckedAt).toBeInstanceOf(Date);
    await expect(publisher.runOnce(match.id)).resolves.toBe(false);
  });

  it('completes the full ten-round lifecycle without creating competitive points', async () => {
    const { match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    const finalizer = new QuickBattleRoundFinalizationWorker(prisma);
    for (let roundNumber = 1; roundNumber <= 10; roundNumber += 1) {
      await expect(publisher.runOnce(match.id)).resolves.toBe(true);
      const round = await prisma.quickBattleRound.findUniqueOrThrow({
        where: { matchId_roundNumber: { matchId: match.id, roundNumber } },
        select: { id: true, startedAt: true, deadlineAt: true },
      });
      expect(round.startedAt).toBeInstanceOf(Date);
      expect(round.deadlineAt).toBeInstanceOf(Date);
      await prisma.quickBattleRound.update({
        where: { id: round.id },
        data: { deadlineAt: new Date(Date.now() - 1_000) },
      });
      await expect(finalizer.runOnce(match.id)).resolves.toBe(true);
    }

    const [completedMatch, rounds, answers] = await Promise.all([
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, currentRound: true, completedAt: true },
      }),
      prisma.quickBattleRound.findMany({
        where: { matchId: match.id },
        select: { completedAt: true },
      }),
      prisma.quickBattleAnswer.findMany({
        where: { matchId: match.id },
        select: { status: true, points: true },
      }),
    ]);
    expect(completedMatch).toMatchObject({ status: 'COMPLETED', currentRound: 10 });
    expect(completedMatch.completedAt).toBeInstanceOf(Date);
    expect(rounds).toHaveLength(10);
    expect(rounds.every((round) => round.completedAt instanceof Date)).toBe(true);
    expect(answers).toHaveLength(10);
    expect(answers.every((answer) => answer.status === 'NO_RESPONSE' && answer.points === null)).toBe(true);
    await expect(publisher.runOnce(match.id)).resolves.toBe(false);
    await expect(finalizer.runOnce(match.id)).resolves.toBe(false);
  });

  it('serializes concurrent answers and the deadline boundary on PostgreSQL', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();
    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    const published = await Promise.all([publisher.runOnce(match.id), publisher.runOnce(match.id)]);
    expect(published.filter(Boolean)).toHaveLength(1);

    const submissions = await Promise.allSettled([
      service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-race-001'),
      service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-race-002'),
    ]);
    expect(submissions.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(submissions.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(await prisma.quickBattleAnswer.count({ where: { matchId: match.id } })).toBe(1);

    const { match: expiredMatch, principal: expiredPrincipal } = await createRegisteredMatch();
    const expiredGenerator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const expiredGenerationWorker = new QuickBattleQuestionGenerationWorker(prisma, expiredGenerator);
    for (let index = 0; index < 10; index += 1) await expiredGenerationWorker.runOnce();
    await new QuickBattleRoundPublicationWorker(prisma).runOnce(expiredMatch.id);
    await prisma.quickBattleRound.updateMany({
      where: { matchId: expiredMatch.id, roundNumber: 1 },
      data: { deadlineAt: new Date(Date.now() - 1_000) },
    });
    const finalizer = new QuickBattleRoundFinalizationWorker(prisma);
    const race = await Promise.allSettled([
      service.submitAnswer(expiredMatch.id, 1, expiredPrincipal, 'Mercury', 'quick-battle-deadline-race'),
      finalizer.runOnce(expiredMatch.id),
    ]);
    expect(race[0].status).toBe('rejected');
    expect(race[1].status).toBe('fulfilled');
    const finalized = race[1].status === 'fulfilled' && race[1].value
      ? true
      : await finalizer.runOnce(expiredMatch.id);
    expect(finalized).toBe(true);
    const outcome = await prisma.quickBattleAnswer.findFirstOrThrow({
      where: { matchId: expiredMatch.id },
    });
    expect(outcome.status).toBe('NO_RESPONSE');
  });

  it('finalizes a judged round early and records an explicit timeout without player penalties', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();
    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    await publisher.runOnce(match.id);
    const round = await prisma.quickBattleRound.findUniqueOrThrow({
      where: { matchId_roundNumber: { matchId: match.id, roundNumber: 1 } },
      select: { id: true },
    });
    const receipt = await service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-finalize-001');
    const judge: FreeTextAnswerJudge = {
      judge: jest.fn(async () => ({
        decision: JudgeDecision.CORRECT, confidence: 1, reasonCode: 'MEANING_MATCH',
        rationale: 'Correct', provider: 'test', model: 'test', policyVersion: 'test-v1',
      })),
    };
    await new QuickBattleAnswerJudgeWorker(prisma, judge).runOnce(match.id);
    const finalizer = new QuickBattleRoundFinalizationWorker(prisma);
    await expect(finalizer.runOnce(match.id)).resolves.toBe(true);
    const completedRound = await prisma.quickBattleRound.findUniqueOrThrow({
      where: { id: round.id }, select: { completedAt: true },
    });
    expect(completedRound.completedAt).toBeInstanceOf(Date);
    const answer = await prisma.quickBattleAnswer.findUniqueOrThrow({ where: { id: receipt.answerId } });
    expect(answer.points).toBeNull();

    const { match: timeoutMatch } = await createRegisteredMatch();
    const timeoutGenerator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const timeoutGenerationWorker = new QuickBattleQuestionGenerationWorker(prisma, timeoutGenerator);
    for (let index = 0; index < 10; index += 1) await timeoutGenerationWorker.runOnce();
    await new QuickBattleRoundPublicationWorker(prisma).runOnce(timeoutMatch.id);
    await prisma.quickBattleRound.updateMany({
      where: { matchId: timeoutMatch.id, roundNumber: 1 },
      data: { deadlineAt: new Date(Date.now() - 1_000) },
    });
    await expect(finalizer.runOnce(timeoutMatch.id)).resolves.toBe(true);
    const timeoutAnswer = await prisma.quickBattleAnswer.findFirstOrThrow({
      where: { matchId: timeoutMatch.id },
    });
    expect(timeoutAnswer).toMatchObject({
      status: 'NO_RESPONSE', judgeStatus: 'NOT_REQUIRED', points: null, responseText: null,
    });
    const timeoutRound = await prisma.quickBattleRound.findUniqueOrThrow({
      where: { matchId_roundNumber: { matchId: timeoutMatch.id, roundNumber: 1 } },
      select: { completedAt: true },
    });
    expect(timeoutRound.completedAt).toBeInstanceOf(Date);
  });

  it('enforces Quick Battle answer judge lease/status consistency in PostgreSQL', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    await generationWorker.runOnce();
    await generationWorker.runOnce();
    await generationWorker.runOnce();
    await new QuickBattleRoundPublicationWorker(prisma).runOnce(match.id);
    const receipt = await service.submitAnswer(
      match.id, 1, principal, 'Mercury', 'quick-battle-judge-lease-constraints',
    );
    const where = { id: receipt.answerId };
    const startedAt = new Date();
    const leaseId = randomUUID();

    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'PROCESSING' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'PROCESSING', judgeStartedAt: startedAt },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'PROCESSING', judgeLeaseId: leaseId },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'PENDING', judgeStartedAt: startedAt, judgeLeaseId: leaseId },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'FAILED', judgeStartedAt: startedAt },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.quickBattleAnswer.update({
        where,
        data: { judgeStatus: 'PROCESSING', judgeStartedAt: startedAt, judgeLeaseId: leaseId },
      }),
    ).resolves.toMatchObject({
      judgeStatus: 'PROCESSING',
      judgeStartedAt: startedAt,
      judgeLeaseId: leaseId,
    });

    for (const judgeStatus of ['NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED'] as const) {
      await expect(
        prisma.quickBattleAnswer.update({
          where,
          data: { judgeStatus, judgeStartedAt: null, judgeLeaseId: null },
        }),
      ).resolves.toMatchObject({
        judgeStatus,
        judgeStartedAt: null,
        judgeLeaseId: null,
      });
    }
  });

  it('enforces Quick Battle void metadata and match state consistency in PostgreSQL', async () => {
    const { match } = await createRegisteredMatch();
    const round = await prisma.quickBattleRound.findFirstOrThrow({
      where: { matchId: match.id, roundNumber: 1 },
    });
    const voidedAt = new Date();
    const voidReason = 'TEST_VOID_INTEGRITY';

    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { status: QuickBattleStatus.VOIDED },
    })).rejects.toThrow();
    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { status: QuickBattleStatus.VOIDED, voidedAt },
    })).rejects.toThrow();
    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { status: QuickBattleStatus.VOIDED, voidReason },
    })).rejects.toThrow();

    for (const status of [
      QuickBattleStatus.PREPARING,
      QuickBattleStatus.READY,
      QuickBattleStatus.ACTIVE,
      QuickBattleStatus.COMPLETED,
      QuickBattleStatus.CANCELLED,
    ]) {
      await expect(prisma.quickBattleMatch.update({
        where: { id: match.id },
        data: { status, voidedAt, voidReason },
      })).rejects.toThrow();
    }

    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { status: QuickBattleStatus.VOIDED, voidedAt, voidReason },
    })).resolves.toMatchObject({
      status: QuickBattleStatus.VOIDED,
      voidedAt,
      voidReason,
    });
    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: {
        status: QuickBattleStatus.PREPARING,
        voidedAt: null,
        voidReason: null,
      },
    })).resolves.toMatchObject({
      status: QuickBattleStatus.PREPARING,
      voidedAt: null,
      voidReason: null,
    });

    await expect(prisma.quickBattleRound.update({
      where: { id: round.id },
      data: { voidedAt },
    })).rejects.toThrow();
    await expect(prisma.quickBattleRound.update({
      where: { id: round.id },
      data: { voidReason },
    })).rejects.toThrow();
    await expect(prisma.quickBattleRound.update({
      where: { id: round.id },
      data: { voidedAt, voidReason },
    })).resolves.toMatchObject({
      voidedAt,
      voidReason,
      completedAt: null,
    });
    await expect(prisma.quickBattleRound.update({
      where: { id: round.id },
      data: { voidedAt: null, voidReason: null },
    })).resolves.toMatchObject({
      voidedAt: null,
      voidReason: null,
      completedAt: null,
    });
  });

  it('judges a submitted answer through the dedicated Quick Battle worker without scoring', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    await generationWorker.runOnce(); await generationWorker.runOnce(); await generationWorker.runOnce();
    await new QuickBattleRoundPublicationWorker(prisma).runOnce(match.id);
    const receipt = await service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-judge-001');
    const judgeResult: FreeTextJudgeResult = {
      decision: JudgeDecision.CORRECT, confidence: 0.99, reasonCode: 'MEANING_MATCH',
      rationale: 'The response matches the expected answer.',
      provider: 'test', model: 'deterministic-test', policyVersion: 'test-v1',
    };
    let resolveJudgeResult!: (result: FreeTextJudgeResult) => void;
    let signalJudgeStarted!: () => void;
    const judgeStarted = new Promise<void>((resolve) => {
      signalJudgeStarted = resolve;
    });
    const judge: FreeTextAnswerJudge = {
      judge: jest.fn(async () => {
        signalJudgeStarted();
        return new Promise<FreeTextJudgeResult>((resolve) => {
          resolveJudgeResult = resolve;
        });
      }),
    };
    const worker = new QuickBattleAnswerJudgeWorker(prisma, judge);
    const workerRun = worker.runOnce(match.id);
    await judgeStarted;
    const processingAnswer = await prisma.quickBattleAnswer.findUniqueOrThrow({
      where: { id: receipt.answerId },
    });
    expect(processingAnswer.judgeStatus).toBe('PROCESSING');
    expect(processingAnswer.judgeStartedAt).toBeInstanceOf(Date);
    expect(processingAnswer.judgeLeaseId).toEqual(expect.any(String));
    resolveJudgeResult(judgeResult);
    await expect(workerRun).resolves.toBe(true);
    const answer = await prisma.quickBattleAnswer.findUniqueOrThrow({ where: { id: receipt.answerId } });
    expect(judge.judge).toHaveBeenCalledWith(expect.objectContaining({
      language: 'en', expectedAnswer: 'Mercury', participantResponse: 'Mercury',
    }));
    expect(answer).toMatchObject({
      judgeStatus: 'COMPLETED', decision: 'CORRECT', points: null,
      judgeVersion: 'test:deterministic-test:test-v1',
      judgeStartedAt: null, judgeLeaseId: null,
    });
  });

  it('voids the Quick Battle match after exhausted AI Judge provider failures', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    await generationWorker.runOnce(); await generationWorker.runOnce(); await generationWorker.runOnce();
    await new QuickBattleRoundPublicationWorker(prisma).runOnce(match.id);
    await service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-judge-002');
    const judge: FreeTextAnswerJudge = {
      judge: jest.fn().mockRejectedValue(new FreeTextJudgeError('JUDGE_PROVIDER_TIMEOUT', 'Synthetic timeout')),
    };
    const worker = new QuickBattleAnswerJudgeWorker(prisma, judge);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) await prisma.quickBattleAnswer.updateMany({
        where: { matchId: match.id }, data: { judgeAvailableAt: new Date(Date.now() - 10_000) },
      });
      await expect(worker.runOnce(match.id)).resolves.toBe(true);
      const attemptState = await prisma.quickBattleAnswer.findFirstOrThrow({
        where: { matchId: match.id },
        select: { judgeStatus: true, judgeStartedAt: true, judgeLeaseId: true },
      });
      expect(attemptState.judgeStatus).toBe(attempt === 3 ? 'FAILED' : 'PENDING');
      expect(attemptState.judgeStartedAt).toBeNull();
      expect(attemptState.judgeLeaseId).toBeNull();
    }
    const [answer, updatedMatch, voidedRound] = await Promise.all([
      prisma.quickBattleAnswer.findFirstOrThrow({ where: { matchId: match.id } }),
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id }, select: { status: true, voidReason: true, voidedAt: true },
      }),
      prisma.quickBattleRound.findFirstOrThrow({
        where: { matchId: match.id, roundNumber: 1 },
        select: { completedAt: true, voidReason: true, voidedAt: true },
      }),
    ]);
    expect(answer).toMatchObject({
      judgeStatus: 'FAILED', judgeAttempts: 3, lastErrorCode: 'JUDGE_PROVIDER_TIMEOUT',
      judgeStartedAt: null, judgeLeaseId: null,
    });
    expect(updatedMatch).toMatchObject({
      status: QuickBattleStatus.VOIDED,
      voidReason: 'JUDGE_RETRY_EXHAUSTED',
    });
    expect(updatedMatch.voidedAt).toBeInstanceOf(Date);
    expect(voidedRound).toMatchObject({
      completedAt: null,
      voidReason: 'JUDGE_RETRY_EXHAUSTED',
    });
    expect(voidedRound.voidedAt).toBeInstanceOf(Date);
  });

  it('publishes the first generated round once and accepts one immutable answer', async () => {
    const { match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = { generate: jest.fn(async (input) => generatedQuestion(input)) };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    await expect(publisher.runOnce(match.id)).resolves.toBe(true);
    const round = await prisma.quickBattleRound.findUniqueOrThrow({
      where: { matchId_roundNumber: { matchId: match.id, roundNumber: 1 } },
      select: { id: true, startedAt: true, deadlineAt: true },
    });
    expect(round.startedAt).toBeInstanceOf(Date);
    expect(round.deadlineAt!.getTime() - round.startedAt!.getTime()).toBe(30_000);
    const current = await service.getCurrentRound(match.id, principal);
    expect(current).toMatchObject({
      state: 'ACTIVE', currentRound: 1,
      round: { id: round.id, question: { prompt: expect.stringContaining('Quick Battle question') } },
    });
    const reconnected = await service.getCurrentRound(match.id, principal);
    expect(reconnected.round?.startedAt).toEqual(current.round?.startedAt);
    expect(reconnected.round?.deadlineAt).toEqual(current.round?.deadlineAt);
    expect(reconnected.serverNow).toBeInstanceOf(Date);

    const receipt = await service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-answer-001');
    expect(receipt).toMatchObject({ status: 'ACCEPTED', replayed: false, roundId: round.id });
    const replay = await service.submitAnswer(match.id, 1, principal, 'Mercury', 'quick-battle-answer-001');
    expect(replay).toMatchObject({ answerId: receipt.answerId, replayed: true });
    await expect(service.submitAnswer(match.id, 1, principal, 'Different answer', 'quick-battle-answer-002'))
      .rejects.toThrow('An answer has already been submitted');
    await expect(publisher.runOnce(match.id)).resolves.toBe(false);

    const persisted = await prisma.quickBattleAnswer.findUniqueOrThrow({ where: { roundId: round.id } });
    expect(persisted).toMatchObject({
      responseText: 'Mercury', status: 'ANSWERED', judgeStatus: 'PENDING', points: null,
    });
  });

  it('makes a match READY only after three valid questions have been persisted', async () => {
    const { match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    await expect(worker.runOnce()).resolves.toBe(true);
    await expect(worker.runOnce()).resolves.toBe(true);
    let state = await prisma.quickBattleMatch.findUniqueOrThrow({
      where: { id: match.id },
      select: { status: true },
    });
    expect(state.status).toBe(QuickBattleStatus.PREPARING);

    await expect(worker.runOnce()).resolves.toBe(true);
    state = await prisma.quickBattleMatch.findUniqueOrThrow({
      where: { id: match.id },
      select: { status: true },
    });
    expect(state.status).toBe(QuickBattleStatus.READY);

    const [rounds, jobs] = await Promise.all([
      prisma.quickBattleRound.findMany({
        where: { matchId: match.id, roundNumber: { lte: 3 } },
      }),
      firstThreeJobs(match.id),
    ]);
    expect(rounds).toHaveLength(3);
    expect(rounds.every((round) => round.questionId !== null)).toBe(true);
    expect(jobs).toHaveLength(3);
    expect(jobs.every((job) => job.status === 'COMPLETED')).toBe(true);

    const remaining = await prisma.quickBattleQuestionJob.count({
      where: { matchId: match.id, status: 'PENDING' },
    });
    expect(remaining).toBe(7);
    expect(generator.generate).toHaveBeenCalledTimes(3);
  });

  it('enforces Quick Battle question job attempt bounds and lease/status consistency in PostgreSQL', async () => {
    const { match } = await createRegisteredMatch();
    const [job] = await firstThreeJobs(match.id);
    const where = { id: job.id };

    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { attempts: 3, maxAttempts: 3 },
      }),
    ).resolves.toMatchObject({ attempts: 3, maxAttempts: 3, status: 'PENDING' });

    await expect(
      prisma.quickBattleQuestionJob.update({ where, data: { attempts: 4 } }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleQuestionJob.update({ where, data: { attempts: -1 } }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleQuestionJob.update({ where, data: { maxAttempts: 0 } }),
    ).rejects.toThrow();

    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { status: 'PROCESSING' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { status: 'PROCESSING', leaseId: randomUUID() },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { status: 'PROCESSING', leaseAt: new Date() },
      }),
    ).rejects.toThrow();

    const leaseId = randomUUID();
    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { status: 'PROCESSING', leaseId, leaseAt: new Date() },
      }),
    ).resolves.toMatchObject({ status: 'PROCESSING', leaseId });

    await expect(
      prisma.quickBattleQuestionJob.update({
        where,
        data: { status: 'PENDING', leaseId, leaseAt: new Date() },
      }),
    ).rejects.toThrow();

    for (const status of ['PENDING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const) {
      await expect(
        prisma.quickBattleQuestionJob.update({
          where,
          data: { status, leaseId: null, leaseAt: null },
        }),
      ).resolves.toMatchObject({ status, leaseId: null, leaseAt: null });
    }
  });

  it('retries provider failures with backoff and technically voids after the final attempt', async () => {
    const { match } = await createRegisteredMatch();
    const jobs = await firstThreeJobs(match.id);
    const target = jobs[0];
    await prisma.quickBattleQuestionJob.updateMany({
      where: { id: { in: jobs.slice(1).map((job) => job.id) } },
      data: { availableAt: new Date(Date.now() + 60_000) },
    });
    const generator: QuestionGenerator = {
      generate: jest.fn().mockRejectedValue(
        new QuestionGenerationError('GENERATOR_PROVIDER_TIMEOUT', 'Synthetic timeout'),
      ),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(worker.runOnce()).resolves.toBe(true);
      if (attempt < 3) {
        await prisma.quickBattleQuestionJob.update({
          where: { id: target.id },
          data: { availableAt: new Date(Date.now() - 10_000) },
        });
      }
    }

    const [job, updatedMatch] = await Promise.all([
      prisma.quickBattleQuestionJob.findUniqueOrThrow({ where: { id: target.id } }),
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, voidReason: true, voidedAt: true },
      }),
    ]);
    expect(job).toMatchObject({
      status: 'FAILED',
      attempts: 3,
      lastErrorCode: 'GENERATOR_PROVIDER_TIMEOUT',
    });
    expect(updatedMatch).toMatchObject({
      status: QuickBattleStatus.VOIDED,
      voidReason: 'QUESTION_GENERATION_EXHAUSTED',
    });
    expect(updatedMatch.voidedAt).toBeInstanceOf(Date);
    expect(generator.generate).toHaveBeenCalledTimes(3);
  });

  it('fails closed after repeated semantic topic mismatches and voids the match', async () => {
    const { match } = await createRegisteredMatch();
    const jobs = await firstThreeJobs(match.id);
    const target = jobs[0];
    await prisma.quickBattleQuestionJob.updateMany({
      where: { id: { in: jobs.slice(1).map((job) => job.id) } },
      data: { availableAt: new Date(Date.now() + 60_000) },
    });
    const generator: QuestionGenerator = {
      generate: jest.fn().mockRejectedValue(
        new QuestionGenerationError(
          'GENERATOR_TOPIC_MISMATCH',
          'Candidate question did not match its selected subcategory',
        ),
      ),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(worker.runOnce()).resolves.toBe(true);
      if (attempt < 3) {
        await prisma.quickBattleQuestionJob.update({
          where: { id: target.id },
          data: { availableAt: new Date(Date.now() - 10_000) },
        });
      }
    }

    const [job, updatedMatch] = await Promise.all([
      prisma.quickBattleQuestionJob.findUniqueOrThrow({ where: { id: target.id } }),
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, voidReason: true },
      }),
    ]);
    expect(job).toMatchObject({
      status: 'FAILED',
      attempts: 3,
      lastErrorCode: 'GENERATOR_TOPIC_MISMATCH',
    });
    expect(updatedMatch).toEqual({
      status: QuickBattleStatus.VOIDED,
      voidReason: 'QUESTION_GENERATION_EXHAUSTED',
    });
    expect(generator.generate).toHaveBeenCalledTimes(3);
  });

  it('rejects invalid localization and never persists the question', async () => {
    const { match } = await createRegisteredMatch();
    const jobs = await firstThreeJobs(match.id);
    await prisma.quickBattleQuestionJob.updateMany({
      where: { id: { in: jobs.slice(1).map((job) => job.id) } },
      data: { availableAt: new Date(Date.now() + 60_000) },
    });
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => ({
        ...generatedQuestion(input),
        localized: { fr: { prompt: 'Une question' } },
      })),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    await expect(worker.runOnce()).resolves.toBe(true);

    const [job, questionCount] = await Promise.all([
      prisma.quickBattleQuestionJob.findUniqueOrThrow({ where: { id: jobs[0].id } }),
      prisma.question.count({
        where: { quickBattleGeneratedBy: { is: { matchId: match.id } } },
      }),
    ]);
    expect(job).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastErrorCode: 'QUESTION_LOCALIZATION_INVALID',
    });
    expect(questionCount).toBe(0);
  });

  it('recovers an expired lease, fences the stale worker, and persists only the fresh result', async () => {
    const { match } = await createRegisteredMatch();
    const jobs = await firstThreeJobs(match.id);
    const target = jobs[0];
    await prisma.quickBattleQuestionJob.updateMany({
      where: { id: { in: jobs.slice(1).map((job) => job.id) } },
      data: { availableAt: new Date(Date.now() + 60_000) },
    });

    let signalStarted!: () => void;
    let releaseSlow!: (question: GeneratedQuestion) => void;
    const generationStarted = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const slowResult = new Promise<GeneratedQuestion>((resolve) => {
      releaseSlow = resolve;
    });
    let staleInput: Parameters<QuestionGenerator['generate']>[0] | undefined;
    const staleGenerator: QuestionGenerator = {
      generate: jest.fn(async (input) => {
        staleInput = input;
        signalStarted();
        return slowResult;
      }),
    };
    const staleWorker = new QuickBattleQuestionGenerationWorker(prisma, staleGenerator);
    const staleAttempt = staleWorker.runOnce();
    await generationStarted;

    const freshGenerator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input, 'Fresh lease wins')),
    };
    const freshWorker = new QuickBattleQuestionGenerationWorker(prisma, freshGenerator);
    await expect(freshWorker.runOnce()).resolves.toBe(false);

    await prisma.quickBattleQuestionJob.update({
      where: { id: target.id },
      data: { leaseAt: new Date(Date.now() - 120_000) },
    });
    await expect(freshWorker.runOnce()).resolves.toBe(true);

    releaseSlow(generatedQuestion(staleInput!, 'Stale worker must not win'));
    await staleAttempt;

    const [job, round, questionCount] = await Promise.all([
      prisma.quickBattleQuestionJob.findUniqueOrThrow({ where: { id: target.id } }),
      prisma.quickBattleRound.findUniqueOrThrow({ where: { id: target.roundId } }),
      prisma.question.count({
        where: { quickBattleGeneratedBy: { is: { matchId: match.id } } },
      }),
    ]);
    expect(job).toMatchObject({ status: 'COMPLETED', attempts: 2 });
    expect(round.questionId).toBe(job.generatedQuestionId);
    expect(questionCount).toBe(1);
    const persisted = await prisma.question.findUniqueOrThrow({
      where: { id: job.generatedQuestionId! },
    });
    expect(persisted.canonicalPrompt).toBe('Fresh lease wins');
    expect(staleGenerator.generate).toHaveBeenCalledTimes(1);
    expect(freshGenerator.generate).toHaveBeenCalledTimes(1);
  });


  it('continues background generation after the first-three readiness gate opens', async () => {
    const { match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    for (let index = 0; index < 3; index += 1) {
      await expect(worker.runOnce()).resolves.toBe(true);
    }
    await expect(
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: QuickBattleStatus.READY });

    await expect(worker.runOnce()).resolves.toBe(true);

    expect(
      await prisma.quickBattleRound.count({
        where: {
          matchId: match.id,
          roundNumber: { gt: 3 },
          questionId: { not: null },
        },
      }),
    ).toBe(1);
    expect(generator.generate).toHaveBeenCalledTimes(4);
  });

  it('rejects a repeated question fingerprint within the same Quick Battle match', async () => {
    const { match } = await createRegisteredMatch();
    const repeatedPrompt = 'Which planet is known as the Red Planet?';
    const firstWorker = new QuickBattleQuestionGenerationWorker(prisma, {
      generate: jest.fn(async (input) => generatedQuestion(input, repeatedPrompt)),
    });
    await expect(firstWorker.runOnce()).resolves.toBe(true);

    const firstRound = await prisma.quickBattleRound.findFirstOrThrow({
      where: { matchId: match.id, questionId: { not: null } },
      orderBy: { roundNumber: 'asc' },
    });
    const secondWorker = new QuickBattleQuestionGenerationWorker(prisma, {
      generate: jest.fn(async (input) => generatedQuestion(input, repeatedPrompt)),
    });
    await expect(secondWorker.runOnce()).resolves.toBe(true);

    const [retryJob, questionCount] = await Promise.all([
      prisma.quickBattleQuestionJob.findFirstOrThrow({
        where: {
          matchId: match.id,
          status: 'PENDING',
          lastErrorCode: 'GENERATOR_DUPLICATE_QUESTION',
          round: { roundNumber: { gt: firstRound.roundNumber, lte: 3 } },
        },
      }),
      prisma.question.count({
        where: { quickBattleGeneratedBy: { is: { matchId: match.id } } },
      }),
    ]);
    expect(retryJob).toMatchObject({
      attempts: 1,
      lastErrorCode: 'GENERATOR_DUPLICATE_QUESTION',
    });
    expect(questionCount).toBe(1);
    expect(
      await prisma.quickBattleRound.count({
        where: {
          matchId: match.id,
          roundNumber: { gt: firstRound.roundNumber, lte: 3 },
          questionId: { not: null },
        },
      }),
    ).toBe(0);
  });

  it('voids a match when the final processing lease expires without a worker result', async () => {
    const { match } = await createRegisteredMatch();
    const jobs = await firstThreeJobs(match.id);
    const target = jobs[0];
    await prisma.quickBattleQuestionJob.update({
      where: { id: target.id },
      data: {
        status: 'PROCESSING',
        attempts: 3,
        maxAttempts: 3,
        leaseId: randomUUID(),
        leaseAt: new Date(Date.now() - 120_000),
      },
    });
    await prisma.quickBattleQuestionJob.updateMany({
      where: { id: { in: jobs.slice(1).map((job) => job.id) } },
      data: { availableAt: new Date(Date.now() + 60_000) },
    });
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const worker = new QuickBattleQuestionGenerationWorker(prisma, generator);

    await expect(worker.runOnce()).resolves.toBe(false);

    const [job, updatedMatch] = await Promise.all([
      prisma.quickBattleQuestionJob.findUniqueOrThrow({ where: { id: target.id } }),
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, voidReason: true },
      }),
    ]);
    expect(job).toMatchObject({
      status: 'FAILED',
      attempts: 3,
      leaseId: null,
      leaseAt: null,
      lastErrorCode: 'GENERATOR_LEASE_EXPIRED',
    });
    expect(updatedMatch).toEqual({
      status: QuickBattleStatus.VOIDED,
      voidReason: 'QUESTION_GENERATION_EXHAUSTED',
    });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it('excludes the same registered user’s recently served Quick Battle questions from the next match', async () => {
    const { user, principal, match: firstMatch } = await createRegisteredMatch();
    const firstGenerator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input, 'Previously served prompt')),
    };
    const firstWorker = new QuickBattleQuestionGenerationWorker(prisma, firstGenerator);
    await expect(firstWorker.runOnce()).resolves.toBe(true);

    const firstJob = await prisma.quickBattleQuestionJob.findFirstOrThrow({
      where: { matchId: firstMatch.id, status: 'COMPLETED' },
      include: { generatedQuestion: true },
    });
    const firstRound = await prisma.quickBattleRound.findUniqueOrThrow({
      where: { id: firstJob.roundId },
    });
    await prisma.quickBattleRound.update({
      where: { id: firstRound.id },
      data: { startedAt: new Date() },
    });
    await prisma.quickBattleMatch.update({
      where: { id: firstMatch.id },
      data: {
        status: QuickBattleStatus.VOIDED,
        voidedAt: new Date(),
        voidReason: 'TEST_COMPLETED_HISTORY',
      },
    });

    const secondMatch = await service.createOrRecover(principal, 'en');
    matchIds.push(secondMatch.id);
    let capturedInput: Parameters<QuestionGenerator['generate']>[0] | undefined;
    const secondGenerator: QuestionGenerator = {
      generate: jest.fn(async (input) => {
        capturedInput = input;
        return generatedQuestion(input, 'A new prompt for the next match');
      }),
    };
    const secondWorker = new QuickBattleQuestionGenerationWorker(prisma, secondGenerator);
    await expect(secondWorker.runOnce()).resolves.toBe(true);

    expect(capturedInput?.excludedQuestionIds).toContain(firstJob.generatedQuestionId);
    expect(capturedInput?.excludedQuestionFingerprints).toContain(
      firstJob.generatedQuestion?.contentFingerprint,
    );
    expect(capturedInput?.excludedQuestionPrompts).toContain('Previously served prompt');
    expect(user.id).toBe(principal.principalId);
  });
  it('finalizes the approved ten-round score without writing standard XP or Ranking', async () => {
    const { user, match, principal } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    const roundFinalizer = new QuickBattleRoundFinalizationWorker(prisma);
    const judge: FreeTextAnswerJudge = {
      judge: jest.fn(async (input) => ({
        decision: input.participantResponse === 'Mercury' ? JudgeDecision.CORRECT : JudgeDecision.INCORRECT,
        confidence: 1,
        reasonCode: input.participantResponse === 'Mercury' ? 'MEANING_MATCH' : 'NO_MATCH',
        rationale: 'Deterministic integration-test judgment.',
        provider: 'test',
        model: 'quick-battle-result-test',
        policyVersion: 'test-v1',
      })),
    };
    const judgeWorker = new QuickBattleAnswerJudgeWorker(prisma, judge);

    for (let roundNumber = 1; roundNumber <= 10; roundNumber += 1) {
      await expect(publisher.runOnce(match.id)).resolves.toBe(true);
      if (roundNumber <= 7) {
        const response = roundNumber <= 4 ? 'Mercury' : 'Venus';
        const receipt = await service.submitAnswer(
          match.id, roundNumber, principal, response, `quick-battle-score-${roundNumber}-001`,
        );
        await expect(judgeWorker.runOnce(match.id)).resolves.toBe(true);
        if (roundNumber <= 4) {
          await prisma.quickBattleAnswer.update({
            where: { id: receipt.answerId },
            data: { elapsedMs: 15000 },
          });
        }
      } else {
        await prisma.quickBattleRound.updateMany({
          where: { matchId: match.id, roundNumber },
          data: { deadlineAt: new Date(Date.now() - 1000) },
        });
      }
      await expect(roundFinalizer.runOnce(match.id)).resolves.toBe(true);
    }

    await expect(service.getResult(match.id, principal)).rejects.toThrow('Quick Battle result is not available yet');
    await expect(service.getResult(match.id, {
      principalType: PrincipalType.GUEST,
      principalId: randomUUID(),
      sessionId: randomUUID(),
    })).rejects.toThrow('Quick Battle not found');

    const standardProgressionBefore = {
      userProgress: await prisma.userProgress.findUnique({ where: { userId: user.id } }),
      xpTransactions: await prisma.xPTransaction.findMany({
        where: { userId: user.id },
        orderBy: { idempotencyKey: 'asc' },
      }),
      globalRanking: await prisma.globalUserRanking.findUnique({ where: { userId: user.id } }),
      seasonalRankings: await prisma.userRanking.findMany({
        where: { userId: user.id },
        orderBy: { seasonId: 'asc' },
      }),
      rankingTransactions: await prisma.rankingTransaction.findMany({
        where: { userId: user.id },
        orderBy: { idempotencyKey: 'asc' },
      }),
    };

    const resultWorker = new QuickBattleResultFinalizationWorker(prisma);
    const concurrentFinalizations = await Promise.all([
      resultWorker.runOnce(match.id),
      resultWorker.runOnce(match.id),
    ]);
    expect(concurrentFinalizations).toContain(true);
    await expect(resultWorker.runOnce(match.id)).resolves.toBe(false);
    const result = await prisma.quickBattleResult.findUniqueOrThrow({ where: { matchId: match.id } });
    const publicResult = await service.getResult(match.id, principal);
    expect(publicResult).toMatchObject({
      matchId: match.id,
      totalPoints: 500,
      correctAnswers: 4,
      incorrectAnswers: 3,
      noResponseCount: 3,
      rounds: expect.arrayContaining([
        expect.objectContaining({ roundNumber: 1, outcome: 'CORRECT', points: 125 }),
        expect.objectContaining({ roundNumber: 8, outcome: 'NO_RESPONSE', points: 0 }),
      ]),
    });
    expect(result).toMatchObject({
      scoringPolicyVersion: 'quick-battle-score-v1',
      totalPoints: 500,
      correctAnswers: 4,
      incorrectAnswers: 3,
      noResponseCount: 3,
    });
    const scoredAnswers = await prisma.quickBattleAnswer.findMany({
      where: { matchId: match.id },
      select: { id: true, points: true },
    });
    expect(scoredAnswers).toHaveLength(10);
    expect(scoredAnswers.filter((answer) => answer.points === 125)).toHaveLength(4);
    expect(scoredAnswers.filter((answer) => answer.points === 0)).toHaveLength(6);
    expect(await prisma.quickBattleResult.count({ where: { matchId: match.id } })).toBe(1);
    await expect(prisma.quickBattleResult.update({
      where: { matchId: match.id },
      data: { totalPoints: 501 },
    })).rejects.toThrow('Quick Battle finalized results are immutable');
    await expect(prisma.quickBattleResult.delete({
      where: { matchId: match.id },
    })).rejects.toThrow('Quick Battle finalized results are immutable');
    await expect(prisma.quickBattleAnswer.update({
      where: { id: scoredAnswers[0].id },
      data: { points: 1 },
    })).rejects.toThrow('Quick Battle finalized answer records are immutable');
    await expect(prisma.quickBattleAnswer.update({
      where: { id: scoredAnswers[0].id },
      data: { elapsedMs: 14999 },
    })).rejects.toThrow('Quick Battle finalized answer records are immutable');
    await expect(prisma.quickBattleAnswer.delete({
      where: { id: scoredAnswers[0].id },
    })).rejects.toThrow('Quick Battle finalized answer records are immutable');
    await expect(prisma.quickBattleMatch.update({
      where: { id: match.id },
      data: { status: QuickBattleStatus.VOIDED },
    })).rejects.toThrow('Quick Battle match with a finalized result is immutable');

    const standardProgressionAfter = {
      userProgress: await prisma.userProgress.findUnique({ where: { userId: user.id } }),
      xpTransactions: await prisma.xPTransaction.findMany({
        where: { userId: user.id },
        orderBy: { idempotencyKey: 'asc' },
      }),
      globalRanking: await prisma.globalUserRanking.findUnique({ where: { userId: user.id } }),
      seasonalRankings: await prisma.userRanking.findMany({
        where: { userId: user.id },
        orderBy: { seasonId: 'asc' },
      }),
      rankingTransactions: await prisma.rankingTransaction.findMany({
        where: { userId: user.id },
        orderBy: { idempotencyKey: 'asc' },
      }),
    };
    expect(standardProgressionAfter).toEqual(standardProgressionBefore);
  });

  it('technically voids a completed match with corrupted no-response timing', async () => {
    const { match } = await createRegisteredMatch();
    const generator: QuestionGenerator = {
      generate: jest.fn(async (input) => generatedQuestion(input)),
    };
    const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
    for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();

    const publisher = new QuickBattleRoundPublicationWorker(prisma);
    const roundFinalizer = new QuickBattleRoundFinalizationWorker(prisma);
    for (let roundNumber = 1; roundNumber <= 10; roundNumber += 1) {
      await expect(publisher.runOnce(match.id)).resolves.toBe(true);
      await prisma.quickBattleRound.updateMany({
        where: { matchId: match.id, roundNumber },
        data: { deadlineAt: new Date(Date.now() - 1_000) },
      });
      await expect(roundFinalizer.runOnce(match.id)).resolves.toBe(true);
    }

    await prisma.quickBattleAnswer.updateMany({
      where: { matchId: match.id, status: 'NO_RESPONSE' },
      data: { elapsedMs: 29_999 },
    });
    const resultWorker = new QuickBattleResultFinalizationWorker(prisma);
    await expect(resultWorker.runOnce(match.id)).resolves.toBe(false);

    const [voidedMatch, resultCount] = await Promise.all([
      prisma.quickBattleMatch.findUniqueOrThrow({
        where: { id: match.id },
        select: { status: true, voidReason: true, voidedAt: true },
      }),
      prisma.quickBattleResult.count({ where: { matchId: match.id } }),
    ]);
    expect(voidedMatch).toMatchObject({
      status: QuickBattleStatus.VOIDED,
      voidReason: 'QB_RESULT_INVALID_NO_RESPONSE',
    });
    expect(voidedMatch.voidedAt).toBeInstanceOf(Date);
    expect(resultCount).toBe(0);
  });


  it('enforces the Quick Battle create limit through the service and returns HTTP 429', async () => {
    const originalMaximum = process.env.NEXIRA_MATCH_CREATE_MAX_ATTEMPTS_PER_MINUTE;
    process.env.NEXIRA_MATCH_CREATE_MAX_ATTEMPTS_PER_MINUTE = '1';
    try {
      const user = await prisma.user.create({
        data: { username: `quick-battle-rate-create-${randomUUID()}`, displayName: 'Quick Battle Rate Limit User' },
        select: { id: true },
      });
      userIds.push(user.id);
      const principal: AuthenticatedPrincipal = {
        principalType: PrincipalType.USER, principalId: user.id, sessionId: randomUUID(),
      };

      const first = await rateLimitedService.createOrRecover(principal, 'en');
      matchIds.push(first.id);
      await prisma.quickBattleMatch.update({
        where: { id: first.id }, data: { status: QuickBattleStatus.CANCELLED },
      });

      await expect(rateLimitedService.createOrRecover(principal, 'en'))
        .rejects.toMatchObject({ status: 429 });
      await expect(prisma.matchRateLimit.findUniqueOrThrow({
        where: { bucketKey: rateLimitBucketKey('quick-battle:match-create', principal) },
      })).resolves.toMatchObject({ attemptCount: 2 });
    } finally {
      if (originalMaximum === undefined) delete process.env.NEXIRA_MATCH_CREATE_MAX_ATTEMPTS_PER_MINUTE;
      else process.env.NEXIRA_MATCH_CREATE_MAX_ATTEMPTS_PER_MINUTE = originalMaximum;
    }
  });

  it('enforces the Quick Battle answer limit while allowing an idempotent replay without another attempt', async () => {
    const originalMaximum = process.env.NEXIRA_MATCH_ANSWER_MAX_ATTEMPTS_PER_MINUTE;
    process.env.NEXIRA_MATCH_ANSWER_MAX_ATTEMPTS_PER_MINUTE = '1';
    try {
      const { match, principal } = await createRegisteredMatch();
      const generator: QuestionGenerator = {
        generate: jest.fn(async (input) => generatedQuestion(input)),
      };
      const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
      for (let index = 0; index < 10; index += 1) await generationWorker.runOnce();
      await new QuickBattleRoundPublicationWorker(prisma).runOnce(match.id);

      const first = await rateLimitedService.submitAnswer(
        match.id, 1, principal, 'Mercury', 'quick-battle-rate-answer-001',
      );
      await expect(rateLimitedService.submitAnswer(
        match.id, 1, principal, 'Mercury', 'quick-battle-rate-answer-001',
      )).resolves.toMatchObject({ answerId: first.answerId, replayed: true });

      await expect(rateLimitedService.submitAnswer(
        match.id, 1, principal, 'Different answer', 'quick-battle-rate-answer-002',
      )).rejects.toMatchObject({ status: 429 });

      await expect(prisma.matchRateLimit.findUniqueOrThrow({
        where: { bucketKey: rateLimitBucketKey('quick-battle:match-answer', principal) },
      })).resolves.toMatchObject({ attemptCount: 2 });
      await expect(prisma.quickBattleAnswer.count({ where: { matchId: match.id } })).resolves.toBe(1);
    } finally {
      if (originalMaximum === undefined) delete process.env.NEXIRA_MATCH_ANSWER_MAX_ATTEMPTS_PER_MINUTE;
      else process.env.NEXIRA_MATCH_ANSWER_MAX_ATTEMPTS_PER_MINUTE = originalMaximum;
    }
  });

  const capacityTest = process.env.NEXIRA_QB_CAPACITY_TEST === '1' ? it : it.skip;

  capacityTest('profiles 25, 50, and 100 concurrent Quick Battle matches through all workers', async () => {
    const levels = [25, 50, 100];
    const reports: Array<Record<string, unknown>> = [];
    const capacityErrors: Array<{ stage: string; index: number; message: string }> = [];
    const capacityRetries: Array<{ stage: string; index: number; attempts: number; elapsedMs: number }> = [];
    const capacityService = new QuickBattleService(prisma, new MatchRateLimitService());

    const percentile = (values: number[], fraction: number): number => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((left, right) => left - right);
      const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
      return Number(sorted[index].toFixed(2));
    };

    const summarize = (values: number[]) => ({
      samples: values.length,
      p50Ms: percentile(values, 0.50),
      p95Ms: percentile(values, 0.95),
      p99Ms: percentile(values, 0.99),
      maxMs: values.length ? Number(Math.max(...values).toFixed(2)) : 0,
    });

    const runWorkerUntilClaimed = async (
      stage: string,
      index: number,
      action: () => Promise<boolean>,
      hasPendingWork: () => Promise<boolean>,
      isComplete: () => Promise<boolean>,
    ): Promise<void> => {
      const startedAt = performance.now();
      let attempts = 0;
      let retries = 0;
      const maxAttempts = 512;
      const maxElapsedMs = 15_000;

      while (attempts < maxAttempts && performance.now() - startedAt < maxElapsedMs) {
        attempts += 1;
        if (await action()) {
          if (retries > 0) capacityRetries.push({
            stage, index, attempts: retries, elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
          });
          return;
        }

        if (await isComplete()) {
          if (retries > 0) capacityRetries.push({
            stage, index, attempts: retries, elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
          });
          return;
        }

        if (!(await hasPendingWork())) {
          throw new Error(`${stage} returned false while expected work was neither pending nor complete`);
        }

        retries += 1;
        const backoffMs = Math.min(32, 4 * (2 ** Math.min(retries - 1, 3)));
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }

      if (retries > 0) capacityRetries.push({
        stage, index, attempts: retries, elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
      });
      throw new Error(
        `${stage} did not claim work within its bounded retry budget (attempts=${attempts}, retries=${retries}, elapsedMs=${Number((performance.now() - startedAt).toFixed(2))})`,
      );
    };

    const collectWorkerLogErrors = (
      stage: string,
      calls: ReadonlyArray<ReadonlyArray<unknown>>,
    ) => {
      for (const [index, args] of calls.entries()) {
        const failure = { stage, index, message: args.map((value) => String(value)).join(' ') };
        capacityErrors.push(failure);
        console.error('NEXIRA_QB_CAPACITY_ERROR ' + JSON.stringify(failure));
      }
    };

    const runPool = async (
      stage: string,
      count: number,
      concurrency: number,
      action: (index: number) => Promise<unknown>,
    ): Promise<number[]> => {
      let nextIndex = 0;
      const durations = new Array<number>(count);
      await Promise.all(Array.from({ length: Math.min(count, concurrency) }, async () => {
        while (true) {
          const index = nextIndex++;
          if (index >= count) return;
          const startedAt = performance.now();
          try {
            await action(index);
          } catch (error) {
            const failure = {
              stage,
              index,
              message: error instanceof Error ? error.message : String(error),
            };
            capacityErrors.push(failure);
            console.error('NEXIRA_QB_CAPACITY_ERROR ' + JSON.stringify(failure));
          }
          durations[index] = performance.now() - startedAt;
        }
      }));
      return durations;
    };

    for (const matchCount of levels) {
      const levelErrorStart = capacityErrors.length;
      const levelRetryStart = capacityRetries.length;
      const levelStartedAt = performance.now();
      const cpuStartedAt = process.cpuUsage();
      const workerConcurrency = matchCount;
      const latencies: Record<string, number[]> = {
        matchCreation: [],
        questionGeneration: [],
        roundPublication: [],
        answerSubmission: [],
        answerJudging: [],
        roundFinalization: [],
        resultFinalization: [],
      };
      const dbSamples: Array<{
        connections: number;
        activeConnections: number;
        lockWaiters: number;
        totalLocks: number;
      }> = [];

      let dbSampleInFlight = false;
      const sampleDatabase = async () => {
        if (dbSampleInFlight) return;
        dbSampleInFlight = true;
        try {
          const rows = await prisma.$queryRawUnsafe<Array<{
            connections: number;
            activeConnections: number;
            lockWaiters: number;
            totalLocks: number;
          }>>(
            'SELECT ' +
            '(SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS "connections", ' +
            '(SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = \'active\') AS "activeConnections", ' +
            '(SELECT count(*)::int FROM pg_locks WHERE NOT granted) AS "lockWaiters", ' +
            '(SELECT count(*)::int FROM pg_locks) AS "totalLocks"',
          );
          if (rows[0]) dbSamples.push(rows[0]);
        } finally {
          dbSampleInFlight = false;
        }
      };
      capacityDbSampler = setInterval(() => {
        void sampleDatabase().catch((error) => {
          const failure = {
            stage: 'postgres-sampling', index: dbSamples.length,
            message: error instanceof Error ? error.message : String(error),
          };
          capacityErrors.push(failure);
          console.error('NEXIRA_QB_CAPACITY_ERROR ' + JSON.stringify(failure));
        });
      }, 100);
      capacityDbSampler.unref();

      const matches = await Promise.all(Array.from({ length: matchCount }, async () => {
        const startedAt = performance.now();
        const created = await createRegisteredMatch(capacityService);
        latencies.matchCreation.push(performance.now() - startedAt);
        return created;
      }));
      const levelMatchIds = matches.map((item) => item.match.id);
      await sampleDatabase();

      const generator: QuestionGenerator = {
        generate: jest.fn(async (input) => generatedQuestion(input)),
      };
      const judge: FreeTextAnswerJudge = {
        judge: jest.fn(async () => ({
          decision: JudgeDecision.CORRECT,
          confidence: 1,
          reasonCode: 'CAPACITY_TEST_CORRECT',
          rationale: 'Deterministic capacity-test judge result.',
          provider: 'test',
          model: 'capacity-test',
          policyVersion: 'capacity-test-v1',
        })),
      };
      const generationWorker = new QuickBattleQuestionGenerationWorker(prisma, generator);
      const publisher = new QuickBattleRoundPublicationWorker(prisma);
      const judgeWorker = new QuickBattleAnswerJudgeWorker(prisma, judge);
      const roundFinalizer = new QuickBattleRoundFinalizationWorker(prisma);
      const resultFinalizer = new QuickBattleResultFinalizationWorker(prisma);
      const generationLogger = Reflect.get(generationWorker, 'logger') as {
        warn: (...args: unknown[]) => void;
      };
      const judgeLogger = Reflect.get(judgeWorker, 'logger') as {
        warn: (...args: unknown[]) => void;
      };
      const resultLogger = Reflect.get(resultFinalizer, 'logger') as {
        error: (...args: unknown[]) => void;
      };
      const generationWarnSpy = jest.spyOn(generationLogger, 'warn');
      const judgeWarnSpy = jest.spyOn(judgeLogger, 'warn');
      const resultErrorSpy = jest.spyOn(resultLogger, 'error');

      latencies.questionGeneration.push(...await runPool(
        'question-generation',
        matchCount * 10,
        workerConcurrency,
        async (index) => runWorkerUntilClaimed(
          'question-generation',
          index,
          () => generationWorker.runOnce(),
          async () => (await prisma.quickBattleQuestionJob.count({
            where: { matchId: { in: levelMatchIds }, status: { in: ['PENDING', 'PROCESSING'] } },
          })) > 0,
          async () => (await prisma.quickBattleQuestionJob.count({
            where: { matchId: { in: levelMatchIds }, status: 'COMPLETED' },
          })) === matchCount * 10,
        ),
      ));
      collectWorkerLogErrors('question-generation-worker', generationWarnSpy.mock.calls);
      expect(await prisma.quickBattleQuestionJob.count({
        where: { matchId: { in: levelMatchIds }, status: 'COMPLETED' },
      })).toBe(matchCount * 10);
      await sampleDatabase();

      for (let roundNumber = 1; roundNumber <= 10; roundNumber += 1) {
        latencies.roundPublication.push(...await runPool(
          'round-publication',
          matchCount,
          workerConcurrency,
          async (index) => runWorkerUntilClaimed(
            'round-publication',
            index,
            () => publisher.runOnce(),
            async () => (await prisma.quickBattleRound.count({
              where: { matchId: { in: levelMatchIds }, roundNumber, startedAt: null, completedAt: null, voidedAt: null },
            })) > 0,
            async () => (await prisma.quickBattleRound.count({
              where: { matchId: { in: levelMatchIds }, roundNumber, startedAt: { not: null } },
            })) === matchCount,
          ),
        ));
        await sampleDatabase();

        latencies.answerSubmission.push(...await runPool(
          'answer-submission',
          matchCount,
          workerConcurrency,
          async (index) => {
            const item = matches[index];
            return capacityService.submitAnswer(
              item.match.id,
              roundNumber,
              item.principal,
              'Mercury',
              'quick-battle-capacity:' + item.match.id + ':round:' + roundNumber,
            );
          },
        ));

        latencies.answerJudging.push(...await runPool(
          'answer-judging',
          matchCount,
          workerConcurrency,
          async (index) => runWorkerUntilClaimed(
            'answer-judging',
            index,
            () => judgeWorker.runOnce(),
            async () => (await prisma.quickBattleAnswer.count({
              where: {
                matchId: { in: levelMatchIds }, round: { roundNumber }, status: 'ANSWERED',
                judgeStatus: { in: ['PENDING', 'PROCESSING'] },
              },
            })) > 0,
            async () => (await prisma.quickBattleAnswer.count({
              where: {
                matchId: { in: levelMatchIds }, round: { roundNumber }, status: 'ANSWERED',
                judgeStatus: 'COMPLETED',
              },
            })) === matchCount,
          ),
        ));
        collectWorkerLogErrors('answer-judge-worker', judgeWarnSpy.mock.calls);
        judgeWarnSpy.mockClear();
        await sampleDatabase();

        latencies.roundFinalization.push(...await runPool(
          'round-finalization',
          matchCount,
          workerConcurrency,
          async (index) => runWorkerUntilClaimed(
            'round-finalization',
            index,
            () => roundFinalizer.runOnce(),
            async () => (await prisma.quickBattleRound.count({
              where: { matchId: { in: levelMatchIds }, roundNumber, completedAt: null, voidedAt: null },
            })) > 0,
            async () => (await prisma.quickBattleRound.count({
              where: { matchId: { in: levelMatchIds }, roundNumber, completedAt: { not: null } },
            })) === matchCount,
          ),
        ));
        await sampleDatabase();
      }

      latencies.resultFinalization.push(...await runPool(
        'result-finalization',
        matchCount,
        workerConcurrency,
        async (index) => runWorkerUntilClaimed(
          'result-finalization',
          index,
          () => resultFinalizer.runOnce(matches[index].match.id),
          async () => (await prisma.quickBattleMatch.count({
            where: { id: matches[index].match.id, status: QuickBattleStatus.COMPLETED, result: { is: null } },
          })) > 0,
          async () => (await prisma.quickBattleResult.count({
            where: { matchId: matches[index].match.id },
          })) === 1,
        ),
      ));
      collectWorkerLogErrors('result-finalization-worker', resultErrorSpy.mock.calls);
      const finalizedResults = await prisma.quickBattleResult.count({
        where: { matchId: { in: levelMatchIds } },
      });
      if (finalizedResults !== matchCount) {
        try {
          const matchStatusCounts = await prisma.quickBattleMatch.groupBy({
            by: ['status'],
            where: { id: { in: levelMatchIds } },
            _count: { _all: true },
          });

          console.error('NEXIRA_QB_CAPACITY_FAILURE ' + JSON.stringify({
            stage: 'result-finalization',
            targetMatches: matchCount,
            finalizedResults,
            matchStatusCounts,
          }));
        } catch (diagnosticError) {
          console.error('NEXIRA_QB_CAPACITY_DIAGNOSTIC_ERROR ' + JSON.stringify({
            stage: 'result-finalization',
            message: diagnosticError instanceof Error
              ? diagnosticError.message
              : String(diagnosticError),
          }));
        }
      }
      expect(finalizedResults).toBe(matchCount);
      await sampleDatabase();
      if (capacityDbSampler) {
        clearInterval(capacityDbSampler);
        capacityDbSampler = undefined;
      }
      await sampleDatabase();

      const finalMatches = await prisma.quickBattleMatch.findMany({
        where: { id: { in: levelMatchIds } },
        select: {
          id: true,
          status: true,
          currentRound: true,
          rounds: {
            select: {
              completedAt: true,
              answer: { select: { judgeStatus: true, decision: true, points: true } },
            },
          },
          generationJobs: { select: { status: true } },
          result: { select: { matchId: true } },
        },
      });
      expect(finalMatches).toHaveLength(matchCount);
      const unhealthyMatches = finalMatches.filter((match) => !(
        match.status === QuickBattleStatus.COMPLETED &&
        match.currentRound === 10 &&
        match.rounds.length === 10 &&
        match.rounds.every((round) =>
          round.completedAt instanceof Date &&
          round.answer?.judgeStatus === 'COMPLETED' &&
          round.answer.decision === JudgeDecision.CORRECT &&
          typeof round.answer.points === 'number',
        ) &&
        match.generationJobs.length === 10 &&
        match.generationJobs.every((job) => job.status === 'COMPLETED') &&
        match.result?.matchId === match.id
      ));

      if (unhealthyMatches.length > 0) {
        try {
          console.error('NEXIRA_QB_CAPACITY_FAILURE ' + JSON.stringify({
            stage: 'final-match-integrity',
            targetMatches: matchCount,
            unhealthyMatchCount: unhealthyMatches.length,
            matches: unhealthyMatches.map((match) => ({
              id: match.id,
              status: match.status,
              currentRound: match.currentRound,
              rounds: match.rounds.length,
              completedRounds: match.rounds.filter(
                (round) => round.completedAt instanceof Date,
              ).length,
              judgedAnswers: match.rounds.filter(
                (round) => round.answer?.judgeStatus === 'COMPLETED',
              ).length,
              generationJobs: match.generationJobs.length,
              incompleteGenerationJobs: match.generationJobs.filter(
                (job) => job.status !== 'COMPLETED',
              ).length,
              hasResult: match.result?.matchId === match.id,
            })),
          }));
        } catch (diagnosticError) {
          console.error('NEXIRA_QB_CAPACITY_DIAGNOSTIC_ERROR ' + JSON.stringify({
            stage: 'final-match-integrity',
            message: diagnosticError instanceof Error
              ? diagnosticError.message
              : String(diagnosticError),
          }));
        }
      }

      expect(unhealthyMatches).toHaveLength(0);

      const generationJobs = await prisma.quickBattleQuestionJob.findMany({
        where: { matchId: { in: levelMatchIds } },
        select: { createdAt: true, completedAt: true },
      });
      const queueLagMs = generationJobs
        .filter((job): job is { createdAt: Date; completedAt: Date } => job.completedAt instanceof Date)
        .map((job) => job.completedAt.getTime() - job.createdAt.getTime());
      expect(queueLagMs).toHaveLength(matchCount * 10);

      const elapsedMs = performance.now() - levelStartedAt;
      const cpuUsed = process.cpuUsage(cpuStartedAt);
      const cpuPercentOfOneCore = ((cpuUsed.user + cpuUsed.system) / 1000 / elapsedMs) * 100;
      const dbPeak = dbSamples.reduce((peak, sample) => ({
        connections: Math.max(peak.connections, sample.connections),
        activeConnections: Math.max(peak.activeConnections, sample.activeConnections),
        lockWaiters: Math.max(peak.lockWaiters, sample.lockWaiters),
        totalLocks: Math.max(peak.totalLocks, sample.totalLocks),
      }), { connections: 0, activeConnections: 0, lockWaiters: 0, totalLocks: 0 });

      const report = {
        targetConcurrentMatches: matchCount,
        completedMatches: finalMatches.length,
        completedRounds: finalMatches.reduce((total, match) => total + match.rounds.length, 0),
        generatedQuestions: generationJobs.length,
        judgedAnswers: finalMatches.reduce((total, match) =>
          total + match.rounds.filter((round) => round.answer?.judgeStatus === 'COMPLETED').length, 0),
        finalizedResults: finalizedResults,
        errorCount: capacityErrors.length - levelErrorStart,
        errors: capacityErrors.slice(levelErrorStart, levelErrorStart + 100),
        retryCount: capacityRetries.slice(levelRetryStart)
          .reduce((total, retry) => total + retry.attempts, 0),
        retries: capacityRetries.slice(levelRetryStart, levelRetryStart + 100),
        totalElapsedMs: Number(elapsedMs.toFixed(2)),
        matchesPerSecond: Number((matchCount / (elapsedMs / 1000)).toFixed(2)),
        roundsPerSecond: Number((matchCount * 10 / (elapsedMs / 1000)).toFixed(2)),
        operationLatencyMs: Object.fromEntries(
          Object.entries(latencies).map(([stage, samples]) => [stage, summarize(samples)]),
        ),
        questionGenerationQueueLagMs: summarize(queueLagMs),
        process: {
          cpuPercentOfOneCore: Number(cpuPercentOfOneCore.toFixed(2)),
          rssMiB: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(2)),
          systemFreeMemoryMiB: Number((freemem() / 1024 / 1024).toFixed(2)),
          systemTotalMemoryMiB: Number((totalmem() / 1024 / 1024).toFixed(2)),
          loadAverage: loadavg(),
        },
        postgresCheckpointMaxima: dbPeak,
        postgresSampleCount: dbSamples.length,
        postgresSamplingScope: '100ms interval sampling during the full match lifecycle; overlapping samples are skipped while a query is in flight.',
        measurementScope: 'PostgreSQL-backed service and worker pipeline with deterministic AI provider mocks; not a production or live-provider capacity claim.',
        acceptanceNote: 'Functional integrity is asserted. Performance SLO thresholds must be approved against this baseline before declaring a capacity guarantee.',
      };
      reports.push(report);
      console.log('NEXIRA_QB_CAPACITY_REPORT ' + JSON.stringify(report));
      expect(capacityErrors).toHaveLength(0);
    }

    expect(reports).toHaveLength(3);
  }, 900000);

});
