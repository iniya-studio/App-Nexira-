import { ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessTokenService } from '../identity/access-token.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { SessionService } from './session.service';

describe('SessionService account controls', () => {
  const user: AuthenticatedPrincipal = { principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'current-session' };
  const guest: AuthenticatedPrincipal = { principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'guest-session' };
  const tx = {
    userSession: { findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    identityAuditEvent: { create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prisma = {
    userSession: { findMany: jest.fn() },
    $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
  };
  const sharedRateLimit = { consume: jest.fn() };
  let service: SessionService;

  beforeEach(() => {
    jest.clearAllMocks();
    sharedRateLimit.consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 45 });
    service = new SessionService(
      prisma as unknown as PrismaService,
      { get: jest.fn(() => undefined) } as never,
      {} as unknown as AccessTokenService,
      sharedRateLimit as unknown as SharedRateLimitService,
    );
    tx.userSession.findMany.mockResolvedValue([]);
    tx.userSession.findFirst.mockResolvedValue({ id: 'owned-session' });
    tx.userSession.updateMany.mockResolvedValue({ count: 1 });
    tx.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    tx.identityAuditEvent.create.mockResolvedValue({});
    tx.$queryRaw.mockResolvedValue([{ revokedSessions: 2 }]);
  });

  it('lists only the authenticated user sessions and marks the current one', async () => {
    const createdAt = new Date('2026-11-01T00:00:00.000Z');
    const expiresAt = new Date('2027-01-01T00:00:00.000Z');
    prisma.userSession.findMany.mockResolvedValue([
      { id: 'current-session', createdAt, expiresAt, revokedAt: null },
    ]);
    await expect(service.listSessions(user, '203.0.113.10')).resolves.toEqual({
      sessions: [{
        sessionId: 'current-session', createdAt, expiresAt, revokedAt: null, isCurrent: true, status: 'ACTIVE',
      }],
    });
    expect(prisma.userSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'user-1' }),
    }));
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.list.ip', '203.0.113.10', 120, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.list.principal', 'USER:user-1', 60, 900);
  });

  it('rate-limits guest attempts before denying session enumeration', async () => {
    await expect(service.listSessions(guest, '203.0.113.11')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.userSession.findMany).not.toHaveBeenCalled();
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.list.ip', '203.0.113.11', 120, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.list.principal', 'GUEST:guest-1', 60, 900);
  });

  it('logs out only the current principal session and revokes its refresh credentials', async () => {
    await expect(service.logout(guest, '203.0.113.12')).resolves.toEqual({ success: true });
    expect(tx.userSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'guest-session', revokedAt: null, guestIdentityId: 'guest-1' },
    }));
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { sessionId: 'guest-session', revokedAt: null },
      data: expect.objectContaining({ retryResponseCiphertext: null, retryResponseExpiresAt: null }),
    }));
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.logout.ip', '203.0.113.12', 60, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.logout.principal', 'GUEST:guest-1', 30, 900);
  });

  it('revokes all user sessions and refresh tokens in one PostgreSQL statement', async () => {
    await expect(service.logoutAll(user, '203.0.113.13')).resolves.toEqual({ success: true, revokedSessions: 2 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.identityAuditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: 'USER_SESSIONS_LOGOUT_ALL',
        metadata: { revokedSessions: 2 },
      }),
    }));
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.logout-all.ip', '203.0.113.13', 30, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.logout-all.principal', 'USER:user-1', 10, 900);
  });

  it('rate-limits guest attempts before denying logout-all', async () => {
    await expect(service.logoutAll(guest, '203.0.113.14')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.logout-all.ip', '203.0.113.14', 30, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.logout-all.principal', 'GUEST:guest-1', 10, 900);
  });

  it('revokes only a session owned by the authenticated user', async () => {
    await expect(service.revokeSession(user, 'owned-session', '203.0.113.15')).resolves.toEqual({ success: true, revoked: true });
    expect(tx.userSession.findFirst).toHaveBeenCalledWith({
      where: { id: 'owned-session', userId: 'user-1' },
      select: { id: true },
    });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { sessionId: 'owned-session', revokedAt: null },
      data: expect.objectContaining({ retryResponseCiphertext: null, retryResponseExpiresAt: null }),
    }));
  });

  it('rate-limits guest attempts before denying session revocation', async () => {
    await expect(service.revokeSession(guest, 'not-a-uuid', '203.0.113.19')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'session.revoke.ip', '203.0.113.19', 60, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'session.revoke.principal', 'GUEST:guest-1', 30, 900);
  });

  it('does not reveal or revoke another account session', async () => {
    tx.userSession.findFirst.mockResolvedValue(null);
    await expect(service.revokeSession(user, 'foreign-session', '203.0.113.16')).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.userSession.updateMany).not.toHaveBeenCalled();
    expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a rate-limited session operation before touching the database', async () => {
    sharedRateLimit.consume.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 37 });
    let error: unknown;
    try {
      await service.listSessions(user, '203.0.113.17');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({ retryAfterSeconds: 37 });
    expect(prisma.userSession.findMany).not.toHaveBeenCalled();
  });

  it('fails closed when the shared PostgreSQL rate limiter is unavailable', async () => {
    sharedRateLimit.consume.mockRejectedValueOnce(new Error('PostgreSQL unavailable'));
    await expect(service.logoutAll(user, '203.0.113.18')).rejects.toThrow('PostgreSQL unavailable');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
