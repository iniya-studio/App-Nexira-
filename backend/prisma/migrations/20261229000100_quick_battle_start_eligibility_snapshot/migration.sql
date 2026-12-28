-- Snapshot weekly-ranking eligibility at the authoritative first-round publication.
-- NULL is retained for historical matches that predate this migration.
ALTER TABLE "QuickBattleMatch"
  ADD COLUMN "weeklyRankingEligibleAtStart" BOOLEAN,
  ADD COLUMN "eligibilityCheckedAt" TIMESTAMPTZ(3);

-- A populated snapshot is immutable and must have its authoritative check timestamp.
ALTER TABLE "QuickBattleMatch"
  ADD CONSTRAINT "QuickBattleMatch_eligibility_snapshot_consistency_check"
  CHECK (
    ("weeklyRankingEligibleAtStart" IS NULL AND "eligibilityCheckedAt" IS NULL)
    OR
    ("weeklyRankingEligibleAtStart" IS NOT NULL AND "eligibilityCheckedAt" IS NOT NULL)
  );
