CREATE TABLE "MatchmakingQueueCursor" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'public-1v1',
    "lastCategory" VARCHAR(64),
    "lastSubcategoryId" VARCHAR(64),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "MatchmakingQueueCursor_pkey" PRIMARY KEY ("id")
);

INSERT INTO "MatchmakingQueueCursor" ("id", "updatedAt")
VALUES ('public-1v1', CURRENT_TIMESTAMP);
