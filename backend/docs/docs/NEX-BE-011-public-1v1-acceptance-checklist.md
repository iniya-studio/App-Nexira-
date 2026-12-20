# NEX-BE-011 — Public 1v1 Acceptance Checklist

**Status:** Automated backend queue-to-ten-round lifecycle and guest conversion during a live round passed; physical two-device acceptance plan — execution pending  
**Branch policy:** All implementation and documentation changes are made directly on `main`. Do not create a new branch for this work.  
**Release rule:** Keep both public 1v1 feature flags disabled until every required acceptance test passes.

## 1. Feature gates and environment

Before controlled acceptance testing:

- Backend: set `NEXIRA_PUBLIC_1V1_ENABLED=true`.
- Frontend build: set `VITE_ENABLE_PUBLIC_1V1=true`.
- Use a deployed HTTPS API and the intended PostgreSQL 16 database.
- Keep production rollout disabled for general users until the acceptance report is approved.
- Use two separate Android devices and two distinct principals. Never share access or refresh tokens between devices.

## 2. Required two-device test matrix

| ID | Scenario | Expected result | Evidence |
|---|---|---|---|
| 1 | Guest A and registered B enqueue the same category and subcategory; their languages may be equal or different | Exactly one 1v1 match is created; both queue entries become MATCHED. Language does not affect compatibility. | Queue IDs, match ID, participant IDs, each participant's language snapshot |
| 2 | Same category and subcategory but different languages | Pair normally; each client receives its own localized rendering of the same canonical question, with identical option IDs, answer identity, difficulty, time limit, and shared deadline | Both queue entries MATCHED; same match/question IDs and deadline; localized payloads recorded for each participant |
| 3 | Same language but different category or subcategory selection | No pairing across incompatible category/subcategory buckets; both entries remain independently WAITING. | Both queue IDs and statuses; category/subcategory values |
| 4 | One principal attempts to enqueue from two sessions/devices | Only one WAITING entry; second enqueue is rejected safely | Principal ID, both session IDs, one queue row |
| 5 | Three or more compatible players enqueue | FIFO pairing; no queue entry is consumed twice | Queue timestamps and resulting match IDs |
| 6 | Player cancels while another enqueue attempts pairing | Exactly one valid outcome: cancellation wins or pairing wins; never a half-match | Queue states and match rows |
| 7 | Both clients enter the matched game | Same match, same round, same canonical question and time limit | Match ID, round ID, question ID, deadline |
| 8 | Both players submit at nearly the same time | Each accepted answer is stored once; server remains final authority | Answer IDs, idempotency keys, timestamps |
| 9 | One player submits at the deadline boundary | Exactly one valid server outcome; no duplicate scoring or double finalization | Answer status, round status, result |
| 10 | Network drops and reconnects | Client restores the same active match and current scores | Match snapshot before/after reconnect |
| 11 | App is force-stopped and reopened during a round | Queue recovery opens the same match and restores round/question state | Match ID, round ID, participant scores |
| 12 | Guest converts to a registered account during a live round | Queue and active participant ownership transfer; the new account and opponent recover the same question/deadline and both submit answers; old guest can no longer read or submit; no duplicate XP | Old guest ID, new user ID, match/round/question IDs, accepted answer IDs, session revocation state |
| 13 | Match completes normally | Correct winner/draw, XP ledger and eligible ranking transactions are committed exactly once | MatchResult, XPTransaction, RankingTransaction |
| 14 | Match ends by forfeit/deadline | Correct terminal result and exactly-once settlement | MatchResult and progression ledgers |
| 15 | Android system Back is pressed while searching | Queue cancellation is requested; app returns to mode selection | Queue status CANCELLED or MATCHED |
| 16 | A completed match is followed by a new 1v1 search | New idempotency key and new queue entry; previous result is not replayed as an active queue | Old/new queue IDs and idempotency keys |

## 3. Regression checks

- Run the existing 1vAI lifecycle tests before and after public 1v1 acceptance.
- Confirm AI Question Generator and AI Judge behavior is unchanged.
- Confirm shared Match Engine scoring, deadlines, and finalization behavior are unchanged.
- Confirm 1v1 and 1vAI XP settlement is idempotent.
- Confirm each mode has independent create/start and answer-submission rate-limit buckets; preserve the approved per-mode limits/windows and do not let activity in one mode consume another mode's quota.
- During 1v1 queue start, recovery, cancellation, and pairing, confirm active 1vAI and Quick Battle state remains unchanged.
- Confirm Quick Battle finalization/retry does not mutate standard XP or Ranking tables.
- Confirm a registered 1vAI participant receives XP exactly once and does not receive competitive 1v1 Ranking entries.
- Confirm guests earn XP/levels but do not enter registered-user ranking tables.
- Confirm registered users update Global Ranking and the active Seasonal Ranking independently from XP.

## 4. Automated quality gates

