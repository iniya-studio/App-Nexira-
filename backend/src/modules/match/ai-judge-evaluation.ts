export type JudgeEvalDecision = 'CORRECT' | 'INCORRECT' | 'UNCERTAIN';

export type EvaluationCase = {
  id: string;
  questionFamilyId: string;
  locale: string;
  tags: string[];
  canonicalQuestion: string;
  expectedAnswer: string;
  gradingRubric: unknown;
  participantResponse: string;
  goldDecision: JudgeEvalDecision;
  labelStatus: 'pending_human_review' | 'approved';
  labelSource: string;
  reviewer: string | null;
  reviewedAt: string | null;
  rationale: string;
};

export type EvaluationDatasetSplit =
  | 'seed_workflow'
  | 'pipeline_pilot'
  | 'development_calibration'
  | 'locked_holdout';

export type EvaluationDataset = {
  datasetId: string;
  version: string;
  split: EvaluationDatasetSplit;
  description: string;
  cases: EvaluationCase[];
};

export type JudgePrediction = {
  caseId: string;
  decision: JudgeEvalDecision;
  confidence: number;
};

export type JudgePredictionOutcome =
  | ({ caseId: string; status: 'completed' } & Omit<JudgePrediction, 'caseId'>)
  | { caseId: string; status: 'refused' | 'timeout' | 'provider_error' | 'malformed_output' };

export type JudgeOperationalMetrics = {
  approvedCaseCount: number;
  outcomeCounts: Record<JudgePredictionOutcome['status'], number>;
  completionRate: number;
  effectiveCoverage: number;
};

export type EvaluationStratum = {
  approvedCaseCount: number;
  operational: JudgeOperationalMetrics;
  metrics: CalibrationMetrics | null;
};

export type BootstrapConfidenceInterval = {
  lower: number;
  upper: number;
  confidenceLevel: 0.95;
  method: 'cluster-percentile-bootstrap';
  replicates: number;
  validReplicates: number;
  clusterCount: number;
  seed: number;
};

export type CalibrationMetrics = {
  total: number;
  clusterCount: number;
  accuracy: number;
  accuracyInterval: BootstrapConfidenceInterval;
  coverage: number;
  coverageInterval: BootstrapConfidenceInterval;
  abstentionRate: number;
  selectiveAccuracy: number | null;
  selectiveAccuracyInterval: BootstrapConfidenceInterval | null;
  brierScore: number;
  brierScoreInterval: BootstrapConfidenceInterval;
  expectedCalibrationError: number;
  expectedCalibrationErrorInterval: BootstrapConfidenceInterval;
  confusionMatrix: Record<JudgeEvalDecision, Record<JudgeEvalDecision, number>>;
};

const DECISIONS: JudgeEvalDecision[] = ['CORRECT', 'INCORRECT', 'UNCERTAIN'];
const BOOTSTRAP_REPLICATES = 2_000;
const BOOTSTRAP_SEED = 0x4e455849;

