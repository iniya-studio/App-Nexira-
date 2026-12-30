# NEX-QB-007 — Weekly Competitive Events & Ranking Contract

Status: Product policy approved; weekly event persistence, ingestion, closure, and independent backend read APIs are implemented; acceptance evidence and runtime operational validation remain in progress
Target ref: `main`
Prerequisites: NEX-QB-003 Stage 4, NEX-QB-004 scoring/result, and NEX-QB-006 registered-account eligibility

## 1. Purpose and hard boundaries

This contract defines the independent weekly competitive leaderboard for Quick Battle (the Quick Battle Stage 6 event-ranking scope).

The event leaderboard consumes only immutable, valid `QuickBattleResult` records and their owning `QuickBattleMatch` records. It MUST remain independent of standard `Match`, 1v1/1vAI settlement, XP, `GlobalUserRanking`, `UserRanking`, and `RankingTransaction`.

This stage does not define or authorize prizes, cash rewards, entry fees, purchases, payments, refunds, payouts, or a financial ledger. A leaderboard winner is a competitive standing only; it does not imply a financial or material reward.

The approved match scoring policy remains `quick-battle-score-v1` from NEX-QB-004. This contract does not alter per-match scoring.

## 2. Event cadence and authoritative time window

- Events are weekly and use UTC exclusively.
- Each event window is the half-open interval `[startAt, endAt)`.
- `startAt` is Monday at 00:00:00 UTC.
- `endAt` is the following Monday at 00:00:00 UTC.
- A match belongs to the event whose window contains the match's authoritative `QuickBattleMatch.completedAt`.
- A timestamp exactly equal to an event's `endAt` belongs to the next event, never the closing event.
- `QuickBattleResult.finalizedAt`, result creation time, worker execution time, and job enqueue time MUST NOT determine event membership or any leaderboard tie-break.

A match started in one event but completed in the next event belongs to the next event. A match completed before the boundary but finalized by the asynchronous result worker after the boundary belongs to the earlier event.

All event boundaries and persisted event timestamps must be timezone-aware database timestamps. The application must derive UTC week boundaries deterministically; it must not rely on server-local timezone.

## 3. Eligibility and event entry

Eligibility follows NEX-QB-006, with the following approved point-in-time rule:

- Only an authenticated, active registered account (`PrincipalType.USER`) may start an eligible Quick Battle match.
- **Account eligibility is snapshotted authoritatively at the actual match start.** In the current Quick Battle lifecycle, this is the transaction that publishes the first question and sets `QuickBattleMatch.startedAt` (not the earlier creation of a `PREPARING` match). The snapshot must be written by the server from persisted account state in that same transaction; client claims are never accepted.
- A match whose owner was an active registered account at the instant `QuickBattleMatch.startedAt` is set retains that eligibility if the account later becomes inactive (`SUSPENDED` or another non-active state), including before weekly event closure. A later account-status change MUST NOT retroactively remove an otherwise valid completed result from the event.
- A match started while its account is non-active is ineligible, even if a legacy/internal path later allows a result row to exist.
- Guest identities are never eligible for weekly competitive entries, including legacy guest matches that may be allowed to finish under NEX-QB-006 continuity rules.
- A match later classified as `VOIDED`, `CANCELLED`, technically invalid, or integrity-failing remains ineligible regardless of its start-time eligibility snapshot. Account eligibility does not override match-integrity validation.
- Registration is free. No payment, purchase, subscription, email-verification, win, or minimum-game requirement is introduced by this contract.
- The first valid, completed Quick Battle match for an eligible user in an event creates that user's event entry.
- An eligible user may complete an unlimited number of Quick Battle matches during the event. There is no weekly match cap and no volume bonus.
- Each user's event entry represents exactly one best valid match result for that event.

The existing active-account access-token guard and Quick Battle service enforcement remain mandatory for starting/continuing authenticated requests. Event ingestion must use the persisted match-start eligibility snapshot rather than re-checking the user's current status at result-finalization or event-closure time. Guest-owned matches must still be excluded even if a legacy guest match has a valid `QuickBattleResult`.

## 4. Event score aggregation — best single match