The backend has a PostgreSQL integration path that starts two authenticated principals through the public matchmaking queue, verifies exactly one shared 1v1 match and two MATCHED queue entries, confirms both principals recover the same active match snapshot, runs all ten synchronized rounds, finalizes once, settles XP and Global Ranking exactly once, and verifies both queue snapshots become terminal. A PostgreSQL race test covers a late answer versus deadline finalization with one NO_RESPONSE and penalty per player and no duplicate worker outcome. Guest-conversion integration starts a genuinely ACTIVE round, transfers queue/participant ownership, verifies the new USER and opponent recover the same question/deadline and both submit accepted answers, and confirms the old guest cannot read or submit. Session integration also proves a revoked guest session cannot convert and no account is created. Backend CI run `44061093871` passed on code commit `275ea52494129957b2d6cbe93ae7594d22be10bc` (45 suites, 259 tests); Prisma, PostgreSQL 16 migrations, Nest build, ESLint, Compose validation, and staging Docker image build all passed.

The PostgreSQL matchmaking worker fairness integration test seeds 25 active compatibility buckets and runs two independent Prisma/Backend worker instances concurrently. The shared cursor must serialize page selection so both 20-bucket batches are distinct and their union covers all 25 buckets; this proves buckets beyond the per-poll cap are not persistently starved by a fixed first page.

The AI Judge failure integration gate must cover both provider errors and repeated `UNCERTAIN` decisions exhausting the bounded retry budget. An exhausted adjudication remains an `ANSWERED` record with `decision=UNCERTAIN` and `judgeStatus=FAILED`; it must block normal early/deadline finalization, trigger technical void recovery, reverse any already-awarded round score exactly once, create one replacement-question job, and never become `INCORRECT`, `NO_RESPONSE`, or a no-response penalty. The PostgreSQL test also verifies repeated technical-void polling is idempotent.

The match-finalization recovery integration gate must inject a failure after XP/ranking ledger writes but before the finalization transaction commits. It must prove that `MatchResult`, terminal match state, XP/ranking ledger rows, and aggregate snapshots all roll back together. A separate Prisma/Backend worker instance must then recover the same eligible match while two independent finalizers race; exactly one worker may finalize it, and repeated finalization/settlement must leave one result and exactly one set of XP/ranking ledger events.

The XP/Ranking acceptance gate must assert level snapshots at 99/100, 299/300 and 599/600 lifetime XP; global-only settlement when no season covers completion time; fail-closed rollback when multiple active seasons overlap; and two independent PostgreSQL settlement transactions racing on the same user's row lock without losing either match's XP, global ranking, or seasonal ranking increments.

**Automated evidence — 2026-12-11:** Backend CI run #1160 (`48776089451`) passed on code commit `3e2e9b4c30eda979e616d328233c195f5b30ec22`. The settlement unit suite passed 13/13, the new PostgreSQL concurrent-settlement/overlapping-season suite passed 2/2, and Prisma, migrations, Nest build, full Backend tests, ESLint, Compose validation, and staging Docker image build all passed. This does not replace the two-device scenarios in Section 2.

All must pass on the current `main` commit:

1. Prisma format, validate, and client generation.
2. Additive migration deployment against PostgreSQL 16.
3. NestJS production build.
4. Full Backend unit and PostgreSQL integration suite.
5. ESLint.
6. Frontend tests.
7. Web/Android build.
8. APK verification and artifact upload.

### Current cross-mode regression evidence — 2026-12-20

The following automated safeguards have been added to the current `main` implementation and are included in the Backend unit/PostgreSQL integration quality gate:

- **Per-mode rate-limit isolation:** six independent buckets cover create/start and answer submission for 1v1, 1vAI, and Quick Battle. Existing per-mode limits and windows were preserved. Backend CI #1339 passed on the implementation commit.
- **Cross-mode state isolation:** a PostgreSQL integration test keeps active 1vAI and Quick Battle records under observation while 1v1 enqueue, recovery, cancellation, re-enqueue, and pairing execute; the selected persisted state snapshots remain unchanged. Backend CI #1341 passed.
- **Quick Battle progression isolation:** Quick Battle completion and retry assert that `UserProgress`, `XPTransaction`, `GlobalUserRanking`, `UserRanking`, and `RankingTransaction` remain unchanged. Backend CI #1350 passed.
- **Registered-user 1vAI settlement:** a PostgreSQL integration test settles a registered ONE_V_AI participant twice in separate transactions, verifies the expected XP is credited exactly once, and verifies no competitive ranking records are created. Backend CI #1355 passed on `main` commit `57778b8fa4817aa2ae252ef6ebdc6e9e48e583a2` (Run ID `50597661626`).

These results are automated regression evidence, not physical-device acceptance or live-provider acceptance. They do not waive any two-device scenario in Section 2.

## 5. Required evidence and pass criteria

Record the tested app version, main commit SHA, API deployment version, device/OS versions, test date, match IDs, round/question IDs, and relevant database ledger IDs. Never include credentials, access tokens, refresh tokens, or personal account secrets in the report.

A test passes only when the expected database state and both clients agree. A green build alone is not acceptance.

**Release approval requires:** all automated gates green, all required two-device scenarios passed, no unresolved critical/high-severity issue, and successful verification that 1vAI remains unchanged. Until then, keep `NEXIRA_PUBLIC_1V1_ENABLED` and `VITE_ENABLE_PUBLIC_1V1` off for general production users.