function assertDecision(value: unknown, field: string): asserts value is JudgeEvalDecision {
  if (!DECISIONS.includes(value as JudgeEvalDecision)) {
    throw new Error(`${field} must be CORRECT, INCORRECT, or UNCERTAIN`);
  }
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function percentile(sortedValues: number[], probability: number): number {
  const position = (sortedValues.length - 1) * probability;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  if (lowerIndex === upperIndex) return sortedValues[lowerIndex];
  const weight = position - lowerIndex;
  return sortedValues[lowerIndex] + (sortedValues[upperIndex] - sortedValues[lowerIndex]) * weight;
}

type BootstrapMetric =
  | 'accuracy'
  | 'coverage'
  | 'selectiveAccuracy'
  | 'brierScore'
  | 'expectedCalibrationError';

function bootstrapInterval(
  cases: EvaluationCase[],
  predictions: Map<string, JudgePrediction>,
  binCount: number,
  metric: BootstrapMetric,
): BootstrapConfidenceInterval | null {
  if (cases.length === 0) throw new Error('Bootstrap interval requires at least one observation');
  const clusters = new Map<string, EvaluationCase[]>();
  for (const item of cases) {
    const cluster = clusters.get(item.questionFamilyId) ?? [];
    cluster.push(item);
    clusters.set(item.questionFamilyId, cluster);
  }
  const clusterGroups = [...clusters.values()];
  const random = createSeededRandom(BOOTSTRAP_SEED);
  const samples: number[] = [];
  for (let replicate = 0; replicate < BOOTSTRAP_REPLICATES; replicate += 1) {
    const resampled = Array.from({ length: clusterGroups.length }, () => {
      const index = Math.floor(random() * clusterGroups.length);
      return clusterGroups[index];
    }).flat();
    let value: number | null;
    if (metric === 'brierScore' || metric === 'expectedCalibrationError') {
      value = calibrationPointMetrics(resampled, predictions, binCount)[metric];
    } else {
      let correct = 0;
      let covered = 0;
      let selectiveCorrect = 0;
      for (const item of resampled) {
        const prediction = predictions.get(item.id);
        if (!prediction) throw new Error(`Missing prediction for approved case ${item.id}`);
        const isCorrect = prediction.decision === item.goldDecision;
        if (isCorrect) correct += 1;
        if (prediction.decision !== 'UNCERTAIN') {
          covered += 1;
          if (isCorrect) selectiveCorrect += 1;
        }
      }
      value = metric === 'accuracy' ? correct / resampled.length
        : metric === 'coverage' ? covered / resampled.length
        : covered === 0 ? null : selectiveCorrect / covered;
    }
    if (value !== null) samples.push(value);
  }
  // Do not condition selective-accuracy intervals on only resamples with coverage.
  if (samples.length !== BOOTSTRAP_REPLICATES) return null;
  samples.sort((a, b) => a - b);
  return {
    lower: Math.max(0, percentile(samples, 0.025)),
    upper: Math.min(1, percentile(samples, 0.975)),
    confidenceLevel: 0.95,
    method: 'cluster-percentile-bootstrap',
    replicates: BOOTSTRAP_REPLICATES,
    validReplicates: samples.length,
    clusterCount: clusterGroups.length,
    seed: BOOTSTRAP_SEED,
  };
}

function calibrationPointMetrics(
  cases: EvaluationCase[],
  predictions: Map<string, JudgePrediction>,
  binCount: number,
): { brierScore: number; expectedCalibrationError: number } {
  let brierTotal = 0;
  const bins = Array.from({ length: binCount }, () => ({ count: 0, confidence: 0, correct: 0 }));
  for (const item of cases) {
    const prediction = predictions.get(item.id);
    if (!prediction) throw new Error(`Missing prediction for approved case ${item.id}`);
    const isCorrect = prediction.decision === item.goldDecision;
    brierTotal += (prediction.confidence - (isCorrect ? 1 : 0)) ** 2;
    const binIndex = Math.min(Math.floor(prediction.confidence * binCount), binCount - 1);
    bins[binIndex].count += 1;
    bins[binIndex].confidence += prediction.confidence;
    bins[binIndex].correct += isCorrect ? 1 : 0;
  }
  const total = cases.length;
  const ece = bins.reduce((sum, bin) => bin.count === 0 ? sum :
    sum + (bin.count / total) * Math.abs(bin.correct / bin.count - bin.confidence / bin.count), 0);
  return { brierScore: brierTotal / total, expectedCalibrationError: ece };
}

function assertDatasetRecord(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
}

function assertDatasetKeys(value: Record<string, unknown>, expected: string[], field: string): void {
  const actual = Object.keys(value).sort();
  const keys = [...expected].sort();
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) {
    throw new Error(`${field} must contain exactly: ${keys.join(', ')}`);
  }
}

function assertDatasetString(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
}

function isValidIsoTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 ||
      offsetHour > 23 || offsetMinute > 59) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1] && Number.isFinite(Date.parse(value));
}

