import {
  evaluateJudgePredictions,
  getApprovedEvaluationCases,
  type EvaluationDataset,
} from './ai-judge-evaluation';

const reviewedDataset: EvaluationDataset = {
  datasetId: 'test-fixture',
  version: 'test-v1',
  split: 'seed_workflow',
  description: 'Unit-test fixture only; not production evaluation evidence.',
  cases: [
    { id: 'a', questionFamilyId: 'family-red-planet', locale: 'en', tags: ['semantic_equivalence', 'concise_answer'], canonicalQuestion: 'Q1', expectedAnswer: 'A1', gradingRubric: { requiredConcepts: ['expected'] }, participantResponse: 'A1', goldDecision: 'CORRECT', labelStatus: 'approved', labelSource: 'unit_test_fixture', reviewer: 'test-reviewer', reviewedAt: '2026-12-20T00:00:00.000Z', rationale: 'Fixture.' },
    { id: 'b', questionFamilyId: 'family-red-planet', locale: 'en', tags: ['materially_incorrect'], canonicalQuestion: 'Q2', expectedAnswer: 'A2', gradingRubric: { requiredConcepts: ['expected'] }, participantResponse: 'wrong', goldDecision: 'INCORRECT', labelStatus: 'approved', labelSource: 'unit_test_fixture', reviewer: 'test-reviewer', reviewedAt: '2026-12-20T00:00:00.000Z', rationale: 'Fixture.' },
    { id: 'c', questionFamilyId: 'family-ambiguous', locale: 'fa', tags: ['ambiguous'], canonicalQuestion: 'سوال', expectedAnswer: 'پاسخ', gradingRubric: { requiredConcepts: ['expected'] }, participantResponse: 'مبهم', goldDecision: 'UNCERTAIN', labelStatus: 'approved', labelSource: 'unit_test_fixture', reviewer: 'test-reviewer', reviewedAt: '2026-12-20T00:00:00.000Z', rationale: 'Fixture.' },
  ],
};

