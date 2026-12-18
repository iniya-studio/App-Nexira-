import * as argon2 from 'argon2';
import { ForbiddenException, HttpStatus, UnauthorizedException } from '@nestjs/common';
import { PrincipalType } from '@prisma/client';
import { PasswordLifecycleService } from './password-lifecycle.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { EmailDeliveryService } from './email-delivery.service';

describe('PasswordLifecycleService', () => {
  const user = { id: 'user-1', email: 'player@example.test', status: 'ACTIVE' };
  const principal = { principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 'current-session' };
  let service: PasswordLifecycleService;
  let prisma: any;
  let tx: any;
  let delivery: any;
  let sharedRateLimit: any;
  beforeEach(() => {
    tx = {
      passwordResetToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({}) },
      user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      accountCredential: { upsert: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      userSession: { findMany: jest.fn().mockResolvedValue([{ id: 'current-session' }, { id: 'other-session' }]), updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      identityAuditEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      user: { findUnique: jest.fn(), findFirst: jest.fn() },
      passwordResetToken: { findUnique: jest.fn() },
      $transaction: jest.fn((callback: (transaction: any) => unknown) => callback(tx)),
    };
    delivery = { isPasswordResetConfigured: jest.fn().mockReturnValue(true), sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined) };
    const config = { get: jest.fn((key: string) => ({
      PASSWORD_RESET_TOKEN_TTL_SECONDS: '1800', PASSWORD_FORGOT_EMAIL_MAX_ATTEMPTS: '3', PASSWORD_FORGOT_EMAIL_WINDOW_SECONDS: '3600',
      PASSWORD_FORGOT_IP_MAX_ATTEMPTS: '10', PASSWORD_FORGOT_IP_WINDOW_SECONDS: '3600',
      PASSWORD_RESET_IP_MAX_ATTEMPTS: '30', PASSWORD_RESET_IP_WINDOW_SECONDS: '900',
      PASSWORD_CHANGE_USER_MAX_ATTEMPTS: '5', PASSWORD_CHANGE_USER_WINDOW_SECONDS: '900',
      PASSWORD_CHANGE_IP_MAX_ATTEMPTS: '20', PASSWORD_CHANGE_IP_WINDOW_SECONDS: '900', ARGON2_MEMORY_COST_KIB: '1024',
      ARGON2_TIME_COST: '2', ARGON2_PARALLELISM: '1',
    })[key]) };
    sharedRateLimit = { consume: jest.fn().mockResolvedValue({
      allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 60, resetAt: new Date(Date.now() + 60000),
    }) };
    service = new PasswordLifecycleService(prisma as PrismaService, config as unknown as ConfigService, delivery as EmailDeliveryService, sharedRateLimit as any);
  });

  it('rate-limits forgot-password by normalized email and IP before user lookup', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await service.requestReset(' Player@Example.Test ', '203.0.113.8');
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'password.forgot.email', 'player@example.test', 3, 3600);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'password.forgot.ip', '203.0.113.8', 10, 3600);
    expect(sharedRateLimit.consume.mock.invocationCallOrder[0]).toBeLessThan(prisma.user.findUnique.mock.invocationCallOrder[0]);
    expect(sharedRateLimit.consume.mock.invocationCallOrder[1]).toBeLessThan(prisma.user.findUnique.mock.invocationCallOrder[0]);
  });
  it('rejects forgot-password over either shared limit before user lookup', async () => {
    sharedRateLimit.consume.mockImplementation(async (scope: string) => ({
      allowed: scope !== 'password.forgot.ip', limit: 10, remaining: 0, retryAfterSeconds: 90, resetAt: new Date(Date.now() + 90000),
    }));
    await expect(service.requestReset('player@example.test', '203.0.113.8')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS, response: expect.objectContaining({ retryAfterSeconds: 90 }),
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
  it('returns the same accepted response for an unknown email', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.requestReset('missing@example.test', '127.0.0.1')).resolves.toEqual({ accepted: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not create a token if reset delivery is not configured', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    delivery.isPasswordResetConfigured.mockReturnValue(false);
    await expect(service.requestReset(user.email, '127.0.0.1')).resolves.toEqual({ accepted: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('persists only a hash and sends the raw token through email', async () => {
    prisma.user.findUnique.mockResolvedValue(user);
    await service.requestReset(user.email, '127.0.0.1');
    const storedHash = tx.passwordResetToken.create.mock.calls[0][0].data.tokenHash;
    const sentToken = delivery.sendPasswordResetEmail.mock.calls[0][1];
    expect(storedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sentToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(storedHash).not.toBe(sentToken);
  });

  it('rejects malformed tokens without a database lookup', async () => {
    await expect(service.resetPassword('invalid', 'a-long-and-strong-password', '203.0.113.8')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sharedRateLimit.consume).toHaveBeenCalledWith('password.reset.ip', '203.0.113.8', 30, 900);
    expect(prisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
  });

  it('rejects password reset over the shared IP limit before token lookup', async () => {
    sharedRateLimit.consume.mockResolvedValue({ allowed: false, limit: 30, remaining: 0, retryAfterSeconds: 120, resetAt: new Date(Date.now() + 120000) });
    await expect(service.resetPassword('A'.repeat(43), 'a-long-and-strong-password', '203.0.113.8')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS, response: expect.objectContaining({ retryAfterSeconds: 120 }),
    });
    expect(prisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
  });
  it('updates credentials and revokes all sessions in a reset transaction', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-1', userId: user.id, consumedAt: null, expiresAt: new Date(Date.now() + 60000), user,
    });
    const result = await service.resetPassword('A'.repeat(43), 'a-long-and-strong-password', '203.0.113.8');
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'reset-1', consumedAt: null }) }));
    expect(tx.accountCredential.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: user.id } }));
    expect(tx.userSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: user.id, revokedAt: null } }));
    expect(tx.refreshToken.updateMany).toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it('rejects a reset if another request has already consumed the token', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-1', userId: user.id, consumedAt: null, expiresAt: new Date(Date.now() + 60000), user,
    });
    tx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.resetPassword('A'.repeat(43), 'a-long-and-strong-password', '203.0.113.8')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.accountCredential.upsert).not.toHaveBeenCalled();
  });

  it('rate-limits password change by user and IP before credential lookup', async () => {
    const passwordHash = await argon2.hash('current-password', { type: argon2.argon2id, memoryCost: 1024, timeCost: 2, parallelism: 1 });
    prisma.user.findFirst.mockResolvedValue({ credential: { id: 'credential-1', passwordHash } });
    await service.changePassword(principal, 'current-password', 'a-new-strong-password', '203.0.113.9');
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'password.change.user', principal.principalId, 5, 900);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'password.change.ip', '203.0.113.9', 20, 900);
    expect(sharedRateLimit.consume.mock.invocationCallOrder[0]).toBeLessThan(prisma.user.findFirst.mock.invocationCallOrder[0]);
    expect(sharedRateLimit.consume.mock.invocationCallOrder[1]).toBeLessThan(prisma.user.findFirst.mock.invocationCallOrder[0]);
  });

  it('rejects password change over the user limit before credential lookup', async () => {
    sharedRateLimit.consume.mockImplementation(async (scope: string) => ({
      allowed: scope !== 'password.change.user', limit: 5, remaining: 0,
      retryAfterSeconds: 180, resetAt: new Date(Date.now() + 180000),
    }));
    await expect(service.changePassword(principal, 'current-password', 'a-new-strong-password', '203.0.113.9')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS, response: expect.objectContaining({ retryAfterSeconds: 180 }),
    });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('rejects password change over the IP limit before credential lookup', async () => {
    sharedRateLimit.consume.mockImplementation(async (scope: string) => ({
      allowed: scope !== 'password.change.ip', limit: 20, remaining: 0,
      retryAfterSeconds: 240, resetAt: new Date(Date.now() + 240000),
    }));
    await expect(service.changePassword(principal, 'current-password', 'a-new-strong-password', '203.0.113.9')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS, response: expect.objectContaining({ retryAfterSeconds: 240 }),
    });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('fails closed when the shared limiter is unavailable', async () => {
    sharedRateLimit.consume.mockRejectedValue(new Error('rate limit store unavailable'));
    await expect(service.changePassword(principal, 'current-password', 'a-new-strong-password', '203.0.113.9')).rejects.toThrow('rate limit store unavailable');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('rejects password changes from guests', async () => {
    await expect(service.changePassword(
      { principalType: PrincipalType.GUEST, principalId: 'guest-1', sessionId: 'guest-session' },
      'current-password', 'a-long-and-strong-password', '203.0.113.9',
    )).rejects.toBeInstanceOf(ForbiddenException);
    expect(sharedRateLimit.consume).not.toHaveBeenCalled();
  });

  it('preserves the current session during authenticated password change', async () => {
    const passwordHash = await argon2.hash('current-password', { type: argon2.argon2id, memoryCost: 1024, timeCost: 2, parallelism: 1 });
    prisma.user.findFirst.mockResolvedValue({ credential: { id: 'credential-1', passwordHash } });
    await service.changePassword(principal, 'current-password', 'a-new-strong-password', '203.0.113.9');
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: user.id, consumedAt: null } }));
    expect(tx.userSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: user.id, id: { not: principal.sessionId } }),
    }));
  });
});