export function getApprovedEvaluationCases(dataset: EvaluationDataset): EvaluationCase[] {
  assertDatasetRecord(dataset, 'Evaluation dataset');
  assertDatasetKeys(dataset, ['datasetId', 'version', 'split', 'description', 'cases'], 'Evaluation dataset');
  assertDatasetString(dataset.datasetId, 'datasetId');
  assertDatasetString(dataset.version, 'version');
  if (!['seed_workflow', 'pipeline_pilot', 'development_calibration', 'locked_holdout'].includes(dataset.split)) {
    throw new Error('Evaluation dataset split is unsupported');
  }
  assertDatasetString(dataset.description, 'description');
  if (!Array.isArray(dataset.cases)) throw new Error('Evaluation dataset cases must be an array');

  const caseKeys = [
    'id', 'questionFamilyId', 'locale', 'tags', 'canonicalQuestion', 'expectedAnswer', 'gradingRubric',
    'participantResponse', 'goldDecision', 'labelStatus', 'labelSource',
    'reviewer', 'reviewedAt', 'rationale',
  ];
  const ids = new Set<string>();
  for (const [index, rawCase] of dataset.cases.entries()) {
    assertDatasetRecord(rawCase, `Evaluation case at index ${index}`);
    assertDatasetKeys(rawCase, caseKeys, `Evaluation case at index ${index}`);
    const item = rawCase as unknown as EvaluationCase;
    assertDatasetString(item.id, `Evaluation case at index ${index} id`);
    if (ids.has(item.id)) throw new Error('Evaluation case IDs must be non-empty and unique');
    ids.add(item.id);
    assertDatasetString(item.questionFamilyId, `Evaluation case ${item.id} questionFamilyId`);
    assertDatasetString(item.locale, `Evaluation case ${item.id} locale`);
    assertDatasetString(item.canonicalQuestion, `Evaluation case ${item.id} canonicalQuestion`);
    assertDatasetString(item.expectedAnswer, `Evaluation case ${item.id} expectedAnswer`);
    assertDatasetString(item.participantResponse, `Evaluation case ${item.id} participantResponse`);
    assertDatasetString(item.labelSource, `Evaluation case ${item.id} labelSource`);
    assertDatasetString(item.rationale, `Evaluation case ${item.id} rationale`);
    assertDatasetRecord(item.gradingRubric, `Evaluation case ${item.id} gradingRubric`);
    const rubric = item.gradingRubric;
    const rubricKeys = Object.keys(rubric);
    if (!rubricKeys.includes('requiredConcepts') ||
        rubricKeys.some(key => !['requiredConcepts', 'acceptEquivalentWording', 'notes'].includes(key))) {
      throw new Error(`Evaluation case ${item.id} gradingRubric must contain requiredConcepts and only supported optional fields`);
    }
    const requiredConcepts = rubric.requiredConcepts;
    if (!Array.isArray(requiredConcepts) || requiredConcepts.length === 0 ||
        requiredConcepts.some(concept => typeof concept !== 'string' || concept.trim().length === 0) ||
        new Set(requiredConcepts).size !== requiredConcepts.length) {
      throw new Error(`Evaluation case ${item.id} gradingRubric.requiredConcepts must be a non-empty array of unique non-empty strings`);
    }
    if ('acceptEquivalentWording' in rubric && typeof rubric.acceptEquivalentWording !== 'boolean') {
      throw new Error(`Evaluation case ${item.id} gradingRubric.acceptEquivalentWording must be a boolean`);
    }
    if ('notes' in rubric) assertDatasetString(rubric.notes, `Evaluation case ${item.id} gradingRubric.notes`);
    if (!Array.isArray(item.tags) || item.tags.length === 0 ||
        item.tags.some(tag => typeof tag !== 'string' || tag.trim().length === 0) ||
        new Set(item.tags).size !== item.tags.length) {
      throw new Error(`Evaluation case ${item.id} tags must be a non-empty array of unique non-empty strings`);
    }
    assertDecision(item.goldDecision, `Evaluation case ${item.id} goldDecision`);
    if (item.reviewer !== null) assertDatasetString(item.reviewer, `Evaluation case ${item.id} reviewer`);
    if (item.reviewedAt !== null) assertDatasetString(item.reviewedAt, `Evaluation case ${item.id} reviewedAt`);
    if (item.labelStatus === 'approved') {
      if (!item.reviewer || !item.reviewedAt ||
          !isValidIsoTimestamp(item.reviewedAt)) {
        throw new Error(`Approved evaluation case ${item.id} requires reviewer and valid reviewedAt`);
      }
    } else if (item.labelStatus !== 'pending_human_review') {
      throw new Error(`Evaluation case ${item.id} has an unsupported labelStatus`);
    }
  }
  return dataset.cases.filter(item => item.labelStatus === 'approved');
}

