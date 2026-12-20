# NEX-BE-009 — Public 1v1 Matchmaking & Pairing Contract

**Project:** NEXIRA  
**Version:** 1.0  
**Status:** V1 implementation on `main`; Backend CI, PostgreSQL 16 migrations/integration tests, and Android CI passed; public queue-to-ten-round-settlement integration is verified; two-device acceptance remains pending  
**Target:** Existing `main` modular monolith  
**Depends on:** NEX-BE-006 Synchronized Match Core; NEX-BE-002 Identity & Access; NEX-BE-003 Guest & Session Foundation  
**Scope:** Public V1 1v1 queue, atomic human pairing, queue lifecycle, and client notification/recovery.

## 1. Objective and boundaries

Expose the existing internal `MatchService.createOneVsOne` capability through a safe public matchmaking flow. Reuse the existing Match, MatchParticipant, question-generation, round, answer, result, identity, and scoring services.

This work MUST NOT redesign Match Core, change 1vAI behavior, rewrite identity/session foundations, implement V2 rooms, or introduce Redis, a broker, microservices, or Kubernetes. PostgreSQL remains the source of truth. Socket.IO is a notification/transport layer only.

1v1 means exactly two HUMAN participants. Both receive the same persisted canonical question, option IDs/order, round start timestamp, and deadline under NEX-BE-006. The server remains authoritative for every match decision.

## 2. Current implementation baseline and remaining acceptance gap

Implemented on `main`:
- `MatchMode.ONE_V_ONE`, `MatchParticipant`, and the shared authoritative match lifecycle.
- Persistent PostgreSQL public matchmaking queue, authenticated enqueue/status/cancel REST endpoints, idempotency, one-WAITING-entry-per-principal constraints, and configured expiry.
- Atomic category/subcategory pairing with FIFO ordering, PostgreSQL locking, cancellation-race handling, and retry-worker recovery.
- Atomic queue-to-match/participant/question-job creation through the existing MatchService transaction.
- Guest and registered principal support, including queue and active-match ownership transfer during guest conversion with session revalidation.
- PostgreSQL-backed rate limiting with independent buckets per mode for match creation and answer submission across 1v1, 1vAI, and Quick Battle; the approved per-mode thresholds and windows are preserved, so activity in one mode does not consume another mode's quota.
- Authenticated Socket.IO `/matchmaking` namespace for authorized subscription and post-commit match-found notification.
- Production client 1v1 entry, persistent queue start/status/cancel, waiting UI, REST polling, back cancellation, process-restart recovery, and handoff to the shared online Match adapter.
- Automated PostgreSQL integration coverage for public queue-to-ten-round settlement, locale snapshots, guest conversion during an active round, queue fairness, and relevant concurrency/recovery paths.

Remaining acceptance gap:
- Physical two-device execution of the scenarios in NEX-BE-011, including real deployed Backend connectivity, simultaneous clients, reconnect/force-stop recovery, and final end-to-end verification.
- Client-side Socket.IO subscription is not currently used for queue discovery; the client uses authenticated REST polling and authoritative REST snapshots. This is a transport optimization, not a blocker for the current REST-based flow.

## 3. V1 product rules

1. Both guest and registered users may enter public 1v1. Registration is not a prerequisite for playing.
2. A principal may have at most one active matchmaking entry at a time.
3. A principal may not be paired with itself, including multiple sessions belonging to the same underlying user or guest identity.
4. Only compatible entries may pair. Compatibility is exact match on normalized category and subcategory for V1. Player language is presentation metadata and may differ between opponents; preserve each participant's language snapshot for localized content.
5. Pair the oldest compatible waiting entry first (FIFO within the compatibility group).
6. Pairing creates exactly one match with exactly two HUMAN participants and consumes both queue entries atomically.
7. A player must not receive a match-found result until the pairing transaction commits.
8. If no compatible opponent exists, the player remains WAITING and can cancel or query status.
9. A queue cancellation racing with pairing must have one deterministic winner: either cancellation commits and pairing cannot consume the entry, or pairing commits and cancellation reports that the entry is already matched. Never create an orphan match or leave one entry reusable.
10. A disconnected client does not automatically leave the queue or cancel a committed match. Reconnect must recover state from the server.
11. Match readiness, shared question delivery, round clock, answer acceptance, scoring, and result follow NEX-BE-006 unchanged.
12. Match score, XP, and Ranking remain separate. No ELO/rating-based matchmaking or ranking formula is introduced by this contract.