describe('AI Judge evaluation metrics', () => {
  it('calculates decision, coverage, Brier, ECE and locale metrics', () => {
    const result = evaluateJudgePredictions(reviewedDataset, [
      { caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
      { caseId: 'b', status: 'completed', decision: 'INCORRECT', confidence: 0.8 },
      { caseId: 'c', status: 'completed', decision: 'CORRECT', confidence: 0.6 },
    ]);
    expect(result.metrics!.total).toBe(3);
    expect(result.metrics!.accuracy).toBeCloseTo(2 / 3);
    expect(result.metrics!.coverage).toBe(1);
    expect(result.metrics!.abstentionRate).toBe(0);
    expect(result.metrics!.selectiveAccuracy).toBeCloseTo(2 / 3);
    expect(result.metrics!.brierScore).toBeCloseTo(0.1366667);
    expect(result.metrics!.expectedCalibrationError).toBeCloseTo(0.3);
    expect(result.metrics!.brierScoreInterval.method).toBe('cluster-percentile-bootstrap');
    expect(result.metrics!.expectedCalibrationErrorInterval.method).toBe('cluster-percentile-bootstrap');
    expect(result.metrics!.brierScoreInterval.confidenceLevel).toBe(0.95);
    expect(result.metrics!.expectedCalibrationErrorInterval.replicates).toBe(2_000);
    expect(result.metrics!.brierScoreInterval.lower).toBeLessThanOrEqual(result.metrics!.brierScore);
    expect(result.metrics!.brierScoreInterval.upper).toBeGreaterThanOrEqual(result.metrics!.brierScore);
    expect(result.metrics!.expectedCalibrationErrorInterval.lower).toBeLessThanOrEqual(result.metrics!.expectedCalibrationError);
    expect(result.metrics!.expectedCalibrationErrorInterval.upper).toBeGreaterThanOrEqual(result.metrics!.expectedCalibrationError);
    expect(result.metrics!.confusionMatrix.UNCERTAIN.CORRECT).toBe(1);
    expect(result.metrics!.accuracyInterval.method).toBe('cluster-percentile-bootstrap');
    expect(result.metrics!.accuracyInterval.confidenceLevel).toBe(0.95);
    expect(result.metrics!.clusterCount).toBe(2);
    expect(result.metrics!.accuracyInterval.clusterCount).toBe(2);
    expect(result.metrics!.coverageInterval.method).toBe('cluster-percentile-bootstrap');
    expect(result.metrics!.accuracyInterval.lower).toBeLessThanOrEqual(result.metrics!.accuracy);
    expect(result.metrics!.accuracyInterval.upper).toBeGreaterThanOrEqual(result.metrics!.accuracy);
    expect(result.byLocale.fa.metrics!.total).toBe(1);
    expect(result.byLocale.fa.metrics!.accuracyInterval.lower).toBeLessThanOrEqual(0);
    expect(result.byTag.semantic_equivalence.metrics!.total).toBe(1);
    expect(result.byTag.concise_answer.metrics!.total).toBe(1);
  });

  it('does not report selective-accuracy intervals when a bootstrap sample can have zero coverage', () => {
    const result = evaluateJudgePredictions(
      { ...reviewedDataset, cases: [reviewedDataset.cases[0]] },
      [{ caseId: 'a', status: 'completed', decision: 'UNCERTAIN', confidence: 0.7 }],
    );
    expect(result.metrics!.coverage).toBe(0);
    expect(result.metrics!.selectiveAccuracy).toBeNull();
    expect(result.metrics!.selectiveAccuracyInterval).toBeNull();
  });

  it('rejects unsupported dataset split labels', () => {
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, split: 'locked' as never }))
      .toThrow('Evaluation dataset split is unsupported');
  });

  it('requires a question-family identifier for every dataset case', () => {
    const caseWithoutFamily = Object.fromEntries(
      Object.entries(reviewedDataset.cases[0]).filter(([key]) => key !== 'questionFamilyId'),
    );
    expect(() => getApprovedEvaluationCases({
      ...reviewedDataset,
      cases: [caseWithoutFamily as never],
    })).toThrow('must contain exactly');
  });

  it('produces identical bootstrap intervals for identical inputs', () => {
    const predictions = [
      { caseId: 'a', status: 'completed' as const, decision: 'CORRECT' as const, confidence: 0.9 },
      { caseId: 'b', status: 'completed' as const, decision: 'INCORRECT' as const, confidence: 0.8 },
      { caseId: 'c', status: 'completed' as const, decision: 'CORRECT' as const, confidence: 0.6 },
    ];
    const first = evaluateJudgePredictions(reviewedDataset, predictions);
    const second = evaluateJudgePredictions(reviewedDataset, predictions);
    expect(first.metrics!.brierScoreInterval).toEqual(second.metrics!.brierScoreInterval);
    expect(first.metrics!.expectedCalibrationErrorInterval).toEqual(second.metrics!.expectedCalibrationErrorInterval);
  });

  it('excludes pending human-review cases from the approved evaluation set', () => {
    const draft = { ...reviewedDataset, cases: reviewedDataset.cases.map(item => ({ ...item, labelStatus: 'pending_human_review' as const, reviewer: null, reviewedAt: null })) };
    expect(getApprovedEvaluationCases(draft)).toHaveLength(0);
    expect(() => evaluateJudgePredictions(draft, [])).toThrow('No human-approved evaluation cases');
  });

  it('rejects duplicate, missing, unknown and invalid-confidence predictions', () => {
    const one = { ...reviewedDataset, cases: [reviewedDataset.cases[0]] };
    expect(() => evaluateJudgePredictions(one, [
      { caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
      { caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
    ])).toThrow('Duplicate prediction outcome');
    expect(() => evaluateJudgePredictions(one, [])).toThrow('exactly one entry');
    expect(() => evaluateJudgePredictions(one, [{ caseId: 'other', status: 'completed', decision: 'CORRECT', confidence: 0.9 }])).toThrow('unknown or unapproved');
    expect(() => evaluateJudgePredictions(one, [{ caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 1.1 }])).toThrow('between 0 and 1');
    const predictionWithExtraField = {
      caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9, provider: 'untrusted-extra-field',
    } as never;
    expect(() => evaluateJudgePredictions(one, [predictionWithExtraField]))
      .toThrow('Completed outcome must contain exactly');
    expect(() => evaluateJudgePredictions(one, [null as never])).toThrow('Each prediction outcome must be an object');
    expect(() => evaluateJudgePredictions(one, [{ caseId: 'a', status: 'completed', decision: 'MAYBE' as never, confidence: 0.9 }]))
      .toThrow('must be CORRECT, INCORRECT, or UNCERTAIN');
  });

  it('preserves provider failures in operational denominators and excludes them from semantic metrics', () => {
    const result = evaluateJudgePredictions(reviewedDataset, [
      { caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
      { caseId: 'b', status: 'timeout' },
      { caseId: 'c', status: 'refused' },
    ]);
    expect(result.operational.approvedCaseCount).toBe(3);
    expect(result.operational.outcomeCounts).toEqual({
      completed: 1, refused: 1, timeout: 1, provider_error: 0, malformed_output: 0,
    });
    expect(result.operational.completionRate).toBeCloseTo(1 / 3);
    expect(result.operational.effectiveCoverage).toBeCloseTo(1 / 3);
    expect(result.metrics!.total).toBe(1);
    expect(result.byLocale.fa.metrics).toBeNull();
    expect(result.byLocale.fa.operational.completionRate).toBe(0);
  });

  it('reconciles aggregate operational counts and denominators exactly with exclusive locale strata', () => {
    const result = evaluateJudgePredictions(reviewedDataset, [
      { caseId: 'a', status: 'completed', decision: 'CORRECT', confidence: 0.9 },
      { caseId: 'b', status: 'timeout' },
      { caseId: 'c', status: 'provider_error' },
    ]);
    const statuses = ['completed', 'refused', 'timeout', 'provider_error', 'malformed_output'] as const;
    expect(result.operational.approvedCaseCount).toBe(3);
    expect(statuses.reduce((sum, status) => sum + result.operational.outcomeCounts[status], 0)).toBe(3);
    expect(result.byLocale.en.approvedCaseCount + result.byLocale.fa.approvedCaseCount)
      .toBe(result.operational.approvedCaseCount);
    for (const status of statuses) {
      expect(result.byLocale.en.operational.outcomeCounts[status] +
        result.byLocale.fa.operational.outcomeCounts[status])
        .toBe(result.operational.outcomeCounts[status]);
    }
    expect(result.byLocale.en.operational.completionRate).toBeCloseTo(1 / 2);
    expect(result.byLocale.fa.operational.completionRate).toBe(0);
    expect(result.operational.completionRate).toBeCloseTo(1 / 3);
    expect(result.operational.effectiveCoverage).toBeCloseTo(1 / 3);
    expect(result.metrics!.total).toBe(1);
    expect(result.byLocale.en.metrics!.total).toBe(1);
    expect(result.byLocale.fa.metrics).toBeNull();
  });

  it('reports operational outcomes even when no provider decision completed', () => {
    const result = evaluateJudgePredictions(reviewedDataset, [
      { caseId: 'a', status: 'provider_error' },
      { caseId: 'b', status: 'malformed_output' },
      { caseId: 'c', status: 'timeout' },
    ]);
    expect(result.metrics).toBeNull();
    expect(result.operational.completionRate).toBe(0);
    expect(result.operational.outcomeCounts.provider_error).toBe(1);
    expect(result.operational.outcomeCounts.malformed_output).toBe(1);
  });

  it('rejects non-completed outcomes that contain provider payloads or error details', () => {
    expect(() => evaluateJudgePredictions(
      { ...reviewedDataset, cases: [reviewedDataset.cases[0]] },
      [{ caseId: 'a', status: 'timeout', error: 'raw provider response' } as never],
    )).toThrow('provider payloads and error details are not permitted');
  });

  it('rejects malformed dataset and case structures before calculating metrics', () => {
    const malformedCase = { ...reviewedDataset.cases[0], tags: ['valid', ''] };
    const withMalformedTags = { ...reviewedDataset, cases: [malformedCase] };
    expect(() => getApprovedEvaluationCases(withMalformedTags)).toThrow('tags must be a non-empty array');

    const withoutLabelSource = { ...reviewedDataset.cases[0], labelSource: '' };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [withoutLabelSource] }))
      .toThrow('labelSource must be a non-empty string');

    const emptyRubric = { ...reviewedDataset.cases[0], gradingRubric: {} };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [emptyRubric] }))
      .toThrow('gradingRubric must contain requiredConcepts');

    const malformedRubric = { ...reviewedDataset.cases[0], gradingRubric: { requiredConcepts: ['valid', ''], acceptEquivalentWording: 'yes' } };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [malformedRubric] }))
      .toThrow('gradingRubric.requiredConcepts must be a non-empty array');

    const malformedReviewTimestamp = { ...reviewedDataset.cases[0], reviewedAt: 'December 20, 2026' };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [malformedReviewTimestamp] }))
      .toThrow('requires reviewer and valid reviewedAt');

    const impossibleCalendarDate = { ...reviewedDataset.cases[0], reviewedAt: '2026-02-31T00:00:00.000Z' };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [impossibleCalendarDate] }))
      .toThrow('requires reviewer and valid reviewedAt');

    const invalidLeapDay = { ...reviewedDataset.cases[0], reviewedAt: '2025-02-29T00:00:00.000Z' };
    expect(() => getApprovedEvaluationCases({ ...reviewedDataset, cases: [invalidLeapDay] }))
      .toThrow('requires reviewer and valid reviewedAt');

    const validLeapDay = { ...reviewedDataset.cases[0], reviewedAt: '2024-02-29T00:00:00.000Z' };
    expect(getApprovedEvaluationCases({ ...reviewedDataset, cases: [validLeapDay] })).toHaveLength(1);

    expect(() => getApprovedEvaluationCases({
      ...reviewedDataset,
      cases: [null as never],
    })).toThrow('must be an object');

    const extraDatasetField = { ...reviewedDataset, untracked: true };
    expect(() => getApprovedEvaluationCases(extraDatasetField as never))
      .toThrow('Evaluation dataset must contain exactly');
  });

  it('requires reviewer identity and timestamp before accepting an approved label', () => {
    const invalid = { ...reviewedDataset, cases: [{ ...reviewedDataset.cases[0], reviewer: null }] };
    expect(() => getApprovedEvaluationCases(invalid)).toThrow('requires reviewer');
  });
});
