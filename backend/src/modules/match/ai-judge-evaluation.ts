export type JudgeEvalDecision = 'CORRECT' | 'INCORRECT' | 'UNCERTAIN';

export type EvaluationCase = {
  id: string;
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

export type EvaluationDataset = {
  datasetId: string;
  version: string;
  description: string;
  cases: EvaluationCase[];
};

export type JudgePrediction = {
  caseId: string;
  decision: JudgeEvalDecision;
  confidence: number;
};

export type ProportionConfidenceInterval = {
  lower: number;
  upper: number;
  confidenceLevel: 0.95;
  method: 'wilson';
};

export type CalibrationMetrics = {
  total: number;
  accuracy: number;
  accuracyInterval: ProportionConfidenceInterval;
  coverage: number;
  coverageInterval: ProportionConfidenceInterval;
  abstentionRate: number;
  selectiveAccuracy: number | null;
  selectiveAccuracyInterval: ProportionConfidenceInterval | null;
  brierScore: number;
  expectedCalibrationError: number;
  confusionMatrix: Record<JudgeEvalDecision, Record<JudgeEvalDecision, number>>;
};

const DECISIONS: JudgeEvalDecision[] = ['CORRECT', 'INCORRECT', 'UNCERTAIN'];

function assertDecision(value: unknown, field: string): asserts value is JudgeEvalDecision {
  if (!DECISIONS.includes(value as JudgeEvalDecision)) {
    throw new Error(`${field} must be CORRECT, INCORRECT, or UNCERTAIN`);
  }
}

function wilsonInterval(successes: number, total: number): ProportionConfidenceInterval {
  if (total <= 0) throw new Error('Wilson interval requires at least one observation');
  const z = 1.959963984540054;
  const proportion = successes / total;
  const zSquared = z * z;
  const denominator = 1 + zSquared / total;
  const center = (proportion + zSquared / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((proportion * (1 - proportion) / total) +
    (zSquared / (4 * total * total)))) / denominator;
  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
    confidenceLevel: 0.95,
    method: 'wilson',
  };
}

export function getApprovedEvaluationCases(dataset: EvaluationDataset): EvaluationCase[] {
  if (!dataset.datasetId?.trim() || !dataset.version?.trim() || !Array.isArray(dataset.cases)) {
    throw new Error('Evaluation dataset metadata or cases are invalid');
  }
  const ids = new Set<string>();
  for (const item of dataset.cases) {
    if (!item.id?.trim() || ids.has(item.id)) throw new Error('Evaluation case IDs must be non-empty and unique');
    ids.add(item.id);
    if (!item.locale?.trim() || !item.canonicalQuestion?.trim() || !item.expectedAnswer?.trim() ||
        !item.participantResponse?.trim() || !item.rationale?.trim() || !Array.isArray(item.tags)) {
      throw new Error(`Evaluation case ${item.id} is missing required content`);
    }
    assertDecision(item.goldDecision, `Evaluation case ${item.id} goldDecision`);
    if (item.labelStatus === 'approved') {
      if (!item.reviewer?.trim() || !item.reviewedAt || Number.isNaN(Date.parse(item.reviewedAt))) {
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
  let brierTotal = 0;
  const bins = Array.from({ length: binCount }, () => ({ count: 0, confidence: 0, correct: 0 }));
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
    brierTotal += (prediction.confidence - (isCorrect ? 1 : 0)) ** 2;
    const binIndex = Math.min(Math.floor(prediction.confidence * binCount), binCount - 1);
    bins[binIndex].count += 1;
    bins[binIndex].confidence += prediction.confidence;
    bins[binIndex].correct += isCorrect ? 1 : 0;
  }
  const total = cases.length;
  const ece = bins.reduce((sum, bin) => bin.count === 0 ? sum :
    sum + (bin.count / total) * Math.abs(bin.correct / bin.count - bin.confidence / bin.count), 0);
  return {
    total,
    accuracy: correct / total,
    accuracyInterval: wilsonInterval(correct, total),
    coverage: covered / total,
    coverageInterval: wilsonInterval(covered, total),
    abstentionRate: (total - covered) / total,
    selectiveAccuracy: covered === 0 ? null : selectiveCorrect / covered,
    selectiveAccuracyInterval: covered === 0 ? null : wilsonInterval(selectiveCorrect, covered),
    brierScore: brierTotal / total,
    expectedCalibrationError: ece,
    confusionMatrix: confusion,
  };
}

export function evaluateJudgePredictions(
  dataset: EvaluationDataset,
  predictionsInput: JudgePrediction[],
  binCount = 10,
): {
  datasetId: string;
  datasetVersion: string;
  metrics: CalibrationMetrics;
  byLocale: Record<string, CalibrationMetrics>;
  byTag: Record<string, CalibrationMetrics>;
} {
  if (!Number.isInteger(binCount) || binCount < 2 || binCount > 100) throw new Error('binCount must be an integer from 2 to 100');
  const approved = getApprovedEvaluationCases(dataset);
  if (approved.length === 0) throw new Error('No human-approved evaluation cases; refusing to calculate calibration metrics');
  if (!Array.isArray(predictionsInput)) throw new Error('Predictions must be a JSON array');
  const approvedIds = new Set(approved.map(item => item.id));
  const predictions = new Map<string, JudgePrediction>();
  for (const prediction of predictionsInput) {
    if (!prediction?.caseId || !approvedIds.has(prediction.caseId)) throw new Error('Prediction contains an unknown or unapproved caseId');
    if (predictions.has(prediction.caseId)) throw new Error(`Duplicate prediction for case ${prediction.caseId}`);
    predictions.set(prediction.caseId, prediction);
  }
  if (predictions.size !== approved.length) throw new Error('Predictions must contain exactly one entry for every approved case');
  const byLocale: Record<string, CalibrationMetrics> = {};
  for (const locale of [...new Set(approved.map(item => item.locale))].sort()) {
    byLocale[locale] = metricsFor(approved.filter(item => item.locale === locale), predictions, binCount);
  }
  const byTag: Record<string, CalibrationMetrics> = {};
  for (const tag of [...new Set(approved.flatMap(item => item.tags))].sort()) {
    const taggedCases = approved.filter(item => item.tags.includes(tag));
    byTag[tag] = metricsFor(taggedCases, predictions, binCount);
  }
  return {
    datasetId: dataset.datasetId,
    datasetVersion: dataset.version,
    metrics: metricsFor(approved, predictions, binCount),
    byLocale,
    byTag,
  };
}
