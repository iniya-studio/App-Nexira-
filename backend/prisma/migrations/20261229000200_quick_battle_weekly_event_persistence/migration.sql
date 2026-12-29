CREATE TYPE "QuickBattleWeeklyEventStatus" AS ENUM ('OPEN', 'CLOSING', 'CLOSED');

CREATE TABLE "QuickBattleWeeklyEvent" (
  "id" UUID NOT NULL,
  "startAt" TIMESTAMPTZ(3) NOT NULL,
  "endAt" TIMESTAMPTZ(3) NOT NULL,
  "status" "QuickBattleWeeklyEventStatus" NOT NULL DEFAULT 'OPEN',
  "policyVersion" VARCHAR(64) NOT NULL DEFAULT 'quick-battle-weekly-v1',
  "closingStartedAt" TIMESTAMPTZ(3),
  "closedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "QuickBattleWeeklyEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuickBattleWeeklyEvent_window_check" CHECK (
    "endAt" = "startAt" + INTERVAL '7 days'
    AND EXTRACT(ISODOW FROM ("startAt" AT TIME ZONE 'UTC')) = 1
    AND ("startAt" AT TIME ZONE 'UTC')::time = TIME '00:00:00'
  ),
  CONSTRAINT "QuickBattleWeeklyEvent_lifecycle_check" CHECK (
    ("status" = 'OPEN' AND "closingStartedAt" IS NULL AND "closedAt" IS NULL)
    OR ("status" = 'CLOSING' AND "closingStartedAt" IS NOT NULL AND "closedAt" IS NULL)
    OR ("status" = 'CLOSED' AND "closingStartedAt" IS NOT NULL AND "closedAt" IS NOT NULL)
  )
);

CREATE TABLE "QuickBattleWeeklyEntry" (
  "id" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "bestMatchId" UUID NOT NULL,
  "totalPoints" INTEGER NOT NULL,
  "correctAnswers" INTEGER NOT NULL,
  "totalElapsedMs" INTEGER NOT NULL,
  "completedAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "QuickBattleWeeklyEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuickBattleWeeklyEntry_values_check" CHECK (
    "totalPoints" >= 0 AND "correctAnswers" BETWEEN 0 AND 10
    AND "totalElapsedMs" >= 0
  )
);

CREATE TABLE "QuickBattleWeeklyProcessedMatch" (
  "id" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "matchId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "processedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuickBattleWeeklyProcessedMatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuickBattleWeeklySnapshot" (
  "id" UUID NOT NULL,
  "eventId" UUID NOT NULL,
  "standings" JSONB NOT NULL,
  "winnerUserIds" JSONB NOT NULL,
  "entryCount" INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuickBattleWeeklySnapshot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuickBattleWeeklySnapshot_entry_count_check" CHECK ("entryCount" >= 0)
);

CREATE UNIQUE INDEX "QuickBattleWeeklyEvent_startAt_key" ON "QuickBattleWeeklyEvent"("startAt");
CREATE INDEX "QuickBattleWeeklyEvent_status_endAt_idx" ON "QuickBattleWeeklyEvent"("status", "endAt");
CREATE UNIQUE INDEX "QuickBattleWeeklyEntry_bestMatchId_key" ON "QuickBattleWeeklyEntry"("bestMatchId");
CREATE UNIQUE INDEX "QuickBattleWeeklyEntry_eventId_userId_key" ON "QuickBattleWeeklyEntry"("eventId", "userId");
CREATE INDEX "QuickBattleWeeklyEntry_eventId_totalPoints_correctAnswers_totalElapsedMs_completedAt_idx"
  ON "QuickBattleWeeklyEntry"("eventId", "totalPoints", "correctAnswers", "totalElapsedMs", "completedAt");
CREATE UNIQUE INDEX "QuickBattleWeeklyProcessedMatch_matchId_key" ON "QuickBattleWeeklyProcessedMatch"("matchId");
CREATE UNIQUE INDEX "QuickBattleWeeklyProcessedMatch_eventId_matchId_key" ON "QuickBattleWeeklyProcessedMatch"("eventId", "matchId");
CREATE INDEX "QuickBattleWeeklyProcessedMatch_eventId_processedAt_idx" ON "QuickBattleWeeklyProcessedMatch"("eventId", "processedAt");
CREATE INDEX "QuickBattleWeeklyProcessedMatch_userId_eventId_idx" ON "QuickBattleWeeklyProcessedMatch"("userId", "eventId");
CREATE UNIQUE INDEX "QuickBattleWeeklySnapshot_eventId_key" ON "QuickBattleWeeklySnapshot"("eventId");

ALTER TABLE "QuickBattleWeeklyEntry"
  ADD CONSTRAINT "QuickBattleWeeklyEntry_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "QuickBattleWeeklyEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "QuickBattleWeeklyEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "QuickBattleWeeklyEntry_bestMatchId_fkey" FOREIGN KEY ("bestMatchId") REFERENCES "QuickBattleMatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuickBattleWeeklyProcessedMatch"
  ADD CONSTRAINT "QuickBattleWeeklyProcessedMatch_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "QuickBattleWeeklyEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "QuickBattleWeeklyProcessedMatch_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "QuickBattleMatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "QuickBattleWeeklyProcessedMatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuickBattleWeeklySnapshot"
  ADD CONSTRAINT "QuickBattleWeeklySnapshot_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "QuickBattleWeeklyEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION protect_quick_battle_weekly_snapshot() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Quick Battle weekly snapshots are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "QuickBattleWeeklySnapshot_immutable"
BEFORE UPDATE OR DELETE ON "QuickBattleWeeklySnapshot"
FOR EACH ROW EXECUTE FUNCTION protect_quick_battle_weekly_snapshot();

CREATE FUNCTION protect_quick_battle_weekly_closed_event() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CLOSED' AND (
    NEW."status" <> OLD."status"
    OR NEW."startAt" <> OLD."startAt"
    OR NEW."endAt" <> OLD."endAt"
    OR NEW."policyVersion" <> OLD."policyVersion"
    OR NEW."closedAt" <> OLD."closedAt"
  ) THEN
    RAISE EXCEPTION 'Closed Quick Battle weekly events are immutable';
  END IF;
  IF OLD."status" = 'OPEN' AND NEW."status" NOT IN ('OPEN', 'CLOSING') THEN
    RAISE EXCEPTION 'Invalid Quick Battle weekly event state transition';
  END IF;
  IF OLD."status" = 'CLOSING' AND NEW."status" NOT IN ('CLOSING', 'CLOSED') THEN
    RAISE EXCEPTION 'Invalid Quick Battle weekly event state transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "QuickBattleWeeklyEvent_lifecycle_guard"
BEFORE UPDATE ON "QuickBattleWeeklyEvent"
FOR EACH ROW EXECUTE FUNCTION protect_quick_battle_weekly_closed_event();

CREATE FUNCTION protect_quick_battle_weekly_entry_after_close() RETURNS trigger AS $$
DECLARE
  target_event_status "QuickBattleWeeklyEventStatus";
  target_event_id UUID;
BEGIN
  target_event_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."eventId" ELSE NEW."eventId" END;
  SELECT "status" INTO target_event_status
  FROM "QuickBattleWeeklyEvent"
  WHERE "id" = target_event_id
  FOR SHARE;
  IF target_event_status = 'CLOSED' THEN
    RAISE EXCEPTION 'Closed Quick Battle weekly entries are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "QuickBattleWeeklyEntry_open_event_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QuickBattleWeeklyEntry"
FOR EACH ROW EXECUTE FUNCTION protect_quick_battle_weekly_entry_after_close();