## 4. Queue persistence

Add a dedicated `MatchmakingEntry` persistence model in an additive migration. Do not overload `Match` with queue state and do not use a client-only or in-memory queue.

Minimum fields:
- UUID primary key.
- Exactly one principal reference: nullable `userId` or nullable `guestIdentityId`.
- Normalized `category` and `language`.
- Status: `WAITING`, `MATCHED`, `CANCELLED`, or `EXPIRED`.
- `queuedAt`, `matchedAt`, `cancelledAt`, `expiresAt` timestamps as applicable.
- Nullable `matchId`, populated only after successful pairing.
- Unique request idempotency key (or equivalent scoped idempotency record) to make enqueue retries safe.
- Optional non-sensitive metadata only; never persist access/refresh tokens.

Database constraints:
- Exactly one of `userId` and `guestIdentityId` is non-null.
- A matched entry must reference its resulting match; non-matched entries must not claim a match.
- A principal can have at most one `WAITING` entry across sessions. Enforce with PostgreSQL partial unique indexes for user and guest identity separately; ordinary Prisma nullable compound uniqueness is not sufficient.
- Index compatible waiting entries by status, category, subcategory, and queue timestamp.
- Add foreign keys with deliberate delete behavior consistent with existing identity retention rules.
- Preserve the approved initial migration. Add a new migration only for this demonstrated requirement.

The exact retention window and expiry duration must be configuration-driven and documented before enabling a cleanup worker. Do not hard-code an arbitrary user-facing timeout.

## 5. Atomic pairing algorithm

Pairing must be transaction-safe under multiple concurrent API requests or workers.

1. Authenticate the caller through the existing access-token/session guard and derive the principal from the verified token. Ignore any client-supplied user, guest, or participant ID.
2. Create or retrieve the caller's idempotent WAITING entry. Validate category/language against server allowlists and normalize before persistence.
3. Attempt to claim the oldest compatible WAITING entry belonging to a different principal.
4. Use PostgreSQL row locking/conditional updates (e.g. `FOR UPDATE SKIP LOCKED`) or an equivalently proven serialization strategy. A read-then-write sequence without locking is forbidden.
   - FIFO is strict: if the oldest compatible entry's principal mutex or queue row is temporarily locked, the pairing attempt must stop for that compatibility bucket. It must not skip the locked entry and pair a newer candidate.
   - A database-backed retry worker must revisit eligible buckets after locks are released, without requiring another player to enqueue. Retry scheduling must not starve other category/subcategory buckets; queue order within each bucket remains `queuedAt ASC, id ASC`.
5. Lock/claim both entries in a deterministic order, re-check status and compatibility inside the transaction, and transition both entries to MATCHED exactly once.
6. Create the 1v1 Match, exactly two HUMAN MatchParticipant rows, and the initial QuestionGenerationJob in the same transaction. Reuse the existing match/question-generation policy and round count snapshot.
7. Store the resulting `matchId` on both entries and commit.
8. Publish notifications only after commit. If notification delivery fails, the committed match remains recoverable through the status endpoint and reconnect snapshot.
9. A retry of the same enqueue request returns its original queue/match state; it must not create another entry or match.
10. If a transaction fails, neither queue entry may remain MATCHED and no partial match/question job may survive.

Refactor only the minimum existing MatchService transaction boundary needed to create a 1v1 match inside the pairing transaction. Keep the current public/internal method behavior covered by tests. Do not duplicate the match creation, participant mapping, or initial question-job logic in the matchmaking service.

