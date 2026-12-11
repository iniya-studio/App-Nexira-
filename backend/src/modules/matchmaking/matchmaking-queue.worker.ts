import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MatchmakingEntryStatus, PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { MatchmakingService } from './matchmaking.service';

const POLL_INTERVAL_MS = 1_000;

type WaitingEntry = {
  userId: string | null;
  guestIdentityId: string | null;
  sessionId: string;
  category: string;
  subcategoryId: string | null;
  language: string;
  idempotencyKey: string;
};

@Injectable()
export class MatchmakingQueueWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchmakingQueueWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly matchmaking: MatchmakingService,
  ) {}

  onModuleInit(): void {
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Retries the oldest eligible queue entry; public for deterministic tests. */
  async runOnce(): Promise<boolean> {
    if (process.env.NODE_ENV !== 'test' && process.env.NEXIRA_PUBLIC_1V1_ENABLED !== 'true') {
      return false;
    }

    const entries = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "MatchmakingQueueCursor" ("id", "updatedAt")
        VALUES ('public-1v1', clock_timestamp())
        ON CONFLICT ("id") DO NOTHING
      `;
      const cursorRows = await tx.$queryRaw<Array<{
        lastCategory: string | null;
        lastSubcategoryId: string | null;
      }>>`
        SELECT "lastCategory", "lastSubcategoryId"
        FROM "MatchmakingQueueCursor"
        WHERE "id" = 'public-1v1'
        FOR UPDATE
      `;
      const cursor = cursorRows[0];
      if (!cursor) throw new Error('Public 1v1 matchmaking fairness cursor is unavailable');

      const selectedEntries = await tx.$queryRaw<Array<WaitingEntry & { category: string; subcategoryId: string | null }>>`
      WITH bucket_heads AS (
        SELECT DISTINCT ON (entry."category", entry."subcategoryId")
          entry."userId",
          entry."guestIdentityId",
          session."id" AS "sessionId",
          entry."category",
          entry."subcategoryId",
          entry."language",
          entry."idempotencyKey"
        FROM "MatchmakingEntry" AS entry
        JOIN LATERAL (
          SELECT candidate_session."id"
          FROM "UserSession" AS candidate_session
          WHERE candidate_session."revokedAt" IS NULL
            AND candidate_session."expiresAt" > clock_timestamp()
            AND (
              (
                entry."userId" IS NOT NULL
                AND candidate_session."userId" = entry."userId"
                AND EXISTS (
                  SELECT 1 FROM "User" AS active_user
                  WHERE active_user."id" = entry."userId"
                    AND active_user."status" = 'ACTIVE'::"UserStatus"
                )
              )
              OR (
                entry."guestIdentityId" IS NOT NULL
                AND candidate_session."guestIdentityId" = entry."guestIdentityId"
                AND EXISTS (
                  SELECT 1 FROM "GuestIdentity" AS active_guest
                  WHERE active_guest."id" = entry."guestIdentityId"
                    AND active_guest."status" = 'ACTIVE'::"GuestIdentityStatus"
                    AND active_guest."convertedToUserId" IS NULL
                )
              )
            )
          ORDER BY candidate_session."createdAt" DESC, candidate_session."id" ASC
          LIMIT 1
        ) AS session ON TRUE
        WHERE entry."status" = ${MatchmakingEntryStatus.WAITING}::"MatchmakingEntryStatus"
          AND (entry."expiresAt" IS NULL OR entry."expiresAt" > clock_timestamp())
          AND EXISTS (
            SELECT 1
            FROM "MatchmakingEntry" AS waiting_opponent
            WHERE waiting_opponent."status" = 'WAITING'::"MatchmakingEntryStatus"
              AND waiting_opponent."category" = entry."category"
              AND waiting_opponent."subcategoryId" IS NOT DISTINCT FROM entry."subcategoryId"
              AND (waiting_opponent."expiresAt" IS NULL OR waiting_opponent."expiresAt" > clock_timestamp())
              AND waiting_opponent."id" <> entry."id"
              AND NOT (
                (entry."userId" IS NOT NULL AND waiting_opponent."userId" = entry."userId")
                OR
                (entry."guestIdentityId" IS NOT NULL AND waiting_opponent."guestIdentityId" = entry."guestIdentityId")
              )
          )
        ORDER BY entry."category", entry."subcategoryId", entry."queuedAt" ASC, entry."id" ASC
      )
      SELECT *
      FROM bucket_heads
      ORDER BY
        CASE
          WHEN ${cursor.lastCategory}::text IS NULL
            OR "category" > ${cursor.lastCategory}::text
            OR (
              "category" = ${cursor.lastCategory}::text
              AND (
                (${cursor.lastSubcategoryId}::text IS NULL AND "subcategoryId" IS NOT NULL)
                OR (
                  ${cursor.lastSubcategoryId}::text IS NOT NULL
                  AND "subcategoryId" IS NOT NULL
                  AND "subcategoryId" > ${cursor.lastSubcategoryId}::text
                )
              )
            )
          THEN 0
          ELSE 1
        END,
        "category" ASC,
        "subcategoryId" ASC NULLS FIRST
      LIMIT 20
      `;

      if (selectedEntries.length > 0) {
        const lastSelected = selectedEntries[selectedEntries.length - 1];
        await tx.$executeRaw`
          UPDATE "MatchmakingQueueCursor"
          SET "lastCategory" = ${lastSelected.category},
              "lastSubcategoryId" = ${lastSelected.subcategoryId},
              "updatedAt" = clock_timestamp()
          WHERE "id" = 'public-1v1'
        `;
      }

      return selectedEntries;
    });

    for (const entry of entries) {
      const principal: AuthenticatedPrincipal = entry.userId
        ? { principalType: PrincipalType.USER, principalId: entry.userId, sessionId: entry.sessionId }
        : entry.guestIdentityId
          ? { principalType: PrincipalType.GUEST, principalId: entry.guestIdentityId, sessionId: entry.sessionId }
          : (() => { throw new Error('Waiting matchmaking entry has no owner'); })();

      try {
        await this.matchmaking.enqueue(principal, {
          category: entry.category,
          subcategoryId: entry.subcategoryId ?? undefined,
          language: entry.language,
          idempotencyKey: entry.idempotencyKey,
        });
      } catch (error) {
        this.logger.warn(
          'Matchmaking queue entry retry was deferred',
          error instanceof Error ? error.message : 'Unknown error',
        );
      }
    }
    return entries.length > 0;
  }
  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(
        'Matchmaking queue retry failed',
        error instanceof Error ? error.message : 'Unknown error',
      );
    } finally {
      this.polling = false;
    }
  }
}
