import { PrincipalType, Prisma } from '@prisma/client';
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
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
    return { service: new MatchRateLimitService(), tx, queryRaw };
  }

  it('uses a hashed principal bucket and a PostgreSQL atomic fixed-window upsert', async () => {
    const { service, tx, queryRaw } = setup(1);

    await expect(service.consume(tx, 'one-v-one:match-create', principal, 10)).resolves.toBe(true);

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

  it('creates independent buckets for each game mode and operation', async () => {
    const { service, tx, queryRaw } = setup(1);
    const scopes = [
      'one-v-one:match-create',
      'one-v-ai:match-create',
      'quick-battle:match-create',
      'one-v-one:match-answer',
      'one-v-ai:match-answer',
      'quick-battle:match-answer',
    ] as const;

    for (const scope of scopes) {
      await expect(service.consume(tx, scope, principal, 10)).resolves.toBe(true);
    }

    const bucketKeys = queryRaw.mock.calls.map((call) => call[1]);
    expect(bucketKeys).toHaveLength(scopes.length);
    expect(new Set(bucketKeys).size).toBe(scopes.length);
    expect(bucketKeys.every((key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key))).toBe(true);
  });

  it('returns a rejected decision after the counter exceeds the configured maximum', async () => {
    const { service, tx } = setup(3);

    await expect(service.consume(tx, 'one-v-ai:match-answer', principal, 2)).resolves.toBe(false);
  });

  it('rejects invalid limits before touching PostgreSQL', async () => {
    const { service, tx, queryRaw } = setup(1);

    await expect(service.consume(tx, 'quick-battle:match-create', principal, 0)).rejects.toThrow(
      'Match rate-limit maximum must be a positive integer',
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('propagates shared-store failures instead of falling back to process-local counters', async () => {
    const failure = new Error('database unavailable');
    const tx = { $queryRaw: jest.fn().mockRejectedValue(failure) } as unknown as Prisma.TransactionClient;
    const service = new MatchRateLimitService();

    await expect(service.consume(tx, 'one-v-one:match-create', principal, 10)).rejects.toBe(failure);
  });
});