function metricsFor(cases: EvaluationCase[], predictions: Map<string, JudgePrediction>, binCount: number): CalibrationMetrics {
  if (cases.length === 0) throw new Error('Cannot calculate metrics for an empty evaluation stratum');
  const confusion = Object.fromEntries(DECISIONS.map(gold => [
    gold, Object.fromEntries(DECISIONS.map(predicted => [predicted, 0]))
  ])) as Record<JudgeEvalDecision, Record<JudgeEvalDecision, number>>;
  let correct = 0;
  let covered = 0;
  let selectiveCorrect = 0;
  for (const item of cases) {
    const prediction = predictions.get(item.id);
    if (!prediction) throw new Error(`Missing prediction for approved case ${item.id}`);
    assertDecision(prediction.decision, `Prediction ${item.id} decision`);
    if (!Number.isFinite(prediction.confidence) || prediction.confidence < 0 || prediction.confidence > 1) {
      throw new Error(`Prediction ${item.id} confidence must be between 0 and 1`);
    }
    const isCorrect = prediction.decision === item.goldDecision;
    if (isCorrect) correct += 1;
    if (prediction.decision !== 'UNCERTAIN') {
      covered += 1;
      if (isCorrect) selectiveCorrect += 1;
    }
    confusion[item.goldDecision][prediction.decision] += 1;
  }
  const calibration = calibrationPointMetrics(cases, predictions, binCount);
  return {
    total: cases.length,
    clusterCount: new Set(cases.map(item => item.questionFamilyId)).size,
    accuracy: correct / cases.length,
    accuracyInterval: bootstrapInterval(cases, predictions, binCount, 'accuracy')!,
    coverage: covered / cases.length,
    coverageInterval: bootstrapInterval(cases, predictions, binCount, 'coverage')!,
    abstentionRate: (cases.length - covered) / cases.length,
    selectiveAccuracy: covered === 0 ? null : selectiveCorrect / covered,
    selectiveAccuracyInterval: covered === 0 ? null : bootstrapInterval(cases, predictions, binCount, 'selectiveAccuracy'),
    brierScore: calibration.brierScore,
    brierScoreInterval: bootstrapInterval(cases, predictions, binCount, 'brierScore')!,
    expectedCalibrationError: calibration.expectedCalibrationError,
    expectedCalibrationErrorInterval: bootstrapInterval(cases, predictions, binCount, 'expectedCalibrationError')!,
    confusionMatrix: confusion,
  };
}

