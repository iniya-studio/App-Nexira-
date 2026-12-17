import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

export type SharedRateLimitDecision = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: Date;
};

/**
 * PostgreSQL-backed fixed-window limiter shared by every Backend instance.
 *
 * Each consume call is an independent database statement/commit. This is
 * intentional: failed downstream authentication or validation must not roll
 * back the abuse counter. Never replace database failures with a local Map.
 */
@Injectable()
export class SharedRateLimitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async consume(
    scope: string,
    subject: string,
    maxAttempts: number,
    windowSeconds = 60,
  ): Promise<SharedRateLimitDecision> {
    this.validateInput(scope, subject, maxAttempts, windowSeconds);
    const bucketKey = this.createBucketKey(scope, subject, windowSeconds);

    const rows = await this.prisma.$queryRaw<Array<{
      attemptCount: number;
      resetAt: Date;
      retryAfterSeconds: number;
    }>>`
      INSERT INTO "SharedRateLimitBucket" ("bucketKey", "windowStartedAt", "attemptCount", "updatedAt")
      VALUES (
        ${bucketKey},
        to_timestamp(floor(extract(epoch from clock_timestamp()) / ${windowSeconds}) * ${windowSeconds}),
        1,
        clock_timestamp()
      )
      ON CONFLICT ("bucketKey") DO UPDATE
      SET "attemptCount" = CASE
            WHEN "SharedRateLimitBucket"."windowStartedAt" <> EXCLUDED."windowStartedAt" THEN 1
            ELSE "SharedRateLimitBucket"."attemptCount" + 1
          END,
          "windowStartedAt" = EXCLUDED."windowStartedAt",
          "updatedAt" = clock_timestamp()
      RETURNING
        "attemptCount" AS "attemptCount",
        ("windowStartedAt" + make_interval(secs => ${windowSeconds})) AS "resetAt",
        GREATEST(
          1,
          CEIL(EXTRACT(EPOCH FROM (
            "windowStartedAt" + make_interval(secs => ${windowSeconds}) - clock_timestamp()
          )))::integer
        ) AS "retryAfterSeconds"
    `;

    const row = rows[0];
    if (!row || !(row.resetAt instanceof Date) || !Number.isSafeInteger(row.attemptCount)) {
      throw new Error('Shared rate limiter did not return a valid atomic counter result');
    }

    return {
      allowed: row.attemptCount <= maxAttempts,
      limit: maxAttempts,
      remaining: Math.max(0, maxAttempts - row.attemptCount),
      retryAfterSeconds: Math.max(1, row.retryAfterSeconds),
      resetAt: row.resetAt,
    };
  }

  private createBucketKey(scope: string, subject: string, windowSeconds: number): string {
    const secret = this.config.get<string>('NEXIRA_RATE_LIMIT_HMAC_SECRET');
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
      throw new Error('NEXIRA_RATE_LIMIT_HMAC_SECRET must contain at least 32 bytes');
    }

    return createHmac('sha256', secret)
      .update(`nexira:shared-rate-limit:v1:${scope}:${windowSeconds}:${subject}`)
      .digest('hex');
  }

  private validateInput(scope: string, subject: string, maxAttempts: number, windowSeconds: number): void {
    if (!/^[a-z][a-z0-9._:-]{0,79}$/.test(scope)) {
      throw new Error('Rate-limit scope must be a stable lowercase identifier');
    }
    if (typeof subject !== 'string' || subject.length < 1 || subject.length > 512) {
      throw new Error('Rate-limit subject must contain between 1 and 512 characters');
    }
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error('Rate-limit maximum must be a positive integer');
    }
    if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 86400) {
      throw new Error('Rate-limit window must be an integer between 1 and 86400 seconds');
    }
  }
}
