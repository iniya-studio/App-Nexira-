# NEXIRA Database Design Rules

**Document ID:** NEX-BE-DB-001  
**Version:** 1.0  
**Status:** Database stabilization baseline

## 1. Authority and consistency
- PostgreSQL is the persistent source of truth.
- The backend owns match state, deadlines, accepted answers, adjudication, scoring, XP, and ranking.
- Client-provided scores, winners, elapsed times, and state transitions are never trusted without server validation.
- Any operation that changes a match result and its derived ledgers must run in a database transaction.

## 2. Match and answer integrity
- A Round belongs to exactly one Match.
- A MatchParticipant belongs to exactly one Match.
- An Answer must reference a Round and a MatchParticipant from the same Match. Composite foreign keys in the Prisma schema enforce this at database level.
- At most one accepted Answer exists per participant per Round.
- Answer submissions may carry an idempotency key. Repeated requests with the same key must return the original outcome and must not award points twice.
- responseText stores submitted text for audit and adjudication. It must never be exposed through another participant's public match-state response.
- judgeStatus separates adjudication workflow from the decision itself. A timeout or provider failure remains PENDING/FAILED and must not be converted into INCORRECT.
- decision is populated only when a judge decision exists. UNCERTAIN is a completed adjudication outcome, not a transport failure.
- The backend validates that a MatchResult winner is a participant of that same Match before persisting it. This remains a transactional domain invariant.
- A technical-void replacement is recorded in a unique, durable QuestionGenerationJob in the same transaction as the void. PostgreSQL row locks and leases coordinate workers; provider requests must remain outside database transactions.
- A replacement Round has no active clock until each required MatchParticipant has a RoundReadiness record marked ready. Question answer keys remain private while the replacement is waiting.

## 3. Room membership lifecycle
- (roomId, userId) identifies one durable membership record.
- Leaving a room changes the existing membership to LEFT and sets leftAt; it does not create a second membership row.
- Rejoining reactivates that same row, clears leftAt, and restores the authorized role/status according to room policy.
- Removed or banned members cannot reactivate themselves. Only an authorized room owner/host action may change those states.

## 4. Progression and ranking
- XP and competitive Ranking Points are independent ledgers and must never be conflated.
- UserProgress and GuestProgress store currentLevelXp within the current level, lifetime totalXp, and the current derived level snapshot. Guest progression is retained in GuestXPTransaction and GuestProgress until account conversion.
- XP transactions are idempotent and applied atomically with the matching progress snapshot. Guest-to-user conversion transfers the guest snapshot and ledger history into UserProgress/XPTransaction in one atomic READ COMMITTED transaction, serialized against settlement by locking the same GuestIdentity row before resolving the destination ledger. READ COMMITTED is required so statements after a lock wait observe a settlement committed during that wait; historical MatchParticipant guest references remain immutable.
- V1 XP: +2 per judged correct answer, +1 per judged incorrect answer, +10 for completing a match, +5 for a win, +3 for a draw. A forfeiting participant receives only earned answer XP. Voided/unanswered rounds and AI participants earn no XP.
- Level curve: the XP needed to advance from level L to L+1 is 100 × L; total XP is cumulative and never resets.
- Global ranking is all-time and is stored in GlobalUserRanking. Eligible registered-user 1v1 outcomes award win +20, draw +10, loss +0.
- Seasonal ranking is stored in UserRanking, scoped by RankingSeason; the season covering the authoritative match completion timestamp receives a parallel ranking event.
- RankingTransaction.scope is GLOBAL when seasonId is null, and SEASON when seasonId is non-null. The service must enforce this pairing. A database CHECK constraint should be added in the first reviewed SQL migration.
- Only eligible, completed matches affect ranking. Guest participants are excluded from ranking.
- Store purchases never award XP or Ranking Points and must not create competitive advantage.

## 5. Security and privacy
- Refresh tokens are stored only as hashes; each hash is unique.
- Question answer keys and grading rubrics are server-only fields. They must not be serialized into public question DTOs or match events.
- Public match-state payloads expose only information needed by that viewer and must not reveal another participant's submitted answer before the round's reveal point.
- Secrets, raw refresh tokens, and sensitive authentication material must never appear in logs.

## 6. Constraints and transaction requirements
- Match completion, MatchResult creation, XP ledger insertion, ranking ledger insertion, and aggregate updates must be atomic where applicable.
- Unique idempotency keys are required for XP and ranking ledger writes.
- Duplicate answer submission is rejected or replayed idempotently; it never creates a second accepted answer.
- Room membership reactivation updates the existing unique row.
- Service-layer validation must check ownership and authorization even when foreign keys are valid.
- Ready requests may update only the caller's own readiness row. The server/database owns readiness timestamps, shared round start/deadline, currentRound, and score transitions.