export function evaluateJudgePredictions(
  dataset: EvaluationDataset,
  predictionsInput: JudgePredictionOutcome[],
  binCount = 10,
): {
  datasetId: string;
  datasetVersion: string;
  metrics: CalibrationMetrics | null;
  operational: JudgeOperationalMetrics;
  byLocale: Record<string, EvaluationStratum>;
  byTag: Record<string, EvaluationStratum>;
} {
  if (!Number.isInteger(binCount) || binCount < 2 || binCount > 100) throw new Error('binCount must be an integer from 2 to 100');
  const approved = getApprovedEvaluationCases(dataset);
  if (approved.length === 0) throw new Error('No human-approved evaluation cases; refusing to calculate evaluation metrics');
  if (!Array.isArray(predictionsInput)) throw new Error('Predictions must be a JSON array');
  const approvedIds = new Set(approved.map(item => item.id));
  const outcomes = new Map<string, JudgePredictionOutcome>();
  const outcomeCounts: JudgeOperationalMetrics['outcomeCounts'] = {
    completed: 0,
    refused: 0,
    timeout: 0,
    provider_error: 0,
    malformed_output: 0,
  };
  for (const outcome of predictionsInput) {
    if (outcome === null || typeof outcome !== 'object' || Array.isArray(outcome)) {
      throw new Error('Each prediction outcome must be an object');
    }
    if (typeof outcome.caseId !== 'string' || !outcome.caseId.trim() || !approvedIds.has(outcome.caseId)) {
      throw new Error('Prediction contains an unknown or unapproved caseId');
    }
    if (outcomes.has(outcome.caseId)) throw new Error(`Duplicate prediction outcome for case ${outcome.caseId}`);
    if (outcome.status === 'completed') {
      const keys = Object.keys(outcome).sort();
      if (keys.join(',') !== 'caseId,confidence,decision,status') {
        throw new Error('Completed outcome must contain exactly caseId, status, decision, and confidence');
      }
      assertDecision(outcome.decision, `Prediction ${outcome.caseId} decision`);
      if (!Number.isFinite(outcome.confidence) || outcome.confidence < 0 || outcome.confidence > 1) {
        throw new Error(`Prediction ${outcome.caseId} confidence must be between 0 and 1`);
      }
    } else if (['refused', 'timeout', 'provider_error', 'malformed_output'].includes(outcome.status)) {
      const keys = Object.keys(outcome).sort();
      if (keys.join(',') !== 'caseId,status') {
        throw new Error('Non-completed outcome must contain exactly caseId and status; provider payloads and error details are not permitted');
      }
    } else {
      throw new Error(`Prediction ${outcome.caseId} has an unsupported outcome status`);
    }
    outcomes.set(outcome.caseId, outcome);
    outcomeCounts[outcome.status] += 1;
  }
  if (outcomes.size !== approved.length) {
    throw new Error('Prediction outcomes must contain exactly one entry for every approved case');
  }

  const buildStratum = (cases: EvaluationCase[]): EvaluationStratum => {
    const completedCases = cases.filter(item => outcomes.get(item.id)?.status === 'completed');
    const completedPredictions = new Map<string, JudgePrediction>();
    for (const item of completedCases) {
      const outcome = outcomes.get(item.id);
      if (!outcome || outcome.status !== 'completed') throw new Error('Internal completed-outcome consistency failure');
      completedPredictions.set(item.id, {
        caseId: outcome.caseId,
        decision: outcome.decision,
        confidence: outcome.confidence,
      });
    }
    const coveredCompleted = completedCases.filter(item => completedPredictions.get(item.id)?.decision !== 'UNCERTAIN').length;
    const localCounts: JudgeOperationalMetrics['outcomeCounts'] = {
      completed: 0, refused: 0, timeout: 0, provider_error: 0, malformed_output: 0,
    };
    for (const item of cases) {
      const outcome = outcomes.get(item.id);
      if (!outcome) throw new Error(`Missing prediction outcome for approved case ${item.id}`);
      localCounts[outcome.status] += 1;
    }
    return {
      approvedCaseCount: cases.length,
      operational: {
        approvedCaseCount: cases.length,
        outcomeCounts: localCounts,
        completionRate: localCounts.completed / cases.length,
        effectiveCoverage: coveredCompleted / cases.length,
      },
      metrics: completedCases.length === 0 ? null : metricsFor(completedCases, completedPredictions, binCount),
    };
  };

  const overall = buildStratum(approved);
  const byLocale: Record<string, EvaluationStratum> = {};
  for (const locale of [...new Set(approved.map(item => item.locale))].sort()) {
    byLocale[locale] = buildStratum(approved.filter(item => item.locale === locale));
  }
  const byTag: Record<string, EvaluationStratum> = {};
  for (const tag of [...new Set(approved.flatMap(item => item.tags))].sort()) {
    byTag[tag] = buildStratum(approved.filter(item => item.tags.includes(tag)));
  }
  return {
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    metrics: overall.metrics,
    operational: overall.operational,
    byLocale,
    byTag,
  };
}
