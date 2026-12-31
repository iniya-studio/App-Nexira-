import { ForbiddenException } from '@nestjs/common';
import { PrincipalType, QuickBattleWeeklyEventStatus } from '@prisma/client';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { QuickBattleWeeklyReadService } from './quick-battle-weekly-read.service';

describe('QuickBattleWeeklyReadService', () => {
  const now = new Date('2026-12-30T12:00:00.000Z');
  const event = {
    id: 'event-1',
    startAt: new Date('2026-12-28T00:00:00.000Z'),
    endAt: new Date('2027-01-04T00:00:00.000Z'),
    status: QuickBattleWeeklyEventStatus.OPEN,
  };
  const user: AuthenticatedPrincipal = {
    principalType: PrincipalType.USER,
    principalId: 'user-1',
    sessionId: 'session-1',
  };
  const guest: AuthenticatedPrincipal = {
    principalType: PrincipalType.GUEST,
    principalId: 'guest-1',
    sessionId: 'session-guest',
  };

  function setup() {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ now }]),
      quickBattleWeeklyEvent: {
        upsert: jest.fn().mockResolvedValue(event),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      quickBattleWeeklyEntry: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      quickBattleWeeklySnapshot: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1', username: 'milad-test', displayName: 'Player',
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    return {
      prisma,
      service: new QuickBattleWeeklyReadService(prisma as never),
    };
  }

  it('rejects guest principals before reading weekly ranking data', async () => {
    const { prisma, service } = setup();
    await expect(service.getCurrent(guest)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.quickBattleWeeklyEvent.upsert).not.toHaveBeenCalled();
  });

  it('creates/reads the current UTC event and returns an explicit no-entry state', async () => {
    const { prisma, service } = setup();
    const result = await service.getMyPosition(user);
    expect(prisma.quickBattleWeeklyEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { startAt: new Date('2026-12-28T00:00:00.000Z') },
      create: {
        startAt: new Date('2026-12-28T00:00:00.000Z'),
        endAt: new Date('2027-01-04T00:00:00.000Z'),
      },
    }));
    expect(result).toEqual({ event, entry: null });
  });

  it('bounds leaderboard page size and preserves the requested offset', async () => {
    const { prisma, service } = setup();
    const result = await service.getCurrent(user, '500', '12');
    expect(prisma.quickBattleWeeklyEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 12,
      take: 100,
    }));
    expect(result).toMatchObject({ limit: 100, offset: 12, totalEntries: 0, rows: [] });
  });

  it('serves paginated immutable standings for a closed historical event', async () => {
    const { prisma, service } = setup();
    prisma.quickBattleWeeklyEvent.findFirst.mockResolvedValue({
      id: 'event-closed',
      startAt: new Date('2026-12-21T00:00:00.000Z'),
      endAt: new Date('2026-12-28T00:00:00.000Z'),
      closedAt: new Date('2026-12-28T00:00:02.000Z'),
      snapshot: {
        entryCount: 1,
        winnerUserIds: ['user-1'],
        standings: [{
          rank: 1,
          userId: 'user-1',
          bestMatchId: 'match-1',
          totalPoints: 900,
          correctAnswers: 9,
          accuracyPercent: 90,
          totalElapsedMs: 100000,
          completedAt: '2026-12-22T10:00:00.000Z',
        }],
      },
    });
    prisma.user.findMany.mockResolvedValue([{
      id: 'user-1', username: 'milad-test', displayName: 'Player',
    }]);
    const result = await service.getHistoricalEvent(user, 'event-closed');
    expect(result).toMatchObject({
      totalEntries: 1,
      rows: [{
        rank: 1,
        userId: 'user-1',
        totalPoints: 900,
        isWinner: true,
        user: { username: 'milad-test', displayName: 'Player' },
      }],
    });
    expect(prisma.quickBattleWeeklyEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'event-closed', status: QuickBattleWeeklyEventStatus.CLOSED },
      select: expect.objectContaining({
        snapshot: { select: { standings: true, winnerUserIds: true, entryCount: true } },
      }),
    }));
    expect(prisma.quickBattleWeeklyEntry.findUnique).not.toHaveBeenCalled();
    expect(prisma.quickBattleWeeklyEntry.findMany).not.toHaveBeenCalled();
    expect(prisma.quickBattleWeeklyEntry.count).not.toHaveBeenCalled();
  });

  it('returns the authenticated user competition rank and best-match summary', async () => {
    const { prisma, service } = setup();
    prisma.quickBattleWeeklyEntry.findUnique.mockResolvedValue({
      userId: 'user-1',
      bestMatchId: 'match-1',
      totalPoints: 800,
      correctAnswers: 8,
      totalElapsedMs: 120000,
      completedAt: new Date('2026-12-29T10:00:00.000Z'),
    });
    prisma.quickBattleWeeklyEntry.count.mockResolvedValue(2);
    const result = await service.getMyPosition(user);
    expect(result).toMatchObject({
      event,
      entry: {
        rank: 3,
        userId: 'user-1',
        bestMatchId: 'match-1',
        totalPoints: 800,
        correctAnswers: 8,
        accuracyPercent: 80,
        totalElapsedMs: 120000,
        user: { id: 'user-1', username: 'milad-test', displayName: 'Player' },
      },
    });
    expect(prisma.quickBattleWeeklyEntry.count).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        eventId: 'event-1',
        OR: expect.arrayContaining([
          { totalPoints: { gt: 800 } },
          { totalPoints: 800, correctAnswers: { gt: 8 } },
          { totalPoints: 800, correctAnswers: 8, totalElapsedMs: { lt: 120000 } },
          {
            totalPoints: 800,
            correctAnswers: 8,
            totalElapsedMs: 120000,
            completedAt: { lt: new Date('2026-12-29T10:00:00.000Z') },
          },
        ]),
      },
    }));
  });
});