## 7. Deliberately deferred
- Store catalog and Purchase persistence will be added with the Store domain implementation, before the first production schema release. The v1 Store UI can exist before real payment processing is enabled.
- Payment-provider callbacks, refunds, and external transaction reconciliation are not part of the initial database foundation.
- Room invitations, room chat messages, and room leaderboards remain v2 features.
- No Redis, message broker, or microservice-specific persistence is introduced for v1.

## 8. Migration policy
- Do not create or apply a migration against a production database during schema stabilization.
- The first migration must be generated against a disposable development database, reviewed as SQL, and tested from an empty database.
- Add database CHECK constraints that Prisma schema cannot express directly, including ranking scope pairing and numeric/time bounds, in reviewed migration SQL.
- CI schema validation and client generation are necessary but do not replace PostgreSQL integration tests.


## Public 1v1 matchmaking persistence

- `MatchmakingEntry` is the durable source of truth for public queue state; PostgreSQL is authoritative and no Redis/broker is required for V1.
- A row belongs to exactly one stable principal: either `userId` or `guestIdentityId`, never both.
- Partial unique indexes enforce at most one WAITING entry per user or guest across all categories and sessions.
- Idempotency keys are globally unique; queue transitions are WAITING → MATCHED, CANCELLED, or EXPIRED. MATCHED rows retain the created match reference and matched timestamp.
- Category and selected subcategory define the compatibility bucket; participant language is presentation metadata and is retained as an immutable MatchParticipant locale snapshot. Pairing is FIFO within the category/subcategory bucket and is serialized with PostgreSQL transaction advisory locks and row locking.
- Match creation, initial question-generation job creation, and both queue-entry transitions commit in one transaction through the existing MatchService.
- Guest conversion transfers WAITING queue ownership and active matched participant ownership to the new user; historical completed match participant identity references remain unchanged.
- Queue status and reconnect recovery use REST snapshots. Socket.IO is notification-only and never authoritative for queue or match state.

## Quick Battle persistence

Quick Battle is an independent persistence aggregate. It is intentionally separate from the existing `Match`, `Round`, `MatchParticipant`, and `Answer` persistence used by 1v1 and 1vAI. The Quick Battle foundation migration does not add `QUICK_BATTLE` to `MatchMode`; Quick Battle workers and lifecycle rules operate on the dedicated tables below.

### Aggregate ownership and relationships

- `QuickBattleMatch` is the aggregate root and has exactly one principal owner: either `userId` or `guestIdentityId`, never both and never neither. The database enforces this with `QuickBattleMatch_owner_xor_check`. Both owner foreign keys use `ON DELETE RESTRICT`.
- A principal may have at most one match in `PREPARING`, `READY`, or `ACTIVE`. Separate partial unique indexes enforce this for registered users and guest identities. The status/creation, user/status/creation, and guest/status/creation indexes support lifecycle and owner lookups.
- V1 Quick Battle matches have exactly 10 target rounds (`roundsTarget = 10`). `currentRound` is constrained to the inclusive range 0 through `roundsTarget`.
- `QuickBattleRound` belongs to one match. `(matchId, roundNumber)` is unique; round numbers are constrained to 1–10. The composite unique key `(id, matchId)` is the parent key used by child records to prove that a referenced round belongs to the same match.
- A round may reference one generated `Question`; `questionId` is unique and the question FK uses `ON DELETE RESTRICT`. A question cannot be attached to multiple Quick Battle rounds.
- `QuickBattleQuestionJob` belongs to one match and one round. Its composite FK `(roundId, matchId)` references the matching round and prevents cross-match job linkage. One job per round is enforced by unique `roundId`; `idempotencyKey` is unique, as is optional `generatedQuestionId`.
- `QuickBattleAnswer` belongs to one match and one round. Its composite FK `(roundId, matchId)` prevents an answer from being attached to a round in another match. One answer per round is enforced by unique `roundId`; `idempotencyKey` is unique. `elapsedMs` cannot be negative.
- `QuickBattleResult` is a one-to-one final snapshot for a match: `matchId` is unique and its FK uses `ON DELETE RESTRICT`. A result therefore cannot be duplicated or detached by deleting its match.
- Match deletion cascades to its rounds, question-generation jobs, and answers as declared by the FKs. Question references and finalized results are restrictive; service authorization and lifecycle checks remain required in addition to referential integrity.

### Match and round lifecycle

- Match statuses are `PREPARING`, `READY`, `ACTIVE`, `COMPLETED`, `VOIDED`, and `CANCELLED`. The service creates a match in `PREPARING`; question generation can move it to `READY`; round publication advances the current round and activates play. Round and result finalizers own their respective completion transitions.
- A match can enter `COMPLETED` only after its 10-round lifecycle is complete. Result finalization is a separate worker responsibility; the service does not expose a finalized result until the match is `COMPLETED` and its `QuickBattleResult` exists.
- Round timestamps distinguish publication/start, deadline, ordinary completion, and technical void. A round may be voided before ordinary completion, for example when judge retries are exhausted; therefore `completedAt` is not required for a voided round.
- Match-level void state is strict: `VOIDED` requires both `voidedAt` and `voidReason`; every non-VOIDED status requires both to be NULL. Round-level void metadata must be either both NULL or both populated. These invariants are enforced by `QuickBattleMatch_void_state_consistency_check` and `QuickBattleRound_void_metadata_consistency_check`.
- Known technical void reasons include question-generation exhaustion/context mismatch and judge retry exhaustion. When a match is voided, outstanding generation and judging work is cancelled/terminalized by the responsible worker path; a voided match is not a completed scored result.

