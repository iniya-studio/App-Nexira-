-- Keep Quick Battle void metadata consistent with each aggregate's lifecycle.
-- Match-level VOIDED state always has both metadata fields; non-VOIDED states have neither.
ALTER TABLE "QuickBattleMatch"
  ADD CONSTRAINT "QuickBattleMatch_void_state_consistency_check"
  CHECK (
    (
      "status" = 'VOIDED'
      AND "voidedAt" IS NOT NULL
      AND "voidReason" IS NOT NULL
    )
    OR
    (
      "status" <> 'VOIDED'
      AND "voidedAt" IS NULL
      AND "voidReason" IS NULL
    )
  );

-- A Quick Battle round may be voided before it is completed (for example,
-- when AI Judge retries are exhausted), so only the metadata pair is constrained.
ALTER TABLE "QuickBattleRound"
  ADD CONSTRAINT "QuickBattleRound_void_metadata_consistency_check"
  CHECK (
    ("voidedAt" IS NULL AND "voidReason" IS NULL)
    OR
    ("voidedAt" IS NOT NULL AND "voidReason" IS NOT NULL)
  );
