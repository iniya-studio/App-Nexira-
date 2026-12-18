import { HttpException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessTokenService } from '../identity/access-token.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { SessionService } from './session.service';

describe('SessionService refresh rate limiting', () => {
  const prisma = { $transaction: jest.fn() };
  const config = {
    get: (key: string) => key === 'NEXIRA_RATE_LIMIT_HMAC_SECRET' ? '0123456789abcdef0123456789abcdef' : undefined,
  };
  const sharedRateLimit = { consume: jest.fn() };
  let service: SessionService;

  beforeEach(() => {
    jest.clearAllMocks();
    sharedRateLimit.consume.mockResolvedValue({
      allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 60, resetAt: new Date(),
    });
    service = new SessionService(
      prisma as unknown as PrismaService,
      config as unknown as ConfigService,
      {} as unknown as AccessTokenService,
      sharedRateLimit as unknown as SharedRateLimitService,
    );
  });

  it('applies the IP limit before validating malformed credentials or opening a transaction', async () => {
    await expect(service.refresh('bad-token', 'bad-key', '203.0.113.8'))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(sharedRateLimit.consume).toHaveBeenCalledWith('session.refresh.ip', '203.0.113.8', 30, 900);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns HTTP 429 and never opens a transaction when the IP scope is blocked', async () => {
    sharedRateLimit.consume.mockResolvedValueOnce({
      allowed: false, limit: 30, remaining: 0, retryAfterSeconds: 37, resetAt: new Date(),
    });
    try {
      await service.refresh('bad-token', 'bad-key', '203.0.113.9');
      throw new Error('Expected rate limit rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).getResponse()).toMatchObject({ retryAfterSeconds: 37 });
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses a keyed fingerprint, never the raw refresh token, for the token-specific scope', async () => {
    const token = 'r'.repeat(43);
    sharedRateLimit.consume
      .mockResolvedValueOnce({ allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 60, resetAt: new Date() })
      .mockResolvedValueOnce({ allowed: false, limit: 10, remaining: 0, retryAfterSeconds: 60, resetAt: new Date() });
    try {
      await service.refresh(token, 'i'.repeat(43), '203.0.113.10');
      throw new Error('Expected token-specific rate limit rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    }
    const tokenScope = sharedRateLimit.consume.mock.calls[1];
    expect(tokenScope[0]).toBe('session.refresh.token');
    expect(tokenScope[1]).not.toBe(token);
    expect(tokenScope[1]).toMatch(/^[a-f0-9]{64}$/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('fails closed when the shared limiter is unavailable', async () => {
    sharedRateLimit.consume.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.refresh('bad-token', 'bad-key', '203.0.113.11'))
      .rejects.toThrow('database unavailable');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
