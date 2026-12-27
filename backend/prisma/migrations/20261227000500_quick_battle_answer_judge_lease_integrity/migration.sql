-- Keep Quick Battle judge state and its lease metadata consistent at the database boundary.
-- Existing rows are validated as-is; invalid historical state is not silently rewritten.
ALTER TABLE "QuickBattleAnswer"
  ADD CONSTRAINT "QuickBattleAnswer_judge_lease_status_consistency_check"
  CHECK (
    (
      "judgeStatus" = 'PROCESSING'
      AND "judgeStartedAt" IS NOT NULL
      AND "judgeLeaseId" IS NOT NULL
    )
    OR
    (
      "judgeStatus" <> 'PROCESSING'
      AND "judgeStartedAt" IS NULL
      AND "judgeLeaseId" IS NULL
    )
  );