### Question-generation job and lease invariants

- `QuickBattleQuestionJob.status` uses `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, and `CANCELLED`. `attempts` starts at zero; `maxAttempts` is positive; and the database requires `0 <= attempts <= maxAttempts`.
- A claim changes the job to `PROCESSING`, increments attempts, and assigns both `leaseId` and `leaseAt`. Only the worker holding the current lease may complete or release that claim; lease identity is checked before state changes.
- In `PROCESSING`, both lease fields are mandatory. In every other job status, both must be NULL. The database enforces this through `QuickBattleQuestionJob_lease_status_consistency_check`; the retry-range rule is `QuickBattleQuestionJob_attempts_range_check`.
- Retryable failures return the job to `PENDING`, clear the lease, and move `availableAt` forward according to backoff. Exhausted attempts become `FAILED`; a terminal generation failure can void the owning match. Jobs whose match is no longer active are cancelled rather than allowed to publish work into a terminal aggregate.
- Provider calls must remain outside database transactions. Claiming, validating the lease, and committing state changes are short database transactions; the aggregate/job locking order in the worker is part of the concurrency contract.

### Answer adjudication and lease invariants

- `QuickBattleAnswer` stores the submitted response and adjudication state independently. `judgeStatus` uses the shared `JudgeStatus` enum; `decision` represents an actual judge outcome and must not be fabricated for transport/provider failure. No-response answers are marked `NOT_REQUIRED` and are not sent to the judge.
- Judge claims are limited to answers belonging to an active match and a round that is neither completed nor voided. A claim sets `judgeStatus = PROCESSING`, increments `judgeAttempts`, and assigns `judgeStartedAt` and `judgeLeaseId`.
- In `PROCESSING`, both judge lease fields are required; in every other judge status, both must be NULL. The database enforces this through `QuickBattleAnswer_judge_lease_status_consistency_check`. `judgeAttempts` is constrained to be nonnegative; the retry ceiling is enforced by the worker policy.
- A successful adjudication stores the decision and scoring fields and clears the lease. A retryable failure returns the answer to `PENDING` and clears the lease; terminal failure clears the lease and records the error. Exhausted judging retries void the affected round and match according to the worker lifecycle.
- The worker verifies the lease ID before applying a judge result. A stale worker must not overwrite a newer claim or a terminal round.

### Finalization, scoring, and immutability

- Round finalization waits until each submitted answer has completed adjudication; unanswered rounds receive a `NO_RESPONSE` answer with `judgeStatus = NOT_REQUIRED`. It marks the round complete and advances the match, or marks the match `COMPLETED` after the target round.
- Result finalization runs transactionally after match completion and validates the expected ten-round aggregate before inserting the single `QuickBattleResult` snapshot. The result records the scoring policy version, total points, correct/incorrect/no-response counts, and authoritative finalization timestamp.
- Database CHECK constraints bound `totalPoints` to 0–1500 and each outcome count to 0–10; the three outcome counts must sum to exactly 10.
- `QuickBattleResult` is immutable: a PostgreSQL trigger rejects UPDATE and DELETE. Once a result exists, triggers also reject UPDATE/DELETE of its `QuickBattleMatch` and associated `QuickBattleAnswer` rows. The result is a durable final snapshot, not a mutable cache.
- Match completion, result insertion, and any associated final state must be committed transactionally. Public result reads require both a completed match and its persisted result.

### Migration and verification requirements

- The Prisma schema describes the aggregate shape and relations, but reviewed SQL migrations are authoritative for partial unique indexes, CHECK constraints, triggers, and other PostgreSQL invariants Prisma cannot express.
- Keep the dedicated Quick Battle persistence isolated from 1v1/1vAI tables and workers unless an explicitly reviewed domain change requires otherwise.
- Every new state/lease/void/result invariant must be represented in reviewed SQL and tested directly against PostgreSQL, including both accepted and rejected states. Worker regression tests must cover claim ownership, retry/terminal transitions, void behavior, and finalization.
- Migration validation must cover both a clean database and relevant populated-database upgrade paths. Never silently rewrite invalid historical rows to make a new constraint pass; investigate and explicitly migrate any real data correction.
- This document is a design/operations reference. It does not authorize applying migrations to production during schema stabilization, and it does not replace live provider, operational, or device acceptance.

