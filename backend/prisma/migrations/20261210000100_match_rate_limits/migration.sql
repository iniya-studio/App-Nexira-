-- Shared, atomic fixed-window counters for match creation and answer submission.
CREATE TABLE "MatchRateLimit" (
    "bucketKey" VARCHAR(64) NOT NULL,
    "windowStartedAt" TIMESTAMPTZ(3) NOT NULL,
    "attemptCount" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "MatchRateLimit_pkey" PRIMARY KEY ("bucketKey"),
    CONSTRAINT "MatchRateLimit_attemptCount_check" CHECK ("attemptCount" >= 0)
);

CREATE INDEX "MatchRateLimit_updatedAt_idx"
  ON "MatchRateLimit"("updatedAt");
