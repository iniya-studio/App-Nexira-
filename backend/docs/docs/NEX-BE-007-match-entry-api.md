# NEX-BE-007 — Match Entry, Synchronized Questions & Answer Acceptance

**Project:** NEXIRA  
**Version:** 1.4  
**Status:** 1vAI match entry, round start, safe question delivery, and answer acceptance implemented and CI-verified; public 1v1 matchmaking is implemented separately and remains acceptance-gated  
**Target branch:** `main`  
**Related contract:** NEX-BE-006 Match Core & Synchronized Round Contracts

## 1. Implemented scope

The backend currently contains:

- Authenticated creation of a persisted 1vAI match with required Category + Subcategory selection and participant-only match reads.
- Internal 1v1 aggregate creation for trusted matchmaking; public 1v1 matchmaking and pairing are implemented separately on `main` under `NEX-BE-009-public-1v1-matchmaking-contract.md`.
- Trusted first/next-round activation from a generated question package.
- PostgreSQL row locking for per-match round transitions and per-round answer submissions.
- Database-derived shared `startedAt` and `deadlineAt` values.
- Participant-specific localized question delivery while preserving canonical question and option IDs.
- Safe question selection that excludes `answerKey` and `gradingRubric`.
- Authenticated answer submission with server-derived acceptance time, one-answer-per-participant enforcement, and idempotent retry handling.
- A minimal answer receipt that reveals neither response correctness nor score.

The AI participant is backed by the server-side AI Opponent worker and provider adapter; generated questions and answer adjudication use the dedicated server-side provider workers. Live provider acceptance remains dependent on deployed credentials and service configuration.

## 2. Authenticated Match API

### Create a 1vAI match

- **Method:** `POST`
- **Path:** `/api/v1/matches/ai`
- **Body:** `{ "category": "science", "subcategoryId": "physics", "language": "en" }` (category and subcategory are required; language is optional)
- **Authentication:** access-token/session guard

Creates a `WAITING` match with the authenticated HUMAN principal and one AI participant. The API rejects missing, empty, or malformed category/subcategory values; the selected pair is validated against the server's canonical category catalog before match or question-generation job creation.

### Read match summary

- **Method:** `GET`
- **Path:** `/api/v1/matches/:matchId`
- **Authentication:** access-token/session guard

Only a participant can retrieve the summary. Non-members receive `404 Not Found`. Participant identity IDs, answer content, and scores are omitted.

## 3. Synchronized round and question delivery

`RoundService.startNextRound(matchId, generatedQuestion)` is an internal trusted operation, not a public HTTP endpoint.

It validates the generated question package, locks the Match row, enforces the V1 participant composition, uses PostgreSQL `clock_timestamp()`, persists one canonical Question, creates the Round, and advances the Match in one transaction. All participants in the round share the same persisted `startedAt` and `deadlineAt`.

### Read the question

- **Method:** `GET`
- **Path:** `/api/v1/matches/:matchId/rounds/:roundId/question?language=fa`
- **Authentication:** access-token/session guard

Only a participant can read the question. The `language` query value must be the participant's persisted NEXIRA language selection; it is not a second match-language preference. The response contains the canonical question identity, localized prompt/options, stable option IDs, and the shared timing fields. The query does not select `answerKey` or `gradingRubric`. Every locale enabled for matchmaking must have complete question content; canonical fallback is compatibility behavior for legacy/unlocalized records only and is not an acceptable substitute for a missing translation in an enabled locale.

## 4. Answer submission

- **Method:** `POST`
- **Path:** `/api/v1/matches/:matchId/rounds/:roundId/answers`
- **Authentication:** access-token/session guard

Request body:

```json
{
  "responseText": "B",
  "idempotencyKey": "client-generated-unique-key"
}
```

The service:

1. Locks the Round row in PostgreSQL before checking answer state.
2. Verifies that the caller is an active HUMAN participant in the match.
3. Accepts only V1 `ONE_V_ONE` and `ONE_V_AI` modes.
4. Replays the original receipt when the same idempotency key and payload are retried; rejects key reuse with a different payload.
5. Enforces one answer per participant per round, including concurrent duplicate submissions.
6. Uses PostgreSQL `clock_timestamp()` for `acceptedAt` and derives `elapsedMs` from the persisted round start.
7. Applies an exclusive deadline boundary: an answer is accepted only when `acceptedAt < deadlineAt`; at or after the deadline it is rejected.
8. Persists the answer with `judgeStatus=PENDING`, `points=0`, and `speedBonus=0`.

The response is a receipt containing answer ID, round ID, server acceptance time, and elapsed time only. It does not reveal correctness, judge reasoning, answer content, or score. No participant can read another participant's submitted answer through these routes.

## 5. Verification

**Historical baseline:** the CI run below validates the original match-entry implementation commit; it is not the current-main release gate. Current-main Backend CI #1482 (Run ID `51000430904`, code SHA `2db46aa2d1c66c51b50066f8967368b8d24d610c`) passed all 14 pipeline stages, including PostgreSQL migrations/integration tests, NestJS production build, ESLint, staging Compose validation, and staging image build. `main` now contains documentation-only commits after that code SHA (the NEX-BE-007/008/009 alignment and append-only daily-log updates); no application-code files changed after the CI-verified code SHA. The documentation edits themselves are reviewed separately, and CI does not test their factual accuracy. This CI does not prove live-provider quality or physical-device acceptance.

CI run [#42414082109](https://github.com/iniya-studio/App-Nexira-/actions/runs/42414082109) validated implementation commit `56076519e99f69caf2096f8c3ea57b5356065c43`:

- 15/15 Jest suites passed.
- 64/64 tests passed.
- Prisma formatting, validation, client generation, and migration deployment passed.
- NestJS production build passed.
- ESLint passed.

PostgreSQL integration coverage includes synchronized 1v1 question identity/deadline, localized views for both participants, independent answer acceptance, idempotent retry, duplicate submission race, and late-answer rejection.

## 6. Current implementation boundary and remaining acceptance gates

The original "not yet implemented" list in this section is a historical baseline and is superseded by the current `main` implementation and the dedicated contracts below. It must not be used as a description of current code.

Implemented on `main` with automated Backend/PostgreSQL coverage:
- Public 1v1 matchmaking and pairing API: tracked in `NEX-BE-009-public-1v1-matchmaking-contract.md`.
- Durable AI Question Generator jobs, provider adapter, retry/lease recovery, duplicate prevention, and readiness-gated replacement rounds: tracked in `NEX-BE-009-question-generation-recovery.md`.
- Server-side AI Opponent response worker and asynchronous AI Judge: tracked in `NEX-BE-010-ai-opponent-response-worker.md` and this repository's AI Judge contract.
- Deadline processing, explicit `NO_RESPONSE`, round finalization, technical-void handling, score ledger, match finalization, and settlement: tracked in `NEX-BE-008-ai-judge-scoring-contract.md`.
- XP progression and eligible registered-user 1v1 ranking settlement: tracked in `NEX-BE-010-match-progression-and-ranking-settlement-contract.md`.
- Cross-locale participant snapshots, localized question delivery, and locale-aware Judge routing: tracked in `NEX-BE-010-cross-locale-1v1-contract.md`.

Remaining acceptance gates are distinct from implementation:
- Live credentials/model verification and real-provider evaluation for Question Generator, AI Judge, and AI Opponent.
- Production runtime observability, metrics, and alerting.
- Physical two-client/device acceptance and live-network/reconnect verification.
- Formal quality acceptance of generated content across all target locales.

A green CI run verifies the automated pipeline and tests on its commit; it does not establish live-provider quality, production operation, or physical-device acceptance.
