import { randomUUID } from 'node:crypto';
import { PrincipalType } from '@prisma/client';
import { ENABLED_LOCALES } from '../../common/localization/locale-registry';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { MatchService } from '../match/match.service';
import { MatchmakingService } from './matchmaking.service';
import { MatchmakingQueueWorker } from './matchmaking-queue.worker';
import { QuickBattleService } from '../quick-battle/quick-battle.service';

describe('Public 1v1 matchmaking PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const matches = new MatchService(prisma);
  const gateway = { notifyMatchFound: jest.fn().mockResolvedValue(undefined) };
  const matchmaking = new MatchmakingService(prisma, matches, gateway as never);
  const quickBattles = new QuickBattleService(prisma);
  const quickBattleMatchIds: string[] = [];
  const queueIds: string[] = [];
  const matchIds: string[] = [];
  const guestIds: string[] = [];
  const userIds: string[] = [];
  const sessionIds: string[] = [];

  beforeAll(async () => { await prisma.$connect(); });
  afterEach(async () => {
    if (quickBattleMatchIds.length) {
      await prisma.quickBattleMatch.deleteMany({ where: { id: { in: quickBattleMatchIds } } });
      quickBattleMatchIds.length = 0;
    }
    await prisma.matchmakingQueueCursor.updateMany({
      where: { id: 'public-1v1' },
      data: { lastCategory: null, lastSubcategoryId: null },
    });
    if (queueIds.length) { await prisma.matchmakingEntry.deleteMany({ where: { id: { in: queueIds } } }); queueIds.length = 0; }
    const principalFilters = [
      ...(guestIds.length ? [{ guestIdentityId: { in: guestIds } }] : []),
      ...(userIds.length ? [{ userId: { in: userIds } }] : []),
    ];
    if (principalFilters.length) {
      await prisma.matchmakingEntry.deleteMany({ where: { OR: principalFilters } });
    }
    const relatedMatches = principalFilters.length
      ? await prisma.match.findMany({
          where: { participants: { some: { OR: principalFilters } } },
          select: { id: true },
        })
      : [];
    const cleanupMatchIds = [...new Set([...matchIds, ...relatedMatches.map((match) => match.id)])];
    if (cleanupMatchIds.length) {
      await prisma.matchmakingEntry.deleteMany({ where: { matchId: { in: cleanupMatchIds } } });
      await prisma.match.deleteMany({ where: { id: { in: cleanupMatchIds } } });
      matchIds.length = 0;
    }
    if (sessionIds.length) { await prisma.userSession.deleteMany({ where: { id: { in: sessionIds } } }); sessionIds.length = 0; }
    if (guestIds.length) { await prisma.guestIdentity.deleteMany({ where: { id: { in: guestIds } } }); guestIds.length = 0; }
    if (userIds.length) { await prisma.user.deleteMany({ where: { id: { in: userIds } } }); userIds.length = 0; }
  });
  afterAll(async () => { await prisma.$disconnect(); });

  async function createGuest(): Promise<AuthenticatedPrincipal> {
    const guest = await prisma.guestIdentity.create({ data: {} });
    guestIds.push(guest.id);
    const session = await prisma.userSession.create({
      data: { guestIdentityId: guest.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    sessionIds.push(session.id);
    return { principalType: PrincipalType.GUEST, principalId: guest.id, sessionId: session.id };
  }
  async function createUser(): Promise<AuthenticatedPrincipal> {
    const user = await prisma.user.create({ data: { username: `queue-${randomUUID()}`, displayName: 'Queue Integration' } });
    userIds.push(user.id);
    const session = await prisma.userSession.create({
      data: { userId: user.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    sessionIds.push(session.id);
    return { principalType: PrincipalType.USER, principalId: user.id, sessionId: session.id };
  }
  const request = (category = 'general', language = 'fa') => ({
    category, language, idempotencyKey: `queue-${randomUUID()}`,
  });

  it('pairs compatible guest and registered users into one persisted 1v1 match', async () => {
    const first = await createGuest();
    const second = await createUser();
    const firstQueue = await matchmaking.enqueue(first, request());
    queueIds.push(firstQueue.queueId);
    expect(firstQueue.status).toBe('WAITING');

    const secondQueue = await matchmaking.enqueue(second, request());
    queueIds.push(secondQueue.queueId);
    expect(secondQueue.status).toBe('MATCHED');
    expect(secondQueue.matchId).toBeTruthy();
    matchIds.push(secondQueue.matchId!);

    const entries = await prisma.matchmakingEntry.findMany({ where: { id: { in: [firstQueue.queueId, secondQueue.queueId] } } });
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.status === 'MATCHED' && entry.matchId === secondQueue.matchId)).toBe(true);
    const stored = await prisma.match.findUniqueOrThrow({ where: { id: secondQueue.matchId! }, include: { participants: true, questionGenerationJobs: true } });
    expect(stored.mode).toBe('ONE_V_ONE');
    expect(stored.participants).toHaveLength(2);
    expect(stored.participants.every((participant) => participant.participantType === 'HUMAN')).toBe(true);
    expect(stored.questionGenerationJobs).toHaveLength(1);
    await expect(matchmaking.enqueue(first, request())).rejects.toThrow('A 1v1 match is already active for this principal');
    await expect(matchmaking.getMine(first)).resolves.toMatchObject({
      status: 'MATCHED', matchId: secondQueue.matchId, match: { id: secondQueue.matchId },
    });
  });


  it('keeps active 1vAI and Quick Battle state unchanged while 1v1 queue starts, recovers, cancels, and pairs', async () => {
    const aiPrincipal = await createGuest();
    const aiMatch = await matches.createAiMatch(aiPrincipal);
    matchIds.push(aiMatch.id);

    const quickBattleOwner = await createUser();
    const quickBattle = await quickBattles.createOrRecover(quickBattleOwner, 'en');
    quickBattleMatchIds.push(quickBattle.id);

    const snapshotOtherModes = async () => {
      const [
        ai,
        aiParticipants,
        aiRounds,
        aiJobs,
        aiAnswers,
        aiScores,
        quickBattleState,
        quickBattleRounds,
        quickBattleJobs,
        quickBattleAnswers,
      ] = await Promise.all([
        prisma.match.findUniqueOrThrow({
          where: { id: aiMatch.id },
          select: { id: true, mode: true, status: true, currentRound: true, completedAt: true },
        }),
        prisma.matchParticipant.findMany({
          where: { matchId: aiMatch.id },
          orderBy: { participantType: 'asc' },
          select: { id: true, participantType: true, status: true, score: true },
        }),
        prisma.round.findMany({
          where: { matchId: aiMatch.id },
          orderBy: { roundNumber: 'asc' },
          select: { id: true, roundNumber: true, questionId: true, startedAt: true, deadlineAt: true, completedAt: true, voidedAt: true },
        }),
        prisma.questionGenerationJob.findMany({
          where: { matchId: aiMatch.id },
          orderBy: { createdAt: 'asc' },
          select: { id: true, status: true, attempts: true, generatedQuestionId: true, completedAt: true },
        }),
        prisma.answer.count({ where: { round: { matchId: aiMatch.id } } }),
        prisma.matchScoreEntry.count({ where: { matchId: aiMatch.id } }),
        prisma.quickBattleMatch.findUniqueOrThrow({
          where: { id: quickBattle.id },
          select: { id: true, status: true, currentRound: true, startedAt: true, completedAt: true, voidedAt: true },
        }),
        prisma.quickBattleRound.findMany({
          where: { matchId: quickBattle.id },
          orderBy: { roundNumber: 'asc' },
          select: { id: true, roundNumber: true, questionId: true, startedAt: true, deadlineAt: true, completedAt: true, voidedAt: true },
        }),
        prisma.quickBattleQuestionJob.findMany({
          where: { matchId: quickBattle.id },
          orderBy: { createdAt: 'asc' },
          select: { id: true, status: true, attempts: true, generatedQuestionId: true, completedAt: true },
        }),
        prisma.quickBattleAnswer.count({ where: { matchId: quickBattle.id } }),
      ]);
      return {
        ai,
        aiParticipants,
        aiRounds,
        aiJobs,
        aiAnswers,
        aiScores,
        quickBattleState,
        quickBattleRounds,
        quickBattleJobs,
        quickBattleAnswers,
      };
    };

    const untouchedBefore = await snapshotOtherModes();
    const firstOpponent = await createGuest();
    const firstQueue = await matchmaking.enqueue(firstOpponent, request());
    queueIds.push(firstQueue.queueId);
    expect(firstQueue.status).toBe('WAITING');
    await expect(matchmaking.getMine(firstOpponent)).resolves.toMatchObject({ status: 'WAITING' });
    expect(await snapshotOtherModes()).toEqual(untouchedBefore);

    await matchmaking.cancel(firstOpponent);
    expect(await snapshotOtherModes()).toEqual(untouchedBefore);

    const recoveredQueue = await matchmaking.enqueue(firstOpponent, request());
    queueIds.push(recoveredQueue.queueId);
    expect(recoveredQueue.status).toBe('WAITING');
    await expect(matchmaking.getMine(firstOpponent)).resolves.toMatchObject({ status: 'WAITING' });
    expect(await snapshotOtherModes()).toEqual(untouchedBefore);

    const secondOpponent = await createGuest();
    const matched = await matchmaking.enqueue(secondOpponent, request());
    queueIds.push(matched.queueId);
    expect(matched.status).toBe('MATCHED');
    expect(matched.matchId).toBeTruthy();
    matchIds.push(matched.matchId!);
    expect(await snapshotOtherModes()).toEqual(untouchedBefore);
  });

  it('pairs every enabled locale within one category and preserves each participant snapshot', async () => {
    const principals = await Promise.all(ENABLED_LOCALES.map(() => createGuest()));
    const results = [];
    for (let index = 0; index < ENABLED_LOCALES.length; index += 2) {
      const first = await matchmaking.enqueue(
        principals[index],
        request('general', ENABLED_LOCALES[index]),
      );
      const second = await matchmaking.enqueue(
        principals[index + 1],
        request('general', ENABLED_LOCALES[index + 1]),
      );
      queueIds.push(first.queueId, second.queueId);
      expect(first.status).toBe('WAITING');
      expect(second.status).toBe('MATCHED');
      expect(second.matchId).toBeTruthy();
      matchIds.push(second.matchId!);
      results.push(second.matchId!);
    }

    expect(new Set(results)).toHaveProperty('size', ENABLED_LOCALES.length / 2);
    const participants = await prisma.matchParticipant.findMany({
      where: { matchId: { in: results }, participantType: 'HUMAN' },
      select: { language: true },
    });
    expect(participants.map((participant) => participant.language).sort()).toEqual(
      [...ENABLED_LOCALES].sort(),
    );
  });

  it('pairs different locales in the same category but never pairs different categories', async () => {
    const persian = await createGuest();
    const english = await createGuest();
    const differentCategory = await createGuest();
    const qa = await matchmaking.enqueue(persian, request('general', 'fa'));
    const qb = await matchmaking.enqueue(english, request('general', 'en'));
    const qc = await matchmaking.enqueue(differentCategory, request('math', 'fa'));
    queueIds.push(qa.queueId, qb.queueId, qc.queueId);
    expect(qa.status).toBe('WAITING');
    expect(qb.status).toBe('MATCHED');
    expect(qb.matchId).toBeTruthy();
    expect(qc.status).toBe('WAITING');
    expect(qc.matchId).toBeNull();

    const participants = await prisma.matchParticipant.findMany({
      where: { matchId: qb.matchId! },
      orderBy: { language: 'asc' },
      select: { participantType: true, language: true },
    });
    expect(participants).toEqual([
      { participantType: 'HUMAN', language: 'en' },
      { participantType: 'HUMAN', language: 'fa' },
    ]);
  });


  it('never pairs players who selected different subcategories in the same parent category', async () => {
    const physics = await createGuest();
    const chemistry = await createGuest();
    const physicsOpponent = await createGuest();
    const first = await matchmaking.enqueue(physics, {
      ...request('science', 'fa'), subcategoryId: 'physics',
    });
    const different = await matchmaking.enqueue(chemistry, {
      ...request('science', 'en'), subcategoryId: 'chemistry',
    });
    const compatible = await matchmaking.enqueue(physicsOpponent, {
      ...request('science', 'en'), subcategoryId: 'physics',
    });
    queueIds.push(first.queueId, different.queueId, compatible.queueId);
    expect(first.status).toBe('WAITING');
    expect(different.status).toBe('WAITING');
    expect(compatible.status).toBe('MATCHED');
    expect(compatible.matchId).toBeTruthy();
    matchIds.push(compatible.matchId!);
    const persistedMatch = await prisma.match.findUniqueOrThrow({ where: { id: compatible.matchId! } });
    expect(persistedMatch.category).toBe('science');
    expect(persistedMatch.subcategoryId).toBe('physics');
    const entries = await prisma.matchmakingEntry.findMany({
      where: { id: { in: [first.queueId, different.queueId, compatible.queueId] } },
    });
    expect(entries.find((entry) => entry.id === different.queueId)?.status).toBe('WAITING');
  });

  it('makes enqueue idempotent and prevents one principal from occupying two waiting slots', async () => {
    const principal = await createGuest();
    const key = request();
    const first = await matchmaking.enqueue(principal, key);
    queueIds.push(first.queueId);
    const retry = await matchmaking.enqueue(principal, key);
    expect(retry.queueId).toBe(first.queueId);
    const secondSession = await prisma.userSession.create({
      data: { guestIdentityId: principal.principalId, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    sessionIds.push(secondSession.id);
    await expect(matchmaking.enqueue({ ...principal, sessionId: secondSession.id }, request())).rejects.toThrow('An active queue entry or idempotency key already exists');
    expect(await prisma.matchmakingEntry.count({ where: { guestIdentityId: principal.principalId, status: 'WAITING' } })).toBe(1);
  });

  it('expires stale waiting entries and never pairs against an expired queue row', async () => {
    const first = await createGuest();
    const second = await createGuest();
    const queued = await matchmaking.enqueue(first, request());
    queueIds.push(queued.queueId);
    await prisma.matchmakingEntry.update({ where: { id: queued.queueId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(matchmaking.getMine(first)).resolves.toMatchObject({ status: 'NOT_QUEUED', lastEntryStatus: 'EXPIRED' });
    const secondQueue = await matchmaking.enqueue(second, request());
    queueIds.push(secondQueue.queueId);
    expect(secondQueue.status).toBe('WAITING');
    expect(secondQueue.matchId).toBeNull();
  });
  it('pairs four concurrent compatible enqueues into two distinct matches without double consumption', async () => {
    const principals = await Promise.all([createGuest(), createGuest(), createGuest(), createGuest()]);
    const results = await Promise.all(principals.map((principal) => matchmaking.enqueue(principal, request('general', 'en'))));
    queueIds.push(...results.map((result) => result.queueId));
    const entries = await prisma.matchmakingEntry.findMany({ where: { id: { in: queueIds } } });
    expect(entries).toHaveLength(4);
    expect(entries.every((entry) => entry.status === 'MATCHED' && entry.matchId !== null)).toBe(true);
    const uniqueMatchIds = [...new Set(entries.map((entry) => entry.matchId!))];
    expect(uniqueMatchIds).toHaveLength(2);
    for (const matchId of uniqueMatchIds) {
      matchIds.push(matchId);
      expect(await prisma.matchParticipant.count({ where: { matchId, participantType: 'HUMAN' } })).toBe(2);
      expect(await prisma.matchmakingEntry.count({ where: { matchId, status: 'MATCHED' } })).toBe(2);
    }
  });
  it('resolves cancellation racing with pairing to one valid terminal outcome', async () => {
    const first = await createGuest();
    const second = await createGuest();
    const queued = await matchmaking.enqueue(first, request());
    queueIds.push(queued.queueId);
    const [cancelResult, enqueueResult] = await Promise.allSettled([
      matchmaking.cancel(first),
      matchmaking.enqueue(second, request()),
    ]);
    expect(cancelResult.status).toBe('fulfilled');
    expect(enqueueResult.status).toBe('fulfilled');
    if (enqueueResult.status === 'fulfilled') queueIds.push(enqueueResult.value.queueId);
    const statuses = await prisma.matchmakingEntry.findMany({ where: { id: { in: queueIds } }, select: { status: true, matchId: true } });
    const paired = statuses.every((entry) => entry.status === 'MATCHED' && entry.matchId !== null);
    const cancelled = statuses.some((entry) => entry.status === 'CANCELLED') && statuses.every((entry) => entry.status === 'CANCELLED' || entry.status === 'WAITING');
    expect(paired || cancelled).toBe(true);
    if (paired) matchIds.push(statuses[0].matchId!);
  });

  it('retries the blocked FIFO head after its principal lock is released without a new enqueue', async () => {
    const candidate = await createGuest();
    const candidateQueue = await matchmaking.enqueue(candidate, request());
    queueIds.push(candidateQueue.queueId);
    expect(candidateQueue.status).toBe('WAITING');

    let releaseBlocker!: () => void;
    let signalBlockerReady!: () => void;
    const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
    const blockerReady = new Promise<void>((resolve) => { signalBlockerReady = resolve; });
    const blockerTransaction = prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        'SELECT pg_advisory_xact_lock(hashtext($1)) IS NULL AS locked',
        `nexira:principal:${candidate.principalType}:${candidate.principalId}`,
      );
      signalBlockerReady();
      await blockerGate;
    });

    let contender: AuthenticatedPrincipal | undefined;
    let enqueuePromise: ReturnType<typeof matchmaking.enqueue> | undefined;
    let observed: { kind: 'settled'; value: Awaited<ReturnType<typeof matchmaking.enqueue>> } | { kind: 'timeout' } | undefined;
    try {
      await blockerReady;
      contender = await createGuest();
      enqueuePromise = matchmaking.enqueue(contender, request());
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        observed = await Promise.race([
          enqueuePromise.then((value) => ({ kind: 'settled' as const, value })),
          new Promise<{ kind: 'timeout' }>((resolve) => {
            timeout = setTimeout(() => resolve({ kind: 'timeout' }), 2500);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    } finally {
      releaseBlocker();
      await blockerTransaction;
    }

    if (!enqueuePromise || !contender) throw new Error('Contender enqueue was not started');
    const contenderQueue = observed?.kind === 'settled' ? observed.value : await enqueuePromise;
    queueIds.push(contenderQueue.queueId);
    expect(observed?.kind).toBe('settled');
    expect(contenderQueue.status).toBe('WAITING');

    const worker = new MatchmakingQueueWorker(prisma, matchmaking);
    await expect(worker.runOnce()).resolves.toBe(true);

    const [candidateState, contenderState] = await Promise.all([
      matchmaking.getMine(candidate),
      matchmaking.getMine(contender),
    ]);
    expect(candidateState.status).toBe('MATCHED');
    expect(contenderState.status).toBe('MATCHED');
    if (candidateState.status !== 'MATCHED' || contenderState.status !== 'MATCHED') {
      throw new Error('Queue worker did not match both FIFO participants');
    }
    const candidateMatchId = candidateState.matchId;
    if (typeof candidateMatchId !== 'string' || candidateMatchId.length === 0) {
      throw new Error('Matched FIFO candidate did not return a match ID');
    }
    expect(contenderState.matchId).toBe(candidateMatchId);
    matchIds.push(candidateMatchId);
  });

  it('rolls back the new entry when shared match creation fails', async () => {
    const first = await createGuest();
    const second = await createGuest();
    const queued = await matchmaking.enqueue(first, request());
    queueIds.push(queued.queueId);
    const failingMatches = { createOneVsOne: jest.fn().mockRejectedValue(new Error('forced match creation failure')) };
    const failingService = new MatchmakingService(prisma, failingMatches as unknown as MatchService, gateway as never);
    await expect(failingService.enqueue(second, request())).rejects.toThrow('forced match creation failure');
    const rows = await prisma.matchmakingEntry.findMany({ where: { guestIdentityId: { in: [first.principalId, second.principalId] } } });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(queued.queueId);
    expect(rows[0].status).toBe('WAITING');
  });
  it('round-robins more than twenty active compatibility buckets across independent Backend workers', async () => {
    const bucketCount = 25;
    const principals = Array.from({ length: bucketCount * 2 }, () => randomUUID());
    const sessions = principals.map(() => randomUUID());
    const now = Date.now();

    await prisma.guestIdentity.createMany({
      data: principals.map((id) => ({ id })),
    });
    guestIds.push(...principals);

    await prisma.userSession.createMany({
      data: principals.map((guestIdentityId, index) => ({
        id: sessions[index],
        guestIdentityId,
        expiresAt: new Date(now + 60 * 60 * 1000),
      })),
    });
    sessionIds.push(...sessions);

    const queuedEntries = Array.from({ length: bucketCount }, (_, bucketIndex) => {
      const category = `fairness-${String(bucketIndex).padStart(2, '0')}`;
      return [0, 1].map((position) => ({
        id: randomUUID(),
        guestIdentityId: principals[bucketIndex * 2 + position],
        category,
        language: 'en',
        idempotencyKey: `fairness-${randomUUID()}`,
        queuedAt: new Date(now + position),
      }));
    }).flat();

    await prisma.matchmakingEntry.createMany({ data: queuedEntries });
    queueIds.push(...queuedEntries.map((entry) => entry.id));

    const firstRetry = jest.fn().mockResolvedValue({ status: 'WAITING' });
    const secondRetry = jest.fn().mockResolvedValue({ status: 'WAITING' });
    const secondPrisma = new PrismaService();
    await secondPrisma.$connect();
    try {
      const firstWorker = new MatchmakingQueueWorker(
        prisma,
        { enqueue: firstRetry } as unknown as MatchmakingService,
      );
      const secondWorker = new MatchmakingQueueWorker(
        secondPrisma,
        { enqueue: secondRetry } as unknown as MatchmakingService,
      );

      await expect(Promise.all([firstWorker.runOnce(), secondWorker.runOnce()])).resolves.toEqual([true, true]);
      const firstBatch = firstRetry.mock.calls.map((call) => call[1].category);
      const secondBatch = secondRetry.mock.calls.map((call) => call[1].category);

      expect(firstBatch).toHaveLength(20);
      expect(new Set(firstBatch).size).toBe(20);
      expect(secondBatch).toHaveLength(20);
      expect(new Set(secondBatch).size).toBe(20);
      expect(new Set([...firstBatch, ...secondBatch]).size).toBe(bucketCount);
    } finally {
      await secondPrisma.$disconnect();
    }
  });

});