## 6. REST API contract

All endpoints are under `/api/v1` and require the existing AccessTokenGuard unless explicitly stated otherwise.

| Method | Path | Purpose |
|---|---|---|
| POST | `/matchmaking/queue` | Enqueue or return the idempotent existing queue state |
| GET | `/matchmaking/queue/me` | Return the caller's authoritative queue state and matched match summary, if any |
| DELETE | `/matchmaking/queue/me` | Cancel only an entry that is still WAITING |

Request fields for enqueue:
- `category`
- `language`
- `idempotencyKey`

Response states must be explicit and stable:
- `WAITING`: queue entry exists; no opponent assigned.
- `MATCHED`: committed `matchId` and safe match summary available.
- `CANCELLED`: entry was cancelled before pairing.
- `EXPIRED`: server-side expiry policy ended the entry.

Never expose the opponent's principal ID, email, guest ID, session ID, or private account metadata. A matched response may expose only the safe participant presentation fields already allowed by the match snapshot contract.

The queue status endpoint is authoritative. A client must not infer pairing solely from a socket event.

## 7. Realtime notification and recovery

The authenticated Socket.IO `/matchmaking` namespace is implemented on `main`. It supports authorized subscribe/unsubscribe and post-commit match-found notification. The REST queue status endpoint and match snapshot remain authoritative.

Current client behavior:
- The production client uses authenticated REST polling (one-second interval) for queue discovery and state recovery.
- Client-side Socket.IO subscription is not currently wired into the queue UI; it remains an optional transport optimization and must not be represented as a missing prerequisite for the current REST-based flow.
- Reconnect and app-restart recovery query authoritative queue/match state so a missed notification cannot strand a participant.

Security requirements for the implemented gateway:
- Authenticate socket connections using the existing access-token/session validation behavior.
- Re-check participant ownership on every subscription.
- Derive server-side socket rooms from verified principal/match membership; client-selected room names are never an authorization mechanism.
- A revoked/expired session must lose socket access.
- Never broadcast one player's answer content or private state to the opponent.
- Notifications are at-least-best-effort; REST status/snapshot recovery is the source of truth.
- Reconnect must re-authenticate and rejoin only authorized rooms.

## 8. Abuse, limits, and failure handling

- Apply atomic PostgreSQL-backed rate limits across all Backend instances, with independent scope buckets for each mode and operation: match creation (1vAI, 1v1 enqueue, and Quick Battle) and answer submission (1v1, 1vAI, and Quick Battle). Use hashed principal-scoped keys, database-clock fixed windows, bounded retention, and fail closed when the shared store is unavailable. Activity in one mode must not consume another mode's quota. Keep cancellation/status polling limits separately documented.
- Reject invalid category/language, oversized values, malformed idempotency keys, and repeated abusive enqueue attempts.
- Do not reveal queue depth, opponent identity, or other players' queue metadata.
- Do not allow a client to cancel a MATCHED entry to invalidate a committed match.
- Handle stale WAITING entries with a bounded cleanup process based on configured expiry.
- Log queue/pairing state transitions with correlation IDs, but never credentials or sensitive principal data.
- Socket downtime, app backgrounding, and network retries must not corrupt queue state.

## 9. Required verification

Unit tests:
- category/language normalization and compatibility.
- FIFO selection among compatible entries.
- no self-pairing across duplicate sessions.
- guest and registered principal mapping.
- enqueue idempotency and duplicate active-entry rejection.
- cancellation only while WAITING.
- safe public queue/match response serialization.

