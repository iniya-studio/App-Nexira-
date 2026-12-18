import { ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AnswerStatus,
  GuestIdentityStatus,
  JudgeDecision,
  JudgeStatus,
  MatchMode,
  MatchStatus,
  ParticipantStatus,
  ParticipantType,
  PrincipalType,
} from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AccessTokenService } from '../identity/access-token.service';
import { GuestIdentityService } from '../guest-identity/guest-identity.service';
import { MatchService } from '../match/match.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { MatchSettlementService } from '../match/match-settlement.service';
import { SessionService } from './session.service';
import { AuthService } from '../auth/auth.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { ProfileService } from '../profile/profile.service';

describe('Guest identity and session integration', () => {
  const values: Record<string, string> = {
    JWT_SECRET: Buffer.alloc(32, 11).toString('base64'),
    JWT_ISSUER: 'https://integration.nexira.test',
    JWT_AUDIENCE: 'nexira-integration',
    NEXIRA_RATE_LIMIT_HMAC_SECRET: Buffer.alloc(32, 31).toString('base64'),
    REFRESH_SESSION_IP_MAX_ATTEMPTS: '100',
    REFRESH_SESSION_IP_WINDOW_SECONDS: '900',
    REFRESH_SESSION_TOKEN_MAX_ATTEMPTS: '100',
    REFRESH_SESSION_TOKEN_WINDOW_SECONDS: '900',
    SESSION_LIST_PRINCIPAL_MAX_ATTEMPTS: '100',
    SESSION_LIST_PRINCIPAL_WINDOW_SECONDS: '900',
    SESSION_LIST_IP_MAX_ATTEMPTS: '100',
    SESSION_LIST_IP_WINDOW_SECONDS: '900',
    SESSION_LOGOUT_PRINCIPAL_MAX_ATTEMPTS: '100',
    SESSION_LOGOUT_PRINCIPAL_WINDOW_SECONDS: '900',
    SESSION_LOGOUT_IP_MAX_ATTEMPTS: '100',
    SESSION_LOGOUT_IP_WINDOW_SECONDS: '900',
    SESSION_LOGOUT_ALL_PRINCIPAL_MAX_ATTEMPTS: '100',
    SESSION_LOGOUT_ALL_PRINCIPAL_WINDOW_SECONDS: '900',
    SESSION_LOGOUT_ALL_IP_MAX_ATTEMPTS: '100',
    SESSION_LOGOUT_ALL_IP_WINDOW_SECONDS: '900',
    SESSION_REVOKE_PRINCIPAL_MAX_ATTEMPTS: '100',
    SESSION_REVOKE_PRINCIPAL_WINDOW_SECONDS: '900',
    SESSION_REVOKE_IP_MAX_ATTEMPTS: '100',
    SESSION_REVOKE_IP_WINDOW_SECONDS: '900',
    PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS: '100',
    PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS: '900',
    ACCESS_TOKEN_TTL_SECONDS: '900',
    SESSION_ABSOLUTE_TTL_SECONDS: '7776000',
    REFRESH_TOKEN_TTL_SECONDS: '2592000',
    REFRESH_RETRY_WINDOW_SECONDS: '60',
    REFRESH_RETRY_ENCRYPTION_KEY: Buffer.alloc(32, 19).toString('base64'),
    GUEST_CONVERSION_REPLAY_ENCRYPTION_KEY: Buffer.alloc(32, 23).toString('base64'),
    GUEST_CONVERSION_REPLAY_WINDOW_SECONDS: '300',
    GUEST_CONVERSION_IP_MAX_ATTEMPTS: '100',
    GUEST_CONVERSION_RETRY_MAX_ATTEMPTS: '100',
    GUEST_CONVERSION_RETRY_IP_MAX_ATTEMPTS: '100',
    GUEST_START_MAX_ATTEMPTS: '20',
    GUEST_START_WINDOW_SECONDS: '60',
    GUEST_CONVERSION_MAX_ATTEMPTS: '20',
    GUEST_CONVERSION_WINDOW_SECONDS: '3600',
    ARGON2_MEMORY_COST_KIB: '1024',
    ARGON2_TIME_COST: '2',
    ARGON2_PARALLELISM: '1',
  };
  const config = {
    getOrThrow: (key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Missing test config: ${key}`);
      return value;
    },
    get: (key: string, fallback: string) => values[key] ?? fallback,
  } as unknown as ConfigService;

  const prisma = new PrismaService();
  const accessTokens = new AccessTokenService(config);
  const refreshRateLimit = new SharedRateLimitService(prisma, config);
  const sessions = new SessionService(prisma, config, accessTokens, refreshRateLimit);
  const profiles = new ProfileService(prisma, config, refreshRateLimit);
  const emailVerification = { issueAndSend: async () => 'SENT' };
  const sharedRateLimit = { consume: jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 60 }) } as never;
  const auth = new AuthService(prisma, sessions, config, {} as never, emailVerification as never, sharedRateLimit);
  const guests = new GuestIdentityService(prisma, sessions, config, emailVerification as never, auth, sharedRateLimit);
  const matchmaking = new MatchmakingService(prisma, new MatchService(prisma), {
    notifyMatchFound: jest.fn().mockResolvedValue(undefined),
  } as never);
  const accessGuard = new AccessTokenGuard(accessTokens, prisma);
  const settlement = new MatchSettlementService();
  const matchIds: string[] = [];
  const queueIds: string[] = [];
  const questionIds: string[] = [];
  const guestIds: string[] = [];
  const convertedUserIds: string[] = [];
  const registeredUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    if (queueIds.length) {
      await prisma.matchmakingEntry.deleteMany({ where: { id: { in: queueIds } } });
      queueIds.length = 0;
    }
    if (matchIds.length) {
      await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
      matchIds.length = 0;
    }
    if (questionIds.length) {
      await prisma.question.deleteMany({ where: { id: { in: questionIds } } });
      questionIds.length = 0;
    }
    if (guestIds.length) {
      await prisma.guestConversionReplay.deleteMany({ where: { guestIdentityId: { in: guestIds } } });
      await prisma.userSession.deleteMany({ where: { guestIdentityId: { in: guestIds } } });
      await prisma.identityAuditEvent.deleteMany({ where: { principalId: { in: guestIds } } });
      await prisma.guestXPTransaction.deleteMany({ where: { guestIdentityId: { in: guestIds } } });
      await prisma.guestIdentity.deleteMany({ where: { id: { in: guestIds } } });
      guestIds.length = 0;
    }
    if (registeredUserIds.length) {
      await prisma.identityAuditEvent.deleteMany({ where: { principalId: { in: registeredUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: registeredUserIds } } });
      registeredUserIds.length = 0;
    }
    if (convertedUserIds.length) {
      await prisma.identityAuditEvent.deleteMany({ where: { principalId: { in: convertedUserIds } } });
      await prisma.xPTransaction.deleteMany({ where: { userId: { in: convertedUserIds } } });
      await prisma.rankingTransaction.deleteMany({ where: { userId: { in: convertedUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: convertedUserIds } } });
      convertedUserIds.length = 0;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function startGuest() {
    const result = await guests.start(`integration-${randomUUID()}`);
    guestIds.push(result.principal.principalId);
    return result;
  }

  async function createRegisteredUser() {
    const user = await prisma.user.create({
      data: {
        email: `session-controls-${randomUUID()}@example.test`,
        username: `session_controls_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        displayName: 'Session Controls Integration',
        credential: { create: { passwordHash: 'integration-placeholder-hash' } },
      },
    });
    registeredUserIds.push(user.id);
    const credentials = await prisma.$transaction((tx) =>
      sessions.createSessionInTransaction(tx, { principalType: PrincipalType.USER, principalId: user.id }),
    );
    return { user, credentials };
  }

  async function createAdditionalUserSession(userId: string) {
    return prisma.$transaction((tx) =>
      sessions.createSessionInTransaction(tx, { principalType: PrincipalType.USER, principalId: userId }),
    );
  }

  it('counts malformed refresh credentials against the shared PostgreSQL IP limit before opening a transaction', async () => {
    const ip = `refresh-malformed-${randomUUID()}`;
    values.REFRESH_SESSION_IP_MAX_ATTEMPTS = '1';
    try {
      await expect(sessions.refresh('malformed-token', 'malformed-key', ip))
        .rejects.toBeInstanceOf(UnauthorizedException);
      await expect(sessions.refresh('another-malformed-token', 'another-malformed-key', ip))
        .rejects.toMatchObject({ status: 429 });
    } finally {
      values.REFRESH_SESSION_IP_MAX_ATTEMPTS = '100';
    }
  });

  it('allows only one concurrent refresh rotation for a token', async () => {
    const started = await startGuest();
    const ip = `refresh-concurrency-${randomUUID()}`;
    const outcomes = await Promise.allSettled([
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), ip),
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), ip),
    ]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const oldToken = await prisma.refreshToken.findUnique({
      where: { tokenHash: createHash('sha256').update(started.tokens.refreshToken).digest('hex') },
    });
    expect(oldToken?.consumedAt).toBeInstanceOf(Date);
  });

  it('creates a guest session, rotates refresh credentials, and returns the same response for a safe retry', async () => {
    const started = await startGuest();
    expect(started.principal.principalType).toBe(PrincipalType.GUEST);
    const principal = await accessGuard.authenticate(started.tokens.accessToken);
    expect(principal).toEqual({
      principalType: PrincipalType.GUEST,
      principalId: started.principal.principalId,
      sessionId: started.session.sessionId,
    });

    const idempotencyKey = randomBytes(32).toString('base64url');
    const rotated = await sessions.refresh(started.tokens.refreshToken, idempotencyKey, 'refresh-integration-primary');
    const retried = await sessions.refresh(started.tokens.refreshToken, idempotencyKey, 'refresh-integration-primary');
    expect(retried).toEqual(rotated);
    expect(rotated.tokens.refreshToken).not.toBe(started.tokens.refreshToken);

    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-integration-secondary'),
    ).rejects.toThrow('Refresh token reuse detected');
    const revoked = await prisma.userSession.findUnique({ where: { id: started.session.sessionId } });
    expect(revoked?.revokedAt).not.toBeNull();
  });

  it('uses the approved 15-minute access, 30-day refresh, and 90-day absolute session lifetimes', async () => {
    const startedAt = Date.now();
    const started = await startGuest();
    const completedAt = Date.now();
    const sessionExpiresAt = Date.parse(started.session.expiresAt);
    const refreshExpiresAt = Date.parse(started.tokens.refreshTokenExpiresAt);
    const accessExpiresAt = Date.parse(started.tokens.accessTokenExpiresAt);
    const day = 24 * 60 * 60 * 1000;

    expect(sessionExpiresAt - startedAt).toBeGreaterThanOrEqual(90 * day);
    expect(sessionExpiresAt - completedAt).toBeLessThanOrEqual(90 * day);
    expect(refreshExpiresAt - startedAt).toBeGreaterThanOrEqual(30 * day);
    expect(refreshExpiresAt - completedAt).toBeLessThanOrEqual(30 * day);
    expect(accessExpiresAt - startedAt).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1_000);
    expect(accessExpiresAt - completedAt).toBeLessThanOrEqual(15 * 60 * 1000);
  });

  it('slides refresh expiry by 30 days while keeping the 90-day absolute session deadline fixed', async () => {
    const started = await startGuest();
    const absoluteExpiresAt = Date.parse(started.session.expiresAt);
    const firstRotationStartedAt = Date.now();
    const firstRotation = await sessions.refresh(
      started.tokens.refreshToken,
      randomBytes(32).toString('base64url'),
      `refresh-sliding-first-${randomUUID()}`,
    );
    const firstRotationCompletedAt = Date.now();
    const firstRefreshExpiresAt = Date.parse(firstRotation.tokens.refreshTokenExpiresAt);
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;

    expect(Date.parse(firstRotation.session.expiresAt)).toBe(absoluteExpiresAt);
    expect(firstRefreshExpiresAt - firstRotationStartedAt).toBeGreaterThanOrEqual(thirtyDays);
    expect(firstRefreshExpiresAt - firstRotationCompletedAt).toBeLessThanOrEqual(thirtyDays);

    const cappedAbsoluteExpiry = new Date(Date.now() + 5 * 60 * 1000);
    await prisma.userSession.update({
      where: { id: started.session.sessionId },
      data: { expiresAt: cappedAbsoluteExpiry },
    });
    const finalRotation = await sessions.refresh(
      firstRotation.tokens.refreshToken,
      randomBytes(32).toString('base64url'),
      `refresh-sliding-cap-${randomUUID()}`,
    );

    expect(Date.parse(finalRotation.session.expiresAt)).toBe(cappedAbsoluteExpiry.getTime());
    expect(Date.parse(finalRotation.tokens.refreshTokenExpiresAt)).toBe(cappedAbsoluteExpiry.getTime());
  });

  it('rejects an expired, unconsumed refresh token without issuing a successor', async () => {
    const started = await startGuest();
    const tokenHash = createHash('sha256').update(started.tokens.refreshToken).digest('hex');
    const beforeCount = await prisma.refreshToken.count({ where: { sessionId: started.session.sessionId } });

    await prisma.refreshToken.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-expired-token'),
    ).rejects.toThrow('Refresh token is not active');

    const [afterCount, storedToken, session] = await Promise.all([
      prisma.refreshToken.count({ where: { sessionId: started.session.sessionId } }),
      prisma.refreshToken.findUnique({ where: { tokenHash } }),
      prisma.userSession.findUnique({ where: { id: started.session.sessionId } }),
    ]);
    expect(afterCount).toBe(beforeCount);
    expect(storedToken?.consumedAt).toBeNull();
    expect(storedToken?.revokedAt).toBeNull();
    expect(session?.revokedAt).toBeNull();
  });

  it('rejects refresh when the absolute session has expired without issuing a successor', async () => {
    const started = await startGuest();
    const beforeCount = await prisma.refreshToken.count({ where: { sessionId: started.session.sessionId } });

    await prisma.userSession.update({
      where: { id: started.session.sessionId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-expired-session'),
    ).rejects.toThrow('Session is not active');

    const [afterCount, storedToken, session] = await Promise.all([
      prisma.refreshToken.count({ where: { sessionId: started.session.sessionId } }),
      prisma.refreshToken.findUnique({
        where: { tokenHash: createHash('sha256').update(started.tokens.refreshToken).digest('hex') },
      }),
      prisma.userSession.findUnique({ where: { id: started.session.sessionId } }),
    ]);
    expect(afterCount).toBe(beforeCount);
    expect(storedToken?.consumedAt).toBeNull();
    expect(session?.revokedAt).toBeNull();
  });

  it('revokes the session when a consumed refresh token is retried after the safe-retry window', async () => {
    const started = await startGuest();
    const idempotencyKey = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(started.tokens.refreshToken).digest('hex');
    const rotated = await sessions.refresh(
      started.tokens.refreshToken,
      idempotencyKey,
      'refresh-retry-window-expired',
    );
    expect(rotated.tokens.refreshToken).not.toBe(started.tokens.refreshToken);

    await prisma.refreshToken.update({
      where: { tokenHash },
      data: { retryResponseExpiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(
      sessions.refresh(
        started.tokens.refreshToken,
        idempotencyKey,
        'refresh-retry-window-expired',
      ),
    ).rejects.toThrow('Refresh token reuse detected');

    const [session, oldToken, sessionTokens] = await Promise.all([
      prisma.userSession.findUnique({ where: { id: started.session.sessionId } }),
      prisma.refreshToken.findUnique({ where: { tokenHash } }),
      prisma.refreshToken.findMany({ where: { sessionId: started.session.sessionId } }),
    ]);
    expect(session?.revokedAt).toBeInstanceOf(Date);
    expect(oldToken?.retryResponseCiphertext).toBeNull();
    expect(oldToken?.retryResponseExpiresAt).toBeNull();
    expect(sessionTokens.length).toBeGreaterThanOrEqual(2);
    expect(sessionTokens.every((token) => token.revokedAt instanceof Date)).toBe(true);
  });

  it('rejects refresh and access after guest revocation or session logout', async () => {
    const started = await startGuest();
    await sessions.logout({
      principalType: PrincipalType.GUEST,
      principalId: started.principal.principalId,
      sessionId: started.session.sessionId,
    }, `logout-guest-${randomUUID()}`);
    await expect(accessGuard.authenticate(started.tokens.accessToken)).rejects.toThrow();
    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-integration-secondary'),
    ).rejects.toThrow();
  });

  it('does not convert a guest after the exact authenticated session has been revoked', async () => {
    const started = await startGuest();
    const principal = {
      principalType: PrincipalType.GUEST,
      principalId: started.principal.principalId,
      sessionId: started.session.sessionId,
    };
    await sessions.logout(principal, `logout-revoked-${randomUUID()}`);
    const email = `revoked-${randomUUID()}@example.test`;
    await expect(guests.convert(principal, {
      email,
      password: 'integration-test-password-strong',
      username: `revoked_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      displayName: 'Revoked Guest',
      refreshToken: started.tokens.refreshToken,
    }, randomBytes(32).toString('base64url'))).rejects.toThrow('Guest session is no longer active');
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it.each(['conversion-first', 'logout-first'] as const)(
    'serializes a deterministic PostgreSQL guest %s versus conversion race',
    async (ordering) => {
      const started = await startGuest();
      const guestId = started.principal.principalId;
      const sessionId = started.session.sessionId;
      const email = `logout-race-${ordering}-${randomUUID()}@example.test`;
      const principal = {
        principalType: PrincipalType.GUEST,
        principalId: guestId,
        sessionId,
      };

      // Hold the exact source-session row so both production transactions queue
      // behind the same PostgreSQL lock in a controlled, verifiable order.
      let releaseBlocker!: () => void;
      let signalBlockerReady!: () => void;
      const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
      const blockerReady = new Promise<void>((resolve) => { signalBlockerReady = resolve; });
      const blockerTransaction = prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe(
          'SELECT "id" FROM "UserSession" WHERE "id" = $1::uuid FOR UPDATE',
          sessionId,
        );
        signalBlockerReady();
        await blockerGate;
      });

      const waitForSessionLockWaiters = async (expected: number) => {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
            "SELECT COUNT(*)::bigint AS count FROM pg_stat_activity " +
            "WHERE datname = current_database() AND wait_event_type = 'Lock' " +
            "AND query ILIKE '%UserSession%'",
          );
          if (Number(rows[0]?.count ?? 0n) >= expected) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('Timed out waiting for ' + expected + ' UserSession row-lock waiter(s)');
      };

      let conversionPromise: ReturnType<typeof guests.convert> | undefined;
      let logoutPromise: ReturnType<typeof sessions.logout> | undefined;
      try {
        await blockerReady;
        if (ordering === 'conversion-first') {
          conversionPromise = guests.convert(principal, {
            email,
            password: 'integration-test-password-strong',
            username: `logout_race_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
            displayName: 'Logout Race Guest',
            refreshToken: started.tokens.refreshToken,
          }, randomBytes(32).toString('base64url'));
          await waitForSessionLockWaiters(1);
          logoutPromise = sessions.logout(principal, `logout-race-${ordering}`);
          await waitForSessionLockWaiters(2);
        } else {
          logoutPromise = sessions.logout(principal, `logout-race-${ordering}`);
          await waitForSessionLockWaiters(1);
          conversionPromise = guests.convert(principal, {
            email,
            password: 'integration-test-password-strong',
            username: `logout_race_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
            displayName: 'Logout Race Guest',
            refreshToken: started.tokens.refreshToken,
          }, randomBytes(32).toString('base64url'));
          await waitForSessionLockWaiters(2);
        }

        releaseBlocker();
        const [conversion, logout] = await Promise.allSettled([conversionPromise, logoutPromise]);
        await blockerTransaction;
        expect(logout.status).toBe('fulfilled');

        const [guest, oldSession, createdUser] = await Promise.all([
          prisma.guestIdentity.findUniqueOrThrow({ where: { id: guestId } }),
          prisma.userSession.findUniqueOrThrow({ where: { id: sessionId } }),
          prisma.user.findUnique({ where: { email } }),
        ]);
        expect(oldSession.revokedAt).toBeInstanceOf(Date);

        if (ordering === 'conversion-first') {
          expect(conversion.status).toBe('fulfilled');
          if (conversion.status !== 'fulfilled') throw conversion.reason;
          convertedUserIds.push(conversion.value.user.id);
          expect(guest).toMatchObject({
            status: GuestIdentityStatus.CONVERTED,
            convertedToUserId: conversion.value.user.id,
          });
          expect(createdUser?.id).toBe(conversion.value.user.id);
          expect(conversion.value.session.sessionId).not.toBe(sessionId);
          const newSession = await prisma.userSession.findUniqueOrThrow({
            where: { id: conversion.value.session.sessionId },
          });
          expect(newSession).toMatchObject({ userId: conversion.value.user.id, revokedAt: null });
        } else {
          expect(conversion.status).toBe('rejected');
          expect(guest).toMatchObject({
            status: GuestIdentityStatus.ACTIVE,
            convertedToUserId: null,
          });
          expect(createdUser).toBeNull();
          if (conversion.status !== 'rejected') throw new Error('Logout-first race unexpectedly converted the guest');
          const conversionError = conversion.reason as { getStatus?: () => number; code?: string };
          expect(conversionError.getStatus?.() === 401 || conversionError.code === 'P2034').toBe(true);
        }
      } finally {
        releaseBlocker();
        await blockerTransaction.catch(() => undefined);
        await Promise.all([
          conversionPromise?.then(() => undefined, () => undefined),
          logoutPromise?.then(() => undefined, () => undefined),
        ]);
      }
    },
    30_000,
  );

  it.each(['enqueue-first', 'conversion-first'] as const)(
    'serializes a real PostgreSQL 1v1 enqueue versus guest conversion when %s acquires the principal lock first',
    async (ordering) => {
      const started = await startGuest();
      const opponent = await startGuest();
      const principal = { ...started.principal, sessionId: started.session.sessionId };
      const opponentPrincipal = { ...opponent.principal, sessionId: opponent.session.sessionId };
      const opponentQueue = await matchmaking.enqueue(opponentPrincipal, {
        category: 'general',
        language: 'en',
        idempotencyKey: `principal-race-opponent-${randomUUID()}`,
      });
      queueIds.push(opponentQueue.queueId);
      expect(opponentQueue.status).toBe('WAITING');

      let releaseBlocker!: () => void;
      let signalBlockerReady!: () => void;
      const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
      const blockerReady = new Promise<void>((resolve) => { signalBlockerReady = resolve; });
      const blockerTransaction = prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtext($1)) IS NULL AS locked',
          `nexira:principal:${principal.principalType}:${principal.principalId}`,
        );
        signalBlockerReady();
        await blockerGate;
      });

      const waitForPrincipalLockWaiters = async (expected: number) => {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
            "SELECT COUNT(*)::bigint AS count FROM pg_stat_activity " +
            "WHERE datname = current_database() AND wait_event_type = 'Lock' " +
            "AND query ILIKE '%pg_advisory_xact_lock%'",
          );
          if (Number(rows[0]?.count ?? 0n) >= expected) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('Timed out waiting for ' + expected + ' principal advisory-lock waiter(s)');
      };

      const conversionInput = {
        email: `principal-race-${ordering}-${randomUUID()}@example.test`,
        password: 'integration-test-password-strong',
        username: `principal_race_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
        displayName: 'Principal Race Converted Guest',
        refreshToken: started.tokens.refreshToken,
      };
      let enqueuePromise: ReturnType<typeof matchmaking.enqueue> | undefined;
      let conversionPromise: ReturnType<typeof guests.convert> | undefined;

      try {
        await blockerReady;
        if (ordering === 'enqueue-first') {
          enqueuePromise = matchmaking.enqueue(principal, {
            category: 'general',
            language: 'en',
            idempotencyKey: `principal-race-enqueue-${randomUUID()}`,
          });
          await waitForPrincipalLockWaiters(1);
          conversionPromise = guests.convert(
            principal,
            conversionInput,
            randomBytes(32).toString('base64url'),
          );
          await waitForPrincipalLockWaiters(2);
        } else {
          conversionPromise = guests.convert(
            principal,
            conversionInput,
            randomBytes(32).toString('base64url'),
          );
          await waitForPrincipalLockWaiters(1);
          enqueuePromise = matchmaking.enqueue(principal, {
            category: 'general',
            language: 'en',
            idempotencyKey: `principal-race-enqueue-${randomUUID()}`,
          });
          await waitForPrincipalLockWaiters(2);
        }

        releaseBlocker();
        if (!enqueuePromise || !conversionPromise) throw new Error('Both race operations must be started');
        const [enqueueOutcome, conversionOutcome] = await Promise.allSettled([
          enqueuePromise,
          conversionPromise,
        ]);
        await blockerTransaction;

        const guestAfterRace = await prisma.guestIdentity.findUniqueOrThrow({
          where: { id: principal.principalId },
        });
        if (ordering === 'enqueue-first') {
          expect(enqueueOutcome.status).toBe('fulfilled');
          if (enqueueOutcome.status !== 'fulfilled') throw enqueueOutcome.reason;
          queueIds.push(enqueueOutcome.value.queueId);
          expect(enqueueOutcome.value.status).toBe('MATCHED');
          expect(enqueueOutcome.value.matchId).toBeTruthy();
          matchIds.push(enqueueOutcome.value.matchId!);
          expect(conversionOutcome.status).toBe('rejected');
          if (conversionOutcome.status !== 'rejected') throw new Error('Conversion unexpectedly succeeded after match creation');
          expect(conversionOutcome.reason).toBeInstanceOf(ConflictException);
          expect(guestAfterRace).toMatchObject({
            status: GuestIdentityStatus.ACTIVE,
            convertedToUserId: null,
          });
        } else {
          expect(conversionOutcome.status).toBe('fulfilled');
          if (conversionOutcome.status !== 'fulfilled') throw conversionOutcome.reason;
          convertedUserIds.push(conversionOutcome.value.principal.principalId);
          expect(enqueueOutcome.status).toBe('rejected');
          if (enqueueOutcome.status !== 'rejected') throw new Error('Enqueue unexpectedly succeeded after guest conversion');
          expect(enqueueOutcome.reason).toBeInstanceOf(UnauthorizedException);
          expect(guestAfterRace).toMatchObject({
            status: GuestIdentityStatus.CONVERTED,
            convertedToUserId: conversionOutcome.value.principal.principalId,
          });
          expect(await prisma.matchmakingEntry.count({
            where: { guestIdentityId: principal.principalId },
          })).toBe(0);
        }
      } finally {
        releaseBlocker();
        await blockerTransaction.catch(() => undefined);
        await Promise.all([
          enqueuePromise?.then(() => undefined, () => undefined),
          conversionPromise?.then(() => undefined, () => undefined),
        ]);
      }
    },
    30_000,
  );

  it('rejects a guest whose identity is no longer active', async () => {
    const started = await startGuest();
    await prisma.guestIdentity.update({
      where: { id: started.principal.principalId },
      data: { status: GuestIdentityStatus.REVOKED },
    });
    await expect(accessGuard.authenticate(started.tokens.accessToken)).rejects.toThrow();
    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-integration-secondary'),
    ).rejects.toThrow('Session is not active');
  });
  it('converts an active guest in PostgreSQL, transfers Companion, revokes guest credentials, and issues a USER session', async () => {
    const started = await startGuest();
    const guestId = started.principal.principalId;
    const guestSessionId = started.session.sessionId;

    const companion = await prisma.companionProfile.create({
      data: { guestIdentityId: guestId },
    });
    await prisma.guestProgress.create({
      data: {
        guestIdentityId: guestId,
        level: 3,
        currentLevelXp: 25,
        totalXp: BigInt(325),
      },
    });
    await prisma.guestXPTransaction.createMany({
      data: [
        {
          guestIdentityId: guestId,
          amount: 100,
          reason: 'MATCH_REWARD',
          idempotencyKey: `guest-conversion-test:${guestId}:xp:1`,
        },
        {
          guestIdentityId: guestId,
          amount: 225,
          reason: 'MATCH_REWARD',
          idempotencyKey: `guest-conversion-test:${guestId}:xp:2`,
        },
      ],
    });

    const result = await guests.convert({
      principalType: PrincipalType.GUEST,
      principalId: guestId,
      sessionId: guestSessionId,
    }, {
      email: `conversion-${randomUUID()}@example.test`,
      password: 'integration-test-password-strong',
      username: `player_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      displayName: 'Integration Player',
      refreshToken: started.tokens.refreshToken,
    }, randomBytes(32).toString('base64url'));

    const userId = result.principal.principalId;
    convertedUserIds.push(userId);

    expect(result.principal.principalType).toBe(PrincipalType.USER);
    expect(await accessGuard.authenticate(result.tokens.accessToken)).toEqual({
      principalType: PrincipalType.USER,
      principalId: userId,
      sessionId: result.session.sessionId,
    });

    const [guest, transferredProfile, oldSession, newSession, oldRefreshTokens, audit, userProgress, transferredXp, guestProgress] = await Promise.all([
      prisma.guestIdentity.findUnique({ where: { id: guestId } }),
      prisma.companionProfile.findUnique({ where: { id: companion.id } }),
      prisma.userSession.findUnique({ where: { id: guestSessionId } }),
      prisma.userSession.findUnique({ where: { id: result.session.sessionId } }),
      prisma.refreshToken.findMany({ where: { sessionId: guestSessionId } }),
      prisma.identityAuditEvent.findFirst({
        where: { principalType: PrincipalType.GUEST, principalId: guestId, eventType: 'GUEST_IDENTITY_CONVERTED' },
      }),
      prisma.userProgress.findUnique({ where: { userId } }),
      prisma.xPTransaction.findMany({ where: { userId } }),
      prisma.guestProgress.findUnique({ where: { guestIdentityId: guestId } }),
    ]);

    expect(guest?.status).toBe(GuestIdentityStatus.CONVERTED);
    expect(guest?.convertedToUserId).toBe(userId);
    expect(guest?.convertedAt).toBeInstanceOf(Date);
    expect(transferredProfile).toMatchObject({
      id: companion.id,
      userId,
      guestIdentityId: null,
    });
    expect(oldSession?.revokedAt).toBeInstanceOf(Date);
    expect(newSession).toMatchObject({ userId, guestIdentityId: null, revokedAt: null });
    expect(oldRefreshTokens.length).toBeGreaterThan(0);
    expect(oldRefreshTokens.every((token) => token.revokedAt instanceof Date)).toBe(true);
    expect(audit).toBeTruthy();
    expect(userProgress).toMatchObject({
      userId,
      level: 3,
      currentLevelXp: 25,
      totalXp: BigInt(325),
    });
    expect(transferredXp).toHaveLength(2);
    expect(transferredXp.every((event) =>
      event.reason === 'GUEST_CONVERSION_TRANSFER' &&
      event.idempotencyKey.startsWith(`guest-conversion:${guestId}:xp:`),
    )).toBe(true);
    expect(guestProgress?.transferredAt).toBeInstanceOf(Date);

    await expect(accessGuard.authenticate(started.tokens.accessToken)).rejects.toThrow();
    await expect(
      sessions.refresh(started.tokens.refreshToken, randomBytes(32).toString('base64url'), 'refresh-integration-secondary'),
    ).rejects.toThrow();
    expect(result.emailVerification).toEqual({ required: true, verified: false });
  });

  it('serializes two real concurrent conversions of the same guest and transfers progression exactly once', async () => {
    const started = await startGuest();
    const guestId = started.principal.principalId;
    const guestSessionId = started.session.sessionId;
    const suffix = randomUUID();
    const emails = [
      `duplicate-conversion-a-${suffix}@example.test`,
      `duplicate-conversion-b-${suffix}@example.test`,
    ];
    const usernames = [
      `duplicate_a_${suffix.replace(/-/g, '').slice(0, 12)}`,
      `duplicate_b_${suffix.replace(/-/g, '').slice(0, 12)}`,
    ];

    const companion = await prisma.companionProfile.create({
      data: { guestIdentityId: guestId },
    });
    await prisma.guestProgress.create({
      data: {
        guestIdentityId: guestId,
        level: 1,
        currentLevelXp: 17,
        totalXp: BigInt(17),
      },
    });
    await prisma.guestXPTransaction.create({
      data: {
        guestIdentityId: guestId,
        amount: 17,
        reason: 'MATCH_REWARD',
        idempotencyKey: `duplicate-conversion:${guestId}:xp:v1`,
      },
    });

    const principal = {
      principalType: PrincipalType.GUEST,
      principalId: guestId,
      sessionId: guestSessionId,
    };
    const convert = (index: number) => guests.convert(principal, {
      email: emails[index],
      password: 'integration-test-password-strong',
      username: usernames[index],
      displayName: `Concurrent Conversion ${index}`,
      refreshToken: started.tokens.refreshToken,
    }, randomBytes(32).toString('base64url'));

    const outcomes = await Promise.allSettled([convert(0), convert(1)]);
    const successful = outcomes.find((outcome) => outcome.status === 'fulfilled');
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');

    expect(successful?.status).toBe('fulfilled');
    expect(rejected?.status).toBe('rejected');
    if (!successful || successful.status !== 'fulfilled') {
      throw new Error('Exactly one concurrent guest conversion must succeed');
    }
    if (rejected?.status === 'rejected') {
      expect(rejected.reason.getStatus?.()).toBe(401);
    }

    const convertedUserId = successful.value.principal.principalId;
    convertedUserIds.push(convertedUserId);

    const [guest, users, transferredProfile, oldSession, userSessions, userProgress, userXpEvents, guestProgress, guestXpEvents] = await Promise.all([
      prisma.guestIdentity.findUniqueOrThrow({ where: { id: guestId } }),
      prisma.user.findMany({ where: { email: { in: emails } } }),
      prisma.companionProfile.findUnique({ where: { id: companion.id } }),
      prisma.userSession.findUniqueOrThrow({ where: { id: guestSessionId } }),
      prisma.userSession.findMany({ where: { userId: convertedUserId } }),
      prisma.userProgress.findUnique({ where: { userId: convertedUserId } }),
      prisma.xPTransaction.findMany({ where: { userId: convertedUserId } }),
      prisma.guestProgress.findUnique({ where: { guestIdentityId: guestId } }),
      prisma.guestXPTransaction.findMany({ where: { guestIdentityId: guestId } }),
    ]);

    expect(guest).toMatchObject({
      status: GuestIdentityStatus.CONVERTED,
      convertedToUserId: convertedUserId,
    });
    expect(users).toHaveLength(1);
    expect(users[0].id).toBe(convertedUserId);
    expect(transferredProfile).toMatchObject({
      id: companion.id,
      userId: convertedUserId,
      guestIdentityId: null,
    });
    expect(oldSession.revokedAt).toBeInstanceOf(Date);
    expect(userSessions).toHaveLength(1);
    expect(userSessions[0]).toMatchObject({ userId: convertedUserId, revokedAt: null });
    expect(userProgress?.totalXp).toBe(BigInt(17));
    expect(userXpEvents).toHaveLength(1);
    expect(userXpEvents[0]).toMatchObject({
      amount: 17,
      reason: 'GUEST_CONVERSION_TRANSFER',
      idempotencyKey: `guest-conversion:${guestId}:xp:${guestXpEvents[0]?.id}:v1`,
    });
    expect(guestProgress?.transferredAt).toBeInstanceOf(Date);
    expect(guestXpEvents).toHaveLength(1);
  });

  it.each(['settlement-first', 'conversion-first'] as const)('preserves exactly-once XP when guest conversion runs %s relative to completed-match settlement', async (ordering) => {
    const started = await startGuest();
    const guestId = started.principal.principalId;
    const opponent = await prisma.user.create({
      data: { username: `settlement-opponent-${randomUUID()}`, displayName: 'Settlement Opponent' },
    });
    convertedUserIds.push(opponent.id);

    const matchCompletedAt = new Date();
    const match = await prisma.match.create({
      data: {
        mode: MatchMode.ONE_V_ONE,
        status: MatchStatus.COMPLETED,
        currentRound: 1,
        roundsTarget: 10,
        startedAt: new Date(matchCompletedAt.getTime() - 60_000),
        completedAt: matchCompletedAt,
      },
    });
    matchIds.push(match.id);

    const [guestParticipant, opponentParticipant] = await Promise.all([
      prisma.matchParticipant.create({
        data: {
          matchId: match.id,
          guestIdentityId: guestId,
          participantKey: `guest:${guestId}`,
          participantType: ParticipantType.HUMAN,
          language: 'en',
          status: ParticipantStatus.COMPLETED,
          score: 10,
          finishedAt: matchCompletedAt,
        },
      }),
      prisma.matchParticipant.create({
        data: {
          matchId: match.id,
          userId: opponent.id,
          participantKey: `user:${opponent.id}`,
          participantType: ParticipantType.HUMAN,
          language: 'en',
          status: ParticipantStatus.COMPLETED,
          score: 5,
          finishedAt: matchCompletedAt,
        },
      }),
    ]);
    const question = await prisma.question.create({
      data: {
        canonicalLanguage: 'en',
        answerType: 'FREE_TEXT',
        canonicalPrompt: 'Name the red planet.',
        answerKey: 'Mars',
        gradingRubric: { requiredConcepts: ['Mars'] },
        localized: { en: { prompt: 'Name the red planet.' } },
        timeLimitSeconds: 30,
        contentVersion: `guest-settlement-race-${randomUUID()}`,
      },
    });
    questionIds.push(question.id);
    const round = await prisma.round.create({
      data: {
        matchId: match.id,
        roundNumber: 1,
        questionId: question.id,
        startedAt: new Date(matchCompletedAt.getTime() - 30_000),
        deadlineAt: matchCompletedAt,
        completedAt: matchCompletedAt,
      },
    });
    await prisma.answer.createMany({
      data: [
        {
          matchId: match.id,
          roundId: round.id,
          participantId: guestParticipant.id,
          responseText: 'Mars',
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: JudgeDecision.CORRECT,
          elapsedMs: 2_000,
          points: 10,
        },
        {
          matchId: match.id,
          roundId: round.id,
          participantId: opponentParticipant.id,
          responseText: 'Venus',
          status: AnswerStatus.ANSWERED,
          judgeStatus: JudgeStatus.COMPLETED,
          decision: JudgeDecision.INCORRECT,
          elapsedMs: 3_000,
          points: 0,
        },
      ],
    });
    await prisma.matchResult.create({
      data: {
        matchId: match.id,
        winnerParticipantId: guestParticipant.id,
        resultSummary: {
          outcome: 'SCORE_WIN',
          roundsPlayed: 1,
          winnerParticipantId: guestParticipant.id,
          finalScores: { [guestParticipant.id]: 10, [opponentParticipant.id]: 5 },
        },
        completedAt: matchCompletedAt,
      },
    });

    const convertGuest = () => guests.convert({
      principalType: PrincipalType.GUEST,
      principalId: guestId,
      sessionId: started.session.sessionId,
    }, {
      email: `settlement-order-${ordering}-${randomUUID()}@example.test`,
      password: 'integration-test-password-strong',
      username: `settlement_order_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      displayName: 'Converted Settlement Player',
      refreshToken: started.tokens.refreshToken,
    }, randomBytes(32).toString('base64url'));

    let conversion: Awaited<ReturnType<typeof guests.convert>>;
    if (ordering === 'settlement-first') {
      // First prove settlement writes the expected guest and opponent ledgers.
      await prisma.$transaction((tx) =>
        settlement.settleCompletedMatch(tx, match.id),
      );

      const [preConversionProgress, preConversionXp, preConversionOpponentProgress] = await Promise.all([
        prisma.guestProgress.findUnique({ where: { guestIdentityId: guestId } }),
        prisma.guestXPTransaction.findMany({ where: { guestIdentityId: guestId, matchId: match.id } }),
        prisma.userProgress.findUnique({ where: { userId: opponent.id } }),
      ]);
      expect(preConversionProgress?.totalXp).toBe(BigInt(17));
      expect(preConversionXp).toHaveLength(1);
      expect(preConversionXp[0]).toMatchObject({ amount: 17, reason: 'MATCH_REWARD' });
      expect(preConversionOpponentProgress?.totalXp).toBe(BigInt(11));
      conversion = await convertGuest();
    } else {
      // Conversion-first must still let settlement resolve the converted guest to the new user.
      conversion = await convertGuest();
      await prisma.$transaction((tx) =>
        settlement.settleCompletedMatch(tx, match.id),
      );
    }
    const userId = conversion.principal.principalId;
    convertedUserIds.push(userId);

    const [guest, guestProgress, userProgress, userXpEvents, guestXpEvents, opponentProgress] = await Promise.all([
      prisma.guestIdentity.findUniqueOrThrow({ where: { id: guestId } }),
      prisma.guestProgress.findUnique({ where: { guestIdentityId: guestId } }),
      prisma.userProgress.findUnique({ where: { userId } }),
      prisma.xPTransaction.findMany({ where: { userId, matchId: match.id } }),
      prisma.guestXPTransaction.findMany({ where: { guestIdentityId: guestId, matchId: match.id } }),
      prisma.userProgress.findUnique({ where: { userId: opponent.id } }),
    ]);

    expect(guest.status).toBe(GuestIdentityStatus.CONVERTED);
    expect(guest.convertedToUserId).toBe(userId);
    expect(userProgress?.totalXp).toBe(BigInt(17));
    expect(userXpEvents).toHaveLength(1);
    expect(userXpEvents[0]).toMatchObject({ amount: 17 });
    expect(['MATCH_REWARD', 'GUEST_CONVERSION_TRANSFER']).toContain(userXpEvents[0].reason);
    expect(guestXpEvents.length).toBeLessThanOrEqual(1);
    if (guestXpEvents.length === 1) {
      expect(guestXpEvents[0].amount).toBe(17);
      expect(guestProgress?.transferredAt).toBeInstanceOf(Date);
      expect(userXpEvents[0].reason).toBe('GUEST_CONVERSION_TRANSFER');
    } else {
      expect(guestProgress).toBeNull();
      expect(userXpEvents[0].reason).toBe('MATCH_REWARD');
    }
    expect(opponentProgress?.totalXp).toBe(BigInt(11));
  });

  it.each(['conversion-first', 'settlement-first'] as const)(
    'preserves XP when %s wins the real PostgreSQL GuestIdentity lock race',
    async (ordering) => {
      const started = await startGuest();
      const guestId = started.principal.principalId;
      const opponent = await prisma.user.create({
        data: { username: 'lock-race-opponent-' + randomUUID(), displayName: 'Lock Race Opponent' },
      });
      convertedUserIds.push(opponent.id);

      const completedAt = new Date();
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

      const [guestParticipant, opponentParticipant] = await Promise.all([
        prisma.matchParticipant.create({
          data: {
            matchId: match.id,
            guestIdentityId: guestId,
            participantKey: 'guest:' + guestId,
            participantType: ParticipantType.HUMAN,
            language: 'en',
            status: ParticipantStatus.COMPLETED,
            score: 10,
            finishedAt: completedAt,
          },
        }),
        prisma.matchParticipant.create({
          data: {
            matchId: match.id,
            userId: opponent.id,
            participantKey: 'user:' + opponent.id,
            participantType: ParticipantType.HUMAN,
            language: 'en',
            status: ParticipantStatus.COMPLETED,
            score: 5,
            finishedAt: completedAt,
          },
        }),
      ]);
      const question = await prisma.question.create({
        data: {
          canonicalLanguage: 'en',
          answerType: 'FREE_TEXT',
          canonicalPrompt: 'Name the red planet.',
          answerKey: 'Mars',
          gradingRubric: { requiredConcepts: ['Mars'] },
          localized: { en: { prompt: 'Name the red planet.' } },
          timeLimitSeconds: 30,
          contentVersion: 'guest-lock-race-' + randomUUID(),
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
            participantId: guestParticipant.id,
            responseText: 'Mars',
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: JudgeDecision.CORRECT,
            elapsedMs: 2_000,
            points: 10,
          },
          {
            matchId: match.id,
            roundId: round.id,
            participantId: opponentParticipant.id,
            responseText: 'Venus',
            status: AnswerStatus.ANSWERED,
            judgeStatus: JudgeStatus.COMPLETED,
            decision: JudgeDecision.INCORRECT,
            elapsedMs: 3_000,
            points: 0,
          },
        ],
      });
      await prisma.matchResult.create({
        data: {
          matchId: match.id,
          winnerParticipantId: guestParticipant.id,
          resultSummary: {
            outcome: 'SCORE_WIN',
            roundsPlayed: 1,
            winnerParticipantId: guestParticipant.id,
            finalScores: { [guestParticipant.id]: 10, [opponentParticipant.id]: 5 },
          },
          completedAt,
        },
      });

      const convertGuest = () => guests.convert({
        principalType: PrincipalType.GUEST,
        principalId: guestId,
        sessionId: started.session.sessionId,
      }, {
        email: 'guest-lock-race-' + ordering + '-' + randomUUID() + '@example.test',
        password: 'integration-test-password-strong',
        username: 'guest_lock_race_' + randomUUID().replace(/-/g, '').slice(0, 12),
        displayName: 'Lock Race Converted Player',
        refreshToken: started.tokens.refreshToken,
      }, randomBytes(32).toString('base64url'));

      // Hold the actual row lock so both production transactions enter its
      // PostgreSQL wait queue in a known order before it is released.
      let releaseBlocker!: () => void;
      let signalBlockerReady!: () => void;
      const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve; });
      const blockerReady = new Promise<void>((resolve) => { signalBlockerReady = resolve; });
      const blockerTransaction = prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe(
          'SELECT "id" FROM "GuestIdentity" WHERE "id" = $1::uuid FOR UPDATE',
          guestId,
        );
        signalBlockerReady();
        await blockerGate;
      });

      const waitForGuestLockWaiters = async (expected: number) => {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
            "SELECT COUNT(*)::bigint AS count FROM pg_stat_activity " +
            "WHERE datname = current_database() AND wait_event_type = 'Lock' " +
            "AND query ILIKE '%GuestIdentity%' AND query ILIKE '%FOR UPDATE%'",
          );
          if (Number(rows[0]?.count ?? 0n) >= expected) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('Timed out waiting for ' + expected + ' GuestIdentity row-lock waiter(s)');
      };

      let conversion: Awaited<ReturnType<typeof guests.convert>> | undefined;
      let settlementPromise: Promise<void> | undefined;
      try {
        await blockerReady;
        if (ordering === 'conversion-first') {
          const conversionPromise = convertGuest();
          await waitForGuestLockWaiters(1);
          settlementPromise = prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, match.id));
          await waitForGuestLockWaiters(2);
          releaseBlocker();
          conversion = await conversionPromise;
          await settlementPromise;
        } else {
          settlementPromise = prisma.$transaction((tx) => settlement.settleCompletedMatch(tx, match.id));
          await waitForGuestLockWaiters(1);
          const conversionPromise = convertGuest();
          await waitForGuestLockWaiters(2);
          releaseBlocker();
          await settlementPromise;
          conversion = await conversionPromise;
        }
        await blockerTransaction;
      } finally {
        releaseBlocker();
        await blockerTransaction.catch(() => undefined);
      }

      if (!conversion) throw new Error('Guest conversion did not return a result');
      const userId = conversion.principal.principalId;
      convertedUserIds.push(userId);

      const [guest, guestProgress, userProgress, userXpEvents, guestXpEvents, opponentProgress] = await Promise.all([
        prisma.guestIdentity.findUniqueOrThrow({ where: { id: guestId } }),
        prisma.guestProgress.findUnique({ where: { guestIdentityId: guestId } }),
        prisma.userProgress.findUnique({ where: { userId } }),
        prisma.xPTransaction.findMany({ where: { userId, matchId: match.id } }),
        prisma.guestXPTransaction.findMany({ where: { guestIdentityId: guestId, matchId: match.id } }),
        prisma.userProgress.findUnique({ where: { userId: opponent.id } }),
      ]);

      expect(guest).toMatchObject({
        status: GuestIdentityStatus.CONVERTED,
        convertedToUserId: userId,
      });
      expect(userProgress?.totalXp).toBe(BigInt(17));
      expect(userXpEvents).toHaveLength(1);
      expect(userXpEvents[0]).toMatchObject({ amount: 17 });
      expect(['MATCH_REWARD', 'GUEST_CONVERSION_TRANSFER']).toContain(userXpEvents[0].reason);
      expect(guestXpEvents.length).toBeLessThanOrEqual(1);
      if (guestXpEvents.length === 1) {
        expect(guestXpEvents[0]).toMatchObject({ amount: 17, reason: 'MATCH_REWARD' });
        expect(guestProgress?.transferredAt).toBeInstanceOf(Date);
        expect(userXpEvents[0].reason).toBe('GUEST_CONVERSION_TRANSFER');
      } else {
        expect(guestProgress).toBeNull();
        expect(userXpEvents[0].reason).toBe('MATCH_REWARD');
      }
      expect(opponentProgress?.totalXp).toBe(BigInt(11));
    },
    30_000,
  );

  it('lists only registered-user sessions and marks the authenticated session', async () => {
    const first = await createRegisteredUser();
    const other = await createRegisteredUser();
    const additional = await createAdditionalUserSession(first.user.id);
    const principal = {
      principalType: PrincipalType.USER,
      principalId: first.user.id,
      sessionId: first.credentials.session.sessionId,
    };

    const result = await sessions.listSessions(principal, `session-list-${randomUUID()}`);
    const ids = result.sessions.map((session) => session.sessionId);
    expect(ids).toContain(first.credentials.session.sessionId);
    expect(ids).toContain(additional.session.sessionId);
    expect(ids).not.toContain(other.credentials.session.sessionId);
    expect(result.sessions.find((session) => session.isCurrent)?.sessionId).toBe(first.credentials.session.sessionId);
  });

  it('enforces the real PostgreSQL IP and principal limits for session listing', async () => {
    const created = await createRegisteredUser();
    const principal = {
      principalType: PrincipalType.USER,
      principalId: created.user.id,
      sessionId: created.credentials.session.sessionId,
    };
    const ip = `session-list-rate-ip-${randomUUID()}`;

    values.SESSION_LIST_PRINCIPAL_MAX_ATTEMPTS = '100';
    values.SESSION_LIST_IP_MAX_ATTEMPTS = '1';
    try {
      await expect(sessions.listSessions(principal, ip)).resolves.toMatchObject({ sessions: expect.any(Array) });
      await expect(sessions.listSessions(principal, ip)).rejects.toMatchObject({ status: 429 });
    } finally {
      values.SESSION_LIST_IP_MAX_ATTEMPTS = '100';
    }

    values.SESSION_LIST_PRINCIPAL_MAX_ATTEMPTS = '2';
    try {
      await expect(sessions.listSessions(principal, `session-list-rate-principal-a-${randomUUID()}`))
        .resolves.toMatchObject({ sessions: expect.any(Array) });
      await expect(sessions.listSessions(principal, `session-list-rate-principal-b-${randomUUID()}`))
        .rejects.toMatchObject({ status: 429 });
    } finally {
      values.SESSION_LIST_PRINCIPAL_MAX_ATTEMPTS = '100';
    }
  });

  it("logs out a registered user's current session and invalidates its access and refresh credentials", async () => {
    const created = await createRegisteredUser();
    const principal = {
      principalType: PrincipalType.USER,
      principalId: created.user.id,
      sessionId: created.credentials.session.sessionId,
    };

    await expect(sessions.logout(principal, `session-logout-${randomUUID()}`)).resolves.toEqual({ success: true });
    const [session, refreshTokens] = await Promise.all([
      prisma.userSession.findUniqueOrThrow({ where: { id: principal.sessionId } }),
      prisma.refreshToken.findMany({ where: { sessionId: principal.sessionId } }),
    ]);
    expect(session.revokedAt).toBeInstanceOf(Date);
    expect(refreshTokens.length).toBeGreaterThan(0);
    expect(refreshTokens.every((token) => token.revokedAt instanceof Date)).toBe(true);
    expect(refreshTokens.every((token) => token.retryResponseCiphertext === null && token.retryResponseExpiresAt === null)).toBe(true);
    await expect(accessGuard.authenticate(created.credentials.tokens.accessToken)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('atomically revokes user sessions and matching refresh tokens during a concurrent new login', async () => {
    const created = await createRegisteredUser();
    const second = await createAdditionalUserSession(created.user.id);
    const principal = {
      principalType: PrincipalType.USER,
      principalId: created.user.id,
      sessionId: created.credentials.session.sessionId,
    };

    const [logoutResult, concurrentLogin] = await Promise.all([
      sessions.logoutAll(principal, `session-logout-all-${randomUUID()}`),
      createAdditionalUserSession(created.user.id),
    ]);
    expect(logoutResult.success).toBe(true);
    expect(logoutResult.revokedSessions).toBeGreaterThanOrEqual(2);

    const sessionsAfter = await prisma.userSession.findMany({
      where: { userId: created.user.id },
      include: { refreshTokens: true },
    });
    expect(sessionsAfter).toHaveLength(3);
    expect(sessionsAfter.find((session) => session.id === created.credentials.session.sessionId)?.revokedAt).toBeInstanceOf(Date);
    expect(sessionsAfter.find((session) => session.id === second.session.sessionId)?.revokedAt).toBeInstanceOf(Date);

    for (const session of sessionsAfter) {
      for (const token of session.refreshTokens) {
        if (session.revokedAt) {
          expect(token.revokedAt).toBeInstanceOf(Date);
          expect(token.retryResponseCiphertext).toBeNull();
          expect(token.retryResponseExpiresAt).toBeNull();
        } else {
          expect(token.revokedAt).toBeNull();
        }
      }
    }

    const concurrentSession = sessionsAfter.find((session) => session.id === concurrentLogin.session.sessionId);
    expect(concurrentSession).toBeDefined();
    if (concurrentSession?.revokedAt) {
      await expect(accessGuard.authenticate(concurrentLogin.tokens.accessToken)).rejects.toBeInstanceOf(UnauthorizedException);
    } else {
      await expect(accessGuard.authenticate(concurrentLogin.tokens.accessToken)).resolves.toMatchObject({
        principalType: PrincipalType.USER,
        principalId: created.user.id,
        sessionId: concurrentLogin.session.sessionId,
      });
    }
  });

  it('revokes an owned registered-user session but never a session belonging to another account', async () => {
    const owner = await createRegisteredUser();
    const foreign = await createRegisteredUser();
    const ownAdditional = await createAdditionalUserSession(owner.user.id);
    const principal = {
      principalType: PrincipalType.USER,
      principalId: owner.user.id,
      sessionId: owner.credentials.session.sessionId,
    };

    await expect(
      sessions.revokeSession(principal, foreign.credentials.session.sessionId, `session-revoke-foreign-${randomUUID()}`),
    ).rejects.toBeInstanceOf(NotFoundException);
    const foreignSessionBefore = await prisma.userSession.findUniqueOrThrow({
      where: { id: foreign.credentials.session.sessionId },
    });
    expect(foreignSessionBefore.revokedAt).toBeNull();

    await expect(
      sessions.revokeSession(principal, ownAdditional.session.sessionId, `session-revoke-own-${randomUUID()}`),
    ).resolves.toEqual({ success: true, revoked: true });
    const [ownSession, ownTokens] = await Promise.all([
      prisma.userSession.findUniqueOrThrow({ where: { id: ownAdditional.session.sessionId } }),
      prisma.refreshToken.findMany({ where: { sessionId: ownAdditional.session.sessionId } }),
    ]);
    expect(ownSession.revokedAt).toBeInstanceOf(Date);
    expect(ownTokens.length).toBeGreaterThan(0);
    expect(ownTokens.every((token) => token.revokedAt instanceof Date)).toBe(true);
  });


  it('enforces atomic PostgreSQL profile-update limits independently for USER and GUEST principals', async () => {
    const created = await createRegisteredUser();
    const guest = await startGuest();
    const guestPrincipal = { ...guest.principal, sessionId: guest.session.sessionId };
    const userPrincipal = {
      principalType: PrincipalType.USER,
      principalId: created.user.id,
      sessionId: created.credentials.session.sessionId,
    };
    values.PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS = '1';
    try {
      const outcomes = await Promise.allSettled([
        profiles.updateMyProfile(userPrincipal, { displayName: 'Profile Update A' }),
        profiles.updateMyProfile(userPrincipal, { displayName: 'Profile Update B' }),
      ]);
      expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = outcomes.find((result) => result.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ status: 429 });
      expect(rejected.reason.getResponse()).toMatchObject({ retryAfterSeconds: expect.any(Number) });

      const userAfter = await prisma.user.findUniqueOrThrow({ where: { id: created.user.id } });
      expect(['Profile Update A', 'Profile Update B']).toContain(userAfter.displayName);

      await expect(profiles.updateMyProfile(guestPrincipal, { displayName: 'Guest Profile Updated' }))
        .resolves.toMatchObject({ principalType: PrincipalType.GUEST });
      await expect(profiles.updateMyProfile(guestPrincipal, { displayName: 'Guest Profile Blocked' }))
        .rejects.toMatchObject({ status: 429 });
      const guestAfter = await prisma.guestIdentity.findUniqueOrThrow({ where: { id: guest.principal.principalId } });
      expect(guestAfter.displayName).toBe('Guest Profile Updated');
    } finally {
      values.PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS = '100';
    }
  });


});