The leaderboard score for each user is the user's best valid single-match result in that event, not the sum or average of their matches.

A candidate match is eligible only when all of the following hold:

1. `QuickBattleMatch.status = COMPLETED`.
2. `completedAt` is non-null and falls inside the event's half-open UTC window.
3. Exactly ten rounds have valid completed outcomes under NEX-QB-003/NEX-QB-004.
4. One immutable `QuickBattleResult` exists for the match and reconciles with the persisted round/answer scoring data.
5. The scoring policy version is the approved `quick-battle-score-v1`.
6. The match belongs to an eligible active registered user.
7. The match has not been voided, cancelled, or classified as technically invalid.

For a user's competing candidate matches, choose the best record by the same ordered comparison used for leaderboard ranking in Section 5. Thus the four approved criteria determine both which match is retained as that user's event-best record and how users are ordered against one another.

No points are added for playing more matches. A later match replaces the user's current best record only if it is strictly better under the complete comparison tuple. If all four values are equal, retain the earlier completed match as the representative record; do not churn the entry on an exact duplicate-quality attempt.

## 5. Leaderboard ordering and tie rules

Compare each user's retained best match lexicographically in this exact order:

1. **Total score:** higher `QuickBattleResult.totalPoints` ranks higher.
2. **Accuracy:** more correct answers in that same best match ranks higher. Quick Battle has exactly ten rounds, so comparing `correctAnswers` is equivalent to comparing accuracy percentage. Incorrect and no-response counts do not add tie-break credit.
3. **Total answer time:** lower total `elapsedMs` across all ten persisted round outcomes in that same match ranks higher. Include the persisted elapsed time for explicit `NO_RESPONSE` outcomes; do not omit unanswered rounds from the total.
4. **Completion time:** earlier `QuickBattleMatch.completedAt` ranks higher. Never use `QuickBattleResult.finalizedAt`.

All four values are sourced from server-authoritative persisted data. Client timestamps and client-calculated values are not accepted.

If all four comparison values are equal between users, they share the same rank. Use competition ranking: for example, `1, 1, 3`. Do not add a username, user ID, random value, or hidden fifth tie-breaker to force unique positions.

The podium consists of ranks 1, 2, and 3. Every user whose competition rank is 1, 2, or 3 is a winner. Therefore, a tie at rank 3 may produce more than three winners; a tie at rank 1 or 2 may also expand the winner set. The system must not arbitrarily remove tied users to enforce a three-person count.

## 6. Event lifecycle, delayed result finalization and closure

An event progresses through explicit lifecycle states equivalent to OPEN, CLOSING, and CLOSED. Exact enum/model names must follow repository conventions during implementation.

- OPEN accepts eligible completed match results whose `completedAt` belongs to the event window.
- At `endAt`, the event stops accepting matches completed at or after the boundary. It enters CLOSING; it is not immediately frozen as final.
- CLOSING must account for every potentially eligible match completed inside the event window whose result finalization is still pending.
- The event may become CLOSED only after all such in-window completed matches have been deterministically resolved as either a valid immutable result eligible for aggregation or a terminal void/invalid outcome excluded from competition.
- Result-worker delay must not move a match to another event or cause it to be omitted from the earlier event.
- A match that completes at or after `endAt` is assigned to the next event, even if it started earlier.
- Event closure and result finalization must coordinate transactionally or through a durable, retryable closing workflow. A transient empty query is not proof that no pending in-window match can still produce a result.
- Once CLOSED, the leaderboard and winner snapshot are immutable. Re-running workers or replaying notifications must not change standings or duplicate winners.

The implementation must define a durable way to discover all in-window completed matches, including matches whose result row does not yet exist. It must not depend solely on scanning `QuickBattleResult`, because delayed finalization means that scan can be incomplete.

## 7. Persistence, idempotency and history

Implementation must introduce event-specific persistence, separate from standard Ranking. The exact Prisma model and enum names must follow the repository's naming and migration conventions; the logical records must provide at least:

