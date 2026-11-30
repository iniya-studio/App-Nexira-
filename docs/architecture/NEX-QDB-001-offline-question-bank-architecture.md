# NEX-QDB-001 — Offline Question Bank Architecture

- **Status:** Approved product decision / Architecture registered
- **Implementation status:** Not implemented — documentation only
- **Owner:** NEXIRA product and engineering
- **Target:** Initial offline question bank for V1
- **Repository branch:** `main`

## 1. Purpose

NEXIRA's AI Question Generator remains the primary source of newly generated questions while the required online services are available. A permanent, locally available question bank will complement the AI system and provide a dependable question source when the device is offline or the question-generation service is temporarily unavailable.

The offline bank is a first-class product capability, not a replacement for AI question generation and not a temporary test fixture.

## 2. Approved initial scope

The current category taxonomy contains **23 top-level categories and 115 subcategories**.

- Initial target: **20 approved questions per subcategory**, split into:
  - **15 standard multiple-choice questions** (each with exactly four answer options).
  - **5 image-based multiple-choice questions** (each includes a relevant image and four answer options).
- Initial total: **2,300 questions**: 1,725 standard questions and 575 image-based questions across all 115 subcategories.
- Future target: **at least 100 questions per subcategory**, or **11,500 questions** at the 100-question milestone.
- The bank must be extensible beyond 100 questions per subcategory without requiring a schema or client-flow redesign.

The initial 20-question collection is a planned content target. It is not yet authored, integrated, or shipped.

## 3. Difficulty is deliberately excluded

Difficulty is **not** part of the initial offline-bank product model or player flow.

- Do not add a difficulty-selection screen or an extra step before a match.
- Do not require a difficulty field to store, retrieve, validate, or serve a bank question.
- Do not filter bank questions by difficulty.
- Question quality must still be consistently high; excluding difficulty does not lower editorial standards.

Any future decision to introduce difficulty must be made separately and must not be assumed by the initial implementation.

## 4. Question-source policy

1. **Online primary source:** AI-generated questions remain the preferred source when the required AI service is available.
2. **Offline source:** The locally stored question bank is available without a network connection.
3. **Resilience fallback:** The bank may be used when AI generation fails, times out, or is temporarily unavailable, subject to the mode's rules.
4. **Unified match experience:** The player should not need to choose a question source. Source selection is an internal system responsibility.
5. **No forced online dependency for bank access:** Questions already installed on the device must remain usable without downloading or contacting a server.

The exact source-selection policy, including retry limits and fallback timing, will be finalized during implementation and must avoid delaying match start unnecessarily.

## 5. Offline capability and mode boundaries

The bank makes question content available offline; it does **not** by itself make every multiplayer mode playable offline.

- A solo/offline-capable experience such as a properly implemented offline 1vAI flow may consume local bank questions.
- Live 1v1 and Quick Battle remain online competitive modes where their matchmaking, synchronization, timing, judging, and authoritative result rules require connectivity.
- Do not silently convert a live multiplayer match into an offline match or imply that the question bank removes networking requirements.
- Existing 1v1, 1vAI, and Quick Battle behavior must not be changed as part of registering this document.

## 6. Content coverage and question quality

Every question must be mapped to exactly one existing top-level category and one valid subcategory from the current NEXIRA taxonomy.

Every question is four-option multiple choice. Each record must support, at minimum:

- Stable question identifier.
- Category identifier and subcategory identifier.
- Question text.
- Exactly four answer options.
- Question media type (standard or image-based).
- For image-based questions, a required image asset reference, with the image genuinely relevant to answering the question.
- Correct-answer reference.
- Content locale/language.
- Content provenance or editorial source metadata sufficient for review.
- Content version or revision metadata.

The final data contract will be specified before implementation. Do not assume that the above list is the final storage schema.

Editorial acceptance criteria:

