# NEXIRA AI Judge Evaluation

## Purpose and status

This is an offline evaluation workflow for the free-text AI Judge. It is not a provider fallback, a production scoring rule, or evidence that the current model is accurate. The seed dataset at `evaluation/ai-judge-v1.json` is version 1.0.3 with 12 cases approved in the project conversation for workflow validation only. It is not representative model-performance evidence or a formal holdout.

## Human review gate

Every case must include a stable `questionFamilyId` that groups paraphrases, translations, near-duplicates, and responses derived from the same underlying question family. Family identifiers are required for cluster-aware uncertainty estimates and must be assigned before splitting development and holdout sets.

For every case, a reviewer must validate the canonical question, selected locale, expected answer, grading rubric, participant response, proposed gold decision, and rationale. Only then may the case be changed to:

- `labelStatus: "approved"`
- `reviewer: "<reviewer or review-ticket identifier>"`
- `reviewedAt: "<ISO-8601 timestamp>"`

Do not approve a case solely because its proposed label looks plausible. Ambiguous or culturally/localized content requires a reviewer competent in that locale and subject. Preserve the rationale and record provenance. Dataset changes must increment the dataset version and be reviewed like code.

## Capture predictions

After human review and when the intended provider/model is available, run each approved case through the exact AI Judge configuration under test. Save one JSON object per approved case:

```json
[
  { "caseId": "en-synonym-001", "status": "completed", "decision": "CORRECT", "confidence": 0.91 },
  { "caseId": "en-concise-002", "status": "timeout" }
]
```

Every approved case must have exactly one outcome row. A completed row carries its decision and confidence; a non-completed row carries only its case ID and one supported status (`refused`, `timeout`, `provider_error`, or `malformed_output`). The example is illustrative only; a formal artifact must cover every approved case in the selected dataset.

The required `questionFamilyId` is the statistical resampling unit; cases sharing it are sampled together. The confidence field means the model's estimated probability that its selected decision is correct. Capture the provider, exact model, policy/prompt/schema versions, runtime/configuration version, locale set, timestamp, source batch, and prediction artifact SHA-256 in the required run manifest. Never mix policy versions in one run.

## Run

From `backend/`:

```bash
npm run ai-judge:eval -- ./path/to/predictions.json ./path/to/run-manifest.json
```

Without both files, the command prints the review-gate counts and exits non-zero. Before calculating metrics, it validates the manifest against the dataset ID/version and the split declared by the dataset itself, the complete approved locale set, prediction count, exact prediction filename, and SHA-256 of the prediction file bytes. It refuses metrics unless every approved case has exactly one valid prediction and no unapproved/unknown case is included.

## Metrics

- **Semantic accuracy:** fraction of completed outcomes whose decision (including `UNCERTAIN`) matches the approved gold decision; this metric is conditional on Provider completion and its `total` is the completed-case count.
- **Semantic coverage:** fraction of completed outcomes receiving `CORRECT` or `INCORRECT` rather than `UNCERTAIN`; this is conditional on Provider completion.
- **Semantic abstention rate:** fraction of completed outcomes receiving `UNCERTAIN`; this is conditional on Provider completion.
- **Selective accuracy:** accuracy among completed and covered cases (`CORRECT` or `INCORRECT`).
- **Operational completion rate:** completed outcomes divided by all approved cases.
- **Operational effective coverage:** completed and covered outcomes divided by all approved cases; non-completed outcomes remain in this denominator.
- **Brier score:** mean squared error between confidence and the binary outcome “selected decision matches gold decision”; lower is better.
- **Expected calibration error (ECE):** 10-bin, count-weighted absolute gap between mean confidence and observed decision accuracy; lower is better.
- **Confusion matrix:** gold decision by predicted decision.
- **Locale breakdown:** the same metrics per locale; aggregate results must not hide a weak locale.
- **Tag/stratum breakdown:** the same metrics for each case tag, such as semantic equivalence, materially incorrect, ambiguous, or prompt injection.
- **Uncertainty intervals:** 95% question-family cluster percentile-bootstrap intervals for accuracy, coverage, selective accuracy, Brier score, and ECE, calculated independently for aggregate, locale, and tag strata. Each metric report includes case count and distinct family-cluster count.

### Bootstrap uncertainty for calibration metrics

The evaluator uses a deterministic, nonparametric question-family cluster percentile bootstrap for accuracy, coverage, selective accuracy, Brier score, and 10-bin ECE:
- 2,000 resamples per reported stratum, sampling question-family clusters with replacement; every case in a selected family is retained together, preserving within-family dependence;
- a fixed PRNG seed (`0x4e455849`) so identical inputs produce byte-for-byte reproducible interval values;
- the 2.5th and 97.5th empirical percentiles form the 95% interval;
- the same procedure is applied to aggregate, per-locale, and per-tag results; each report exposes its case count and distinct question-family cluster count.
- selective-accuracy intervals are omitted if any bootstrap replicate has zero covered cases, rather than conditioning the interval on only replicates with coverage.