PostgreSQL 16 integration tests:
- two compatible principals enqueue and pair into exactly one match.
- same category/subcategory entries pair even when participant locales differ; different category or subcategory selections remain WAITING.
- three or more principals pair without duplicate consumption.
- concurrent pairing workers cannot consume one entry twice.
- enqueue retry cannot create duplicate queue entries or matches.
- cancellation-versus-pairing race has exactly one valid outcome.
- transaction failure rolls back both queue transitions, match, participants, and question job.
- one user with multiple sessions cannot pair against itself.
- guest-to-registered conversion/revocation behavior follows current identity constraints.
- reconnect/status recovery returns the committed match after a missed notification.
- a temporarily locked oldest FIFO candidate is retried by the PostgreSQL queue worker after its principal lock is released, without requiring a new enqueue.
- multiple independent MatchRateLimitService instances concurrently consume the same PostgreSQL principal/scope bucket; the configured number of attempts is allowed exactly once and all attempts remain committed.
- different match-creation and answer scopes remain isolated, and the shared counter survives transaction boundaries.
- paired match enters the existing shared readiness/question lifecycle without changing 1vAI behavior.

Realtime tests:
- only the two authorized participants receive match-found and match lifecycle events.
- forged room IDs and unauthorized subscriptions are rejected.
- revoked sessions cannot continue through an existing socket.
- disconnect/reconnect does not change queue or match state.

Quality gates:
- Prisma format/validate/generate.
- Additive migration deploy against PostgreSQL 16.
- Nest build and ESLint.
- Full Backend unit/integration suite.
- Android/Frontend tests and build after client integration.
- Manual two-device 1v1 verification before enabling the production entry point.

## 10. Implementation sequence

**A — Persistence and queue service:** schema/migration, DTOs, queue lifecycle, atomic pairing, and PostgreSQL race tests.

**B — REST and authenticated realtime:** queue endpoints, WebSocket authentication/subscription, committed match-found notification, and reconnect snapshot.

**C — Frontend integration:** online matchmaking adapter, Quick Battle/1v1 entry, waiting/cancel/reconnect states, then reuse the existing online match lifecycle. Do not simulate an opponent or local result in production.

**D — End-to-end acceptance:** two real clients, guest and registered identities, category/language compatibility, concurrent queue load, cancellation race, reconnect, and complete shared-question match.

No production 1v1 enablement until all applicable gates pass. 1vAI remains unchanged and independently testable.


## 11. Main implementation status — 2026-11-14

The public 1v1 queue implementation has been ported directly to `main`. No new branch was created during this implementation. The older PR #11 branch remains a historical source only and must not be merged wholesale because it diverged from current main.

Implemented on `main`:
- Additive Prisma model and PostgreSQL migration: `MatchmakingEntry`, partial unique indexes for one WAITING entry per stable user/guest principal, idempotency key uniqueness, expiry/history indexes, and principal/match foreign keys.
- Authenticated REST endpoints: `POST /api/v1/matchmaking/queue`, `GET /api/v1/matchmaking/queue/me`, and `DELETE /api/v1/matchmaking/queue/me`.
- Category/subcategory compatibility, FIFO pairing, PostgreSQL advisory locks, `FOR UPDATE SKIP LOCKED`, idempotency, queue TTL, cancellation race handling, and atomic queue-to-match/question-job creation through the existing MatchService transaction.
- Strict FIFO lock handling: a temporarily locked oldest candidate is a barrier, never a skippable candidate. A PostgreSQL-backed queue retry worker revisits the oldest eligible entry per compatibility bucket after locks release. A singleton PostgreSQL cursor serializes bucket-page selection across Backend instances and advances after each selected page; each active bucket is revisited after at most one complete cursor cycle, while FIFO order inside each bucket remains unchanged.
- The atomic PostgreSQL MatchRateLimit store is shared across Backend instances, while hashed scope keys keep each mode and operation in an independent bucket: 1vAI creation, 1v1 enqueue, Quick Battle creation, and answer submission for each mode. Keys are SHA-256 hashes of scope and stable principal identity; fixed windows use the PostgreSQL clock, and stale counters are purged after seven days.
- Current principal and session are revalidated under database locks before enqueue. Stale opponent entries without an active session are expired rather than paired.
- Guest conversion transfers waiting queue ownership and active matched participant/queue ownership. It acquires the guest principal lock, then the same compatibility-bucket lock(s), then active Match row locks, and only then the GuestIdentity row lock; this preserves lock order with enqueue and match finalization. It then locks and revalidates the exact authenticated UserSession (guest owner, unrevoked, unexpired) before creating the account, serializing conversion against logout.
- Authenticated Socket.IO namespace `/matchmaking` supports subscribe/unsubscribe and post-commit match-found notification. REST queue status remains the source of truth.
- Production client entry for 1v1, persistent queue start/status/cancel, waiting screen, one-second REST polling, Android/browser back cancellation, automatic queue/match recovery after app restart, and handoff to the shared online Match adapter.
- Match GET now returns the authorized participant score snapshot needed to restore a live 1v1 after process death; the client distinguishes both human participants and winner identity.
- The full backend lifecycle integration now enters through the public matchmaking queue (two active authenticated principals), verifies both queue entries are atomically MATCHED to one match, executes all ten synchronized rounds, finalizes once, settles XP/Global Ranking exactly once, and confirms both queue snapshots return terminal NOT_QUEUED state.
- Guest-conversion PostgreSQL integration now starts a real ACTIVE round before conversion, verifies the new USER and opponent recover the same question/deadline and both submit accepted answers, while the old guest principal can neither read nor submit. A separate session integration test verifies a logged-out guest cannot convert and no account is created; the conversion transaction row-locks and revalidates the exact guest session.

