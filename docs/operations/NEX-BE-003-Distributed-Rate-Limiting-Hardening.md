# NEX-BE-003 — Distributed Rate-Limiting Hardening

- **Status:** In progress — shared PostgreSQL adapter implemented; selected flows accepted by CI; remaining sensitive flows are still in scope.
- **Architecture:** PostgreSQL-backed atomic fixed-window counters through `SharedRateLimitService`.
- **Production policy:** Fail closed on shared-store or HMAC configuration errors. No process-local production fallback.
- **Scope:** Sensitive account, authentication, verification, guest-start, password-recovery, session and profile operations identified by SEC-001. Existing Match and Guest Conversion controls remain independently owned and must retain their current behavior.

## 1. Architecture decision

The Backend uses PostgreSQL as its shared durable data store. A separate Redis service is not required for the currently established rate-limit requirements and would add operational complexity without a demonstrated need.

`SharedRateLimitService` uses:
- PostgreSQL atomic `INSERT ... ON CONFLICT DO UPDATE` fixed-window counters;
- PostgreSQL `clock_timestamp()` for window alignment and expiry calculations;
- HMAC-SHA256 bucket keys using the independent `NEXIRA_RATE_LIMIT_HMAC_SECRET`;
- scope, subject and window separation;
- independent database statements so downstream failures do not roll back consumed attempts;
- bounded input validation and cleanup of expired records;
- explicit failure propagation; callers must not silently bypass the limiter.

The adapter returns `allowed`, `limit`, `remaining`, `retryAfterSeconds` and `resetAt`.

## 2. Implemented and CI-accepted paths

| Path | Current implementation | Evidence |
|---|---|---|
| Guest start | Shared PostgreSQL limiter, scoped by client IP | Backend CI #1218, Run ID 50153229852 |
| Auth register/login/Google challenge and sign-in | Shared limiter integration in AuthService | Backend CI #1217, Run ID 50147219086 |
| Email verification resend | User and IP scopes; verification token consumption limited by IP | Backend CI #1220, Run ID 50300128008 |
| Forgot Password | Normalized-email and IP scopes before user lookup | Backend CI #1224, Run ID 50302318613 |
| Password Reset | IP scope before token shape validation, lookup and Argon2 | Backend CI #1224, Run ID 50302318613 |
| Password Change | Authenticated-principal and IP scopes before user lookup and Argon2; fail-closed | Backend CI #1228, Run ID 50304459496 |
| Refresh Session | Shared PostgreSQL IP and HMAC token-fingerprint scopes before credential format validation and refresh transaction | Backend CI #1251, Run ID 50311472020 |
| Session list / logout / logout-all / revoke | Shared PostgreSQL principal and trusted-IP scopes; UUID v4 validation for revoke; atomic Logout All session/refresh-token revocation | Backend CI #1271, Run ID 50320042117; PostgreSQL integration 24/24; Controller 5/5; Service 10/10 |
| Profile update | Shared PostgreSQL principal scope; 10 attempts per principal per 900 seconds; independent USER/GUEST subjects; 429 with retryAfterSeconds; fail-closed | Backend CI #1286, Run ID 50325703952; PostgreSQL integration 25/25; Profile Service 10/10; Profile Controller 2/2 |

CI references:
- https://github.com/iniya-studio/App-Nexira-/actions/runs/50147219086
- https://github.com/iniya-studio/App-Nexira-/actions/runs/50153229852
- https://github.com/iniya-studio/App-Nexira-/actions/runs/50300128008
- https://github.com/iniya-studio/App-Nexira-/actions/runs/50302318613

These are path-specific CI acceptances. They do not establish that every SEC-001 operation has been integrated or that live external providers have been verified.

## 3. Existing independent controls that must be preserved

- Guest conversion and retry use their existing atomic PostgreSQL counters and ownership/concurrency controls. Do not replace or weaken these as part of unrelated path work.
- Match rate limiting remains under its existing Match-specific implementation. Do not alter Match timing, scoring, matchmaking or limiter behavior in this work.
- The shared adapter is not a reason to redesign identity, refresh-token rotation, session ownership or profile semantics.

## 4. Remaining SEC-001 integration scope

The following operations remain subject to the SEC-001 audit and acceptance process before this hardening task can be closed:

1. Refresh Session — accepted by Backend CI #1251 (Run ID 50311472020; commit `00a101d6e09b32e54f2c644dbda85da88739993b`). Shared PostgreSQL IP and keyed token-fingerprint scopes execute before credential format validation and before any refresh transaction; raw refresh tokens and idempotency keys are never bucket subjects.
2. Session list, logout, logout-all and session revoke — accepted by Backend CI #1271 (Run ID 50320042117; commit `926051ea3c981e8b4af13bafc4d476709d8a507a`). Shared PostgreSQL principal and trusted-IP scopes, UUID v4 validation for Revoke, and atomic Logout All session/refresh-token revocation passed; PostgreSQL integration 24/24, Controller unit 5/5, Service unit 10/10, and Refresh Rate Limit unit 4/4.
3. Profile update — accepted by Backend CI #1286 (Run ID 50325703952; commit `888079bc0b5ebd7f788b936c28d92a6ef79fd119`). Principal-scoped shared PostgreSQL limiter at `PATCH /profile/me`: 10 attempts per principal per 900 seconds, independent USER/GUEST subjects; PostgreSQL integration 25/25, Profile Service 10/10, Profile Controller 2/2.
4. Any additional sensitive path discovered by the section-wide audit.

Each path must be audited, have its gaps recorded, be implemented independently, pass unit/integration/regression tests, and have evidence recorded in NEX-GOV-007 before moving to the next sub-scope.

## 5. Security and reliability requirements

