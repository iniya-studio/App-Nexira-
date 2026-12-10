import { createHash, randomUUID } from 'node:crypto';
import { PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchRateLimitService } from './match-rate-limit.service';

describe('Shared match rate limit PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const firstInstance = new MatchRateLimitService();
  const secondInstance = new MatchRateLimitService();
  const principal = {
    principalType: PrincipalType.GUEST,
    principalId: randomUUID(),
    sessionId: randomUUID(),
  };
  const bucketKey = createHash('sha256')
    .update(`nexira:match-rate-limit:v1:match-create:${principal.principalType}:${principal.principalId}`)
    .digest('hex');
  const answerBucketKey = createHash('sha256')
    .update(`nexira:match-rate-limit:v1:match-answer:${principal.principalType}:${principal.principalId}`)
    .digest('hex');

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await prisma.matchRateLimit.deleteMany({ where: { bucketKey: { in: [bucketKey, answerBucketKey] } } });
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
            'match-create',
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
  it('keeps match creation and answer attempts in separate principal-scoped buckets', async () => {
    await expect(
      prisma.$transaction((tx) => firstInstance.consume(tx, 'match-create', principal, 1, 3600)),
    ).resolves.toBe(true);
    await expect(
      prisma.$transaction((tx) => secondInstance.consume(tx, 'match-answer', principal, 1, 3600)),
    ).resolves.toBe(true);
    await expect(
      prisma.$transaction((tx) => secondInstance.consume(tx, 'match-create', principal, 1, 3600)),
    ).resolves.toBe(false);
    await expect(
      prisma.$transaction((tx) => firstInstance.consume(tx, 'match-answer', principal, 1, 3600)),
    ).resolves.toBe(false);

    const [creation, answer] = await Promise.all([
      prisma.matchRateLimit.findUniqueOrThrow({ where: { bucketKey } }),
      prisma.matchRateLimit.findUniqueOrThrow({ where: { bucketKey: answerBucketKey } }),
    ]);
    expect(creation.attemptCount).toBe(2);
    expect(answer.attemptCount).toBe(2);
  });

});
