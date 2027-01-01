# NEXIRA Question Generator Evaluation Protocol

**Protocol ID:** NEX-GEN-EVAL-001  
**Version:** 0.1.0  
**Status:** Protocol draft — implementation may prepare capture and validation artifacts; numeric acceptance thresholds and sample sizes require explicit Product/QA approval.  
**Owner:** NEXIRA Product / Backend / QA  
**Target branch:** `main` only  
**Related contracts:** `NEX-BE-009-question-generation-recovery.md`, `NEX-BE-010-cross-locale-1v1-contract.md`, `GAP-SEC009-02`  
**Evaluation target:** AI Question Generator only. This protocol does not evaluate AI Judge decisions or AI Opponent behavior.

## 1. Purpose and current gate

This protocol defines how NEXIRA will collect, independently review, and evaluate actual generated question packages. Unit tests, provider-adapter mocks, schema validation, and the existing topic-verifier call are engineering evidence; none is evidence that real generated content is factually correct, linguistically natural, appropriately difficult, or semantically equivalent across locales.

The external Provider/model cannot currently be exercised because a lawful payment route is unavailable before the planned Armenia bank-account opening. This is an external commercial dependency, not a reason to bypass provider access controls. Until valid access is available:

- do not send paid Provider requests or attempt an unauthorized payment workaround;
- do not fabricate provider outputs or relabel mock fixtures as live samples;
- prepare the protocol, data contract, offline validators, review workflow, and report tooling independently of the Provider;
- keep live-provider quality, latency, cost, and production acceptance explicitly **BLOCKED / NOT EVALUATED**;
- do not close `GAP-SEC009-02` based on offline preparation alone.

No Provider API key, credential, personal data, participant identity, or secret may be stored in the repository or evaluation artifacts.

## 2. Evaluation unit and evidence classes

The primary evaluation unit is one **semantic question package**: one canonical question plus its required localized renderings, settings, answer key, and grading material. Individual localized renderings are reviewed as linked views of the same semantic item, not independent questions.

Keep these evidence classes separate:

1. **Synthetic/fixture cases:** authored for validator, parser, and report-tool tests. They can prove tool behavior only.
2. **Real generated development samples:** captured from the intended Provider/model and used for error analysis and iterative improvements. Repeated use is expected; they are not final holdout evidence.
3. **Locked release holdout:** a separately sampled and human-adjudicated set, withheld from prompt, model, policy, schema, and threshold tuning. It is evaluated only after the candidate configuration and acceptance criteria are frozen.
4. **Production monitoring sample:** sampled from actual operation after deployment, under approved privacy and retention controls. It is not interchangeable with a pre-release holdout.

A dataset must identify its evidence class. Never combine these classes into one metric or describe synthetic data as production-representative.

## 3. Required provenance and capture contract

Every captured package must have a stable `caseId` and a stable `questionFamilyId`. The family groups paraphrases, translations, near-duplicates, re-generations of the same underlying fact, and content derived from a common source. Family assignment must occur before any dataset split.

Capture the following fields when available:

### 3.1 Generation provenance

- dataset ID/version, case ID, question-family ID, evidence class, source batch ID;
- capture timestamp in ISO-8601 UTC;
- source environment identifier (never a secret or full deployment URL);
- repository commit SHA and generator build/version;
- Provider identifier, exact model identifier/version, and provider request/response IDs only if safe and non-secret;
- generation-policy/prompt version, structured-output schema version, content version;
- retry/attempt number and terminal generation status;
- generation latency and Provider-reported token/cost fields only when actually returned and safe to retain;
- canonical locale and exact required locale set.

### 3.2 Question package

- category and subcategory IDs;
- requested and returned difficulty;
- answer type (`MULTIPLE_CHOICE` or `FREE_TEXT`);
- time limit;
- canonical prompt, canonical options and stable option IDs where applicable;
- answer key, expected answer and grading rubric;
- every localized prompt, option, expected answer and rubric, keyed by the exact locale ID;
- content fingerprint and a separate normalized family/source fingerprint where defined;
- structural validation and topic-verifier outcomes, recorded as system signals, not human gold labels.

Capture the exact output before any human correction. If a reviewer proposes a correction, store it as a separate review annotation; never silently overwrite the original model output.

### 3.3 Privacy and integrity