- **Weekly event:** unique UTC `startAt`/`endAt` window, lifecycle state, policy version, and lifecycle timestamps.
- **Per-user event entry:** unique event/user identity; retained best match and result references; the complete comparison values needed to reproduce ordering; timestamps/version metadata.
- **Processed-match/idempotency record:** unique event/match identity so a result is consumed at most once and safely retried.
- **Closed event snapshot:** immutable ordered standings, competition ranks, winner membership, and the retained source match/result identifiers needed for audit/history.

Use foreign keys and restrictive delete behavior for competitive history where consistent with repository retention rules. Preserve event history across later weeks; a new week creates a new independent event and cannot overwrite a prior event's entries or winners.

Every event ingestion, best-record replacement, closure, ranking assignment, and winner snapshot operation must be idempotent under retries and concurrent workers. Use database uniqueness and transaction/row-lock discipline, not in-memory locks alone. Concurrent result ingestion for one user/event must converge to the same best record regardless of worker order.

A closed snapshot must be reproducible from its retained source data and policy version. Do not silently recalculate or mutate a closed event after publication. Any future correction mechanism requires a separately approved, auditable policy; it is not authorized here.

## 8. Separation and invalid outcomes

- Quick Battle event entries and snapshots are not standard XP, standard ranking points, or 1v1/1vAI ranking transactions.
- Do not write to `Match`, `MatchSettlementService`, `XPTransaction`, `GuestXPTransaction`, `GlobalUserRanking`, `UserRanking`, or `RankingTransaction` as part of this event-ranking stage.
- `VOIDED`, `CANCELLED`, technically invalid, incomplete, or integrity-failing matches produce no competitive entry and no synthetic zero-score entry.
- A zero-point result from a valid completed ten-round match is a valid competitive result; this is distinct from a technical void or missing result.
- Guest-owned matches do not create event entries.
- Notification delivery is not the source of truth for event entry, rank, closure, or winner status.

## 9. Read contract and presentation boundary

The event read model must expose only the requested event's own standings and the authenticated user's own position in that same event. It must not merge or infer standings from standard global/season ranking or from another Quick Battle week.

At minimum, the read contract must support:
- the current weekly event and its lifecycle state;
- ordered leaderboard rows with competition rank and displayed best-match score/accuracy/time;
- the authenticated eligible user's own rank and retained best-match summary, including a clear no-entry state;
- historical closed events and their immutable winner/standing snapshots.

A user with no eligible valid match in a week has no entry/rank in that event. This must not affect any other event or any 1v1/1vAI ranking.

The backend read API is implemented with the following routes:

- `GET /quick-battles/weekly/current?limit=25&offset=0` — current UTC event, lifecycle state, and paginated ordered standings. The maximum page size is 100. If the current event row does not yet exist, the read service creates it with an idempotent upsert keyed by its UTC Monday `startAt`.
- `GET /quick-battles/weekly/me` — the authenticated user's own current-event entry, competition rank and retained best-match summary; returns an explicit `entry: null` when the user has no entry.
- `GET /quick-battles/weekly/history?limit=25&offset=0` — paginated closed-event summaries and podium winner identities.
- `GET /quick-battles/weekly/history/:eventId?limit=25&offset=0` — paginated standings from that event's immutable closed snapshot; non-closed or unknown events are not returned.

All routes are protected by the existing `AccessTokenGuard` and accept registered `USER` principals only; guest principals are rejected. Display data is limited to username and display name; account email is not exposed. The closed-event routes read the persisted snapshot rather than recalculating standings from live entries. Invalid pagination values fall back to the documented defaults; page size is capped at 100.

Client UI wiring, including the three Ranking tabs, remains a separate integration task and is tracked under GAP-SEC008-03. This contract update documents backend route behavior only; it does not claim UI completion.

## 10. Required verification

### Unit tests
- UTC Monday boundary derivation, including exact boundary instants.
- Half-open event membership.
- Best-match selection across multiple attempts, including equal-score comparisons decided by accuracy, elapsed time, and `completedAt`.
- Exact four-field ties retain the earlier completed attempt.
- Total elapsed time includes all ten outcomes, including `NO_RESPONSE`.
- Competition ranking examples: `1, 1, 3`, ties at rank 3, and more than three winners when podium ranks are tied.
- Guest exclusion and active registered-user eligibility.
- Valid zero-score match is eligible; void/cancelled/invalid/missing-result match is not.
- No volume bonus and no aggregate-sum behavior.
- Immutable closed snapshot and idempotent replay.

