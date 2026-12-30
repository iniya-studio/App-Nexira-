import { Prisma, PrincipalType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { QuickBattleWeeklyReadService } from './quick-battle-weekly-read.service';

describe('Quick Battle weekly read PostgreSQL integration', () => {
  const prisma = new PrismaService();

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('converges concurrent current-event creators on one unique UTC week row', async () => {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    const offsetDays = Number.parseInt(suffix, 16) % 100_000;
    const referenceNow = new Date(
      new Date('2500-01-01T12:00:00.000Z').getTime() + offsetDays * 24 * 60 * 60 * 1000,
    );
    const startAt = new Date(Date.UTC(
      referenceNow.getUTCFullYear(),
      referenceNow.getUTCMonth(),
      referenceNow.getUTCDate(),
    ));
    startAt.setUTCDate(startAt.getUTCDate() - ((startAt.getUTCDay() + 6) % 7));

    const principal: AuthenticatedPrincipal = {
      principalType: PrincipalType.USER,
      principalId: '00000000-0000-4000-8000-000000000001',
      sessionId: 'weekly-read-concurrency-test',
    };
    const service = new QuickBattleWeeklyReadService(prisma);
    const clockSpy = jest.spyOn(prisma, '$queryRaw').mockReturnValue(
      Promise.resolve([{ now: referenceNow }]) as unknown as Prisma.PrismaPromise<unknown>,
    );

    try {
      expect(await prisma.quickBattleWeeklyEvent.findUnique({ where: { startAt } })).toBeNull();

      const responses = await Promise.all(
        Array.from({ length: 12 }, () => service.getCurrent(principal)),
      );
      const eventIds = new Set(responses.map((response) => response.event.id));
      const persisted = await prisma.quickBattleWeeklyEvent.findMany({
        where: { startAt },
        select: { id: true, startAt: true, endAt: true },
      });

      expect(eventIds.size).toBe(1);
      expect(persisted).toHaveLength(1);
      expect(persisted[0].id).toBe(responses[0].event.id);
      expect(persisted[0].startAt.toISOString()).toBe(startAt.toISOString());
      expect(persisted[0].endAt.getTime() - persisted[0].startAt.getTime()).toBe(
        7 * 24 * 60 * 60 * 1000,
      );
    } finally {
      clockSpy.mockRestore();
      await prisma.quickBattleWeeklyEvent.deleteMany({ where: { startAt } });
    }
  });
});
