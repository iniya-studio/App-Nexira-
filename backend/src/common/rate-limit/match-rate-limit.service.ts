import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AuthenticatedPrincipal } from '../../modules/identity/authenticated-principal';

@Injectable()
export class MatchRateLimitService {
  async consume(
    tx: Prisma.TransactionClient,
    scope:
      | 'one-v-one:match-create'
      | 'one-v-ai:match-create'
      | 'quick-battle:match-create'
      | 'one-v-one:match-answer'
      | 'one-v-ai:match-answer'
      | 'quick-battle:match-answer',
    principal: AuthenticatedPrincipal,
    maxAttempts: number,
    windowSeconds = 60,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error('Match rate-limit maximum must be a positive integer');
    }
    if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 1) {
      throw new Error('Match rate-limit window must be a positive integer');
    }

    const bucketKey = createHash('sha256')
      .update(`nexira:match-rate-limit:v2:${scope}:${principal.principalType}:${principal.principalId}`)
      .digest('hex');

    const rows = await tx.$queryRaw<Array<{ attemptCount: number }>>`
      INSERT INTO "MatchRateLimit" ("bucketKey", "windowStartedAt", "attemptCount", "updatedAt")
      VALUES (
        ${bucketKey},
        to_timestamp(floor(extract(epoch from clock_timestamp()) / ${windowSeconds}) * ${windowSeconds}),
        1,
        clock_timestamp()
      )
      ON CONFLICT ("bucketKey") DO UPDATE
      SET "attemptCount" = CASE
            WHEN "MatchRateLimit"."windowStartedAt" <> EXCLUDED."windowStartedAt" THEN 1
            ELSE "MatchRateLimit"."attemptCount" + 1
          END,
          "windowStartedAt" = EXCLUDED."windowStartedAt",
          "updatedAt" = clock_timestamp()
      RETURNING "attemptCount" AS "attemptCount"
    `;

    if (!rows[0]) {
      throw new Error('Match rate limiter did not return an atomic counter result');
    }
    return rows[0].attemptCount <= maxAttempts;
  }
}
