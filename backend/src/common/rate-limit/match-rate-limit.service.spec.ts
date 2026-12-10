import { HttpException } from '@nestjs/common';
import { PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../modules/identity/authenticated-principal';
import { MatchRateLimitService } from './match-rate-limit.service';

describe('MatchRateLimitService', () => {
  const principal: AuthenticatedPrincipal = {
    principalType: PrincipalType.GUEST,
    principalId: 'guest-sensitive-id',
    sessionId: 'session-1',
  };

  function setup(attemptCount: number) {
    const queryRaw = jest.fn().mockResolvedValue([{ attemptCount }]);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    return { service: new MatchRateLimitService(prisma), queryRaw };
  }

  it('uses a hashed principal bucket and a PostgreSQL atomic fixed-window upsert', async () => {
    const { service, queryRaw } = setup(1);

    await expect(service.consume('match-create', principal, 10)).resolves.toBeUndefined();

    const [query] = queryRaw.mock.calls[0];
    const sql = query.join('');
    expect(sql).toContain('INSERT INTO "MatchRateLimit"');
    expect(sql).toContain('ON CONFLICT ("bucketKey") DO UPDATE');
    expect(sql).toContain('clock_timestamp()');
    expect(sql).not.toContain(principal.principalId);
    expect(queryRaw.mock.calls[0].slice(1)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^[a-f0-9]{64}$/)]),
    );
  });

  it('returns HTTP 429 after the shared counter exceeds the configured maximum', async () => {
    const { service } = setup(3);

    await expect(service.consume('match-answer', principal, 2))
      .rejects.toMatchObject({ status: 429 });
  });

  it('rejects invalid limits before touching PostgreSQL', async () => {
    const { service, queryRaw } = setup(1);

    await expect(service.consume('match-create', principal, 0)).rejects.toThrow(
      'Match rate-limit maximum must be a positive integer',
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('propagates shared-store failures instead of falling back to process-local counters', async () => {
    const failure = new Error('database unavailable');
    const prisma = { $queryRaw: jest.fn().mockRejectedValue(failure) } as unknown as PrismaService;
    const service = new MatchRateLimitService(prisma);

    await expect(service.consume('match-create', principal, 10)).rejects.toBe(failure);
  });
});