Exclude participant IDs, account IDs, emails, session tokens, request authorization headers, API keys, and other personal or secret data. If source traffic is used, remove or transform identifiers before capture and retain only the minimum approved sampling metadata. Store raw provider payloads only if the security/privacy policy explicitly permits it; otherwise store the normalized question package and a cryptographic hash of the retained artifact.

Each immutable capture artifact must have a SHA-256 digest. Dataset revisions increment the dataset version and record the parent version and change rationale.

## 4. Independent human-review rubric

Reviewers must evaluate the original output, not a corrected version. Where feasible, the factual reviewer should first assess the question and derive the answer independently before seeing the model's answer key. The locale reviewer should assess the localized rendering without relying on the canonical answer wording as a translation template.

For each dimension, record one of: `PASS`, `MINOR_ISSUE`, `MAJOR_ISSUE`, `CRITICAL_FAILURE`, or `NOT_APPLICABLE`, plus a written rationale and evidence reference. These labels support triage and analysis; they are not yet numeric release thresholds.

### 4.1 Subject-matter and answer integrity

- **Factual correctness:** claims are accurate and not materially outdated for the question's intended context.
- **Answer-key correctness:** the supplied answer key/expected answer is correct and supported by the question.
- **Single-answer validity:** the question has one defensible correct answer where the format requires one; no hidden ambiguity or multiple valid choices.
- **Topic relevance:** the item genuinely tests the selected category/subcategory, not merely echoing its wording.
- **Difficulty fit:** the reasoning and knowledge burden match the requested difficulty, based on the intended audience and category.
- **Answerability:** the question can reasonably be answered within the configured time limit without requiring unstated assumptions.

### 4.2 Format-specific quality

For `MULTIPLE_CHOICE`:
- exactly one correct option is defensible;
- distractors are plausible but demonstrably incorrect;
- options are mutually distinguishable, non-duplicative, and grammatically compatible with the prompt;
- stable option IDs preserve the same answer identity across every locale;
- no option gives away the answer through length, wording, or formatting alone unless inherent to the subject.

For `FREE_TEXT`:
- the expected answer is accurate and sufficiently specific;
- the rubric identifies essential concepts rather than relying on exact-string matching;
- acceptable equivalent answers, synonyms, and concise formulations are represented where relevant;
- the rubric does not accept materially wrong answers or reject ordinary correct variants.

### 4.3 Language and cross-locale quality

A qualified reviewer for each locale assesses:
- grammaticality, spelling, punctuation, script, diacritics, and naturalness;
- terminology and register appropriate to the intended audience;
- preservation of the exact tested fact, answer identity, scope, negation, units, dates, names, and qualifiers;
- semantic equivalence between canonical and localized versions;
- option alignment and answer-key identity across locales;
- locale-specific ambiguity, cultural assumptions, transliteration, and right-to-left presentation risks where applicable.

A translation can be fluent and still fail if it changes what is being tested or makes a different answer correct. Locale review must therefore include semantic verification, not only proofreading.

### 4.4 Novelty and duplicate quality

Review for:
- exact repeats;
- lexical near-duplicates and light rewrites;
- semantic paraphrases that test the same fact;
- cross-language duplicates;
- repeated question templates that create predictable answer patterns.

The existing deterministic lexical duplicate guard is a separate engineering control. Human semantic novelty review remains necessary, especially across languages.

## 5. Review independence and adjudication

- Subject-matter correctness and answer-key review require a reviewer competent in the relevant domain.
- Every locale requires a reviewer competent in that locale; machine translation or the same generation Provider is not an independent reviewer.
- Reviewers must not use the generation model or the topic-verifier model as the gold-label authority.
- Record reviewer role/qualification reference, review timestamp, decision, rationale, and conflicts of interest. Avoid exposing personal reviewer details in public artifacts.
- Any disagreement on factual correctness, answer identity, ambiguity, or cross-locale meaning is escalated to an independent adjudicator.
- Preserve original decisions and adjudication history; do not erase disagreement.
- A case is eligible for a gold-labelled dataset only after required reviews and adjudication are complete.

## 6. Sampling and dataset splits

Sampling must reflect both NEXIRA's intended use and observed generation traffic. The target dimensions include:

