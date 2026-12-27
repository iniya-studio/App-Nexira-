DO $$
DECLARE
  table_record RECORD;
  actual_count BIGINT;
  actual_language TEXT;
  actual_context JSONB;
BEGIN
  -- No historical row may be inserted or deleted by this data migration.
  FOR table_record IN
    SELECT "tableName", "rowCount"
    FROM public."_locale_upgrade_test_counts"
  LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', table_record."tableName")
      INTO actual_count;
    IF actual_count <> table_record."rowCount" THEN
      RAISE EXCEPTION 'Row count changed for %: expected %, got %',
        table_record."tableName", table_record."rowCount", actual_count;
    END IF;
  END LOOP;

  -- Matchmaking queue locale takes precedence over the user's profile locale.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000001';
  IF actual_language IS DISTINCT FROM 'fr' THEN
    RAISE EXCEPTION 'Registered queue locale expected fr, got %', actual_language;
  END IF;

  -- Guest queue locale is also backfilled from the matched queue entry.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000003';
  IF actual_language IS DISTINCT FROM 'es' THEN
    RAISE EXCEPTION 'Guest queue locale expected es, got %', actual_language;
  END IF;

  -- A pending generation job's request language precedes the user profile fallback.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000004';
  IF actual_language IS DISTINCT FROM 'it' THEN
    RAISE EXCEPTION 'Pending job locale expected it, got %', actual_language;
  END IF;

  -- Profile locale is used when neither queue nor generation-job locale exists.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000006';
  IF actual_language IS DISTINCT FROM 'pt' THEN
    RAISE EXCEPTION 'Profile fallback locale expected pt, got %', actual_language;
  END IF;

  -- Processing jobs are valid historical sources for the participant locale.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000007';
  IF actual_language IS DISTINCT FROM 'nl' THEN
    RAISE EXCEPTION 'Processing job locale expected nl, got %', actual_language;
  END IF;

  -- Round question language is the final content-based fallback before English.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000008';
  IF actual_language IS DISTINCT FROM 'ja' THEN
    RAISE EXCEPTION 'Question locale fallback expected ja, got %', actual_language;
  END IF;

  -- Legacy rows with no trustworthy locale source receive deterministic English.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000009';
  IF actual_language IS DISTINCT FROM 'en' THEN
    RAISE EXCEPTION 'English default locale expected en, got %', actual_language;
  END IF;

  -- A completed job can provide participant locale, but its context is not upgraded.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000010';
  IF actual_language IS DISTINCT FROM 'sv' THEN
    RAISE EXCEPTION 'Completed job locale expected sv, got %', actual_language;
  END IF;
  SELECT "requestContext" INTO actual_context FROM "QuestionGenerationJob"
  WHERE "id" = '70000000-0000-0000-0000-000000000008';
  IF actual_context ? 'requiredLocales' THEN
    RAISE EXCEPTION 'Completed job requestContext must not be upgraded';
  END IF;

  -- Existing requiredLocales on a pending job must be preserved unchanged.
  SELECT "requestContext" INTO actual_context FROM "QuestionGenerationJob"
  WHERE "id" = '70000000-0000-0000-0000-000000000009';
  IF actual_context->'requiredLocales' IS DISTINCT FROM '["de"]'::jsonb THEN
    RAISE EXCEPTION 'Existing requiredLocales was not preserved: %', actual_context;
  END IF;

  -- Missing requiredLocales is backfilled for PENDING and PROCESSING jobs.
  SELECT "requestContext" INTO actual_context FROM "QuestionGenerationJob"
  WHERE "id" = '70000000-0000-0000-0000-000000000003';
  IF actual_context->'requiredLocales' IS DISTINCT FROM '["fr","it"]'::jsonb THEN
    RAISE EXCEPTION 'Pending job requiredLocales expected ["fr","it"], got %', actual_context;
  END IF;

  SELECT "requestContext" INTO actual_context FROM "QuestionGenerationJob"
  WHERE "id" = '70000000-0000-0000-0000-000000000005';
  IF actual_context->'requiredLocales' IS DISTINCT FROM '["nl"]'::jsonb THEN
    RAISE EXCEPTION 'Processing job requiredLocales expected ["nl"], got %', actual_context;
  END IF;

  -- AI participants remain without a user-facing language snapshot.
  SELECT "language" INTO actual_language FROM "MatchParticipant"
  WHERE "id" = '30000000-0000-0000-0000-000000000002';
  IF actual_language IS NOT NULL THEN
    RAISE EXCEPTION 'AI participant language must remain NULL, got %', actual_language;
  END IF;
END $$;

DROP TABLE public."_locale_upgrade_test_counts";
