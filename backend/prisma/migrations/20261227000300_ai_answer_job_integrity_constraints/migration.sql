-- Enforce the persisted retry budget and lease lifecycle for AI opponent answer jobs.
-- Existing rows are validated as-is; invalid historical state must be investigated rather than silently rewritten.
ALTER TABLE "AiAnswerJob"
  ADD CONSTRAINT "AiAnswerJob_attempts_range_check"
  CHECK ("attempts" >= 0 AND "maxAttempts" > 0 AND "attempts" <= "maxAttempts");

ALTER TABLE "AiAnswerJob"
  ADD CONSTRAINT "AiAnswerJob_lease_status_consistency_check"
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
