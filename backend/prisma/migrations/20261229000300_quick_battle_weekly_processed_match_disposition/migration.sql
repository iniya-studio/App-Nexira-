CREATE TYPE "QuickBattleWeeklyMatchDisposition" AS ENUM ('ACCEPTED', 'EXCLUDED');

-- Existing ledger rows represent successful ingestion, so preserve their meaning.
-- New rows must explicitly record whether the match was accepted or excluded.
ALTER TABLE "QuickBattleWeeklyProcessedMatch"
  ADD COLUMN "disposition" "QuickBattleWeeklyMatchDisposition" NOT NULL DEFAULT 'ACCEPTED',
  ADD COLUMN "exclusionReason" VARCHAR(64);

ALTER TABLE "QuickBattleWeeklyProcessedMatch"
  ADD CONSTRAINT "QuickBattleWeeklyProcessedMatch_disposition_reason_check"
  CHECK (
    ("disposition" = 'ACCEPTED' AND "exclusionReason" IS NULL)
    OR
    ("disposition" = 'EXCLUDED' AND "exclusionReason" IS NOT NULL AND "exclusionReason" IN (
      'MATCH_NOT_ELIGIBLE',
      'MISSING_COMPLETION_TIME',
      'INVALID_ROUND_COUNT',
      'MISSING_RESULT',
      'SCORING_POLICY_MISMATCH',
      'ROUND_SEQUENCE_MISMATCH',
      'ROUND_OUTCOME_INCOMPLETE',
      'ANSWER_METRICS_INVALID',
      'RESULT_SUMMARY_MISMATCH',
      'TOTAL_ELAPSED_MS_OUT_OF_RANGE'
    ))
  );

-- The processed-match table is an append-only audit ledger. Its disposition
-- must never be rewritten after the ingestion transaction commits.
CREATE FUNCTION "protect_quick_battle_weekly_processed_match"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Quick Battle weekly processed-match ledger is immutable';
END;
$$;

CREATE TRIGGER "QuickBattleWeeklyProcessedMatch_immutable"
BEFORE UPDATE OR DELETE ON "QuickBattleWeeklyProcessedMatch"
FOR EACH ROW
EXECUTE FUNCTION "protect_quick_battle_weekly_processed_match"();