These are cluster-resampling intervals conditional on the supplied labeled dataset and predictions. They account for dependence among cases assigned to the same question family, but do not correct sampling bias, label error, incorrect family assignments, provider drift, or inadequate numbers of independent families. ECE is sensitive to the fixed bin count and sparse bins; report the point estimate, interval, sample count, bin count, and stratum together. Very small strata can yield degenerate or unstable intervals and must not be interpreted as strong evidence. Bootstrap intervals do not establish that a model is calibrated or fit for release.

## Formal evaluation protocol (GAP-SEC003-02)

### Evidence classes and dataset separation

Keep three evidence classes separate:

1. **Seed/workflow cases:** the 12 cases in `evaluation/ai-judge-v1.json` (dataset v1.0.3) are approved for validating the evaluation workflow only. They are not representative, are not a release holdout, and must not be used to claim model accuracy or calibration.
2. **Development/calibration set:** a versioned, human-adjudicated set used to inspect errors, compare candidate prompt/policy configurations, and choose a candidate confidence threshold. Repeated use is expected; results from it are not final release evidence.
3. **Locked holdout set:** a separate, versioned set whose labels and predictions are not used to tune prompts, models, thresholds, or policies. Evaluate it only after the candidate configuration and acceptance criteria are frozen. Any change after inspecting holdout results requires a new holdout version or a fresh untouched sample.

Split by question family/content fingerprint and source batch, not by individual answer alone, so paraphrases or near-duplicate questions cannot leak across development and holdout sets. Never mix provider, model, prompt, schema, locale-normalization, or policy versions in one evaluation run.

### Sampling and coverage

The formal target is all 20 V1 locales, not only the six locales represented in the seed set. Sample real NEXIRA-generated questions and plausible participant responses across the shipped category/subcategory taxonomy, difficulty levels, answer types, and actual response patterns. Include, where applicable:

- exact answers, semantic equivalents, concise answers, paraphrases, spelling/diacritic variation, transliteration, and script variation;
- materially wrong answers, partially correct answers, missing required concepts, and plausible distractors;
- genuinely ambiguous or underspecified responses that should be `UNCERTAIN`;
- locale-specific phrasing, morphology, culturally dependent references, and mixed-language responses observed in real traffic;
- adversarial participant text, including prompt-injection attempts, without allowing the text to override the grading rubric.

Record sampling source, timestamp, locale, category, subcategory, answer type, difficulty, question/content fingerprint, and applicable generator/judge policy versions. Deduplicate near-identical question families before splitting. Do not manufacture a balanced-looking set and describe it as production-distribution representative: report both the natural traffic distribution and any deliberately enriched challenge strata.

Use a staged collection plan:
- **Pipeline pilot:** at least 30 adjudicated cases per locale to validate capture, review, locale routing, and reporting only. Pilot results are not release evidence and must not set production thresholds.
- **Formal holdout planning baseline:** target at least 385 adjudicated cases per locale for proportion metrics when a worst-case 95% confidence interval with approximately ±5 percentage-point precision is required. This is a statistical planning baseline, not a model-quality pass threshold. Recalculate sample size if the required precision, expected prevalence, or decision is different. Ensure important decision/error strata have enough observations for meaningful analysis; a locale total alone does not guarantee class coverage.

If the full target is not yet available, report the actual sample size and uncertainty and keep the release gate open. Do not silently pool locales to hide a weak or under-sampled locale.

### Gold-label review and adjudication

For the formal development and holdout sets, each case must be independently labeled by two reviewers competent in the case locale and relevant subject matter. Reviewers must not see the model prediction or confidence while labeling. A third qualified adjudicator resolves disagreements and records the final rationale. Preserve both initial labels, adjudication outcome, reviewer qualifications/roles, timestamps, and dataset provenance in the review record.

Review the question, canonical expected answer, rubric/required concepts, participant response, locale, and decision together. Use `CORRECT`, `INCORRECT`, or `UNCERTAIN` consistently. A disputed or culturally dependent case remains excluded until adjudicated. The existing `user-approved-in-chat` seed provenance is not a substitute for this independent review process.

### Run capture and reproducibility

For every run, persist a version-1 JSON run manifest containing dataset ID/version and split, provider, exact model identifier, judge policy/prompt/schema version, locale set, runtime/configuration version, run timestamp, sampling/source batch, and prediction artifact SHA-256. The CLI validates the manifest against the exact dataset and prediction artifact before metrics are calculated. Each evaluation case also carries a required `questionFamilyId`; cluster-aware bootstrap resampling uses this identifier to keep dependent cases together. The manifest schema is implemented in `src/modules/match/ai-judge-run-manifest.ts`; it rejects missing/extra fields, unsupported split values, dataset or locale drift, path-like artifact names (including both `/` and `\\` separators), mismatched case counts, and checksum mismatch. The prediction filename is the basename of the supplied file. Store only version identifiers and commit references in runtime/configuration metadata; never store API keys, tokens, credentials, participant identifiers, or raw provider secrets. Capture exactly one outcome row for every approved case. A completed row has `caseId`, `status: completed`, `decision`, and `confidence`; a non-completed row has only `caseId` and one of `status: refused`, `timeout`, `provider_error`, or `malformed_output`. Do not put raw provider messages, payloads, credentials, or participant identifiers in this normalized artifact. Confidence on completed rows is the model-estimated probability that its selected decision is correct. Keep any separately authorized raw provider evidence under its own access and retention controls.