- all 23 categories and 115 subcategories, with category-only paths represented where supported;
- all 20 active V1 locale IDs;
- both answer types;
- the difficulty values actually supported by the relevant mode (do not assume Match and Quick Battle have identical difficulty contracts);
- configured time limits and relevant locale/script combinations, including RTL/LTR pairs;
- common and edge-case content, including numeric facts, dates, units, proper nouns, negation, multi-step reasoning, and locale-sensitive concepts.

Report two views separately:
1. **Natural-distribution sample:** preserves observed traffic proportions and is used to understand likely operational behavior.
2. **Challenge strata:** deliberately enriches rare but high-risk cases such as ambiguous answers, distractor failures, cross-locale meaning drift, and near-duplicates.

Do not claim a deliberately balanced or enriched set is representative of production traffic.

Before selecting a sample size or numerical acceptance threshold, Product and QA must approve a written rationale covering expected error prevalence, release risk, locale coverage, reviewer capacity, and uncertainty. This protocol intentionally sets **no sample count, pass percentage, confidence target, or numeric release threshold**.

Split by `questionFamilyId` and source batch, never by individual rendering or paraphrase. Keep development and locked holdout disjoint at family level. Do not mix Provider, model, prompt/policy, schema, generator build, or locale-normalization versions in one evaluation run. If a configuration changes after holdout results are viewed, the affected holdout is no longer locked for that candidate; a fresh untouched holdout version is required.

## 7. Metrics and reporting

Report counts and rates with explicit denominators. Always show non-completed generation outcomes separately from content-quality outcomes.

### 7.1 Operational generation metrics

- completion, refusal, timeout, provider/network error, malformed response, validation rejection, and retry/exhaustion rates;
- end-to-end generation latency and Provider-call latency, with percentile distributions when sample volume supports them;
- retry count and recovery outcome;
- cost/token usage only when verified from Provider usage data;
- results by Provider/model/policy version and locale set.

### 7.2 Content-quality metrics

- factual correctness and answer-key correctness;
- topic relevance and difficulty fit;
- unambiguous-answer rate;
- multiple-choice distractor quality and option-integrity rate;
- free-text rubric adequacy and equivalent-answer coverage;
- language naturalness/grammar and cross-locale semantic-equivalence rate;
- answerability/time-limit fit;
- exact, lexical, semantic, and cross-locale duplicate rates;
- critical-failure counts and rates.

Break down results by locale, category/subcategory, answer type, difficulty, and source/evidence class. Aggregate results must not hide a weak locale or a high-risk stratum. Show raw numerator/denominator and missing-review counts. Do not collapse critical failures into a reassuring average.

Where statistical intervals are later approved, account for dependence by resampling question families rather than treating localized renderings or paraphrases as independent samples. The interval method, seed, and uncertainty assumptions must be versioned in the report manifest.

## 8. Run manifest and reproducibility

Every formal run must include an immutable manifest recording:

- run ID, dataset ID/version, evidence class, split, and dataset artifact SHA-256;
- exact repository commit SHA, generator build, Provider, model, generation-policy/prompt version, schema version, and locale registry version;
- sample selection method, source batches, timestamp window, and family-level split identity;
- reviewer/adjudication protocol version and review completion counts;
- evaluator version, metric definitions, and any approved thresholds;
- output artifact paths and SHA-256 digests;
- whether the run used real Provider output, synthetic fixtures, or replayed captured output.

A run is invalid for release claims if its manifest is missing, its dataset/output hash does not match, versions are mixed, required reviews are incomplete, or the evidence class is misrepresented.

## 9. Release decision and failure handling

A release decision requires:
1. approved sampling plan and numeric acceptance criteria;
2. representative real Provider/model output captured with full provenance;
3. completed independent subject-matter and locale review;
4. a locked holdout not used for tuning;
5. reproducible metrics with explicit denominators and high-risk failure analysis;
6. review of operational reliability, latency, and cost in the intended deployment environment;
7. documented Product/QA approval.

Critical factual errors, wrong answer keys, multiple defensible answers, changed answer identity across locales, or material cross-locale meaning drift must be individually investigated. Do not hide them behind aggregate pass rates. Any remediation changes the candidate configuration and must be evaluated on development data before a fresh holdout is used.

## 10. Current implementation status

The offline capture and validation foundation is implemented in the backend. It prepares trustworthy evaluation artifacts without requiring a live Provider call. It does not score factual or linguistic content and does not establish Generator quality.

### 10.1 Implemented capture and dataset contract

Implementation: `backend/src/modules/match/question-generator-evaluation.ts`.

