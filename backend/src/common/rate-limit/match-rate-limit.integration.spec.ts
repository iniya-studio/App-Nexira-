import { createHash, randomUUID } from 'node:crypto';
import { PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchRateLimitService } from './match-rate-limit.service';

describe('Per-mode match rate limit PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const firstInstance = new MatchRateLimitService();
  const secondInstance = new MatchRateLimitService();
  const principal = {
    principalType: PrincipalType.GUEST,
    principalId: randomUUID(),
    sessionId: randomUUID(),
  };
  const scopes = [
    'one-v-one:match-create',
    'one-v-ai:match-create',
    'quick-battle:match-create',
    'one-v-one:match-answer',
    'one-v-ai:match-answer',
    'quick-battle:match-answer',
  ] as const;
  const bucketKeys = scopes.map((scope) =>
    createHash('sha256')
      .update(`nexira:match-rate-limit:v2:${scope}:${principal.principalType}:${principal.principalId}`)
      .digest('hex'),
  );
  const bucketKey = bucketKeys[0];
  const answerBucketKey = bucketKeys[3];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await prisma.matchRateLimit.deleteMany({ where: { bucketKey: { in: bucketKeys } } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('enforces one atomic counter across independent service instances and concurrent transactions', async () => {
    const maximum = 4;
    const attempts = 12;

    const decisions = await Promise.all(
      Array.from({ length: attempts }, (_, index) =>
        prisma.$transaction((tx) =>
          (index % 2 === 0 ? firstInstance : secondInstance).consume(
            tx,
            'one-v-one:match-create',
            principal,
            maximum,
            3600,
          ),
        ),
      ),
    );

    expect(decisions.filter(Boolean)).toHaveLength(maximum);
    expect(decisions.filter((allowed) => !allowed)).toHaveLength(attempts - maximum);

    const persisted = await prisma.matchRateLimit.findUniqueOrThrow({
      where: { bucketKey },
    });
    expect(persisted.attemptCount).toBe(attempts);
  });
  it('keeps 1v1 creation and answer attempts in separate principal-scoped buckets', async () => {
    await expect(
      prisma.$transaction((tx) => firstInstance.consume(tx, 'one-v-one:match-create', principal, 1, 3600)),
    ).resolves.toBe(true);
    await expect(
      prisma.$transaction((tx) => secondInstance.consume(tx, 'one-v-one:match-answer', principal, 1, 3600)),
    ).resolves.toBe(true);
    await expect(
      prisma.$transaction((tx) => secondInstance.consume(tx, 'one-v-one:match-create', principal, 1, 3600)),
    ).resolves.toBe(false);
    await expect(
      prisma.$transaction((tx) => firstInstance.consume(tx, 'one-v-one:match-answer', principal, 1, 3600)),
    ).resolves.toBe(false);

    const [creation, answer] = await Promise.all([
      prisma.matchRateLimit.findUniqueOrThrow({ where: { bucketKey } }),
      prisma.matchRateLimit.findUniqueOrThrow({ where: { bucketKey: answerBucketKey } }),
    ]);
    expect(creation.attemptCount).toBe(2);
    expect(answer.attemptCount).toBe(2);
  });

  it('isolates create and answer counters across all three game modes', async () => {
    for (const scope of scopes) {
      await expect(
        prisma.$transaction((tx) => firstInstance.consume(tx, scope, principal, 1, 3600)),
      ).resolves.toBe(true);
    }

    for (const scope of scopes) {
      await expect(
        prisma.$transaction((tx) => secondInstance.consume(tx, scope, principal, 1, 3600)),
      ).resolves.toBe(false);
    }

    const persisted = await prisma.matchRateLimit.findMany({
      where: { bucketKey: { in: bucketKeys } },
    });
    expect(persisted).toHaveLength(6);
    expect(persisted.every((bucket) => bucket.attemptCount === 2)).toBe(true);
  });

});
