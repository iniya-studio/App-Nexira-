import { BadRequestException, ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GuestIdentityStatus, PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SessionService } from '../session/session.service';
import { EmailVerificationService } from '../auth/email-verification.service';
import { AuthService } from '../auth/auth.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { GuestIdentityService } from './guest-identity.service';

describe('GuestIdentityService conversion', () => {
  const principal: AuthenticatedPrincipal = {
    principalType: PrincipalType.GUEST,
    principalId: 'guest-1',
    sessionId: 'guest-session-1',
  };
  const sessionResponse = {
    principal: { principalType: PrincipalType.USER, principalId: 'user-1' },
    session: { sessionId: 'user-session-1', expiresAt: '2030-01-01T00:00:00.000Z' },
    tokens: {
      accessToken: 'access-token',
      accessTokenExpiresAt: '2029-01-01T00:15:00.000Z',
      refreshToken: 'refresh-token',
      refreshTokenExpiresAt: '2030-01-01T00:00:00.000Z',
    },
  };

  let service: GuestIdentityService;
  let tx: {
    guestIdentity: { findUnique: jest.Mock; updateMany: jest.Mock };
    guestProgress: { findUnique: jest.Mock; update: jest.Mock };
    guestXPTransaction: { findMany: jest.Mock };
    userProgress: { create: jest.Mock };
    xPTransaction: { create: jest.Mock };
    $queryRaw: jest.Mock;
    $queryRawUnsafe: jest.Mock;
    user: { create: jest.Mock };
    companionProfile: { updateMany: jest.Mock };
    notification: { updateMany: jest.Mock };
    matchmakingEntry: { updateMany: jest.Mock; findMany: jest.Mock };
    matchParticipant: { updateMany: jest.Mock; findFirst: jest.Mock };
    quickBattleMatch: { findFirst: jest.Mock };
    userSession: { findFirst: jest.Mock; updateMany: jest.Mock };
    refreshToken: { updateMany: jest.Mock; findUnique: jest.Mock };
    guestConversionReplay: { create: jest.Mock; findUnique: jest.Mock };
    identityAuditEvent: { create: jest.Mock };
  };
  let sessions: { createSessionInTransaction: jest.Mock };
  let emailVerification: { issueAndSend: jest.Mock };
  let prisma: { $transaction: jest.Mock; $queryRaw: jest.Mock; $executeRaw: jest.Mock };

  beforeEach(() => {
    tx = {
      guestIdentity: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'guest-1', status: GuestIdentityStatus.ACTIVE, convertedToUserId: null, displayName: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      guestProgress: {
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      guestXPTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      userProgress: { create: jest.fn().mockResolvedValue({}) },
      xPTransaction: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'guest-1' }]),
      user: {
        create: jest.fn().mockResolvedValue({
          id: 'user-1', email: 'player@example.com', username: 'player_one',
          displayName: 'Player One', preferredLanguage: 'en', emailVerifiedAt: null,
        }),
      },
      companionProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      notification: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      matchmakingEntry: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      matchParticipant: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), findFirst: jest.fn().mockResolvedValue(null) },
      quickBattleMatch: { findFirst: jest.fn().mockResolvedValue(null) },
      userSession: {
        findFirst: jest.fn().mockResolvedValue({ id: 'guest-session-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      refreshToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        findUnique: jest.fn().mockResolvedValue({ id: 'refresh-1', sessionId: 'guest-session-1', consumedAt: null, revokedAt: null, expiresAt: new Date(Date.now() + 3600000) }),
      },
      guestConversionReplay: { create: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue(null) },
      identityAuditEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      $transaction: jest.fn((callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx)),
      $queryRaw: jest.fn().mockResolvedValue([{ attemptCount: 1 }]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    sessions = { createSessionInTransaction: jest.fn().mockResolvedValue(sessionResponse) };
    emailVerification = { issueAndSend: jest.fn().mockResolvedValue('SENT') };
    const config = {
      getOrThrow: jest.fn((key: string) => ({
        ACCESS_TOKEN_TTL_SECONDS: '900',
        GUEST_CONVERSION_REPLAY_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      })[key]),
      get: jest.fn((key: string) => ({
        ARGON2_MEMORY_COST_KIB: '1024',
        ARGON2_TIME_COST: '2',
        ARGON2_PARALLELISM: '1',
        GUEST_CONVERSION_REPLAY_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        GUEST_CONVERSION_REPLAY_WINDOW_SECONDS: '300',
        ACCESS_TOKEN_TTL_SECONDS: '900',
      })[key]),
    };
    const auth = {
      hashGuestConversionPassword: jest.fn().mockResolvedValue('argon2-hash'),
      createGuestConversionUser: jest.fn((
        transaction: typeof tx,
        userInput: { email: string; username: string; displayName: string; passwordHash: string },
      ) => transaction.user.create({
        data: {
          email: userInput.email,
          username: userInput.username,
          displayName: userInput.displayName,
          status: 'ACTIVE',
          credential: { create: { passwordHash: userInput.passwordHash } },
        },
        select: {
          id: true, email: true, username: true, displayName: true,
          preferredLanguage: true, emailVerifiedAt: true,
        },
      })),
    };
    service = new GuestIdentityService(
      prisma as unknown as PrismaService,
      sessions as unknown as SessionService,
      config as unknown as ConfigService,
      emailVerification as unknown as EmailVerificationService,
      auth as unknown as AuthService,
      { consume: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 60 }) } as never,
    );
  });

  const input = {
    email: ' Player@Example.com ',
    password: 'a-long-and-strong-password',
    username: 'Player_One',
    displayName: ' Player One ',
    refreshToken: 'A'.repeat(43),
  };

  it('transfers the existing Companion profile and creates a fresh USER session atomically', async () => {
    const result = await service.convert(principal, input, 'B'.repeat(43));

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'ReadCommitted',
    });
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(
      'SELECT "id" FROM "GuestIdentity" WHERE "id" = $1::uuid FOR UPDATE',
      'guest-1',
    );
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ displayName: 'Player-guest-' }),
    }));
    expect(tx.companionProfile.updateMany).toHaveBeenCalledWith({
      where: { guestIdentityId: 'guest-1', userId: null },
      data: { guestIdentityId: null, userId: 'user-1' },
    });
    expect(tx.notification.updateMany).toHaveBeenCalledWith({
      where: { guestIdentityId: 'guest-1' },
      data: { guestIdentityId: null, userId: 'user-1' },
    });
    expect(tx.matchmakingEntry.updateMany).toHaveBeenCalledWith({
      where: { guestIdentityId: 'guest-1', status: 'WAITING' },
      data: { guestIdentityId: null, userId: 'user-1' },
    });
    expect(tx.matchmakingEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ guestIdentityId: 'guest-1', status: 'MATCHED' }),
    }));
    expect(tx.guestIdentity.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'guest-1', status: GuestIdentityStatus.ACTIVE, convertedToUserId: null },
      data: expect.objectContaining({
        status: GuestIdentityStatus.CONVERTED,
        convertedToUserId: 'user-1',
        convertedAt: expect.any(Date),
      }),
    }));
    expect(tx.userSession.updateMany).toHaveBeenCalled();
    expect(tx.refreshToken.updateMany).toHaveBeenCalled();
    expect(sessions.createSessionInTransaction).toHaveBeenCalledWith(tx, {
      principalType: PrincipalType.USER, principalId: 'user-1',
    });
    expect(emailVerification.issueAndSend).toHaveBeenCalledWith('user-1');
    expect(result.emailVerification).toEqual({ required: true, verified: false });
  });


  it('normalizes an explicitly supplied guest display name before account creation', async () => {
    await service.convert(principal, { ...input, displayName: ' Cafe\u0301 ' }, 'B'.repeat(43));
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ displayName: 'Café' }),
    }));
  });

  it('rejects an invalid explicit guest display name before opening a conversion transaction', async () => {
    await expect(service.convert(principal, { ...input, displayName: 'Bad\u200BName' }, 'B'.repeat(43)))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('rejects a legacy guest display name that violates the canonical contract instead of transferring it', async () => {
    tx.guestIdentity.findUnique.mockResolvedValue({
      id: 'guest-1', status: GuestIdentityStatus.ACTIVE, convertedToUserId: null, displayName: 'Legacy\u202EName',
    });
    await expect(service.convert(principal, { ...input, displayName: undefined }, 'B'.repeat(43)))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it('allows a valid replacement to override an invalid legacy guest display name', async () => {
    tx.guestIdentity.findUnique.mockResolvedValue({
      id: 'guest-1', status: GuestIdentityStatus.ACTIVE, convertedToUserId: null, displayName: 'Legacy\\u202EName',
    });
    await service.convert(principal, { ...input, displayName: 'Valid Replacement' }, 'B'.repeat(43));
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ displayName: 'Valid Replacement' }),
    }));
  });

  it('transfers guest XP snapshot and immutable ledger entries into the new user atomically', async () => {
    const createdAt = new Date('2026-11-13T10:00:00.000Z');
    tx.guestProgress.findUnique.mockResolvedValue({
      guestIdentityId: 'guest-1',
      level: 3,
      currentLevelXp: 25,
      totalXp: BigInt(325),
      transferredAt: null,
    });
    tx.guestXPTransaction.findMany.mockResolvedValue([
      { id: 'guest-xp-1', matchId: 'match-1', amount: 12, reason: 'MATCH_REWARD', createdAt },
      { id: 'guest-xp-2', matchId: 'match-2', amount: 8, reason: 'MATCH_REWARD', createdAt },
    ]);

    await service.convert(principal, input, 'B'.repeat(43));

    expect(tx.userProgress.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        level: 3,
        currentLevelXp: 25,
        totalXp: BigInt(325),
      },
    });
    expect(tx.xPTransaction.create).toHaveBeenNthCalledWith(1, {
      data: {
        userId: 'user-1',
        matchId: 'match-1',
        amount: 12,
        reason: 'GUEST_CONVERSION_TRANSFER',
        idempotencyKey: 'guest-conversion:guest-1:xp:guest-xp-1:v1',
      },
    });
    expect(tx.xPTransaction.create).toHaveBeenNthCalledWith(2, {
      data: {
        userId: 'user-1',
        matchId: 'match-2',
        amount: 8,
        reason: 'GUEST_CONVERSION_TRANSFER',
        idempotencyKey: 'guest-conversion:guest-1:xp:guest-xp-2:v1',
      },
    });
    expect(tx.guestProgress.update).toHaveBeenCalledWith({
      where: { guestIdentityId: 'guest-1' },
      data: { transferredAt: expect.any(Date) },
    });
  });


  it('rejects guest conversion while a 1v1 or 1vAI match is in progress', async () => {
    tx.matchParticipant.findFirst.mockResolvedValue({ id: 'active-participant' });

    await expect(service.convert(principal, input, 'B'.repeat(43)))
      .rejects.toBeInstanceOf(ConflictException);

    expect(tx.quickBattleMatch.findFirst).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.guestIdentity.updateMany).not.toHaveBeenCalled();
    expect(sessions.createSessionInTransaction).not.toHaveBeenCalled();
  });

  it('rejects guest conversion while Quick Battle is preparing, ready, or active', async () => {
    tx.quickBattleMatch.findFirst.mockResolvedValue({ id: 'active-quick-battle' });

    await expect(service.convert(principal, input, 'B'.repeat(43)))
      .rejects.toBeInstanceOf(ConflictException);

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.guestIdentity.updateMany).not.toHaveBeenCalled();
    expect(sessions.createSessionInTransaction).not.toHaveBeenCalled();
  });

  it('rejects conversion when the authenticated guest session is no longer active', async () => {
    tx.userSession.findFirst.mockResolvedValue(null);
    await expect(service.convert(principal, input, 'B'.repeat(43))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(sessions.createSessionInTransaction).not.toHaveBeenCalled();
  });

  it('rejects conversion from a registered USER principal', async () => {
    await expect(service.convert({
      principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 's1',
    }, input, 'B'.repeat(43))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an already converted or inactive guest without creating a user', async () => {
    tx.guestIdentity.findUnique.mockResolvedValue({
      id: 'guest-1', status: GuestIdentityStatus.CONVERTED, convertedToUserId: 'user-1',
    });
    await expect(service.convert(principal, input, 'B'.repeat(43))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(sessions.createSessionInTransaction).not.toHaveBeenCalled();
  });

  it('rolls back if a concurrent conversion wins the conditional guest update', async () => {
    tx.guestIdentity.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.convert(principal, input, 'B'.repeat(43))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sessions.createSessionInTransaction).not.toHaveBeenCalled();
  });

  it('does not silently link an existing email or username', async () => {
    prisma.$transaction.mockRejectedValue({ code: 'P2002' });
    await expect(service.convert(principal, input, 'B'.repeat(43))).rejects.toThrow(
      'An account with this email or username already exists',
    );
    expect(emailVerification.issueAndSend).not.toHaveBeenCalled();
  });
});