- `captureQuestionGeneratorPackage` builds an allowlisted evaluation package from the supported Question fields and provenance inputs. It does not copy arbitrary source objects or unrelated account/session fields.
- Capture requires the localized rendering keys to match the requested locale set exactly. Package validation checks locale IDs against the enabled locale registry and validates canonical/localized content and answer-format structure.
- Package provenance records the application commit, generator version, Provider/model identifiers, generation-policy version, schema version, content version, locale-registry version, and source environment.
- Optional content fingerprints are checked against the normalized question fingerprint contract.
- Dataset validation enforces the evidence-class/split pairing, non-empty package set, unique case IDs, exact locale coverage, and consistent generation provenance across all packages.
- Family-level split isolation prevents one `questionFamilyId` from appearing in more than one dataset split. Synthetic/fixture evidence remains restricted to the development split.

### 10.2 Implemented review and reproducibility contracts

- Review annotations are validated against known dataset cases and the defined review dimensions/ratings. They carry pseudonymous reviewer references, reviewer role, an opaque `reviewerQualificationReference` pointing to separately retained qualification evidence, declared independence, timestamps, rationale, and locale-review requirements. The reference is not itself proof that the reviewer is qualified or independent.
- The denominator-aware report builder emits one row for every applicable review dimension and locale. It derives the denominator from dataset packages (including answer-type applicability for distractor and free-text rubric review), and reports applicable, reviewed, and unreviewed cases; annotation and distinct-reviewer counts; annotation/case counts by rating; and disagreement/adjudication/unresolved-disagreement counts.
- Duplicate annotations for the same case/reviewer/dimension/locale are rejected. Locale annotations must target a locale actually required by that package.
- Adjudication records are accepted only when at least two distinct reviewers have conflicting ratings for the exact case/dimension/locale. The adjudicator must be distinct from those reviewers; the record preserves reviewer references, final rating, timestamp, rationale, evidence reference, and an opaque `adjudicatorQualificationReference`. The tooling records declared independence and qualification-evidence references; it cannot independently establish real-world identity, qualifications, or independence.
- Review summaries and reports are descriptive coverage/accounting outputs, not acceptance scores or release thresholds.
- Run-manifest validation checks exact dataset identity, evidence class and split, application/generator/Provider/model/policy/schema/locale provenance, exact dataset artifact SHA-256, locale and source-batch coverage, review protocol and completion summary, sample-selection metadata, acceptance-criteria version, and output artifact names/digests.

### 10.3 Offline CLI and tests

- CLI: `backend/tools/validate-question-generator-dataset.ts`.
- Package script: `npm run question-generator:validate -- <dataset.json>`.
- Dataset validator: `npm run question-generator:validate -- <dataset.json>`. It validates structure/provenance and enabled-locale coverage, then reports the artifact SHA-256.
- Review report: `npm run question-generator:report -- <dataset.json> <review-annotations.json> <adjudications.json> [report.json]`. It validates annotations/adjudications and emits the denominator-aware JSON report. The optional output file is created exclusively (an existing file is not overwritten).
- Blind review packet: `npm run question-generator:blind-review -- <dataset.json> [blind-review-packet.json]`. It validates the dataset and exports canonical/localized prompts and unmarked multiple-choice options, but deliberately omits `answerKey`, localized `expectedAnswer`, all grading rubrics, Provider/model/generator provenance, system-verifier signals, question-family IDs, and source-batch IDs. The optional output file is created exclusively.
- The blind packet includes the correct multiple-choice option among the ordinary choices because the reviewer must independently determine the answer; it does not identify which option is keyed as correct. For FREE_TEXT it omits the expected answer entirely. Rubric-quality review must be a separate later stage after the blind independent-answer assessment, otherwise the rubric itself can leak the expected answer.
- All three commands are offline. The report and blind-packet CLIs read the exact dataset bytes for SHA-256 identity and make no Provider request. The report makes no content-quality score, acceptance-threshold, or release-decision claim.
- Dedicated contract tests before blind-packet work: `backend/src/modules/match/question-generator-evaluation.spec.ts` — 21 tests, verified by Backend CI #1822. The new blind-packet contract test is added separately and awaits its own CI verification.

### 10.4 Blind review packet boundary