- Factually correct and verifiable.
- Clearly worded, unambiguous, and appropriate to the mapped subcategory.
- One defensibly correct answer.
- Plausible but clearly incorrect distractors.
- No duplicate or near-duplicate questions within the same subcategory set.
- For image-based questions, the image must be clear, relevant, rights-cleared/licensed or otherwise approved for use, and must not reveal the answer through accidental labels or annotations.
- No misleading, outdated, culturally narrow, or needlessly subjective claims.
- Language quality appropriate to the supported locale.
- Reviewed before inclusion in a production bank.

## 7. Bank updates and versioning

The installed bank must work independently of network access. When online, the application may check for and download approved bank updates.

The implementation should use versioned content and a safe update process:

- A bank release has an identifiable version/manifest.
- Downloaded content is validated before activation (including integrity and schema compatibility checks).
- An incomplete or invalid update must not corrupt or replace the last known-good local bank.
- The app retains the last known-good bank until a newer release is fully validated.
- Updates must be incremental where practical, while preserving a reliable full-install/recovery path.
- The app must not need to fetch an update before serving already-installed questions.

The delivery mechanism, hosting, compression, and update cadence remain implementation decisions.

## 8. Test and rollout plan

### Phase A — Content pilot (before full implementation)

1. Select a representative sample of subcategories across different top-level categories.
2. Prepare 15 standard four-option questions and 5 image-based four-option questions for each selected subcategory.
3. Validate taxonomy mapping, answer correctness, wording, all four options, image relevance/quality/usage rights, duplicates, and locale.
4. Review the sample with the product owner and revise the content rules if necessary.

### Phase B — Full initial content set

1. Produce 15 approved standard four-option questions and 5 approved image-based four-option questions for each of the 115 subcategories.
2. Verify coverage: 115 × (15 standard + 5 image-based) = 2,300 approved questions (1,725 standard and 575 image-based).
3. Run automated structural checks, image-asset checks, and editorial review before packaging.

### Phase C — Technical implementation

Only after the pilot and the architecture/data-contract review:

1. Implement local storage and question retrieval.
2. Integrate source selection between online AI generation and the local bank.
3. Implement versioned, integrity-checked bank updates.
4. Define offline-capable mode behavior without weakening online competitive-mode rules.
5. Add tests for offline access, fallback, no-repeat behavior within a match, invalid updates, recovery, and taxonomy coverage.

### Phase D — Device and match testing

Verify on a real Android device:
- Installed questions load with network disabled.
- A match using local questions can complete in the supported offline-capable mode.
- AI remains the preferred online source when available.
- Temporary AI/service failure can fall back to the bank without an unnecessary extra player step.
- Live multiplayer modes correctly enforce their online requirements.
- A failed update leaves the previous bank usable.

## 9. Explicit non-goals for this registration

This document does not authorize or claim completion of:

- Generating or adding the 2,300 question records now (including sourcing or creating the 575 image assets).
- Implementing local database/storage or question retrieval.
- Changing the match-start UI or adding difficulty selection.
- Changing AI Question Generator or AI Judge behavior.
- Changing 1v1, 1vAI, or Quick Battle match rules.
- Enabling offline live multiplayer.
- Building the bank update service or downloading content.
- Releasing an APK or running CI solely for this documentation change.

## 10. Future expansion

After the initial bank is tested in the product, increase coverage from 20 to 100 or more questions per subcategory. Expansion must preserve stable IDs, category mappings, content validation, versioning, and compatibility with installed clients.

## 11. Decision record

The product owner approved the following decisions:

- A permanent offline question bank complements AI-generated questions.
- AI remains the primary online question source.
- The initial bank target is 20 questions per each of 115 subcategories (2,300 total): 15 standard four-option questions and 5 image-based four-option questions per subcategory.
- Difficulty is excluded from the initial data model and player flow.
- The bank is tested in a representative pilot before full content production and technical integration.
- Full implementation follows the pilot and architecture review; this document registration alone does not start that implementation.