**Rollout protection:** server enqueue is disabled by default outside automated tests unless `NEXIRA_PUBLIC_1V1_ENABLED=true`; the Android/web production entry point is client-disabled unless `VITE_ENABLE_PUBLIC_1V1=true`. Both flags must remain off until all acceptance gates pass.

**Automated verification — 2026-11-14:**
- Backend CI run `43639642201` completed successfully: Prisma formatting/validation/client generation, PostgreSQL 16 migration deployment, NestJS production build, 38/38 suites and 214/214 tests, and ESLint passed.
- Backend CI run `43643270328` completed successfully after the staging baseline was added; Backend quality checks, Compose validation, and Docker image build passed.
- Android CI run `43641610815` completed successfully: 98/98 frontend/Match Engine tests, Vite/Capacitor build, Gradle APK build, APK verification, and artifact upload passed.
- Backend CI run `44055646276` completed successfully on `847f9d17383a66501acbb53e493fe81af3ff3eb8`: 44/44 suites and 255/255 tests, including the public queue → full ten-round 1v1 → exactly-once settlement path; PostgreSQL 16 migrations, NestJS build, ESLint, Compose validation, and staging Docker image build also passed.
- Backend CI run `44061093871` completed successfully on `275ea52494129957b2d6cbe93ae7594d22be10bc`: 45/45 suites and 259/259 tests; exact guest-session revalidation/lock, revoked-session conversion rejection, live-round guest-to-user ownership transfer, same-question/deadline recovery, accepted answer submission by both players, and corrected SKIP LOCKED deadline-race retry all passed. Prisma format/validate/generate, PostgreSQL 16 migrations, NestJS build, ESLint, Compose validation, and staging Docker image build also passed.
- These results verify automated code and database gates, not a live two-device match. Physical-device pairing, reconnect, force-stop recovery, and end-to-end guest conversion on two separate devices remain pending.
- The client currently uses authenticated REST polling for queue discovery; the server-side Socket.IO gateway is implemented, while client subscription remains a later transport optimization. REST status/snapshot remains authoritative.

**Release gate:** do not enable production rollout until CI is green, PostgreSQL 16 migration and concurrency tests pass, and all required two-device tests in [NEX-BE-011 — Public 1v1 Acceptance Checklist](./NEX-BE-011-public-1v1-acceptance-checklist.md) pass. 1vAI shared lifecycle and scoring remain unchanged.
