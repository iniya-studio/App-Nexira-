# NEX-QB-006 — Quick Battle Registered-Account Eligibility

Status: Product rule approved
Target ref: `main`

## 1. Product rule

Quick Battle is available only to authenticated, active registered user accounts (`PrincipalType.USER`).

Guest access remains available for the existing 1vsAI and 1vs1 modes. This policy is specific to Quick Battle and must not change guest eligibility or behavior in those modes.

Registration remains free. This eligibility rule does not introduce a payment, purchase, subscription, or email-verification requirement.

## 2. Legacy active-match continuity

If a guest already has an active Quick Battle created before this rule is enforced, the guest may recover and finish that existing match. This exception prevents a policy rollout from stranding a player in an in-progress match.

After the legacy active match is finalized, the guest cannot create another Quick Battle. A guest with no active Quick Battle receives an authorization failure when attempting to start one.

## 3. Enforcement

- Enforce eligibility in the backend service; client-side visibility is not an authorization boundary.
- Revalidate guest identity under the existing principal transaction lock.
- Check for an existing active match before rejecting a guest, solely to preserve legacy-match continuity.
- Never create a new `QuickBattleMatch`, round, or question-generation job for a guest.
- Keep all existing guest behavior in 1vsAI and 1vs1 unchanged.
- Registered accounts must still pass the existing access-token guard, which verifies that the account is active.

## 4. Required tests

- A stale/converted guest identity cannot proceed.
- A valid guest without an active Quick Battle receives a forbidden response.
- A valid guest with a legacy active match can recover it without creating another match.
- A registered user can create a Quick Battle.
- The registered user's profile language remains authoritative.
- Existing 1vsAI and 1vs1 guest tests remain green.

## 5. Scope boundary

This rule does not implement weekly event scoring, leaderboards, tie-breakers, prizes, cash balances, entry fees, payments, refunds, or payouts. Those remain separate decisions and stages.

Work directly on `main`; no branch is authorized or required.
