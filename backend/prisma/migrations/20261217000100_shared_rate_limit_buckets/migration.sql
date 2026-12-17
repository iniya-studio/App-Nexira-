-- Shared atomic fixed-window buckets for sensitive account and session operations.
CREATE TABLE "SharedRateLimitBucket" (
    "bucketKey" VARCHAR(64) NOT NULL,
    "windowStartedAt" TIMESTAMPTZ(3) NOT NULL,
    "attemptCount" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "SharedRateLimitBucket_pkey" PRIMARY KEY ("bucketKey"),
    CONSTRAINT "SharedRateLimitBucket_attemptCount_check" CHECK ("attemptCount" >= 0)
);

CREATE INDEX "SharedRateLimitBucket_updatedAt_idx"
  ON "SharedRateLimitBucket"("updatedAt");
