import { BadRequestException, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { EmailDeliveryService } from './email-delivery.service';
import { EmailVerificationService } from './email-verification.service';

describe('EmailVerificationService', () => {
  let service: EmailVerificationService;
  let prisma: any;
  let tx: any;
  let delivery: { isConfigured: jest.Mock; sendVerificationEmail: jest.Mock };
  let config: { get: jest.Mock };
  let sharedRateLimit: { consume: jest.Mock };

  beforeEach(() => {
    tx = {
      emailVerificationToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({}) },
      user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      identityAuditEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      user: { findUnique: jest.fn() },
      emailVerificationToken: { findUnique: jest.fn() },
      identityAuditEvent: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn((callback: (t: any) => Promise<unknown>) => callback(tx)),
    };
    delivery = { isConfigured: jest.fn().mockReturnValue(true), sendVerificationEmail: jest.fn().mockResolvedValue(undefined) };
    config = { get: jest.fn((key: string) => ({
      EMAIL_VERIFICATION_TOKEN_TTL_SECONDS: '86400',
      EMAIL_VERIFICATION_RESEND_MAX_ATTEMPTS: '3',
      EMAIL_VERIFICATION_RESEND_WINDOW_SECONDS: '3600',
      EMAIL_VERIFICATION_RESEND_IP_MAX_ATTEMPTS: '10',
      EMAIL_VERIFICATION_RESEND_IP_WINDOW_SECONDS: '3600',
      EMAIL_VERIFICATION_VERIFY_IP_MAX_ATTEMPTS: '30',
      EMAIL_VERIFICATION_VERIFY_IP_WINDOW_SECONDS: '900',
    })[key]) };
    sharedRateLimit = {
      consume: jest.fn().mockResolvedValue({
        allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 60, resetAt: new Date(Date.now() + 60000),
      }),
    };
    service = new EmailVerificationService(
      prisma as PrismaService,
      config as unknown as ConfigService,
      delivery as unknown as EmailDeliveryService,
      sharedRateLimit as unknown as SharedRateLimitService,
    );
  });

  it('stores only a SHA-256 hash and sends a high-entropy token', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'player@example.com', emailVerifiedAt: null, status: 'ACTIVE' });
    expect(await service.issueAndSend('u1')).toBe('SENT');
    const data = tx.emailVerificationToken.create.mock.calls[0][0].data;
    const raw = delivery.sendVerificationEmail.mock.calls[0][1];
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data.tokenHash).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(data.tokenHash).not.toBe(raw);
  });

  it('does not issue tokens without SMTP configuration', async () => {
    delivery.isConfigured.mockReturnValue(false);
    expect(await service.issueAndSend('u1')).toBe('NOT_CONFIGURED');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('consumes a valid token and verifies the user in a transaction', async () => {
    const token = 'A'.repeat(43);
    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: 't1', userId: 'u1', consumedAt: null, expiresAt: new Date(Date.now() + 60000),
      user: { status: 'ACTIVE', email: 'player@example.com' },
    });
    expect(await service.verify(token, '203.0.113.7')).toEqual({ verified: true });
    expect(sharedRateLimit.consume).toHaveBeenCalledWith(
      'email.verification.verify.ip', '203.0.113.7', 30, 900,
    );
    expect(sharedRateLimit.consume.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.emailVerificationToken.findUnique.mock.invocationCallOrder[0],
    );
    expect(sharedRateLimit.consume.mock.calls[0][1]).not.toBe(token);
    expect(tx.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'u1', status: 'ACTIVE', emailVerifiedAt: null },
    }));
  });

  it('rejects verification attempts over the shared IP limit before token lookup', async () => {
    sharedRateLimit.consume.mockResolvedValue({
      allowed: false, limit: 30, remaining: 0, retryAfterSeconds: 120, resetAt: new Date(Date.now() + 120000),
    });
    await expect(service.verify('A'.repeat(43), '203.0.113.7')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: expect.objectContaining({ retryAfterSeconds: 120 }),
    });
    expect(prisma.emailVerificationToken.findUnique).not.toHaveBeenCalled();
  });

  it('rejects an unknown token', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValue(null);
    await expect(service.verify('A'.repeat(43), '203.0.113.7')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an expired token without consuming it', async () => {
    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: 'expired', userId: 'u1', consumedAt: null, expiresAt: new Date(Date.now() - 1000),
      user: { status: 'ACTIVE', email: 'player@example.com' },
    });
    await expect(service.verify('A'.repeat(43), '203.0.113.7')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rate-limits resend by both user and IP using the shared store', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'player@example.com', emailVerifiedAt: null, status: 'ACTIVE' });
    const principal = { principalType: 'USER', principalId: 'u1', sessionId: 's1' } as any;
    await service.resend(principal, '203.0.113.7');
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(1, 'email.verification.resend.user', 'u1', 3, 3600);
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(2, 'email.verification.resend.ip', '203.0.113.7', 10, 3600);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it('rejects resend over either shared limit before user lookup', async () => {
    sharedRateLimit.consume.mockImplementation(async (scope: string) => ({
      allowed: scope !== 'email.verification.resend.ip',
      limit: 10, remaining: 0, retryAfterSeconds: 75, resetAt: new Date(Date.now() + 75000),
    }));
    const principal = { principalType: 'USER', principalId: 'u1', sessionId: 's1' } as any;
    await expect(service.resend(principal, '203.0.113.7')).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: expect.objectContaining({ retryAfterSeconds: 75 }),
    });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects guest principals from the resend endpoint', async () => {
    await expect(service.resend({
      principalType: 'GUEST', principalId: 'g1', sessionId: 's1',
    } as any, '203.0.113.7')).rejects.toBeInstanceOf(ForbiddenException);
    expect(sharedRateLimit.consume).not.toHaveBeenCalled();
  });
});
