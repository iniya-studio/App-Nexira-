import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrincipalType, Prisma, QuickBattleWeeklyEventStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

type WeeklyStanding = {
  rank: number;
  userId: string;
  bestMatchId: string;
  totalPoints: number;
  correctAnswers: number;
  accuracyPercent: number;
  totalElapsedMs: number;
  completedAt: string;
};

function pageValue(raw: string | undefined, fallback: number, maximum: number): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, maximum);
}

function asStandings(value: Prisma.JsonValue): WeeklyStanding[] {
  if (!Array.isArray(value)) {
    throw new Error('Closed weekly event snapshot standings are not an array');
  }
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('Closed weekly event snapshot contains an invalid standing at index ' + index);
    }
    const item = raw as Prisma.JsonObject;
    const standing: WeeklyStanding = {
      rank: typeof item.rank === 'number' ? item.rank : Number.NaN,
      userId: typeof item.userId === 'string' ? item.userId : '',
      bestMatchId: typeof item.bestMatchId === 'string' ? item.bestMatchId : '',
      totalPoints: typeof item.totalPoints === 'number' ? item.totalPoints : Number.NaN,
      correctAnswers: typeof item.correctAnswers === 'number' ? item.correctAnswers : Number.NaN,
      accuracyPercent: typeof item.accuracyPercent === 'number' ? item.accuracyPercent : Number.NaN,
      totalElapsedMs: typeof item.totalElapsedMs === 'number' ? item.totalElapsedMs : Number.NaN,
      completedAt: typeof item.completedAt === 'string' ? item.completedAt : '',
    };
    if (
      !Number.isSafeInteger(standing.rank) || standing.rank < 1 ||
      !standing.userId || !standing.bestMatchId ||
      !Number.isSafeInteger(standing.totalPoints) ||
      !Number.isSafeInteger(standing.correctAnswers) ||
      !Number.isSafeInteger(standing.accuracyPercent) ||
      !Number.isSafeInteger(standing.totalElapsedMs) ||
      !Number.isFinite(Date.parse(standing.completedAt))
    ) {
      throw new Error('Closed weekly event snapshot contains malformed standing data at index ' + index);
    }
    return standing;
  });
}

@Injectable()
export class QuickBattleWeeklyReadService {
  constructor(private readonly prisma: PrismaService) {}

  async getCurrent(principal: AuthenticatedPrincipal, rawLimit?: string, rawOffset?: string) {
    this.assertRegistered(principal);
    const limit = pageValue(rawLimit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    const offset = pageValue(rawOffset, 0, 100000);
    const clock = await this.prisma.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    const now = clock[0]?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error('Database clock did not return a valid weekly leaderboard timestamp');
    }
    const startAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    startAt.setUTCDate(startAt.getUTCDate() - ((startAt.getUTCDay() + 6) % 7));
    const endAt = new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    const event = await this.getOrCreateEvent(startAt, endAt);

    if (event.status === QuickBattleWeeklyEventStatus.CLOSED) {
      const snapshot = await this.prisma.quickBattleWeeklySnapshot.findUnique({
        where: { eventId: event.id },
        select: { standings: true, entryCount: true },
      });
      if (!snapshot) throw new Error('Closed weekly event is missing its immutable snapshot');
      const standings = asStandings(snapshot.standings);
      const page = standings.slice(offset, offset + limit);
      const users = await this.prisma.user.findMany({
        where: { id: { in: page.map((row) => row.userId) } },
        select: { id: true, username: true, displayName: true },
      });
      const profiles = new Map(users.map((user) => [user.id, user]));
      return {
        event: { id: event.id, startAt: event.startAt, endAt: event.endAt, status: event.status },
        totalEntries: snapshot?.entryCount ?? 0,
        limit,
        offset,
        rows: page.map((row) => ({
          ...row,
          user: profiles.get(row.userId) ?? null,
        })),
      };
    }

    const [totalEntries, entries] = await Promise.all([
      this.prisma.quickBattleWeeklyEntry.count({ where: { eventId: event.id } }),
      this.prisma.quickBattleWeeklyEntry.findMany({
        where: { eventId: event.id },
        orderBy: [
          { totalPoints: 'desc' },
          { correctAnswers: 'desc' },
          { totalElapsedMs: 'asc' },
          { completedAt: 'asc' },
          { userId: 'asc' },
        ],
        skip: offset,
        take: limit,
        select: {
          userId: true, bestMatchId: true, totalPoints: true, correctAnswers: true,
          totalElapsedMs: true, completedAt: true,
          user: { select: { id: true, username: true, displayName: true } },
        },
      }),
    ]);
    const rows = await Promise.all(entries.map(async (entry) => ({
      rank: await this.rankForEntry(event.id, entry),
      userId: entry.userId,
      bestMatchId: entry.bestMatchId,
      totalPoints: entry.totalPoints,
      correctAnswers: entry.correctAnswers,
      accuracyPercent: entry.correctAnswers * 10,
      totalElapsedMs: entry.totalElapsedMs,
      completedAt: entry.completedAt,
      user: entry.user,
    })));
    return {
      event: { id: event.id, startAt: event.startAt, endAt: event.endAt, status: event.status },
      totalEntries,
      limit,
      offset,
      rows,
    };
  }