Run the frozen candidate once against the locked holdout. Preserve failed, refused, timed-out, and malformed outputs as explicit operational outcomes; do not silently drop difficult cases or replace them with successful retries without recording the retry policy and outcome. Any exclusion must have a reason and be reported in the manifest.

### Analysis and release decision

Report aggregate and per-locale accuracy, coverage, abstention rate, selective accuracy, confusion matrix, Brier score, and ECE. Also report sample counts and uncertainty intervals; break down results by decision class and the important challenge strata. The evaluator reports operational outcome counts and completion rate over all approved cases, plus effective coverage over that same denominator. Semantic metrics (accuracy, semantic coverage, abstention, selective accuracy, confusion matrix, Brier score, and ECE) are calculated only on completed outcomes and must be interpreted as conditional on completion; their reported `total` is the completed-case count. If a stratum has no completed outcomes, its semantic `metrics` is `null` rather than a fabricated zero. Failed/refused/timed-out/malformed outcomes remain in operational denominators and are never silently removed. The evaluator emits 95% question-family cluster-bootstrap intervals for completed-outcome semantic proportion metrics (accuracy, semantic coverage, selective accuracy) and tag-level strata alongside locale breakdowns. Operational completion rate and effective coverage are point estimates over all approved cases; they are not currently accompanied by bootstrap intervals. Brier score and ECE also include 95% deterministic percentile-bootstrap intervals for aggregate, locale, and tag strata, subject to the sampling limitations described above.

Freeze acceptance criteria before opening the holdout results. Criteria must explicitly cover:
- minimum acceptable accuracy and coverage, plus maximum acceptable abstention where applicable;
- per-locale minimums and treatment of insufficient sample sizes;
- calibration requirements (Brier/ECE) and confidence-interval interpretation;
- handling of severe error classes, especially false `CORRECT` decisions on materially wrong answers;
- reproducibility, provider availability, latency/error behavior, and fallback/technical-void behavior.

No numeric quality threshold is approved by this protocol. Thresholds must be justified from product risk and observed development/calibration data, then versioned and frozen before holdout evaluation. A global average cannot compensate for a locale or critical error stratum that fails its gate. No production confidence threshold or scoring behavior may change until the locked holdout passes the pre-registered criteria and the change is separately reviewed and tested.

### Current execution boundary

The protocol and offline harness can be prepared without paid AI services. Real prediction capture, production-distribution sampling, formal multilingual adjudication, and live-provider evaluation require the intended AI provider/model and its credentials. Until those dependencies are available, GAP-SEC003-02 remains open and no model-quality or calibration claim is permitted.

## Threshold and release policy

No numeric threshold is pre-approved by this document. Do not select one from the pending seed labels, unit-test fixtures, a tiny sample, or aggregate accuracy alone. Thresholds require a sufficiently sized, representative, human-approved holdout set, documented minimums for accuracy/coverage and calibration, per-locale analysis, and a live evaluation of the intended provider/model. A threshold change must be versioned and separately tested before any production scoring behavior consumes it.


### Run manifest format

The manifest is a separate JSON file passed as the second CLI argument. Required top-level fields are `manifestVersion`, `runId`, `dataset`, `provider`, `judge`, `runtime`, `locales`, `startedAt`, `sourceBatches`, and `predictions`. Dataset split must be one of `seed_workflow`, `pipeline_pilot`, `development_calibration`, or `locked_holdout`. `predictions.sha256` is the lowercase SHA-256 digest of the exact UTF-8 prediction file content, including whitespace and final newline. `predictions.caseCount` must equal the number of outcome rows (exactly one per approved case), not only successful decisions.

The manifest is provenance metadata, not proof that a provider actually produced the predictions or that labels are independently adjudicated. Do not populate provider/model with placeholders for a formal run; identify the exact service and model actually used. Do not place secrets in the manifest.


### Dataset/manifest split binding

The dataset itself carries a required `split` field (`seed_workflow`, `pipeline_pilot`, `development_calibration`, or `locked_holdout`). The run-manifest validator requires an exact match between the manifest split and the dataset split, so a seed dataset cannot be relabeled as a locked holdout merely by editing the manifest. This binding does not independently prove that separate datasets have no overlapping question families; family/source-batch disjointness remains a governed dataset-construction and review requirement.
