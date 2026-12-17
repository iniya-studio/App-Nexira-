import { createHmac, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { SharedRateLimitService } from './shared-rate-limit.service';

describe('Shared rate limit PostgreSQL integration', () => {
  const firstPrisma = new PrismaService();
  const secondPrisma = new PrismaService();
  const secret = 'integration-test-secret-'.padEnd(48, 'x');
  const config = {
    get: (key: string) => key === 'NEXIRA_RATE_LIMIT_HMAC_SECRET' ? secret : undefined,
  } as unknown as ConfigService;
  const firstInstance = new SharedRateLimitService(firstPrisma, config);
  const secondInstance = new SharedRateLimitService(secondPrisma, config);
  const subject = `integration:${randomUUID()}`;

  beforeAll(async () => {
    await Promise.all([firstPrisma.$connect(), secondPrisma.$connect()]);
  });

  afterAll(async () => {
    const keys = [
      ['integration.concurrent', subject],
      ['integration.scope-a', `${subject}:isolated`],
      ['integration.scope-b', `${subject}:isolated`],
      ['integration.scope-a', `${subject}:isolated:other`],
    ].map(([scope, keySubject]) => createHmac('sha256', secret)
      .update(`nexira:shared-rate-limit:v1:${scope}:3600:${keySubject}`)
      .digest('hex'));
    await firstPrisma.sharedRateLimitBucket.deleteMany({ where: { bucketKey: { in: keys } } });
    await Promise.all([firstPrisma.$disconnect(), secondPrisma.$disconnect()]);
  });

  it('enforces one atomic fixed-window counter across independent service instances', async () => {
    const maximum = 5;
    const attempts = 20;
    const decisions = await Promise.all(
      Array.from({ length: attempts }, (_, index) =>
        (index % 2 === 0 ? firstInstance : secondInstance).consume(
          'integration.concurrent',
          subject,
          maximum,
          3600,
        ),
      ),
    );

    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(maximum);
    expect(decisions.filter((decision) => !decision.allowed)).toHaveLength(attempts - maximum);
    expect(decisions.every((decision) => decision.remaining >= 0)).toBe(true);
    expect(decisions.every((decision) => decision.retryAfterSeconds >= 1)).toBe(true);
  });

  it('isolates counters by scope and subject', async () => {
    const isolatedSubject = `${subject}:isolated`;
    await expect(firstInstance.consume('integration.scope-a', isolatedSubject, 1, 3600))
      .resolves.toMatchObject({ allowed: true, remaining: 0 });
    await expect(secondInstance.consume('integration.scope-b', isolatedSubject, 1, 3600))
      .resolves.toMatchObject({ allowed: true, remaining: 0 });
    await expect(secondInstance.consume('integration.scope-a', `${isolatedSubject}:other`, 1, 3600))
      .resolves.toMatchObject({ allowed: true, remaining: 0 });
    await expect(firstInstance.consume('integration.scope-a', isolatedSubject, 1, 3600))
      .resolves.toMatchObject({ allowed: false, remaining: 0 });
  });

  it('fails closed when the independent HMAC secret is missing or too short', async () => {
    const invalidConfig = { get: () => 'short' } as unknown as ConfigService;
    const invalidInstance = new SharedRateLimitService(firstPrisma, invalidConfig);
    await expect(invalidInstance.consume('integration.invalid-secret', subject, 1, 60))
      .rejects.toThrow('NEXIRA_RATE_LIMIT_HMAC_SECRET must contain at least 32 bytes');
  });
});
