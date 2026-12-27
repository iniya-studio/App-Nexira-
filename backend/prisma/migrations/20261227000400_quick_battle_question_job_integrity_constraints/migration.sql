-- Enforce retry budget and lease/status invariants for Quick Battle question generation jobs.
-- Existing rows are validated as-is; invalid historical state is not silently rewritten.
ALTER TABLE "QuickBattleQuestionJob"
  ADD CONSTRAINT "QuickBattleQuestionJob_attempts_range_check"
  CHECK ("attempts" >= 0 AND "maxAttempts" > 0 AND "attempts" <= "maxAttempts");

ALTER TABLE "QuickBattleQuestionJob"
  ADD CONSTRAINT "QuickBattleQuestionJob_lease_status_consistency_check"
  CHECK (
    (
      "status" = 'PROCESSING'
      AND "leaseId" IS NOT NULL
      AND "leaseAt" IS NOT NULL
    )
    OR
    (
      "status" <> 'PROCESSING'
      AND "leaseId" IS NULL
      AND "leaseAt" IS NULL
    )
  );