  async getMyPosition(principal: AuthenticatedPrincipal) {
    this.assertRegistered(principal);
    const clock = await this.prisma.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    const now = clock[0]?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error('Database clock did not return a valid weekly position timestamp');
    }
    const startAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    startAt.setUTCDate(startAt.getUTCDate() - ((startAt.getUTCDay() + 6) % 7));
    const endAt = new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    const event = await this.getOrCreateEvent(startAt, endAt);
    if (event.status === QuickBattleWeeklyEventStatus.CLOSED) {
      const snapshot = await this.prisma.quickBattleWeeklySnapshot.findUnique({
        where: { eventId: event.id }, select: { standings: true },
      });
      if (!snapshot) throw new Error('Closed weekly event is missing its immutable snapshot');
      const own = asStandings(snapshot.standings).find((row) => row.userId === principal.principalId);
      if (!own) return { event, entry: null };
      return { event, entry: { ...own, user: await this.profile(principal.principalId) } };
    }
    const entry = await this.prisma.quickBattleWeeklyEntry.findUnique({
      where: { eventId_userId: { eventId: event.id, userId: principal.principalId } },
      select: {
        userId: true, bestMatchId: true, totalPoints: true, correctAnswers: true,
        totalElapsedMs: true, completedAt: true,
      },
    });
    if (!entry) return { event, entry: null };
    return {
      event,
      entry: {
        rank: await this.rankForEntry(event.id, entry),
        ...entry,
        accuracyPercent: entry.correctAnswers * 10,
        user: await this.profile(principal.principalId),
      },
    };
  }

  async getHistoricalEvent(
    principal: AuthenticatedPrincipal,
    eventId: string,
    rawLimit?: string,
    rawOffset?: string,
  ) {
    this.assertRegistered(principal);
    const limit = pageValue(rawLimit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    const offset = pageValue(rawOffset, 0, 100000);
    const event = await this.prisma.quickBattleWeeklyEvent.findFirst({
      where: { id: eventId, status: QuickBattleWeeklyEventStatus.CLOSED },
      select: {
        id: true, startAt: true, endAt: true, closedAt: true,
        snapshot: { select: { standings: true, winnerUserIds: true, entryCount: true } },
      },
    });
    if (!event) throw new NotFoundException('Closed weekly event not found');
    if (!event.snapshot) throw new Error('Closed weekly event is missing its immutable snapshot');
    const standings = asStandings(event.snapshot.standings);
    const page = standings.slice(offset, offset + limit);
    const users = await this.prisma.user.findMany({
      where: { id: { in: page.map((row) => row.userId) } },
      select: { id: true, username: true, displayName: true },
    });
    const profiles = new Map(users.map((user) => [user.id, user]));
    const winnerIds = Array.isArray(event.snapshot.winnerUserIds)
      ? event.snapshot.winnerUserIds.filter((id): id is string => typeof id === 'string')
      : [];
    return {
      event: {
        id: event.id, startAt: event.startAt, endAt: event.endAt, closedAt: event.closedAt,
      },
      totalEntries: event.snapshot.entryCount,
      limit,
      offset,
      rows: page.map((row) => ({
        ...row,
        user: profiles.get(row.userId) ?? null,
        isWinner: winnerIds.includes(row.userId),
      })),
    };
  }

  async getHistory(principal: AuthenticatedPrincipal, rawLimit?: string, rawOffset?: string) {
    this.assertRegistered(principal);
    const limit = pageValue(rawLimit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    const offset = pageValue(rawOffset, 0, 100000);
    const [totalEvents, events] = await Promise.all([
      this.prisma.quickBattleWeeklyEvent.count({ where: { status: QuickBattleWeeklyEventStatus.CLOSED } }),
      this.prisma.quickBattleWeeklyEvent.findMany({
        where: { status: QuickBattleWeeklyEventStatus.CLOSED, snapshot: { isNot: null } },
        orderBy: { startAt: 'desc' },
        skip: offset,
        take: limit,
        select: {
          id: true, startAt: true, endAt: true, closedAt: true,
          snapshot: { select: { entryCount: true, winnerUserIds: true } },
        },
      }),
    ]);
    const winnerIds = [...new Set(events.flatMap((event) => (
      Array.isArray(event.snapshot?.winnerUserIds)
        ? event.snapshot.winnerUserIds.filter((id): id is string => typeof id === 'string')
        : []
    )))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: winnerIds } },
      select: { id: true, username: true, displayName: true },
    });
    const profiles = new Map(users.map((user) => [user.id, user]));
    return {
      totalEvents,
      limit,
      offset,
      events: events.map((event) => ({
        id: event.id,
        startAt: event.startAt,
        endAt: event.endAt,
        closedAt: event.closedAt,
        entryCount: event.snapshot?.entryCount ?? 0,
        winners: (Array.isArray(event.snapshot?.winnerUserIds)
          ? event.snapshot.winnerUserIds.filter((id): id is string => typeof id === 'string')
          : []).map((userId) => ({ userId, user: profiles.get(userId) ?? null })),
      })),
    };
  }

  private async getOrCreateEvent(startAt: Date, endAt: Date) {
    try {
      return await this.prisma.quickBattleWeeklyEvent.upsert({
        where: { startAt },
        create: { startAt, endAt },
        update: {},
        select: { id: true, startAt: true, endAt: true, status: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.quickBattleWeeklyEvent.findUnique({
          where: { startAt },
          select: { id: true, startAt: true, endAt: true, status: true },
        });
        if (existing) return existing;
      }
      throw error;
    }
  }

  private async rankForEntry(eventId: string, entry: {
    totalPoints: number; correctAnswers: number; totalElapsedMs: number; completedAt: Date;
  }): Promise<number> {
    const betterCount = await this.prisma.quickBattleWeeklyEntry.count({
      where: {
        eventId,
        OR: [
          { totalPoints: { gt: entry.totalPoints } },
          { totalPoints: entry.totalPoints, correctAnswers: { gt: entry.correctAnswers } },
          {
            totalPoints: entry.totalPoints,
            correctAnswers: entry.correctAnswers,
            totalElapsedMs: { lt: entry.totalElapsedMs },
          },
          {
            totalPoints: entry.totalPoints,
            correctAnswers: entry.correctAnswers,
            totalElapsedMs: entry.totalElapsedMs,
            completedAt: { lt: entry.completedAt },
          },
        ],
      },
    });
    return betterCount + 1;
  }

  private async profile(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, displayName: true },
    });
  }

  private assertRegistered(principal: AuthenticatedPrincipal): void {
    if (principal.principalType !== PrincipalType.USER) {
      throw new ForbiddenException('Weekly Quick Battle rankings require a registered account');
    }
  }
}
