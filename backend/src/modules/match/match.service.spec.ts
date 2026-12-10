import { BadRequestException } from '@nestjs/common';
import { MatchMode, MatchStatus, ParticipantType, PrincipalType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { MatchService } from './match.service';

describe('MatchService', () => {
  const createdAt = new Date('2026-11-08T00:00:00.000Z');

  function setup(mode: MatchMode, participants: Array<{ participantKey: string; participantType: ParticipantType; status: string }>) {
    const matchRecord = { id: 'match-1', mode, status: MatchStatus.WAITING, currentRound: 0, createdAt, participants };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: { findUnique: jest.fn().mockResolvedValue({ preferredLanguage: 'fa' }) },
      guestIdentity: { findFirst: jest.fn().mockResolvedValue({ id: 'guest-1' }) },
      match: {
        create: jest.fn().mockResolvedValue(matchRecord),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue({ participants: participants.map((p) => ({ participantKey: p.participantKey, participantType: p.participantType, language: p.participantType === ParticipantType.HUMAN ? (p.participantKey.includes('user:') ? 'fa' : 'en') : null })) }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      questionGenerationJob: { create: jest.fn().mockResolvedValue({}) },
      round: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
      match: { findFirst: jest.fn() },
    } as unknown as PrismaService;
    return { service: new MatchService(prisma), prisma, tx };
  }

  it('rejects a stale guest start after guest conversion has committed', async () => {
    const { service, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:guest:guest-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    tx.guestIdentity.findFirst.mockResolvedValue(null);

    await expect(service.createAiMatch({
      principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1',
    })).rejects.toThrow('Guest identity is no longer active');

    expect(tx.match.findFirst).not.toHaveBeenCalled();
    expect(tx.match.create).not.toHaveBeenCalled();
  });

  it('returns the existing active 1vAI match on a repeated start request', async () => {
    const { service, prisma, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:guest:guest-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    tx.match.findFirst.mockResolvedValue({
      id: 'existing-ai-match', mode: MatchMode.ONE_V_AI, status: MatchStatus.ACTIVE,
      currentRound: 2, roundsTarget: 10, createdAt, startedAt: createdAt, completedAt: null,
      participants: [
        { participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
        { participantType: ParticipantType.AI, status: 'ACTIVE' },
      ],
    });
    const result = await service.createAiMatch({
      principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1',
    }, { category: 'cars', language: 'fa' });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.match.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        mode: MatchMode.ONE_V_AI,
        status: { in: [MatchStatus.WAITING, MatchStatus.READY, MatchStatus.ACTIVE] },
        participants: { some: { guestIdentityId: 'guest-1' } },
      },
    }));
    expect(result).toMatchObject({ id: 'existing-ai-match', status: MatchStatus.ACTIVE, currentRound: 2 });
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(tx.questionGenerationJob.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([[PrincipalType.USER, 'user-1'], [PrincipalType.GUEST, 'guest-1']] as const)(
    'creates a waiting 1vAI match and queues its initial question for %s',
    async (principalType, principalId) => {
      const { service, prisma, tx } = setup(MatchMode.ONE_V_AI, [
        { participantKey: `human:${principalType.toLowerCase()}:${principalId}`, participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
        { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
      ]);
      const principal: AuthenticatedPrincipal = { principalType, principalId, sessionId: 'session-1' };
      await expect(service.createAiMatch(principal)).resolves.toMatchObject({
        id: 'match-1', mode: MatchMode.ONE_V_AI, status: MatchStatus.WAITING, currentRound: 0,
        participants: [{ type: ParticipantType.HUMAN }, { type: ParticipantType.AI }],
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.round.findMany).toHaveBeenCalledTimes(1);
      expect(tx.questionGenerationJob.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          matchId: 'match-1', sourceRoundId: null, triggerReason: 'INITIAL_MATCH',
          idempotencyKey: 'match:match-1:initial-question:v1', maxAttempts: 3,
          requestContext: expect.objectContaining({
            category: 'general', difficulty: 'medium',
            language: principalType === PrincipalType.USER ? 'fa' : 'en',
            requiredLocales: principalType === PrincipalType.USER ? ['fa'] : ['en'],
            answerType: 'FREE_TEXT', timeLimitSeconds: 30,
          }),
        }),
      });
    },
  );

  it('creates a 1v1 match and queues one shared initial question', async () => {
    const { service, tx } = setup(MatchMode.ONE_V_ONE, [
      { participantKey: 'human:user:user-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'human:guest:guest-2', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
    ]);
    await expect(service.createOneVsOne(
      { principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1' },
      { principalType: PrincipalType.GUEST, principalId: 'guest-2', sessionId: 'session-2' },
      undefined,
      { language: 'fa', participantLanguages: { first: 'fa', second: 'en' } },
    )).resolves.toMatchObject({ mode: MatchMode.ONE_V_ONE, status: MatchStatus.WAITING });
    expect(tx.match.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        participants: { create: [
          expect.objectContaining({ language: 'fa', participantKey: 'human:user:user-1' }),
          expect.objectContaining({ language: 'en', participantKey: 'human:guest:guest-2' }),
        ] },
      }),
    }));
    expect(tx.questionGenerationJob.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sourceRoundId: null, triggerReason: 'INITIAL_MATCH',
        requestContext: expect.objectContaining({ language: 'fa', requiredLocales: ['en', 'fa'] }),
      }),
    });
  });



  it('recovers only the current principal active 1vAI match', async () => {
    const findFirst = jest.fn()
      .mockResolvedValueOnce({ id: 'active-ai-match' })
      .mockResolvedValueOnce({
        id: 'active-ai-match',
        mode: MatchMode.ONE_V_AI,
        status: MatchStatus.ACTIVE,
        currentRound: 3,
        roundsTarget: 10,
        createdAt,
        startedAt: createdAt,
        completedAt: null,
        participants: [
          { id: 'human-row', participantType: ParticipantType.HUMAN, status: 'ACTIVE', userId: null, guestIdentityId: 'guest-1' },
          { id: 'ai-row', participantType: ParticipantType.AI, status: 'ACTIVE', userId: null, guestIdentityId: null },
        ],
      });
    const service = new MatchService({ match: { findFirst } } as unknown as PrismaService);
    const principal = { principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1' } as const;
    const result = await service.getActiveAiMatch(principal);
    expect(findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        mode: MatchMode.ONE_V_AI,
        status: { in: [MatchStatus.WAITING, MatchStatus.READY, MatchStatus.ACTIVE] },
        participants: { some: { guestIdentityId: 'guest-1' } },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    expect(result).toMatchObject({ id: 'active-ai-match', mode: MatchMode.ONE_V_AI, currentRound: 3 });
    expect(result!.participants[0]).toMatchObject({ isSelf: true, displayName: 'YOU' });
    expect(result!.participants[1]).toMatchObject({ isSelf: false, displayName: 'OPPONENT' });
  });

  it('returns null when the principal has no active 1vAI match', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const service = new MatchService({ match: { findFirst } } as unknown as PrismaService);
    await expect(service.getActiveAiMatch({
      principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1',
    })).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('returns only the authorized participant snapshot needed for reconnect recovery', async () => {
    const { service, prisma } = setup(MatchMode.ONE_V_ONE, []);
    (prisma.match.findFirst as jest.Mock).mockResolvedValue({
      id: 'match-1',
      mode: MatchMode.ONE_V_ONE,
      status: MatchStatus.ACTIVE,
      currentRound: 4,
      roundsTarget: 10,
      createdAt,
      participants: [
        { id: 'participant-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE', score: 42, userId: 'user-1', guestIdentityId: null },
        { id: 'participant-2', participantType: ParticipantType.HUMAN, status: 'ACTIVE', score: 57, userId: null, guestIdentityId: 'guest-2' },
      ],
    });

    await expect(service.getMatch('match-1', {
      principalType: PrincipalType.USER,
      principalId: 'user-1',
      sessionId: 'session-1',
    })).resolves.toMatchObject({
      participants: [
        { id: 'participant-1', type: ParticipantType.HUMAN, isSelf: true, displayName: 'YOU' },
        { id: 'participant-2', type: ParticipantType.HUMAN, isSelf: false, displayName: 'OPPONENT' },
      ],
    });
    const snapshot = await service.getMatch('match-1', {
      principalType: PrincipalType.USER,
      principalId: 'user-1',
      sessionId: 'session-1',
    });
    expect(snapshot.participants[0]).not.toHaveProperty('score');
    expect(snapshot.participants[1]).not.toHaveProperty('score');
  });

  it('creates 1v1 match and initial question inside the caller transaction', async () => {
    const { service, prisma, tx } = setup(MatchMode.ONE_V_ONE, [
      { participantKey: 'human:user:user-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'human:guest:guest-2', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
    ]);
    await service.createOneVsOne(
      { principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1' },
      { principalType: PrincipalType.GUEST, principalId: 'guest-2', sessionId: 'session-2' },
      tx as unknown as Prisma.TransactionClient,
      { category: 'math', language: 'fa' },
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.match.create).toHaveBeenCalledTimes(1);
    expect(tx.questionGenerationJob.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        matchId: 'match-1',
        requestContext: expect.objectContaining({ category: 'math', language: 'fa' }),
      }),
    });
  });

  it('rejects matching a principal against itself before creating a match', async () => {
    const { service, prisma } = setup(MatchMode.ONE_V_ONE, []);
    const principal = { principalType: PrincipalType.USER, principalId: 'same-user', sessionId: 'session-1' };
    await expect(service.createOneVsOne(principal, principal)).rejects.toThrow(
      'A participant cannot be matched against themselves',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('canonicalizes a stored profile locale before creating a 1vAI participant snapshot', async () => {
    const { service, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:user:user-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    tx.user.findUnique.mockResolvedValue({ preferredLanguage: 'FA' });
    await service.createAiMatch({
      principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1',
    });
    expect(tx.match.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        participants: { create: expect.arrayContaining([
          expect.objectContaining({ participantType: ParticipantType.HUMAN, language: 'fa' }),
        ]) },
      }),
    }));
    expect(tx.questionGenerationJob.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        requestContext: expect.objectContaining({ language: 'fa', requiredLocales: ['fa'] }),
      }),
    }));
  });

  it('rejects an unknown profile locale instead of persisting an invalid match snapshot', async () => {
    const { service, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:user:user-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    tx.user.findUnique.mockResolvedValue({ preferredLanguage: 'xx' });
    await expect(service.createAiMatch({
      principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(tx.questionGenerationJob.create).not.toHaveBeenCalled();
  });

  it('accepts the selected category and language for a real 1vAI match', async () => {
    const { service, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:guest:guest-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    tx.match.findUnique.mockResolvedValue({
      participants: [
        { participantKey: 'human:guest:guest-1', participantType: ParticipantType.HUMAN, language: 'fa' },
        { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, language: null },
      ],
    });
    await service.createAiMatch(
      { principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1' },
      { category: 'science', subcategoryId: 'physics', language: 'fa' },
    );
    expect(tx.questionGenerationJob.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestContext: expect.objectContaining({
          category: 'science', subcategoryId: 'physics', language: 'fa', answerType: 'FREE_TEXT',
        }),
      }),
    });
  });

  it.each([
    ['unknown category', { category: 'not-a-real-category', subcategoryId: 'physics' }],
    ['subcategory outside its category', { category: 'science', subcategoryId: 'formula-one' }],
    ['missing subcategory for a categorized selection', { category: 'science' }],
  ])('rejects %s before creating a match or question job', async (_label, options) => {
    const { service, tx } = setup(MatchMode.ONE_V_AI, [
      { participantKey: 'human:guest:guest-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      { participantKey: 'ai:default-v1', participantType: ParticipantType.AI, status: 'ACTIVE' },
    ]);
    await expect(service.createAiMatch(
      { principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1' },
      options,
    )).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.match.create).not.toHaveBeenCalled();
    expect(tx.questionGenerationJob.create).not.toHaveBeenCalled();
  });

  it('returns only server-persisted live scores to an authorized match participant', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 'match-live-score',
      status: MatchStatus.ACTIVE,
      currentRound: 3,
      participants: [
        { id: 'participant-self', userId: 'user-1', guestIdentityId: null, participantType: ParticipantType.HUMAN, status: 'ACTIVE', score: 35 },
        { id: 'participant-opponent', userId: null, guestIdentityId: 'guest-2', participantType: ParticipantType.HUMAN, status: 'ACTIVE', score: 50 },
      ],
    });
    const service = new MatchService({ match: { findFirst } } as unknown as PrismaService);
    const result = await service.getLiveScoreboard('match-live-score', {
      principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'session-1',
    });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'match-live-score', participants: { some: { userId: 'user-1' } } },
    }));
    expect(result).toEqual({
      matchId: 'match-live-score', status: MatchStatus.ACTIVE, currentRound: 3,
      participants: [
        { type: ParticipantType.HUMAN, status: 'ACTIVE', score: 35, isSelf: true },
        { type: ParticipantType.HUMAN, status: 'ACTIVE', score: 50, isSelf: false },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('participant-self');
    expect(JSON.stringify(result)).not.toContain('guest-2');
    expect(JSON.stringify(result)).not.toContain('answer');
    expect(JSON.stringify(result)).not.toContain('decision');
  });

  it('does not reveal a live scoreboard to a non-participant', async () => {
    const service = new MatchService({
      match: { findFirst: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService);
    await expect(service.getLiveScoreboard('private-match', {
      principalType: PrincipalType.USER, principalId: 'outsider', sessionId: 'session-1',
    })).rejects.toThrow('Match not found');
  });

  it('returns a participant-authorized final result without exposing participant IDs', async () => {
    const prisma = {
      match: { findFirst: jest.fn().mockResolvedValue({
        id: 'match-result-1',
        mode: MatchMode.ONE_V_AI,
        status: MatchStatus.COMPLETED,
        roundsTarget: 10,
        currentRound: 10,
        completedAt: createdAt,
        participants: [
          { id: 'human-row', userId: null, guestIdentityId: 'guest-1', participantType: ParticipantType.HUMAN, status: 'COMPLETED', score: 120 },
          { id: 'ai-row', userId: null, guestIdentityId: null, participantType: ParticipantType.AI, status: 'COMPLETED', score: 90 },
        ],
        result: { winnerParticipantId: 'human-row', resultSummary: { outcome: 'SCORE_WIN' } },
      }) },
    } as unknown as PrismaService;
    const service = new MatchService(prisma);
    const result = await service.getMatchResult('match-result-1', {
      principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1',
    });
    expect(result).toMatchObject({
      completed: true, outcome: 'SCORE_WIN', winnerType: ParticipantType.HUMAN, youWon: true,
      participants: [
        { type: ParticipantType.HUMAN, score: 120, isSelf: true },
        { type: ParticipantType.AI, score: 90, isSelf: false },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('human-row');
    expect(JSON.stringify(result)).not.toContain('guest-1');
  });

  it('does not expose interim scores through the result endpoint', async () => {
    const prisma = {
      match: { findFirst: jest.fn().mockResolvedValue({
        id: 'match-pending-result',
        mode: MatchMode.ONE_V_AI,
        status: MatchStatus.ACTIVE,
        roundsTarget: 10,
        currentRound: 1,
        completedAt: null,
        participants: [
          { id: 'human-row', userId: null, guestIdentityId: 'guest-1', participantType: ParticipantType.HUMAN, status: 'ACTIVE', score: 50 },
          { id: 'ai-row', userId: null, guestIdentityId: null, participantType: ParticipantType.AI, status: 'ACTIVE', score: 80 },
        ],
        result: null,
      }) },
    } as unknown as PrismaService;
    const service = new MatchService(prisma);
    const result = await service.getMatchResult('match-pending-result', {
      principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'session-1',
    });
    expect(result.completed).toBe(false);
    expect(result.participants[0]).not.toHaveProperty('score');
    expect(result.participants[1]).not.toHaveProperty('score');
    expect(result.winnerType).toBeNull();
  });

  it('returns match state only to a participant and never includes interim scores', async () => {
    const prisma = { match: { findFirst: jest.fn().mockResolvedValue({
      id: 'match-2', mode: MatchMode.ONE_V_ONE, status: MatchStatus.ACTIVE,
      currentRound: 1, createdAt, startedAt: createdAt, completedAt: null,
      participants: [
        { participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
        { participantType: ParticipantType.HUMAN, status: 'ACTIVE' },
      ],
    }) } } as unknown as PrismaService;
    const service = new MatchService(prisma);
    const result = await service.getMatch('match-2', {
      principalType: PrincipalType.GUEST, principalId: 'guest-2', sessionId: 'session-2',
    });
    expect(result).not.toHaveProperty('score');
    expect(result.participants[0]).not.toHaveProperty('score');
  });

  it('does not reveal whether a non-participant match exists', async () => {
    const prisma = { match: { findFirst: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService;
    const service = new MatchService(prisma);
    await expect(service.getMatch('match-private', {
      principalType: PrincipalType.USER, principalId: 'other-user', sessionId: 'session-3',
    })).rejects.toThrow('Match not found');
  });
});
