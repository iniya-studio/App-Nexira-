# NEXIRA AI Judge Evaluation

## Purpose and status

This is an offline evaluation workflow for the free-text AI Judge. It is not a provider fallback, a production scoring rule, or evidence that the current model is accurate. The seed dataset at `evaluation/ai-judge-v1.json` contains proposed labels marked `pending_human_review`. Those cases are deliberately excluded from all metrics.

## Human review gate

For every case, a reviewer must validate the canonical question, selected locale, expected answer, grading rubric, participant response, proposed gold decision, and rationale. Only then may the case be changed to:

- `labelStatus: "approved"`
- `reviewer: "<reviewer or review-ticket identifier>"`
- `reviewedAt: "<ISO-8601 timestamp>"`

Do not approve a case solely because its proposed label looks plausible. Ambiguous or culturally/localized content requires a reviewer competent in that locale and subject. Preserve the rationale and record provenance. Dataset changes must increment the dataset version and be reviewed like code.

## Capture predictions

After human review and when the intended provider/model is available, run each approved case through the exact AI Judge configuration under test. Save one JSON object per approved case:

```json
[
  { "caseId": "en-synonym-001", "decision": "CORRECT", "confidence": 0.91 }
]
```

The confidence field means the model's estimated probability that its selected decision is correct. Capture the provider, model, policy version, timestamp, and runtime configuration alongside the evaluation run in the run record; never mix policy versions in one run.

## Run

From `backend/`:

```bash
npm run ai-judge:eval -- ./path/to/predictions.json
```

Without a predictions file, the command prints the review-gate counts and exits non-zero. It refuses to calculate metrics unless every approved case has exactly one valid prediction and no unapproved/unknown case is included.

## Metrics

- **Accuracy:** fraction of all decisions (including UNCERTAIN) matching the approved gold decision.
- **Coverage:** fraction of cases receiving CORRECT or INCORRECT rather than UNCERTAIN.
- **Abstention rate:** fraction receiving UNCERTAIN.
- **Selective accuracy:** accuracy among covered cases.
- **Brier score:** mean squared error between confidence and the binary outcome “selected decision matches gold decision”; lower is better.
- **Expected calibration error (ECE):** 10-bin, count-weighted absolute gap between mean confidence and observed decision accuracy; lower is better.
- **Confusion matrix:** gold decision by predicted decision.
- **Locale breakdown:** the same metrics per locale; aggregate results must not hide a weak locale.

## Threshold and release policy

No numeric threshold is pre-approved by this document. Do not select one from the pending seed labels, unit-test fixtures, a tiny sample, or aggregate accuracy alone. Thresholds require a sufficiently sized, representative, human-approved holdout set, documented minimums for accuracy/coverage and calibration, per-locale analysis, and a live evaluation of the intended provider/model. A threshold change must be versioned and separately tested before any production scoring behavior consumes it.