- Use trusted client IP resolution only; forwarded headers must be governed by `TRUST_PROXY_HOPS`.
- Never store raw email, passwords, access tokens, refresh tokens, verification/reset tokens or personal payloads as bucket identifiers.
- Use the independent HMAC key; production configuration must provide at least 32 bytes of secret material.
- Keep scopes and subjects separated to prevent cross-operation counter collisions.
- Enforce limits before expensive password hashing, token lookup where applicable, and email delivery.
- Refresh Session defaults: 30 attempts per trusted IP per 15 minutes; 10 attempts per valid token fingerprint per 15 minutes. Values are configurable through `REFRESH_SESSION_IP_*` and `REFRESH_SESSION_TOKEN_*` environment variables.
- Profile Update default: 10 attempts per authenticated principal per 15 minutes, with separate `USER:<id>` and `GUEST:<id>` subjects and no IP scope. Configure through `PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS` and `PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS`.
- Session management defaults (each scope uses a 15-minute window): List — 60 per principal / 120 per IP; Logout — 30 per principal / 60 per IP; Logout All — 10 per principal / 30 per IP; Revoke — 30 per principal / 60 per IP. Each operation has independent `SESSION_<OPERATION>_PRINCIPAL_*` and `SESSION_<OPERATION>_IP_*` configuration values in the development and staging examples.
- Return stable HTTP 429 responses with `retryAfterSeconds` when blocked.
- Shared-store errors must fail closed; never silently fall back to per-instance Maps in production.
- Maintain bounded cardinality and cleanup for expired buckets.
- Tests must cover thresholds, window boundaries, concurrent increments across independent connections/instances, scope/subject isolation, restart persistence, cleanup, HMAC configuration failure and database outage behavior.
- Keep operational logs and metrics free of secrets and personal payloads.

## 6. Staging configuration

`.env.staging.example` must declare all scope-specific limits used by the implemented flows. It must contain only placeholder secret material, never a reusable production HMAC key.

## 8. Friends and Notifications API policy (GAP-SEC005-02)

The Friends and Notifications controllers use the same PostgreSQL-backed shared limiter through `SocialRateLimitService`. Limits are fixed in the version-controlled policy and use independent operation scopes. The primary subject is the authenticated principal (`<principalType>:<principalId>`); the two abuse-sensitive Friends operations also consume a separate trusted-IP bucket using Express `request.ip`, governed by `TRUST_PROXY_HOPS`.

| Endpoint operation | Principal limit | Window | Additional IP limit | IP window |
|---|---:|---:|---:|---:|
| Friends list | 60 | 60s | — | — |
| Friends search | 20 | 60s | 60 | 60s |
| Friends blocks list | 60 | 60s | — | — |
| Friends requests list | 60 | 60s | — | — |
| Send friend request | 5 | 900s | 30 | 900s |
| Accept request | 20 | 60s | — | — |
| Decline request | 20 | 60s | — | — |
| Cancel request | 20 | 60s | — | — |
| Remove friend | 10 | 60s | — | — |
| Block user | 10 | 60s | — | — |
| Unblock user | 10 | 60s | — | — |
| Notifications list | 30 | 60s | — | — |
| Notifications unread count | 30 | 60s | — | — |
| Mark notification read | 60 | 60s | — | — |
| Mark all notifications read | 10 | 60s | — | — |
| Delete notification | 20 | 60s | — | — |

A rejected request returns HTTP 429 with `retryAfterSeconds`. The IP bucket is evaluated only after the principal bucket allows the request. Missing trusted IP on an IP-limited operation and any PostgreSQL/HMAC failure reject the request; there is no local-memory fallback. Guest access and existing ownership checks remain unchanged.

Client behavior was checked before approving the policy: unread-count polling occurs every 30 seconds (about two calls/minute); Friends loads three read endpoints together and search is user-triggered; Notifications list loads on screen/filter changes. The 30/minute Notifications read and unread-count ceilings therefore leave substantial headroom over the observed polling cadence.

Acceptance requires controller policy tests for all 16 routes, service tests for principal/IP bucket separation and 429 behavior, existing PostgreSQL multi-instance limiter integration tests, plus the Friends/Notifications ownership regression suite. CI evidence must be recorded before closing GAP-SEC005-02.

## 7. Completion criteria

GAP-SEC001-01 and this document may be marked complete only when:
- every sensitive operation identified by SEC-001 is integrated or has a documented, technically justified exclusion;
- all path-specific acceptance tests and PostgreSQL integration tests pass;
- no production path relies on an in-memory limiter or bypasses a shared-store failure;
- staging configuration matches the implemented environment variables;
- all required regression tests pass without changing Guest Conversion or Match behavior;
- the evidence and exact commits/CI runs are recorded in NEX-GOV-007.

**Current state:** Guest start, Auth, Email Verification, Forgot Password, Password Reset and Password Change have CI evidence. Refresh Session was accepted by Backend CI #1251 (Run ID 50311472020; commit `00a101d6e09b32e54f2c644dbda85da88739993b`). Session list/logout/logout-all/revoke were accepted by Backend CI #1271 (Run ID 50320042117; commit `926051ea3c981e8b4af13bafc4d476709d8a507a`), including PostgreSQL integration 24/24, Controller unit 5/5, Service unit 10/10 and Refresh Rate Limit unit 4/4. Profile update was accepted by Backend CI #1286 (Run ID 50325703952; commit `888079bc0b5ebd7f788b936c28d92a6ef79fd119`), including PostgreSQL integration 25/25, Profile Service 10/10 and Profile Controller 2/2. All currently audited SEC-001-01 rate-limit paths have path-specific CI evidence; GAP-SEC001-01 is closed in NEX-GOV-007. The broader NEX-BE-003 document remains in progress pending confirmation that no additional sensitive path is in scope and final operational review.
