import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../modules/identity/authenticated-principal';

@Injectable()
export class MatchRateLimitService {
  constructor(private readonly prisma: PrismaService) {}

  async consume(
    scope: 'match-create' | 'match-answer',
    principal: AuthenticatedPrincipal,
    maxAttempts: number,
    windowSeconds = 60,
  ): Promise<void> {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error('Match rate-limit maximum must be a positive integer');
    }
    if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 1) {
      throw new Error('Match rate-limit window must be a positive integer');
    }

    const bucketKey = createHash('sha256')
      .update(`nexira:match-rate-limit:v1:${scope}:${principal.principalType}:${principal.principalId}`)
      .digest('hex');

    const rows = await this.prisma.$queryRaw<Array<{ attemptCount: number }>>`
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
    if (rows[0].attemptCount > maxAttempts) {
      throw new HttpException('Match request rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
