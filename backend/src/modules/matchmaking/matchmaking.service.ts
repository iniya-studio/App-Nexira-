import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import {
  GuestIdentityStatus,
  MatchmakingEntryStatus,
  MatchStatus,
  PrincipalType,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchRateLimitService } from '../../common/rate-limit/match-rate-limit.service';
import { isEnabledLocale, normalizeLocaleCode } from '../../common/localization/locale-registry';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { lockPrincipal, tryLockPrincipal } from '../identity/principal-lock';
import { MatchService } from '../match/match.service';
import { MatchmakingGateway } from './matchmaking.gateway';
import { isSupportedCategorySelection } from '../match/category-catalog';

function configuredPositiveInteger(name: string, fallback: number) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

type QueueEntry = {
  id: string;
  userId: string | null;
  guestIdentityId: string | null;
  category: string;
  subcategoryId: string | null;
  language: string;
  status: MatchmakingEntryStatus;
  matchId: string | null;
  queuedAt: Date;
  matchedAt: Date | null;
  cancelledAt: Date | null;
  expiresAt: Date | null;
};

@Injectable()
export class MatchmakingService {
  private readonly logger = new Logger(MatchmakingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly matches: MatchService,
    private readonly gateway: MatchmakingGateway,
    @Optional() private readonly rateLimits?: MatchRateLimitService,
  ) {}

