import { HttpException, HttpStatus } from '@nestjs/common';
import { PrincipalType } from '@prisma/client';
import { AuthenticatedPrincipal } from '../../modules/identity/authenticated-principal';
import { SharedRateLimitService } from './shared-rate-limit.service';
import { SocialRateLimitService } from './social-rate-limit.service';

describe('SocialRateLimitService', () => {
  const principal: AuthenticatedPrincipal = {
    principalType: PrincipalType.USER,
    principalId: 'user-123',
    sessionId: 'session-123',
  };
  let sharedRateLimit: { consume: jest.Mock };
  let service: SocialRateLimitService;

  beforeEach(() => {
    sharedRateLimit = {
      consume: jest.fn().mockResolvedValue({
        allowed: true, limit: 10, remaining: 9, retryAfterSeconds: 60, resetAt: new Date(),
      }),
    };
    service = new SocialRateLimitService(sharedRateLimit as unknown as SharedRateLimitService);
  });

  it('uses the authenticated principal as the primary bucket subject', async () => {
    await service.enforce('friends.search', principal, 20, 60);
    expect(sharedRateLimit.consume).toHaveBeenCalledWith(
      'social.friends.search.principal', 'USER:user-123', 20, 60,
    );
  });

  it('applies the independent trusted-IP bucket after the principal bucket', async () => {
    await service.enforce('friends.search', principal, 20, 60, '203.0.113.10', {
      maxAttempts: 60, windowSeconds: 60,
    });
    expect(sharedRateLimit.consume.mock.calls).toEqual([
      ['social.friends.search.principal', 'USER:user-123', 20, 60],
      ['social.friends.search.ip', '203.0.113.10', 60, 60],
    ]);
  });

  it('returns HTTP 429 with retryAfterSeconds when the principal bucket is exhausted', async () => {
    sharedRateLimit.consume.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 37 });
    try {
      await service.enforce('friends.search', principal, 20, 60);
      throw new Error('Expected rate limit rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((error as HttpException).getResponse()).toMatchObject({
        statusCode: 429, retryAfterSeconds: 37,
      });
    }
    expect(sharedRateLimit.consume).toHaveBeenCalledTimes(1);
  });

  it('does not consume the IP bucket when the principal bucket rejects', async () => {
    sharedRateLimit.consume.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 12 });
    await expect(service.enforce('friends.send-request', principal, 5, 900, '203.0.113.10', {
      maxAttempts: 30, windowSeconds: 900,
    })).rejects.toBeInstanceOf(HttpException);
    expect(sharedRateLimit.consume).toHaveBeenCalledTimes(1);
  });

  it('fails closed when a required trusted IP is unavailable', async () => {
    await expect(service.enforce('friends.search', principal, 20, 60, undefined, {
      maxAttempts: 60, windowSeconds: 60,
    })).rejects.toThrow('Trusted request IP is required');
  });
});