`buildQuestionGeneratorBlindReviewPacket` is an allowlisted projection, not a redaction pass over the original package. It copies only case reference, taxonomy/difficulty, answer type, time limit, canonical prompt/options, and required localized prompt/options. Hidden answer material and generation provenance are never serialized into the packet. The dataset artifact SHA-256 is retained for traceability. The packet does not itself collect reviewer answers or prove reviewer independence; those remain separate controlled review records.

### 10.5 Remaining work and evidence boundary

1. Keep independently derived answers as a separate evidence track from scored review annotations. The evaluation-bundle CLI now packages both reports with artifact hashes for traceability; any later answer-key adjudication must be a distinct, controlled post-submission stage and must preserve the original response.
2. Obtain lawful access to the exact intended Provider/model configuration before collecting real generated samples.
3. Obtain Product/QA approval for sampling rationale, sample size, and numeric acceptance criteria; none is set by this protocol.
4. Capture real development samples, independently review factual correctness and every required locale, then create a locked family-disjoint holdout after the candidate configuration is frozen.
5. Evaluate operational reliability, latency and cost only from actual Provider responses and approved deployment evidence.

**Current state:** offline capture, dataset validation, review annotation validation/coverage summaries, manifest validation, denominator-aware report CLI, blind-review packet export, and contract tests are implemented. No real Provider output, independent human gold review, adjudicated locked holdout, approved sample size, or approved numerical threshold is available. `GAP-SEC009-02` remains **OPEN**; offline tooling and green CI are not evidence of Generator content quality or release acceptance.


### 10.6 Independent reviewer response validation

The independent-answer response artifact is validated against the exact dataset-derived blind packet. The CLI rebuilds the allowlisted packet from the supplied dataset, rejects a packet whose structure or content differs, hashes the exact packet file bytes, and requires the response artifact's `blindPacketArtifactSha256` to match that digest. The response's dataset digest must also match the exact dataset bytes. Optional validated output is created with exclusive-write semantics and is never overwritten.

Command:

`npm run question-generator:independent-response -- <dataset.json> <blind-review-packet.json> <independent-answer-response.json> [validated-response.json]`

This is structural/provenance validation only. It records an opaque `reviewerQualificationReference` that must point to separately retained qualification evidence, but it does not prove reviewer identity, qualification, independence, completeness of all case/locale responses, or the truth of the submitted answer. It does not reveal or compare the answer key. Independent responses remain distinct from review annotations; any answer-key adjudication must occur only after the independent response has been immutably captured and must be recorded as a separate, controlled decision.


### 10.7 Independent-answer coverage report

The offline coverage-report CLI reads the exact dataset, blind-packet, and independent-response artifact bytes. It validates the dataset, rebuilds the allowlisted blind packet and rejects any supplied packet that differs, hashes the exact packet and response bytes, validates the response against the exact packet digest, and emits descriptive coverage counts by required locale and answer type. The report records all three artifact digests and reviewer reference but does not include submitted answers or rationales.

Command:

`npm run question-generator:independent-coverage -- <dataset.json> <blind-review-packet.json> <independent-answer-response.json> [coverage-report.json]`

An optional output file is created exclusively and is never overwritten. Without an output path, the report is written to standard output. It retains the reviewer's qualification-evidence reference alongside the reviewer reference. This report describes response coverage only; it does not compare responses with the answer key, infer correctness, establish reviewer identity/qualification/independence, or make an acceptance/release decision. The CLI must be exercised against actual artifacts before operational use.


### 10.8 Combined evaluation evidence bundle

The evaluation-bundle CLI packages the denominator-aware human-review report and the independent-answer coverage report into one traceable output while preserving them as separate evidence tracks. It hashes the exact dataset, annotation, adjudication, blind-packet, and response artifact bytes; rebuilds and compares the allowlisted blind packet; and includes the two existing reports without converting independent answers into review annotations, correctness labels, adjudications, acceptance decisions, or release decisions.

Command:

`npm run question-generator:evaluation-bundle -- <dataset.json> <review-annotations.json> <adjudications.json> <blind-review-packet.json> <independent-answer-response.json> [evaluation-bundle.json]`

The optional output file is created exclusively and is never overwritten. The bundle is an evidence index/container, not a merged score. Its component reports retain their own denominators and limitations. It does not establish reviewer identity, qualification, or independence, and it does not compare independent answers with the answer key. The CLI must pass its end-to-end smoke test before operational use.