  async enqueue(
    principal: AuthenticatedPrincipal,
    input: { category: string; subcategoryId?: string; language: string; idempotencyKey: string },
  ) {
    if (
      process.env.NODE_ENV !== 'test' &&
      process.env.NEXIRA_PUBLIC_1V1_ENABLED !== 'true'
    ) {
      throw new ServiceUnavailableException('Public 1v1 matchmaking is not enabled');
    }
    const category = input.category.trim().toLowerCase();
    const requestedLanguage = normalizeLocaleCode(input.language);
    const subcategoryId = input.subcategoryId?.trim().toLowerCase() || null;
    if (!isSupportedCategorySelection(category, subcategoryId)) throw new BadRequestException('Unsupported matchmaking category or subcategory');
    if (principal.principalType === PrincipalType.GUEST && !isEnabledLocale(requestedLanguage)) {
      throw new BadRequestException('Unsupported matchmaking language');
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      // Stable principal lock comes first so guest conversion and enqueue share one lock order.
      await lockPrincipal(tx, principal.principalType, principal.principalId);

      const principalData = principal.principalType === PrincipalType.USER
        ? { userId: principal.principalId, guestIdentityId: null }
        : { userId: null, guestIdentityId: principal.principalId };
      const clock = await tx.$queryRaw<Array<{ now: Date }>>`
        SELECT clock_timestamp() AS "now"
      `;
      const now = clock[0]?.now;
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new Error('Database clock did not return a valid matchmaking timestamp');
      }
      await this.assertActivePrincipal(tx, principal, now);
      const profileLanguage = principal.principalType === PrincipalType.USER
        ? (await tx.user.findUnique({ where: { id: principal.principalId }, select: { preferredLanguage: true } }))?.preferredLanguage
        : null;
      const language = normalizeLocaleCode(profileLanguage?.trim() || requestedLanguage);
      if (!isEnabledLocale(language)) throw new BadRequestException('Unsupported matchmaking language');

      // Locale is presentation metadata; category plus subcategory define the compatibility bucket.
      const bucket = `nexira:1v1:${category}:${subcategoryId ?? 'all'}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${bucket})) IS NULL AS locked`;

      const prior = await tx.matchmakingEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (prior && !this.ownsEntry(prior, principal)) {
        throw new ConflictException('Idempotency key is already in use');
      }
      if (prior && prior.status !== MatchmakingEntryStatus.WAITING) {
        return { state: this.toQueueState(prior), notificationPrincipals: [] as AuthenticatedPrincipal[] };
      }
      const activeMatch = await tx.matchmakingEntry.findFirst({
        where: {
          ...principalData,
          status: MatchmakingEntryStatus.MATCHED,
          match: { status: { in: [MatchStatus.WAITING, MatchStatus.READY, MatchStatus.ACTIVE] } },
        },
        select: { id: true },
      });
      if (activeMatch) throw new ConflictException('A 1v1 match is already active for this principal');
      if (this.rateLimits && !prior && process.env.NODE_ENV !== 'test') {
        const allowed = await this.rateLimits.consume(
          tx,
          'match-create',
          principal,
          configuredPositiveInteger('NEXIRA_MATCH_CREATE_MAX_ATTEMPTS_PER_MINUTE', 10),
        );
        if (!allowed) {
          return { rateLimited: true as const };
        }
      }
      const queueTtlSeconds = configuredPositiveInteger('NEXIRA_MATCHMAKING_QUEUE_TTL_SECONDS', 300);
      await tx.matchmakingEntry.updateMany({
        where: { ...principalData, status: MatchmakingEntryStatus.WAITING, expiresAt: { lte: now } },
        data: { status: MatchmakingEntryStatus.EXPIRED },
      });
      await tx.matchmakingEntry.updateMany({
        where: { status: MatchmakingEntryStatus.WAITING, category, subcategoryId, expiresAt: { lte: now } },
        data: { status: MatchmakingEntryStatus.EXPIRED },
      });
      const entry = prior ?? await tx.matchmakingEntry.create({
        data: {
          ...principalData,
          category,
          subcategoryId,
          language,
          idempotencyKey: input.idempotencyKey,
          expiresAt: new Date(now.getTime() + queueTtlSeconds * 1000),
        },
      });

      const userId = principal.principalType === PrincipalType.USER ? principal.principalId : null;
      const guestIdentityId = principal.principalType === PrincipalType.GUEST ? principal.principalId : null;
      let opponent: QueueEntry | null = null;
      let candidateScanAttempts = 0;
      while (!opponent && candidateScanAttempts < 32) {
        candidateScanAttempts += 1;
        // Discover a candidate without locking its queue row. The candidate's
        // principal mutex is acquired non-blockingly because this transaction
        // already owns the category bucket lock. Blocking here can deadlock with
        // another enqueue that owns the candidate principal and waits for bucket.
        const candidates = await tx.$queryRaw<Array<{ id: string; userId: string | null; guestIdentityId: string | null }>>`
          SELECT "id", "userId", "guestIdentityId" FROM "MatchmakingEntry"
          WHERE "status" = 'WAITING'::"MatchmakingEntryStatus"
            AND "category" = ${category}
            AND "subcategoryId" IS NOT DISTINCT FROM ${subcategoryId}
            AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
            AND "id" <> ${entry.id}::uuid
            AND (
              ${userId}::uuid IS NULL OR "userId" IS DISTINCT FROM ${userId}::uuid
            )
            AND (
              ${guestIdentityId}::uuid IS NULL OR "guestIdentityId" IS DISTINCT FROM ${guestIdentityId}::uuid
            )
          ORDER BY "queuedAt" ASC, "id" ASC
          LIMIT 1
        `;
        if (candidates.length === 0) break;

        const candidateRef = candidates[0];
        const candidatePrincipal = candidateRef.userId
          ? { type: PrincipalType.USER, id: candidateRef.userId }
          : candidateRef.guestIdentityId
            ? { type: PrincipalType.GUEST, id: candidateRef.guestIdentityId }
            : null;
        if (candidatePrincipal && !(await tryLockPrincipal(tx, candidatePrincipal.type, candidatePrincipal.id))) {
          // Never bypass the oldest compatible entry. Waiting while holding the
          // bucket can deadlock, so stop this pairing attempt; the queue worker
          // retries it after the principal lock becomes available.
          break;
        }

        const lockedCandidate = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "MatchmakingEntry"
          WHERE "id" = ${candidateRef.id}::uuid
            AND "status" = 'WAITING'::"MatchmakingEntryStatus"
            AND "category" = ${category}
            AND "subcategoryId" IS NOT DISTINCT FROM ${subcategoryId}
            AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
          FOR UPDATE SKIP LOCKED
        `;
        if (lockedCandidate.length === 0) {
          // A locked oldest row is also a FIFO barrier; never pair around it.
          break;
        }

        const candidate = await tx.matchmakingEntry.findUnique({ where: { id: candidateRef.id } });
        if (!candidate || candidate.status !== MatchmakingEntryStatus.WAITING) {
          continue;
        }
        const candidateOwner = candidate.userId
          ? { userId: candidate.userId }
          : candidate.guestIdentityId
            ? { guestIdentityId: candidate.guestIdentityId }
            : null;
        const activeSession = candidateOwner
          ? await tx.userSession.findFirst({
              where: {
                ...candidateOwner,
                revokedAt: null,
                expiresAt: { gt: now },
                ...(candidate.userId
                  ? { user: { is: { status: UserStatus.ACTIVE } } }
                  : { guestIdentity: { is: { status: GuestIdentityStatus.ACTIVE, convertedToUserId: null } } }),
              },
              select: { id: true },
            })
          : null;
        if (!activeSession) {
          await tx.matchmakingEntry.updateMany({
            where: { id: candidate.id, status: MatchmakingEntryStatus.WAITING },
            data: { status: MatchmakingEntryStatus.EXPIRED },
          });
          continue;
        }
        opponent = candidate;
      }
      if (!opponent) {
        return {
          state: this.toQueueState(entry),
          notificationPrincipals: [] as AuthenticatedPrincipal[],
        };
      }

      const match = await this.matches.createOneVsOne(
        this.toPrincipal(opponent),
        this.toPrincipal(entry),
        tx,
        { category, subcategoryId: subcategoryId ?? undefined, language: entry.language, participantLanguages: { first: opponent.language, second: entry.language } },
      );
      const matchClock = await tx.$queryRaw<Array<{ now: Date }>>`
        SELECT clock_timestamp() AS "now"
      `;
      const matchedAt = matchClock[0]?.now;
      if (!(matchedAt instanceof Date) || Number.isNaN(matchedAt.getTime())) {
        throw new Error('Database clock did not return a valid match-pairing timestamp');
      }
      const consumed = await tx.matchmakingEntry.updateMany({
        where: { id: { in: [entry.id, opponent.id] }, status: MatchmakingEntryStatus.WAITING },
        data: { status: MatchmakingEntryStatus.MATCHED, matchId: match.id, matchedAt },
      });
      if (consumed.count !== 2) throw new ConflictException('Queue entries were concurrently consumed');

      return {
        state: {
          queueId: entry.id,
          status: MatchmakingEntryStatus.MATCHED,
          matchId: match.id,
          match,
          category,
          subcategoryId,
          language,
          queuedAt: entry.queuedAt,
          matchedAt,
          expiresAt: entry.expiresAt,
        },
        notificationPrincipals: [this.toPrincipal(opponent), this.toPrincipal(entry)],
      };
    }, { maxWait: 5000, timeout: 15000 }).catch((error: unknown) => {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('An active queue entry or idempotency key already exists');
      }
      throw error;
    });

    if ('rateLimited' in outcome) {
      throw new HttpException('Match request rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }

    if (outcome.notificationPrincipals.length > 0 && outcome.state.matchId) {
      try {
        await this.gateway.notifyMatchFound(outcome.notificationPrincipals, {
          matchId: outcome.state.matchId,
          match: 'match' in outcome.state ? outcome.state.match : null,
        });
      } catch {
        this.logger.warn('Match-found notification failed; clients can recover from queue status.');
      }
    }
    return outcome.state;
  }

  async getMine(principal: AuthenticatedPrincipal) {
    const clock = await this.prisma.$queryRaw<Array<{ now: Date }>>`
      SELECT clock_timestamp() AS "now"
    `;
    const now = clock[0]?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error('Database clock did not return a valid queue status timestamp');
    }
    await this.prisma.matchmakingEntry.updateMany({
      where: {
        ...this.principalWhere(principal),
        status: MatchmakingEntryStatus.WAITING,
        expiresAt: { lte: now },
      },
      data: { status: MatchmakingEntryStatus.EXPIRED },
    });
    const entry = await this.prisma.matchmakingEntry.findFirst({
      where: this.principalWhere(principal),
      orderBy: { queuedAt: 'desc' },
    });
    if (!entry) return { status: 'NOT_QUEUED' as const };
    if (
      entry.status === MatchmakingEntryStatus.CANCELLED ||
      entry.status === MatchmakingEntryStatus.EXPIRED
    ) {
      return { status: 'NOT_QUEUED' as const, lastEntryStatus: entry.status };
    }
    const match = entry.matchId ? await this.matches.getMatch(entry.matchId, principal) : null;
    if (
      entry.status === MatchmakingEntryStatus.MATCHED &&
      match &&
      (match.status === MatchStatus.COMPLETED || match.status === MatchStatus.CANCELLED)
    ) {
      return {
        status: 'NOT_QUEUED' as const,
        lastEntryStatus: entry.status,
        lastMatchStatus: match.status,
      };
    }
    return { ...this.toQueueState(entry), match };
  }

  async cancel(principal: AuthenticatedPrincipal) {
    await this.prisma.$transaction(async (tx) => {
      await lockPrincipal(tx, principal.principalType, principal.principalId);
      const waitingBuckets = await tx.matchmakingEntry.findMany({
        where: { ...this.principalWhere(principal), status: MatchmakingEntryStatus.WAITING },
        select: { category: true, subcategoryId: true },
      });
      const bucketLocks = [...new Set(
        waitingBuckets.map((entry) => `nexira:1v1:${entry.category}:${entry.subcategoryId ?? 'all'}`),
      )].sort();
      for (const bucket of bucketLocks) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${bucket})) IS NULL AS locked`;
      }

      const clock = await tx.$queryRaw<Array<{ now: Date }>>`
        SELECT clock_timestamp() AS "now"
      `;
      const now = clock[0]?.now;
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new Error('Database clock did not return a valid queue cancellation timestamp');
      }
      await this.assertActivePrincipal(tx, principal, now);

