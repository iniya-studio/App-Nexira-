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

-- The snapshot may be written only once, together with the authoritative first-start
-- transition (or the explicit inactive-account rejection); it can never be rewritten.
CREATE FUNCTION "protect_quick_battle_start_eligibility_snapshot"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."weeklyRankingEligibleAtStart" IS NOT NULL THEN
    IF NEW."weeklyRankingEligibleAtStart" IS DISTINCT FROM OLD."weeklyRankingEligibleAtStart"
       OR NEW."eligibilityCheckedAt" IS DISTINCT FROM OLD."eligibilityCheckedAt" THEN
      RAISE EXCEPTION 'Quick Battle start eligibility snapshot is immutable';
    END IF;
  ELSIF NEW."weeklyRankingEligibleAtStart" IS NOT NULL THEN
    IF OLD."startedAt" IS NOT NULL OR NEW."eligibilityCheckedAt" IS NULL THEN
      RAISE EXCEPTION 'Quick Battle eligibility snapshot must be written at first start';
    END IF;
    IF NEW."weeklyRankingEligibleAtStart" = TRUE
       AND (NEW."startedAt" IS NULL OR NEW."status" <> 'ACTIVE') THEN
      RAISE EXCEPTION 'Eligible Quick Battle snapshot requires an active started match';
    END IF;
    IF NEW."weeklyRankingEligibleAtStart" = FALSE
       AND NOT (
         (NEW."startedAt" IS NOT NULL AND NEW."status" = 'ACTIVE' AND NEW."guestIdentityId" IS NOT NULL)
         OR
         (NEW."startedAt" IS NULL AND NEW."status" = 'VOIDED'
          AND NEW."voidReason" = 'ACCOUNT_INACTIVE_AT_START')
       ) THEN
      RAISE EXCEPTION 'Ineligible Quick Battle snapshot has an invalid lifecycle state';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QuickBattleMatch_start_eligibility_snapshot_immutable"
BEFORE UPDATE ON "QuickBattleMatch"
FOR EACH ROW
EXECUTE FUNCTION "protect_quick_battle_start_eligibility_snapshot"();