### PostgreSQL integration/concurrency tests
- Unique event window creation under concurrent schedulers.
- Exact Monday boundary and event assignment.
- Match completed before boundary but result finalized after boundary is included in the earlier event.
- Match started before boundary but completed at/after boundary belongs to the next event.
- CLOSING waits for all in-window pending result finalizations and does not freeze from an incomplete result scan.
- Concurrent finalization and event-closing race resolves without lost eligible matches.
- Duplicate result delivery/worker retry creates one processed-match record and one contribution.
- Concurrent attempts for one user/event converge on the same best record independent of worker order.
- A worse later match does not replace the best record; a better later match does.
- Guest, suspended/inactive account, voided, cancelled and integrity-invalid matches never create entries.
- Equal-rank users share competition rank and all podium ties are retained as winners.
- Closed snapshots remain unchanged after retries and later events.
- No writes or leakage into standard XP/Ranking/Match settlement tables.
- Historical event reads remain isolated from current event data.

CI must pass Prisma formatting/validation/generation, migration deployment against PostgreSQL, production build, focused unit tests, PostgreSQL integration/concurrency tests, lint, staging Compose validation and Docker image build.

## 11. Implementation sequence and delivery rules

1. Audit the existing Quick Battle service eligibility enforcement, match creation/completion paths, migration conventions, module boundaries and test harness before changing code.
2. Design the Prisma event/entry/processed-match/snapshot persistence and migration from the actual repository conventions.
3. Implement deterministic UTC event-window resolution and idempotent result ingestion using `QuickBattleMatch.completedAt`.
4. Implement best-record selection, four-level ordering, competition ranks and podium winner snapshots.
5. Implement durable CLOSING coordination that accounts for delayed result finalization before immutable closure.
6. Implement isolated event read APIs and tests; frontend wiring remains a separately verified integration task.
7. Run focused tests, PostgreSQL concurrency tests and the full backend CI workflow.
8. Record exact commit, CI run, tests and remaining verification boundaries in `docs/NEX-GOV-007-daily-log.md`.

Work directly on `main`; no branch is authorized or required. Do not modify standard Ranking, XP, 1v1/1vAI settlement, the approved Quick Battle scoring policy, or the guest behavior of other modes.

No gap may be marked closed from documentation or CI status alone. Close GAP-SEC008-02 only after implementation, migration, tests, CI and the relevant runtime evidence meet its acceptance criteria.

## 12. Approval record

The product owner approved the following decisions during the SEC-008 review:

- Weekly UTC event from Monday 00:00 through the following Monday 00:00, represented as a half-open interval.
- Best single valid match per user per week; unlimited matches and no volume bonus.
- Podium ranks 1–3, with every user tied at a podium rank included as a winner.
- Ordering: total score descending, correct-answer count descending, total elapsed time ascending, and `QuickBattleMatch.completedAt` ascending.
- Exact ties share competition rank; no hidden fifth tie-breaker.
- Only registered accounts active at match start are eligible; later account deactivation does not retroactively invalidate a valid match; guest, start-time-inactive, voided, cancelled and integrity-invalid matches remain excluded. No payment or minimum-match condition.
- Delayed result finalization does not change event membership; closure waits for in-window pending matches to resolve.
- Event history remains immutable and independent from standard Ranking/XP.



### Eligibility snapshot clarification — owner approval (2026-12-29)

The product owner approved this rule: record registered-account eligibility from authoritative persisted account state in the first-round publication transaction that sets `QuickBattleMatch.startedAt`. If the account later becomes inactive before weekly event closure, an otherwise valid completed match retains its eligibility and is not retroactively removed. A match started while the account is inactive is ineligible. A later official void/cancellation or integrity-invalid classification excludes the match regardless of the original eligibility snapshot. Event ingestion and closure must consume the persisted snapshot, not the account's current status.

Implementation must add and populate the required server-owned snapshot through an additive migration, after the remaining lifecycle/locking audit. No implementation or schema change is implied by this policy amendment itself.