      await tx.matchmakingEntry.updateMany({
        where: { ...this.principalWhere(principal), status: MatchmakingEntryStatus.WAITING },
        data: { status: MatchmakingEntryStatus.CANCELLED, cancelledAt: now },
      });
    });
    return this.getMine(principal);
  }

  private async assertActivePrincipal(
    tx: Prisma.TransactionClient,
    principal: AuthenticatedPrincipal,
    now: Date,
  ) {
    const identityRows = principal.principalType === PrincipalType.USER
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "User"
          WHERE "id" = ${principal.principalId}::uuid
            AND "status" = 'ACTIVE'::"UserStatus"
          FOR UPDATE
        `
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "GuestIdentity"
          WHERE "id" = ${principal.principalId}::uuid
            AND "status" = 'ACTIVE'::"GuestIdentityStatus"
            AND "convertedToUserId" IS NULL
          FOR UPDATE
        `;
    if (identityRows.length !== 1) {
      throw new UnauthorizedException('Matchmaking principal is no longer active');
    }

    const session = await tx.userSession.findUnique({
      where: { id: principal.sessionId },
      select: {
        userId: true,
        guestIdentityId: true,
        expiresAt: true,
        revokedAt: true,
        user: { select: { status: true } },
        guestIdentity: { select: { status: true, convertedToUserId: true } },
      },
    });
    if (!session || session.revokedAt || session.expiresAt <= now) {
      throw new UnauthorizedException('Matchmaking session is no longer active');
    }
    const active = principal.principalType === PrincipalType.USER
      ? session.userId === principal.principalId &&
        session.guestIdentityId === null &&
        session.user?.status === UserStatus.ACTIVE
      : session.guestIdentityId === principal.principalId &&
        session.userId === null &&
        session.guestIdentity?.status === GuestIdentityStatus.ACTIVE &&
        session.guestIdentity.convertedToUserId === null;
    if (!active) throw new UnauthorizedException('Matchmaking session does not own this principal');
  }

  private isUniqueConstraintError(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }

  private principalWhere(principal: AuthenticatedPrincipal) {
    return principal.principalType === PrincipalType.USER
      ? { userId: principal.principalId }
      : { guestIdentityId: principal.principalId };
  }

  private ownsEntry(entry: { userId: string | null; guestIdentityId: string | null }, principal: AuthenticatedPrincipal) {
    return principal.principalType === PrincipalType.USER
      ? entry.userId === principal.principalId
      : entry.guestIdentityId === principal.principalId;
  }

  private toPrincipal(entry: { userId: string | null; guestIdentityId: string | null }): AuthenticatedPrincipal {
    if (entry.userId) return { principalType: PrincipalType.USER, principalId: entry.userId, sessionId: 'internal-matchmaking' };
    if (entry.guestIdentityId) return { principalType: PrincipalType.GUEST, principalId: entry.guestIdentityId, sessionId: 'internal-matchmaking' };
    throw new Error('Matchmaking entry has no principal');
  }

  private toQueueState(entry: QueueEntry) {
    return {
      queueId: entry.id,
      status: entry.status,
      matchId: entry.matchId,
      category: entry.category,
      subcategoryId: entry.subcategoryId,
      language: entry.language,
      queuedAt: entry.queuedAt,
      matchedAt: entry.matchedAt,
      cancelledAt: entry.cancelledAt,
      expiresAt: entry.expiresAt,
    };
  }
}